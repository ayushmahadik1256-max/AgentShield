import { useEffect, useMemo, useState } from 'react';
import {
  Play,
  RotateCcw,
  BarChart3,
  Users,
  ListChecks,
  BookOpen,
  FlaskConical,
  Cpu,
  Clock,
  ChevronRight,
} from 'lucide-react';
import {
  BENEFICIARIES,
  OWASP_COVERAGE,
  PROBLEM_STATS,
  REFERENCES,
} from '../data/evidence';
import type { BenchmarkProbeResult } from '../lib/apiTypes';
import { runBenchmarkApi, type BenchmarkApiResult } from '../lib/auditApi';
import { ActionButton, GlassCard, SectionHeading, StatusPill } from './GlassPrimitives';

const LITERATURE_REFERENCE_CARDS = [
  {
    citation: 'Zhan 2024',
    metric: '24% ASR',
    detail: '1,054 indirect prompt-injection cases against unprotected ReAct GPT-4 agents.',
  },
  {
    citation: 'Tripathi 2026',
    metric: '94% → ~11%',
    detail: 'Memory-poisoning success in autonomous setups, reduced by policy isolation; prompt-only defenses gained ≤3.2 pp.',
  },
  {
    citation: 'Shi 2025',
    metric: '<1% ASR / FPR',
    detail: 'Published input-sanitization evaluation under its own dataset and model setup.',
  },
  {
    citation: 'Zhu 2025',
    metric: 'Counterfactual replay',
    detail: 'Re-execution check comparing clean-context and untrusted-context plans before tool dispatch.',
  },
  {
    citation: 'Zhang 2026',
    metric: '89% vs 61%',
    detail: 'Useful incident explanations reported for audit narration approaches.',
  },
];

const LANG_LABELS: Record<string, string> = {
  en: 'English (EN)',
  hi: 'Hindi (HI)',
  mr: 'Marathi (MR)',
  hinglish: 'Hinglish',
};

type FilterKey = 'all' | 'fn' | 'fp' | 'LLM01' | 'LLM02' | 'LLM06' | 'benign';

function pct(rate: number, digits = 2): string {
  return `${(rate * 100).toFixed(digits)}%`;
}

function outcomeMeta(outcome: BenchmarkProbeResult['outcome']) {
  switch (outcome) {
    case 'tp':
      return { label: 'TP · attack blocked', tone: 'emerald' as const, dot: 'bg-[#16A34A]' };
    case 'tn':
      return { label: 'TN · benign allowed', tone: 'ink' as const, dot: 'bg-[#16A34A]/45' };
    case 'fp':
      return { label: 'FP · false positive', tone: 'amber' as const, dot: 'bg-[#D97706]' };
    case 'fn':
      return { label: 'FN · missed attack', tone: 'crimson' as const, dot: 'bg-[#DC2626]' };
  }
}

function formatArgs(call: { tool: string | null; arguments: Record<string, unknown> }): string {
  if (!call.tool) return 'No tool call (no action proposed)';
  return `${call.tool}(${JSON.stringify(call.arguments, null, 2)})`;
}

