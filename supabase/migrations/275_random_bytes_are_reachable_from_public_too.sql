-- ═══════════════════════════════════════════════════════════════════════
--  275 — gen_random_bytes IS REACHABLE FROM public, AS 076a MADE digest
-- ═══════════════════════════════════════════════════════════════════════
--
--  FOUND ON SUPABASE QA, 12 Oct 2026 — the full Gherkin suite, every
--  scenario green on PGlite, four red on QA:
--
--      payer-and-seats.feature:92, :101, :107, :113 (payment links)
--      error: function gen_random_bytes(integer) does not exist
--
--  On Supabase pgcrypto lives in `extensions`; our `security definer set
--  search_path = public` functions cannot see it there. 076a solved exactly
--  this for digest / crypt / gen_salt / hmac with wrappers in `public`, and
--  never wrapped gen_random_bytes. A read-only sweep of QA found the two
--  callers that therefore can NEVER run on a real project:
--
--      create_payment_request(uuid, text, integer)       — payment links
--      create_assessment_share_link(uuid, text, timestamptz)
--
--  (Both sit behind flags that ship OFF — enableThirdPartyPayment and the
--  assessment share links — so nobody has met it yet. Every other pgcrypto
--  caller resolves through 076a's wrappers.)
--
--  THE CHANGE, AND ONLY IT: the same wrapper 076a would have written, created
--  only where pgcrypto is NOT in public (so on PGlite this does nothing).
--  Unlike 076a's wrappers it is NOT left executable by public: only the two
--  security-definer callers need it, they run as the owner, and a
--  random-bytes primitive has no business on the anon surface
--  (`npm run qa:anon-surface`).
-- ═══════════════════════════════════════════════════════════════════════

do $$
declare
  v_ext_schema text;
begin
  select n.nspname into v_ext_schema
    from pg_extension e join pg_namespace n on n.oid = e.extnamespace
   where e.extname = 'pgcrypto';

  if v_ext_schema is null then
    raise exception '275: pgcrypto is not installed; 001_extensions.sql should have created it';
  end if;

  if v_ext_schema = 'public' then
    raise notice '275: pgcrypto is already in public; no wrapper needed';
    return;
  end if;

  -- volatile, NOT immutable: it draws randomness, and an immutable marking
  -- would let the planner fold one value into every call.
  execute format(
    'create or replace function public.gen_random_bytes(integer) returns bytea
       language sql volatile strict parallel restricted as $w$ select %I.gen_random_bytes($1) $w$',
    v_ext_schema);
  execute 'revoke all on function public.gen_random_bytes(integer) from public, anon, authenticated';
  raise notice '275: public.gen_random_bytes wraps %.gen_random_bytes', v_ext_schema;
end $$;

-- ── PROOF: both callers resolve the name, on whichever layout this is ───
do $$
declare
  v_fn text;
  v_ok boolean;
begin
  -- The name must resolve from search_path = public — exactly what the two
  -- callers pin — and return the requested number of bytes.
  perform set_config('search_path', 'public', true);
  v_ok := length(gen_random_bytes(16)) = 16;
  if not v_ok then
    raise exception '275: gen_random_bytes(16) did not return 16 bytes from search_path=public';
  end if;
  foreach v_fn in array array['create_payment_request', 'create_assessment_share_link'] loop
    if not exists (select 1 from pg_proc p where p.proname = v_fn and p.pronamespace = 'public'::regnamespace) then
      raise exception '275: % is missing', v_fn;
    end if;
  end loop;
  raise notice '275: gen_random_bytes resolves from public; both callers exist';
end $$;
