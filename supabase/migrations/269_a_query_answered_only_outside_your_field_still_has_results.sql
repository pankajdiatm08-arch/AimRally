-- ═══════════════════════════════════════════════════════════════════════
--  269 — A QUERY ANSWERED ONLY OUTSIDE YOUR FIELD STILL HAS RESULTS
-- ═══════════════════════════════════════════════════════════════════════
--  The owner's Search suites, every new flag ON (10 Oct 2026):
--
--    S8 D15  "quant" as Ravi (focus: civil service) -> 0 results
--    S7 A4   "syllogisms" (a word only in a Bank PO class's description)
--            -> not found by the page engine
--
--  Both pass with the flags OFF. Reproduced in-process with ONLY
--  `enableHyperPersonalRecommendations` on and the learner's own
--  personalization choice on (no AI, no constraints flag), so the cause is
--  in the hyper explicit-search ranker, not in a newer feature.
--
--  ⚠️  THE CAUSE IS 249's CAP AT ITS EXTREME. `recommend_learning_feed_explore_hyper`
--      lets out-of-field items into the MAIN list only up to
--
--          floor(n_in * pct / (100 - pct))
--
--      where n_in counts the main candidates IN the field. Every match for
--      "quant" sits in SSC / CUET and every match for "syllogisms" in Bank
--      PO, so n_in = 0, the cap is 0, the main list is EMPTY, `total` is 0,
--      and the matches move to "Also worth a look". /search then renders
--
--          No close match for "quant" yet — Nothing is scheduled for this
--          right now. Start a learning pool for it …
--
--      ABOVE a live class titled "SSC CGL Quant Sprint". The page states
--      something false.
--
--  ⚠️  WHY THIS IS NOT THE CAP WORKING AS DECIDED. 249's owner decision
--      (7 Oct, "strict cap + labelled extras") answers PADDING: "with one
--      in-field match the rest of the page was other fields: seven of the
--      top ten" — a sparse field must show FEWER results, not be padded.
--      With NO in-field match nothing is being padded: the other-field
--      matches are the only answer to what was typed. The same function
--      already says, for a learner with no field, "there is nothing to
--      explore OUT of: every item counts as in"; this applies that sentence
--      to a field the query has nothing in.
--
--  THE CHANGE, AND ONLY IT. One anchored edit, in the `ranked` CTE: the
--  field it partitions by is the field 231/249 resolved, except that its
--  domain is NULL when the learner may explore and no main candidate is in
--  that field. NULL is the existing no-field path — every item in, the
--  ranker's own order, no cap, no "Also worth a look".
--
--    · n_in >= 1 is untouched, so the review's seven-in-ten (eval #26,
--      "interview") keeps its cap, prefix by prefix.
--    · A learner who asked to stay INSIDE their field (P0-3,
--      explore_outside_focus = false) keeps getting only their field —
--      that is their choice, not a ranking accident.
--    · Above-budget rows (`section`) are not main candidates and do not
--      count as "in the field".
--
--  ⚠️  FLAGS OFF IS BYTE-IDENTICAL BY CONSTRUCTION. This function is reached
--      only through `recommend_learning_feed_explore` when the learner
--      audience of `enableHyperPersonalRecommendations` resolves on, and only
--      by a learner who chose personalization (personalized.ts). §4(a) proves
--      every other function — the OFF path included — is byte-identical.
--
--  WHAT 269 DELIBERATELY DOES NOT CHANGE:
--    1. The automatic shelf (`recommend_learning_feed_strict`). Nothing was
--       typed there, so "nothing in your field right now, also worth a look"
--       is a true statement, not a contradiction.
--    2. S6 #36: "Anita" as Ravi gives 8 main results (the in-field ones plus
--       the one other-field class the cap admits), total 8, one page — so
--       page 2 is empty because there is no page 2. Further other-field
--       matches go to "Also worth a look" (at least three, up to a page) and
--       any beyond those are not reachable on any page. That is 249's
--       decided bound; whether a NAMED partner's classes count as
--       "exploration" is an owner question, not a defect to fix here.
--    3. The mock driver mirrors this in `exploreHyperMock`.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 0. What was live before anything changes ──────────────────────────────
create temp table m269_untouched as
select p.oid::regprocedure::text sig, p.prosrc src
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.prokind = 'f'
   and p.proname <> 'recommend_learning_feed_explore_hyper';

create temp table m269_before as
select p.prosrc src from pg_proc p
 where p.oid = 'public.recommend_learning_feed_explore_hyper(text,text,text,integer,integer,boolean,boolean)'::regprocedure;

-- ── 1. The ranker as it was, kept as an internal REFERENCE ────────────────
-- Not called by anything in the product: searchQueryFirst269.test.ts
-- compares the edited function with it, query by query, rather than arguing
-- that only the zero-in-field case moved.
do $$
declare v_def text;
begin
  v_def := pg_get_functiondef('public.recommend_learning_feed_explore_hyper(text,text,text,integer,integer,boolean,boolean)'::regprocedure);
  v_def := replace(v_def, 'FUNCTION public.recommend_learning_feed_explore_hyper(', 'FUNCTION public.recommend_learning_feed_explore_hyper_pre269(');
  if position('recommend_learning_feed_explore_hyper_pre269(' in v_def) = 0 then
    raise exception '269: could not rename the reference clone of recommend_learning_feed_explore_hyper';
  end if;
  execute v_def;
