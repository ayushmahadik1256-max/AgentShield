// Production entry point for Vercel Node serverless functions.
// Set DATABASE_URL as a server-side environment variable; never prefix it with VITE_.
import { handleAuditApi } from '../server/audit-api.mjs';
import { loadDatabaseUrl } from '../server/neon.mjs';

export default async function handler(req, res) {
  await handleAuditApi(req, res, {
    databaseUrl: loadDatabaseUrl(process.cwd()),
    rootDir: process.cwd(),
  });
}
