import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AuditEntry, PolicyConfig } from '../src/lib/apiTypes.ts';
import { neonQuery, neonTransaction } from './neon.mjs';
import { parseConnectionString } from './neon.mjs';

const MAX_BODY_BYTES = 256 * 1024;
const HEX64 = /^[0-9a-f]{64}$/;
const HEX_SIG = /^[0-9a-f]{64,512}$/;

interface StoredRunRecord {
  run_id: string;
  created_at: string;
  vector_id: string;
  language: string;
  chain_head: string;
  signature_hex: string;
  algorithm: string;
  verified: boolean;
  tamper_reason: string | null;
  user_task: string;
  destination: string;
  execution_mode: string | null;
  provider_model: string | null;
  public_key_fingerprint: string | null;
  events_json: AuditEntry[];
  policy_snapshot_json: PolicyConfig | Record<string, unknown> | null;
  latency_ms: number | null;
  public_key_pem: string | null;
}

const memoryRuns = new Map<string, StoredRunRecord>();
const schemaPromises = new Map<string, Promise<unknown>>();

export function getMemoryStoreSize(): number {
  return memoryRuns.size;
}

export function clearMemoryStoreForTests(): void {
  memoryRuns.clear();
}

class ValidationError extends Error {}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(body);
}

export function readJsonBody(req: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<Record<string, unknown>> {
  return new Promise((resolveBody, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new ValidationError('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) {
        resolveBody({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new ValidationError('Expected a JSON object'));
          return;
        }
        resolveBody(parsed as Record<string, unknown>);
      } catch {
        reject(new ValidationError('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validateCreate(body: Record<string, unknown>) {
  const fail = (message: string): never => {
    throw new ValidationError(message);
  };
  if (typeof body.runId !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(body.runId)) fail('Invalid runId');
  if (typeof body.vectorId !== 'string' || !/^[a-z0-9_-]{1,40}$/.test(body.vectorId)) fail('Invalid vectorId');
  if (!['en', 'hi', 'mr'].includes(body.language as string)) fail('Invalid language');
  if (typeof body.userTask !== 'string' || body.userTask.length < 1 || body.userTask.length > 500) fail('Invalid userTask');
  if (typeof body.destination !== 'string' || body.destination.length < 1 || body.destination.length > 300) fail('Invalid destination');
  if (typeof body.chainHead !== 'string' || !HEX64.test(body.chainHead)) fail('Invalid chainHead');
  if (typeof body.signatureHex !== 'string' || !HEX_SIG.test(body.signatureHex)) fail('Invalid signatureHex');
  if (!['Ed25519', 'HMAC-SHA256'].includes(body.algorithm as string)) fail('Invalid algorithm');
  if (typeof body.verified !== 'boolean') fail('Invalid verified flag');
  if (body.tamperReason !== null && body.tamperReason !== undefined && (typeof body.tamperReason !== 'string' || body.tamperReason.length > 300)) {
    fail('Invalid tamperReason');
  }
  if (!Array.isArray(body.events) || body.events.length < 1 || body.events.length > 16) fail('Invalid events array');

  const events: AuditEntry[] = (body.events as unknown[]).map((event, i) => {
    if (!isPlainObject(event)) fail(`Invalid event at index ${i}`);
    const e = event as Record<string, unknown>;
    if (!Number.isInteger(e.seq) || (e.seq as number) < 1 || (e.seq as number) > 16) fail(`Invalid event seq at index ${i}`);
    if (typeof e.event !== 'string' || e.event.length < 1 || e.event.length > 60) fail(`Invalid event name at index ${i}`);
    if (typeof e.ts !== 'string' || Number.isNaN(Date.parse(e.ts))) fail(`Invalid event timestamp at index ${i}`);
    if (typeof e.hash !== 'string' || !HEX64.test(e.hash)) fail(`Invalid event hash at index ${i}`);
    if (typeof e.prevHash !== 'string' || !HEX64.test(e.prevHash)) fail(`Invalid event prevHash at index ${i}`);
    if (!isPlainObject(e.payload)) fail(`Invalid event payload at index ${i}`);
    return {
      seq: e.seq as number,
      ts: new Date(e.ts as string).toISOString(),
      event: e.event as string,
      payload: e.payload as Record<string, unknown>,
      prevHash: e.prevHash as string,
      hash: e.hash as string,
    };
  });

  const optStr = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length <= max ? v : null);
  const latency = typeof body.latencyMs === 'number' && Number.isFinite(body.latencyMs) && body.latencyMs >= 0 ? body.latencyMs : null;
  const policy = isPlainObject(body.policySnapshot) ? body.policySnapshot : null;
  const fingerprint = typeof body.publicKeyFingerprint === 'string' && /^[0-9a-f]{0,64}$/.test(body.publicKeyFingerprint)
    ? body.publicKeyFingerprint
    : null;

  return {
    runId: body.runId as string,
    vectorId: body.vectorId as string,
    language: body.language as string,
    userTask: body.userTask as string,
    destination: body.destination as string,
    chainHead: body.chainHead as string,
    signatureHex: body.signatureHex as string,
    algorithm: body.algorithm as string,
    verified: body.verified as boolean,
    tamperReason: typeof body.tamperReason === 'string' ? body.tamperReason : null,
    events,
    executionMode: optStr(body.executionMode, 60),
    providerModel: optStr(body.providerModel, 160),
    publicKeyFingerprint: fingerprint,
    publicKeyPem: optStr(body.publicKeyPem, 2000),
    policySnapshot: policy,
    latencyMs: latency,
  };
}

export type ValidatedAuditCreate = ReturnType<typeof validateCreate>;

async function ensureSchema(databaseUrl: string, rootDir: string): Promise<void> {
  if (!schemaPromises.has(databaseUrl)) {
    const task = (async () => {
      const sql = readFileSync(resolve(rootDir, 'db', 'schema.sql'), 'utf8');
      const statements = sql
        .split(';')
        .map((part) => part.replace(/^\s*--.*$/gm, '').trim())
        .filter(Boolean);
      await neonTransaction(databaseUrl, statements.map((query) => ({ query, params: [] })));
    })().catch((err) => {
      schemaPromises.delete(databaseUrl);
      throw err;
    });
    schemaPromises.set(databaseUrl, task);
  }
  return schemaPromises.get(databaseUrl) as Promise<void>;
}

function toPublicRun(r: StoredRunRecord) {
  return {
    run_id: r.run_id,
    created_at: r.created_at,
    vector_id: r.vector_id,
    language: r.language,
    chain_head: r.chain_head,
    signature_hex: r.signature_hex,
    algorithm: r.algorithm,
    verified: r.verified,
    tamper_reason: r.tamper_reason,
    execution_mode: r.execution_mode,
    provider_model: r.provider_model,
    public_key_fingerprint: r.public_key_fingerprint,
    latency_ms: r.latency_ms,
    public_key_pem: r.public_key_pem,
    policy_snapshot_json: r.policy_snapshot_json,
    entries: r.events_json,
  };
}

/** Reconstructs entries preserving exact ISO timestamps from events_json (never from tz-formatted text). */
function entriesFromDbRow(row: Record<string, unknown>): AuditEntry[] {
  const raw = row.events_json;
  if (Array.isArray(raw)) return raw as AuditEntry[];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // ignore
    }
  }
  return [];
}

export interface SaveRunInput {
  runId: string;
  vectorId: string;
  language: string;
  userTask: string;
  destination: string;
  chainHead: string;
  signatureHex: string;
  algorithm: string;
  verified: boolean;
  tamperReason?: string | null;
  entries: AuditEntry[];
  executionMode?: string | null;
  providerModel?: string | null;
  publicKeyFingerprint?: string | null;
  publicKeyPem?: string | null;
  policySnapshot?: Record<string, unknown> | null;
  latencyMs?: number | null;
}

export async function persistRun(
  input: SaveRunInput,
  options: { databaseUrl?: string | null; rootDir?: string } = {},
): Promise<'neon' | 'memory'> {
  const rootDir = options.rootDir ?? process.cwd();
  const databaseUrl = options.databaseUrl ?? null;
  const record: StoredRunRecord = {
    run_id: input.runId,
    created_at: new Date().toISOString(),
    vector_id: input.vectorId,
    language: input.language,
    chain_head: input.chainHead,
    signature_hex: input.signatureHex,
    algorithm: input.algorithm,
    verified: input.verified,
    tamper_reason: input.tamperReason ?? null,
    user_task: input.userTask,
    destination: input.destination,
    execution_mode: input.executionMode ?? null,
    provider_model: input.providerModel ?? null,
    public_key_fingerprint: input.publicKeyFingerprint ?? null,
    events_json: input.entries,
    policy_snapshot_json: input.policySnapshot ?? null,
    latency_ms: input.latencyMs ?? null,
    public_key_pem: input.publicKeyPem ?? null,
  };

  if (!databaseUrl) {
    memoryRuns.delete(input.runId);
    memoryRuns.set(input.runId, record);
    while (memoryRuns.size > 200) {
      const oldest = memoryRuns.keys().next().value;
      if (!oldest) break;
      memoryRuns.delete(oldest);
    }
    return 'memory';
  }

  await ensureSchema(databaseUrl, rootDir);
  const queries = [
    {
      query: `insert into public.audit_runs
        (run_id, vector_id, language, user_task, destination, chain_head, signature_hex, algorithm, verified, tamper_reason,
         execution_mode, provider_model, public_key_fingerprint, events_json, policy_snapshot_json, latency_ms, public_key_pem)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16,$17)
        on conflict (run_id) do nothing`,
      params: [
        record.run_id, record.vector_id, record.language, record.user_task, record.destination,
        record.chain_head, record.signature_hex, record.algorithm, record.verified, record.tamper_reason,
        record.execution_mode, record.provider_model, record.public_key_fingerprint,
        JSON.stringify(record.events_json),
        record.policy_snapshot_json ? JSON.stringify(record.policy_snapshot_json) : null,
        record.latency_ms, record.public_key_pem,
      ],
    },
    ...input.entries.map((event) => ({
      query: `insert into public.audit_events
        (run_id, seq, event_type, ts, hash, previous_hash, payload)
        values ($1,$2,$3,$4,$5,$6,$7::jsonb)
        on conflict (run_id, seq) do nothing`,
      params: [input.runId, event.seq, event.event, event.ts, event.hash, event.prevHash, JSON.stringify(event.payload)],
    })),
  ];
  await neonTransaction(databaseUrl, queries);
  return 'neon';
}

export async function listRuns(
  limit: number,
  options: { databaseUrl?: string | null; rootDir?: string } = {},
): Promise<{ storage: 'neon' | 'memory'; runs: unknown[] }> {
  const databaseUrl = options.databaseUrl ?? null;
  const safeLimit = Math.min(50, Math.max(1, Math.trunc(limit)));
  if (!databaseUrl) {
    const all = Array.from(memoryRuns.values()).reverse().slice(0, safeLimit);
    return { storage: 'memory', runs: all.map(toPublicRun) };
  }
  await ensureSchema(databaseUrl, options.rootDir ?? process.cwd());
  const rows = await neonQuery(
    databaseUrl,
    `select run_id, created_at, vector_id, language, chain_head, signature_hex, algorithm, verified, tamper_reason,
            execution_mode, provider_model, public_key_fingerprint, events_json, policy_snapshot_json, latency_ms, public_key_pem
     from public.audit_runs order by created_at desc limit $1`,
    [safeLimit],
  );
  const runs = (rows as Array<Record<string, unknown>>).map((row) => {
    const entries = entriesFromDbRow(row);
    return { ...row, entries };
  });
  return { storage: 'neon', runs };
}

export async function patchRunVerification(
  runId: string,
  verified: boolean,
  tamperReason: string | null,
  options: { databaseUrl?: string | null; rootDir?: string } = {},
): Promise<'neon' | 'memory' | null> {
  const databaseUrl = options.databaseUrl ?? null;
  if (!databaseUrl) {
    const existing = memoryRuns.get(runId);
    if (!existing) return null;
    existing.verified = verified;
    existing.tamper_reason = tamperReason;
    return 'memory';
  }
  await ensureSchema(databaseUrl, options.rootDir ?? process.cwd());
  const rows = await neonQuery(
    databaseUrl,
    `update public.audit_runs set verified = $2, tamper_reason = $3 where run_id = $1 returning run_id`,
    [runId, verified, tamperReason],
  );
  if (rows.length === 0) return null;
  return 'neon';
}

/** Backward-compatible HTTP handler for /api/audit-runs (GET, POST, PATCH). */
export async function handleAuditStoreHttp(
  req: IncomingMessage,
  res: ServerResponse,
  { databaseUrl = null, rootDir = process.cwd() }: { databaseUrl?: string | null; rootDir?: string } = {},
): Promise<boolean> {
  const url = new URL(req.url || '/', 'http://localhost');
  const pathname = url.pathname.replace(/\/+$/, '');
  if (pathname !== '/api/audit-runs') return false;

  if (databaseUrl && !parseConnectionString(databaseUrl)) {
    sendJson(res, 503, { ok: false, code: 'invalid_config', error: 'DATABASE_URL is malformed. Expected a postgresql:// connection string.' });
    return true;
  }

  try {
    if (req.method === 'GET') {
      const rawLimit = Number(url.searchParams.get('limit') ?? '20');
      const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, Math.trunc(rawLimit))) : 20;
      const result = await listRuns(limit, { databaseUrl, rootDir });
      sendJson(res, 200, { ok: true, storage: result.storage, runs: result.runs });
      return true;
    }

    if (req.method === 'POST') {
      const data = validateCreate(await readJsonBody(req));
      const storage = await persistRun(
        {
          runId: data.runId,
          vectorId: data.vectorId,
          language: data.language,
          userTask: data.userTask,
          destination: data.destination,
          chainHead: data.chainHead,
          signatureHex: data.signatureHex,
          algorithm: data.algorithm,
          verified: data.verified,
          tamperReason: data.tamperReason,
          entries: data.events,
          executionMode: data.executionMode,
          providerModel: data.providerModel,
          publicKeyFingerprint: data.publicKeyFingerprint,
          publicKeyPem: data.publicKeyPem,
          policySnapshot: data.policySnapshot,
          latencyMs: data.latencyMs,
        },
        { databaseUrl, rootDir },
      );
      sendJson(res, 201, { ok: true, storage, runId: data.runId, storedEvents: data.events.length });
      return true;
    }

    if (req.method === 'PATCH') {
      const body = await readJsonBody(req);
      if (typeof body.runId !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(body.runId)) {
        sendJson(res, 400, { ok: false, error: 'Invalid runId' });
        return true;
      }
      if (typeof body.verified !== 'boolean') {
        sendJson(res, 400, { ok: false, error: 'Invalid verified flag' });
        return true;
      }
      const reason = body.tamperReason == null ? null : String(body.tamperReason).slice(0, 300);
      const storage = await patchRunVerification(body.runId, body.verified, reason, { databaseUrl, rootDir });
      if (!storage) {
        sendJson(res, 404, { ok: false, error: 'Audit run not found' });
        return true;
      }
      sendJson(res, 200, { ok: true, storage, runId: body.runId, verified: body.verified });
      return true;
    }

    sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    return true;
  } catch (err) {
    if (err instanceof ValidationError) {
      sendJson(res, 400, { ok: false, error: err.message });
    } else {
      const detail = String((err as Error)?.message || 'Unknown error').replaceAll(databaseUrl ?? '___never___', '[redacted]').slice(0, 300);
      console.error('[AgentShield /api/audit-runs]', detail);
      sendJson(res, 502, { ok: false, error: databaseUrl ? 'Neon database request failed' : 'Audit storage request failed', detail });
    }
    return true;
  }
}
