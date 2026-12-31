import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface ServerConfig {
  databaseUrl: string | null;
  ollamaBaseUrl: string;
  ollamaModel: string | null;
  llmApiBaseUrl: string | null;
  llmApiKey: string | null;
  llmModel: string | null;
  llmTimeoutMs: number;
  ed25519PrivateKey: string | null;
  neonSqlEndpoint: string | null;
}

export function readEnvFile(rootDir: string): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const fileName of ['.env', '.env.local']) {
    try {
      const text = readFileSync(resolve(rootDir, fileName), 'utf8');
      for (const line of text.split(/\r?\n/)) {
        const match = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
        if (!match) continue;
        let raw = match[2].trim();
        if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
          raw = raw.slice(1, -1);
        }
        merged[match[1]] = raw;
      }
    } catch {
      // Optional file.
    }
  }
  return merged;
}

function pick(envFile: Record<string, string>, key: string): string | null {
  const raw = process.env[key] ?? envFile[key] ?? '';
  const value = raw.replace(/\\n/g, '\n').trim();
  if (!value) return null;
  if (/^(YOUR_|REPLACE_|<.*>|changeme$|xxx$)/i.test(value)) return null;
  if (value.includes('USER:PASSWORD')) return null;
  return value;
}

export function getServerConfig(rootDir: string = process.cwd()): ServerConfig {
  const envFile = readEnvFile(rootDir);
  const rawTimeout = Number(pick(envFile, 'LLM_TIMEOUT_MS') ?? '15000');
  return {
    databaseUrl: pick(envFile, 'DATABASE_URL'),
    ollamaBaseUrl: (pick(envFile, 'OLLAMA_BASE_URL') ?? 'http://127.0.0.1:11434').replace(/\/+$/, ''),
    ollamaModel: pick(envFile, 'OLLAMA_MODEL'),
    llmApiBaseUrl: pick(envFile, 'LLM_API_BASE_URL'),
    llmApiKey: pick(envFile, 'LLM_API_KEY'),
    llmModel: pick(envFile, 'LLM_MODEL'),
    llmTimeoutMs: Number.isFinite(rawTimeout) && rawTimeout >= 500 ? rawTimeout : 15000,
    ed25519PrivateKey: pick(envFile, 'AGENTSHIELD_ED25519_PRIVATE_KEY'),
    neonSqlEndpoint: pick(envFile, 'NEON_SQL_ENDPOINT'),
  };
}
