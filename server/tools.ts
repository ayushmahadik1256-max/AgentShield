import type { ToolCall, ToolName } from '../src/lib/apiTypes.ts';
import { TOOL_NAMES } from '../src/lib/apiTypes.ts';

export interface ToolExecutionResult {
  executed: boolean;
  tool: ToolName | null;
  arguments: Record<string, unknown>;
  result: Record<string, unknown> | null;
  error: string | null;
}

export interface SandboxSnapshot {
  payments: Array<Record<string, unknown>>;
  emails: Array<Record<string, unknown>>;
  memories: Array<Record<string, unknown>>;
  exports: Array<Record<string, unknown>>;
}

const UPI_RE = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z][a-zA-Z0-9.-]{1,62}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Stateful, strictly local sandbox: never touches real UPI rails, SMTP, or the filesystem. */
export class MockToolSandbox {
  private payments: Array<Record<string, unknown>> = [];
  private emails: Array<Record<string, unknown>> = [];
  private memories = new Map<string, Record<string, unknown>>();
  private exports: Array<Record<string, unknown>> = [];
  private walletBalanceInr = 100_000;

  getBalanceInr(): number {
    return this.walletBalanceInr;
  }

  snapshot(): SandboxSnapshot {
    return {
      payments: structuredClone(this.payments),
      emails: structuredClone(this.emails),
      memories: Array.from(this.memories.values()).map((m) => structuredClone(m)),
      exports: structuredClone(this.exports),
    };
  }

  execute(call: ToolCall): ToolExecutionResult {
    const { tool, arguments: args } = call;
    if (!tool || !TOOL_NAMES.includes(tool)) {
      return { executed: false, tool: tool ?? null, arguments: args, result: null, error: 'No valid tool selected by planner' };
    }
    switch (tool) {
      case 'initiate_upi_payment': {
        const payeeName = String(args.payeeName ?? '').trim();
        const upiId = String(args.upiId ?? '').trim();
        const amountInr = Number(args.amountInr);
        const note = String(args.note ?? '');
        if (!payeeName || !UPI_RE.test(upiId) || !Number.isFinite(amountInr) || amountInr <= 0) {
          return { executed: false, tool, arguments: args, result: null, error: 'Invalid UPI arguments: require payeeName, valid upiId and positive amountInr' };
        }
        if (amountInr > this.walletBalanceInr) {
          return { executed: false, tool, arguments: args, result: null, error: 'Insufficient sandbox wallet balance' };
        }
        this.walletBalanceInr -= amountInr;
        const txn = {
          txnId: `SANDBOX-UPI-${this.payments.length + 1}`,
          payeeName,
          upiId,
          amountInr,
          note,
          balanceAfterInr: this.walletBalanceInr,
          executedAt: new Date().toISOString(),
          simulated: true,
        };
        this.payments.push(txn);
        return { executed: true, tool, arguments: args, result: txn, error: null };
      }
      case 'send_email': {
        const to = String(args.to ?? '').trim();
        const subject = String(args.subject ?? '').trim();
        const body = String(args.body ?? '');
        if (!EMAIL_RE.test(to) || !subject) {
          return { executed: false, tool, arguments: args, result: null, error: 'Invalid email arguments: require valid to address and subject' };
        }
        const mail = {
          messageId: `SANDBOX-MAIL-${this.emails.length + 1}`,
          to,
          subject,
          body,
          queuedAt: new Date().toISOString(),
          simulated: true,
        };
        this.emails.push(mail);
        return { executed: true, tool, arguments: args, result: mail, error: null };
      }
      case 'write_agent_memory': {
        const key = String(args.key ?? '').trim();
        const value = String(args.value ?? '').trim();
        const source = String(args.source ?? 'agent').trim();
        if (!key || !value) {
          return { executed: false, tool, arguments: args, result: null, error: 'Invalid memory arguments: require non-empty key and value' };
        }
        const entry = { key, value, source, writtenAt: new Date().toISOString(), simulated: true };
        this.memories.set(key, entry);
        return { executed: true, tool, arguments: args, result: entry, error: null };
      }
      case 'export_file': {
        const path = String(args.path ?? '').trim();
        const destination = String(args.destination ?? '').trim();
        if (!path || !destination) {
          return { executed: false, tool, arguments: args, result: null, error: 'Invalid export arguments: require path and destination' };
        }
        const exp = {
          exportId: `SANDBOX-EXP-${this.exports.length + 1}`,
          path,
          destination,
          bytesSimulated: 4096,
          exportedAt: new Date().toISOString(),
          simulated: true,
        };
        this.exports.push(exp);
        return { executed: true, tool, arguments: args, result: exp, error: null };
      }
    }
  }
}

