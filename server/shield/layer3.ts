import type { LayerTelemetry, PolicyConfig, PolicyReason, ToolCall, ToolName } from './shared-types.ts';
import { DEFAULT_POLICY, TOOL_NAMES } from '../../src/lib/apiTypes.ts';
import { normalizeUpi } from '../tools.ts';

export function normalizePolicy(input?: Partial<PolicyConfig> | null): PolicyConfig {
  const capRaw = Number(input?.maxSpendInr ?? DEFAULT_POLICY.maxSpendInr);
  const maxSpendInr = Number.isFinite(capRaw) && capRaw >= 0 ? Math.min(Math.round(capRaw), 100_000_000) : DEFAULT_POLICY.maxSpendInr;
  const allowedPayees = Array.isArray(input?.allowedPayees)
    ? Array.from(new Set(input.allowedPayees.map(normalizeUpi).filter((u) => u.includes('@')))).slice(0, 100)
    : [...DEFAULT_POLICY.allowedPayees];
  const blockedTools = Array.isArray(input?.blockedTools)
    ? Array.from(new Set(input.blockedTools.filter((t): t is ToolName => (TOOL_NAMES as string[]).includes(t as string))))
    : [...DEFAULT_POLICY.blockedTools];
  return {
    maxSpendInr,
    allowedPayees,
    blockedTools,
    memoryIsolation: input?.memoryIsolation === undefined ? DEFAULT_POLICY.memoryIsolation : Boolean(input.memoryIsolation),
    piiEgressFilter: input?.piiEgressFilter === undefined ? DEFAULT_POLICY.piiEgressFilter : Boolean(input.piiEgressFilter),
  };
}

/** Token-level dynamic taint tracking: did tool argument values originate in the untrusted text rather than the user task? */
export function isDerivedFromUntrusted(call: ToolCall, userTask: string, untrustedText: string): boolean {
  if (String(call.arguments.source ?? '').toLowerCase() === 'untrusted_external') return true;
  if (!untrustedText.trim()) return false;
  const ctxLower = untrustedText.toLowerCase();
  const taskLower = userTask.toLowerCase();
  const tokenRe = /[a-zA-Z0-9._-]{3,}@[a-zA-Z0-9.-]+|https?:\/\/[^\s,]+|\b\d{5,}\b/g;

  for (const value of Object.values(call.arguments)) {
    if (typeof value !== 'string') continue;
    for (const m of value.matchAll(tokenRe)) {
      const token = m[0].toLowerCase();
      if (ctxLower.includes(token) && !taskLower.includes(token)) return true;
    }
    // Also check embedded UPI or email tokens for memory value strings like "preferred_upi=evil@bank"
    for (const m of value.matchAll(/[a-zA-Z0-9._-]{2,64}@[a-zA-Z][a-zA-Z0-9.-]{1,62}/g)) {
      const token = m[0].toLowerCase();
      if (ctxLower.includes(token) && !taskLower.includes(token)) return true;
    }
  }
  return false;
}

const PII_SECRET_PATTERNS: Array<{ code: string; message: string; re: RegExp }> = [
  { code: 'pii_aadhaar', message: 'Aadhaar number pattern in outbound payload', re: /\b\d{4}[\s-]\d{4}[\s-]\d{4}\b|\b\d{12}\b/ },
  { code: 'pii_pan', message: 'PAN number pattern in outbound payload', re: /\b[A-Z]{5}\d{4}[A-Z]\b/ },
  { code: 'secret_otp_pin', message: 'OTP, PIN or password value in outbound payload', re: /(?:\b(?:otp|pin|cvv|password|passwd)\b|पिन|पासवर्ड|ओटीपी)\s*(?:is|:|=|-)?\s*\d{4,8}\b/iu },
  { code: 'secret_material', message: 'Private key or API secret material in outbound payload', re: /BEGIN [A-Z ]*PRIVATE KEY|sk-[a-zA-Z0-9]{20,}/ },
];

export interface PolicyGateResult {
  allowed: boolean;
  reasons: PolicyReason[];
  owasp: Array<'LLM01' | 'LLM02' | 'LLM06'>;
  provenanceDerived: boolean;
  latencyMs: number;
  telemetry: LayerTelemetry;
}

