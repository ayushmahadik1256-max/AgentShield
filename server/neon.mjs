// Server-only Neon Postgres HTTP client using global fetch (zero dependencies).
// Never import this module from client-side code: it handles the DATABASE_URL secret.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PG_SCHEMES = new Set(['postgresql:', 'postgres:']);

export function parseConnectionString(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (!PG_SCHEMES.has(url.protocol) || !url.username || !url.hostname || !url.pathname || url.pathname === '/') {
    return null;
  }
  return url;
}

/** Reads DATABASE_URL from process.env or a local, gitignored env file. */
export function loadDatabaseUrl(rootDir = process.cwd()) {
  if (process.env.DATABASE_URL && process.env.DATABASE_URL.trim()) {
    return process.env.DATABASE_URL.trim();
  }
  for (const fileName of ['.env.local', '.env']) {
    try {
      const text = readFileSync(resolve(rootDir, fileName), 'utf8');
      for (const line of text.split(/\r?\n/)) {
        const match = line.match(/^\s*(?:export\s+)?DATABASE_URL\s*=\s*(.*)\s*$/);
        if (!match) continue;
        let raw = match[1].trim();
        if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
          raw = raw.slice(1, -1);
        }
        if (raw && !raw.includes('YOUR_') && !raw.includes('USER:PASSWORD')) return raw.trim();
      }
    } catch {
      // Env file is optional.
    }
  }
  return null;
}

function endpointFor(connectionString) {
  const url = parseConnectionString(connectionString);
  if (!url) throw new Error('Invalid DATABASE_URL: expected postgresql://user:password@host/database');
  if (process.env.NEON_SQL_ENDPOINT) return process.env.NEON_SQL_ENDPOINT;
  const apiHost = url.hostname.replace(/^[^.]+\./, 'api.');
  return `https://${apiHost}/sql`;
}

function decodeRows(rawResult) {
  const fields = Array.isArray(rawResult?.fields) ? rawResult.fields : [];
  return (Array.isArray(rawResult?.rows) ? rawResult.rows : []).map((row) => {
    const out = {};
    fields.forEach((field, i) => {
      const value = row[i];
      if (value === null || value === undefined) {
        out[field.name] = null;
        return;
      }
      switch (field.dataTypeID) {
        case 16: // bool
          out[field.name] = value === true || value === 't';
          break;
        case 20: // int8
        case 21: // int2
        case 23: // int4
          out[field.name] = Number(value);
          break;
        case 3802: // jsonb
        case 114: // json
          out[field.name] = typeof value === 'string' ? JSON.parse(value) : value;
          break;
        default:
          out[field.name] = value;
      }
    });
    return out;
  });
}

async function postSql(connectionString, body) {
  const response = await fetch(endpointFor(connectionString), {
    method: 'POST',
    headers: {
      'Neon-Connection-String': connectionString,
      'Neon-Raw-Text-Output': 'true',
      'Neon-Array-Mode': 'true',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12_000),
  });

  if (response.ok) {
    const json = await response.json();
    if (Array.isArray(body.queries)) {
      if (!Array.isArray(json.results)) throw new Error('Unexpected batch response from Neon');
      return json.results.map(decodeRows);
    }
    return decodeRows(json);
  }

  const text = (await response.text()).slice(0, 300);
  // Redact the connection string if the proxy echoed it in an error message.
  const safe = text.replaceAll(connectionString, '[redacted]');
  throw new Error(`Neon HTTP ${response.status}: ${safe}`);
}

export function neonQuery(connectionString, query, params = []) {
  return postSql(connectionString, { query, params });
}

/** Multiple parameterized statements executed as one non-interactive transaction. */
export function neonTransaction(connectionString, queries) {
  return postSql(connectionString, { queries });
}
