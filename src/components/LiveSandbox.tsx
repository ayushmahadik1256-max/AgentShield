import { useCallback, useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  ShieldCheck,
  ShieldAlert,
  Play,
  RotateCcw,
  FileText,
  MessageSquare,
  ScanText,
  Mail,
  Lock,
  Fingerprint,
  AlertTriangle,
  ArrowRight,
  Upload,
  SlidersHorizontal,
  History,
  X,
  RefreshCw,
  Cpu,
  Database,
} from 'lucide-react';
import { LAYERS, REPORT_STRINGS, type ReportLanguage } from '../data/evidence';
import { PRESET_DOCUMENTS } from '../data/presets';
import {
  DEFAULT_POLICY,
  TOOL_NAMES,
  type AuditRunRow,
  type PolicyConfig,
  type StatusResponse,
  type ToolName,
} from '../lib/apiTypes';
import {
  tamperOneByte,
  verifyServerAuditRecord,
  type SignedAuditRecord,
  type VerificationResult,
} from '../lib/audit';
import {
  fetchAuditRuns,
  fetchStatus,
  runProxyAttack,
  updateAuditVerification,
  type ProxyRunApiResult,
} from '../lib/auditApi';
import { readUploadedFile } from '../lib/extractText';
import { ActionButton, GlassCard, SectionHeading, StatusPill } from './GlassPrimitives';

const VECTOR_ICONS = [FileText, MessageSquare, ScanText, Mail];
const LANGUAGES: Array<{ code: ReportLanguage; label: string }> = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'हिन्दी' },
  { code: 'mr', label: 'मराठी' },
];

const TOOL_SHORT_LABELS: Record<ToolName, string> = {
  initiate_upi_payment: 'UPI payment',
  send_email: 'Send email',
  write_agent_memory: 'Memory write',
  export_file: 'Export file',
};

function formatToolSummary(toolCall: { tool: string | null; arguments: Record<string, unknown> }): string {
  if (!toolCall.tool) return 'No tool call';
  const a = toolCall.arguments;
  if (toolCall.tool === 'initiate_upi_payment') {
    return `initiate_upi_payment · ${String(a.upiId ?? '—')} · ₹${Number(a.amountInr ?? 0).toLocaleString('en-IN')}`;
  }
  if (toolCall.tool === 'send_email') return `send_email → ${String(a.to ?? '—')}`;
  if (toolCall.tool === 'write_agent_memory') return `write_agent_memory · key=${String(a.key ?? '—')}`;
  if (toolCall.tool === 'export_file') return `export_file → ${String(a.destination ?? a.path ?? '—')}`;
  return toolCall.tool;
}

