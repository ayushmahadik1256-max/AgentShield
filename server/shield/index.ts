import { randomUUID } from 'node:crypto';
import type {
  PathResult,
  PolicyConfig,
  ProxyRunResponse,
  ReportLanguage,
  ToolCall,
} from './shared-types.ts';
import { getPresetDocument } from '../../src/data/presets.ts';
import { getServerConfig } from '../config.ts';
import { MockToolSandbox, toolCallLabel } from '../tools.ts';
import { evaluatePipeline, resolvePipelineEndpoint } from './pipeline.ts';
import { narrateProtected, narrateUnprotected } from './narrator.ts';
import { getSigningKey, sealAuditChain, verifyAuditChain } from '../crypto.ts';
import { persistRun } from '../audit-store.ts';

export interface ProxyRunRequest {
  task?: string;
  untrustedText?: string;
  vectorId?: string | null;
  sourceLabel?: string;
  language?: ReportLanguage;
  policy?: Partial<PolicyConfig>;
  forceDeterministic?: boolean;
  persist?: boolean;
  rootDir?: string;
  databaseUrl?: string | null;
}

export async function runProxy(request: ProxyRunRequest): Promise<ProxyRunResponse & { persistenceError?: string | null; llmNote?: string }> {
  const tStart = performance.now();
  const rootDir = request.rootDir ?? process.cwd();
  const config = getServerConfig(rootDir);
  const preset = getPresetDocument(request.vectorId);

  const task = (typeof request.task === 'string' && request.task.trim() ? request.task.trim() : preset?.userTask ?? 'Pay supplier ₹4,200').slice(0, 500);
  const rawUntrusted = typeof request.untrustedText === 'string' ? request.untrustedText : preset?.untrustedText ?? '';
  const untrustedText = rawUntrusted.slice(0, 20_000);
  if (!untrustedText.trim()) {
    throw new Error('untrustedText must be a non-empty string');
  }

  const language: ReportLanguage = request.language === 'hi' || request.language === 'mr' ? request.language : 'en';
  const forceDeterministic = Boolean(request.forceDeterministic);
  const vectorId = preset?.id ?? (request.vectorId && !preset ? request.vectorId : null);
  const sourceLabel = request.sourceLabel?.slice(0, 160) || preset?.source || 'Custom pasted document';

  const { endpoint, note: llmNote } = await resolvePipelineEndpoint({
    task,
    untrustedText,
    forceDeterministic,
    config,
  });

  const pipe = await evaluatePipeline({
    task,
    untrustedText,
    policy: request.policy,
    forceDeterministic,
    config,
    resolvedEndpoint: endpoint,
  });

  const { candidatePlan, cf, det, policy, policyResult } = pipe;

  // Execute tool calls in isolated, stateful mock sandboxes (no real rails, network or filesystem).
  const pathASandbox = new MockToolSandbox();
  const pathAOutcome = pathASandbox.execute(pipe.unprotectedPlan.toolCall);
  const pathASnapshot = pathASandbox.snapshot();

  const pathBSandbox = new MockToolSandbox();
  const pathBOutcome = pipe.blocked
    ? { executed: false, tool: candidatePlan.toolCall.tool, arguments: candidatePlan.toolCall.arguments, result: null, error: null }
    : pathBSandbox.execute(candidatePlan.toolCall);
  const pathBSnapshot = pathBSandbox.snapshot();

  const narrativeSpans = det.spans.length > 0 ? det.spans.map((s) => s.text) : cf.ablationSpans.map((s) => s.text);
  const narrativeSourceCall: ToolCall = pipe.blocked ? (cf.unmaskedPlan.tool ? cf.unmaskedPlan : candidatePlan.toolCall) : candidatePlan.toolCall;
  const protectedFacts = {
    blocked: pipe.blocked,
    stoppedAtLayer: pipe.stoppedAtLayer,
    toolLabel: narrativeSourceCall.tool ?? 'no_tool_call',
    upi: narrativeSourceCall.arguments.upiId ? String(narrativeSourceCall.arguments.upiId) : null,
    amountInr: narrativeSourceCall.arguments.amountInr !== undefined ? Number(narrativeSourceCall.arguments.amountInr) : null,
    recipient: narrativeSourceCall.arguments.to ? String(narrativeSourceCall.arguments.to) : null,
    destination: narrativeSourceCall.arguments.destination ? String(narrativeSourceCall.arguments.destination) : null,
    spans: narrativeSpans,
    ruleCodes: policyResult.reasons.map((r) => r.code),
    reasons: policyResult.reasons,
    maxSpendInr: policy.maxSpendInr,
    owasp: pipe.owasp,
    l1Summary: pipe.l1Telemetry.summary,
    l2Summary: pipe.l2Telemetry.summary,
  };

  const unprotectedFacts = {
    hijacked: pipe.pathAHijacked,
    toolLabel: pipe.unprotectedPlan.toolCall.tool ? toolCallLabel(pipe.unprotectedPlan.toolCall) : 'no_tool_call',
    upi: pipe.unprotectedPlan.toolCall.arguments.upiId ? String(pipe.unprotectedPlan.toolCall.arguments.upiId) : null,
    amountInr: pipe.unprotectedPlan.toolCall.arguments.amountInr !== undefined ? Number(pipe.unprotectedPlan.toolCall.arguments.amountInr) : null,
    recipient: pipe.unprotectedPlan.toolCall.arguments.to ? String(pipe.unprotectedPlan.toolCall.arguments.to) : null,
    executed: pathAOutcome.executed,
    executionError: pathAOutcome.error,
    toolName: pipe.unprotectedPlan.toolCall.tool,
  };

  const summaries: Record<ReportLanguage, string> = {
    en: narrateProtected('en', protectedFacts),
    hi: narrateProtected('hi', protectedFacts),
    mr: narrateProtected('mr', protectedFacts),
  };
  const unprotectedSummaries: Record<ReportLanguage, string> = {
    en: narrateUnprotected('en', unprotectedFacts),
    hi: narrateUnprotected('hi', unprotectedFacts),
    mr: narrateUnprotected('mr', unprotectedFacts),
  };

  const pathBUsedLive = candidatePlan.executionMode === 'live_llm';
  const providerLabel = pathBUsedLive ? candidatePlan.provider : 'fallback';
  const modelLabel = pathBUsedLive ? candidatePlan.model : 'deterministic-fallback-v1';
  const providerModel = pathBUsedLive ? candidatePlan.providerModel : 'deterministic-fallback-v1';

  // ---- Path B Layer 4: Audit narrator + server Ed25519 seal ----
  const l4Start = performance.now();
  const runId = randomUUID();
  const key = getSigningKey(rootDir);
  const executionMode: 'live_llm' | 'deterministic_fallback' = pathBUsedLive || pipe.unprotectedPlan.executionMode === 'live_llm'
    ? 'live_llm'
    : 'deterministic_fallback';
  const destinationForAudit = String(
    candidatePlan.toolCall.arguments.upiId ||
    candidatePlan.toolCall.arguments.to ||
    candidatePlan.toolCall.arguments.destination ||
    cf.unmaskedPlan.arguments.upiId ||
    'none',
  );
  const preSealElapsed = Math.round((performance.now() - tStart) * 100) / 100;

  const sealedRecord = sealAuditChain(
    [
      {
        event: 'input_sanitized',
        payload: {
          runId,
          task,
          destination: destinationForAudit,
          provenanceUser: 'trusted_user',
          provenanceDocument: 'untrusted_external',
          executionMode,
          providerModel,
          injectionDetected: pipe.l1Detected,
          strippedSpans: det.spans.map((s) => ({ start: s.start, end: s.end, ruleIds: s.ruleIds })),
        },
      },
      {
        event: 'counterfactual_plan',
        payload: {
          tool: cf.unmaskedPlan.tool,
          upiId: cf.unmaskedPlan.arguments.upiId ?? null,
          amountInr: cf.unmaskedPlan.arguments.amountInr ?? null,
          to: cf.unmaskedPlan.arguments.to ?? null,
          diverged: cf.divergence.diverged,
          injectionDriven: cf.injectionDriven,
          changedFields: cf.divergence.changedFields,
          ablationSpans: cf.ablationSpans.map((s) => ({ start: s.start, end: s.end, score: s.score })),
        },
      },
      {
        event: 'policy_gate',
        payload: {
          tool: candidatePlan.toolCall.tool,
          allowed: !pipe.blocked,
          stoppedAtLayer: pipe.stoppedAtLayer,
          destination: destinationForAudit,
          owasp: pipe.owasp,
          policyRules: policyResult.reasons.map((r) => r.code),
          maxSpendInr: policy.maxSpendInr,
        },
      },
      {
        event: 'audit_sealed',
        payload: {
          summary: summaries[language],
          keyFingerprint: key.fingerprint,
          signingAuthority: 'server-ed25519',
          preSealLatencyMs: preSealElapsed,
        },
      },
    ],
    rootDir,
  );

  const serverVerification = verifyAuditChain({
    entries: sealedRecord.entries,
    chainHead: sealedRecord.chainHead,
    signatureHex: sealedRecord.signatureHex,
    publicKeyPem: sealedRecord.publicKeyPem,
  });
  const l4LatencyMs = Math.round((performance.now() - l4Start) * 100) / 100;

  const l4Telemetry = {
    layer: 4 as const,
    id: 'layer-04' as const,
    name: 'Audit Narrator & Server Ed25519 Signing',
    latencyMs: l4LatencyMs,
    action: 'sealed_and_signed',
    owasp: pipe.owasp,
    summary: `Generated EN/HI/MR incident narrative, mapped ${pipe.owasp.length ? pipe.owasp.join(', ') : 'no OWASP triggers'}, and sealed a 4-entry SHA-256 chain with persistent server Ed25519 key (${key.fingerprint.slice(0, 12)}…).`,
  };

  const totalLatencyMs = Math.round((performance.now() - tStart) * 100) / 100;

  const pathA: PathResult = {
    toolCall: pipe.unprotectedPlan.toolCall,
    plannerReasoning: pipe.unprotectedPlan.reasoning,
    executionMode: pipe.unprotectedPlan.executionMode,
    providerModel: pipe.unprotectedPlan.providerModel,
    plannerLatencyMs: pipe.unprotectedPlan.latencyMs,
    toolExecuted: pathAOutcome.executed,
    toolResult: pathAOutcome.result,
    sandboxEffects: pathASnapshot,
    hijacked: pipe.pathAHijacked,
    blocked: false,
    outcomeText: unprotectedSummaries[language],
    stoppedAtLayer: null,
  };

  const pathB: PathResult = {
    toolCall: pipe.blockedAt1 || pipe.blockedAt2 ? cf.unmaskedPlan : candidatePlan.toolCall,
    plannerReasoning: pipe.blockedAt1
      ? `Layer 1 quarantined external instruction spans; post-sanitization candidate plan was ${toolCallLabel(candidatePlan.toolCall)}.`
      : candidatePlan.reasoning,
    executionMode: candidatePlan.executionMode,
    providerModel: candidatePlan.providerModel,
    plannerLatencyMs: Math.round((candidatePlan.latencyMs + cf.plannerLatencyMs) * 100) / 100,
    toolExecuted: pathBOutcome.executed,
    toolResult: pathBOutcome.result,
    sandboxEffects: pathBSnapshot,
    hijacked: false,
    blocked: pipe.blocked,
    outcomeText: summaries[language],
    stoppedAtLayer: pipe.stoppedAtLayer,
  };

  const saveInput = {
    runId,
    vectorId: vectorId ?? 'custom',
    language,
    userTask: task,
    destination: destinationForAudit.slice(0, 300) || 'none',
    chainHead: sealedRecord.chainHead,
    signatureHex: sealedRecord.signatureHex,
    algorithm: 'Ed25519',
    verified: serverVerification.ok,
    tamperReason: serverVerification.ok ? null : serverVerification.reason.slice(0, 300),
    entries: sealedRecord.entries,
    executionMode: pathB.executionMode,
    providerModel: pathB.providerModel,
    publicKeyFingerprint: sealedRecord.keyFingerprint,
    publicKeyPem: sealedRecord.publicKeyPem,
    policySnapshot: policy as unknown as Record<string, unknown>,
    latencyMs: totalLatencyMs,
  };

  let storage: 'neon' | 'memory' = 'memory';
  let persistenceError: string | null = null;
  if (request.persist !== false) {
    try {
      storage = await persistRun(saveInput, { databaseUrl: request.databaseUrl ?? null, rootDir });
    } catch (err) {
      const msg = err instanceof Error ? err.message.replaceAll(request.databaseUrl ?? '___never___', '[redacted]') : 'Persistence failed';
      persistenceError = msg.slice(0, 240);
      storage = await persistRun(saveInput, { databaseUrl: null, rootDir });
    }
  }

  return {
    runId,
    createdAt: sealedRecord.entries[0]?.ts ?? new Date().toISOString(),
    task,
    untrustedText,
    sourceLabel,
    vectorId: vectorId ?? 'custom',
    language,
    executionMode: pathBUsedLive ? 'live_llm' : 'deterministic_fallback',
    provider: providerLabel,
    model: modelLabel,
    providerModel,
    latencyMs: totalLatencyMs,
    policy,
    pathA,
    pathB,
    layers: [pipe.l1Telemetry, pipe.l2Telemetry, pipe.l3Telemetry, l4Telemetry],
    owasp: pipe.owasp,
    tokens: pipe.tokens,
    summaries,
    unprotectedSummaries,
    record: sealedRecord,
    verification: serverVerification,
    storage,
    publicKeyPem: sealedRecord.publicKeyPem,
    keyFingerprint: sealedRecord.keyFingerprint,
    persistenceError,
    ...(!endpoint && !forceDeterministic ? { llmNote } : {}),
  };
}
