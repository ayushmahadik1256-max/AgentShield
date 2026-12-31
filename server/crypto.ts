import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AuditEntry, SignedAuditRecord, VerificationResult } from '../src/lib/apiTypes.ts';
import { getServerConfig } from './config.ts';

const GENESIS = '0'.repeat(64);

export interface AuditEventInput {
  event: string;
  payload: Record<string, unknown>;
}

export interface SealResult extends SignedAuditRecord {
  publicKeyPem: string;
  keyFingerprint: string;
}

let cachedPair: { cacheKey: string; privateKey: ReturnType<typeof createPrivateKey>; publicKey: ReturnType<typeof createPublicKey>; publicKeyPem: string; fingerprint: string } | null = null;

function sha256Hex(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}

/** Recursive copy that removes undefined keys so canonical JSON matches the browser implementation. */
function clean(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(clean);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[k] = clean(v);
    }
    return out;
  }
  return value;
}

export function canonical(value: unknown): string {
  const v = clean(value);
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const obj = v as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

export function hashAuditEntry(entry: Omit<AuditEntry, 'hash'>): string {
  return sha256Hex(
    canonical({
      seq: entry.seq,
      ts: entry.ts,
      event: entry.event,
      payload: entry.payload,
      prevHash: entry.prevHash,
    }),
  );
}

export function getSigningKey(rootDir: string = process.cwd()) {
  const config = getServerConfig(rootDir);
  const keysDir = resolve(rootDir, '.agentshield-keys');
  const privatePath = resolve(keysDir, 'ed25519-private.pem');
  const publicPath = resolve(keysDir, 'ed25519-public.pem');

  let privatePem: string;
  const cacheToken = config.ed25519PrivateKey
    ?? (existsSync(privatePath) ? `${privatePath}:${statSync(privatePath).mtimeMs}` : 'generate');
  if (cachedPair && cachedPair.cacheKey === cacheToken) return cachedPair;

  if (config.ed25519PrivateKey) {
    privatePem = config.ed25519PrivateKey;
    const pk = createPrivateKey({ key: privatePem, format: 'pem' });
    if (pk.asymmetricKeyType !== 'ed25519') {
      throw new Error('AGENTSHIELD_ED25519_PRIVATE_KEY must be an Ed25519 private key');
    }
  } else if (existsSync(privatePath)) {
    privatePem = readFileSync(privatePath, 'utf8');
  } else {
    const generated = generateKeyPairSync('ed25519');
    const priv = generated.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const pub = generated.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    mkdirSync(keysDir, { recursive: true, mode: 0o700 });
    writeFileSync(privatePath, priv, { encoding: 'utf8', mode: 0o600 });
    writeFileSync(publicPath, pub, { encoding: 'utf8', mode: 0o644 });
    privatePem = priv;
  }

  const privateKey = createPrivateKey({ key: privatePem, format: 'pem' });
  const publicKey = createPublicKey(privateKey);
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' });
  const fingerprint = sha256Hex(spkiDer);
  cachedPair = { cacheKey: cacheToken, privateKey, publicKey, publicKeyPem, fingerprint };
  return cachedPair;
}

export function sealAuditChain(events: AuditEventInput[], rootDir: string = process.cwd()): SealResult {
  const key = getSigningKey(rootDir);
  const ts = new Date().toISOString();
  const entries: AuditEntry[] = [];
  let prevHash = GENESIS;

  for (let i = 0; i < events.length; i++) {
    const base: Omit<AuditEntry, 'hash'> = {
      seq: i + 1,
      ts,
      event: events[i].event,
      payload: clean(events[i].payload) as Record<string, unknown>,
      prevHash,
    };
    const hash = hashAuditEntry(base);
    entries.push({ ...base, hash });
    prevHash = hash;
  }

  const signatureHex = sign(null, Buffer.from(prevHash, 'utf8'), key.privateKey).toString('hex');
  return {
    entries,
    chainHead: prevHash,
    algorithm: 'Ed25519',
    signatureHex,
    publicKeyPem: key.publicKeyPem,
    keyFingerprint: key.fingerprint,
  };
}

export interface VerifyInput {
  entries: AuditEntry[];
  chainHead: string;
  signatureHex: string;
  publicKeyPem?: string;
}

export function verifyAuditChain(input: VerifyInput): VerificationResult {
  const entries = Array.isArray(input.entries) ? input.entries : [];
  let prevHash = GENESIS;
  let mismatchIndex: number | null = null;
  let prevLinkOk: boolean = true;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const base = {
      seq: entry?.seq,
      ts: entry?.ts,
      event: entry?.event,
      payload: entry?.payload,
      prevHash,
    };
    const recomputed = hashAuditEntry(base as Omit<AuditEntry, 'hash'>);
    const entryLinkOk: boolean = prevLinkOk && entry?.prevHash === prevHash && entry?.hash === recomputed;
    if (!entryLinkOk && mismatchIndex === null) {
      mismatchIndex = typeof entry?.seq === 'number' ? entry.seq : i + 1;
    }
    prevLinkOk = entryLinkOk;
    prevHash = recomputed;
  }

  const computedHead = prevHash;
  const publicKeyPem = input.publicKeyPem || getSigningKey().publicKeyPem;

  let signatureValid = false;
  try {
    const publicKey = createPublicKey({ key: publicKeyPem, format: 'pem' });
    const hex = input.signatureHex || '';
    const sigBytes = /^[0-9a-f]+$/i.test(hex) ? Buffer.from(hex, 'hex') : Buffer.alloc(0);
    signatureValid =
      sigBytes.length === 64 &&
      entries.length > 0 &&
      verify(null, Buffer.from(computedHead, 'utf8'), publicKey, sigBytes);
  } catch {
    signatureValid = false;
  }

  const chainValid = mismatchIndex === null && entries.length > 0;
  const headMatches = computedHead === input.chainHead;
  const ok = chainValid && signatureValid && headMatches;

  let reason: string;
  if (ok) {
    reason = 'Server Ed25519 signature and SHA-256 chain match every logged action.';
  } else if (mismatchIndex !== null) {
    reason = `Hash chain broken at entry ${mismatchIndex} and server Ed25519 signature no longer verifies.`;
  } else if (!headMatches) {
    reason = 'Chain head does not match recomputed entry hashes.';
  } else {
    reason = 'Server Ed25519 signature verification failed.';
  }

  return { ok, signatureValid, chainValid, mismatchIndex, computedHead, reason };
}
