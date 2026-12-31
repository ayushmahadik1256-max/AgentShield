-- AgentShield tamper-evident audit storage (Neon Postgres)
-- Applied by `npm run db:migrate` or pasted into the Neon SQL Editor.

create table if not exists public.audit_runs (
  id bigint generated always as identity primary key,
  run_id text not null unique,
  created_at timestamptz not null default now(),
  vector_id text not null,
  language text not null check (language in ('en', 'hi', 'mr')),
  user_task text not null,
  destination text not null,
  chain_head text not null check (chain_head ~ '^[0-9a-f]{64}$'),
  signature_hex text not null check (signature_hex ~ '^[0-9a-f]+$'),
  algorithm text not null check (algorithm in ('Ed25519', 'HMAC-SHA256')),
  verified boolean not null,
  tamper_reason text
);

create table if not exists public.audit_events (
  id bigint generated always as identity primary key,
  run_id text not null references public.audit_runs (run_id) on delete cascade,
  seq integer not null check (seq >= 0),
  event_type text not null,
  ts timestamptz not null,
  hash text not null check (hash ~ '^[0-9a-f]{64}$'),
  previous_hash text not null check (previous_hash ~ '^[0-9a-f]{64}$'),
  payload jsonb not null default '{}'::jsonb,
  unique (run_id, seq)
);

create index if not exists audit_runs_created_at_idx
  on public.audit_runs (created_at desc);

-- Additive, idempotent migration for real proxy runs and server-signed chains.
alter table public.audit_runs add column if not exists execution_mode text;
alter table public.audit_runs add column if not exists provider_model text;
alter table public.audit_runs add column if not exists public_key_fingerprint text;
alter table public.audit_runs add column if not exists events_json jsonb;
alter table public.audit_runs add column if not exists policy_snapshot_json jsonb;
alter table public.audit_runs add column if not exists latency_ms double precision;
alter table public.audit_runs add column if not exists public_key_pem text;
