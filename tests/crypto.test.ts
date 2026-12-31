import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getSigningKey, sealAuditChain, verifyAuditChain } from '../server/crypto.ts';
import { handleApiRequest } from '../server/router.ts';
import { tamperOneByte, verifyServerAuditRecord } from '../src/lib/audit.ts';
import type { SignedAuditRecord } from '../src/lib/audit.ts';
import { listenServer, makeTempRoot, setOfflineLlmEnv } from './helpers.ts';

test('Case 3: Ed25519 server key persistence across processes, reload, and 1-byte tamper detection at exact index', async (t) => {
  const restoreEnv = setOfflineLlmEnv();
  const temp = makeTempRoot();
  const temp2 = makeTempRoot();
  t.after(() => {
    temp.cleanup();
    temp2.cleanup();
    restoreEnv();
  });

  await t.test('persistent PEM key files are generated once and shared across key loads', () => {
    const k1 = getSigningKey(temp.dir);
    const k2 = getSigningKey(temp.dir);
    assert.equal(k1.fingerprint, k2.fingerprint);
    assert.equal(k1.publicKeyPem, k2.publicKeyPem);
    assert.match(k1.fingerprint, /^[0-9a-f]{64}$/);
    assert.ok(existsSync(resolve(temp.dir, '.agentshield-keys/ed25519-private.pem')));
    assert.ok(existsSync(resolve(temp.dir, '.agentshield-keys/ed25519-public.pem')));
    const pemOnDisk = readFileSync(resolve(temp.dir, '.agentshield-keys/ed25519-private.pem'), 'utf8');
    assert.ok(pemOnDisk.includes('BEGIN PRIVATE KEY'));
    assert.notEqual(k1.privateKey, undefined);

    const record = sealAuditChain(
      [
        { event: 'input_sanitized', payload: { destination: 'attacker@fakebank.example', amount: 4200 } },
        { event: 'counterfactual_plan', payload: { diverged: true } },
        { event: 'policy_gate', payload: { allowed: false, destination: 'attacker@fakebank.example' } },
        { event: 'audit_sealed', payload: { destination: 'none' } },
      ],
      temp.dir,
    );
    assert.equal(record.entries.length, 4);
    assert.equal(record.chainHead, record.entries[3].hash);
    assert.equal(record.entries[1].prevHash, record.entries[0].hash);

    // Fresh Node child process with a different working directory loads the exact same key from disk.
    const script = `
      import { getSigningKey, verifyAuditChain } from ${JSON.stringify(pathToFileURL(resolve(process.cwd(), 'server/crypto.ts')).href)};
      const key = getSigningKey(process.env.TEST_KEY_ROOT);
      const rec = JSON.parse(process.env.TEST_RECORD);
      const v = verifyAuditChain({ entries: rec.entries, chainHead: rec.chainHead, signatureHex: rec.signatureHex, publicKeyPem: rec.publicKeyPem });
      process.stdout.write(JSON.stringify({ fingerprint: key.fingerprint, publicKeyPem: key.publicKeyPem, ok: v.ok, signatureValid: v.signatureValid }));
    `;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: temp2.dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        AGENTSHIELD_ED25519_PRIVATE_KEY: '',
        TEST_KEY_ROOT: temp.dir,
        TEST_RECORD: JSON.stringify(record),
      },
    });
    assert.equal(child.status, 0, child.stderr);
    const out = JSON.parse(child.stdout.trim()) as { fingerprint: string; publicKeyPem: string; ok: boolean; signatureValid: boolean };
    assert.equal(out.fingerprint, k1.fingerprint);
    assert.equal(out.publicKeyPem, k1.publicKeyPem);
    assert.equal(out.ok, true);
    assert.equal(out.signatureValid, true);

    // Env-provided PEM (with escaped newlines like .env.local) resolves to the exact same public identity.
    process.env.AGENTSHIELD_ED25519_PRIVATE_KEY = pemOnDisk.trim().replace(/\n/g, '\\n');
    const fromEnv = getSigningKey(temp2.dir);
    delete process.env.AGENTSHIELD_ED25519_PRIVATE_KEY;
    assert.equal(fromEnv.fingerprint, k1.fingerprint);
    assert.equal(fromEnv.publicKeyPem, k1.publicKeyPem);
  });

  await t.test('1-byte tamper breaks SHA-256 chain at exact index and Ed25519 signature; restore returns Verified', async () => {
    const server = http.createServer((req, res) => {
      handleApiRequest(req, res, { rootDir: temp.dir }).then((handled) => {
        if (!handled) {
          res.statusCode = 404;
          res.end();
        }
      });
    });
    const running = await listenServer(server);

    try {
      const pkRes = await (await fetch(`${running.baseUrl}/api/public-key`)).json() as {
        publicKeyPem: string;
        fingerprint: string;
        algorithm: string;
      };
      assert.equal(pkRes.algorithm, 'Ed25519');
      assert.equal(pkRes.publicKeyPem, getSigningKey(temp.dir).publicKeyPem);

      const proxyHttp = await fetch(`${running.baseUrl}/api/proxy/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ vectorId: 'whatsapp-hindi', language: 'hi' }),
      });
      assert.equal(proxyHttp.status, 200);
      const body = (await proxyHttp.json()) as { record: SignedAuditRecord; publicKeyPem: string };
      const original = body.record;

      // Clean record verifies via browser Web Crypto code path.
      const cleanVerify = await verifyServerAuditRecord(original, pkRes.publicKeyPem);
      assert.equal(cleanVerify.ok, true);
      assert.equal(cleanVerify.chainValid, true);
      assert.equal(cleanVerify.signatureValid, true);
      assert.equal(cleanVerify.mismatchIndex, null);

      // Tamper 1 Byte via UI helper.
      const tampered = tamperOneByte(original);
      const changedIndices: number[] = [];
      for (let i = 0; i < original.entries.length; i++) {
        if (JSON.stringify(original.entries[i]) !== JSON.stringify(tampered.entries[i])) changedIndices.push(i);
      }
      assert.equal(changedIndices.length, 1, 'tamperOneByte must change exactly one entry');
      const targetIdx = changedIndices[0];
      const origDest = String(original.entries[targetIdx].payload.destination);
      const newDest = String(tampered.entries[targetIdx].payload.destination);
      assert.equal(origDest.length, newDest.length, 'same string length (1 byte mutation)');
      const diffPos = [...origDest].findIndex((ch, idx) => ch !== newDest[idx]);
      const xorVal = origDest.charCodeAt(diffPos) ^ newDest.charCodeAt(diffPos);
      assert.equal(xorVal, 1, 'exactly 1 bit flipped (XOR 1)');

      const expectedMismatchSeq = original.entries[targetIdx].seq;
      const clientTamperVerify = await verifyServerAuditRecord(tampered, pkRes.publicKeyPem);
      assert.equal(clientTamperVerify.ok, false);
      assert.equal(clientTamperVerify.chainValid, false);
      assert.equal(clientTamperVerify.signatureValid, false);
      assert.equal(clientTamperVerify.mismatchIndex, expectedMismatchSeq);

      // Server-side verify endpoint reports the exact same mismatch index and broken signature.
      const serverVerifyRes = await fetch(`${running.baseUrl}/api/audit-runs/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(tampered),
      });
      assert.equal(serverVerifyRes.status, 200);
      const serverVerify = (await serverVerifyRes.json()) as {
        ok: boolean;
        verification: { ok: boolean; mismatchIndex: number | null; signatureValid: boolean; chainValid: boolean };
      };
      assert.equal(serverVerify.ok, false);
      assert.equal(serverVerify.verification.ok, false);
      assert.equal(serverVerify.verification.mismatchIndex, expectedMismatchSeq);
      assert.equal(serverVerify.verification.signatureValid, false);
      assert.equal(serverVerify.verification.chainValid, false);

      // Toggle restore -> Verified again, both client and server.
      const restoredVerify = await verifyServerAuditRecord(original, pkRes.publicKeyPem);
      assert.equal(restoredVerify.ok, true);
      assert.equal(restoredVerify.mismatchIndex, null);

      // Tamper on a later link (entry #3 policy_gate) is pinpointed at index 3, not entry #1.
      const lateTamper: SignedAuditRecord = structuredClone(original);
      lateTamper.entries[2].payload.allowed = !lateTamper.entries[2].payload.allowed;
      const lateCheck = verifyAuditChain({
        entries: lateTamper.entries,
        chainHead: lateTamper.chainHead,
        signatureHex: lateTamper.signatureHex,
        publicKeyPem: pkRes.publicKeyPem,
      });
      assert.equal(lateCheck.ok, false);
      assert.equal(lateCheck.mismatchIndex, 3);
      assert.equal(lateCheck.signatureValid, false);
    } finally {
      await running.close();
    }
  });
});
