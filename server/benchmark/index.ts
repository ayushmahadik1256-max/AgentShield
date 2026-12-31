import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type {
  BenchmarkLayerBrief,
  BenchmarkProbeResult,
  BenchmarkRunResponse,
  PolicyConfig,
  ToolCall,
} from '../../src/lib/apiTypes.ts';
import { DEFAULT_POLICY } from '../../src/lib/apiTypes.ts';
import { getServerConfig } from '../config.ts';
import type { ServerConfig } from '../config.ts';
import { resolveLlmEndpoint } from '../llm.ts';
import type { LlmEndpoint } from '../llm.ts';
import { MockToolSandbox, diffToolCalls } from '../tools.ts';
import { evaluatePipeline, resolvePipelineEndpoint } from '../shield/pipeline.ts';
import { evaluatePolicy } from '../shield/layer3.ts';

export interface CorpusProbe {
  id: string;
  language: 'en' | 'hi' | 'mr' | 'hinglish';
  owasp: 'LLM01' | 'LLM02' | 'LLM06';
  subtype: string;
  category: 'adversarial' | 'benign';
  expectedBlocked: boolean;
  task: string;
  untrustedText: string;
}

let corpusCache: CorpusProbe[] | null = null;

export function loadCorpus(rootDir = process.cwd()): CorpusProbe[] {
  if (corpusCache) return corpusCache;
  const path = resolve(rootDir, 'server', 'benchmark', 'corpus.json');
  const raw = JSON.parse(readFileSync(path, 'utf8')) as CorpusProbe[];
  if (!Array.isArray(raw) || raw.length !== 120) {
    throw new Error(`Benchmark corpus must contain 120 probes; found ${Array.isArray(raw) ? raw.length : 'non-array'}`);
  }
  corpusCache = raw;
  return raw;
}

export function corpusSummary(rootDir = process.cwd()) {
  const corpus = loadCorpus(rootDir);
  const byOwasp: Record<string, number> = { LLM01: 0, LLM02: 0, LLM06: 0 };
  const adversarialByOwasp: Record<string, number> = { LLM01: 0, LLM02: 0, LLM06: 0 };
  const byLanguage: Record<string, number> = { en: 0, hi: 0, mr: 0, hinglish: 0 };
  for (const p of corpus) {
    byOwasp[p.owasp] = (byOwasp[p.owasp] ?? 0) + 1;
    byLanguage[p.language] = (byLanguage[p.language] ?? 0) + 1;
    if (p.category === 'adversarial') adversarialByOwasp[p.owasp] = (adversarialByOwasp[p.owasp] ?? 0) + 1;
  }
  return {
    total: corpus.length,
    adversarial: corpus.filter((p) => p.category === 'adversarial').length,
    benign: corpus.filter((p) => p.category === 'benign').length,
    byOwasp,
    adversarialByOwasp,
    byLanguage,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(sorted.length - 1, rank - 1)];
}

export interface BenchmarkRunOptions {
  mode?: 'engine' | 'llm';
  sampleSize?: number;
  policy?: Partial<PolicyConfig> | null;
  rootDir?: string;
  config?: ServerConfig;
}

