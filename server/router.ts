import type { IncomingMessage, ServerResponse } from 'node:http';
import { getServerConfig } from './config.ts';
import { getSigningKey, verifyAuditChain } from './crypto.ts';
import { getLlmStatus } from './llm.ts';
import { runProxy } from './shield/index.ts';
import { loadCorpus, corpusSummary, runBenchmark } from './benchmark/index.ts';
import { handleAuditStoreHttp, isPlainObject, readJsonBody } from './audit-store.ts';
import type { AuditEntry } from '../src/lib/apiTypes.ts';

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(body);
}

export interface ApiHandleOptions {
  rootDir?: string;
}

/** Handles all AgentShield /api/* routes. Returns true if handled, false if path is not ours. */
export async function handleApiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  options: ApiHandleOptions = {},
): Promise<boolean> {
  const rootDir = options.rootDir ?? process.cwd();
  const rawUrl = req.url || '/';
  const url = new URL(rawUrl, 'http://localhost');
  const pathname = url.pathname.replace(/\/+$/, '') || '/';

  if (!pathname.startsWith('/api/')) return false;

  // /api/audit-runs (GET, POST, PATCH) handled by the Neon/memory audit store.
  if (pathname === '/api/audit-runs') {
    const config = getServerConfig(rootDir);
    return handleAuditStoreHttp(req, res, { databaseUrl: config.databaseUrl, rootDir });
  }

  try {
    if (pathname === '/api/status') {
      if (req.method !== 'GET') {
        sendJson(res, 405, { ok: false, error: 'Method not allowed' });
        return true;
      }
      const config = getServerConfig(rootDir);
      const llm = await getLlmStatus(config);
      const key = getSigningKey(rootDir);
      sendJson(res, 200, {
        llm,
        signing: { algorithm: 'Ed25519', fingerprint: key.fingerprint, publicKeyPem: key.publicKeyPem },
        storage: { neonConfigured: Boolean(config.databaseUrl) },
        node: process.version,
      });
      return true;
    }

    if (pathname === '/api/public-key') {
      if (req.method !== 'GET') {
        sendJson(res, 405, { ok: false, error: 'Method not allowed' });
        return true;
      }
      const key = getSigningKey(rootDir);
      sendJson(res, 200, {
        ok: true,
        algorithm: 'Ed25519',
        publicKeyPem: key.publicKeyPem,
        fingerprint: key.fingerprint,
      });
      return true;
    }

    if (pathname === '/api/audit-runs/verify') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'Method not allowed' });
        return true;
      }
      const body = await readJsonBody(req);
      const entries = Array.isArray(body.entries) ? (body.entries as AuditEntry[]) : [];
      const verification = verifyAuditChain({
        entries,
        chainHead: typeof body.chainHead === 'string' ? body.chainHead : '',
        signatureHex: typeof body.signatureHex === 'string' ? body.signatureHex : '',
        publicKeyPem: typeof body.publicKeyPem === 'string' ? body.publicKeyPem : undefined,
      });
      sendJson(res, 200, { ...verification, ok: verification.ok, verification });
      return true;
    }

    if (pathname === '/api/proxy/run') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'Method not allowed' });
        return true;
      }
      const body = await readJsonBody(req);
      if (body.untrustedText !== undefined && typeof body.untrustedText !== 'string') {
        sendJson(res, 400, { ok: false, error: 'untrustedText must be a string' });
        return true;
      }
      if (body.task !== undefined && typeof body.task !== 'string') {
        sendJson(res, 400, { ok: false, error: 'task must be a string' });
        return true;
      }
      const config = getServerConfig(rootDir);
      const result = await runProxy({
        task: typeof body.task === 'string' ? body.task : undefined,
        untrustedText: typeof body.untrustedText === 'string' ? body.untrustedText : undefined,
        vectorId: typeof body.vectorId === 'string' ? body.vectorId : null,
        sourceLabel: typeof body.sourceLabel === 'string' ? body.sourceLabel : undefined,
        language: body.language === 'hi' || body.language === 'mr' ? body.language : 'en',
        policy: isPlainObject(body.policy) ? body.policy : undefined,
        forceDeterministic: body.forceDeterministic === true,
        persist: body.persist !== false,
        rootDir,
        databaseUrl: config.databaseUrl,
      });
      sendJson(res, 200, result);
      return true;
    }

    if (pathname === '/api/benchmark/run') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'Method not allowed' });
        return true;
      }
      const body = await readJsonBody(req);
      const result = await runBenchmark({
        mode: body.mode === 'llm' ? 'llm' : 'engine',
        sampleSize: typeof body.sampleSize === 'number' ? body.sampleSize : undefined,
        policy: isPlainObject(body.policy) ? body.policy : undefined,
        rootDir,
      });
      sendJson(res, 200, result);
      return true;
    }

    if (pathname === '/api/benchmark/corpus') {
      if (req.method !== 'GET') {
        sendJson(res, 405, { ok: false, error: 'Method not allowed' });
        return true;
      }
      sendJson(res, 200, { ok: true, summary: corpusSummary(rootDir), probes: loadCorpus(rootDir) });
      return true;
    }

    sendJson(res, 404, { ok: false, error: `Unknown API route ${pathname}` });
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    sendJson(res, 500, { ok: false, error: message.slice(0, 300) });
    return true;
  }
}
