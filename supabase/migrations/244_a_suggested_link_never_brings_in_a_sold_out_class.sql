-- ═══════════════════════════════════════════════════════════════════════
--  244 — A SUGGESTED LINK NEVER BRINGS IN A SOLD-OUT CLASS
-- ═══════════════════════════════════════════════════════════════════════
--  Owner acceptance case S3 #74: "AI likes a sold-out/private class → still
--  excluded". Ledger row 35, found by `aiUnderstanding241.test.ts`.
--
--  239's round-3 ranker searches each LINKED concept (a free-AI suggestion
--  from `hyper_query_expansions`, or a staff `concept_link` row) "as if
--  typed", through `recommend_learning_feed_hyper`. That function keeps a
--  sold-out class in plain search, demoted and marked `soldOut` — by design
--  (230): a learner who typed its name should still find it and see that it
--  is full. The linked branch inherited that, so a SUGGESTION brought a full
--  class onto the first screen ("Product Analytics Sprint Weekend" at #2 of 3
--  for "sql case interviews").
--
--  ⚠️  ONLY THE LINKED BRANCH CHANGES. What the learner typed (`typed`, `subj`)
--      still finds a sold-out class by its own words, exactly as before. A
--      suggestion exists to widen reach to things one can actually join; a
--      full class is not that.
--
--  Done as 239 did its round-3 edits: one anchor in the LIVE body, asserted to
--  occur exactly once, and the stored body asserted to be the old body plus
--  this edit and nothing else.
-- ═══════════════════════════════════════════════════════════════════════

do $$
declare
  v_sig regprocedure :=
    'public.recommend_learning_feed_hyper_r3(text,text,text,integer,integer,boolean,boolean)'::regprocedure;
  v_src text;
  v_def text;
  v_new text;
  a_linked constant text :=
    'cross join lateral public.recommend_learning_feed_hyper(l.target, p_vertical, p_language, 30, 0, false, p_use_behavior) h';
  b_linked constant text :=
    'cross join lateral public.recommend_learning_feed_hyper(l.target, p_vertical, p_language, 30, 0, false, p_use_behavior) h'
    || E'\n    where not coalesce((h.metadata ->> ''soldOut'')::boolean, false)';
begin
  select p.prosrc into v_src from pg_proc p where p.oid = v_sig;
  if (length(v_src) - length(replace(v_src, a_linked, ''))) / length(a_linked) <> 1 then
    raise exception '244: the linked-branch call does not occur exactly once in recommend_learning_feed_hyper_r3';
  end if;
  v_def := pg_get_functiondef(v_sig);
  v_new := replace(v_src, a_linked, b_linked);
  execute replace(v_def, a_linked, b_linked);
  if (select p.prosrc from pg_proc p where p.oid = v_sig) is distinct from v_new then
    raise exception '244: recommend_learning_feed_hyper_r3 is not exactly the old body plus the sold-out filter';
  end if;
end $$;

-- `create or replace` through pg_get_functiondef keeps the signature AND the
-- grants 239 set (service_role only) — deliberately not restated here, so this
-- file cannot widen them.

-- The edited function still compiles and runs, signed out and with no data.
do $proof$
begin
  perform * from public.recommend_learning_feed_hyper_r3('sql case interviews', null, null, 12, 0, false, false);
  if (select count(*) from pg_proc p
       where p.oid = 'public.recommend_learning_feed_hyper_r3(text,text,text,integer,integer,boolean,boolean)'::regprocedure
         and p.prosrc like '%where not coalesce((h.metadata ->> ''soldOut'')::boolean, false)%') <> 1 then
    raise exception '244: the sold-out filter is not in the stored body';
  end if;
end $proof$;
