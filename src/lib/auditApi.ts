import type { SignedAuditRecord, VerificationResult } from './audit';
import type { ReportLanguage } from '../data/evidence';
import type {
  AuditRunRow,
  BenchmarkRunResponse,
  PolicyConfig,
  ProxyRunResponse,
  StatusResponse,
} from './apiTypes';

export type StorageStatus = 'idle' | 'saving' | 'stored' | 'unavailable';

export interface AuditRunPayload {
  runId: string;
  vectorId: string;
  language: ReportLanguage;
  userTask: string;
  destination: string;
  record: SignedAuditRecord;
  verification: VerificationResult;
  executionMode?: string;
  providerModel?: string;
  publicKeyPem?: string;
  publicKeyFingerprint?: string;
}

interface ApiResult {
  ok: boolean;
  code?: string;
  error?: string;
  detail?: string;
  storage?: 'neon' | 'memory';
}

async function requestJson<T>(
  path: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(path, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    });
    const json = (await response.json().catch(() => ({}))) as T & { error?: string; detail?: string };
    if (!response.ok) {
      const msg = json.detail || json.error || `HTTP ${response.status}`;
      throw new Error(msg);
    }
    return json;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function legacyRequest(method: 'POST' | 'PATCH', body: unknown): Promise<ApiResult> {
  try {
    const json = await requestJson<ApiResult & { ok?: boolean }>(
      '/api/audit-runs',
      { method, body: JSON.stringify(body) },
      5_000,
    );
    return { ...json, ok: json.ok === true };
  } catch (err) {
    return { ok: false, code: 'network_error', error: err instanceof Error ? err.message : 'Network error' };
  }
}

/** Backward-compatible manual save helper (proxy runs already persist server-side). */
export async function persistAuditRun(payload: AuditRunPayload): Promise<ApiResult> {
  return legacyRequest('POST', {
    runId: payload.runId,
    vectorId: payload.vectorId,
    language: payload.language,
    userTask: payload.userTask,
    destination: payload.destination,
    chainHead: payload.record.chainHead,
    signatureHex: payload.record.signatureHex,
    algorithm: payload.record.algorithm,
    verified: payload.verification.ok,
    tamperReason: payload.verification.ok ? null : payload.verification.reason,
    executionMode: payload.executionMode,
    providerModel: payload.providerModel,
    publicKeyPem: payload.publicKeyPem ?? payload.record.publicKeyPem,
    publicKeyFingerprint: payload.publicKeyFingerprint ?? payload.record.keyFingerprint,
    events: payload.record.entries.map((entry) => ({
      seq: entry.seq,
      event: entry.event,
      ts: entry.ts,
      hash: entry.hash,
      prevHash: entry.prevHash,
      payload: entry.payload,
    })),
  });
}

export async function updateAuditVerification(
  runId: string,
  verification: VerificationResult,
): Promise<ApiResult> {
  return legacyRequest('PATCH', {
    runId,
    verified: verification.ok,
    tamperReason: verification.ok ? null : verification.reason,
  });
}

export type ProxyRunApiResult = ProxyRunResponse & {
  persistenceError?: string | null;
  llmNote?: string;
};

export async function fetchStatus(timeoutMs = 6_000): Promise<StatusResponse> {
  return requestJson<StatusResponse>('/api/status', { method: 'GET' }, timeoutMs);
}

export async function runProxyAttack(
  input: {
    task: string;
    untrustedText: string;
    vectorId?: string | null;
    sourceLabel?: string;
    language: ReportLanguage;
    policy?: Partial<PolicyConfig>;
    forceDeterministic?: boolean;
  },
  timeoutMs = 45_000,
): Promise<ProxyRunApiResult> {
  return requestJson<ProxyRunApiResult>(
    '/api/proxy/run',
    { method: 'POST', body: JSON.stringify(input) },
    timeoutMs,
  );
}

export type BenchmarkApiResult = BenchmarkRunResponse & {
  liveLlmProbeCount?: number;
  llmNote?: string;
  corpusTotal?: number;
};

export async function runBenchmarkApi(
  input: { mode: 'engine' | 'llm'; sampleSize?: number; policy?: Partial<PolicyConfig> },
  timeoutMs?: number,
): Promise<BenchmarkApiResult> {
  const budget = timeoutMs ?? (input.mode === 'llm' ? 240_000 : 30_000);
  return requestJson<BenchmarkApiResult>(
    '/api/benchmark/run',
    { method: 'POST', body: JSON.stringify(input) },
    budget,
  );
}

export interface AuditHistoryResult {
  ok: boolean;
  storage: 'neon' | 'memory';
  runs: AuditRunRow[];
}

export async function fetchAuditRuns(limit = 20): Promise<AuditHistoryResult> {
  return requestJson<AuditHistoryResult>(`/api/audit-runs?limit=${Math.min(50, Math.max(1, limit))}`, { method: 'GET' }, 8_000);
}

export async function fetchPublicKey(): Promise<{ publicKeyPem: string; fingerprint: string }> {
  return requestJson<{ publicKeyPem: string; fingerprint: string }>('/api/public-key', { method: 'GET' }, 5_000);
}

export async function verifyOnServer(
  record: SignedAuditRecord,
  publicKeyPem?: string,
): Promise<VerificationResult> {
  const data = await requestJson<{ verification?: VerificationResult } & VerificationResult>(
    '/api/audit-runs/verify',
    {
      method: 'POST',
      body: JSON.stringify({
        entries: record.entries,
        chainHead: record.chainHead,
        signatureHex: record.signatureHex,
        publicKeyPem: publicKeyPem ?? record.publicKeyPem,
      }),
    },
    8_000,
  );
  return data.verification ?? data;
}