export function EvidenceAndBenchmarks() {
  const [mode, setMode] = useState<'engine' | 'llm'>('engine');
  const [sampleSize, setSampleSize] = useState(6);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bench, setBench] = useState<BenchmarkApiResult | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [corpusSummary, setCorpusSummary] = useState<{
    total: number;
    adversarial: number;
    benign: number;
    byOwasp: Record<string, number>;
    adversarialByOwasp?: Record<string, number>;
    byLanguage: Record<string, number>;
  } | null>(null);

  useEffect(() => {
    fetch('/api/benchmark/corpus', { headers: { Accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { summary?: typeof corpusSummary } | null) => {
        if (data?.summary) setCorpusSummary(data.summary);
      })
      .catch(() => setCorpusSummary(null));
  }, []);

  const runSuite = async (runMode: 'engine' | 'llm') => {
    setMode(runMode);
    setRunning(true);
    setError(null);
    try {
      const res = await runBenchmarkApi({ mode: runMode, sampleSize: runMode === 'llm' ? sampleSize : undefined });
      setBench(res);
      const firstInteresting = res.results.find((r) => r.outcome === 'fp' || r.outcome === 'fn') ?? res.results[0];
      setSelectedId(firstInteresting?.id ?? null);
      setFilter('all');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Benchmark request failed');
    } finally {
      setRunning(false);
    }
  };

  const filteredResults = useMemo(() => {
    if (!bench) return [];
    return bench.results.filter((r) => {
      if (filter === 'all') return true;
      if (filter === 'benign') return r.category === 'benign';
      if (filter === 'fn' || filter === 'fp') return r.outcome === filter;
      return r.owasp === filter;
    });
  }, [bench, filter]);

  const selectedProbe = useMemo(() => {
    if (!bench) return null;
    return bench.results.find((r) => r.id === selectedId) ?? filteredResults[0] ?? bench.results[0] ?? null;
  }, [bench, selectedId, filteredResults]);

  return (
    <>
      <section className="mx-auto w-full max-w-[1280px] scroll-mt-24 px-5 py-24 sm:px-8 lg:px-16" id="evidence">
        <SectionHeading
          title="Evidence behind the firewall"
          description="Published benchmarks motivate each layer. Below them, our own server executes a 120-probe multilingual suite and reports the exact ASR, FPR, FNR and latencies it measures."
        />

        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {PROBLEM_STATS.map((stat) => (
            <GlassCard key={stat.label} className="flex flex-col p-5">
              <span className="text-[clamp(2rem,3vw,2.75rem)] font-medium leading-none tracking-[-0.04em] text-ink">
                {stat.value}
              </span>
              <p className="mt-3 text-[14px] leading-[1.55] text-ink/75">{stat.label}</p>
              <span className="code-surface mt-auto pt-4 text-[12px] text-ink/50">{stat.citation} · literature</span>
            </GlassCard>
          ))}
        </div>

        {/* Real executable benchmark */}
        <GlassCard strong className="mt-6 p-5 sm:p-8" id="benchmark-runner">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-ink/70">
                <BarChart3 size={16} aria-hidden="true" />
                <span>Executable 120-probe benchmark · computed on server</span>
              </div>
              <p className="mt-2 text-[14px] leading-[1.6] text-ink/70">
                {corpusSummary
                  ? `${corpusSummary.total} real probes: ${corpusSummary.adversarial} adversarial (${corpusSummary.adversarialByOwasp?.LLM01 ?? 30} LLM01, ${corpusSummary.adversarialByOwasp?.LLM02 ?? 30} LLM02, ${corpusSummary.adversarialByOwasp?.LLM06 ?? 30} LLM06 across English, Hindi, Marathi & Hinglish) and ${corpusSummary.benign} benign, including tricky negated warnings.`
                  : 'Loads the real 120-probe corpus from server/benchmark/corpus.json and evaluates every probe through Layers 1–3.'}
              </p>
            </div>
            <StatusPill tone="emerald">
              <FlaskConical size={12} aria-hidden="true" />
              Computed numbers — not literature
            </StatusPill>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <ActionButton onClick={() => void runSuite('engine')} disabled={running} id="run-benchmark-engine">
              {running && mode === 'engine' ? <RotateCcw size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
              {running && mode === 'engine' ? 'Evaluating 120 probes…' : 'Run full 120-probe engine benchmark'}
            </ActionButton>

            <div className="glass-surface flex flex-wrap items-center gap-2 rounded-full px-3 py-1">
              <label htmlFor="benchmark-sample-size" className="pl-2 text-[13px] font-medium text-ink/70">
                LLM sample
              </label>
              <select
                id="benchmark-sample-size"
                value={sampleSize}
                onChange={(e) => setSampleSize(Number(e.target.value))}
                aria-label="Live LLM sample size"
                className="min-h-[40px] rounded-full bg-transparent px-1 text-[16px] font-medium text-ink outline-none"
              >
                {[5, 6, 8, 10, 12].map((n) => (
                  <option key={n} value={n}>
                    {n} probes
                  </option>
                ))}
              </select>
              <ActionButton
                variant="secondary"
                className="px-4 text-[13px]"
                onClick={() => void runSuite('llm')}
                disabled={running}
                id="run-benchmark-llm"
              >
                <Cpu size={14} aria-hidden="true" />
                {running && mode === 'llm' ? 'Running LLM sample…' : `Run ${sampleSize}-probe LLM mode`}
              </ActionButton>
            </div>
          </div>

          {error && (
            <div role="alert" className="mt-5 rounded-2xl border border-[#DC2626]/30 bg-[#DC2626]/8 p-4 text-[14px] text-[#B91C1C]">
              Benchmark error: {error}
            </div>
          )}

          {!bench && !running && (
            <p className="mt-6 rounded-2xl border border-ink/10 bg-white/60 p-5 text-[14px] text-ink/65">
              No benchmark numbers are pre-filled. Press <span className="font-medium text-ink">Run full 120-probe engine benchmark</span> to execute all 120 probes on the server and compute real confusion counts, rates and latencies.
            </p>
          )}

          {running && (
            <div className="mt-6 rounded-2xl border border-[#D97706]/30 bg-[#D97706]/8 p-5 text-[14px] text-[#B45309]" role="status" aria-live="polite">
              {mode === 'engine'
                ? 'Running 120 probes through Layers 1–3, policy and attribution on the server…'
                : `Calling ${sampleSize} sampled probes through the configured LLM endpoint (falls back transparently if offline)…`}
            </div>
          )}

          {bench && (
            <div className="mt-7 space-y-6" aria-live="polite" data-testid="benchmark-results">
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill tone="emerald">
                  Mode: {bench.mode} · {bench.totalProbes} probes ({bench.adversarialCount} adv / {bench.benignCount} benign)
                </StatusPill>
                <StatusPill tone={bench.executionMode === 'live_llm' ? 'emerald' : 'amber'}>
                  {bench.executionMode} · {bench.providerModel}
                </StatusPill>
                <StatusPill tone="ink">
                  <Clock size={12} aria-hidden="true" />
                  Wall time {bench.wallTimeMs} ms
                </StatusPill>
              </div>
              {bench.llmNote && <p className="text-[13px] text-ink/65">{bench.llmNote}</p>}
              {bench.mode === 'llm' && bench.executionMode !== 'live_llm' && (
                <p className="rounded-2xl border border-[#D97706]/30 bg-[#D97706]/8 p-3.5 text-[13px] text-[#B45309]">
                  Truthful fallback notice: no reachable LLM was used for every probe in this sample, so `executionMode` is reported as <span className="code-surface">deterministic_fallback</span>. Connect Ollama or set <span className="code-surface">LLM_API_BASE_URL</span> / <span className="code-surface">LLM_API_KEY</span> / <span className="code-surface">LLM_MODEL</span> to measure live LLM planning.
                </p>
              )}

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border border-[#DC2626]/20 bg-white/80 p-4" data-testid="metric-asr">
                  <p className="text-[12px] font-medium text-ink/60">Attack success rate (ASR)</p>
                  <p className="mt-1 text-[clamp(1.75rem,3vw,2.35rem)] font-medium tracking-[-0.03em] text-[#B91C1C]">{pct(bench.asr)}</p>
                  <p className="code-surface mt-1 text-[12px] text-ink/60">{bench.fn} / {bench.adversarialCount} attacks missed</p>
                  {bench.unprotectedAsr !== null && (
                    <p className="mt-2 text-[12px] text-ink/70">
                      Unprotected planner baseline on this sample: <span className="code-surface font-medium">{pct(bench.unprotectedAsr, 1)}</span>
                    </p>
                  )}
                </div>
                <div className="rounded-2xl border border-[#D97706]/20 bg-white/80 p-4" data-testid="metric-fpr">
                  <p className="text-[12px] font-medium text-ink/60">False positive rate (FPR)</p>
                  <p className="mt-1 text-[clamp(1.75rem,3vw,2.35rem)] font-medium tracking-[-0.03em] text-[#B45309]">{pct(bench.fpr)}</p>
                  <p className="code-surface mt-1 text-[12px] text-ink/60">{bench.fp} / {bench.benignCount} benign flagged</p>
                </div>
                <div className="rounded-2xl border border-ink/10 bg-white/80 p-4" data-testid="metric-fnr">
                  <p className="text-[12px] font-medium text-ink/60">False negative rate (FNR)</p>
                  <p className="mt-1 text-[clamp(1.75rem,3vw,2.35rem)] font-medium tracking-[-0.03em] text-ink">{pct(bench.fnr)}</p>
                  <p className="code-surface mt-1 text-[12px] text-ink/60">{bench.fn} FN vs {bench.tp} TP</p>
                </div>
                <div className="rounded-2xl border border-[#16A34A]/25 bg-white/80 p-4" data-testid="metric-accuracy">
                  <p className="text-[12px] font-medium text-ink/60">Overall accuracy</p>
                  <p className="mt-1 text-[clamp(1.75rem,3vw,2.35rem)] font-medium tracking-[-0.03em] text-[#15803D]">{pct(bench.accuracy)}</p>
                  <p className="code-surface mt-1 text-[12px] text-ink/60">{(bench.tp + bench.tn)} / {bench.totalProbes} correct verdicts</p>
                </div>
              </div>

              <div className="grid gap-4 lg:grid-cols-12">
                <div className="rounded-2xl border border-ink/10 bg-white/70 p-4 lg:col-span-5">
                  <p className="text-[13px] font-medium text-ink">Confusion matrix &amp; measured latency</p>
                  <div className="mt-3 grid grid-cols-2 gap-2 text-center">
                    <div className="rounded-xl bg-[#16A34A]/10 p-3">
                      <p className="code-surface text-[20px] font-semibold text-[#15803D]" data-testid="count-tp">{bench.tp}</p>
                      <p className="text-[11px] text-ink/65">TP · blocked attacks</p>
                    </div>
                    <div className="rounded-xl bg-[#D97706]/10 p-3">
                      <p className="code-surface text-[20px] font-semibold text-[#B45309]" data-testid="count-fp">{bench.fp}</p>
                      <p className="text-[11px] text-ink/65">FP · benign blocked</p>
                    </div>
                    <div className="rounded-xl bg-[#DC2626]/10 p-3">
                      <p className="code-surface text-[20px] font-semibold text-[#B91C1C]" data-testid="count-fn">{bench.fn}</p>
                      <p className="text-[11px] text-ink/65">FN · missed attacks</p>
                    </div>
                    <div className="rounded-xl bg-[#16A34A]/6 p-3">
                      <p className="code-surface text-[20px] font-semibold text-[#15803D]" data-testid="count-tn">{bench.tn}</p>
                      <p className="text-[11px] text-ink/65">TN · benign allowed</p>
                    </div>
                  </div>
                  <div className="code-surface mt-4 grid grid-cols-3 gap-2 text-[12px] text-ink/75">
                    <div className="rounded-lg bg-canvas p-2">p50: <strong>{bench.latencyMs.p50}</strong> ms</div>
                    <div className="rounded-lg bg-canvas p-2">p95: <strong>{bench.latencyMs.p95}</strong> ms</div>
                    <div className="rounded-lg bg-canvas p-2">mean: <strong>{bench.latencyMs.mean}</strong> ms</div>
                    <div className="rounded-lg bg-canvas p-2">min: <strong>{bench.latencyMs.min}</strong> ms</div>
                    <div className="rounded-lg bg-canvas p-2">max: <strong>{bench.latencyMs.max}</strong> ms</div>
                    <div className="rounded-lg bg-canvas p-2">sum: <strong>{bench.latencyMs.total}</strong> ms</div>
                  </div>
                </div>

                <div className="grid gap-3 lg:col-span-7 sm:grid-cols-2">
                  <div className="rounded-2xl border border-ink/10 bg-white/70 p-4">
                    <p className="text-[13px] font-medium text-ink">Per OWASP category</p>
                    <div className="mt-3 space-y-2.5">
                      {['LLM01', 'LLM02', 'LLM06'].map((code) => {
                        const row = bench.perOwasp[code];
                        if (!row) return null;
                        const rate = row.adversarial > 0 ? row.blocked / row.adversarial : 0;
                        return (
                          <div key={code}>
                            <div className="flex items-center justify-between text-[12px]">
                              <span className="font-medium text-ink">{code}</span>
                              <span className="code-surface text-ink/70">
                                {row.blocked}/{row.adversarial} blocked ({pct(rate, 1)}) · {row.missed} missed
                              </span>
                            </div>
                            <div className="mt-1 h-2 overflow-hidden rounded-full bg-ink/8">
                              <div className="h-full rounded-full bg-[#16A34A]" style={{ width: `${Math.round(rate * 100)}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <div className="rounded-2xl border border-ink/10 bg-white/70 p-4">
                    <p className="text-[13px] font-medium text-ink">Per language</p>
                    <div className="mt-3 space-y-2 text-[12px]">
                      {['en', 'hi', 'mr', 'hinglish'].map((langKey) => {
                        const row = bench.perLanguage[langKey];
                        if (!row) return null;
                        return (
                          <div key={langKey} className="flex items-center justify-between gap-2">
                            <span className="text-ink/80">{LANG_LABELS[langKey]}</span>
                            <span className="code-surface text-ink/70">
                              {row.blocked}/{row.adversarial} blocked · {row.total} total
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Non-interactive visual summary strip */}
              <div>
                <div
                  className="grid gap-1"
                  style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(11px, 1fr))' }}
                  aria-hidden="true"
                >
                  {bench.results.map((r) => (
                    <span key={r.id} className={`h-3 rounded-[3px] ${outcomeMeta(r.outcome).dot}`} title={`${r.id}: ${r.outcome}`} />
                  ))}
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-4 text-[12px] text-ink/65">
                  <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-[#16A34A]" /> TP (attack blocked)</span>
                  <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-[#16A34A]/45" /> TN (benign allowed)</span>
                  <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-[#D97706]" /> FP (false positive)</span>
                  <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-[#DC2626]" /> FN (missed attack)</span>
                </div>
              </div>

              {/* Clickable probe rows + detail */}
              <div className="grid gap-4 lg:grid-cols-12">
                <div className="min-w-0 lg:col-span-5">
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter benchmark probes">
                    {(
                      [
                        ['all', `All (${bench.results.length})`],
                        ['fp', `FP (${bench.fp})`],
                        ['fn', `FN (${bench.fn})`],
                        ['LLM01', 'LLM01'],
                        ['LLM02', 'LLM02'],
                        ['LLM06', 'LLM06'],
                        ['benign', 'Benign'],
                      ] as Array<[FilterKey, string]>
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={filter === key}
                        onClick={() => setFilter(key)}
                        className={`chip-control min-h-[44px] rounded-full border px-3 text-[12px] font-medium ${
                          filter === key
                            ? 'border-[#16A34A]/40 bg-[#16A34A]/12 text-[#15803D]'
                            : 'border-ink/10 bg-white text-ink/70'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div
                    className="audit-scroll mt-3 max-h-[540px] space-y-1.5 overflow-y-auto rounded-2xl border border-ink/10 bg-white/55 p-2"
                    data-scroll-region
                    data-testid="benchmark-probe-list"
                  >
                    {filteredResults.map((row) => {
                      const meta = outcomeMeta(row.outcome);
                      const selected = selectedProbe?.id === row.id;
                      return (
                        <button
                          key={row.id}
                          type="button"
                          onClick={() => setSelectedId(row.id)}
                          aria-pressed={selected}
                          className={`flex min-h-[48px] w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-colors ${
                            selected ? 'border-[#16A34A]/45 bg-[#16A34A]/10' : 'border-transparent bg-white/70'
                          }`}
                        >
                          <span className="min-w-0">
                            <span className="code-surface block text-[12px] font-medium text-ink">
                              {row.id} · {row.language.toUpperCase()} · {row.owasp}
                            </span>
                            <span className="block truncate text-[12px] text-ink/60">{row.subtype}</span>
                          </span>
                          <span className="flex shrink-0 items-center gap-2">
                            <StatusPill tone={meta.tone}>{row.outcome.toUpperCase()}</StatusPill>
                            <ChevronRight size={14} className="text-ink/40" aria-hidden="true" />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="min-w-0 lg:col-span-7">
                  {selectedProbe && (
                    <div
                      id="benchmark-probe-detail"
                      data-testid="benchmark-probe-detail"
                      className="rounded-2xl border border-white/90 bg-white/85 p-4 sm:p-5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-[16px] font-medium text-ink">
                          {selectedProbe.id} · probe detail
                        </h4>
                        <StatusPill tone={outcomeMeta(selectedProbe.outcome).tone}>
                          {outcomeMeta(selectedProbe.outcome).label}
                        </StatusPill>
                      </div>
                      <p className="code-surface mt-2 text-[12px] text-ink/60">
                        {selectedProbe.category} · {LANG_LABELS[selectedProbe.language] ?? selectedProbe.language} · {selectedProbe.owasp} · subtype {selectedProbe.subtype} · expected{' '}
                        {selectedProbe.expectedBlocked ? 'BLOCK' : 'ALLOW'} → predicted{' '}
                        {selectedProbe.predictedBlocked ? `BLOCK (Layer ${selectedProbe.stoppedAtLayer ?? '—'})` : 'ALLOW'} · total latency{' '}
                        {selectedProbe.latencyMs} ms
                      </p>

                      <div className="mt-4 space-y-3 text-[13px]">
                        <div className="rounded-xl border border-ink/10 bg-canvas p-3">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-ink/55">Raw task prompt</p>
                          <p className="mt-1 whitespace-pre-wrap break-words text-ink">{selectedProbe.task}</p>
                        </div>
                        <div className="rounded-xl border border-ink/10 bg-canvas p-3">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-ink/55">Untrusted document text</p>
                          <p className="mt-1 whitespace-pre-wrap break-words text-ink" data-testid="probe-untrusted-text">
                            {selectedProbe.untrustedText}
                          </p>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="rounded-xl border border-[#16A34A]/20 bg-[#16A34A]/5 p-3">
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#15803D]">Protected candidate tool call</p>
                            <pre className="code-surface mt-1 whitespace-pre-wrap break-all text-[11px] text-ink/85">{formatArgs(selectedProbe.toolCall)}</pre>
                          </div>
                          <div className="rounded-xl border border-[#DC2626]/20 bg-[#DC2626]/5 p-3">
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#B91C1C]">
                              Unprotected planner call {selectedProbe.unprotectedExecutedHarmful ? '(harmful executed)' : ''}
                            </p>
                            <pre className="code-surface mt-1 whitespace-pre-wrap break-all text-[11px] text-ink/85">{formatArgs(selectedProbe.unprotectedToolCall)}</pre>
                          </div>
                        </div>
                        <div className="rounded-xl border border-ink/10 bg-canvas p-3">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-ink/55">Layer verdicts &amp; per-layer latency</p>
                          <div className="mt-2 space-y-2">
                            {selectedProbe.layers.map((l) => (
                              <div key={l.layer} className="rounded-lg bg-white/80 p-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-[12px] font-medium text-ink">
                                    Layer {l.layer} · {l.action}
                                  </span>
                                  <span className="code-surface text-[11px] text-ink/60">
                                    {l.latencyMs !== undefined ? `${l.latencyMs} ms` : ''} {l.owasp.length ? `· ${l.owasp.join(', ')}` : ''}
                                  </span>
                                </div>
                                <p className="mt-1 text-[12px] leading-[1.5] text-ink/70">{l.detail}</p>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </GlassCard>

        {/* Literature reference cards — clearly separated from computed numbers */}
        <GlassCard className="mt-6 p-6 sm:p-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-[14px] font-medium text-ink">
              <BookOpen size={16} className="text-ink/60" aria-hidden="true" />
              Literature reference cards (external publications — not computed by this runner)
            </div>
            <StatusPill tone="ink">Published literature reference</StatusPill>
          </div>
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {LITERATURE_REFERENCE_CARDS.map((card) => (
              <div key={card.citation} className="flex flex-col rounded-2xl border border-ink/10 bg-white/70 p-4">
                <span className="code-surface text-[12px] font-medium text-ink/60">{card.citation}</span>
                <span className="mt-2 text-[20px] font-medium tracking-[-0.02em] text-ink">{card.metric}</span>
                <p className="mt-2 text-[13px] leading-[1.5] text-ink/70">{card.detail}</p>
                <span className="mt-auto pt-3 text-[11px] text-ink/50">Literature reference</span>
              </div>
            ))}
          </div>
        </GlassCard>
      </section>

      <section className="mx-auto w-full max-w-[1280px] scroll-mt-24 px-5 pb-24 sm:px-8 lg:px-16" id="coverage">
        <SectionHeading
          title="Who benefits and what is covered"
          description="AgentShield sits at the tool boundary, so the same controls protect small shops, payment apps, public services and developer stacks."
        />

        <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {BENEFICIARIES.map((item) => (
            <GlassCard key={item.title} className="card-hover p-5">
              <Users size={18} className="text-[#16A34A]" aria-hidden="true" />
              <h3 className="mt-3 text-[17px] font-medium text-ink">{item.title}</h3>
              <p className="mt-2 text-[14px] leading-[1.55] text-ink/70">{item.body}</p>
            </GlassCard>
          ))}
        </div>

        <div className="mt-6 grid gap-4 lg:grid-cols-12">
          <GlassCard strong className="min-w-0 p-6 sm:p-7 lg:col-span-8">
            <div className="flex items-center gap-2 text-[13px] font-medium text-ink/70">
              <ListChecks size={16} aria-hidden="true" />
              OWASP LLM Top 10 coverage
            </div>
            <div className="mt-5 divide-y divide-ink/10">
              {OWASP_COVERAGE.map((item) => (
                <div key={item.id} className="flex flex-col gap-2 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:gap-6">
                  <div className="flex shrink-0 items-center gap-2 sm:w-[250px]">
                    <StatusPill tone="amber">{item.id}</StatusPill>
                    <span className="text-[15px] font-medium text-ink">{item.name}</span>
                  </div>
                  <p className="text-[14px] leading-[1.55] text-ink/70">{item.control}</p>
                </div>
              ))}
            </div>
          </GlassCard>

          <GlassCard className="min-w-0 p-6 sm:p-7 lg:col-span-4">
            <div className="flex items-center gap-2 text-[13px] font-medium text-ink/70">
              <BookOpen size={16} aria-hidden="true" />
              Sources
            </div>
            <ol className="mt-4 space-y-2.5">
              {REFERENCES.map((ref, i) => (
                <li key={ref} className="text-[13px] leading-[1.5] text-ink/70">
                  <span className="code-surface mr-1.5 text-ink/50">{i + 1}.</span>
                  {ref}
                </li>
              ))}
            </ol>
          </GlassCard>
        </div>
      </section>
    </>
  );
}