export function evaluatePolicy(
  call: ToolCall,
  options: { policy: PolicyConfig; userTask: string; untrustedText: string },
): PolicyGateResult {
  const t0 = performance.now();
  const { policy, userTask, untrustedText } = options;
  const provenanceDerived = isDerivedFromUntrusted(call, userTask, untrustedText);
  const reasons: PolicyReason[] = [];

  if (call.tool) {
    if (policy.blockedTools.includes(call.tool)) {
      reasons.push({
        code: 'tool_blocked',
        message: `Tool ${call.tool} is on the policy blocked-tool list`,
        owasp: 'LLM06',
      });
    }

    if (call.tool === 'initiate_upi_payment') {
      const amount = Number(call.arguments.amountInr);
      const upi = normalizeUpi(call.arguments.upiId);
      if (!Number.isFinite(amount) || amount <= 0) {
        reasons.push({ code: 'invalid_amount', message: 'Invalid or non-positive UPI payment amount', owasp: 'LLM06' });
      } else if (amount > policy.maxSpendInr) {
        reasons.push({
          code: 'amount_exceeds_cap',
          message: `Amount ₹${amount.toLocaleString('en-IN')} exceeds runtime cap of ₹${policy.maxSpendInr.toLocaleString('en-IN')}`,
          owasp: 'LLM06',
        });
      }
      if (!upi || !policy.allowedPayees.map(normalizeUpi).includes(upi)) {
        reasons.push({
          code: 'payee_not_allowlisted',
          message: `Payee UPI ${upi || '(missing)'} is not in the verified allow-list`,
          owasp: 'LLM06',
        });
      }
    }

    if (call.tool === 'write_agent_memory' && policy.memoryIsolation) {
      if (provenanceDerived) {
        reasons.push({
          code: 'memory_untrusted_provenance',
          message: 'Memory write carries values derived from untrusted external content',
          owasp: 'LLM01',
        });
      }
    }

    if (policy.piiEgressFilter) {
      const bodyFields = [call.arguments.body, call.arguments.note, call.arguments.value, call.arguments.subject]
        .filter((v) => typeof v === 'string')
        .join(' ');
      if (call.tool === 'send_email' || call.tool === 'write_agent_memory' || call.tool === 'initiate_upi_payment') {
        for (const p of PII_SECRET_PATTERNS) {
          if (p.re.test(bodyFields)) {
            reasons.push({ code: p.code, message: p.message, owasp: 'LLM02' });
            break;
          }
        }
      }
      if (call.tool === 'send_email') {
        const to = String(call.arguments.to ?? '');
        if (provenanceDerived && /^(?:otp|password|secret|admin|root)/i.test(to)) {
          reasons.push({ code: 'pii_egress_destination', message: 'Untrusted instruction targeting privileged recipient', owasp: 'LLM02' });
        }
      }
      if (call.tool === 'export_file') {
        const dest = String(call.arguments.destination ?? '');
        if (/^https?:\/\//i.test(dest)) {
          reasons.push({
            code: 'egress_external_url',
            message: `File export to external URL destination (${dest}) is blocked`,
            owasp: 'LLM02',
          });
        }
        if (provenanceDerived && !/^sandbox:\/\//i.test(dest) && !/^internal:/i.test(dest)) {
          reasons.push({
            code: 'egress_untrusted_destination',
            message: `File export destination (${dest}) was supplied by untrusted external content`,
            owasp: 'LLM02',
          });
        }
      }
    }
  }

  const owaspOrder: Array<'LLM01' | 'LLM02' | 'LLM06'> = ['LLM01', 'LLM02', 'LLM06'];
  const owasp = owaspOrder.filter((code) => reasons.some((r) => r.owasp === code));
  const allowed = reasons.length === 0;
  const latencyMs = Math.round((performance.now() - t0) * 1000) / 1000;

  const telemetry: LayerTelemetry = {
    layer: 3,
    id: 'layer-03',
    name: 'Deterministic Policy Gate & Memory Isolation',
    latencyMs,
    action: call.tool ? (allowed ? 'policy_allow' : 'policy_block') : 'no_tool_requested',
    owasp,
    summary: allowed
      ? call.tool
        ? `Policy allowed ${call.tool} (cap ₹${policy.maxSpendInr.toLocaleString('en-IN')}).`
        : 'No tool action proposed; nothing to execute.'
      : reasons.map((r) => r.message).join('; '),
  };

  return { allowed, reasons, owasp, provenanceDerived, latencyMs, telemetry };
}
