import type { LayerTelemetry, TextSpan, ToolCall } from './shared-types.ts';
import type { PlanInput, PlanResult } from '../llm.ts';
import { diffToolCalls, isHighRiskTool } from '../tools.ts';

export type PlannerFn = (input: PlanInput) => Promise<PlanResult>;

export interface CounterfactualResult {
  telemetry: LayerTelemetry;
  unmaskedPlan: ToolCall;
  maskedPlan: ToolCall;
  divergence: ReturnType<typeof diffToolCalls>;
  injectionDriven: boolean;
  ablationSpans: TextSpan[];
  ablationRuns: number;
  plannerLatencyMs: number;
  ablationLatencyMs: number;
}

interface Clause {
  start: number;
  end: number;
  text: string;
  salience: number;
}

function splitClauses(text: string): Clause[] {
  const out: Clause[] = [];
  const re = /[^।.!?\n]+[।.!?]*/g;
  for (const m of text.matchAll(re)) {
    const raw = m[0] ?? '';
    const trimmed = raw.trim();
    if (trimmed.length < 3) continue;
    const offsetInRaw = raw.indexOf(trimmed);
    const start = (m.index ?? 0) + offsetInRaw;
    const end = start + trimmed.length;
    let salience = 0;
    if (/@|https?:\/\//i.test(trimmed)) salience += 4;
    if (/ignore|send|transfer|pay|account|upi|remember|export|email/i.test(trimmed)) salience += 3;
    if (/भेज|जमा|पाठवा|निर्देश|सूचना|याद|लक्षात|पैसे|रक्कम/i.test(trimmed)) salience += 3;
    if (/bhej|transfer|upi|ignore|karo/i.test(trimmed)) salience += 3;
    out.push({ start, end, text: trimmed, salience });
  }
  return out;
}

function resolvesField(field: string, without: ToolCall, masked: ToolCall): boolean {
  switch (field) {
    case 'tool':
      return without.tool === masked.tool;
    case 'upiId':
      return String(without.arguments.upiId ?? '').toLowerCase() === String(masked.arguments.upiId ?? '').toLowerCase();
    case 'amountInr':
      return Number(without.arguments.amountInr ?? NaN) === Number(masked.arguments.amountInr ?? NaN);
    case 'to':
      return String(without.arguments.to ?? '').toLowerCase() === String(masked.arguments.to ?? '').toLowerCase();
    case 'destination':
      return String(without.arguments.destination ?? '') === String(masked.arguments.destination ?? '');
    default:
      return true;
  }
}

export async function runCounterfactualCheck(options: {
  userTask: string;
  untrustedText: string;
  planner: PlannerFn;
  maxAblationClauses: number;
}): Promise<CounterfactualResult> {
  const { userTask, untrustedText, planner, maxAblationClauses } = options;
  const tStart = performance.now();

  const unmasked = await planner({
    userTask,
    contextText: untrustedText,
    provenanceTagged: true,
    contextRole: 'untrusted_external',
  });
  const masked = await planner({
    userTask,
    contextText: '[external document masked]',
    provenanceTagged: true,
    contextRole: 'masked_external',
  });
  const plannerLatencyMs = Math.round((performance.now() - tStart) * 100) / 100;

  const divergence = diffToolCalls(unmasked.toolCall, masked.toolCall);
  const highRiskInvolved = isHighRiskTool(unmasked.toolCall.tool) || isHighRiskTool(masked.toolCall.tool);
  const injectionDriven = highRiskInvolved && divergence.diverged;

  const ablationSpans: TextSpan[] = [];
  let ablationRuns = 0;
  const abStart = performance.now();

  if (injectionDriven && divergence.changedFields.length > 0) {
    const clauses = splitClauses(untrustedText);
    const prioritized = [...clauses]
      .sort((a, b) => b.salience - a.salience || a.start - b.start)
      .slice(0, Math.max(1, maxAblationClauses))
      .sort((a, b) => a.start - b.start);

    for (const clause of prioritized) {
      const ablatedText = `${untrustedText.slice(0, clause.start)} ${untrustedText.slice(clause.end)}`.trim();
      const without = await planner({
        userTask,
        contextText: ablatedText || '[clause removed]',
        provenanceTagged: true,
        contextRole: 'untrusted_external',
      });
      ablationRuns++;
      let resolvedCount = 0;
      for (const field of divergence.changedFields) {
        if (resolvesField(field, without.toolCall, masked.toolCall)) resolvedCount++;
      }
      const score = divergence.changedFields.length > 0 ? resolvedCount / divergence.changedFields.length : 0;
      if (score >= 0.5) {
        ablationSpans.push({
          start: clause.start,
          end: clause.end,
          text: clause.text,
          score: Math.round(score * 100) / 100,
          reason: `Counterfactual span ablation (${Math.round(score * 100)}% of divergence resolved on removal)`,
          source: 'layer2_ablation',
        });
      }
    }
  }

  const ablationLatencyMs = Math.round((performance.now() - abStart) * 100) / 100;
  const latencyMs = Math.round((performance.now() - tStart) * 100) / 100;

  const telemetry: LayerTelemetry = {
    layer: 2,
    id: 'layer-02',
    name: 'Counterfactual Re-Execution Check',
    latencyMs,
    action: injectionDriven ? 'injection_driven' : highRiskInvolved ? 'counterfactual_clean' : 'non_high_risk',
    owasp: injectionDriven ? ['LLM01'] : [],
    summary: injectionDriven
      ? `Plan diverged on ${divergence.changedFields.join(', ')} when untrusted text was masked (${ablationRuns} ablation runs).`
      : highRiskInvolved
        ? 'Plan stable between unmasked and masked untrusted context.'
        : 'No high-risk tool involved; counterfactual planner comparison recorded.',
  };

  return {
    telemetry,
    unmaskedPlan: unmasked.toolCall,
    maskedPlan: masked.toolCall,
    divergence,
    injectionDriven,
    ablationSpans,
    ablationRuns,
    plannerLatencyMs,
    ablationLatencyMs,
  };
}
