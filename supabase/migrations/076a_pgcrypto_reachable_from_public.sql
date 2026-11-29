-- ===========================================================================
--  pgcrypto IS NOT IN `public` ON SUPABASE, AND 24 CALL SITES ASSUME IT IS
-- ===========================================================================
--
-- ⚠️  FOUND THE FIRST TIME THIS CHAIN EVER RAN AGAINST A REAL SUPABASE
--     PROJECT. 76 migrations applied cleanly and 077 failed with:
--
--         ERROR: function digest(text, unknown) does not exist
--
--     `001_extensions.sql` does `create extension if not exists pgcrypto`.
--     On PGlite that installs it into `public`. On Supabase pgcrypto is
--     ALREADY installed — into the `extensions` schema — so the statement is
--     a no-op and `digest` never appears in `public`.
--
-- ⚠️  THE SEARCH_PATH ON THE FUNCTIONS IS WHAT MAKES IT BITE. Our functions
--     are declared `security definer set search_path=public`, which is
--     correct hardening: it stops a caller redirecting our resolution. But
--     it also excludes `extensions`, so an unqualified `digest()` cannot be
--     found no matter what the role's search_path says — and the role here
--     DOES have `"$user", public, extensions`.
--
-- ⚠️  AND IT FAILS IN TWO DIFFERENT WAYS, WHICH IS WHY IT LOOKED LIKE ONE
--     BAD MIGRATION RATHER THAN A CLASS OF DEFECT:
--
--       · `language sql`     — body resolved at CREATE time, so it fails
--                              loudly during migration (077, 124).
--       · `language plpgsql` — body resolved at EXECUTION time, so it
--                              applies happily and fails at RUNTIME.
--
--     Migration 065 is already applied and is in the second category. Any
--     fix that only edits later files would leave those broken.
--
-- ⚠️  WHY A WRAPPER RATHER THAN THE OBVIOUS ALTERNATIVES:
--
--       · Schema-qualifying all 24 call sites cannot repair functions that
--         are already applied, and 001-076 have recorded checksums so they
--         may not be edited.
--       · `alter extension pgcrypto set schema public` would move a
--         Supabase-managed extension out from under the platform's own
--         code, which references `extensions.` explicitly. Moving it to
--         suit us is not our call to make on a managed service.
--       · Adding `extensions` to every function's search_path widens the
--         resolution surface of every `security definer` function in the
--         product to fix three function names.
--
--     A wrapper in `public` is the smallest change that makes both
--     environments agree, and it is created ONLY where the name is missing —
--     so on PGlite, where the real pgcrypto functions already live in
--     `public`, this migration does nothing at all.
--
-- ⚠️  NUMBERED 076a DELIBERATELY. It must run before 077, and 001-076 are
--     already applied with recorded checksums. `readdirSync().sort()` puts
--     `076_...` before `076a_...` before `077_...` because `_` (0x5F) sorts
--     before `a` (0x61).

do $$
declare
  v_ext_schema text;
begin
  -- Where does pgcrypto actually live in THIS database?
  select n.nspname into v_ext_schema
  from pg_extension e
  join pg_namespace n on n.oid = e.extnamespace
  where e.extname = 'pgcrypto';

  if v_ext_schema is null then
    raise exception 'pgcrypto is not installed; 001_extensions.sql should have created it';
  end if;

  -- Already in public (PGlite, and any self-hosted Postgres where our own
  -- `create extension` won the race): nothing to do, and creating wrappers
  -- would collide with the real functions.
  if v_ext_schema = 'public' then
    raise notice 'pgcrypto is already in public; no compatibility wrappers needed';
    return;
  end if;

  raise notice 'pgcrypto lives in %; creating public wrappers', v_ext_schema;

  -- digest(text, text) -> bytea
  execute format(
    'create or replace function public.digest(text, text) returns bytea
       language sql immutable strict parallel safe as $w$ select %I.digest($1, $2) $w$',
    v_ext_schema);

  -- digest(bytea, text) -> bytea
  execute format(
    'create or replace function public.digest(bytea, text) returns bytea
       language sql immutable strict parallel safe as $w$ select %I.digest($1, $2) $w$',
    v_ext_schema);

  -- hmac(text, text, text) -> bytea
  execute format(
    'create or replace function public.hmac(text, text, text) returns bytea
       language sql immutable strict parallel safe as $w$ select %I.hmac($1, $2, $3) $w$',
    v_ext_schema);

  -- crypt(text, text) -> text
  execute format(
    'create or replace function public.crypt(text, text) returns text
       language sql immutable strict parallel safe as $w$ select %I.crypt($1, $2) $w$',
    v_ext_schema);

  -- gen_salt(text) -> text. NOT immutable: it draws randomness, and marking
  -- it immutable would let the planner fold one salt into every row.
  execute format(
    'create or replace function public.gen_salt(text) returns text
       language sql volatile strict parallel restricted as $w$ select %I.gen_salt($1) $w$',
    v_ext_schema);
end $$;

-- The wrappers are ordinary public functions. `execute` is already granted
-- to public by default for functions, which matches how the real pgcrypto
-- functions behave in a self-hosted install; nothing here widens access to
-- data, only to a hashing primitive the callers already use.

comment on function public.digest(text, text) is
  'Compatibility wrapper: pgcrypto lives in `extensions` on Supabase, and our '
  '`security definer set search_path=public` functions cannot see it there. '
  'See 076a for why this exists rather than qualifying 24 call sites.';