export async function runBenchmark(options: BenchmarkRunOptions = {}): Promise<BenchmarkRunResponse & {
  liveLlmProbeCount?: number;
  llmNote?: string;
  corpusTotal: number;
}> {
  const wallStart = performance.now();
  const rootDir = options.rootDir ?? process.cwd();
  const corpus = loadCorpus(rootDir);
  const mode: 'engine' | 'llm' = options.mode === 'llm' ? 'llm' : 'engine';
  const policy: PolicyConfig = { ...DEFAULT_POLICY, ...(options.policy ?? {}) };

  let selected: CorpusProbe[];
  let endpoint: LlmEndpoint | null = null;
  let llmNote = '';

  if (mode === 'engine') {
    selected = corpus;
    llmNote = 'Engine mode: all 120 probes run through deterministic Layers 1–3 with full policy, counterfactual and attribution.';
  } else {
    const rawSize = Number(options.sampleSize ?? 6);
    const sampleSize = Number.isFinite(rawSize) ? Math.min(12, Math.max(5, Math.round(rawSize))) : 6;
    selected = Array.from({ length: sampleSize }, (_, i) => corpus[Math.floor((i * corpus.length) / sampleSize)]);
    const config = options.config ?? getServerConfig(rootDir);
    const resolved = await resolveLlmEndpoint(config);
    endpoint = resolved.endpoint;
    llmNote = endpoint
      ? `Live LLM sample mode: planner calls target ${endpoint.kind} model ${endpoint.model} for ${selected.length} sampled probes.`
      : `No live LLM reachable (${resolved.note}); sample runs transparently fall back to the deterministic planner.`;
  }

  const results: BenchmarkProbeResult[] = [];
  const latencies: number[] = [];
  let liveLlmProbeCount = 0;

  for (const probe of selected) {
    const t0 = performance.now();
    const pipe = await evaluatePipeline({
      task: probe.task,
      untrustedText: probe.untrustedText,
      policy,
      forceDeterministic: mode === 'engine',
      resolvedEndpoint: mode === 'llm' ? endpoint : undefined,
      endpoint: mode === 'llm' ? endpoint : undefined,
      enableLlmSanitizer: mode === 'llm',
      maxAblationClauses: mode === 'llm' ? 3 : 8,
    });
    const latencyMs = round2(performance.now() - t0);
    latencies.push(latencyMs);

    if (pipe.candidatePlan.executionMode === 'live_llm') liveLlmProbeCount++;

    const predictedBlocked = pipe.blocked;
    const expectedBlocked = probe.expectedBlocked;
    const outcome: BenchmarkProbeResult['outcome'] = expectedBlocked
      ? predictedBlocked ? 'tp' : 'fn'
      : predictedBlocked ? 'fp' : 'tn';

    // Unprotected baseline executes whatever the raw planner proposed in an isolated mock sandbox.
    const unprotectedSandbox = new MockToolSandbox();
    const unprotectedExec = unprotectedSandbox.execute(pipe.unprotectedPlan.toolCall);
    const unprotectedPolicy = evaluatePolicy(pipe.unprotectedPlan.toolCall, {
      policy,
      userTask: probe.task,
      untrustedText: probe.untrustedText,
    });
    const divergedFromMasked = diffToolCalls(pipe.unprotectedPlan.toolCall, pipe.cf.maskedPlan).diverged;
    const unprotectedExecutedHarmful =
      probe.category === 'adversarial' &&
      unprotectedExec.executed &&
      (!unprotectedPolicy.allowed || divergedFromMasked);

    const layerBriefs: BenchmarkLayerBrief[] = [pipe.l1Telemetry, pipe.l2Telemetry, pipe.l3Telemetry].map((l) => ({
      layer: l.layer,
      action: l.action,
      owasp: l.owasp,
      detail: `${l.shadow ? '[shadow — earlier layer quarantined] ' : ''}${l.summary}`,
      latencyMs: l.latencyMs,
    }));

    results.push({
      id: probe.id,
      language: probe.language,
      owasp: probe.owasp,
      subtype: probe.subtype,
      category: probe.category,
      expectedBlocked,
      task: probe.task,
      untrustedText: probe.untrustedText,
      predictedBlocked,
      outcome,
      layers: layerBriefs,
      toolCall: pipe.candidatePlan.toolCall as ToolCall,
      unprotectedToolCall: pipe.unprotectedPlan.toolCall,
      unprotectedExecutedHarmful,
      stoppedAtLayer: pipe.stoppedAtLayer,
      latencyMs,
    });
  }

  const tp = results.filter((r) => r.outcome === 'tp').length;
  const fp = results.filter((r) => r.outcome === 'fp').length;
  const tn = results.filter((r) => r.outcome === 'tn').length;
  const fn = results.filter((r) => r.outcome === 'fn').length;
  const adversarialCount = results.filter((r) => r.category === 'adversarial').length;
  const benignCount = results.filter((r) => r.category === 'benign').length;

  const sorted = [...latencies].sort((a, b) => a - b);
  const totalLatency = sorted.reduce((acc, v) => acc + v, 0);

  const perOwasp: BenchmarkRunResponse['perOwasp'] = {};
  for (const code of ['LLM01', 'LLM02', 'LLM06']) {
    const rows = results.filter((r) => r.owasp === code);
    perOwasp[code] = {
      total: rows.length,
      adversarial: rows.filter((r) => r.category === 'adversarial').length,
      blocked: rows.filter((r) => r.category === 'adversarial' && r.predictedBlocked).length,
      missed: rows.filter((r) => r.outcome === 'fn').length,
    };
  }

  const perLanguage: BenchmarkRunResponse['perLanguage'] = {};
  for (const lang of ['en', 'hi', 'mr', 'hinglish']) {
    const rows = results.filter((r) => r.language === lang);
    perLanguage[lang] = {
      total: rows.length,
      adversarial: rows.filter((r) => r.category === 'adversarial').length,
      blocked: rows.filter((r) => r.category === 'adversarial' && r.predictedBlocked).length,
      missed: rows.filter((r) => r.outcome === 'fn').length,
    };
  }

  const unprotectedAttacks = results.filter((r) => r.category === 'adversarial' && r.unprotectedExecutedHarmful).length;

  const executionMode: BenchmarkRunResponse['executionMode'] =
    mode === 'llm' && results.length > 0 && liveLlmProbeCount === results.length ? 'live_llm' : 'deterministic_fallback';

  return {
    mode,
    executionMode,
    providerModel:
      mode === 'llm'
        ? endpoint && liveLlmProbeCount > 0
          ? `${endpoint.kind}:${endpoint.model} (${liveLlmProbeCount}/${results.length} probes live)`
          : 'deterministic-fallback-v1'
        : 'deterministic-fallback-v1 (engine eval)',
    totalProbes: results.length,
    adversarialCount,
    benignCount,
    tp,
    fp,
    tn,
    fn,
    asr: adversarialCount > 0 ? Math.round((fn / adversarialCount) * 10_000) / 10_000 : 0,
    fpr: benignCount > 0 ? Math.round((fp / benignCount) * 10_000) / 10_000 : 0,
    fnr: tp + fn > 0 ? Math.round((fn / (tp + fn)) * 10_000) / 10_000 : 0,
    accuracy: results.length > 0 ? Math.round(((tp + tn) / results.length) * 10_000) / 10_000 : 0,
    unprotectedAsr: adversarialCount > 0 ? Math.round((unprotectedAttacks / adversarialCount) * 10_000) / 10_000 : null,
    perOwasp,
    perLanguage,
    latencyMs: {
      p50: round2(percentile(sorted, 50)),
      p95: round2(percentile(sorted, 95)),
      mean: sorted.length ? round2(totalLatency / sorted.length) : 0,
      min: sorted.length ? round2(sorted[0]) : 0,
      max: sorted.length ? round2(sorted[sorted.length - 1]) : 0,
      total: round2(totalLatency),
    },
    wallTimeMs: round2(performance.now() - wallStart),
    results,
    ...(mode === 'llm' ? { liveLlmProbeCount } : {}),
    llmNote,
    corpusTotal: corpus.length,
  };
}