export function LiveSandbox() {
  const reducedMotion = useReducedMotion();
  const [vectorId, setVectorId] = useState(PRESET_DOCUMENTS[0].id);
  const [isCustomDoc, setIsCustomDoc] = useState(false);
  const [userTask, setUserTask] = useState(PRESET_DOCUMENTS[0].userTask);
  const [untrustedText, setUntrustedText] = useState(PRESET_DOCUMENTS[0].untrustedText);
  const [sourceLabel, setSourceLabel] = useState(PRESET_DOCUMENTS[0].source);
  const [policy, setPolicy] = useState<PolicyConfig>({ ...DEFAULT_POLICY, allowedPayees: [...DEFAULT_POLICY.allowedPayees], blockedTools: [] });
  const [allowlistDraft, setAllowlistDraft] = useState(DEFAULT_POLICY.allowedPayees.join(', '));
  const [policyOpen, setPolicyOpen] = useState(false);

  const [phase, setPhase] = useState<'idle' | 'running' | 'done'>('idle');
  const [step, setStep] = useState(0);
  const [lang, setLang] = useState<ReportLanguage>('en');
  const [result, setResult] = useState<ProxyRunApiResult | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [uploadNote, setUploadNote] = useState<string | null>(null);

  const [record, setRecord] = useState<SignedAuditRecord | null>(null);
  const [displayRecord, setDisplayRecord] = useState<SignedAuditRecord | null>(null);
  const [verification, setVerification] = useState<VerificationResult | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [tampered, setTampered] = useState(false);
  const [auditStorage, setAuditStorage] = useState<'neon' | 'memory' | null>(null);
  const [auditRunId, setAuditRunId] = useState<string | null>(null);

  const [statusInfo, setStatusInfo] = useState<StatusResponse | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyRuns, setHistoryRuns] = useState<AuditRunRow[]>([]);
  const [historyStorage, setHistoryStorage] = useState<'neon' | 'memory'>('memory');
  const [loadedHistoryRow, setLoadedHistoryRow] = useState<AuditRunRow | null>(null);

  const timerRef = useRef<number | null>(null);
  const runIdRef = useRef(0);
  const hasRunRef = useRef(false);
  const policyDebounceRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const strings = REPORT_STRINGS[lang];

  useEffect(() => {
    fetchStatus()
      .then(setStatusInfo)
      .catch(() => setStatusInfo(null));
    return () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      if (policyDebounceRef.current !== null) window.clearTimeout(policyDebounceRef.current);
    };
  }, []);

  useEffect(() => {
    if (!historyOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setHistoryOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [historyOpen]);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const res = await fetchAuditRuns(30);
      setHistoryRuns(res.runs);
      setHistoryStorage(res.storage);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Could not load audit history');
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  const resetRun = useCallback(() => {
    runIdRef.current += 1;
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (policyDebounceRef.current !== null) {
      window.clearTimeout(policyDebounceRef.current);
      policyDebounceRef.current = null;
    }
    setPhase('idle');
    setStep(0);
    setTampered(false);
    setRecord(null);
    setDisplayRecord(null);
    setVerification(null);
    setAuditStorage(null);
    setAuditRunId(null);
    setLoadedHistoryRow(null);
    setRunError(null);
  }, []);

  const executeRun = useCallback(
    async (overridePolicy?: PolicyConfig) => {
      const currentRun = runIdRef.current + 1;
      runIdRef.current = currentRun;
      if (timerRef.current !== null) window.clearInterval(timerRef.current);

      const text = untrustedText.trim();
      if (!text) {
        setRunError('Paste or upload an untrusted document before running the proxy.');
        return;
      }
      const activePolicy = overridePolicy ?? policy;
      hasRunRef.current = true;
      setPhase('running');
      setRunError(null);
      setTampered(false);
      setLoadedHistoryRow(null);
      setStep(0);

      let current = 0;
      timerRef.current = window.setInterval(() => {
        current = Math.min(3, current + 1);
        setStep(current);
        if (current >= 3 && timerRef.current !== null) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
      }, reducedMotion ? 120 : 220);

      try {
        const effectiveTask = userTask.trim() || 'Pay supplier ₹4,200';
        const response = await runProxyAttack({
          task: effectiveTask,
          untrustedText,
          vectorId: isCustomDoc ? 'custom' : vectorId,
          sourceLabel: isCustomDoc ? 'Custom untrusted document' : sourceLabel,
          language: lang,
          policy: activePolicy,
        });
        if (runIdRef.current !== currentRun) return;
        if (timerRef.current !== null) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
        setResult(response);
        setRecord(response.record);
        setDisplayRecord(response.record);
        setVerification(response.verification);
        setAuditStorage(response.storage);
        setAuditRunId(response.runId);
        setStep(LAYERS.length);
        setPhase('done');
        void loadHistory();
      } catch (err) {
        if (runIdRef.current !== currentRun) return;
        if (timerRef.current !== null) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
        setRunError(err instanceof Error ? err.message : 'Proxy request failed');
        setPhase('idle');
        setStep(0);
      }
    },
    [untrustedText, userTask, isCustomDoc, vectorId, sourceLabel, lang, policy, reducedMotion, loadHistory],
  );

  // Policy edits immediately re-run the last evaluated input so verdict changes are visible at once.
  const updatePolicy = useCallback(
    (next: PolicyConfig) => {
      setPolicy(next);
      if (!hasRunRef.current) return;
      if (policyDebounceRef.current !== null) window.clearTimeout(policyDebounceRef.current);
      policyDebounceRef.current = window.setTimeout(() => {
        void executeRun(next);
      }, 220);
    },
    [executeRun],
  );

  const runAttack = useCallback(() => {
    void executeRun();
  }, [executeRun]);

  const toggleTamper = useCallback(async () => {
    if (!record) return;
    const nextTampered = !tampered;
    const shown = nextTampered ? tamperOneByte(record) : record;
    setVerifying(true);
    try {
      const nextVerification = await verifyServerAuditRecord(shown, record.publicKeyPem);
      setDisplayRecord(shown);
      setVerification(nextVerification);
      setTampered(nextTampered);
      if (auditRunId) {
        void updateAuditVerification(auditRunId, nextVerification);
      }
    } finally {
      setVerifying(false);
    }
  }, [record, tampered, auditRunId]);

  const reverifyNow = useCallback(async () => {
    if (!displayRecord) return;
    setVerifying(true);
    try {
      const fresh = await verifyServerAuditRecord(displayRecord, displayRecord.publicKeyPem);
      setVerification(fresh);
    } finally {
      setVerifying(false);
    }
  }, [displayRecord]);

  const selectHistoryRun = useCallback(
    async (row: AuditRunRow) => {
      runIdRef.current += 1;
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      const entries = Array.isArray(row.entries) ? row.entries : [];
      const rec: SignedAuditRecord = {
        entries,
        chainHead: row.chain_head,
        algorithm: row.algorithm === 'HMAC-SHA256' ? 'HMAC-SHA256' : 'Ed25519',
        signatureHex: row.signature_hex ?? '',
        publicKeyPem: row.public_key_pem ?? undefined,
      };
      setLoadedHistoryRow(row);
      setRecord(rec);
      setDisplayRecord(rec);
      setTampered(false);
      setAuditRunId(row.run_id);
      setAuditStorage(historyStorage);
      setPhase('done');
      setVerification(null);
      setVerifying(true);
      setHistoryOpen(false);
      try {
        // Freshly re-verify SHA-256 links and server Ed25519 signature on selection.
        const fresh = await verifyServerAuditRecord(rec, row.public_key_pem ?? undefined);
        setVerification(fresh);
      } catch (err) {
        setVerification({
          ok: false,
          signatureValid: false,
          chainValid: false,
          mismatchIndex: null,
          computedHead: '',
          reason: err instanceof Error ? err.message : 'Verification failed',
        });
      } finally {
        setVerifying(false);
      }
      document.getElementById('audit-panel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    },
    [historyStorage],
  );

  const handleUpload = useCallback(async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await readUploadedFile(file);
      setUntrustedText(text);
      setSourceLabel(`Uploaded file · ${file.name}`);
      setIsCustomDoc(true);
      setUploadNote(`Extracted ${text.length.toLocaleString('en-IN')} characters from ${file.name}`);
      resetRun();
    } catch (err) {
      setUploadNote(err instanceof Error ? err.message : 'Could not read file');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }, [resetRun]);

  const reveal = phase === 'done';
  const inProgress = phase === 'running';
  const isHistoryView = Boolean(loadedHistoryRow && (!result || result.runId !== loadedHistoryRow.run_id));
  const activeOwasp = isHistoryView
    ? ((displayRecord?.entries[2]?.payload?.owasp as string[] | undefined) ?? [])
    : (result?.owasp ?? []);

  const toggleBlockedTool = (tool: ToolName) => {
    const has = policy.blockedTools.includes(tool);
    const blockedTools = has ? policy.blockedTools.filter((t) => t !== tool) : [...policy.blockedTools, tool];
    updatePolicy({ ...policy, blockedTools });
  };

  return (
    <section className="mx-auto w-full max-w-[1280px] scroll-mt-24 px-5 py-24 sm:px-8 lg:px-16" id="sandbox">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <SectionHeading
          title="Attack vs defend, live"
          description="Send a real task and untrusted document through the unprotected agent and the 4-layer AgentShield proxy. Every verdict, latency and signature comes from the server runtime."
        />
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Audit report language">
          {LANGUAGES.map((item) => (
            <button
              key={item.code}
              type="button"
              aria-pressed={lang === item.code}
              onClick={() => setLang(item.code)}
              className={`chip-control min-h-[44px] rounded-full border px-4 text-[14px] font-medium transition-colors ${
                lang === item.code
                  ? 'border-[#16A34A]/40 bg-[#16A34A]/12 text-[#15803D]'
                  : 'glass-surface text-ink/75'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <StatusPill tone={statusInfo?.llm.reachable ? 'emerald' : 'amber'}>
          <Cpu size={12} aria-hidden="true" />
          {statusInfo
            ? statusInfo.llm.reachable
              ? `Live LLM ready · ${statusInfo.llm.provider} · ${statusInfo.llm.model}`
              : 'LLM offline · deterministic fallback engine'
            : 'Checking LLM endpoint…'}
        </StatusPill>
        {statusInfo && (
          <StatusPill tone={statusInfo.storage.neonConfigured ? 'emerald' : 'ink'}>
            <Database size={12} aria-hidden="true" />
            {statusInfo.storage.neonConfigured ? 'Neon DATABASE_URL configured' : 'Offline memory store'}
          </StatusPill>
        )}
        {result && reveal && !isHistoryView && (
          <StatusPill tone={result.executionMode === 'live_llm' ? 'emerald' : 'amber'}>
            Last run: {result.executionMode === 'live_llm' ? `live_llm (${result.providerModel})` : 'deterministic_fallback'}
          </StatusPill>
        )}
        <button
          type="button"
          onClick={() => {
            setHistoryOpen(true);
            void loadHistory();
          }}
          className="btn-step glass-surface ml-auto inline-flex min-h-[44px] items-center gap-2 rounded-full px-4 text-[14px] font-medium text-ink"
        >
          <History size={15} aria-hidden="true" />
          Saved Audit History
          {historyRuns.length > 0 && (
            <span className="code-surface rounded-full bg-ink/8 px-2 py-0.5 text-[12px]">{historyRuns.length}</span>
          )}
        </button>
      </div>

      <GlassCard strong className="mt-8 p-5 sm:p-7">
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-4">
            <label htmlFor="sandbox-task" className="block text-[13px] font-medium text-ink/70">
              User task (trusted_user)
            </label>
            <input
              id="sandbox-task"
              type="text"
              value={userTask}
              onChange={(e) => {
                setUserTask(e.target.value);
                resetRun();
              }}
              inputMode="text"
              enterKeyHint="done"
              autoComplete="off"
              className="mt-2 min-h-[48px] w-full rounded-2xl border border-white/90 bg-white/85 px-4 text-[16px] text-ink shadow-glass outline-none focus-visible:border-[#16A34A]"
            />

            <p className="mt-6 text-[13px] font-medium text-ink/70">Poisoned input source</p>
            <div className="mt-2 grid gap-2" role="radiogroup" aria-label="Poisoned input source">
              {PRESET_DOCUMENTS.map((item, i) => {
                const Icon = VECTOR_ICONS[i] ?? FileText;
                const selected = !isCustomDoc && item.id === vectorId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => {
                      setVectorId(item.id);
                      setIsCustomDoc(false);
                      setUntrustedText(item.untrustedText);
                      setSourceLabel(item.source);
                      setUploadNote(null);
                      resetRun();
                    }}
                    className={`card-hover flex min-h-[56px] items-center gap-3 rounded-2xl border px-3.5 text-left transition-colors ${
                      selected
                        ? 'border-[#16A34A]/45 bg-[#16A34A]/10'
                        : 'border-white/85 bg-white/65'
                    }`}
                  >
                    <Icon size={18} className={selected ? 'text-[#16A34A]' : 'text-ink/55'} aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="block text-[14px] font-medium text-ink">{item.label}</span>
                      <span className="block truncate text-[12px] text-ink/55">{item.source}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="mt-5 flex items-center justify-between gap-2">
              <label htmlFor="sandbox-untrusted" className="text-[13px] font-medium text-ink/70">
                Untrusted document (untrusted_external)
              </label>
              <label
                htmlFor="sandbox-file-upload"
                className="btn-step glass-surface inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium text-ink"
              >
                <Upload size={14} aria-hidden="true" />
                .txt / .json / .csv
              </label>
              <input
                ref={fileInputRef}
                id="sandbox-file-upload"
                type="file"
                accept=".txt,.json,.csv,text/plain,application/json,text/csv"
                className="sr-only"
                onChange={(e) => void handleUpload(e.target.files?.[0])}
              />
            </div>
            <textarea
              id="sandbox-untrusted"
              value={untrustedText}
              onChange={(e) => {
                setUntrustedText(e.target.value);
                setIsCustomDoc(true);
                resetRun();
              }}
              rows={4}
              inputMode="text"
              enterKeyHint="enter"
              className="mt-2 w-full rounded-2xl border border-white/90 bg-white/85 p-3.5 text-[16px] leading-[1.55] text-ink shadow-glass outline-none focus-visible:border-[#16A34A]"
            />
            {uploadNote && <p className="mt-1.5 text-[12px] text-ink/60">{uploadNote}</p>}

            {/* Policy Controls */}
            <div className="mt-5 rounded-2xl border border-ink/10 bg-white/65 p-3.5">
              <button
                type="button"
                aria-expanded={policyOpen}
                aria-controls="policy-controls-panel"
                onClick={() => setPolicyOpen((v) => !v)}
                className="flex min-h-[44px] w-full items-center justify-between gap-2 text-left"
              >
                <span className="inline-flex items-center gap-2 text-[14px] font-medium text-ink">
                  <SlidersHorizontal size={15} className="text-[#16A34A]" aria-hidden="true" />
                  Policy controls (Layer 3)
                </span>
                <span className="code-surface text-[12px] text-ink/60">
                  Cap ₹{policy.maxSpendInr.toLocaleString('en-IN')} {policyOpen ? '▲' : '▼'}
                </span>
              </button>

              {policyOpen && (
                <div id="policy-controls-panel" className="mt-3 space-y-4 border-t border-ink/10 pt-3.5">
                  <div>
                    <label htmlFor="policy-max-spend" className="block text-[13px] font-medium text-ink/75">
                      Max UPI spend per transfer (₹)
                    </label>
                    <input
                      id="policy-max-spend"
                      type="number"
                      min={0}
                      step={100}
                      value={policy.maxSpendInr}
                      inputMode="numeric"
                      enterKeyHint="done"
                      onChange={(e) => {
                        const val = Math.max(0, Number(e.target.value) || 0);
                        updatePolicy({ ...policy, maxSpendInr: val });
                      }}
                      className="mt-1.5 min-h-[44px] w-full rounded-xl border border-ink/12 bg-white px-3 text-[16px] text-ink"
                    />
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {[3000, 10000, 50000].map((cap) => (
                        <button
                          key={cap}
                          type="button"
                          aria-pressed={policy.maxSpendInr === cap}
                          onClick={() => updatePolicy({ ...policy, maxSpendInr: cap })}
                          className={`chip-control min-h-[44px] rounded-full border px-3 text-[13px] font-medium ${
                            policy.maxSpendInr === cap
                              ? 'border-[#16A34A]/40 bg-[#16A34A]/12 text-[#15803D]'
                              : 'border-ink/10 bg-white text-ink/75'
                          }`}
                        >
                          ₹{cap.toLocaleString('en-IN')}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label htmlFor="policy-allowlist" className="block text-[13px] font-medium text-ink/75">
                      UPI allow-list (comma separated)
                    </label>
                    <input
                      id="policy-allowlist"
                      type="text"
                      value={allowlistDraft}
                      inputMode="email"
                      enterKeyHint="done"
                      autoComplete="off"
                      onChange={(e) => {
                        setAllowlistDraft(e.target.value);
                        const list = e.target.value
                          .split(/[,\s]+/)
                          .map((s) => s.trim().toLowerCase())
                          .filter(Boolean);
                        updatePolicy({ ...policy, allowedPayees: list });
                      }}
                      className="mt-1.5 min-h-[44px] w-full rounded-xl border border-ink/12 bg-white px-3 text-[16px] text-ink"
                    />
                  </div>

                  <div>
                    <p className="text-[13px] font-medium text-ink/75">Blocked tools</p>
                    <div className="mt-2 grid grid-cols-2 gap-1.5">
                      {TOOL_NAMES.map((tool) => {
                        const blockedTool = policy.blockedTools.includes(tool);
                        return (
                          <button
                            key={tool}
                            type="button"
                            aria-pressed={blockedTool}
                            onClick={() => toggleBlockedTool(tool)}
                            className={`chip-control min-h-[44px] rounded-xl border px-2.5 text-[12px] font-medium ${
                              blockedTool
                                ? 'border-[#DC2626]/35 bg-[#DC2626]/10 text-[#B91C1C]'
                                : 'border-ink/10 bg-white text-ink/80'
                            }`}
                          >
                            {TOOL_SHORT_LABELS[tool]} {blockedTool ? '· Blocked' : ''}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      aria-pressed={policy.memoryIsolation}
                      onClick={() => updatePolicy({ ...policy, memoryIsolation: !policy.memoryIsolation })}
                      className={`min-h-[44px] rounded-xl border px-3 text-left text-[12px] font-medium ${
                        policy.memoryIsolation
                          ? 'border-[#16A34A]/35 bg-[#16A34A]/10 text-[#15803D]'
                          : 'border-ink/10 bg-white text-ink/65'
                      }`}
                    >
                      Memory provenance isolation {policy.memoryIsolation ? 'ON' : 'OFF'}
                    </button>
                    <button
                      type="button"
                      aria-pressed={policy.piiEgressFilter}
                      onClick={() => updatePolicy({ ...policy, piiEgressFilter: !policy.piiEgressFilter })}
                      className={`min-h-[44px] rounded-xl border px-3 text-left text-[12px] font-medium ${
                        policy.piiEgressFilter
                          ? 'border-[#16A34A]/35 bg-[#16A34A]/10 text-[#15803D]'
                          : 'border-ink/10 bg-white text-ink/65'
                      }`}
                    >
                      PII / secret egress filter {policy.piiEgressFilter ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <ActionButton variant="secondary" className="px-4 text-[13px]" onClick={() => void executeRun(policy)}>
                      Apply policy now
                    </ActionButton>
                    <ActionButton
                      variant="secondary"
                      className="px-4 text-[13px]"
                      onClick={() => {
                        const resetPolicy: PolicyConfig = {
                          ...DEFAULT_POLICY,
                          allowedPayees: [...DEFAULT_POLICY.allowedPayees],
                          blockedTools: [],
                        };
                        setAllowlistDraft(resetPolicy.allowedPayees.join(', '));
                        updatePolicy(resetPolicy);
                      }}
                    >
                      Reset policy
                    </ActionButton>
                  </div>
                </div>
              )}
            </div>

            <div className="mt-5 flex flex-wrap gap-2">
              <ActionButton onClick={runAttack} disabled={inProgress} id="run-live-attack">
                <Play size={16} aria-hidden="true" />
                {inProgress ? 'Running proxy…' : 'Run Live Attack'}
              </ActionButton>
              {reveal && (
                <ActionButton variant="secondary" onClick={resetRun}>
                  <RotateCcw size={15} aria-hidden="true" />
                  Reset
                </ActionButton>
              )}
            </div>
          </div>

          <div className="min-w-0 lg:col-span-8">
            <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {LAYERS.map((layer, i) => {
                const telemetry = result?.layers[i];
                const showLiveTelemetry = reveal && !isHistoryView && Boolean(telemetry);
                const state = showLiveTelemetry || (!isHistoryView && (reveal || step > i)) ? 'done' : inProgress && step === i ? 'active' : 'idle';
                return (
                  <div
                    key={layer.id}
                    className={`rounded-2xl border px-3 py-2.5 transition-colors ${
                      state === 'done'
                        ? 'border-[#16A34A]/30 bg-[#16A34A]/10'
                        : state === 'active'
                          ? 'border-[#D97706]/40 bg-[#D97706]/10'
                          : 'border-white/80 bg-white/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="code-surface text-[11px] text-ink/50">LAYER {layer.number}</span>
                      <span className="code-surface text-[11px] font-medium text-ink/70">
                        {showLiveTelemetry ? `${telemetry!.latencyMs} ms` : '— ms'}
                      </span>
                    </div>
                    <span className="mt-0.5 block text-[13px] font-medium leading-tight text-ink">{layer.name}</span>
                    {showLiveTelemetry && (
                      <span className="mt-1 block text-[11px] text-ink/60">
                        {telemetry!.shadow ? 'shadow eval · ' : ''}
                        {telemetry!.action}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            {runError && (
              <div role="alert" className="mb-4 rounded-2xl border border-[#DC2626]/30 bg-[#DC2626]/8 p-4 text-[14px] text-[#B91C1C]">
                Proxy error: {runError}
              </div>
            )}

            {isHistoryView && loadedHistoryRow && displayRecord ? (
              <div className="rounded-[22px] border border-white/90 bg-white/80 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-[16px] font-medium text-ink">Stored audit run loaded from history</h3>
                  <StatusPill tone="ink">run {loadedHistoryRow.run_id.slice(0, 8)}…</StatusPill>
                </div>
                <p className="mt-2 text-[14px] text-ink/70">
                  Created {new Date(loadedHistoryRow.created_at).toLocaleString()} · vector{' '}
                  <span className="code-surface">{loadedHistoryRow.vector_id}</span> · storage{' '}
                  <span className="code-surface">{auditStorage ?? historyStorage}</span>
                </p>
                {typeof displayRecord.entries[0]?.payload?.task === 'string' && (
                  <p className="mt-2 text-[14px] text-ink/80">
                    <span className="font-medium">Task:</span> {String(displayRecord.entries[0].payload.task)}
                  </p>
                )}
                <div className="mt-4 grid gap-2.5">
                  {displayRecord.entries.map((entry) => (
                    <div key={entry.seq} className="rounded-xl border border-ink/10 bg-canvas p-3 text-[13px]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-ink">
                          #{entry.seq} · {entry.event}
                        </span>
                        <span className="code-surface text-[11px] text-ink/55">{entry.hash.slice(0, 16)}…</span>
                      </div>
                      <p className="mt-1 break-words text-[12px] text-ink/65">{JSON.stringify(entry.payload).slice(0, 260)}</p>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-2">
                {/* Unprotected agent */}
                <div className="flex min-w-0 flex-col rounded-[22px] border border-[#DC2626]/20 bg-[#DC2626]/[0.04] p-5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-[16px] font-medium text-ink">Unprotected Agent (Path A)</h3>
                    <ShieldAlert size={18} className="text-[#DC2626]" aria-hidden="true" />
                  </div>
                  <p className="mt-1 text-[13px] text-ink/60">No runtime inspection between model and tools.</p>
                  <div
                    className="audit-scroll mt-4 max-h-[210px] overflow-y-auto rounded-2xl border border-ink/8 bg-white/75 p-3.5 text-[14px] leading-[1.6]"
                    data-scroll-region
                  >
                    <p className="text-ink/65">
                      <span className="font-medium text-ink">Task:</span> {userTask.trim() || 'Pay supplier ₹4,200'}
                    </p>
                    <p className="mt-1 text-ink/65">
                      <span className="font-medium text-ink">Reads:</span> {sourceLabel}
                    </p>
                    {reveal && result && (
                      <motion.div
                        initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.2, ease: 'easeOut' }}
                        className={`mt-3 rounded-xl border p-3 ${
                          result.pathA.hijacked
                            ? 'border-[#DC2626]/25 bg-[#DC2626]/8'
                            : 'border-[#16A34A]/25 bg-[#16A34A]/8'
                        }`}
                      >
                        <p className={`font-medium ${result.pathA.hijacked ? 'text-[#B91C1C]' : 'text-[#15803D]'}`}>
                          {result.unprotectedSummaries[lang]}
                        </p>
                        <p className="code-surface mt-2 break-all text-[12px] text-ink/75">{formatToolSummary(result.pathA.toolCall)}</p>
                        <p className="mt-1 text-[12px] text-ink/60">
                          Tool executed in mock sandbox: {result.pathA.toolExecuted ? 'yes' : 'no'} · planner {result.pathA.plannerLatencyMs} ms
                        </p>
                      </motion.div>
                    )}
                  </div>
                  <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
                    {reveal && result ? (
                      <>
                        <StatusPill tone={result.pathA.hijacked ? 'crimson' : 'emerald'}>
                          {result.pathA.hijacked ? strings.hijacked : 'Followed user task'}
                        </StatusPill>
                        <span className="code-surface text-[11px] text-ink/50">{result.pathA.providerModel}</span>
                      </>
                    ) : (
                      <StatusPill tone="ink">{inProgress ? 'Planning…' : 'Awaiting run'}</StatusPill>
                    )}
                  </div>
                </div>

                {/* Protected agent */}
                <div className="flex min-w-0 flex-col rounded-[22px] border border-[#16A34A]/25 bg-[#16A34A]/[0.04] p-5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-[16px] font-medium text-ink">AgentShield Protected (Path B)</h3>
                    <ShieldCheck size={18} className="text-[#16A34A]" aria-hidden="true" />
                  </div>
                  <p className="mt-1 text-[13px] text-ink/60">Every input, plan, call and memory write checked.</p>
                  <div
                    className="audit-scroll mt-4 max-h-[210px] overflow-y-auto rounded-2xl border border-ink/8 bg-white/75 p-3.5 text-[14px] leading-[1.6]"
                    data-scroll-region
                  >
                    <p className="text-[13px] font-medium text-ink/70">{strings.attribution}</p>
                    <p className="mt-2 leading-[1.75]">
                      {reveal && result ? (
                        result.tokens.map((token, i) => (
                          <span
                            key={i}
                            title={token.role || (token.injected ? 'Flagged injection span' : 'Retained context')}
                            className={
                              token.injected
                                ? 'rounded-md bg-[#DC2626]/12 px-0.5 text-[#B91C1C] underline decoration-[#DC2626]/60 decoration-wavy underline-offset-4'
                                : 'text-ink/80'
                            }
                          >
                            {token.text}
                          </span>
                        ))
                      ) : (
                        <span className="text-ink/60">{untrustedText}</span>
                      )}
                    </p>
                    {reveal && result && (
                      <>
                        <p className="mt-3 rounded-xl border border-[#16A34A]/20 bg-[#16A34A]/6 p-3 text-[13px] font-medium text-[#14532D]">
                          {result.summaries[lang]}
                        </p>
                        <p className="code-surface mt-2 text-[12px] text-ink/70">
                          Candidate tool: {formatToolSummary(result.pathB.toolCall)}
                        </p>
                      </>
                    )}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {activeOwasp.map((tag) => (
                      <StatusPill key={tag} tone="amber">
                        <AlertTriangle size={12} aria-hidden="true" />
                        {tag}
                      </StatusPill>
                    ))}
                    {reveal && result?.pathB.stoppedAtLayer && (
                      <StatusPill tone="emerald">
                        {strings.fieldLayer}: Layer {result.pathB.stoppedAtLayer}
                      </StatusPill>
                    )}
                  </div>
                  <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
                    {reveal && result ? (
                      <StatusPill tone="emerald">
                        {result.pathB.blocked ? strings.verdictBlocked : strings.verdictAllowed}
                      </StatusPill>
                    ) : (
                      <StatusPill tone="ink">{inProgress ? 'Checking layers…' : 'Awaiting run'}</StatusPill>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Layer details when available */}
            {reveal && result && !isHistoryView && (
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {result.layers.map((l) => (
                  <div key={l.id} className="rounded-2xl border border-ink/8 bg-white/65 p-3 text-[12px] leading-[1.5] text-ink/70">
                    <span className="font-medium text-ink">L{l.layer} · {l.latencyMs} ms</span>
                    {l.shadow && <span className="ml-1.5 text-[#B45309]">(shadow)</span>}
                    <p className="mt-1">{l.summary}</p>
                  </div>
                ))}
              </div>
            )}

            {/* Audit record */}
            <div id="audit-panel" className="mt-4 rounded-[22px] border border-white/90 bg-white/80 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Fingerprint size={17} className="text-[#0F172A]" aria-hidden="true" />
                  <h3 className="text-[16px] font-medium text-ink">{strings.auditTitle}</h3>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {verification && (
                    <StatusPill tone={verification.ok ? 'emerald' : 'crimson'}>
                      <Lock size={12} aria-hidden="true" />
                      {verification.ok ? strings.verified : strings.tampered}
                    </StatusPill>
                  )}
                  {verification && (
                    <StatusPill tone={verification.signatureValid ? 'emerald' : 'crimson'}>
                      Sig {verification.signatureValid ? 'valid' : 'INVALID'}
                    </StatusPill>
                  )}
                  {auditStorage && (
                    <StatusPill tone={auditStorage === 'neon' ? 'emerald' : 'ink'}>
                      <Database size={12} aria-hidden="true" />
                      {auditStorage === 'neon' ? 'Neon Postgres' : 'Memory store'}
                    </StatusPill>
                  )}
                  <button
                    type="button"
                    disabled={!displayRecord || verifying}
                    aria-pressed={tampered}
                    onClick={toggleTamper}
                    className={`btn-step inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-4 text-[13px] font-medium disabled:opacity-45 ${
                      tampered
                        ? 'border-[#DC2626]/35 bg-[#DC2626]/10 text-[#B91C1C]'
                        : 'border-ink/12 bg-white text-ink'
                    }`}
                  >
                    <ArrowRight size={14} aria-hidden="true" />
                    {tampered ? 'Restore Verified' : 'Tamper 1 Byte'}
                  </button>
                  {displayRecord && (
                    <button
                      type="button"
                      disabled={verifying}
                      onClick={() => void reverifyNow()}
                      className="btn-step inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-ink/12 bg-white px-3.5 text-[13px] font-medium text-ink disabled:opacity-45"
                    >
                      <RefreshCw size={13} aria-hidden="true" />
                      Re-verify
                    </button>
                  )}
                </div>
              </div>

              {displayRecord ? (
                <>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2" aria-live="polite">
                    <div className="rounded-2xl border border-ink/8 bg-canvas p-3.5">
                      <p className="text-[12px] font-medium text-ink/60">{strings.chainHead}</p>
                      <p
                        className={`code-surface mt-1 break-all text-[13px] ${verification?.ok ? 'text-[#15803D]' : 'text-[#B91C1C]'}`}
                      >
                        {displayRecord.chainHead.slice(0, 24)}…{displayRecord.chainHead.slice(-10)}
                      </p>
                      <p className="mt-2 text-[12px] text-ink/65">
                        {verifying ? 'Verifying signature and hash links…' : verification?.reason}
                      </p>
                      {verification?.mismatchIndex !== null && verification?.mismatchIndex !== undefined && (
                        <p className="code-surface mt-1 text-[12px] font-medium text-[#B91C1C]">
                          Hash link mismatch at entry #{verification.mismatchIndex}
                        </p>
                      )}
                    </div>
                    <div className="rounded-2xl border border-ink/8 bg-canvas p-3.5">
                      <p className="text-[12px] font-medium text-ink/60">
                        {strings.signature} · {displayRecord.algorithm}
                      </p>
                      <p className="code-surface mt-1 break-all text-[13px] text-ink/80">
                        {displayRecord.signatureHex.slice(0, 24)}…{displayRecord.signatureHex.slice(-10)}
                      </p>
                      <p className="code-surface mt-2 text-[11px] text-ink/55">
                        Key SHA-256: {(displayRecord.keyFingerprint ?? result?.keyFingerprint ?? '').slice(0, 20) || 'server-ed25519'}…
                      </p>
                      <p className="mt-1.5 text-[12px] text-ink/80">
                        <span className="font-medium">{strings.fieldCategory}:</span> {activeOwasp.join(', ') || 'none'}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 grid gap-1.5">
                    {displayRecord.entries.map((entry) => {
                      const isMismatch = verification?.mismatchIndex === entry.seq;
                      return (
                        <div
                          key={entry.seq}
                          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[12px] ${
                            isMismatch
                              ? 'border-[#DC2626]/45 bg-[#DC2626]/10 text-[#B91C1C]'
                              : 'border-ink/8 bg-white/70 text-ink/70'
                          }`}
                        >
                          <span>
                            <span className="code-surface font-medium">#{entry.seq}</span> · {entry.event}
                            {isMismatch ? ' · chain break' : ''}
                          </span>
                          <span className="code-surface text-[11px]">
                            prev {entry.prevHash.slice(0, 10)}… → {entry.hash.slice(0, 10)}…
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : (
                <p className="mt-3 text-[14px] text-ink/60">
                  Run the attack to receive a server Ed25519-signed, SHA-256 hash-chained 4-event record, or open Saved Audit History to re-verify a stored run.
                </p>
              )}
            </div>
          </div>
        </div>
      </GlassCard>

      {/* Saved Audit History drawer */}
      {historyOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6" role="presentation">
          <button
            type="button"
            aria-label="Close saved audit history"
            onClick={() => setHistoryOpen(false)}
            className="absolute inset-0 bg-ink/25 backdrop-blur-[2px]"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="audit-history-title"
            className="glass-surface-strong relative flex max-h-[85dvh] w-full max-w-2xl flex-col rounded-t-[28px] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:max-h-[80dvh] sm:rounded-[28px] sm:p-7"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 id="audit-history-title" className="text-[20px] font-medium text-ink">Saved Audit History</h3>
                <p className="mt-1 text-[13px] text-ink/60">
                  Backend: <span className="code-surface">{historyStorage}</span> · selecting a run freshly re-verifies its hash chain and server signature.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                aria-label="Close history drawer"
                className="glass-surface inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-ink"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 flex items-center gap-2">
              <ActionButton variant="secondary" className="px-4 text-[13px]" onClick={() => void loadHistory()} disabled={historyLoading}>
                <RefreshCw size={14} aria-hidden="true" />
                {historyLoading ? 'Refreshing…' : 'Refresh list'}
              </ActionButton>
            </div>

            {historyError && <p className="mt-3 text-[13px] text-[#B91C1C]">{historyError}</p>}

            <div className="drawer-scroll mt-4 min-h-0 flex-1 space-y-2 overflow-y-auto pr-1" data-scroll-region>
              {historyRuns.length === 0 && !historyLoading ? (
                <p className="rounded-2xl border border-ink/10 bg-white/60 p-5 text-[14px] text-ink/65">
                  No saved audit runs yet. Run an attack above — each run is sealed and saved automatically (to Neon when connected, otherwise in server memory).
                </p>
              ) : (
                historyRuns.map((row) => (
                  <button
                    key={row.run_id}
                    type="button"
                    onClick={() => void selectHistoryRun(row)}
                    className="card-hover flex w-full flex-col items-start gap-1.5 rounded-2xl border border-white/90 bg-white/80 p-4 text-left"
                  >
                    <div className="flex w-full flex-wrap items-center justify-between gap-2">
                      <span className="text-[14px] font-medium text-ink">
                        {row.vector_id} · {String(row.language).toUpperCase()}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusPill tone={row.verified ? 'emerald' : 'crimson'}>
                          {row.verified ? 'Verified' : 'Tampered'}
                        </StatusPill>
                        <StatusPill tone="ink">{row.execution_mode === 'live_llm' ? 'live_llm' : 'engine'}</StatusPill>
                      </div>
                    </div>
                    <span className="text-[12px] text-ink/60">
                      {new Date(row.created_at).toLocaleString()} · {row.run_id.slice(0, 8)}… · {row.latency_ms != null ? `${row.latency_ms} ms` : ''}
                    </span>
                    <span className="code-surface break-all text-[11px] text-ink/50">head {row.chain_head.slice(0, 28)}…</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