end $$;

revoke all on function public.recommend_learning_feed_explore_hyper_pre269(text, text, text, integer, integer, boolean, boolean) from public, anon, authenticated;
grant execute on function public.recommend_learning_feed_explore_hyper_pre269(text, text, text, integer, integer, boolean, boolean) to service_role;

-- ── 2. The edit, through the same helper 268 introduced ───────────────────
-- Refuses unless each anchor occurs exactly once and the result is exactly
-- the old body plus the edit.
create or replace function pg_temp.anchored_edit(p_fn text, p_old text, p_new text)
returns void
language plpgsql
as $f$
declare
  v_oid   oid;
  v_src   text;
  v_count int;
begin
  select p.oid into strict v_oid from pg_proc p
   where p.proname = p_fn and p.pronamespace = 'public'::regnamespace;
  select p.prosrc into v_src from pg_proc p where p.oid = v_oid;
  v_count := (length(v_src) - length(replace(v_src, p_old, ''))) / length(p_old);
  if v_count <> 1 then
    raise exception '269: the anchor "%" occurs % times in %, not once', left(p_old, 70), v_count, p_fn;
  end if;
  execute replace(pg_get_functiondef(v_oid), p_old, p_new);
  if (select p.prosrc from pg_proc p where p.oid = v_oid) is distinct from replace(v_src, p_old, p_new) then
    raise exception '269: % is not exactly its old body plus the edit', p_fn;
  end if;
end;
$f$;

-- ONE anchor, in `ranked` — the only place the field decides which items
-- are "in". Once every item is in, the rest of the function already behaves
-- as the no-field path: `oof_allowed` is null for in-field rows (all of them
-- go to main), each row's `pos` is its rank among main rows (the same order
-- as `overall_rank`), and nothing qualifies for "Also worth a look".
do $$
begin
  perform pg_temp.anchored_edit('recommend_learning_feed_explore_hyper',
$a$from pool p cross join field k$a$,
$a$from pool p cross join (
       -- 269 (S8 D15, S7 A4): a field with NO main candidate for this query is
       -- not a field to explore out of. Unless the learner asked to stay inside
       -- it (P0-3), it is dropped here: every item counts as in, as with no field.
       select case when f.domain_key is not null and f.explore_ok
                        and not exists (select 1 from pool q where q.sec is null and q.cand_domain = f.domain_key)
                   then null else f.domain_key end domain_key,
              f.explore_ok
         from field f) k$a$);
end $$;

-- ── 3. Grants ─────────────────────────────────────────────────────────────
-- `create or replace` (inside anchored_edit) keeps the function's own grants.

-- ── 4. In-chain assertions: applying proves nothing about a body ──────────
do $$
declare
  r record;
  v_src text;
begin
  -- (a) Every function 269 does not mean to touch is byte-identical —
  --     including `recommend_learning_feed_explore`, `_pre230` (the OFF
  --     path), `_explore_classic`, `_hyper_r3` and `_strict`.
  for r in select * from m269_untouched loop
    select p.prosrc into v_src from pg_proc p where p.oid = r.sig::regprocedure;
    if v_src is distinct from r.src then
      raise exception '269: % changed, and it must not', r.sig;
    end if;
  end loop;
  if (select p.prosrc from pg_proc p where p.oid = 'public.recommend_learning_feed_explore_hyper_pre269(text,text,text,integer,integer,boolean,boolean)'::regprocedure)
     is distinct from (select b.src from m269_before b) then
    raise exception '269: the reference clone differs from the definition that was live';
  end if;

  -- (b) The new body says what it does, exactly once.
  select p.prosrc into v_src from pg_proc p
   where p.oid = 'public.recommend_learning_feed_explore_hyper(text,text,text,integer,integer,boolean,boolean)'::regprocedure;
  if (length(v_src) - length(replace(v_src, '-- 269 (S8 D15, S7 A4)', ''))) / length('-- 269 (S8 D15, S7 A4)') <> 1
     or position('from pool p cross join field k' in v_src) > 0 then
    raise exception '269: recommend_learning_feed_explore_hyper does not carry the edit exactly once';
  end if;

  -- (c) Callable with no session and with an empty query — plpgsql-style
  --     traps (42702, 42P01) surface only on execution.
  perform * from public.recommend_learning_feed_explore_hyper('quant', null, null, 10, 0, false, false);
  perform * from public.recommend_learning_feed_explore_hyper('', null, null, 10, 0, false, false);
  perform * from public.recommend_learning_feed_explore_hyper('interview', null, null, 10, 10, false, true);
  perform * from public.recommend_learning_feed_explore_hyper_pre269('quant', null, null, 10, 0, false, false);
exception when others then
  raise exception '269 in-chain check failed: % (%)', sqlerrm, sqlstate;
end $$;

drop table m269_untouched;
drop table m269_before;
