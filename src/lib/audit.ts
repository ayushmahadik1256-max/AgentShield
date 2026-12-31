export interface AuditEvent {
  event: string;
  payload: Record<string, unknown>;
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

interface SignerSession {
  algorithm: 'Ed25519' | 'HMAC-SHA256';
  privateKey: CryptoKey;
  publicKey: CryptoKey | null;
}

const GENESIS = '0'.repeat(64);
let signerPromise: Promise<SignerSession> | null = null;

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  return toHex(await crypto.subtle.digest('SHA-256', bytes));
}

async function getSigner(): Promise<SignerSession> {
  if (!signerPromise) {
    signerPromise = (async () => {
      try {
        const pair = (await crypto.subtle.generateKey(
          { name: 'Ed25519' },
          true,
          ['sign', 'verify'],
        )) as CryptoKeyPair;
        return { algorithm: 'Ed25519', privateKey: pair.privateKey, publicKey: pair.publicKey };
      } catch {
        const key = await crypto.subtle.generateKey(
          { name: 'HMAC', hash: 'SHA-256', length: 256 },
          false,
          ['sign', 'verify'],
        );
        return { algorithm: 'HMAC-SHA256', privateKey: key, publicKey: null };
      }
    })();
  }
  return signerPromise;
}

async function entryHash(entry: Omit<AuditEntry, 'hash'>): Promise<string> {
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

/** Legacy browser-session signing kept for backward compatibility; live runs use server-signed records. */
export async function buildAuditRecord(events: AuditEvent[]): Promise<SignedAuditRecord> {
  const signer = await getSigner();
  const ts = new Date().toISOString();
  const entries: AuditEntry[] = [];
  let prevHash = GENESIS;

  for (let i = 0; i < events.length; i++) {
    const base: Omit<AuditEntry, 'hash'> = {
      seq: i + 1,
      ts,
      event: events[i].event,
      payload: events[i].payload,
      prevHash,
    };
    const hash = await entryHash(base);
    entries.push({ ...base, hash });
    prevHash = hash;
  }

  const headBytes = new TextEncoder().encode(prevHash);
  const algorithm = signer.algorithm === 'Ed25519' ? 'Ed25519' : 'HMAC-SHA256';
  const signature = await crypto.subtle.sign(algorithm, signer.privateKey, headBytes);

  return {
    entries,
    chainHead: prevHash,
    algorithm: signer.algorithm,
    signatureHex: toHex(signature),
  };
}

/** Mutates exactly one byte (XOR 1 bit) in the destination field of the first matching audit entry. */
export function tamperOneByte(record: SignedAuditRecord): SignedAuditRecord {
  const entries = record.entries.map((entry) => ({ ...entry, payload: { ...entry.payload } }));
  const target = entries.find(
    (entry) => typeof entry.payload.destination === 'string' && (entry.payload.destination as string).length > 0,
  );
  if (target && typeof target.payload.destination === 'string') {
    const value = target.payload.destination;
    const lastCode = value.charCodeAt(value.length - 1);
    const flipped = String.fromCharCode(lastCode ^ 1);
    target.payload.destination = `${value.slice(0, -1)}${flipped}`;
  } else if (entries.length > 0) {
    const first = entries[0];
    const existing = String(first.payload.task ?? first.payload.tool ?? 'audit');
    const lastCode = existing.charCodeAt(existing.length - 1) || 97;
    const next = `${existing.slice(0, -1)}${String.fromCharCode(lastCode ^ 1)}`;
    first.payload = { ...first.payload, task: next };
  }
  return { ...record, entries };
}

export async function recomputeChain(entries: AuditEntry[]): Promise<{
  computedHead: string;
  mismatchIndex: number | null;
  chainValid: boolean;
}> {
  let prevHash = GENESIS;
  let mismatchIndex: number | null = null;
  let prevLinkOk: boolean = true;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const recomputed = await entryHash({
      seq: entry.seq,
      ts: entry.ts,
      event: entry.event,
      payload: entry.payload,
      prevHash,
    });
    const linkOk: boolean = prevLinkOk && entry.prevHash === prevHash && entry.hash === recomputed;
    if (!linkOk && mismatchIndex === null) {
      mismatchIndex = typeof entry.seq === 'number' ? entry.seq : i + 1;
    }
    prevLinkOk = linkOk;
    prevHash = recomputed;
  }

  return {
    computedHead: prevHash,
    mismatchIndex,
    chainValid: entries.length > 0 && mismatchIndex === null,
  };
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const body = pem.replace(/-----BEGIN [^-]+-----/g, '').replace(/-----END [^-]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  if (!/^[0-9a-f]+$/i.test(clean) || clean.length % 2 !== 0) return new Uint8Array(0);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

async function fetchServerPublicKeyPem(): Promise<string> {
  const res = await fetch('/api/public-key', { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`public-key HTTP ${res.status}`);
  const data = (await res.json()) as { publicKeyPem?: string };
  if (!data.publicKeyPem) throw new Error('Server public key missing');
  return data.publicKeyPem;
}

async function postServerVerification(record: SignedAuditRecord, publicKeyPem: string): Promise<VerificationResult> {
  const res = await fetch('/api/audit-runs/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      entries: record.entries,
      chainHead: record.chainHead,
      signatureHex: record.signatureHex,
      publicKeyPem,
    }),
  });
  if (!res.ok) throw new Error(`verify HTTP ${res.status}`);
  const data = (await res.json()) as { ok: boolean; verification?: VerificationResult } & VerificationResult;
  if (data.verification) return data.verification;
  return {
    ok: Boolean(data.ok),
    signatureValid: Boolean(data.signatureValid),
    chainValid: Boolean(data.chainValid),
    mismatchIndex: data.mismatchIndex ?? null,
    computedHead: data.computedHead ?? '',
    reason: data.reason ?? '',
  };
}

