/** Basic client-side text extraction for .txt, .json and .csv untrusted documents. */

export function extractCsvText(raw: string): string {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inQuotes) {
      if (ch === '"') {
        if (raw[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && raw[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows.map((r) => r.join(' | ')).join('\n');
}

export function extractJsonText(raw: string): string {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'string') return parsed;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      for (const key of ['untrustedText', 'text', 'content', 'body', 'message', 'invoiceText']) {
        if (typeof obj[key] === 'string' && (obj[key] as string).trim()) return obj[key] as string;
      }
    }
    return JSON.stringify(parsed, null, 2);
  } catch {
    return raw;
  }
}

export function extractUploadText(fileName: string, raw: string): string {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'json') return extractJsonText(raw);
  if (ext === 'csv') return extractCsvText(raw);
  return raw;
}

export async function readUploadedFile(file: File): Promise<string> {
  if (file.size > 256 * 1024) {
    throw new Error('File too large — choose a .txt, .json or .csv document under 256 KB.');
  }
  const raw = await file.text();
  return extractUploadText(file.name, raw).slice(0, 20_000);
}
