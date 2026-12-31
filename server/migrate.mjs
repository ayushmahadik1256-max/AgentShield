// Usage: npm run db:migrate (requires DATABASE_URL in .env.local / .env / shell env)
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { neonTransaction, loadDatabaseUrl, parseConnectionString } from './neon.mjs';

const databaseUrl = loadDatabaseUrl(process.cwd());
if (!databaseUrl || !parseConnectionString(databaseUrl)) {
  console.error('DATABASE_URL is missing or malformed. Copy .env.example to .env.local and paste your Neon connection string.');
  process.exit(1);
}

const sql = readFileSync(resolve(process.cwd(), 'db', 'schema.sql'), 'utf8');
const statements = sql
  .split(';')
  .map((part) => part.replace(/^\s*--.*$/gm, '').trim())
  .filter(Boolean);

await neonTransaction(
  databaseUrl,
  statements.map((query) => ({ query, params: [] })),
);
console.log('✅ Neon schema ready: public.audit_runs, public.audit_events');
