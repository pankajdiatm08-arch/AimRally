-- ═══════════════════════════════════════════════════════════════════════
--  250 — AI OFF MEANS NO AI INFLUENCE, EVEN FROM A WARM CACHE
-- ═══════════════════════════════════════════════════════════════════════
--  Found by an outside review of the 7 Oct build (source-traced), confirmed
--  by reading 239:
--
--    · `remember_query_expansion` stores AI-suggested concepts for a
--      learner's query for 15 minutes, checking only the HYPER flag;
--    · r3's `ai_links` reads any unexpired row, checking only the HYPER flag.
--
--  So: AI on → concepts stored → admin turns AI OFF but leaves Hyper ON →
--  the next searches still use the stored AI concepts until they expire.
--  The kill switch stopped NEW provider calls but not the AI's influence.
--
--  ⚠️  ENFORCED ON BOTH THE READ AND THE WRITE, NOT BY DELETING ROWS.
--
--      Deleting the cache on shutdown would race a provider answer already in
--      flight, which could write a row back a moment later. Gating the read
--      means a stored row is simply ignored while the switch is off, whenever
--      it was written; gating the write means nothing new is stored. Turning
--      AI back on lets an unexpired row count again, which is the same answer
--      the provider would give.
--
--  The switch is `enableAiSearchUnderstanding`, resolved for this learner;
--  `feature_flags_for_current_user` suppresses a child whose parent
--  (`enableAiUnderstanding`, the AI master) is off, so both are honoured.
--  Hyper stays deterministic and fully on: only the AI's contribution goes.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 1. The write ─────────────────────────────────────────────────────────
do $$
declare
  v_sig regprocedure := 'public.remember_query_expansion(text,text[],text)'::regprocedure;
  v_src text;
  v_def text;
  v_new text;
  a_old constant text := '  if v_norm = '''' or length(v_norm) > 200 then';
  a_new constant text := '  -- 250: nothing AI-suggested is stored while AI search understanding is off.'
    || E'\n  if not coalesce((select f.enabled from public.feature_flags_for_current_user(''learner'') f'
    || E'\n                    where f.key = ''enableAiSearchUnderstanding''), false) then'
    || E'\n    return false;'
    || E'\n  end if;'
    || E'\n  if v_norm = '''' or length(v_norm) > 200 then';
begin
  select p.prosrc into v_src from pg_proc p where p.oid = v_sig;
  if (length(v_src) - length(replace(v_src, a_old, ''))) / length(a_old) <> 1 then
    raise exception '250: the anchor does not occur exactly once in remember_query_expansion';
  end if;
  v_new := replace(v_src, a_old, a_new);
  v_def := replace(pg_get_functiondef(v_sig), a_old, a_new);
  execute v_def;
  if (select p.prosrc from pg_proc p where p.oid = v_sig) is distinct from v_new then
    raise exception '250: remember_query_expansion is not exactly the old body plus the 250 gate';
  end if;
end $$;

-- ── 2. The read ──────────────────────────────────────────────────────────
do $$
declare
  v_sig regprocedure := 'public.recommend_learning_feed_hyper_r3(text,text,text,integer,integer,boolean,boolean)'::regprocedure;
  v_src text;
  v_def text;
  v_new text;
  v_edits text[][];
  i int;
begin
  v_edits := array[
    array[' ), me as (',
          ' ), ai_search_flag as ('
          || E'\n   -- 250: an AI-suggested concept counts only while AI search understanding is on'
          || E'\n   select coalesce((select f.enabled from public.feature_flags_for_current_user(''learner'') f where f.key = ''enableAiSearchUnderstanding''), false) ok'
          || E'\n ), me as ('],
    array['and x.user_id = auth.uid() and x.expires_at > now()',
          'and x.user_id = auth.uid() and x.expires_at > now()'
          || E'\n      and (select ai.ok from ai_search_flag ai)']
  ];

  select p.prosrc into v_src from pg_proc p where p.oid = v_sig;
  v_new := v_src;
  for i in 1 .. array_length(v_edits, 1) loop
    if (length(v_new) - length(replace(v_new, v_edits[i][1], ''))) / length(v_edits[i][1]) <> 1 then
      raise exception '250: anchor % does not occur exactly once in recommend_learning_feed_hyper_r3: %', i, v_edits[i][1];
    end if;
    v_new := replace(v_new, v_edits[i][1], v_edits[i][2]);
  end loop;
  v_def := pg_get_functiondef(v_sig);
  for i in 1 .. array_length(v_edits, 1) loop
    v_def := replace(v_def, v_edits[i][1], v_edits[i][2]);
  end loop;
  execute v_def;
  if (select p.prosrc from pg_proc p where p.oid = v_sig) is distinct from v_new then
    raise exception '250: recommend_learning_feed_hyper_r3 is not exactly the old body plus the 250 edits';
  end if;
end $$;

-- ── 3. A reason that was false on every brand-new pool ───────────────────
-- Since 077 the base feed said "other learners are already gathering" on
-- EVERY gathering pool — including one nobody but its organiser (or the
-- viewer themself) has joined. The eval's one remaining false explanation
-- (#39, a learner's own new pool). Now said only when someone other than the
-- viewer is in it; otherwise the card carries no such reason. Text only: no
-- score reads `rank_reasons`, so no ranking moves (golden re-run proves it).
do $$
declare
  v_sig regprocedure := 'public.recommend_learning_feed(text,text,text,integer,integer)'::regprocedure;
  v_src text;
  v_def text;
  v_new text;
  a_old constant text := 'else ''other learners are already gathering'' end';
  a_new constant text := 'when exists (select 1 from public.campaign_members cm where cm.campaign_id = cg.id and cm.user_id is distinct from auth.uid())'
    || ' then ''other learners are already gathering'' end';
begin
  select p.prosrc into v_src from pg_proc p where p.oid = v_sig;
  if (length(v_src) - length(replace(v_src, a_old, ''))) / length(a_old) <> 1 then
    raise exception '250: the gathering-reason anchor does not occur exactly once in recommend_learning_feed';
  end if;
  v_new := replace(v_src, a_old, a_new);
  v_def := replace(pg_get_functiondef(v_sig), a_old, a_new);
  execute v_def;
  if (select p.prosrc from pg_proc p where p.oid = v_sig) is distinct from v_new then
    raise exception '250: recommend_learning_feed is not exactly the old body plus the 250 reason edit';
  end if;
end $$;

-- ── 4. Proof, in the chain ───────────────────────────────────────────────
do $proof$
begin
  perform * from public.recommend_learning_feed_hyper_r3('sql case interviews', null, null, 12, 0, false, true);
  if public.remember_query_expansion('sql case interviews', array['product analytics'], 'proof') then
    raise exception '250: an expansion was stored signed out with AI off';
  end if;
  if position('ai_search_flag' in (select p.prosrc from pg_proc p
       where p.oid = 'public.recommend_learning_feed_hyper_r3(text,text,text,integer,integer,boolean,boolean)'::regprocedure)) = 0 then
    raise exception '250: the read gate is missing';
  end if;
end $proof$;
