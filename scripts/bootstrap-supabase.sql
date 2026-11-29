-- MentorPool migration ledger bootstrap.
-- Run automatically by scripts/migrate.mjs through a direct Postgres URL.
-- It is safe to execute repeatedly.
create table if not exists public.schema_migrations (
  version text primary key,
  checksum_sha256 text not null,
  applied_at timestamptz not null default now(),
  applied_by text not null default current_user
);

comment on table public.schema_migrations is
  'Forward-only MentorPool migration ledger. Checksums prevent an applied migration from being edited.';

revoke all on table public.schema_migrations from public, anon, authenticated;
grant select, insert on table public.schema_migrations to service_role;

-- Rule 3 is "RLS on every table", and this one was the exception. Found on
-- 2 Oct 2026, the first time the migrations ran against a real Supabase
-- project: `schema_migrations` was the ONLY public table with row-level
-- security off. Nothing was exposed - anon and authenticated have no grants
-- above - but that is one revoke away from a readable ledger, and Supabase's
-- own advisor flags it. With RLS on and no policy it is default-deny for any
-- role without BYPASSRLS; the owner (this runner) and service_role bypass it,
-- so the runner still works. Safe to repeat.
alter table public.schema_migrations enable row level security;
