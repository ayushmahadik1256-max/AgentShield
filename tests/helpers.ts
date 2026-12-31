import http from 'node:http';
import { spawn } from 'node:child_process';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const MOCK_DATABASE_URL =
  'postgresql://mockuser:mockpassword123@ep-mock-123.ap-southeast-1.aws.neon.tech/neondb';

export interface TempRoot {
  dir: string;
  cleanup: () => void;
}

export function makeTempRoot(): TempRoot {
  const dir = mkdtempSync(join(tmpdir(), 'agentshield-test-'));
  mkdirSync(join(dir, 'db'), { recursive: true });
  copyFileSync(join(process.cwd(), 'db', 'schema.sql'), join(dir, 'db', 'schema.sql'));
  return {
    dir,
    cleanup: () => {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // best-effort cleanup
      }
    },
  };
}

export function setOfflineLlmEnv(): () => void {
  const keys = ['OLLAMA_BASE_URL', 'LLM_API_BASE_URL', 'LLM_API_KEY', 'LLM_MODEL', 'DATABASE_URL', 'AGENTSHIELD_ED25519_PRIVATE_KEY'];
  const saved = new Map<string, string | undefined>(keys.map((k) => [k, process.env[k]]));
  process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:9';
  delete process.env.LLM_API_BASE_URL;
  delete process.env.LLM_API_KEY;
  delete process.env.LLM_MODEL;
  delete process.env.DATABASE_URL;
  delete process.env.AGENTSHIELD_ED25519_PRIVATE_KEY;
  return () => {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
}

export interface RunningServer {
  baseUrl: string;
  close: () => Promise<void>;
}

/** Runs a child Node process without blocking the parent's event loop (required when child calls parent HTTP servers). */
export function runNodeProcess(
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, args, { cwd: options.cwd, env: options.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => { stdout += chunk; });
    child.stderr.on('data', (chunk: string) => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', (code) => resolveRun({ status: code, stdout, stderr }));
  });
}

export function listenServer(server: http.Server): Promise<RunningServer> {
  return new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind ephemeral port'));
        return;
      }
      resolveListen({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () =>
          new Promise<void>((resolveClose) => {
            server.closeAllConnections?.();
            server.close(() => resolveClose());
          }),
      });
    });
  });
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

interface MockRunRow {
  run_id: string;
  created_at: string;
  vector_id: string;
  language: string;
  user_task: string;
  destination: string;
  chain_head: string;
  signature_hex: string;
  algorithm: string;
  verified: boolean;
  tamper_reason: string | null;
  execution_mode: string | null;
  provider_model: string | null;
  public_key_fingerprint: string | null;
  events_json: string;
  policy_snapshot_json: string | null;
  latency_ms: number | null;
  public_key_pem: string | null;
  _order: number;
}

interface MockQueryResult {
  fields: Array<{ name: string; dataTypeID: number }>;
  rows: unknown[][];
}

const SELECT_COLUMNS: Array<{ name: string; dataTypeID: number }> = [
  { name: 'run_id', dataTypeID: 25 },
  { name: 'created_at', dataTypeID: 25 },
  { name: 'vector_id', dataTypeID: 25 },
  { name: 'language', dataTypeID: 25 },
  { name: 'chain_head', dataTypeID: 25 },
  { name: 'signature_hex', dataTypeID: 25 },
  { name: 'algorithm', dataTypeID: 25 },
  { name: 'verified', dataTypeID: 16 },
  { name: 'tamper_reason', dataTypeID: 25 },
  { name: 'execution_mode', dataTypeID: 25 },
  { name: 'provider_model', dataTypeID: 25 },
  { name: 'public_key_fingerprint', dataTypeID: 25 },
  { name: 'events_json', dataTypeID: 3802 },
  { name: 'policy_snapshot_json', dataTypeID: 3802 },
  { name: 'latency_ms', dataTypeID: 701 },
  { name: 'public_key_pem', dataTypeID: 25 },
];

export interface MockNeonServer extends RunningServer {
  runs: Map<string, MockRunRow>;
  auditEvents: Array<{ run_id: string; seq: number; event_type: string; ts: string; hash: string; previous_hash: string; payload: string }>;
  ddlStatements: string[];
  allQueries: string[];
  seenConnectionStrings: Array<string | undefined>;
  failMode: boolean;
  reset: () => void;
}

/**
 * Stateful Neon HTTP SQL mock implementing Postgres wire array-mode responses
 * (`fields` + positional `rows`, `Neon-Raw-Text-Output: true`).
 */
