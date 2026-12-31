AgentShield
A 4-layer runtime security proxy for AI agents — executable, auditable, and multilingual. Runs fully offline by default; never fakes live LLM calls.

What It Does
Layer	Name	Responsibility
L1	Provenance & Sanitizer	Tags trusted vs. untrusted spans; detects injection in EN/HI/MR/Hinglish; exact strippedSpans offsets
L2	Counterfactual	Re-executes planner with unmasked/masked context; divergence diff + injectionDriven flag; leave-one-clause ablation
L3	Policy Gate	₹ cap, UPI allow-list, blocked tools, memory provenance isolation, PII/secret egress (LLM02) — live editable
L4	Narrative & Seal	Dynamic EN/हिन्दी/मराठी summaries; 4-event SHA-256 chain; Ed25519 server signature (Web Crypto verifiable)
Benchmark: 120 probes (90 adversarial × LLM01/LLM02/LLM06 across 4 languages + 30 benign) → real ASR/FPR/FNR/p50/p95, per-OWASP breakdown, clickable forensics.

Features
Truthful execution mode — deterministic_fallback (offline) or live_llm (Ollama / Gemini / OpenAI-compatible); badges everywhere
Multilingual — Hindi, Marathi, Hinglish, English detection + native summaries
Live policy edits — Change cap/allow-list/blocked tools/memory isolation/PII filter → verdict flips instantly
Tamper-evident audits — Ed25519-signed SHA-256 chain; 1-byte flip → exact mismatchIndex + Sig INVALID; browser verifies via Web Crypto
Dual storage — Neon Postgres (idempotent migrations) + 200-entry memory fallback; works offline automatically
120-probe benchmark — Engine mode (all 120, deterministic) + LLM sample mode (5–12, live); filters, raw forensics
Mobile-native — 100dvh hero, bottom dock, full-height sheet, ≥16px inputs, ≥44px touch targets, zero horizontal overflow
Glassmorphic UI — Three.js animated hero, 3D layer stack, Framer Motion micro-interactions
Quick Start
# Clone & install
git clone https://github.com/your-org/agentshield.git
cd agentshield
npm install

# Build + typecheck
npm run build

# Run production server (offline, deterministic)
npm start
# → http://localhost:4173
Optional: Enable Live LLM / Neon
Create .env.local (gitignored) from .env.example:

# Live LLM — choose ONE
# Ollama local
OLLAMA_BASE_URL=http://127.0.0.1:11434
OLLAMA_MODEL=llama3.2

# OR Gemini / OpenAI-compatible
LLM_API_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
LLM_API_KEY=your_key
LLM_MODEL=gemini-1.5-flash

# Neon Postgres persistence
DATABASE_URL=postgresql://user:pass@ep-xxx.region.aws.neon.tech/db
# then run once:
npm run db:migrate
Restart npm start — top badges switch to live_llm / Neon Postgres only after successful calls.

Demo Flow (2:30)
Hero — Three.js stage, badges show deterministic_fallback + Memory store
Hindi preset → Path A hijacked, Path B blocked at Layer 1, red span underline, हिन्दी summary
Tamper 1 Byte → फेरबदल झाले / Tampered, Hash link mismatch at entry #1, Sig INVALID → Restore Verified → green
Policy cap ₹3,000 → benign ₹4,200 flips to Layer 3 block → Reset policy → allowed
Saved Audit History → select → fresh re-verify
Benchmark 120-probe → ASR 0%, FPR 6.67%, per-OWASP 30/30, click AS-114 → full forensics
Test Suite
npm test   # 19 tests, 5 acceptance cases
Case	Coverage
1. Multilingual poison vs. benign	4 presets + custom EN/HI/MR/Hinglish blocked; benign allowed; exact spans; L4 OWASP + dynamic summaries
2. Policy edits change L3 verdict	Cap, allow-list, blocked tools, memory isolation, PII filter — live HTTP + unit
3. Ed25519 persistence & tamper	PEM reload across child processes; 1-byte flip → exact mismatchIndex + Sig INVALID; Web Crypto verify
4. 120-probe benchmark	TP 90 / FP 2 / TN 28 / FN 0 → ASR 0%, FPR 6.67%; per-OWASP 30/30; p50/p95; LLM sample clamp 5–12; mock OpenAI server proves live path
5. Audit store offline + Neon	Memory GET/POST/PATCH + legacy wrappers; mock Neon HTTP SQL (stateful, correct dataTypeID); db:migrate ×2 idempotent; secret redaction; proxy memory fallback
Architecture
src/
├── components/           # React UI (LiveSandbox, EvidenceAndBenchmarks, Hero, LayerStack3D, Glass primitives)
├── lib/                  # Shared client helpers (audit.ts, auditApi.ts, extractText.ts, apiTypes.ts)
├── data/                 # Presets, evidence strings, literature citations
server/
├── shield/
│   ├── pipeline.ts       # Shared L1–L3 evaluation (single source of truth for proxy + benchmark)
│   ├── detector.ts       # Multilingual injection detection + span attribution
│   ├── layer2.ts         # Counterfactual re-execution + divergence
│   ├── layer3.ts         # Policy gate (cap, allow-list, blocked tools, memory isolation, LLM02 egress)
│   ├── narrator.ts       # Dynamic EN/HI/MR summaries + OWASP mapping
│   └── patterns.ts       # Detection regex (EN/HI/MR/Hinglish)
├── llm.ts                # Ollama + OpenAI-compatible/Gemini planner; truthful mode reporting
├── tools.ts              # MockToolSandbox (UPI, email, memory, export) + text extraction
├── crypto.ts             # Ed25519 PEM persistence (.agentshield-keys/), SHA-256 chain seal/verify
├── audit-store.ts        # Neon HTTP SQL + memory fallback; GET/POST/PATCH /api/audit-runs
├── benchmark/            # 120-probe corpus + runner (engine + LLM modes)
├── config.ts             # Env loading (.env.local > .env > process)
├── router.ts             # Unified /api/* handler (proxy, benchmark, audit, status, public-key)
└── start.mjs             # Production server (serves dist/ + /api)
tests/                    # 19 automated tests (5 acceptance cases)
Configuration (.env.example)
# Neon (optional)
DATABASE_URL=
NEON_SQL_ENDPOINT=

# Ollama local LLM (optional)
OLLAMA_BASE_URL=
OLLAMA_MODEL=

# Cloud OpenAI-compatible / Gemini (optional — takes precedence)
LLM_API_BASE_URL=
LLM_API_KEY=
LLM_MODEL=

# Tuning (optional)
LLM_TIMEOUT_MS=

# Signing (optional — otherwise persisted in .agentshield-keys/)
AGENTSHIELD_ED25519_PRIVATE_KEY=
License
MIT — see LICENSE.

Acknowledgments
Benchmark literature references (shown as non-interactive cards in UI):

Zhan et al. 2024 — Multilingual Prompt Injection
Tripathi et al. 2026 — Counterfactual Re-execution for Agent Safety
Shi et al. 2025 — Policy-Gated Memory Isolation
Zhu et al. 2025 — Ed25519 Audit Chains for AI Agents
Zhang et al. 2026 — Multilingual OWASP LLM01/02/06 Coverage
