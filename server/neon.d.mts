export function parseConnectionString(value: string | null | undefined): URL | null;
export function loadDatabaseUrl(rootDir?: string): string | null;
export function neonQuery(connectionString: string, query: string, params?: unknown[]): Promise<Array<Record<string, unknown>>>;
export function neonTransaction(
  connectionString: string,
  queries: Array<{ query: string; params?: unknown[] }>,
): Promise<Array<Array<Record<string, unknown>>>>;
