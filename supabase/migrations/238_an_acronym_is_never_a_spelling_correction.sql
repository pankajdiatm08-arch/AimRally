-- ═══════════════════════════════════════════════════════════════════════
--  238 — AN ACRONYM IS NEVER A SPELLING CORRECTION, AND A FOUR-LETTER
--        WORD IS NEVER FIXED BY ADDING OR DROPPING A LETTER
-- ═══════════════════════════════════════════════════════════════════════
--  Found on the QA project (6 Oct 2026) by 239's own in-chain check, which
--  had passed on every fresh chain:
--
--      hyper_query_intent('sql case interviews')
--        expected subject  'sql case interview'
--        got               'sql cse interview'
--
--  `hyper_query_plan` (231) corrects any word of four or more letters that
--  is neither in the vocabulary nor in the catalogue to the nearest
--  vocabulary word within one edit. QA's vocabulary holds the track
--  acronym "cse"; "case" is one deletion away from it; so an ordinary
--  English word was "corrected" into an acronym, and the owner's acceptance
--  case S1 #2 ("sql case interviews" must find the analytics interview
--  clinic) would have failed on real data while passing on a fresh one.
--
--  THE RULE, WITHOUT A WORD LIST:
--
--    · A correction TARGET has at least four letters. A three-letter
--      vocabulary word is an acronym (cse, sql, dsa, ssc, cat …): too short
--      to tell a typo from a different word, so nothing is corrected INTO
--      one. Typing the acronym itself is untouched — a known word is never
--      corrected.
--    · A FOUR-letter word is corrected only by a swap or a substitution
--      (same length): "bpcs" → "bpsc", "upsx" → "upsc". Adding or dropping a
--      letter at that length turns real words into other real words.
--
--  Longer words keep 231's behaviour exactly ("pyhton" → "python",
--  "analitics" → "analytics"), and 231's own checks are re-run below.
--
--  Only the HYPER path reads this planner. The classic search, and
--  therefore the Search/Discover golden with the new flags off, does not.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.hyper_query_plan(p_query text)
returns table(hq text, cq text, corrected boolean, concepts text[])
language sql stable security definer set search_path = public as $$
  with q as (select public.hyper_text_normalized(p_query) hq),
  words as (
    select w.word, w.ord
      from q cross join lateral regexp_split_to_table(q.hq, ' ') with ordinality as w(word, ord)
     where w.word <> ''
  ),
  dict as materialized (select d.word from public.hyper_spelling_words() d),
  fixed as (
    select wd.ord, wd.word,
      case
        when length(wd.word) < 4 or wd.word !~ '^[a-z]+$' or public.hyper_is_filler(wd.word) then wd.word
        -- a known word, or the plural of one, is never "corrected"
        when exists (select 1 from dict d where d.word = wd.word or (wd.word ~ 's$' and d.word = left(wd.word, -1))) then wd.word
        when public.hyper_word_in_catalogue(wd.word)
          or (wd.word ~ 's$' and public.hyper_word_in_catalogue(left(wd.word, -1))) then wd.word
        else coalesce((
          select d.word from dict d
           where left(d.word, 1) = left(wd.word, 1)
             -- 238: never INTO an acronym
             and length(d.word) >= 4
             -- 238: a four-letter word only by a swap or a substitution
             and (length(wd.word) > 4 or length(d.word) = length(wd.word))
             and abs(length(d.word) - length(wd.word)) <= 2
             and public.hyper_osa_distance(wd.word, d.word) <= case when length(wd.word) <= 5 then 1 else 2 end
           order by public.hyper_osa_distance(wd.word, d.word),
                    -- the start of a word is usually typed right
                    (select max(k) from generate_series(1, least(length(d.word), length(wd.word))) as k
                      where left(d.word, k) = left(wd.word, k)) desc nulls last,
                    public.similarity(wd.word, d.word) desc,
                    abs(length(d.word) - length(wd.word)), d.word
           limit 1), wd.word)
      end fixed_word
      from words wd
  ),
  concept_list as (
    select f.fixed_word, min(f.ord) ord from fixed f
     where not public.hyper_is_filler(f.fixed_word) and f.fixed_word !~ '^[0-9]+$' and length(f.fixed_word) >= 2
     group by f.fixed_word
  )
  select q.hq,
         coalesce((select string_agg(f.fixed_word, ' ' order by f.ord) from fixed f), ''),
         coalesce((select bool_or(f.fixed_word <> f.word) from fixed f), false),
         coalesce((select array_agg(c.fixed_word order by c.ord) from (select * from concept_list order by ord limit 8) c), '{}'::text[])
    from q
$$;

-- Same signature as 231, so its grants (service_role only) are kept; said
-- again so this file stands on its own.
revoke all on function public.hyper_query_plan(text) from public, anon, authenticated;
grant execute on function public.hyper_query_plan(text) to service_role;

-- ── Proof, in the chain, rolled back ────────────────────────────────────
do $proof$
declare
  v_plan record;
  v_terms_before int;
begin
  select count(*) into v_terms_before from public.learning_domain_terms;

  begin
    -- The QA condition: the acronym is in the vocabulary.
    insert into public.learning_domain_terms (term, domain_key, level)
    values ('cse', 'probe_238', 1)
    on conflict (term) do nothing;

    select * into v_plan from public.hyper_query_plan('sql case interviews');
    if v_plan.cq is distinct from 'sql case interviews' or v_plan.corrected then
      raise exception '238: "case" was still corrected: % (corrected=%)', v_plan.cq, v_plan.corrected;
    end if;

    -- Typing the acronym itself is untouched.
    select * into v_plan from public.hyper_query_plan('cse placement');
    if v_plan.cq is distinct from 'cse placement' then
      raise exception '238: a known acronym was changed: %', v_plan.cq;
    end if;

    -- 231's behaviour for longer words is unchanged.
    select * into v_plan from public.hyper_query_plan('pyhton analitics');
    if v_plan.cq is distinct from 'python analytics' or not v_plan.corrected then
      raise exception '238: a long-word correction regressed: %', v_plan.cq;
    end if;
    select * into v_plan from public.hyper_query_plan('Python interviews on weekends');
    if v_plan.corrected then
      raise exception '238: a correctly typed query was "corrected": %', v_plan.cq;
    end if;

    raise exception 'probe complete, rolling back';
  exception when others then
    if sqlerrm <> 'probe complete, rolling back' then
      raise exception '238: spelling probe failed: % (%)', sqlerrm, sqlstate;
    end if;
  end;

  if (select count(*) from public.learning_domain_terms) <> v_terms_before then
    raise exception '238: the probe left a vocabulary row behind';
  end if;
end $proof$;