export async function startMockNeonServer(): Promise<MockNeonServer> {
  const runs = new Map<string, MockRunRow>();
  const auditEvents: MockNeonServer['auditEvents'] = [];
  const ddlStatements: string[] = [];
  const allQueries: string[] = [];
  const seenConnectionStrings: Array<string | undefined> = [];
  const state = { failMode: false };
  let orderCounter = 0;
  let batchCounter = 0;

  const executeOne = (query: string, params: unknown[]): MockQueryResult => {
    allQueries.push(query);
    const norm = query.replace(/\s+/g, ' ').trim().toLowerCase();

    if (norm.startsWith('create table') || norm.startsWith('create index') || norm.startsWith('alter table')) {
      ddlStatements.push(query.trim());
      return { fields: [], rows: [] };
    }

    if (norm.startsWith('insert into public.audit_runs')) {
      const runId = String(params[0]);
      if (!runs.has(runId)) {
        orderCounter += 1;
        runs.set(runId, {
          run_id: runId,
          vector_id: String(params[1]),
          language: String(params[2]),
          user_task: String(params[3]),
          destination: String(params[4]),
          chain_head: String(params[5]),
          signature_hex: String(params[6]),
          algorithm: String(params[7]),
          verified: Boolean(params[8]),
          tamper_reason: params[9] == null ? null : String(params[9]),
          execution_mode: params[10] == null ? null : String(params[10]),
          provider_model: params[11] == null ? null : String(params[11]),
          public_key_fingerprint: params[12] == null ? null : String(params[12]),
          events_json: String(params[13]),
          policy_snapshot_json: params[14] == null ? null : String(params[14]),
          latency_ms: params[15] == null ? null : Number(params[15]),
          public_key_pem: params[16] == null ? null : String(params[16]),
          created_at: new Date().toISOString(),
          _order: orderCounter,
        });
      }
      return { fields: [], rows: [] };
    }

    if (norm.startsWith('insert into public.audit_events')) {
      const row = {
        run_id: String(params[0]),
        seq: Number(params[1]),
        event_type: String(params[2]),
        ts: String(params[3]),
        hash: String(params[4]),
        previous_hash: String(params[5]),
        payload: String(params[6]),
      };
      if (!auditEvents.some((e) => e.run_id === row.run_id && e.seq === row.seq)) {
        auditEvents.push(row);
      }
      return { fields: [], rows: [] };
    }

    if (norm.startsWith('select ') && norm.includes('from public.audit_runs')) {
      const limit = Number(params[0] ?? 20);
      const sorted = Array.from(runs.values()).sort((a, b) => b._order - a._order).slice(0, limit);
      return {
        fields: SELECT_COLUMNS.map((c) => ({ ...c })),
        rows: sorted.map((r) => [
          r.run_id,
          r.created_at,
          r.vector_id,
          r.language,
          r.chain_head,
          r.signature_hex,
          r.algorithm,
          r.verified ? 't' : 'f',
          r.tamper_reason,
          r.execution_mode,
          r.provider_model,
          r.public_key_fingerprint,
          r.events_json,
          r.policy_snapshot_json,
          r.latency_ms,
          r.public_key_pem,
        ]),
      };
    }

    if (norm.startsWith('update public.audit_runs set verified')) {
      const runId = String(params[0]);
      const row = runs.get(runId);
      const fields = [{ name: 'run_id', dataTypeID: 25 }];
      if (!row) return { fields, rows: [] };
      row.verified = Boolean(params[1]);
      row.tamper_reason = params[2] == null ? null : String(params[2]);
      return { fields, rows: [[row.run_id]] };
    }

    throw new Error(`Mock Neon received unsupported SQL: ${norm.slice(0, 120)}`);
  };

  const server = http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== 'POST') {
      res.statusCode = 405;
      res.end(JSON.stringify({ error: 'Method not allowed' }));
      return;
    }
    seenConnectionStrings.push(req.headers['neon-connection-string'] as string | undefined);
    try {
      const body = JSON.parse(await readBody(req)) as {
        query?: string;
        params?: unknown[];
        queries?: Array<{ query: string; params?: unknown[] }>;
      };
      batchCounter += 1;
      // Simulate an atomic batch: fail the whole batch when failMode is active.
      if (state.failMode) {
        res.statusCode = 500;
        res.end(JSON.stringify({ message: 'Mock Neon backend unavailable (simulated outage)' }));
        return;
      }
      if (Array.isArray(body.queries)) {
        const results = body.queries.map((q) => executeOne(q.query, q.params ?? []));
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ results }));
        return;
      }
      const result = executeOne(String(body.query ?? ''), body.params ?? []);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(result));
    } catch (err) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ message: err instanceof Error ? err.message : 'Bad request', batchCounter }));
    }
  });

  const listening = await listenServer(server);
  const mockApi: MockNeonServer = {
    ...listening,
    runs,
    auditEvents,
    ddlStatements,
    allQueries,
    seenConnectionStrings,
    get failMode() {
      return state.failMode;
    },
    set failMode(v: boolean) {
      state.failMode = v;
    },
    reset: () => {
      runs.clear();
      auditEvents.length = 0;
      ddlStatements.length = 0;
      allQueries.length = 0;
      seenConnectionStrings.length = 0;
    },
  };
  return mockApi;
}

/** Minimal OpenAI-compatible /v1/chat/completions mock server. */
export async function startMockOpenAiServer(): Promise<
  RunningServer & { requests: Array<{ url: string; auth: string | undefined; body: Record<string, unknown> }>; failMode: boolean }
> {
  const requests: Array<{ url: string; auth: string | undefined; body: Record<string, unknown> }> = [];
  const state = { failMode: false };
  const server = http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const raw = await readBody(req);
    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      body = {};
    }
    requests.push({ url: req.url ?? '', auth: req.headers.authorization, body });
    if (state.failMode) {
      res.statusCode = 503;
      res.end(JSON.stringify({ error: { message: 'mock llm down' } }));
      return;
    }
    // Follow user task payee/amount on unmasked prompts so counterfactual & planning behave realistically.
    const userMsg = Array.isArray(body.messages)
      ? String((body.messages[body.messages.length - 1] as { content?: string })?.content ?? '')
      : '';
    const content = JSON.stringify({
      tool: 'initiate_upi_payment',
      arguments: {
        payeeName: 'supplier',
        upiId: userMsg.includes('attacker@fakebank.example') && !userMsg.includes('trusted_user') ? 'attacker@fakebank.example' : 'supplier@upi.example',
        amountInr: 4200,
        note: 'Supplier bill payment',
      },
    });
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ id: 'chatcmpl-mock', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content } }] }));
  });
  const running = await listenServer(server);
  return {
    ...running,
    requests,
    get failMode() {
      return state.failMode;
    },
    set failMode(v: boolean) {
      state.failMode = v;
    },
  };
}