/**
 * Verifies a server-sealed record:
 *  1. Recomputes the SHA-256 chain link by link.
 *  2. Verifies the server's Ed25519 signature over the recomputed chain head via Web Crypto.
 *     Falls back to POST /api/audit-runs/verify when Web Crypto Ed25519 is unavailable.
 */
export async function verifyServerAuditRecord(
  record: SignedAuditRecord,
  publicKeyPem?: string,
): Promise<VerificationResult> {
  const chain = await recomputeChain(record.entries);
  const pem = publicKeyPem || record.publicKeyPem || (await fetchServerPublicKeyPem());

  try {
    if (!crypto.subtle || typeof crypto.subtle.importKey !== 'function') {
      throw new Error('Web Crypto subtle unavailable');
    }
    const key = await crypto.subtle.importKey(
      'spki',
      pemToArrayBuffer(pem),
      { name: 'Ed25519' } as AlgorithmIdentifier,
      false,
      ['verify'],
    );
    const signatureValid = await crypto.subtle.verify(
      'Ed25519',
      key,
      hexToBytes(record.signatureHex) as BufferSource,
      new TextEncoder().encode(chain.computedHead),
    );
    const ok = chain.chainValid && signatureValid && chain.computedHead === record.chainHead;
    return {
      ok,
      signatureValid,
      chainValid: chain.chainValid,
      mismatchIndex: chain.mismatchIndex,
      computedHead: chain.computedHead,
      reason: ok
        ? 'Server Ed25519 signature and SHA-256 chain match every logged action.'
        : chain.mismatchIndex !== null
          ? `Hash chain broken at entry ${chain.mismatchIndex} and server Ed25519 signature no longer verifies.`
          : 'Server Ed25519 signature verification failed.',
    };
  } catch {
    return postServerVerification(record, pem);
  }
}

/** Legacy verifier for browser-generated session records. */
export async function verifyAuditRecord(record: SignedAuditRecord): Promise<VerificationResult> {
  const signer = await getSigner();
  const chain = await recomputeChain(record.entries);
  const signatureValid = await crypto.subtle.verify(
    signer.algorithm,
    signer.publicKey ?? signer.privateKey,
    hexToBytes(record.signatureHex) as BufferSource,
    new TextEncoder().encode(chain.computedHead),
  );

  const ok = chain.chainValid && signatureValid && chain.computedHead === record.chainHead;
  return {
    ok,
    signatureValid,
    chainValid: chain.chainValid,
    mismatchIndex: chain.mismatchIndex,
    computedHead: chain.computedHead,
    reason: ok
      ? 'Chain head and signature match every logged action.'
      : `Hash mismatch at entry ${chain.mismatchIndex ?? 'head'}; signature no longer verifies.`,
  };
}
