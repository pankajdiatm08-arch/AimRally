-- ═══════════════════════════════════════════════════════════════════════
--  231 — HYPER RECOMMENDATIONS, ROUND 2: SENSE, SPELLING, DEMAND BUCKETS,
--        QUALITY, LANGUAGE. PLUS TWO OWNER-APPROVED TRUTH FIXES ON THE
--        CLASSIC PATH, EACH IN ITS OWN SECTION WITH ITS OWN CHECK.
-- ═══════════════════════════════════════════════════════════════════════
--  The gaps 230 left, from the frozen 60-case evaluation
--  (reports/recommendation-eval-after/), in the owner's order:
--
--   #28  "java" for a Java developer is never satisfied by Java Island: a
--        homonym in its other sense (island, travel, temples …) is not the
--        curated term, and such an item is out of an explicit query's results.
--   #59  "pyhton data analitics intervw" — a misspelled word is corrected
--        against the curated vocabulary (bounded edit distance, pg_trgm as the
--        tie-break), and a corrected query is also read one word at a time.
--   #51  partner demand: case, plurals, word order and filler (prep,
--        practice, help) no longer split one need into buckets that each fall
--        under the floor of three. Behind the hyper flag's MENTOR audience.
--   #54  a partner's track record (a rating backed by 5+ learners, classes
--        not abandoned) is a signal; price is not a trump.
--   #5   "Same learning field" only when the item shares the subject that
--        put the learner in the field; "Related to your learning field" when
--        it is only the same broad field.
--   #10  a profile language other than the default lifts that medium when no
--        medium filter is chosen.
--   #58  every word of an explicit query counts (not only a literal phrase),
--        and an explicit query that names a field leads the search mix.
--
--  ⚠️  TWO CHANGES REACH THE CLASSIC PATH, BY OWNER-APPROVED EXCEPTION, and
--      nothing else does:
--
--      (7) A partner whose only LIVE credentials are in non-enabled verticals
--          is absent (CLAUDE.md: "Dormant verticals are absent from the
--          payload, not hidden"). In the base feed the row is removed AFTER
--          its kind_rank is computed, so every other row keeps exactly the
--          place it had; in the classic partner strip it leaves the candidate
--          set, whose order is score-only.
--      (8) "their verified profile matches your words" only when a live
--          credential carries the words; otherwise the reason says where they
--          were found (the name, the description, the profile). REASON TEXT
--          ONLY — the +50 that match earns is unchanged, so no score and no
--          order moves.
--
--      Both are applied to the LIVE definition (pg_get_functiondef), by exact
--      anchors that must each occur once, and each section asserts that the
--      new body is the old body plus exactly its edit. The other classic
--      functions are captured first and asserted unchanged at the end.
--
--  ⚠️  `language sql` wherever possible (230's rule: a plpgsql statement is
--      resolved only when it runs). The plpgsql here: one dispatcher, and an
--      edit-distance routine that touches no table and is executed below.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 0. Preconditions, and what was live before anything changes ─────────
-- pg_trgm has been created since 001 (111 uses it). On a platform that keeps
-- extensions in their own schema, reach `similarity` through a public
-- wrapper, exactly as 076a did for pgcrypto; where it is already in public
-- (PGlite, and a project where 001 won the race) this does nothing.
create extension if not exists pg_trgm;
do $$
declare v_schema text;
begin
  select n.nspname into v_schema from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pg_trgm';
  if v_schema is null then
    raise exception '231: pg_trgm is not installed';
  end if;
  if to_regprocedure('public.similarity(text,text)') is null then
    execute format(
      'create function public.similarity(text, text) returns real language sql immutable strict parallel safe as $w$ select %I.similarity($1, $2) $w$',
      v_schema);
  end if;
end $$;

create temp table m231_untouched as
select x.sig, p.prosrc src
  from (values
    ('public.recommend_learning_feed_explore_pre230(text,text,text,integer,integer,boolean,boolean)'),
    ('public.recommend_learning_feed_explore_classic(text,text,text,integer,integer)'),
    ('public.learning_domain_from_text(text)'),
    ('public.strict_learning_context_for_user(uuid)'),
    ('public.mentor_opportunity_feed_pre230(integer,integer)'),
    ('public.mentor_domain_evidence(uuid)')
  ) as x(sig)
  join pg_proc p on p.oid = x.sig::regprocedure;

create temp table m231_demand_before as
select p.prosrc src from pg_proc p where p.oid = 'public.partner_demand_summary(integer,integer)'::regprocedure;

create temp table m231_base_before as
select p.prosrc src from pg_proc p where p.oid = 'public.recommend_learning_feed(text,text,text,integer,integer)'::regprocedure;

create temp table m231_terms_before as
select count(*)::int n, coalesce(string_agg(term || '|' || domain_key || '|' || level || '|' || active, ',' order by term), '') digest
  from public.learning_domain_terms;

-- ── 1. CLASSIC (7): a partner verified only in dormant tracks is absent ────
create or replace function public.partner_verified_only_in_dormant_tracks(p_mentor uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  -- At least one live credential, and every live credential sits in a
  -- vertical that exists and is not enabled. No credential at all is NOT
  -- this case — that partner is left exactly as before.
  select exists (select 1 from public.mentor_credentials mc join public.verticals v on v.key = mc.domain
                  where mc.user_id = p_mentor and mc.revoked_at is null and not v.enabled)
     and not exists (select 1 from public.mentor_credentials mc
                      where mc.user_id = p_mentor and mc.revoked_at is null
                        and not exists (select 1 from public.verticals v where v.key = mc.domain and not v.enabled))
$$;

-- The base as it was, kept as an internal REFERENCE (not called by anything
-- in the product): the classic before/after proof compares it with the edited
-- base row by row — same persona, same query — rather than arguing it.
do $$
declare v_def text;
begin
  v_def := pg_get_functiondef('public.recommend_learning_feed(text,text,text,integer,integer)'::regprocedure);
  v_def := replace(v_def, 'FUNCTION public.recommend_learning_feed(', 'FUNCTION public.recommend_learning_feed_pre231(');
  if position('recommend_learning_feed_pre231(' in v_def) = 0 then
    raise exception '231: could not rename the reference clone of recommend_learning_feed';
  end if;
  execute v_def;
end $$;

do $$
declare
  v_sig constant regprocedure := 'public.recommend_learning_feed(text,text,text,integer,integer)'::regprocedure;
  v_src text;
  v_def text;
  a1 constant text := $a$), ranked as ($a$;
  b1 constant text := $b$), present as (
  -- 231 (7): a partner whose only live credentials are in dormant tracks is
  -- absent — CLAUDE.md: dormant verticals are absent from the payload. Taken
  -- out AFTER kind_rank, so every other row keeps exactly its old place.
  select e.kind,e.entity_id,e.title,e.subtitle,e.href,e.score,e.rank_reasons,e.metadata,e.kind_rank,
         count(*) over() as total_count
  from eligible e
  where not (e.kind='mentor' and public.partner_verified_only_in_dormant_tracks(e.entity_id::uuid))
), ranked as ($b$;
  a2 constant text := $a$from eligible e cross join input i$a$;
  b2 constant text := $b$from present e cross join input i$b$;
begin
  select p.prosrc into v_src from pg_proc p where p.oid = v_sig;
  v_def := pg_get_functiondef(v_sig);
  if (length(v_src) - length(replace(v_src, a1, ''))) / length(a1) <> 1
     or (length(v_src) - length(replace(v_src, a2, ''))) / length(a2) <> 1 then
    raise exception '231 (7): an anchor does not occur exactly once in recommend_learning_feed';
  end if;
  execute replace(replace(v_def, a1, b1), a2, b2);
  if (select p.prosrc from pg_proc p where p.oid = v_sig) is distinct from replace(replace(v_src, a1, b1), a2, b2) then
    raise exception '231 (7): recommend_learning_feed is not exactly the old body plus the dormant-track removal';
  end if;
end $$;

do $$
declare
  v_sig constant regprocedure := 'public.recommended_mentors_for_learner_pre230(integer)'::regprocedure;
  v_src text;
  v_def text;
  a1 constant text := $a$where m.verified_title is not null$a$;
  b1 constant text := $b$where m.verified_title is not null
     -- 231 (7): a partner verified only in dormant tracks is not recommended.
     and not public.partner_verified_only_in_dormant_tracks(m.user_id)$b$;
begin
  select p.prosrc into v_src from pg_proc p where p.oid = v_sig;
  v_def := pg_get_functiondef(v_sig);
  if (length(v_src) - length(replace(v_src, a1, ''))) / length(a1) <> 1 then
    raise exception '231 (7): the anchor does not occur exactly once in recommended_mentors_for_learner_pre230';
  end if;
  execute replace(v_def, a1, b1);
  if (select p.prosrc from pg_proc p where p.oid = v_sig) is distinct from replace(v_src, a1, b1) then
    raise exception '231 (7): recommended_mentors_for_learner_pre230 is not exactly the old body plus the dormant-track filter';
  end if;
end $$;

-- ── 2. CLASSIC (8): "verified" only when a live credential carries the words
do $$
declare
  v_sig constant regprocedure := 'public.recommend_learning_feed(text,text,text,integer,integer)'::regprocedure;
  v_src text;
  v_def text;
  a1 constant text := $a$then 'their verified profile matches your words' end$a$;
  b1 constant text := $b$then case
        -- 231 (8): "verified" only when a LIVE credential carries the words;
        -- otherwise say truthfully where they were found. Text only — the
        -- +50 above is unchanged, so no score and no order moves.
        when exists(select 1 from public.mentor_credentials mc where mc.user_id=m.user_id and mc.revoked_at is null
                     and lower(coalesce(mc.domain,'')||' '||coalesce(mc.verified_title,'')) like '%'||c.q||'%')
          then 'their verified profile matches your words'
        when lower(coalesce(p.full_name,'')) like '%'||c.q||'%' then 'matches the Learning Partner''s name'
        when lower(coalesce(m.bio,'')) like '%'||c.q||'%' then 'matches the Learning Partner''s description'
        else 'matches the Learning Partner''s profile' end end$b$;
begin
  select p.prosrc into v_src from pg_proc p where p.oid = v_sig;
  v_def := pg_get_functiondef(v_sig);
  if (length(v_src) - length(replace(v_src, a1, ''))) / length(a1) <> 1 then
    raise exception '231 (8): the anchor does not occur exactly once in recommend_learning_feed';
  end if;
  execute replace(v_def, a1, b1);
  if (select p.prosrc from pg_proc p where p.oid = v_sig) is distinct from replace(v_src, a1, b1) then
    raise exception '231 (8): recommend_learning_feed is not exactly the previous body plus the reason-text fix';
  end if;
end $$;

-- ── 3. Sense: a homonym in its other meaning is not the term (#28) ─────────
-- Hyper-only, like 230's vocabulary. A cue in the SAME text switches the
-- term off ("Exploring Java Island"); in the QUERY it says the learner meant
-- the other sense ("java island trip"), and then nothing is excluded.
create or replace function public.hyper_ambiguous_term_cues()
returns table(term text, cue text)
language sql immutable set search_path = public as $$
  select v.term, v.cue from (values
    ('java', 'island'), ('java', 'islands'), ('java', 'indonesia'), ('java', 'indonesian'), ('java', 'jakarta'),
    ('java', 'bali'), ('java', 'travel'), ('java', 'tour'), ('java', 'tours'), ('java', 'trip'), ('java', 'trips'),
    ('java', 'temple'), ('java', 'temples'), ('java', 'volcano'), ('java', 'volcanoes'), ('java', 'trek'), ('java', 'treks'),
    ('java', 'beach'), ('java', 'beaches'), ('java', 'coffee'),
    ('python', 'snake'), ('python', 'snakes'), ('python', 'reptile'), ('python', 'reptiles'), ('python', 'zoo'),
    ('python', 'wildlife'), ('python', 'monty')
  ) as v(term, cue)
$$;

-- Every curated term a text evidences, homonyms in their other sense excluded.
create or replace function public.hyper_terms_in_text(p_text text)
returns table(term text, norm text, domain_key text, level smallint, src integer)
language sql stable security definer set search_path = public as $$
  with n as (select ' ' || public.hyper_text_normalized(p_text) || ' ' txt),
  terms as (
    select t.term, public.hyper_text_normalized(t.term) norm, t.domain_key, t.level, 0 src from public.learning_domain_terms t where t.active
    union all
    select h.term, public.hyper_text_normalized(h.term), h.domain_key, h.level, 1 from public.hyper_learning_domain_terms() h
  )
  select t.term, t.norm, t.domain_key, t.level, t.src
    from terms t cross join n
   where n.txt like '% ' || t.norm || ' %'
     and not exists (select 1 from public.hyper_ambiguous_term_cues() a
                      where a.term = t.norm and n.txt like '% ' || a.cue || ' %')
$$;

-- 230's classifiers, now sense-aware. Same signatures, same tie-break.
create or replace function public.learning_domain_from_text_hyper(p_text text)
returns table(domain_key text, level smallint)
language sql stable security definer set search_path = public as $$
  select t.domain_key, t.level from public.hyper_terms_in_text(p_text) t
   order by length(t.term) desc, t.src, t.level desc, t.term
   limit 1
$$;

create or replace function public.learning_domains_in_text_hyper(p_text text)
returns table(domain_key text, level smallint)
language sql stable security definer set search_path = public as $$
  select t.domain_key, max(t.level)::smallint from public.hyper_terms_in_text(p_text) t group by t.domain_key
$$;

-- ── 4. Spelling, filler words and query concepts (#59, #58, #51) ─────────
-- Words that carry no subject. Shared by search concepts and demand buckets.
create or replace function public.hyper_is_filler(p_word text)
returns boolean
language sql immutable as $$
  select p_word = any (array[
    'a', 'an', 'the', 'and', 'or', 'for', 'with', 'from', 'this', 'that', 'these', 'those', 'to', 'of', 'in', 'on', 'at', 'by',
    'as', 'is', 'are', 'be', 'it', 'its', 'i', 'im', 'me', 'my', 'we', 'our', 'you', 'your', 'want', 'need', 'needs', 'looking',
    'learn', 'class', 'classes', 'course', 'courses', 'session', 'sessions', 'batch', 'batches', 'prep', 'preparation',
    'practice', 'practise', 'help', 'tips', 'guide', 'please', 'some', 'any', 'under', 'over', 'about', 'rupees', 'rupee',
    'rs', 'inr', 'get', 'find', 'teach', 'teacher', 'tutor', 'online', 'near', 'around', 'also', 'just', 'only', 'into',
    'using', 'via'])
$$;

-- Optimal-string-alignment distance (a transposition counts once:
-- "pyhton" → "python" is 1). Bounded: it compares single words only.
create or replace function public.hyper_osa_distance(p_a text, p_b text)
returns integer
language plpgsql immutable strict as $$
declare
  la int := length(p_a);
  lb int := length(p_b);
  w int := length(p_b) + 1;
  d int[];
  i int;
  j int;
  cost int;
begin
  if la = 0 then return lb; end if;
  if lb = 0 then return la; end if;
  if la > 32 or lb > 32 then return greatest(la, lb); end if;
  d := array_fill(0, array[(la + 1) * w]);
  for i in 0..la loop d[i * w + 1] := i; end loop;
  for j in 0..lb loop d[j + 1] := j; end loop;
  for i in 1..la loop
    for j in 1..lb loop
      cost := case when substr(p_a, i, 1) = substr(p_b, j, 1) then 0 else 1 end;
      d[i * w + j + 1] := least(d[(i - 1) * w + j + 1] + 1, d[i * w + j] + 1, d[(i - 1) * w + j] + cost);
      if i > 1 and j > 1 and substr(p_a, i, 1) = substr(p_b, j - 1, 1) and substr(p_a, i - 1, 1) = substr(p_b, j, 1) then
        d[i * w + j + 1] := least(d[i * w + j + 1], d[(i - 2) * w + j - 1] + 1);
      end if;
    end loop;
  end loop;
  return d[la * w + lb + 1];
end;
$$;

-- What a misspelling may be corrected TO: the curated vocabulary, the topic
-- list and a short list of learning words. Never a catalogue title — those
-- are partner-written, and a typo in one must not become a target.
create or replace function public.hyper_spelling_words()
returns table(word text)
language sql stable security definer set search_path = public as $$
  select distinct x.w
    from (
      select regexp_split_to_table(public.hyper_text_normalized(t.term), ' ') w from public.learning_domain_terms t where t.active
      union all
      select regexp_split_to_table(public.hyper_text_normalized(h.term), ' ') from public.hyper_learning_domain_terms() h
      union all
      select regexp_split_to_table(public.hyper_text_normalized(replace(tp.slug, '-', ' ') || ' ' || coalesce(tp.label, '')), ' ')
        from public.topics tp where tp.status = 'active'
      union all
      select v.w from (values ('interview'), ('advanced'), ('intermediate'), ('beginner'), ('basics'), ('foundation'),
        ('analytics'), ('analysis'), ('analyst'), ('developer'), ('development'), ('programming'), ('coding'), ('exam'),
        ('mock'), ('test'), ('revision'), ('weekend'), ('hindi'), ('english'), ('science'), ('learning'), ('prelims'),
        ('mains'), ('career'), ('placement'), ('resume'), ('aptitude')) as v(w)
    ) x
   where length(x.w) >= 3
$$;

-- A word that is not in the vocabulary but IS in the catalogue (a partner's
-- name, a real title word) is not a misspelling.
create or replace function public.hyper_word_in_catalogue(p_word text)
returns boolean
language sql stable security definer set search_path = public as $$
  select p_word ~ '^[a-z]+$' and (
       exists (select 1 from public.sessions s where s.visibility = 'public' and lower(s.title) ~ ('\m' || p_word || '\M'))
    or exists (select 1 from public.campaigns c where c.visibility = 'public' and lower(c.title) ~ ('\m' || p_word || '\M'))
    or exists (select 1 from public.mentor_profiles m join public.profiles p on p.id = m.user_id
                where m.verified_title is not null
                  and lower(coalesce(p.full_name, '') || ' ' || m.verified_title) ~ ('\m' || p_word || '\M')))
$$;

-- The query, read word by word: corrected text, whether anything was
-- corrected, and its concepts (subject words, filler and numbers dropped).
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

-- The concepts a normalised, space-padded text contains: a word that STARTS
-- with the concept, plurals folded ("interviews" → interview…, "weekends").
create or replace function public.hyper_concept_hits(p_norm_text text, p_concepts text[])
returns text[]
language sql immutable as $$
  select coalesce(array_agg(c.concept order by c.ord), '{}'::text[])
    from unnest(p_concepts) with ordinality as c(concept, ord)
   where case when length(c.concept) <= 2 then p_norm_text like '% ' || c.concept || ' %'
              else p_norm_text like '% ' || case when length(c.concept) >= 5 and c.concept ~ 's$' and c.concept !~ '(ss|us|is|ics)$'
                                                then left(c.concept, -1) else c.concept end || '%' end
$$;

-- One need, however it was typed: lower case, filler dropped, plurals folded.
create or replace function public.hyper_demand_canonical(p_text text)
returns text
language sql immutable as $$
  select coalesce(string_agg(x.w, ' ' order by x.ord), '')
    from (select case when length(w.word) >= 5 and w.word ~ 's$' and w.word !~ '(ss|us|is|ics)$' then left(w.word, -1) else w.word end w, w.ord
            from regexp_split_to_table(public.hyper_text_normalized(p_text), ' ') with ordinality as w(word, ord)
           where w.word <> '' and not public.hyper_is_filler(w.word)) x
$$;

-- ── 5. The learner's field, with the terms that put them in it (#5) ──────
-- 230's hyper_learning_context_for_user, unchanged in what it resolves, now
-- also returning the curated terms of the text that resolved it.
create or replace function public.hyper_learning_focus(p_user_id uuid)
returns table(domain_key text, level smallint, source text, terms text[])
language sql stable security definer set search_path = public as $$
  with lp as (select l.* from public.learner_profiles l where l.user_id = p_user_id),
  srcs as (
    select 1 prio, 0::bigint sub,
           replace(lp.primary_vertical_key, '_', ' ') || ' ' || coalesce(lp.area_of_study, '') || ' ' || coalesce(lp.goal, '') txt,
           true profile_level, 'profile_focus'::text src
      from lp where lp.primary_vertical_key is not null
    union all
    select 2, row_number() over (order by li.priority, li.id),
           replace(coalesce(li.vertical_key, '') || ' ' || coalesce(li.sub_vertical, ''), '_', ' '), true, 'saved_interest'
      from public.learner_interests li where li.user_id = p_user_id
    union all
    select 3, 0, coalesce(lp.background, '') || ' ' || coalesce(lp.goal, ''), true, 'learner_profile' from lp
    union all
    select 4, row_number() over (order by s.last_searched_at desc), s.query_text || ' ' || coalesce(s.vertical_key, ''), false, 'recent_search'
      from public.learner_search_signals s where s.user_id = p_user_id and s.expires_at > now()
  ),
  chosen as (
    select s.txt, s.src, s.profile_level, d.domain_key, d.level
      from srcs s cross join lateral public.learning_domain_from_text_hyper(s.txt) d
     where p_user_id is not null
     order by s.prio, s.sub
     limit 1
  )
  select c.domain_key,
         (case when c.profile_level then coalesce((select l.current_level from lp l), c.level, 1) else c.level end)::smallint,
         c.src,
         coalesce((select array_agg(distinct t.norm) from public.hyper_terms_in_text(c.txt) t where t.domain_key = c.domain_key), '{}'::text[])
    from chosen c
$$;

create or replace function public.hyper_learning_context_for_user(p_user_id uuid)
returns table(domain_key text, level smallint, source text)
language sql stable security definer set search_path = public as $$
  select f.domain_key, f.level, f.source from public.hyper_learning_focus(p_user_id) f
$$;

-- ── 6. The hyper re-ranker (230 §4), with 231's additions ──────────────────
create or replace function public.recommend_learning_feed_hyper(
  p_query text default null::text, p_vertical text default null::text, p_language text default null::text,
  p_limit integer default 12, p_offset integer default 0, p_use_tone boolean default false, p_use_behavior boolean default false)
returns table(kind text, entity_id text, title text, subtitle text, href text, score numeric, rank_reasons text[], metadata jsonb, total_count bigint)
language sql stable security definer set search_path to 'public'
as $function$
 with enabled as (
   select coalesce((select f.enabled from public.feature_flags_for_current_user('learner') f where f.key = 'enableHyperPersonalRecommendations'), false) ok
 ), qp as materialized (
   -- 231 (#59, #58): the query read word by word.
   select p.hq, p.cq, p.corrected, p.concepts, cardinality(p.concepts) n_concepts
     from public.hyper_query_plan(case when (select e.ok from enabled e) then p_query end) p
 ), qdomain as (
   select d.domain_key from qp cross join lateral public.learning_domain_from_text_hyper(qp.cq) d
 ), me as (
   select auth.uid() uid,
          case when (select q.corrected from qp q) then (select q.cq from qp q) else public.learning_text_normalized(p_query) end qn,
          public.learning_text_normalized(p_query) qn_typed,
          (select lp.current_level from public.learner_profiles lp where lp.user_id = auth.uid()) learner_level,
          (select pr.preferred_language from public.profiles pr where pr.id = auth.uid()) pref_lang
 ), literal as materialized (
   -- 230: up to four pages of the base function's own order.
   select b.*, 0 via
     from generate_series(0, case when coalesce(trim(p_query), '') = '' then 90 else 30 end, 30) as pg(page_offset)
     cross join lateral public.recommend_learning_feed(p_query, p_vertical, p_language, 30, pg.page_offset) b
    where exists (select 1 from enabled e where e.ok)
 ), expanded as materialized (
   -- 231 (#59): a misspelled query is ALSO read one corrected word at a time.
   -- Only when something was corrected, so a correctly spelled query with no
   -- supply still returns nothing (#50).
   select b.*, 1 via
     from qp cross join lateral unnest(qp.concepts) as c(concept)
     cross join lateral public.recommend_learning_feed(c.concept, p_vertical, p_language, 30, 0) b
    where qp.corrected and exists (select 1 from enabled e where e.ok)
 ), base as (
   -- One row per item: the literal reading wins; otherwise the strongest
   -- trustworthy single-word match (a bio-only card match counts 50 less).
   select distinct on (x.kind, x.entity_id) x.*
     from (select * from literal union all select * from expanded) x
    order by x.kind, x.entity_id, x.via,
             x.score - case when x.kind = 'mentor' and x.rank_reasons && array['matches the Learning Partner''s description',
                                                                             'matches the Learning Partner''s profile'] then 50 else 0 end desc
 ), tone as (
   select public.explicit_learning_tone(case when p_use_tone then (select case when q.corrected then q.cq else p_query end from qp q) end) j
 ), affinity as (
   -- 230: matched as a phrase, so multi-word sources can fire.
   select e.target_term, e.weight, e.reason
     from public.learning_affinity_edges e cross join me m
    where e.active and m.qn <> ''
      and ' ' || public.hyper_text_normalized(m.qn) || ' ' like '% ' || public.hyper_text_normalized(e.source_term) || ' %'
 ), feedback as (
   select rf.entity_kind, rf.entity_id,
     max(case when rf.action = 'dismiss' then 1 else 0 end) dismissed,
     sum(case when rf.action in ('join', 'complete', 'save') then 1 else 0 end) positive
   from public.recommendation_feedback rf
   where p_use_behavior and rf.user_id = auth.uid() and rf.created_at > now() - interval '180 days'
   group by rf.entity_kind, rf.entity_id
 ), focus as (
   select c.domain_key from public.hyper_learning_context_for_user(auth.uid()) c limit 1
 ), dismissed as materialized (
   select public.learning_text_normalized(coalesce(s.title, cg.title, '')) norm_title,
          (select d.domain_key from public.learning_domain_from_text_hyper(
             coalesce(s.vertical_key, cg.vertical_key, mp.domain, '') || ' ' || coalesce(s.title, cg.title, mp.verified_title, '')) d) domain_key
     from feedback fb
     left join public.sessions s on fb.entity_kind = 'session' and s.id::text = fb.entity_id
     left join public.campaigns cg on fb.entity_kind = 'campaign' and cg.id::text = fb.entity_id
     left join public.mentor_profiles mp on fb.entity_kind = 'mentor' and mp.user_id::text = fb.entity_id
    where fb.dismissed = 1
 ), terms as materialized (
   select t.term, public.hyper_text_normalized(t.term) norm, t.domain_key, t.level, 0 src
     from public.learning_domain_terms t where t.active
   union all
   select h.term, public.hyper_text_normalized(h.term), h.domain_key, h.level, 1 src
     from public.hyper_learning_domain_terms() h
 ), cues as materialized (
   select a.term, a.cue from public.hyper_ambiguous_term_cues() a
 ), q_amb as materialized (
   -- 231 (#28): an ambiguous query word used in its curated sense ("java"
   -- with no island, travel …), and the field that sense belongs to.
   select a.term, (select t.domain_key from terms t where t.norm = a.term order by t.src limit 1) term_domain
     from (select distinct c.term from cues c) a cross join qp
    where (' ' || qp.cq || ' ') like '% ' || a.term || ' %'
      and not exists (select 1 from cues c2 where c2.term = a.term and (' ' || qp.cq || ' ') like '% ' || c2.cue || ' %')
 ), base_n as materialized (
   select b.*,
          ' ' || public.hyper_text_normalized(
            coalesce(b.metadata ->> 'verticalKey', '') || ' ' || coalesce(b.metadata ->> 'domain', '') || ' ' ||
            coalesce(b.metadata ->> 'query', '') || ' ' || b.title || ' ' || coalesce(b.subtitle, '')) || ' ' norm_text
     from base b
 ), facts as materialized (
   select b.*,
          s.status s_status, s.capacity s_capacity, s.scheduled_at s_at, s.language s_language, s.vertical_key s_vertical,
          case when s.id is not null then
            (select count(*) from public.session_participants sp where sp.session_id = s.id and sp.seat_status <> 'released') end s_seats,
          cg.status c_status, cg.mentor_id c_mentor,
          case b.kind when 'session' then s.mentor_id when 'mentor' then b.entity_id::uuid end partner_id,
          case b.kind when 'session' then s.mentor_id when 'campaign' then cg.mentor_id end q_partner,
          coalesce(s.description, cg.description, '') descr,
          case when b.kind = 'session' then coalesce((select string_agg(replace(st.topic_slug, '-', ' '), ' ')
                                                         from public.session_topics st where st.session_id = s.id), '') else '' end topics_text,
          d.domain_key cand_domain, d.level domain_level,
          case when b.kind in ('session', 'campaign') then public.hyper_content_level(b.title) end content_level
     from base_n b
     left join public.sessions s on b.kind = 'session' and s.id::text = b.entity_id
     left join public.campaigns cg on b.kind = 'campaign' and cg.id::text = b.entity_id
     left join lateral (
       select tt.domain_key, tt.level from terms tt
        where b.norm_text like '% ' || tt.norm || ' %'
          -- 231 (#28): "Java Island" does not make a class a Java class.
          and not exists (select 1 from cues a where a.term = tt.norm and b.norm_text like '% ' || a.cue || ' %')
        order by length(tt.term) desc, tt.src, tt.level desc, tt.term
        limit 1) d on true
 ), enriched as (
   select f.*,
          coalesce(pp.full_name, '') p_name,
          (coalesce(pm.rating_count, 0) >= 3 and coalesce(pm.rating_avg, 5) < 3.0) low_rated,
          case when f.kind = 'mentor' then public.hyper_text_normalized((select string_agg(mc.domain || ' ' || mc.verified_title, ' ')
             from public.mentor_credentials mc where mc.user_id = f.partner_id and mc.revoked_at is null)) else '' end cred_text,
          (f.kind = 'mentor' and public.partner_verified_only_in_dormant_tracks(f.partner_id)) dormant_only,
          (f.kind = 'session' and f.s_capacity is not null and f.s_seats >= f.s_capacity) sold_out,
          (f.kind = 'session' and (f.s_status = 'live'
             or (f.s_status in ('scheduled', 'confirmed') and f.s_at < now() + interval '14 days'))) timing_ok,
          -- 231 (#54): the partner's track record — a rating backed by enough
          -- learners, and classes not abandoned. Never volume, never price.
          case when f.kind in ('session', 'campaign') then
                 (case when coalesce(qm.rating_count, 0) >= 5
                       then greatest(-10, least(8, round((coalesce(qm.rating_avg, 4.0) - 4.0) * 10)::int)) else 0 end)
                 - least(9, 3 * coalesce(qm.abandonment_flags, 0))
               else 0 end quality,
          -- 231 (trust): a class in the open "Anything else" track on a curated
          -- subject its partner holds no live credential for — self-declared
          -- expertise, ranked like 230 ranks a bio-only partner match.
          (f.kind = 'session' and f.s_vertical = 'general' and f.cand_domain is not null and f.q_partner is not null
             and not exists (select 1 from public.mentor_verified_domains(f.q_partner) vd where vd.domain_key = f.cand_domain)) off_credential
     from facts f
     left join public.mentor_profiles pm on pm.user_id = f.partner_id
     left join public.profiles pp on pp.id = f.partner_id
     left join public.mentor_profiles qm on qm.user_id = f.q_partner
 ), covered as (
   select e.*,
          case when e.kind = 'mentor'
               -- a partner card is matched on what is verified, never the bio
               then ' ' || public.hyper_text_normalized(e.title || ' ' || coalesce(e.subtitle, '')) || ' ' || e.cred_text || ' '
               else ' ' || public.hyper_text_normalized(e.title || ' ' || coalesce(e.subtitle, '') || ' ' || e.descr || ' ' || e.topics_text) || ' '
          end cov_text
     from enriched e
 ), judged as (
   select c.*,
          public.hyper_concept_hits(c.cov_text, (select q.concepts from qp q)) hits,
          (select q.n_concepts from qp q) n_concepts,
          -- 231: the base now says truthfully where a partner card matched (§2).
          (c.kind = 'mentor' and c.rank_reasons && array['matches the Learning Partner''s description', 'matches the Learning Partner''s profile']) bio_only,
          (c.via = 0 and (select m.qn_typed from me m) <> '' and (
              c.rank_reasons && array['matches your words in the title', 'taught by the Learning Partner you named', 'matches your search words',
                                      'the Learning Partner you named has taken this group', 'their verified profile matches your words',
                                      'matches the Learning Partner''s name', 'matches the Learning Partner''s description',
                                      'matches the Learning Partner''s profile']
              or position((select m.qn_typed from me m) in lower(c.descr)) > 0)) literal_hit,
          exists (select 1 from q_amb qa
                   where c.norm_text like '% ' || qa.term || ' %'
                     and exists (select 1 from cues a where a.term = qa.term and c.norm_text like '% ' || a.cue || ' %')
                     and c.cand_domain is distinct from qa.term_domain) sense_conflict,
          (c.kind = 'mentor' and 'verified in the track you selected' = any(c.rank_reasons)
             and not exists (select 1 from public.mentor_credentials mc
                              where mc.user_id = c.partner_id and mc.revoked_at is null and mc.domain = p_vertical)) track_unverified,
          exists (select 1 from dismissed d
                   where (c.kind in ('session', 'campaign') and d.norm_title <> '' and d.norm_title = public.learning_text_normalized(c.title))
                      or (d.domain_key is not null and d.domain_key = c.cand_domain
                          and d.domain_key is distinct from (select fo.domain_key from focus fo))) like_dismissed,
          not (coalesce((select t.j ->> 'level' from tone t), '') = 'beginner'
               or (coalesce((select m.learner_level from me m), 0) = 1
                   and (select fo.domain_key from focus fo) is not null
                   and c.cand_domain is not distinct from (select fo.domain_key from focus fo))) next_step_ok,
          -- 231 (#10): a profile language other than the default, with no medium filter chosen.
          case when p_language is null and (select m.pref_lang from me m) in ('hi', 'bn') and c.kind = 'session'
                    and c.s_language = (select m.pref_lang from me m) then 8 else 0 end lang_bonus
     from covered c
 ), eligible as (
   select j.*, fb.positive,
          -- 231 (#58, #59): every word of an explicit query counts, not only a
          -- literal phrase. Convex, so covering all words beats a single one.
          case when j.n_concepts >= 2 and not j.literal_hit and cardinality(j.hits) > 0
               then round(60 * power(cardinality(j.hits)::numeric / j.n_concepts, 2)) else 0 end coverage_bonus
     from judged j
     left join feedback fb on fb.entity_kind = j.kind and fb.entity_id = j.entity_id
    where coalesce(fb.dismissed, 0) = 0
      and not (j.kind = 'session' and j.s_status = 'completed')
      and not (j.kind = 'campaign' and j.c_status = 'expired')
      and not coalesce(auth.uid() is not null and (
            (j.kind = 'session' and j.partner_id = auth.uid())
         or (j.kind = 'campaign' and j.c_mentor = auth.uid())
         or (j.kind = 'mentor' and j.entity_id = auth.uid()::text)), false)
      and not j.dormant_only
      -- 231 (#28): the query meant the curated sense; this item is the other one.
      and not j.sense_conflict
      -- 231 (#59): a row found through ONE corrected word must cover half the
      -- query, or sit in the field the query names.
      and (j.via = 0 or cardinality(j.hits) * 2 >= j.n_concepts
           or (cardinality(j.hits) > 0 and j.cand_domain is not distinct from (select qd.domain_key from qdomain qd)))
 ), adjusted as (
   select el.*,
     el.score
       + case when el.next_step_ok
              then coalesce((select max(a.weight) from affinity a
                              where lower(el.title || ' ' || coalesce(el.subtitle, '')) like '%' || lower(a.target_term) || '%'), 0)
              else 0 end
       + case when el.timing_ok and (select t.j ->> 'urgency' from tone t) = 'time_sensitive' then 8 else 0 end
       + least(12, coalesce(el.positive, 0) * 3)
       - case when el.sold_out then 8 else 0 end
       - case when el.bio_only then 50 else 0 end
       - case when el.track_unverified then 25 else 0 end
       - case when el.like_dismissed then 25 else 0 end
       + el.coverage_bonus + el.lang_bonus + el.quality
       - case when el.off_credential then 50 else 0 end
     as adj_score
   from eligible el
 ), reasoned as (
   select a.*,
     array(select r.reason from unnest(a.rank_reasons) with ordinality as r(reason, ord)
            where not (r.reason = 'already has enough learners to run' and a.sold_out)
              and not (r.reason = 'verified in the track you selected' and a.track_unverified)
              -- a row found through one corrected word makes no claim about the query as typed
              and not (a.via = 1 and r.reason = any (array['matches your words in the title', 'taught by the Learning Partner you named',
                         'matches your search words', 'the Learning Partner you named has taken this group',
                         'shares topics with your searches or profile', 'their verified profile matches your words',
                         'matches the Learning Partner''s name', 'matches the Learning Partner''s description',
                         'matches the Learning Partner''s profile']))
            order by r.ord)
     || array_remove(array[
          case when cardinality(a.hits) > 0 and (a.coverage_bonus > 0 or a.via = 1)
               then 'matches your search words: ' || array_to_string(a.hits, ', ') end,
          case when a.lang_bonus > 0 then 'runs in your preferred language' end,
          case when a.next_step_ok then
            (select 'Related next step: ' || af.reason from affinity af
              where lower(a.title || ' ' || coalesce(a.subtitle, '')) like '%' || lower(af.target_term) || '%'
              order by af.weight desc, af.target_term limit 1) end,
          case when a.timing_ok and (select t.j ->> 'urgency' from tone t) = 'time_sensitive' then 'Matches your explicit timing words' end
        ], null) reasons_out
   from adjusted a
 ), windowed as (
   select r.*,
     case when r.kind = 'session'
          then row_number() over (partition by r.kind, r.partner_id, public.learning_text_normalized(r.title)
                                  order by r.adj_score desc, r.s_at, r.entity_id)
          else 1 end rn,
     case when r.kind = 'session'
          then (count(*) over (partition by r.kind, r.partner_id, public.learning_text_normalized(r.title)))::int - 1
          else 0 end more_dates
   from reasoned r
 )
 select w.kind, w.entity_id, w.title, w.subtitle, w.href, w.adj_score,
        w.reasons_out || case when w.more_dates = 1 then array['1 more upcoming date of this class']
                              when w.more_dates > 1 then array[w.more_dates::text || ' more upcoming dates of this class']
                              else '{}'::text[] end,
        w.metadata || jsonb_strip_nulls(jsonb_build_object(
          'learningDomain', w.cand_domain,
          'domainLevel', w.domain_level,
          'contentLevel', w.content_level,
          'seatsLeft', case when w.kind = 'session' then greatest(0, w.s_capacity - w.s_seats) end,
          'soldOut', case when w.sold_out then true end,
          'lowRated', case when w.low_rated then true end,
          'moreDates', nullif(w.more_dates, 0),
          'correctedQuery', case when (select q.corrected from qp q) then (select q.cq from qp q) end)),
        count(*) over ()
   from windowed w
  where w.rn = 1
  order by w.low_rated, w.adj_score desc, w.title, w.entity_id
  limit greatest(1, least(coalesce(p_limit, 12), 120)) offset greatest(0, coalesce(p_offset, 0));
$function$;

-- ── 7. Automatic shelves (230 §5): "Same learning field" only for the same subject
create or replace function public.recommend_learning_feed_strict(
  p_query text default null::text, p_vertical text default null::text, p_language text default null::text,
  p_limit integer default 12, p_offset integer default 0, p_use_tone boolean default false, p_use_behavior boolean default false)
returns table(kind text, entity_id text, title text, subtitle text, href text, score numeric, rank_reasons text[], metadata jsonb, total_count bigint)
language sql stable security definer set search_path to 'public'
as $function$
 with flag as (
  select coalesce((select f.enabled from public.feature_flags_for_current_user('learner') f where f.key = 'enableStrictDomainRecommendations'), false) ok
 ), explicit_text as (
   select coalesce(p_query, '') || ' ' || replace(coalesce(p_vertical, ''), '_', ' ') txt
 ), explicit_context as (
   select d.domain_key, d.level,
          coalesce((select array_agg(distinct t.norm) from explicit_text et2 cross join lateral public.hyper_terms_in_text(et2.txt) t
                     where t.domain_key = d.domain_key), '{}'::text[]) terms
     from explicit_text et cross join lateral public.learning_domain_from_text_hyper(et.txt) d
    limit 1
 ), saved_context as (
   select f.domain_key, f.level, f.source, f.terms from public.hyper_learning_focus(auth.uid()) f limit 1
 ), ctx as (
   select ec.domain_key, ec.level, 'explicit_search'::text source, ec.terms from explicit_context ec
   union all
   select sc.domain_key, sc.level, sc.source, sc.terms from saved_context sc where not exists (select 1 from explicit_context)
   limit 1
 ), prefs as (
   select coalesce((select rp.explore_outside_focus from public.recommendation_preferences rp where rp.user_id = auth.uid()), true) explore_ok
 ), base as (
  select * from public.recommend_learning_feed_hyper(p_query, p_vertical, p_language, 120, 0, p_use_tone, p_use_behavior)
 ), classified as (
  select b.*,
         b.metadata ->> 'learningDomain' candidate_domain,
         nullif(b.metadata ->> 'contentLevel', '')::smallint candidate_marker,
         nullif(b.metadata ->> 'domainLevel', '')::smallint candidate_term_level,
         coalesce((b.metadata ->> 'lowRated')::boolean, false) low_rated,
         coalesce((b.metadata ->> 'soldOut')::boolean, false) sold_out,
         ' ' || public.hyper_text_normalized(coalesce(b.metadata ->> 'verticalKey', '') || ' ' || coalesce(b.metadata ->> 'domain', '') || ' '
                                             || b.title || ' ' || coalesce(b.subtitle, '')) || ' ' item_norm
  from base b
 ), eligible as (
  select c.kind, c.entity_id, c.title, c.subtitle, c.href, c.score, c.low_rated,
         c.rank_reasons || array[
           case when c.candidate_domain = x.domain_key then
                  -- 231 (#5): "Same learning field" only when the item shares the
                  -- subject that put the learner in the field; the same broad
                  -- field otherwise ("Full Stack Web" is not "Java developer").
                  case when exists (select 1 from unnest(x.terms) as t(term) where c.item_norm like '% ' || t.term || ' %')
                       then case when c.candidate_marker is null then 'Same learning field' else 'Same learning field · same or next level' end
                       else 'Related to your learning field' end
                else coalesce((select t.reason from public.learning_domain_transitions t
                                where t.source_domain = x.domain_key and t.target_domain = c.candidate_domain and t.active limit 1), 'Curated next step') end
         ] rank_reasons,
         c.metadata || jsonb_strip_nulls(jsonb_build_object(
           'learningLevel', coalesce(c.candidate_marker, c.candidate_term_level), 'contextSource', x.source)) metadata
  from classified c cross join ctx x cross join flag f cross join prefs pr
  where f.ok
    and public.hyper_transition_allowed(x.domain_key, x.level, c.candidate_domain, c.candidate_marker, c.candidate_term_level, pr.explore_ok)
    and not c.sold_out
    and not (c.kind = 'session' and exists (
          select 1 from public.session_participants sp
           where sp.session_id::text = c.entity_id and sp.user_id = auth.uid() and sp.seat_status <> 'released'))
    and not (c.kind = 'campaign' and exists (
          select 1 from public.campaign_members cm where cm.campaign_id::text = c.entity_id and cm.user_id = auth.uid()))
    and not (c.kind = 'campaign' and exists (
          select 1 from public.campaigns cg where cg.id::text = c.entity_id and cg.originator_id = auth.uid()))
 )
 select e.kind, e.entity_id, e.title, e.subtitle, e.href, e.score, e.rank_reasons, e.metadata, count(*) over ()
 from eligible e
 order by e.low_rated, e.score desc, e.title, e.entity_id
 limit greatest(1, least(coalesce(p_limit, 12), 30)) offset greatest(0, coalesce(p_offset, 0));
$function$;

-- ── 8. Explicit search (230 §6): an explicit query that names a field leads ─
create or replace function public.recommend_learning_feed_explore_hyper(
  p_query text default null::text, p_vertical text default null::text, p_language text default null::text,
  p_limit integer default 12, p_offset integer default 0, p_use_tone boolean default false, p_use_behavior boolean default false)
returns table(kind text, entity_id text, title text, subtitle text, href text, score numeric, rank_reasons text[], metadata jsonb, total_count bigint)
language sql stable security definer set search_path to 'public'
as $function$
 with focus as (
   select c.domain_key from public.hyper_learning_context_for_user(auth.uid()) c limit 1
 ), qfield as (
   select d.domain_key from public.hyper_query_plan(p_query) qp cross join lateral public.learning_domain_from_text_hyper(qp.cq) d
 ), knobs as (
   select coalesce((select rp.explore_outside_focus from public.recommendation_preferences rp where rp.user_id = auth.uid()), true) explore_ok,
          coalesce((select s.exploration_pct from public.search_exploration_settings s where s.id = 1), 20) pct,
          greatest(1, least(coalesce(p_limit, 12), 30)) lim,
          greatest(0, coalesce(p_offset, 0)) off
 ), field as (
   -- 231 (#58): an explicit query that names a field outranks the profile —
   -- unless the learner asked to stay inside their own field (P0-3). With no
   -- focus at all, the search stays the plain passthrough it was.
   select case when (select f.domain_key from focus f) is null then null
               when k.explore_ok and (select q.domain_key from qfield q) is not null then (select q.domain_key from qfield q)
               else (select f.domain_key from focus f) end domain_key,
          k.explore_ok, k.pct, k.lim, k.off
     from knobs k
 ), pool as (
   select h.*,
          h.metadata ->> 'learningDomain' cand_domain,
          coalesce((h.metadata ->> 'lowRated')::boolean, false) low_rated
     from public.recommend_learning_feed_hyper(p_query, p_vertical, p_language, 120, 0, p_use_tone, p_use_behavior) h
 ), ranked as (
   select p.*,
          (p.cand_domain is not distinct from k.domain_key) in_field,
          row_number() over (order by p.low_rated, p.score desc, p.title, p.entity_id) overall_rank,
          row_number() over (partition by (p.cand_domain is not distinct from k.domain_key)
                             order by p.low_rated, p.score desc, p.title, p.entity_id) bucket_rank
     from pool p cross join field k
 ), positioned as (
   select r.*,
          case
            when k.domain_key is not null and not k.explore_ok then r.bucket_rank::numeric
            when k.domain_key is not null and k.pct > 0 and k.pct < 100 then
              case when r.in_field then r.bucket_rank::numeric / (100 - k.pct) else r.bucket_rank::numeric / k.pct end
            else r.overall_rank::numeric
          end pos
     from ranked r cross join field k
    where not (k.domain_key is not null and not k.explore_ok and not r.in_field)
 )
 select p.kind, p.entity_id, p.title, p.subtitle, p.href, p.score, p.rank_reasons, p.metadata, count(*) over ()
   from positioned p
  order by p.pos, p.low_rated, p.score desc, p.title, p.entity_id
  limit (select k.lim from field k) offset (select k.off from field k);
$function$;

-- ── 9. Partner demand (109): canonical buckets behind the hyper flag (#51) ─
-- 109 is not gated by any flag, so it is cloned from its LIVE definition
-- into *_pre231 and becomes a dispatcher on the hyper flag's MENTOR audience,
-- exactly as 230 did for the opportunity feed.
do $$
declare v_def text;
begin
  v_def := pg_get_functiondef('public.partner_demand_summary(integer,integer)'::regprocedure);
  v_def := replace(v_def, 'FUNCTION public.partner_demand_summary(', 'FUNCTION public.partner_demand_summary_pre231(');
  if position('partner_demand_summary_pre231(' in v_def) = 0 then
    raise exception '231: could not rename the clone of partner_demand_summary';
  end if;
  execute v_def;
end $$;

create or replace function public.partner_demand_summary_hyper(p_days integer default 30, p_min_learners integer default 3)
returns table(query_term text, vertical_key text, learner_count integer, open_to_invites integer, most_recent timestamp with time zone)
language sql stable security definer set search_path to 'public'
as $function$
  with me as (select auth.uid() uid),
  -- 230's rule for the partner side: fields from LIVE credentials only.
  domains as (select * from public.mentor_verified_domains((select m.uid from me m))),
  sig as (
    select s.user_id, s.vertical_key, s.last_searched_at, coalesce(pref.allow_session_invites, false) invites,
           public.hyper_demand_canonical(s.query_text) term
      from public.learner_search_signals s
      left join public.learner_partner_discovery_preferences pref on pref.user_id = s.user_id
      cross join me
      cross join lateral public.learning_domain_from_text_hyper(coalesce(s.vertical_key, '') || ' ' || s.query_text) d
     where s.last_searched_at > now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 180)))
       and s.user_id <> me.uid
       and exists (select 1 from domains md where md.domain_key = d.domain_key)
  ), keyed as (
    -- One bucket per need, however it was typed: case, plurals, word order
    -- and filler ("prep", "practice", "help") no longer split one need into
    -- pieces that each fall under the floor.
    select g.*, array_to_string(array(select distinct w from unnest(string_to_array(g.term, ' ')) as w order by w), ' ') bucket
      from sig g where g.term <> ''
  )
  -- Shown as the bucket's most common canonical form — never anybody's raw text.
  select left(mode() within group (order by k.term), 80),
         k.vertical_key,
         count(distinct k.user_id)::int,
         count(distinct k.user_id) filter (where k.invites)::int,
         max(k.last_searched_at)
    from keyed k
   group by k.bucket, k.vertical_key
  -- The privacy floor is unchanged: fewer than three learners is never shown.
  having count(distinct k.user_id) >= greatest(3, coalesce(p_min_learners, 3))
   order by 3 desc, 5 desc
   limit 40;
$function$;

create or replace function public.partner_demand_summary(p_days integer default 30, p_min_learners integer default 3)
returns table(query_term text, vertical_key text, learner_count integer, open_to_invites integer, most_recent timestamp with time zone)
language plpgsql stable security definer set search_path to 'public'
as $function$
begin
  -- The PARTNER audience of the admin flag, as 230 gates the opportunity feed.
  if coalesce((select f.enabled from public.feature_flags_for_current_user('mentor') f
                where f.key = 'enableHyperPersonalRecommendations'), false) then
    return query select * from public.partner_demand_summary_hyper(p_days, p_min_learners);
  else
    return query select * from public.partner_demand_summary_pre231(p_days, p_min_learners);
  end if;
end;
$function$;

-- ── 10. Grants: every new function is internal ────────────────────────────
-- `revoke … from public` alone does not remove Supabase's default grants to
-- anon/authenticated (225), so each role is named. The redefined entry
-- points keep the grants they had (create or replace preserves them).
revoke all on function public.recommend_learning_feed_pre231(text, text, text, integer, integer) from public, anon, authenticated;
revoke all on function public.partner_verified_only_in_dormant_tracks(uuid) from public, anon, authenticated;
revoke all on function public.hyper_ambiguous_term_cues() from public, anon, authenticated;
revoke all on function public.hyper_terms_in_text(text) from public, anon, authenticated;
revoke all on function public.hyper_is_filler(text) from public, anon, authenticated;
revoke all on function public.hyper_osa_distance(text, text) from public, anon, authenticated;
revoke all on function public.hyper_spelling_words() from public, anon, authenticated;
revoke all on function public.hyper_word_in_catalogue(text) from public, anon, authenticated;
revoke all on function public.hyper_query_plan(text) from public, anon, authenticated;
revoke all on function public.hyper_concept_hits(text, text[]) from public, anon, authenticated;
revoke all on function public.hyper_demand_canonical(text) from public, anon, authenticated;
revoke all on function public.hyper_learning_focus(uuid) from public, anon, authenticated;
revoke all on function public.partner_demand_summary_pre231(integer, integer) from public, anon, authenticated;
revoke all on function public.partner_demand_summary_hyper(integer, integer) from public, anon, authenticated;
grant execute on function public.recommend_learning_feed_pre231(text, text, text, integer, integer) to service_role;
grant execute on function public.partner_verified_only_in_dormant_tracks(uuid) to service_role;
grant execute on function public.hyper_ambiguous_term_cues() to service_role;
grant execute on function public.hyper_terms_in_text(text) to service_role;
grant execute on function public.hyper_is_filler(text) to service_role;
grant execute on function public.hyper_osa_distance(text, text) to service_role;
grant execute on function public.hyper_spelling_words() to service_role;
grant execute on function public.hyper_word_in_catalogue(text) to service_role;
grant execute on function public.hyper_query_plan(text) to service_role;
grant execute on function public.hyper_concept_hits(text, text[]) to service_role;
grant execute on function public.hyper_demand_canonical(text) to service_role;
grant execute on function public.hyper_learning_focus(uuid) to service_role;
grant execute on function public.partner_demand_summary_pre231(integer, integer) to service_role;
grant execute on function public.partner_demand_summary_hyper(integer, integer) to service_role;

-- ── 11. In-chain assertions: applying proves nothing about a body ───────
do $$
declare
  r record;
  v_src text;
  v_terms record;
  v_plan record;
begin
  -- (a) The classic functions 231 does not mean to touch are byte-identical,
  --     and the classic vocabulary has not moved.
  for r in select * from m231_untouched loop
    select p.prosrc into v_src from pg_proc p where p.oid = r.sig::regprocedure;
    if v_src is distinct from r.src then
      raise exception '231: % changed, and the classic path must not', r.sig;
    end if;
  end loop;
  select count(*)::int n, coalesce(string_agg(term || '|' || domain_key || '|' || level || '|' || active, ',' order by term), '') digest
    into v_terms from public.learning_domain_terms;
  if v_terms.n is distinct from (select b.n from m231_terms_before b)
     or v_terms.digest is distinct from (select b.digest from m231_terms_before b) then
    raise exception '231: learning_domain_terms changed - the classic explore mix would move';
  end if;

  -- (b) CLASSIC (7) and (8) — the bodies were checked edit-by-edit in §1 and
  --     §2; here the reference clone, and the rule itself over whatever data
  --     this database holds: the new base is the old base with dormant-only
  --     partners removed — same rows, same order, same scores.
  select p.prosrc into v_src from pg_proc p where p.oid = 'public.recommend_learning_feed_pre231(text,text,text,integer,integer)'::regprocedure;
  if v_src is distinct from (select b.src from m231_base_before b) then
    raise exception '231: the reference clone of recommend_learning_feed differs from the definition that was live';
  end if;
  -- Every old row that is not a dormant-only partner is at the same rank in
  -- the new page, with the same score; rows past them are the backfill.
  if exists (
       with kept as (
         select o.kind, o.entity_id, o.score, row_number() over (order by o.n) k
           from public.recommend_learning_feed_pre231('', null, null, 30, 0)
                with ordinality as o(kind, entity_id, title, subtitle, href, score, rank_reasons, metadata, total_count, n)
          where not (o.kind = 'mentor' and public.partner_verified_only_in_dormant_tracks(o.entity_id::uuid))
       ), fresh as (
         select x.kind, x.entity_id, x.score, x.n k
           from public.recommend_learning_feed('', null, null, 30, 0)
                with ordinality as x(kind, entity_id, title, subtitle, href, score, rank_reasons, metadata, total_count, n)
       )
       select 1 from kept a left join fresh b on b.k = a.k
        where b.k is null or a.kind is distinct from b.kind or a.entity_id is distinct from b.entity_id or a.score is distinct from b.score) then
    raise exception '231 (7): the edited base does not return the old rows, in the old order, minus dormant-only partners';
  end if;
  if public.partner_verified_only_in_dormant_tracks('00000000-0000-0000-0000-000000000000'::uuid) then
    raise exception '231 (7): a partner with no credentials reads as dormant-only';
  end if;
  if exists (select 1 from public.recommend_learning_feed('', null, null, 30, 0) f
              where f.kind = 'mentor' and public.partner_verified_only_in_dormant_tracks(f.entity_id::uuid))
     or exists (select 1 from public.recommended_mentors_for_learner_pre230(12) m
                 where public.partner_verified_only_in_dormant_tracks(m.mentor_id)) then
    raise exception '231 (7): a classic surface still lists a partner verified only in dormant tracks';
  end if;
  if exists (select 1 from public.recommend_learning_feed('', null, null, 30, 0) f
              where f.kind = 'mentor' and 'their verified profile matches your words' = any (f.rank_reasons)) then
    raise exception '231 (8): an empty query cannot claim a verified match';
  end if;

  -- (c) Partner demand: the clone is the live code, and the entry point
  --     dispatches to it with the flag off.
  select p.prosrc into v_src from pg_proc p where p.oid = 'public.partner_demand_summary_pre231(integer,integer)'::regprocedure;
  if v_src is distinct from (select b.src from m231_demand_before b) then
    raise exception '231: the clone of partner_demand_summary differs from the definition that was live';
  end if;
  select p.prosrc into v_src from pg_proc p where p.oid = 'public.partner_demand_summary(integer,integer)'::regprocedure;
  if position('enableHyperPersonalRecommendations' in v_src) = 0 or position('partner_demand_summary_pre231(' in v_src) = 0 then
    raise exception '231: partner_demand_summary does not dispatch to its clone on the hyper flag';
  end if;
  if (select count(*) from public.partner_demand_summary(30, 3)) <> (select count(*) from public.partner_demand_summary_pre231(30, 3)) then
    raise exception '231: partner_demand_summary with the flag off differs from its clone';
  end if;

  -- (d) The hyper helpers do what they say.
  if public.hyper_osa_distance('pyhton', 'python') <> 1 or public.hyper_osa_distance('analitics', 'analytics') <> 1
     or public.hyper_osa_distance('intervw', 'interview') <> 2 or public.hyper_osa_distance('', 'sql') <> 3 then
    raise exception '231: hyper_osa_distance is wrong';
  end if;
  select * into v_plan from public.hyper_query_plan('pyhton analitics');
  if v_plan.cq is distinct from 'python analytics' or not v_plan.corrected
     or v_plan.concepts is distinct from array['python', 'analytics'] then
    raise exception '231: the spelling plan is wrong: % %', v_plan.cq, v_plan.concepts;
  end if;
  select * into v_plan from public.hyper_query_plan('Python interviews on weekends');
  if v_plan.corrected or v_plan.concepts is distinct from array['python', 'interviews', 'weekends'] then
    raise exception '231: a correctly spelled query (plurals included) was rewritten: % %', v_plan.cq, v_plan.concepts;
  end if;
  if (select d.domain_key from public.learning_domain_from_text_hyper('Exploring Java Island: Indonesia Travel Planning') d) is not null
     or (select d.domain_key from public.learning_domain_from_text_hyper('Core Java Interview Questions') d) is distinct from 'software_development' then
    raise exception '231: the homonym rule is wrong';
  end if;
  if public.hyper_demand_canonical('SQL case interviews') is distinct from 'sql case interview'
     or public.hyper_demand_canonical('sql case interview prep') is distinct from 'sql case interview'
     or public.hyper_demand_canonical('SQL Case Interview practice help') is distinct from 'sql case interview' then
    raise exception '231: demand canonical forms do not agree';
  end if;
  if public.hyper_concept_hits(' advanced python interview drill hindi weekend batch ', array['python', 'interviews', 'weekends', 'sql'])
     is distinct from array['python', 'interviews', 'weekends'] then
    raise exception '231: concept matching is wrong';
  end if;

  -- (e) Every new or redefined function runs (signed out: the hyper flag is
  --     off, so the feeds return nothing — but each body executes).
  perform * from public.recommend_learning_feed_hyper('pyhton data analitics intervw', null, null, 10, 0, true, true);
  perform * from public.recommend_learning_feed_strict(null, null, null, 10, 0, true, true);
  perform * from public.recommend_learning_feed_explore_hyper('java island', null, null, 10, 0, true, true);
  perform * from public.recommend_learning_feed_explore('python', null, null, 10, 0, false, false);
  perform * from public.recommended_mentors_for_learner(6);
  perform * from public.partner_demand_summary_hyper(30, 3);
  perform * from public.hyper_learning_focus(null);
  perform * from public.hyper_learning_focus('00000000-0000-0000-0000-000000000000'::uuid);
  perform * from public.hyper_learning_context_for_user('00000000-0000-0000-0000-000000000000'::uuid);
  perform * from public.learning_domains_in_text_hyper('Data Analyst (Python)');
  perform public.similarity('pyhton', 'python');
exception when others then
  raise exception '231 in-chain check failed: % (%)', sqlerrm, sqlstate;
end $$;

drop table m231_untouched;
drop table m231_demand_before;
drop table m231_base_before;
drop table m231_terms_before;
