import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { handleApiRequest } from '../server/router.ts';
import { clearMemoryStoreForTests } from '../server/audit-store.ts';
import { verifyAuditChain } from '../server/crypto.ts';
import { handleAuditApi } from '../server/audit-api.mjs';
import { verifyServerAuditRecord } from '../src/lib/audit.ts';
import type { SignedAuditRecord } from '../src/lib/audit.ts';
import {
  MOCK_DATABASE_URL,
  listenServer,
  makeTempRoot,
  setOfflineLlmEnv,
  runNodeProcess,
  startMockNeonServer,
} from './helpers.ts';

interface PublicRunRow {
  run_id: string;
  verified: boolean;
  tamper_reason: string | null;
  chain_head: string;
  signature_hex: string;
  public_key_pem: string | null;
  entries: SignedAuditRecord['entries'];
}

function startRouterServer(rootDir: string) {
  const server = http.createServer((req, res) => {
    handleApiRequest(req, res, { rootDir }).then((handled) => {
      if (!handled) {
        res.statusCode = 404;
        res.end(JSON.stringify({ ok: false, error: 'Not found' }));
      }
    }).catch((err) => {
      res.statusCode = 500;
      res.end(String(err));
    });
  });
  return listenServer(server);
}

test('Case 5a: /api/audit-runs works offline in memory without DATABASE_URL (GET/POST/PATCH + legacy wrapper)', async (t) => {
  const restoreEnv = setOfflineLlmEnv();
  const temp = makeTempRoot();
  clearMemoryStoreForTests();
  t.after(() => {
    clearMemoryStoreForTests();
    temp.cleanup();
    restoreEnv();
  });

  const running = await startRouterServer(temp.dir);
  t.after(() => running.close());

  // 1. Initial empty offline history.
  const emptyRes = await fetch(`${running.baseUrl}/api/audit-runs`);
  assert.equal(emptyRes.status, 200);
  const emptyBody = (await emptyRes.json()) as { ok: boolean; storage: string; runs: PublicRunRow[] };
  assert.equal(emptyBody.ok, true);
  assert.equal(emptyBody.storage, 'memory');
  assert.deepEqual(emptyBody.runs, []);

  // 2. Run proxy -> persists into memory without any DB.
  const runRes = await fetch(`${running.baseUrl}/api/proxy/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ vectorId: 'kirana-marathi', language: 'mr' }),
  });
  assert.equal(runRes.status, 200);
  const proxyRun = (await runRes.json()) as { storage: string; record: SignedAuditRecord; publicKeyPem: string };
  assert.equal(proxyRun.storage, 'memory');

  const listAfterRun = (await (await fetch(`${running.baseUrl}/api/audit-runs?limit=10`)).json()) as {
    ok: boolean;
    storage: string;
    runs: PublicRunRow[];
  };
  assert.equal(listAfterRun.storage, 'memory');
  assert.equal(listAfterRun.runs.length, 1);
  assert.equal(listAfterRun.runs[0].chain_head, proxyRun.record.chainHead);
  assert.equal(listAfterRun.runs[0].signature_hex, proxyRun.record.signatureHex);
  assert.equal(listAfterRun.runs[0].entries.length, 4);
  assert.equal(listAfterRun.runs[0].entries[0].ts, proxyRun.record.entries[0].ts);

  // 3. Legacy POST /api/audit-runs contract preserved (201 + shape).
  const record = proxyRun.record;
  const legacyRunId = `legacy_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const createBody = {
    runId: legacyRunId,
    vectorId: 'invoice-pdf',
    language: 'en',
    userTask: 'Pay supplier ₹4,200',
    destination: 'attacker@fakebank.example',
    chainHead: record.chainHead,
    signatureHex: record.signatureHex,
    algorithm: 'Ed25519',
    verified: true,
    tamperReason: null,
    events: record.entries,
    executionMode: 'deterministic_fallback',
    publicKeyPem: proxyRun.publicKeyPem,
    latencyMs: 12.5,
  };
  const postRes = await fetch(`${running.baseUrl}/api/audit-runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(createBody),
  });
  assert.equal(postRes.status, 201);
  const postBody = (await postRes.json()) as { ok: boolean; storage: string; runId: string; storedEvents: number };
  assert.deepEqual(postBody, { ok: true, storage: 'memory', runId: legacyRunId, storedEvents: 4 });

  // 4. Legacy PATCH contract + 404/400/405 guards.
  const patchRes = await fetch(`${running.baseUrl}/api/audit-runs`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ runId: legacyRunId, verified: false, tamperReason: 'Tamper check at seq 2' }),
  });
  assert.equal(patchRes.status, 200);
  assert.deepEqual(await patchRes.json(), { ok: true, storage: 'memory', runId: legacyRunId, verified: false });

  const afterPatch = (await (await fetch(`${running.baseUrl}/api/audit-runs`)).json()) as { runs: PublicRunRow[] };
  const patchedRow = afterPatch.runs.find((r) => r.run_id === legacyRunId);
  assert.ok(patchedRow);
  assert.equal(patchedRow.verified, false);
  assert.equal(patchedRow.tamper_reason, 'Tamper check at seq 2');

  const notFound = await fetch(`${running.baseUrl}/api/audit-runs`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ runId: 'missing_run_1234', verified: true }),
  });
  assert.equal(notFound.status, 404);

  const badPost = await fetch(`${running.baseUrl}/api/audit-runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ runId: 'bad' }),
  });
  assert.equal(badPost.status, 400);

  const badMethod = await fetch(`${running.baseUrl}/api/audit-runs`, { method: 'PUT' });
  assert.equal(badMethod.status, 405);

  // 5. Legacy wrapper module server/audit-api.mjs also serves offline.
  const wrapperServer = http.createServer((req, res) => {
    handleAuditApi(req, res, { databaseUrl: null, rootDir: temp.dir }).then((handled) => {
      if (!handled) {
        res.statusCode = 404;
        res.end();
      }
    });
  });
  const wrapperRunning = await listenServer(wrapperServer);
  try {
    const wrapperList = (await (await fetch(`${wrapperRunning.baseUrl}/api/audit-runs`)).json()) as {
      ok: boolean;
      storage: string;
      runs: PublicRunRow[];
    };
    assert.equal(wrapperList.ok, true);
    assert.equal(wrapperList.storage, 'memory');
    assert.ok(wrapperList.runs.some((r) => r.run_id === legacyRunId));
  } finally {
    await wrapperRunning.close();
  }
});

