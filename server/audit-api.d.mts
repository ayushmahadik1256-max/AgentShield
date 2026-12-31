import type { IncomingMessage, ServerResponse } from 'node:http';

export function handleAuditApi(
  req: IncomingMessage,
  res: ServerResponse,
  options?: { databaseUrl?: string | null; rootDir?: string },
): Promise<boolean>;
