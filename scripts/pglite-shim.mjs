/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE SUPABASE SURFACE THE MIGRATIONS ASSUME EXISTS
 * ═══════════════════════════════════════════════════════════════════════
 *  Shared by `run-migrations-pglite.mjs`, `bisect-migration-pglite.mjs` and
 *  the Cucumber harness. One copy, because the bisect script previously
 *  lifted it out of the runner with a regular expression — and a shim that
 *  can silently differ between the tool that says "it applies" and the tool
 *  that says "here is why it does not" is worse than no shim.
 *
 *  ⚠️  EVERY LINE IS AN ASSUMPTION BEING TESTED AGAINST, NOT A FACT. These
 *      objects belong to Supabase and are versioned independently of this
 *      repository. Where the shim differs from theirs, a passing run measured
 *      the shim. That caveat is the price of running Postgres without
 *      Supabase, and it is worth paying — but not worth forgetting.
 */
export const PGLITE_SHIM = `
-- Supabase's three database roles. RLS only means anything when the caller is
-- NOT a superuser, so the harness switches to \`authenticated\` before asserting.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;

create schema if not exists auth;
create schema if not exists storage;
create schema if not exists extensions;

/**
 * auth.uid() reads a session setting, which is how Supabase's own
 * implementation works underneath — it decodes request.jwt.claims. A test
 * becomes somebody with
 *   select set_config('request.jwt.claim.sub', '<uuid>', false);
 */
create or replace function auth.uid() returns uuid
language sql stable as $fn$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$fn$;

create or replace function auth.jwt() returns jsonb
language sql stable as $fn$
  select coalesce(
    nullif(current_setting('request.jwt.claims', true), '')::jsonb,
    jsonb_build_object('role', coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'authenticated'))
  );
$fn$;

create or replace function auth.role() returns text
language sql stable as $fn$
  select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'authenticated');
$fn$;

/**
 * auth.users — and the columns matter more than they look.
 *
 * ⚠️  raw_user_meta_data IS NOT DECORATION. Migration 005 puts a trigger on
 *     this table (on_auth_user_created) that reads
 *     new.raw_user_meta_data->>'full_name' to create the profile row. With
 *     the column absent, every insert into auth.users failed with
 *
 *     (No backticks anywhere in this file's SQL string: it is a JavaScript
 *     template literal, and an unescaped one terminates it — which is exactly
 *     how this comment broke the build the first time.)
 *
 *         record "new" has no field "raw_user_meta_data"
 *
 *     — which the migration RUN never noticed, because it creates the trigger
 *     without ever firing it. Only the Cucumber harness, which actually
 *     inserts a user, found it.
 *
 *     That is the shim-fidelity caveat arriving in practice rather than in a
 *     comment: the columns present here are the ones this codebase happens to
 *     touch, and the next one it touches will fail the same way.
 */
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  phone text,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  raw_app_meta_data jsonb not null default '{}'::jsonb,
  email_confirmed_at timestamptz,
  phone_confirmed_at timestamptz,
  last_sign_in_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

/**
 * storage.buckets — migration 074 bootstraps buckets into it.
 *
 * ⚠️  THESE COLUMNS ARE A GUESS AT SUPABASE'S SHAPE. 074 applying here means
 *     "the statement is well-formed against a plausible schema", not "it will
 *     apply to Supabase".
 */
create table if not exists storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets(id),
  name text,
  owner uuid,
  created_at timestamptz not null default now(),
  metadata jsonb
);

grant usage on schema auth, storage, public to anon, authenticated, service_role;
grant select on auth.users to authenticated, service_role;

create extension if not exists pgcrypto;
create extension if not exists pg_trgm;
`;