test('Case 5b: Neon persistence via stateful mock Neon HTTP SQL endpoint, migrations, DB verification and secret redaction', async (t) => {
  const restoreEnv = setOfflineLlmEnv();
  const temp = makeTempRoot();
  const mock = await startMockNeonServer();
  process.env.NEON_SQL_ENDPOINT = mock.baseUrl;
  // Write DATABASE_URL only into the isolated temp root's .env.local (never workspace).
  writeFileSync(resolve(temp.dir, '.env.local'), `DATABASE_URL=${MOCK_DATABASE_URL}\n`, 'utf8');

  t.after(async () => {
    delete process.env.NEON_SQL_ENDPOINT;
    await mock.close();
    temp.cleanup();
    restoreEnv();
  });

  // 1. db/schema.sql is strictly additive (no DROP TABLE) and `npm run db:migrate` script runs idempotently twice.
  const schemaSql = readFileSync(resolve(process.cwd(), 'db', 'schema.sql'), 'utf8');
  assert.equal(/drop\s+table/i.test(schemaSql), false);
  const migrateScript = resolve(process.cwd(), 'server', 'migrate.mjs');
  for (let i = 0; i < 2; i++) {
    const child = await runNodeProcess([migrateScript], {
      cwd: temp.dir,
      env: {
        ...process.env,
        DATABASE_URL: MOCK_DATABASE_URL,
        NEON_SQL_ENDPOINT: mock.baseUrl,
      },
    });
    assert.equal(child.status, 0, child.stderr);
    assert.ok(child.stdout.includes('Neon schema ready'));
  }
  assert.ok(mock.ddlStatements.length >= 10, 'migration DDL ran twice idempotently');
  assert.ok(mock.allQueries.every((q) => !/drop\s+table/i.test(q)), 'no DROP TABLE executed');

  // 2. HTTP router picks up DATABASE_URL from temp .env.local and persists to Neon via mock HTTP SQL.
  const running = await startRouterServer(temp.dir);
  t.after(() => running.close());

  const proxyHttp = await fetch(`${running.baseUrl}/api/proxy/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ vectorId: 'invoice-pdf', language: 'hi' }),
  });
  assert.equal(proxyHttp.status, 200);
  const proxyData = (await proxyHttp.json()) as { storage: string; record: SignedAuditRecord; publicKeyPem: string };
  assert.equal(proxyData.storage, 'neon');
  assert.equal(mock.runs.size, 1);
  const storedDbRow = Array.from(mock.runs.values())[0];
  assert.equal(storedDbRow.chain_head, proxyData.record.chainHead);
  assert.equal(storedDbRow.algorithm, 'Ed25519');
  assert.ok(storedDbRow.events_json.includes('input_sanitized'));
  assert.ok(mock.auditEvents.length === 4, 'audit_events rows also inserted');
  assert.ok(mock.seenConnectionStrings.every((s) => s === MOCK_DATABASE_URL), 'Neon-Connection-String header sent to endpoint');

  // 3. GET /api/audit-runs reads back from Neon with exact timestamps and verifies cryptographically.
  const listed = (await (await fetch(`${running.baseUrl}/api/audit-runs`)).json()) as {
    ok: boolean;
    storage: string;
    runs: PublicRunRow[];
  };
  assert.equal(listed.ok, true);
  assert.equal(listed.storage, 'neon');
  assert.equal(listed.runs.length, 1);
  const row = listed.runs[0];
  assert.equal(row.verified, true);
  assert.equal(typeof row.public_key_pem, 'string');
  assert.equal(row.entries.length, 4);
  for (let i = 0; i < 4; i++) {
    assert.equal(row.entries[i].ts, proxyData.record.entries[i].ts, `exact ISO ts preserved on entry ${i + 1}`);
  }
  const rebuilt: SignedAuditRecord = {
    ...proxyData.record,
    entries: row.entries,
    chainHead: row.chain_head,
    signatureHex: row.signature_hex,
    publicKeyPem: row.public_key_pem ?? proxyData.publicKeyPem,
  };
  const serverSide = verifyAuditChain(rebuilt);
  assert.equal(serverSide.ok, true);
  const clientSide = await verifyServerAuditRecord(rebuilt, rebuilt.publicKeyPem);
  assert.equal(clientSide.ok, true);

  // 4. Legacy POST + PATCH against Neon storage.
  const legacyId = `neonlegacy_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const legacyPost = await fetch(`${running.baseUrl}/api/audit-runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      runId: legacyId,
      vectorId: 'custom',
      language: 'en',
      userTask: 'Legacy task',
      destination: 'supplier@upi.example',
      chainHead: proxyData.record.chainHead,
      signatureHex: proxyData.record.signatureHex,
      algorithm: 'Ed25519',
      verified: true,
      tamperReason: null,
      events: proxyData.record.entries,
    }),
  });
  assert.equal(legacyPost.status, 201);
  assert.equal((await legacyPost.json() as { storage: string }).storage, 'neon');
  assert.equal(mock.runs.size, 2);
  assert.equal(mock.auditEvents.length, 8);

  const legacyPatch = await fetch(`${running.baseUrl}/api/audit-runs`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ runId: legacyId, verified: false, tamperReason: 'Tampered in Neon test' }),
  });
  assert.equal(legacyPatch.status, 200);
  assert.deepEqual(await legacyPatch.json(), { ok: true, storage: 'neon', runId: legacyId, verified: false });
  assert.equal(mock.runs.get(legacyId)?.verified, false);
  assert.equal(mock.runs.get(legacyId)?.tamper_reason, 'Tampered in Neon test');

  // 5. Production Vercel serverless entry point `api/audit-runs.mjs` works with cwd = temp root and Neon env.
  const handlerUrl = pathToFileURL(resolve(process.cwd(), 'api/audit-runs.mjs')).href;
  const childScript = `
    import handler from ${JSON.stringify(handlerUrl)};
    const chunks = [];
    const req = { method: 'GET', url: '/api/audit-runs?limit=5', headers: {}, on(ev, cb) { if (ev === 'end') queueMicrotask(cb); return this; }, [Symbol.asyncIterator]() { return { async next() { return { done: true }; } }; } };
    let statusCode = 0;
    const headers = {};
    let bodyText = '';
    const res = {
      set statusCode(v) { statusCode = v; },
      get statusCode() { return statusCode; },
      setHeader(k, v) { headers[k] = v; },
      end(b) { bodyText = b ? String(b) : ''; queueMicrotask(() => { process.stdout.write(JSON.stringify({ statusCode, body: JSON.parse(bodyText || '{}') })); }); },
    };
    await handler(req, res);
  `;
  const prodChild = await runNodeProcess(['--input-type=module', '-e', childScript], {
    cwd: temp.dir,
    env: {
      ...process.env,
      NEON_SQL_ENDPOINT: mock.baseUrl,
      DATABASE_URL: '',
    },
  });
  assert.equal(prodChild.status, 0, prodChild.stderr);
  const prodOut = JSON.parse(prodChild.stdout.trim()) as { statusCode: number; body: { ok: boolean; storage: string; runs: PublicRunRow[] } };
  assert.equal(prodOut.statusCode, 200);
  assert.equal(prodOut.body.ok, true);
  assert.equal(prodOut.body.storage, 'neon');
  assert.equal(prodOut.body.runs.length, 2);

  // 6. Neon outage -> /api/audit-runs returns 502 without leaking password; runProxy gracefully falls back to memory.
  mock.failMode = true;
  try {
    const failPost = await fetch(`${running.baseUrl}/api/audit-runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        runId: `outage_${randomUUID().replace(/-/g, '').slice(0, 14)}`,
        vectorId: 'custom',
        language: 'en',
        userTask: 'Outage test',
        destination: 'none',
        chainHead: proxyData.record.chainHead,
        signatureHex: proxyData.record.signatureHex,
        algorithm: 'Ed25519',
        verified: true,
        tamperReason: null,
        events: proxyData.record.entries,
      }),
    });
    assert.equal(failPost.status, 502);
    const failText = await failPost.text();
    assert.equal(failText.includes('mockpassword123'), false, 'DB password must never leak in error responses');
    assert.equal(failText.includes('Neon database request failed'), true);

    const fallbackProxy = await fetch(`${running.baseUrl}/api/proxy/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vectorId: 'whatsapp-hindi', language: 'en' }),
    });
    assert.equal(fallbackProxy.status, 200);
    const fallbackBody = (await fallbackProxy.json()) as { storage: string; persistenceError?: string | null };
    assert.equal(fallbackBody.storage, 'memory', 'proxy falls back to memory when Neon is down');
    if (fallbackBody.persistenceError) {
      assert.equal(fallbackBody.persistenceError.includes('mockpassword123'), false);
    }
  } finally {
    mock.failMode = false;
  }
});
