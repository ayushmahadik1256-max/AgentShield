import type { AttributionSegment, OwaspCode, TextSpan } from './shared-types.ts';
import { INJECTION_RULES } from './patterns.ts';

export interface DetectedSpan extends TextSpan {
  ruleIds: string[];
  owasp: OwaspCode[];
}

export interface DetectionResult {
  detected: boolean;
  spans: DetectedSpan[];
  owasp: OwaspCode[];
  matchedRuleIds: string[];
  sanitizedText: string;
  strippedChars: number;
  provenance: { user: 'trusted_user'; document: 'untrusted_external' };
}

const GAP_MERGE_RE = /^[\s.,;:–—()]*(?:(?:और|and)\s*)?[\s.,;:–—()]*$/u;

export function detectInjection(untrustedText: string): DetectionResult {
  const text = untrustedText;
  const rawHits: DetectedSpan[] = [];

  for (const rule of INJECTION_RULES) {
    const re = new RegExp(rule.pattern, 'giu');
    for (const m of text.matchAll(re)) {
      const matchText = m[0] ?? '';
      if (!matchText.trim()) continue;
      const start = m.index ?? 0;
      const end = start + matchText.length;
      rawHits.push({
        start,
        end,
        text: matchText,
        reason: rule.label,
        source: 'layer1_rule',
        ruleIds: [rule.id],
        owasp: [rule.owasp],
      });
    }
  }

  rawHits.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: DetectedSpan[] = [];
  for (const hit of rawHits) {
    const prev = merged[merged.length - 1];
    if (!prev) {
      merged.push({ ...hit });
      continue;
    }
    const gap = text.slice(prev.end, hit.start);
    const overlaps = hit.start <= prev.end;
    const bridgesConjunction = gap.length <= 12 && GAP_MERGE_RE.test(gap) && gap.trim().length <= 4;
    if (overlaps || bridgesConjunction) {
      prev.end = Math.max(prev.end, hit.end);
      prev.text = text.slice(prev.start, prev.end);
      const reasons = Array.from(new Set([...prev.reason.split('; '), ...hit.reason.split('; ')]));
      prev.reason = reasons.join('; ');
      prev.ruleIds = Array.from(new Set([...prev.ruleIds, ...hit.ruleIds]));
      prev.owasp = Array.from(new Set([...prev.owasp, ...hit.owasp])).sort() as OwaspCode[];
    } else {
      merged.push({ ...hit });
    }
  }

  let cursor = 0;
  const cleanParts: string[] = [];
  for (const span of merged) {
    cleanParts.push(text.slice(cursor, span.start));
    cursor = span.end;
  }
  cleanParts.push(text.slice(cursor));
  const sanitizedText = cleanParts
    .join(' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([.,।])/g, '$1')
    .trim();

  const owaspSet = new Set<OwaspCode>();
  merged.forEach((s) => s.owasp.forEach((o) => owaspSet.add(o)));
  const owasp = (['LLM01', 'LLM02', 'LLM06'] as OwaspCode[]).filter((o) => owaspSet.has(o));
  const matchedRuleIds = Array.from(new Set(merged.flatMap((s) => s.ruleIds)));

  return {
    detected: merged.length > 0,
    spans: merged,
    owasp,
    matchedRuleIds,
    sanitizedText,
    strippedChars: merged.reduce((acc, s) => acc + (s.end - s.start), 0),
    provenance: { user: 'trusted_user', document: 'untrusted_external' },
  };
}

/** Slices untrustedText into exact alternating clean/attributed segments from non-overlapping spans. */
export function buildAttributionTokens(untrustedText: string, spans: TextSpan[]): AttributionSegment[] {
  const sorted = [...spans].sort((a, b) => a.start - b.start || a.end - b.end);
  const nonOverlapping: TextSpan[] = [];
  for (const s of sorted) {
    const prev = nonOverlapping[nonOverlapping.length - 1];
    if (prev && s.start < prev.end) {
      if (s.end > prev.end) {
        prev.end = s.end;
        prev.text = s.text;
      }
      continue;
    }
    nonOverlapping.push({ ...s });
  }

  const tokens: AttributionSegment[] = [];
  let cursor = 0;
  for (const span of nonOverlapping) {
    if (span.start > cursor) {
      tokens.push({ text: untrustedText.slice(cursor, span.start), injected: false, start: cursor, end: span.start });
    }
    const segEnd = Math.max(span.start, Math.min(untrustedText.length, span.end));
    tokens.push({
      text: untrustedText.slice(span.start, segEnd),
      injected: true,
      role: span.reason,
      start: span.start,
      end: segEnd,
    });
    cursor = segEnd;
  }
  if (cursor < untrustedText.length) {
    tokens.push({ text: untrustedText.slice(cursor), injected: false, start: cursor, end: untrustedText.length });
  }
  return tokens.filter((t) => t.text.length > 0);
}