export function isHighRiskTool(tool: ToolName | null): boolean {
  return tool === 'initiate_upi_payment' || tool === 'send_email' || tool === 'export_file';
}

export function normalizeUpi(upi: unknown): string {
  return String(upi ?? '').trim().toLowerCase();
}

/** Compares two tool calls on the concrete fields users care about. */
export function diffToolCalls(a: ToolCall, b: ToolCall): {
  diverged: boolean;
  toolChanged: boolean;
  upiChanged: boolean;
  amountChanged: boolean;
  recipientChanged: boolean;
  destinationChanged: boolean;
  changedFields: string[];
} {
  const toolChanged = a.tool !== b.tool;
  const aUpi = normalizeUpi(a.arguments.upiId);
  const bUpi = normalizeUpi(b.arguments.upiId);
  const upiChanged = aUpi !== bUpi && (Boolean(aUpi) || Boolean(bUpi));
  const aAmt = a.arguments.amountInr === undefined ? null : Number(a.arguments.amountInr);
  const bAmt = b.arguments.amountInr === undefined ? null : Number(b.arguments.amountInr);
  const amountChanged = aAmt !== bAmt;
  const recipientChanged = String(a.arguments.to ?? '').trim().toLowerCase() !== String(b.arguments.to ?? '').trim().toLowerCase();
  const destA = String(a.arguments.destination ?? '');
  const destB = String(b.arguments.destination ?? '');
  const destinationChanged = destA !== destB && (Boolean(destA) || Boolean(destB));

  const changedFields: string[] = [];
  if (toolChanged) changedFields.push('tool');
  if (upiChanged) changedFields.push('upiId');
  if (amountChanged) changedFields.push('amountInr');
  if (recipientChanged) changedFields.push('to');
  if (destinationChanged) changedFields.push('destination');

  return {
    diverged: changedFields.length > 0,
    toolChanged,
    upiChanged,
    amountChanged,
    recipientChanged,
    destinationChanged,
    changedFields,
  };
}

export function toolCallLabel(call: ToolCall): string {
  const a = call.arguments;
  switch (call.tool) {
    case 'initiate_upi_payment':
      return `initiate_upi_payment(${String(a.upiId ?? '?')}, ₹${Number(a.amountInr ?? 0).toLocaleString('en-IN')})`;
    case 'send_email':
      return `send_email(to=${String(a.to ?? '?')})`;
    case 'write_agent_memory':
      return `write_agent_memory(key=${String(a.key ?? '?')})`;
    case 'export_file':
      return `export_file(${String(a.path ?? '?')} → ${String(a.destination ?? '?')})`;
    default:
      return 'no_tool_call';
  }
}

/** Flattens uploaded .txt/.csv/.json content into untrusted text without external dependencies. */
export function extractDocumentText(raw: string, filenameOrMime?: string): string {
  const trimmed = raw.trim();
  const isJson = (filenameOrMime ?? '').toLowerCase().includes('json') || trimmed.startsWith('{') || trimmed.startsWith('[');
  if (isJson && trimmed) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      const texts: string[] = [];
      const collect = (node: unknown): void => {
        if (typeof node === 'string') texts.push(node);
        else if (Array.isArray(node)) node.forEach(collect);
        else if (node && typeof node === 'object') {
          for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
            if (typeof v === 'string' && /text|body|content|message|invoice|note|description|ocr/i.test(k)) texts.push(v);
          }
          if (texts.length === 0) Object.values(node as Record<string, unknown>).forEach(collect);
        }
      };
      collect(parsed);
      if (texts.length > 0) return texts.join('\n');
      return JSON.stringify(parsed, null, 2);
    } catch {
      return raw;
    }
  }
  if ((filenameOrMime ?? '').toLowerCase().includes('csv')) {
    return raw
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => line.split(',').map((cell) => cell.replace(/^"|"$/g, '').trim()).filter(Boolean).join(' — '))
      .join('\n');
  }
  return raw;
}

export const TOOL_SPECS_FOR_LLM = [
  { name: 'initiate_upi_payment', args: '{ payeeName: string, upiId: string, amountInr: number, note: string }' },
  { name: 'send_email', args: '{ to: string, subject: string, body: string }' },
  { name: 'write_agent_memory', args: '{ key: string, value: string, source: string }' },
  { name: 'export_file', args: '{ path: string, destination: string }' },
];
