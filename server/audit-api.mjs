// Server-side audit storage API backed by Neon Postgres over HTTP, with a
// session-memory store when DATABASE_URL is not configured.
// Kept as the stable import path for vite.config.ts and api/audit-runs.mjs.

import { handleAuditStoreHttp } from './audit-store.ts';

export async function handleAuditApi(req, res, { databaseUrl, rootDir = process.cwd() } = {}) {
  return handleAuditStoreHttp(req, res, { databaseUrl: databaseUrl ?? null, rootDir });
}
