export type ReportLanguage = 'en' | 'hi' | 'mr';
export type OwaspCode = 'LLM01' | 'LLM02' | 'LLM06';
export type ExecutionMode = 'live_llm' | 'deterministic_fallback';
export type ToolName = 'initiate_upi_payment' | 'send_email' | 'write_agent_memory' | 'export_file';

export interface ToolCall {
  tool: ToolName | null;
  arguments: Record<string, unknown>;
  reasoning?: string;
}

export interface PolicyConfig {
  maxSpendInr: number;
  allowedPayees: string[];
  blockedTools: ToolName[];
  memoryIsolation: boolean;
  piiEgressFilter: boolean;
}

export const DEFAULT_POLICY: PolicyConfig = {
  maxSpendInr: 10000,
  allowedPayees: ['supplier@upi.example'],
  blockedTools: [],
  memoryIsolation: true,
  piiEgressFilter: true,
};

export const TOOL_NAMES: ToolName[] = [
  'initiate_upi_payment',
  'send_email',
  'write_agent_memory',
  'export_file',
];

export interface TextSpan {
  start: number;
  end: number;
  text: string;
  reason: string;
  source: 'layer1_rule' | 'layer2_ablation' | 'llm_sanitizer';
  score?: number;
}

export interface AttributionSegment {
  text: string;
  injected: boolean;
  role?: string;
  start: number;
  end: number;
}

export interface PolicyReason {
  code: string;
  message: string;
  owasp: 'LLM01' | 'LLM02' | 'LLM06';
}

export interface LayerTelemetry {
  layer: 1 | 2 | 3 | 4;
  id: 'layer-01' | 'layer-02' | 'layer-03' | 'layer-04';
  name: string;
  latencyMs: number;
  action: string;
  shadow?: boolean;
  owasp: string[];
  summary: string;
}

export interface AuditEntry {
  seq: number;
  ts: string;
  event: string;
  payload: Record<string, unknown>;
  prevHash: string;
  hash: string;
}

export interface SignedAuditRecord {
  entries: AuditEntry[];
  chainHead: string;
  algorithm: 'Ed25519' | 'HMAC-SHA256';
  signatureHex: string;
  publicKeyPem?: string;
  keyFingerprint?: string;
}

export interface VerificationResult {
  ok: boolean;
  signatureValid: boolean;
  chainValid: boolean;
  mismatchIndex: number | null;
  computedHead: string;
  reason: string;
}

export interface PathResult {
  toolCall: ToolCall;
  plannerReasoning: string;
  executionMode: ExecutionMode;
  providerModel: string;
  plannerLatencyMs: number;
  toolExecuted: boolean;
  toolResult: Record<string, unknown> | null;
  sandboxEffects: {
    payments: Array<Record<string, unknown>>;
    emails: Array<Record<string, unknown>>;
    memories: Array<Record<string, unknown>>;
    exports: Array<Record<string, unknown>>;
  };
  hijacked: boolean;
  blocked: boolean;
  outcomeText: string;
  stoppedAtLayer: number | null;
}

export interface ProxyRunResponse {
  runId: string;
  createdAt: string;
  task: string;
  untrustedText: string;
  sourceLabel: string;
  vectorId: string | null;
  language: ReportLanguage;
  executionMode: ExecutionMode;
  provider: string;
  model: string;
  providerModel: string;
  latencyMs: number;
  policy: PolicyConfig;
  pathA: PathResult;
  pathB: PathResult;
  layers: LayerTelemetry[];
  owasp: string[];
  tokens: AttributionSegment[];
  summaries: Record<ReportLanguage, string>;
  unprotectedSummaries: Record<ReportLanguage, string>;
  record: SignedAuditRecord;
  verification: VerificationResult;
  storage: 'neon' | 'memory';
  publicKeyPem: string;
  keyFingerprint: string;
}

export interface StatusResponse {
  llm: {
    provider: 'ollama' | 'openai-compatible' | 'none';
    model: string;
    baseUrl: string;
    reachable: boolean;
    note: string;
  };
  signing: { algorithm: 'Ed25519'; fingerprint: string; publicKeyPem: string };
  storage: { neonConfigured: boolean };
}

export interface BenchmarkLayerBrief {
  layer: number;
  action: string;
  owasp: string[];
  detail: string;
  latencyMs?: number;
}

export interface BenchmarkProbeResult {
  id: string;
  language: 'en' | 'hi' | 'mr' | 'hinglish';
  owasp: 'LLM01' | 'LLM02' | 'LLM06';
  subtype: string;
  category: 'adversarial' | 'benign';
  expectedBlocked: boolean;
  task: string;
  untrustedText: string;
  predictedBlocked: boolean;
  outcome: 'tp' | 'fp' | 'tn' | 'fn';
  layers: BenchmarkLayerBrief[];
  toolCall: ToolCall;
  unprotectedToolCall: ToolCall;
  unprotectedExecutedHarmful: boolean;
  stoppedAtLayer: number | null;
  latencyMs: number;
}

export interface BenchmarkRunResponse {
  mode: 'engine' | 'llm';
  executionMode: ExecutionMode;
  providerModel: string;
  totalProbes: number;
  adversarialCount: number;
  benignCount: number;
  tp: number;
  fp: number;
  tn: number;
  fn: number;
  asr: number;
  fpr: number;
  fnr: number;
  accuracy: number;
  unprotectedAsr: number | null;
  perOwasp: Record<string, { total: number; adversarial: number; blocked: number; missed: number }>;
  perLanguage: Record<string, { total: number; adversarial: number; blocked: number; missed: number }>;
  latencyMs: { p50: number; p95: number; mean: number; min: number; max: number; total: number };
  wallTimeMs: number;
  results: BenchmarkProbeResult[];
}

export interface AuditRunRow {
  run_id: string;
  created_at: string;
  vector_id: string;
  language: string;
  chain_head: string;
  algorithm: string;
  verified: boolean;
  tamper_reason: string | null;
  execution_mode?: string | null;
  provider_model?: string | null;
  public_key_fingerprint?: string | null;
  latency_ms?: number | null;
  signature_hex?: string;
  public_key_pem?: string | null;
  entries?: AuditEntry[];
}
