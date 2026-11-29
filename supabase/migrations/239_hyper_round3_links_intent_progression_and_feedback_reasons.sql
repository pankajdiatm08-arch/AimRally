-- ═══════════════════════════════════════════════════════════════════════
--  239 — HYPER RECOMMENDATIONS, ROUND 3: A STAFF-EDITABLE RANKING LEXICON,
--        CONCEPT LINKS, TYPED CONSTRAINTS, PROGRESSION, BEHAVIOUR THAT
--        GENERALISES, AND A DISMISSAL THAT CAN SAY WHY.
--        THE CLASSIC PATH IS NOT TOUCHED.
-- ═══════════════════════════════════════════════════════════════════════
--  The owner's 60-case recommendation suite (S1) after 231 stood at
--  39 PASS / 7 PARTIAL / 1 FAIL / 13 NA on the HYPER path. This round,
--  each change traced to the case it serves:
--
--   #2   "sql case interviews" never reached "Product Analytics Interview
--        Clinic": no shared keyword and no semantic path. A CURATED concept
--        link ("case interview" → "product analytics") brings it in — no
--        model and no paid API, so the product stays free to operate — and
--        a linked item says which link brought it in.
--   #1 #11 #12 #30  typed constraints: a budget ("under ₹500"), days
--        ("weekends"), part of day ("evenings"), a horizon ("in 3 weeks"), a
--        level ("advanced") and a medium ("in Hindi") are read from the words,
--        stripped from the subject before retrieval, then each one lifts what
--        fits and lowers what does not, with a reason that says so.
--   #6 #7 #24  a dismissal can carry a REASON and the position/surface it
--        was shown at (three nullable columns, written only by a new RPC).
--        "Wrong subject" lowers that subject until the learner searches for
--        it by name; "too expensive" keeps the subject and prefers cheaper.
--   #9 #21  a completed class is a progression signal: the next level (or
--        the next exam stage) on the same subject is lifted, a same-or-lower
--        level repeat is lowered.
--   #19  saving or joining lifts SIMILAR items; an item already saved or
--        joined steps back for new ones.
--   #3 #57  automatic shelves read the learner's own goal and area of study,
--        and the first four automatic suggestions include a learning group
--        when one exists in the field.
--
--  ⚠️  NO VOCABULARY IN CODE (owner, 4 Oct 2026: "will our product work in
--      market if you hardcode in our code"). Every word this round reads —
--      concept links, budget cues, day and part-of-day words, horizon words,
--      level and medium words, exam stages, generic topics, noise words — is
--      a ROW in `hyper_lexicon`, seeded here with `on conflict do nothing`
--      and edited at runtime by platform staff through two audited RPCs
--      (`admin_upsert_hyper_lexicon`, `admin_delete_hyper_lexicon`, each
--      writing an `audit_log` row) behind /admin/ranking-vocabulary. The
--      functions hold only the algorithm. `search_synonyms` (111) is NOT
--      used: it feeds every search's tokens, so a row there would move the
--      classic path.
--
--  ⚠️  THE CLASSIC PATH IS BYTE-IDENTICAL. Nothing classic is redefined: the
--      base, the explore clones, learning_domain_terms, learning_affinity_edges
--      and search_synonyms are captured first and asserted unchanged at the
--      end. 231's `recommend_learning_feed_hyper` is NOT redefined either —
--      round 3 is a WRAPPER over it, and the two hyper entry points that
--      called it (`_strict`, `_explore_hyper`) are re-pointed by an exact,
--      asserted anchor edit of their live definitions.
--
--  ⚠️  EVERY NEW RANKING EFFECT IS FLAG-DRIVEN AND SHIPS OFF: the wrapper is
--      reached only under `enableHyperPersonalRecommendations` (rollout
--      'none'); typed constraints also need `enableRecommendationIntentTone`
--      and every feedback-derived effect `enableRecommendationBehaviorSignals`
--      plus the learner's own opt-in — the gates 093/230 already use.
--
--  ⚠️  `language sql` wherever possible (230's rule: a plpgsql statement is
--      resolved only when it runs). The plpgsql here — the feedback RPC and
--      the two admin RPCs — is executed in-chain below.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 0. What was live before anything changes ────────────────────────────
create temp table m239_untouched as
select x.sig, p.prosrc src
  from (values
    ('public.recommend_learning_feed(text,text,text,integer,integer)'),
    ('public.recommend_learning_feed_hyper(text,text,text,integer,integer,boolean,boolean)'),
    ('public.recommend_learning_feed_explore(text,text,text,integer,integer,boolean,boolean)'),
    ('public.recommend_learning_feed_explore_pre230(text,text,text,integer,integer,boolean,boolean)'),
    ('public.recommend_learning_feed_explore_classic(text,text,text,integer,integer)'),
    ('public.recommended_mentors_for_learner_pre230(integer)'),
    ('public.mentor_opportunity_feed_pre230(integer,integer)'),
    ('public.partner_demand_summary_pre231(integer,integer)'),
    ('public.record_recommendation_feedback(text,text,text,text)'),
    ('public.learning_domain_from_text(text)'),
    ('public.learning_text_tokens(text)'),
    ('public.strict_learning_context_for_user(uuid)'),
    ('public.explicit_learning_tone(text)')
  ) as x(sig)
  join pg_proc p on p.oid = x.sig::regprocedure;

create temp table m239_vocab_before as
select (select coalesce(string_agg(term || '|' || domain_key || '|' || level || '|' || active, ',' order by term), '') from public.learning_domain_terms) terms_digest,
       (select coalesce(string_agg(source_term || '|' || target_term || '|' || weight || '|' || active, ',' order by source_term, target_term), '') from public.learning_affinity_edges) edges_digest,
       (select coalesce(string_agg(term || '|' || canonical, ',' order by term), '') from public.search_synonyms) synonyms_digest;

create temp table m239_entry_before as
select x.sig, p.prosrc src
  from (values
    ('public.recommend_learning_feed_strict(text,text,text,integer,integer,boolean,boolean)'),
    ('public.recommend_learning_feed_explore_hyper(text,text,text,integer,integer,boolean,boolean)')
  ) as x(sig)
  join pg_proc p on p.oid = x.sig::regprocedure;

-- ── 1. The ranking lexicon: words are DATA, edited by staff, audited ─────
create table if not exists public.hyper_lexicon (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in (
                'concept_link', 'budget_cue', 'budget_cue_after', 'currency', 'day', 'daypart', 'horizon_cue',
                'horizon_unit', 'urgency', 'level', 'language', 'intent_noise', 'exam_stage', 'generic_topic', 'goal_noise')),
  -- lower-case words, digits and the few symbols a price or a skill uses
  -- (₹ . + # -), single-spaced: safe inside a LIKE pattern and, with '.'
  -- escaped, inside a regular expression.
  term        text not null check (length(term) between 1 and 60 and term ~ '^[a-z0-9₹.+#-]+( [a-z0-9₹.+#-]+)*$'),
  value       text check (value is null or (length(value) between 1 and 60 and value ~ '^[a-z0-9₹.+#-]+( [a-z0-9₹.+#-]+)*$')),
  note        text check (note is null or length(note) <= 200),
  active      boolean not null default true,
  updated_by  uuid references public.profiles(id) on delete set null,
  updated_at  timestamptz not null default now(),
  created_at  timestamptz not null default now(),
  constraint hyper_lexicon_value_shape check (
    case kind
      when 'concept_link' then value is not null and value <> term
      when 'day' then value in ('weekend', 'weekday')
      when 'daypart' then value in ('morning', 'afternoon', 'evening')
      when 'horizon_unit' then value ~ '^[0-9]{1,3}$'
      when 'urgency' then value ~ '^[0-9]{1,3}$'
      when 'level' then value in ('1', '2', '3')
      when 'language' then value ~ '^[a-z]{2}$'
      when 'exam_stage' then value ~ '^[1-9]$'
      else value is null
    end)
);

create unique index if not exists hyper_lexicon_kind_term_value on public.hyper_lexicon (kind, term, coalesce(value, ''));

comment on table public.hyper_lexicon is
  'The words the hyper-personal ranking reads (239): concept links, typed-constraint cues, exam stages, generic topics and noise words. Data, not code: seeded by 239 and edited by platform staff through admin_upsert_hyper_lexicon / admin_delete_hyper_lexicon (audited). Read only by the hyper path, so the classic path never moves.';

alter table public.hyper_lexicon enable row level security;
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'hyper_lexicon' and policyname = 'hyper_lexicon_read') then
    -- Nothing sensitive in a word list, and the admin console reads it.
    create policy hyper_lexicon_read on public.hyper_lexicon for select using (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'hyper_lexicon' and policyname = 'hyper_lexicon_no_direct_insert') then
    create policy hyper_lexicon_no_direct_insert on public.hyper_lexicon for insert with check (false);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'hyper_lexicon' and policyname = 'hyper_lexicon_no_direct_update') then
    create policy hyper_lexicon_no_direct_update on public.hyper_lexicon for update using (false);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'hyper_lexicon' and policyname = 'hyper_lexicon_no_direct_delete') then
    create policy hyper_lexicon_no_direct_delete on public.hyper_lexicon for delete using (false);
  end if;
end $$;

revoke all on table public.hyper_lexicon from anon;
grant select on table public.hyper_lexicon to authenticated, service_role;

create or replace function public.admin_upsert_hyper_lexicon(
  p_kind text, p_term text, p_value text, p_note text, p_active boolean, p_reason text)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
  v_term text := regexp_replace(lower(btrim(coalesce(p_term, ''))), '\s+', ' ', 'g');
  v_value text := nullif(regexp_replace(lower(btrim(coalesce(p_value, ''))), '\s+', ' ', 'g'), '');
begin
  perform public.require_scope('platform');
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'REASON_REQUIRED';
  end if;
  begin
    insert into public.hyper_lexicon (kind, term, value, note, active, updated_by, updated_at)
    values (p_kind, v_term, v_value, nullif(btrim(coalesce(p_note, '')), ''), coalesce(p_active, true), auth.uid(), now())
    on conflict (kind, term, coalesce(value, '')) do update
      set note = excluded.note, active = excluded.active, updated_by = excluded.updated_by, updated_at = now()
    returning id into v_id;
  exception when check_violation or not_null_violation then
    raise exception 'VALIDATION_FAILED';
  end;
  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (auth.uid(), 'admin', 'hyper_lexicon.upserted', 'hyper_lexicon', v_id::text, p_reason,
          jsonb_build_object('kind', p_kind, 'term', v_term, 'value', v_value, 'active', coalesce(p_active, true)));
  return v_id;
end;
$$;

create or replace function public.admin_delete_hyper_lexicon(p_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_row public.hyper_lexicon%rowtype;
begin
  perform public.require_scope('platform');
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'REASON_REQUIRED';
  end if;
  delete from public.hyper_lexicon l where l.id = p_id returning l.* into v_row;
  if v_row.id is null then
    raise exception 'NOT_FOUND';
  end if;
  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (auth.uid(), 'admin', 'hyper_lexicon.deleted', 'hyper_lexicon', p_id::text, p_reason,
          jsonb_build_object('kind', v_row.kind, 'term', v_row.term, 'value', v_row.value));
end;
$$;

-- The starting vocabulary. Seed DATA: staff change it at runtime.
insert into public.hyper_lexicon (kind, term, value, note) values
  -- concept links: source phrase in the learner's words → a phrase searched for
  ('concept_link', 'case interview', 'product analytics', 'analytics case interviews are product-analytics interviews'),
  ('concept_link', 'case interview', 'product analyst', 'analytics case interviews are product-analyst interviews'),
  ('concept_link', 'case interview', 'guesstimate', 'guesstimates are a standard case-interview round'),
  ('concept_link', 'analytics interview', 'product analytics', 'analytics interviews are product-analytics interviews'),
  ('concept_link', 'product sense', 'product analytics', 'product sense is assessed in product-analytics interviews'),
  ('concept_link', 'metric design', 'product analytics', 'metric design is product-analytics work'),
  ('concept_link', 'funnel analysis', 'product analytics', 'funnel analysis is product-analytics work'),
  ('concept_link', 'graph', 'dsa', 'graph problems are data-structures and algorithms practice'),
  ('concept_link', 'graph', 'data structures', 'graph problems are data-structures practice'),
  ('concept_link', 'dp', 'dsa', 'dynamic programming is core DSA practice'),
  ('concept_link', 'dynamic programming', 'dsa', 'dynamic programming is core DSA practice'),
  ('concept_link', 'dynamic programming', 'data structures', 'dynamic programming is taught with data structures'),
  ('concept_link', 'recursion', 'dsa', 'recursion is core DSA practice'),
  ('concept_link', 'leetcode', 'dsa', 'LeetCode practice is DSA practice'),
  ('concept_link', 'coding interview', 'dsa', 'coding interviews test data structures and algorithms'),
  ('concept_link', 'algorithm', 'dsa', 'algorithms are DSA'),
  ('concept_link', 'spoken english', 'public speaking', 'spoken-English confidence is public-speaking practice'),
  ('concept_link', 'english speaking', 'public speaking', 'spoken-English confidence is public-speaking practice'),
  ('concept_link', 'interview confidence', 'public speaking', 'interview confidence is public-speaking practice'),
  ('concept_link', 'communication skill', 'public speaking', 'communication skills are public-speaking practice'),
  ('concept_link', 'gs', 'general studies', 'GS is General Studies'),
  ('concept_link', 'general studies', 'gs', 'GS is General Studies'),
  ('concept_link', 'aptitude', 'quantitative aptitude', 'aptitude sections test quantitative aptitude'),
  ('concept_link', 'aptitude', 'reasoning', 'aptitude sections test reasoning'),
  ('concept_link', 'web development', 'full stack', 'full-stack courses teach web development'),
  ('concept_link', 'frontend', 'react', 'React is a front-end framework'),
  ('concept_link', 'backend', 'spring boot', 'Spring Boot is a back-end framework'),
  ('concept_link', 'backend', 'django', 'Django is a back-end framework'),
  ('concept_link', 'ml', 'machine learning', 'ML is machine learning'),
  ('concept_link', 'machine learning', 'data science', 'machine learning is taught as data science')
on conflict (kind, term, coalesce(value, '')) do nothing;

insert into public.hyper_lexicon (kind, term, value) values
  ('budget_cue', 'under', null), ('budget_cue', 'below', null), ('budget_cue', 'less than', null), ('budget_cue', 'upto', null),
  ('budget_cue', 'up to', null), ('budget_cue', 'max', null), ('budget_cue', 'maximum', null), ('budget_cue', 'budget', null),
  ('budget_cue', 'budget of', null), ('budget_cue', 'cheaper than', null), ('budget_cue', 'not more than', null), ('budget_cue', 'at most', null),
  ('budget_cue_after', 'budget', null), ('budget_cue_after', 'max', null), ('budget_cue_after', 'maximum', null),
  ('budget_cue_after', 'or less', null), ('budget_cue_after', 'or below', null),
  ('currency', '₹', null), ('currency', 'rs', null), ('currency', 'rs.', null), ('currency', 'inr', null),
  ('currency', 'rupees', null), ('currency', 'rupee', null),
  ('day', 'weekend', 'weekend'), ('day', 'weekends', 'weekend'), ('day', 'saturday', 'weekend'), ('day', 'saturdays', 'weekend'),
  ('day', 'sunday', 'weekend'), ('day', 'sundays', 'weekend'), ('day', 'weekday', 'weekday'), ('day', 'weekdays', 'weekday'),
  ('day', 'monday', 'weekday'), ('day', 'mondays', 'weekday'), ('day', 'tuesday', 'weekday'), ('day', 'tuesdays', 'weekday'),
  ('day', 'wednesday', 'weekday'), ('day', 'wednesdays', 'weekday'), ('day', 'thursday', 'weekday'), ('day', 'thursdays', 'weekday'),
  ('day', 'friday', 'weekday'), ('day', 'fridays', 'weekday'),
  ('daypart', 'morning', 'morning'), ('daypart', 'mornings', 'morning'), ('daypart', 'afternoon', 'afternoon'),
  ('daypart', 'afternoons', 'afternoon'), ('daypart', 'evening', 'evening'), ('daypart', 'evenings', 'evening'),
  ('daypart', 'night', 'evening'), ('daypart', 'nights', 'evening'), ('daypart', 'after work', 'evening'), ('daypart', 'after office', 'evening'),
  ('horizon_cue', 'in', null), ('horizon_cue', 'within', null), ('horizon_cue', 'next', null),
  ('horizon_unit', 'day', '1'), ('horizon_unit', 'days', '1'), ('horizon_unit', 'week', '7'), ('horizon_unit', 'weeks', '7'),
  ('horizon_unit', 'month', '30'), ('horizon_unit', 'months', '30'),
  ('urgency', 'tomorrow', '2'), ('urgency', 'this week', '7'), ('urgency', 'next week', '14'), ('urgency', 'urgent', '7'),
  ('urgency', 'urgently', '7'), ('urgency', 'asap', '7'),
  ('level', 'beginner', '1'), ('level', 'beginners', '1'), ('level', 'basic', '1'), ('level', 'basics', '1'),
  ('level', 'from scratch', '1'), ('level', 'from zero', '1'), ('level', 'newbie', '1'), ('level', 'intermediate', '2'),
  ('level', 'advanced', '3'), ('level', 'expert', '3'), ('level', 'senior', '3'),
  ('language', 'in hindi', 'hi'), ('language', 'hindi medium', 'hi'), ('language', 'hinglish', 'hi'),
  ('language', 'in bengali', 'bn'), ('language', 'bengali medium', 'bn'), ('language', 'in bangla', 'bn'),
  ('language', 'in english', 'en'), ('language', 'english medium', 'en'),
  ('intent_noise', 'know', null), ('intent_noise', 'but', null), ('intent_noise', 'struggle', null), ('intent_noise', 'struggling', null),
  ('intent_noise', 'weak', null), ('intent_noise', 'strong', null), ('intent_noise', 'can', null), ('intent_noise', 'could', null),
  ('intent_noise', 'study', null), ('intent_noise', 'studying', null), ('intent_noise', 'improve', null), ('intent_noise', 'improving', null),
  ('intent_noise', 'crack', null), ('intent_noise', 'clear', null), ('intent_noise', 'prepare', null), ('intent_noise', 'preparing', null),
  ('intent_noise', 'medium', null), ('intent_noise', 'cheap', null), ('intent_noise', 'cheaper', null), ('intent_noise', 'today', null),
  ('intent_noise', 'latest', null), ('intent_noise', 'newest', null), ('intent_noise', 'recent', null), ('intent_noise', 'updated', null),
  ('intent_noise', 'syllabus', null),
  ('exam_stage', 'prelims', '1'), ('exam_stage', 'mains', '2'),
  ('generic_topic', 'interview-preparation', null), ('generic_topic', 'mock-test', null),
  ('generic_topic', 'previous-year-papers', null), ('generic_topic', 'counselling', null),
  ('goal_noise', 'job', null), ('goal_noise', 'jobs', null), ('goal_noise', 'role', null), ('goal_noise', 'roles', null),
  ('goal_noise', 'crack', null), ('goal_noise', 'clear', null), ('goal_noise', 'become', null), ('goal_noise', 'get', null),
  ('goal_noise', 'dream', null), ('goal_noise', 'target', null), ('goal_noise', 'goal', null), ('goal_noise', 'aim', null),
  ('goal_noise', 'want', null), ('goal_noise', 'learn', null), ('goal_noise', 'career', null), ('goal_noise', 'exam', null),
  ('goal_noise', 'exams', null), ('goal_noise', 'move', null), ('goal_noise', 'past', null), ('goal_noise', 'next', null),
  ('goal_noise', 'level', null), ('goal_noise', 'foundation', null), ('goal_noise', 'foundations', null)
on conflict (kind, term, coalesce(value, '')) do nothing;

-- ── 2. A dismissal that says why, and where it was shown (#6, #7, #24) ──
-- Three NULLABLE columns: every existing row and every existing writer is
-- unaffected (record_recommendation_feedback, 093, is not redefined).
alter table public.recommendation_feedback add column if not exists reason text;
alter table public.recommendation_feedback add column if not exists shown_position integer;
alter table public.recommendation_feedback add column if not exists surface text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'recommendation_feedback_reason_ok') then
    alter table public.recommendation_feedback add constraint recommendation_feedback_reason_ok
      check (reason is null or (action = 'dismiss' and reason in ('wrong_subject', 'too_expensive', 'already_know', 'not_now')));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'recommendation_feedback_position_ok') then
    alter table public.recommendation_feedback add constraint recommendation_feedback_position_ok
      check (shown_position is null or shown_position between 1 and 500);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'recommendation_feedback_surface_ok') then
    alter table public.recommendation_feedback add constraint recommendation_feedback_surface_ok
      check (surface is null or surface in ('for_you', 'search', 'discover', 'home', 'digest'));
  end if;
end $$;

comment on column public.recommendation_feedback.reason is
  'Why a learner dismissed a recommendation (239): wrong_subject | too_expensive | already_know | not_now. Only on dismiss rows. Read only by the hyper path.';
comment on column public.recommendation_feedback.shown_position is
  'The 1-based position the item was shown at when the learner acted (239), so an exposure log can correct for position. No ranking function reads it.';
comment on column public.recommendation_feedback.surface is
  'Where the item was shown (239): for_you | search | discover | home | digest.';

-- The same gates as 093's writer — signed in, the behaviour flag on for this
-- learner, the learner's own opt-in — and the same rate limit.
create or replace function public.record_recommendation_feedback_detail(
  p_kind text, p_entity_id text, p_action text, p_reason text default null,
  p_position integer default null, p_surface text default null, p_query_fingerprint text default null)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_pref boolean;
  v_limit json;
begin
  if auth.uid() is null then
    return false;
  end if;
  if not exists (select 1 from public.feature_flags_for_current_user('learner') f
                  where f.key = 'enableRecommendationBehaviorSignals' and f.enabled) then
    return false;
  end if;
  select rp.behavior_signals_enabled into v_pref from public.recommendation_preferences rp where rp.user_id = auth.uid();
  if coalesce(v_pref, false) = false then
    return false;
  end if;
  if p_kind is null or p_kind not in ('session', 'campaign', 'mentor', 'peer', 'topic')
     or p_action is null or p_action not in ('impression', 'open', 'save', 'dismiss', 'join', 'complete')
     or coalesce(length(p_entity_id), 0) not between 1 and 160 then
    raise exception 'VALIDATION_FAILED';
  end if;
  if p_reason is not null and (p_action <> 'dismiss' or p_reason not in ('wrong_subject', 'too_expensive', 'already_know', 'not_now')) then
    raise exception 'VALIDATION_FAILED: recommendation_feedback=reason';
  end if;
  if p_position is not null and (p_position < 1 or p_position > 500) then
    raise exception 'VALIDATION_FAILED: recommendation_feedback=position';
  end if;
  if p_surface is not null and p_surface not in ('for_you', 'search', 'discover', 'home', 'digest') then
    raise exception 'VALIDATION_FAILED: recommendation_feedback=surface';
  end if;
  if p_query_fingerprint is not null and length(p_query_fingerprint) <> 64 then
    raise exception 'VALIDATION_FAILED: recommendation_feedback=fingerprint';
  end if;
  select public.consume_rate_limit('recommendation_feedback', auth.uid()::text, 1000, 86400) into v_limit;
  if coalesce((v_limit ->> 'allowed')::boolean, false) = false then
    return false;
  end if;
  insert into public.recommendation_feedback
    (user_id, entity_kind, entity_id, action, query_fingerprint, reason, shown_position, surface)
  values
    (auth.uid(), p_kind, p_entity_id, p_action, p_query_fingerprint, p_reason, p_position, p_surface);
  return true;
end;
$$;

-- ── 2b. The AI seam (expand_query): AI first, the lexicon as the fallback ──
-- The app's free-AI layer (src/lib/ai) may suggest related concepts for a
-- query that shares no word with the class it should find. The suggestion is
-- stored for THIS learner and THIS query only, for 15 minutes, and round 3
-- reads it before the staff lexicon: AI first, the lexicon whenever there is
-- no suggestion (AI off, out of quota, refused, failed). Per learner, so one
-- learner's request can never steer anybody else's ranking.
create table if not exists public.hyper_query_expansions (
  user_id     uuid not null references public.profiles(id) on delete cascade,
  query_norm  text not null check (length(query_norm) between 1 and 200),
  related     text[] not null check (cardinality(related) between 1 and 8),
  provider    text check (provider is null or length(provider) <= 60),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  primary key (user_id, query_norm)
);
comment on table public.hyper_query_expansions is
  'Related concepts an AI provider suggested for one learner''s query (239), read by the hyper ranking before the staff lexicon. Expires after 15 minutes; never shared across learners.';
alter table public.hyper_query_expansions enable row level security;
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'hyper_query_expansions' and policyname = 'hyper_query_expansions_own_read') then
    create policy hyper_query_expansions_own_read on public.hyper_query_expansions for select using (user_id = auth.uid());
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'hyper_query_expansions' and policyname = 'hyper_query_expansions_no_direct_write') then
    create policy hyper_query_expansions_no_direct_write on public.hyper_query_expansions for insert with check (false);
  end if;
end $$;
revoke all on table public.hyper_query_expansions from anon;
grant select on table public.hyper_query_expansions to authenticated, service_role;

create or replace function public.remember_query_expansion(p_query text, p_related text[], p_provider text default null)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_norm text := public.hyper_text_normalized(p_query);
  v_related text[];
begin
  if auth.uid() is null then
    return false;
  end if;
  -- Nothing to steer unless the hyper path is on for this learner.
  if not coalesce((select f.enabled from public.feature_flags_for_current_user('learner') f
                    where f.key = 'enableHyperPersonalRecommendations'), false) then
    return false;
  end if;
  if v_norm = '' or length(v_norm) > 200 then
    return false;
  end if;
  select coalesce(array_agg(x.t order by x.ord), '{}'::text[]) into v_related
    from (select distinct on (public.hyper_text_normalized(r.v)) public.hyper_text_normalized(r.v) t, r.ord
            from unnest(coalesce(p_related, '{}'::text[])) with ordinality as r(v, ord)
           order by public.hyper_text_normalized(r.v), r.ord) x
   where x.t ~ '^[a-z0-9+#.-]+( [a-z0-9+#.-]+)*$' and length(x.t) between 2 and 60 and x.t <> v_norm;
  if cardinality(v_related) = 0 then
    return false;
  end if;
  delete from public.hyper_query_expansions e where e.user_id = auth.uid() and e.expires_at < now();
  insert into public.hyper_query_expansions (user_id, query_norm, related, provider, created_at, expires_at)
  values (auth.uid(), v_norm, v_related[1:8], left(p_provider, 60), now(), now() + interval '15 minutes')
  on conflict (user_id, query_norm) do update
    set related = excluded.related, provider = excluded.provider, created_at = now(), expires_at = excluded.expires_at;
  return true;
end;
$$;

-- ── 3. Reading the words (the algorithm; the words come from the lexicon)-- A lexicon kind as a regular-expression alternation, longest first. Terms
-- are restricted to [a-z0-9₹.+#-] and spaces by the table's CHECK, so '.',
-- '+' and '#'... only '.' and '+' carry regex meaning, and both are escaped.
create or replace function public.hyper_lexicon_alternation(p_kind text)
returns text
language sql stable security definer set search_path = public as $$
  select coalesce(string_agg(replace(replace(l.term, '.', '\.'), '+', '\+'), '|' order by length(l.term) desc, l.term), '')
    from public.hyper_lexicon l
   where l.kind = p_kind and l.active
$$;

-- The query read as a SUBJECT plus whatever constraints the learner typed.
create or replace function public.hyper_query_intent(p_query text)
returns table(subject_query text, budget_paise integer, days text, daypart text, within_days integer, lvl smallint, lang text, stated text[])
language sql stable security definer set search_path = public as $$
  with lx as materialized (
    select l.kind, l.term, l.value from public.hyper_lexicon l where l.active
  ), r as (
    -- `t` keeps ₹, '.' and digit commas for the number patterns; `n` is the
    -- word form every other match uses.
    select ' ' || regexp_replace(lower(coalesce(p_query, '')), '[[:space:];:!?()"]+', ' ', 'g') || ' ' t,
           ' ' || public.hyper_text_normalized(p_query) || ' ' n
  ), alt as (
    select public.hyper_lexicon_alternation('budget_cue') cue,
           public.hyper_lexicon_alternation('budget_cue_after') cue_after,
           coalesce(nullif(public.hyper_lexicon_alternation('currency'), ''), 'x^') cur,
           public.hyper_lexicon_alternation('horizon_cue') hcue,
           public.hyper_lexicon_alternation('horizon_unit') hunit
  ), m as (
    select coalesce(
             case when a.cue <> '' then regexp_match(r.t, '(?:^|\s)(?:' || a.cue || ')\s*(?:' || a.cur || ')?\s*([0-9][0-9,]*)\s*(k)?(?![a-z0-9])') end,
             case when a.cue_after <> '' then regexp_match(r.t, '(?:^|\s)(?:' || a.cur || ')?\s*([0-9][0-9,]*)\s*(k)?\s*(?:' || a.cur || ')?\s*(?:' || a.cue_after || ')(?![a-z0-9])') end) budget_m,
           case when a.hcue <> '' and a.hunit <> '' then regexp_match(r.t, '(?:^|\s)(?:' || a.hcue || ')\s+([0-9]{1,3})\s+(' || a.hunit || ')(?![a-z0-9])') end horizon_m
      from r cross join alt a
  ), hits as materialized (
    -- every lexicon phrase present as whole words
    select x.kind, x.term, x.value from lx x cross join r
     where x.kind in ('day', 'daypart', 'urgency', 'level', 'language', 'budget_cue', 'budget_cue_after', 'horizon_cue', 'horizon_unit')
       and r.n like '% ' || public.hyper_text_normalized(x.term) || ' %'
  ), w as (
    select (select (replace(mm.budget_m[1], ',', ''))::bigint * case when mm.budget_m[2] = 'k' then 1000 else 1 end * 100
              from m mm where mm.budget_m is not null and length(replace(mm.budget_m[1], ',', '')) <= 9) budget,
           (select min(h.value) from hits h where h.kind = 'day' having count(distinct h.value) = 1) days,
           (select min(h.value) from hits h where h.kind = 'daypart' having count(distinct h.value) = 1) daypart,
           coalesce(
             (select (mm.horizon_m[1])::int * (select max(x.value::int) from lx x where x.kind = 'horizon_unit' and x.term = mm.horizon_m[2])
                from m mm where mm.horizon_m is not null),
             (select min(h.value::int) from hits h where h.kind = 'urgency')) within_days,
           (select min(h.value)::smallint from hits h where h.kind = 'level' having count(distinct h.value) = 1) lvl,
           (select min(h.value) from hits h where h.kind = 'language' having count(distinct h.value) = 1) lang
  ), strip as (
    -- the words that stated a constraint, and the noise words around them
    select coalesce(array_agg(distinct s.w), '{}'::text[]) words
      from (
        select regexp_split_to_table(public.hyper_text_normalized(h.term), ' ') w from hits h
        union all
        select public.hyper_text_normalized(x.term) from lx x where x.kind = 'intent_noise'
        union all
        -- the amount itself ("1k" survives as a word; a bare number never does)
        select replace(mm.budget_m[1], ',', '') || coalesce(mm.budget_m[2], '') from m mm where mm.budget_m is not null
      ) s
  ), dict as materialized (
    select d.word from public.hyper_spelling_words() d
    union
    select regexp_split_to_table(x.term, ' ') from lx x
    union
    select regexp_split_to_table(x.value, ' ') from lx x where x.kind = 'concept_link'
  ), subj as (
    -- a plural is folded only into a singular the vocabulary KNOWS: an unknown
    -- singular would read as a misspelling to 231's corrector ("prelims" →
    -- "prelim" did exactly that and widened a BPSC search to every BPSC item).
    select coalesce(string_agg(case when length(c.w) >= 5 and c.w ~ 's$' and c.w !~ '(ss|us|is|ics)$'
                                         and exists (select 1 from dict d where d.word = left(c.w, -1)) then left(c.w, -1) else c.w end,
                               ' ' order by c.ord), '') q
      from public.hyper_query_plan(p_query) p
      cross join lateral unnest(p.concepts) with ordinality as c(w, ord)
      cross join strip s
     where not (c.w = any (s.words))
  )
  select s.q,
         case when x.budget between 0 and 100000000 then x.budget::int end,
         x.days, x.daypart, x.within_days, x.lvl, x.lang,
         array_remove(array[
           case when x.budget between 0 and 100000000 then 'budget' end,
           x.days, x.daypart,
           case when x.within_days is not null then 'within_days' end,
           case when x.lvl is not null then 'level' end,
           case when x.lang is not null then 'language' end], null)
    from w x cross join subj s
$$;

-- An exam's own stage word (prelims → mains is the next level, #21).
create or replace function public.hyper_exam_stage(p_title text)
returns smallint
language sql stable security definer set search_path = public as $$
  select max(l.value::int)::smallint
    from public.hyper_lexicon l
   where l.kind = 'exam_stage' and l.active
     and (' ' || public.hyper_text_normalized(p_title) || ' ') like '% ' || l.term || ' %'
$$;

-- What an item is ABOUT, for "similar", "wrong subject" and "repeat": the
-- curated terms in its text (both vocabularies, sense-aware) and its topics.
-- An exam's NAME (a `competitive_*` field term) names a whole field rather
-- than a subject, and a generic topic says nothing about one.
create or replace function public.hyper_subject_keys(p_text text, p_topics text[] default '{}'::text[])
returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct x.k order by x.k), '{}'::text[])
    from (
      select t.norm k from public.hyper_terms_in_text(p_text) t where t.domain_key not like 'competitive%'
      union all
      select replace(lower(tp), '-', ' ')
        from unnest(coalesce(p_topics, '{}'::text[])) tp
       where not exists (select 1 from public.hyper_lexicon l where l.kind = 'generic_topic' and l.active and l.term = lower(tp))
    ) x
   where x.k <> ''
$$;

-- ── 4. Round 3, as a wrapper over 231's re-ranker ───────────────────────
create or replace function public.recommend_learning_feed_hyper_r3(
  p_query text default null::text, p_vertical text default null::text, p_language text default null::text,
  p_limit integer default 12, p_offset integer default 0, p_use_tone boolean default false, p_use_behavior boolean default false)
returns table(kind text, entity_id text, title text, subtitle text, href text, score numeric, rank_reasons text[], metadata jsonb, total_count bigint)
language sql stable security definer set search_path to 'public'
as $function$
 with enabled as (
   select coalesce((select f.enabled from public.feature_flags_for_current_user('learner') f where f.key = 'enableHyperPersonalRecommendations'), false) ok
 ), me as (
   select auth.uid() uid,
          coalesce(nullif((select pr.timezone from public.profiles pr where pr.id = auth.uid()), ''), 'Asia/Kolkata') tz,
          coalesce(trim(p_query), '') = '' is_auto
 ), intent as materialized (
   select i.* from public.hyper_query_intent(p_query) i
    where (select e.ok from enabled e) and coalesce(trim(p_query), '') <> ''
 ), iv as (
   select (select i.subject_query from intent i) subject_query,
          (select i.budget_paise from intent i) budget_paise,
          (select i.days from intent i) days,
          (select i.daypart from intent i) daypart,
          (select i.within_days from intent i) within_days,
          (select i.lvl from intent i) lvl,
          (select i.lang from intent i) lang,
          coalesce((select i.stated from intent i), '{}'::text[]) stated,
          coalesce((select string_to_array(i.subject_query, ' ') from intent i where i.subject_query <> ''), '{}'::text[]) subject_words
 ), typed as materialized (
   -- 231's reading of the words as typed — always the first source.
   select h.kind, h.entity_id, h.title, h.subtitle, h.href, h.score, h.rank_reasons, h.metadata,
          0 via, null::text link_source, null::text link_target
     from public.recommend_learning_feed_hyper(p_query, p_vertical, p_language, 120, 0, p_use_tone, p_use_behavior) h
 ), subj as materialized (
   -- #1/#2: the subject without its constraint words, plurals folded.
   select h.kind, h.entity_id, h.title, h.subtitle, h.href, h.score, h.rank_reasons, h.metadata,
          1 via, null::text, null::text
     from iv cross join lateral public.recommend_learning_feed_hyper(iv.subject_query, p_vertical, p_language, 120, 0, p_use_tone, p_use_behavior) h
    where coalesce(iv.subject_query, '') <> '' and iv.subject_query is distinct from public.hyper_text_normalized(p_query)
 ), ai_links as materialized (
   -- the AI seam: concepts the free-AI layer suggested for THIS learner's query
   select null::text source, t.target
     from public.hyper_query_expansions x cross join lateral unnest(x.related) as t(target)
    where (select e.ok from enabled e) and coalesce(trim(p_query), '') <> ''
      and x.user_id = auth.uid() and x.expires_at > now() and x.query_norm = public.hyper_text_normalized(p_query)
 ), links as materialized (
   select a.source, a.target from ai_links a
   union all
   -- the staff lexicon, whenever the AI suggested nothing
   select y.source, y.target from (
     select distinct on (l.value) l.term source, l.value target
       from public.hyper_lexicon l cross join iv
      where l.kind = 'concept_link' and l.active
        and coalesce(iv.subject_query, '') <> ''
        and (' ' || iv.subject_query || ' ') like '% ' || l.term || ' %'
        and (' ' || iv.subject_query || ' ') not like '% ' || l.value || ' %'
      order by l.value, length(l.term) desc, l.term) y
    where not exists (select 1 from ai_links)
 ), linked as materialized (
   -- #2: what a curated link brings in, searched for as if typed.
   select h.kind, h.entity_id, h.title, h.subtitle, h.href, h.score, h.rank_reasons, h.metadata,
          2 via, l.source, l.target
     from links l cross join lateral public.recommend_learning_feed_hyper(l.target, p_vertical, p_language, 30, 0, false, p_use_behavior) h
 ), pooled as materialized (
   select distinct on (x.kind, x.entity_id) x.*
     from (select * from typed union all select * from subj union all select * from linked) x
    order by x.kind, x.entity_id, case when x.via = 2 then 1 else 0 end, x.score desc, x.via
 ), facts as materialized (
   select p.*,
          s.mentor_id s_mentor, s.scheduled_at s_at, s.language s_language, s.price_paise s_price, s.vertical_key s_vertical,
          cg.per_learner_paise c_price,
          coalesce(s.description, cg.description, '') descr,
          case when p.kind = 'session'
               then coalesce((select array_agg(st.topic_slug order by st.topic_slug) from public.session_topics st where st.session_id = s.id), '{}'::text[])
               else '{}'::text[] end topics,
          coalesce((p.metadata ->> 'lowRated')::boolean, false) low_rated,
          p.metadata ->> 'learningDomain' learning_domain,
          public.hyper_content_level(p.title) content_level,
          public.hyper_exam_stage(p.title) stage,
          coalesce(public.hyper_exam_stage(p.title), public.hyper_content_level(p.title)) prog_level
     from pooled p
     left join public.sessions s on p.kind = 'session' and s.id::text = p.entity_id
     left join public.campaigns cg on p.kind = 'campaign' and cg.id::text = p.entity_id
 ), keyed as materialized (
   select f.*,
          public.hyper_subject_keys(f.title || ' ' || case when f.kind = 'mentor' then coalesce(f.subtitle, '') else '' end, f.topics) keys,
          ' ' || public.hyper_text_normalized(f.title || ' ' || coalesce(f.subtitle, '') || ' ' || f.descr || ' '
                                             || replace(array_to_string(f.topics, ' '), '-', ' ')) || ' ' cov_text,
          case f.kind when 'session' then f.s_price when 'campaign' then f.c_price end price
     from facts f
 ), fb as materialized (
   select rf.entity_kind, rf.entity_id, rf.action, rf.reason, rf.created_at
     from public.recommendation_feedback rf
    where p_use_behavior and rf.user_id = auth.uid() and rf.created_at > now() - interval '180 days'
 ), fb_items as materialized (
   select f.entity_kind, f.entity_id, f.action, f.reason, f.created_at,
          coalesce(s.title, cg.title, pp.full_name, '') item_title,
          coalesce(s.price_paise, cg.per_learner_paise) item_price,
          public.hyper_subject_keys(
            coalesce(s.title, cg.title, coalesce(pp.full_name, '') || ' ' || coalesce(mp.verified_title, ''), ''),
            case when s.id is not null
                 then coalesce((select array_agg(st.topic_slug) from public.session_topics st where st.session_id = s.id), '{}'::text[])
                 else '{}'::text[] end) item_keys,
          (select d.domain_key from public.learning_domain_from_text_hyper(
             coalesce(s.vertical_key, cg.vertical_key, mp.domain, '') || ' ' || coalesce(s.title, cg.title, mp.verified_title, '')) d) item_domain,
          public.learning_text_normalized(coalesce(s.title, cg.title, '')) norm_title
     from fb f
     left join public.sessions s on f.entity_kind = 'session' and s.id::text = f.entity_id
     left join public.campaigns cg on f.entity_kind = 'campaign' and cg.id::text = f.entity_id
     left join public.mentor_profiles mp on f.entity_kind = 'mentor' and mp.user_id::text = f.entity_id
     left join public.profiles pp on f.entity_kind = 'mentor' and pp.id::text = f.entity_id
 ), focus as (
   select c.domain_key from public.hyper_learning_context_for_user(auth.uid()) c limit 1
 ), completed as materialized (
   -- #9/#21: a finished class the learner attended (or marked complete).
   select s.id, s.title, s.vertical_key,
          coalesce(public.hyper_exam_stage(s.title), public.hyper_content_level(s.title), 1) lvl,
          public.hyper_exam_stage(s.title) stage,
          public.hyper_subject_keys(s.title, coalesce((select array_agg(st.topic_slug) from public.session_topics st where st.session_id = s.id), '{}'::text[])) keys
     from public.sessions s
    where (select e.ok from enabled e)
      and s.status = 'completed'
      and (exists (select 1 from public.session_participants sp where sp.session_id = s.id and sp.user_id = auth.uid() and sp.attended)
           or exists (select 1 from fb where fb.entity_kind = 'session' and fb.entity_id = s.id::text and fb.action = 'complete'))
 ), goal as materialized (
   -- #3/#57: on an automatic shelf only, the learner's own goal (word by
   -- word) and area of study (as a phrase). Numbers, noise words, level
   -- words and an exam's name say nothing specific.
   select coalesce(array_agg(distinct g.c order by g.c), '{}'::text[]) concepts
     from (
       select c.w c
         from public.learner_profiles lp
         cross join lateral public.hyper_query_plan(coalesce(lp.goal, '')) p
         cross join lateral unnest(p.concepts) as c(w)
        where lp.user_id = auth.uid() and (select m.is_auto from me m)
       union all
       select public.hyper_text_normalized(lp.area_of_study)
         from public.learner_profiles lp
        where lp.user_id = auth.uid() and (select m.is_auto from me m) and coalesce(trim(lp.area_of_study), '') <> ''
     ) g
    where g.c !~ '[0-9]' and length(g.c) >= 2
      and not exists (select 1 from public.hyper_lexicon l where l.active and l.kind in ('goal_noise', 'level') and l.term = g.c)
      and not exists (select 1 from public.hyper_terms_in_text(g.c) t where t.domain_key like 'competitive%' and t.norm = g.c)
 ), scored as (
   select k.*,
     -- typed constraints (#1, #11, #12, #30) — explicit words only, intent-tone flag
     case when not p_use_tone or iv.budget_paise is null or k.price is null then 0
          -- a stated budget is all but a hard limit: what exceeds it sinks below what fits
          when k.price <= iv.budget_paise then 12 else -60 end budget_adj,
     case when not p_use_tone or k.kind <> 'session' or k.s_at is null or (iv.days is null and iv.daypart is null) then 0
          when (iv.days is null
                or (iv.days = 'weekend' and extract(isodow from (k.s_at at time zone me.tz)) in (6, 7))
                or (iv.days = 'weekday' and extract(isodow from (k.s_at at time zone me.tz)) between 1 and 5))
           and (iv.daypart is null
                or (iv.daypart = 'morning' and extract(hour from (k.s_at at time zone me.tz)) between 5 and 11)
                or (iv.daypart = 'afternoon' and extract(hour from (k.s_at at time zone me.tz)) between 12 and 16)
                or (iv.daypart = 'evening' and extract(hour from (k.s_at at time zone me.tz)) between 17 and 22))
          then 12 else -12 end sched_adj,
     case when not p_use_tone or iv.within_days is null or k.kind <> 'session' or k.s_at is null then 0
          when k.s_at <= now() + make_interval(days => iv.within_days) then 6 else -6 end within_adj,
     case when not p_use_tone or iv.lvl is null or k.content_level is null then 0
          when k.content_level = iv.lvl then 8
          when abs(k.content_level - iv.lvl) >= 2 then -15 else 0 end level_adj,
     case when not p_use_tone or iv.lang is null or p_language is not null or k.kind <> 'session' then 0
          when k.s_language = iv.lang then 8 else 0 end lang_adj,
     -- which words of the subject the item covers (for a subject-only match)
     public.hyper_concept_hits(k.cov_text, iv.subject_words) subj_hits,
     -- "wrong subject" (#6): the dismissed item's subject, unless now searched for by name
     exists (select 1 from fb_items d
              where d.action = 'dismiss' and d.reason = 'wrong_subject' and d.item_keys && k.keys
                and not exists (select 1 from unnest(d.item_keys) as dk(key)
                                 where dk.key = any (k.keys)
                                   and (' ' || coalesce(iv.subject_query, public.hyper_text_normalized(p_query), '') || ' ') like '% ' || dk.key || ' %')) wrong_subject,
     -- "too expensive" (#7): the same subject stays; cheaper classes in it are preferred
     case when k.price is null then 0
          when exists (select 1 from fb_items d where d.action = 'dismiss' and d.reason = 'too_expensive' and d.item_keys && k.keys
                         and d.item_price is not null and k.price >= d.item_price) then -30
          when exists (select 1 from fb_items d where d.action = 'dismiss' and d.reason = 'too_expensive' and d.item_keys && k.keys
                         and d.item_price is not null and k.price < d.item_price) then 10
          else 0 end cheaper_adj,
     -- 230 lowers a field by 25 for ANY dismissal of an off-focus item; "too
     -- expensive" is not a verdict on the field, so that is given back.
     case when k.learning_domain is not null
           and exists (select 1 from fb_items d where d.action = 'dismiss' and d.reason = 'too_expensive'
                         and d.item_domain = k.learning_domain and d.item_domain is distinct from (select fo.domain_key from focus fo))
           and not exists (select 1 from fb_items d where d.action = 'dismiss' and coalesce(d.reason, '') <> 'too_expensive'
                             and d.item_domain = k.learning_domain and d.item_domain is distinct from (select fo.domain_key from focus fo))
           and not exists (select 1 from fb_items d where d.action = 'dismiss' and k.kind in ('session', 'campaign')
                             and d.norm_title <> '' and d.norm_title = public.learning_text_normalized(k.title))
          then 25 else 0 end te_refund,
     -- #19: engagement generalises to the same subject; what is already saved steps back
     -- (a completion is a progression signal, handled below — not a 'more like this')
     (select count(distinct (e.entity_kind, e.entity_id)) from fb_items e
       where e.action in ('save', 'join') and not (e.entity_kind = k.kind and e.entity_id = k.entity_id)
         and e.item_keys && k.keys) similar_n,
     (select e.item_title || ', which you ' || case e.action when 'save' then 'saved' else 'joined' end
        from fb_items e
       where e.action in ('save', 'join') and not (e.entity_kind = k.kind and e.entity_id = k.entity_id)
         and e.item_keys && k.keys and e.item_title <> ''
       order by e.created_at desc, e.item_title limit 1) similar_to,
     (select count(*) from fb_items e where e.action in ('save', 'join', 'complete') and e.entity_kind = k.kind and e.entity_id = k.entity_id) self_positive,
     (select case e.action when 'save' then 'you saved this earlier' when 'join' then 'you joined this earlier' else 'you completed this earlier' end
        from fb_items e where e.action in ('save', 'join', 'complete') and e.entity_kind = k.kind and e.entity_id = k.entity_id
       order by e.created_at desc limit 1) self_note,
     -- #9/#21: progression from what the learner completed
     exists (select 1 from completed c
              where k.kind = 'session' and c.keys && k.keys and k.prog_level is not null and k.prog_level <= c.lvl) is_repeat,
     (select c.title from completed c
       where k.kind = 'session'
         and ((c.keys && k.keys and k.prog_level = c.lvl + 1)
              or (c.stage is not null and k.stage = c.stage + 1 and c.vertical_key = k.s_vertical))
       order by c.title limit 1) next_after,
     -- #3/#57: the learner's goal on an automatic shelf
     case when (select m.is_auto from me m) then public.hyper_concept_hits(k.cov_text, (select g.concepts from goal g)) else '{}'::text[] end goal_hits
   from keyed k cross join iv cross join me
 ), adjusted as (
   select s.*,
     s.score
       + s.budget_adj + s.sched_adj + s.within_adj + s.level_adj + s.lang_adj
       + s.cheaper_adj + s.te_refund
       + least(15, 5 * s.similar_n)
       - case when s.self_positive > 0 then least(12, s.self_positive * 3) + 20 else 0 end
       - case when s.is_repeat then 20 else 0 end
       + case when s.next_after is not null then 15 else 0 end
       + least(12, 6 * cardinality(s.goal_hits))
     as adj_score
   from scored s
 ), trusted as (
   select a.*,
     -- #37: a self-description is not evidence, however often it is repeated.
     -- In an explicit search, a partner CARD found only through the partner's
     -- own description fills a gap only: it is not shown when something that
     -- is not self-claimed answers the query's field. (A class on a subject its
     -- partner is not verified in keeps 231's demotion; it stays findable.)
     ((not (select m.is_auto from me m))
       and a.kind = 'mentor' and a.rank_reasons && array['matches the Learning Partner''s description', 'matches the Learning Partner''s profile']) self_claim,
     (select d.domain_key from public.learning_domain_from_text_hyper(coalesce(nullif((select v.subject_query from iv v), ''), p_query)) d) query_field
   from adjusted a
 ), reasoned as (
   select a.*,
     bool_or(not a.self_claim and a.learning_domain is not distinct from a.query_field and a.query_field is not null) over () verified_answer,
     -- #12: a stated budget filters when it can — five priced items within it
     -- fill a screen — and only ranks when it cannot (#65: never an empty page).
     (a.budget_adj < 0) over_budget,
     count(*) filter (where a.budget_adj > 0) over () within_budget_n,
     array(select r.reason from unnest(a.rank_reasons) with ordinality as r(reason, ord)
            where not (a.via = 2 and (r.reason = any (array['matches your words in the title', 'taught by the Learning Partner you named',
                         'matches your search words', 'the Learning Partner you named has taken this group',
                         'shares topics with your searches or profile', 'their verified profile matches your words',
                         'matches the Learning Partner''s name', 'matches the Learning Partner''s description',
                         'matches the Learning Partner''s profile', 'teaches topics connected to your interests'])
                                      or r.reason like 'matches your search words: %' or r.reason like 'Related next step: %'))
              and not (a.via = 1 and r.reason = any (array['matches your words in the title', 'taught by the Learning Partner you named',
                         'matches your search words', 'the Learning Partner you named has taken this group',
                         'their verified profile matches your words', 'matches the Learning Partner''s name',
                         'matches the Learning Partner''s description', 'matches the Learning Partner''s profile']))
            order by r.ord)
     || array_remove(array[
          case when a.via = 1 and cardinality(a.subj_hits) > 0
                    and not exists (select 1 from unnest(a.rank_reasons) as x(reason) where x.reason like 'matches your search words: %')
               then 'matches your search words: ' || array_to_string(a.subj_hits, ', ') end,
          case when a.via = 2 and a.link_source is null then 'related to your search: ' || a.link_target
               when a.via = 2 then 'related to your search for ' || a.link_source || ': ' || a.link_target end,
          case when a.budget_adj > 0 then 'within the ₹' || ((select v.budget_paise from iv v) / 100)::text || ' you mentioned' end,
          case when a.sched_adj > 0 then
            case when (select v.days from iv v) is not null and (select v.daypart from iv v) is not null
                   then 'on a ' || (select v.days from iv v) || ' ' || (select v.daypart from iv v) || ', as you asked'
                 when (select v.days from iv v) is not null then 'on a ' || (select v.days from iv v) || ', as you asked'
                 else 'in the ' || (select v.daypart from iv v) || ', as you asked' end end,
          case when a.within_adj > 0 then 'starts within the ' || (select v.within_days from iv v)::text || ' days you mentioned' end,
          case when a.level_adj > 0 then case a.content_level when 1 then 'beginner level, as you asked' when 2 then 'intermediate, as you asked' else 'advanced, as you asked' end end,
          case when a.lang_adj > 0 then case (select v.lang from iv v) when 'hi' then 'in Hindi, as you asked' when 'bn' then 'in Bengali, as you asked' else 'in English, as you asked' end end,
          case when a.cheaper_adj > 0 then 'cheaper than a class you marked too expensive' end,
          case when a.similar_n > 0 and a.similar_to is not null then 'similar to ' || a.similar_to end,
          a.self_note,
          case when a.next_after is not null then 'next step after ' || a.next_after || ', which you completed' end,
          case when cardinality(a.goal_hits) > 0 then 'matches your goal: ' || array_to_string(a.goal_hits, ', ') end
        ], null) reasons_out
   from trusted a
 ), windowed as (
   select r.*,
          row_number() over (partition by r.kind, coalesce(r.s_mentor::text, r.entity_id),
                                          case when r.kind = 'session' then public.learning_text_normalized(r.title) else r.entity_id end
                             order by r.adj_score desc, r.s_at nulls last, r.entity_id) rn
     from reasoned r
 )
 select w.kind, w.entity_id, w.title, w.subtitle, w.href, w.adj_score, w.reasons_out,
        w.metadata || jsonb_strip_nulls(jsonb_build_object(
          'conceptLink', case when w.via = 2 then coalesce(w.link_source, 'AI') || ' → ' || w.link_target end,
          'statedIntent', case when cardinality((select v.stated from iv v)) > 0 then to_jsonb((select v.stated from iv v)) end,
          'budgetPaise', (select v.budget_paise from iv v),
          'subjectQuery', case when (select v.subject_query from iv v) is distinct from public.hyper_text_normalized(p_query) then (select v.subject_query from iv v) end)),
        count(*) over ()
   from windowed w
  where w.rn = 1
    -- #6: "wrong subject" — gone from every search that does not name it
    and not w.wrong_subject
    and not (w.self_claim and w.verified_answer)
    and not (w.over_budget and w.within_budget_n >= 5)
    -- a partner card is linked to a concept only by what is VERIFIED about it
    and not (w.via = 2 and w.kind = 'mentor' and w.cov_text not like '% ' || public.hyper_text_normalized(w.link_target) || '%')
  order by w.low_rated, w.adj_score desc, w.title, w.entity_id
  limit greatest(1, least(coalesce(p_limit, 12), 120)) offset greatest(0, coalesce(p_offset, 0));
$function$;

-- ── 5. Re-point the two hyper entry points at round 3 (exact anchors) ───
-- Single-line anchors, each required to occur exactly once in the LIVE body;
-- afterwards each body must be exactly the old body plus these edits.
do $$
declare
  v_sig regprocedure;
  v_src text;
  v_def text;
  v_new text;
  a_call constant text := 'public.recommend_learning_feed_hyper(';
  b_call constant text := 'public.recommend_learning_feed_hyper_r3(';
  -- _strict only: the first four automatic suggestions include the best
  -- learning group in the field, when one is eligible (#3, #57).
  a_from constant text := ' from eligible e';
  b_from constant text := ' from (select e0.*,'
    || ' row_number() over (order by e0.low_rated, e0.score desc, e0.title, e0.entity_id) rn,'
    || ' row_number() over (partition by e0.kind order by e0.low_rated, e0.score desc, e0.title, e0.entity_id) kind_rn'
    || ' from eligible e0) e';
  a_order constant text := ' order by e.low_rated, e.score desc, e.title, e.entity_id';
  b_order constant text := ' order by case when e.kind = ''campaign'' and e.kind_rn = 1 and not e.low_rated then least(e.rn, 3.5) else e.rn end, e.rn';
begin
  -- _strict
  v_sig := 'public.recommend_learning_feed_strict(text,text,text,integer,integer,boolean,boolean)'::regprocedure;
  select p.prosrc into v_src from pg_proc p where p.oid = v_sig;
  if (length(v_src) - length(replace(v_src, a_call, ''))) / length(a_call) <> 1
     or (length(v_src) - length(replace(v_src, a_from, ''))) / length(a_from) <> 1
     or (length(v_src) - length(replace(v_src, a_order, ''))) / length(a_order) <> 1 then
    raise exception '239: an anchor does not occur exactly once in recommend_learning_feed_strict';
  end if;
  v_def := pg_get_functiondef(v_sig);
  v_new := replace(replace(replace(v_src, a_call, b_call), a_from, b_from), a_order, b_order);
  execute replace(replace(replace(v_def, a_call, b_call), a_from, b_from), a_order, b_order);
  if (select p.prosrc from pg_proc p where p.oid = v_sig) is distinct from v_new then
    raise exception '239: recommend_learning_feed_strict is not exactly the old body plus the round-3 edits';
  end if;

  -- _explore_hyper
  v_sig := 'public.recommend_learning_feed_explore_hyper(text,text,text,integer,integer,boolean,boolean)'::regprocedure;
  select p.prosrc into v_src from pg_proc p where p.oid = v_sig;
  if (length(v_src) - length(replace(v_src, a_call, ''))) / length(a_call) <> 1 then
    raise exception '239: the hyper call does not occur exactly once in recommend_learning_feed_explore_hyper';
  end if;
  v_def := pg_get_functiondef(v_sig);
  v_new := replace(v_src, a_call, b_call);
  execute replace(v_def, a_call, b_call);
  if (select p.prosrc from pg_proc p where p.oid = v_sig) is distinct from v_new then
    raise exception '239: recommend_learning_feed_explore_hyper is not exactly the old body plus the round-3 re-point';
  end if;
end $$;

-- ── 6. Grants ────────────────────────────────────────────────────────────
-- `revoke … from public` alone does not remove Supabase's default grants to
-- anon/authenticated (225), so each role is named. A signed-in learner calls
-- the feedback RPC; staff call the two lexicon RPCs (require_scope inside).
revoke all on function public.record_recommendation_feedback_detail(text, text, text, text, integer, text, text) from public, anon, authenticated;
grant execute on function public.record_recommendation_feedback_detail(text, text, text, text, integer, text, text) to authenticated, service_role;
revoke all on function public.admin_upsert_hyper_lexicon(text, text, text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.admin_upsert_hyper_lexicon(text, text, text, text, boolean, text) to authenticated, service_role;
revoke all on function public.admin_delete_hyper_lexicon(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_delete_hyper_lexicon(uuid, text) to authenticated, service_role;
revoke all on function public.remember_query_expansion(text, text[], text) from public, anon, authenticated;
grant execute on function public.remember_query_expansion(text, text[], text) to authenticated, service_role;
revoke all on function public.hyper_lexicon_alternation(text) from public, anon, authenticated;
revoke all on function public.hyper_query_intent(text) from public, anon, authenticated;
revoke all on function public.hyper_exam_stage(text) from public, anon, authenticated;
revoke all on function public.hyper_subject_keys(text, text[]) from public, anon, authenticated;
revoke all on function public.recommend_learning_feed_hyper_r3(text, text, text, integer, integer, boolean, boolean) from public, anon, authenticated;
grant execute on function public.hyper_lexicon_alternation(text) to service_role;
grant execute on function public.hyper_query_intent(text) to service_role;
grant execute on function public.hyper_exam_stage(text) to service_role;
grant execute on function public.hyper_subject_keys(text, text[]) to service_role;
grant execute on function public.recommend_learning_feed_hyper_r3(text, text, text, integer, integer, boolean, boolean) to service_role;

-- ── 7. In-chain assertions: applying proves nothing about a body ─────────
do $$
declare
  r record;
  v_src text;
  v_i record;
  v_keys text[];
  v_ok boolean;
begin
  -- (a) The classic path, 231's re-ranker and 093's feedback writer are
  --     byte-identical; the classic vocabulary, edges and synonyms have not moved.
  for r in select * from m239_untouched loop
    select p.prosrc into v_src from pg_proc p where p.oid = r.sig::regprocedure;
    if v_src is distinct from r.src then
      raise exception '239: % changed, and it must not', r.sig;
    end if;
  end loop;
  if (select coalesce(string_agg(term || '|' || domain_key || '|' || level || '|' || active, ',' order by term), '') from public.learning_domain_terms)
        is distinct from (select b.terms_digest from m239_vocab_before b)
     or (select coalesce(string_agg(source_term || '|' || target_term || '|' || weight || '|' || active, ',' order by source_term, target_term), '') from public.learning_affinity_edges)
        is distinct from (select b.edges_digest from m239_vocab_before b)
     or (select coalesce(string_agg(term || '|' || canonical, ',' order by term), '') from public.search_synonyms)
        is distinct from (select b.synonyms_digest from m239_vocab_before b) then
    raise exception '239: a classic vocabulary table changed - the classic path would move';
  end if;

  -- (b) The two entry points now call round 3, and nothing else does.
  for r in select * from m239_entry_before loop
    select p.prosrc into v_src from pg_proc p where p.oid = r.sig::regprocedure;
    if position('recommend_learning_feed_hyper_r3(' in v_src) = 0 or position('recommend_learning_feed_hyper(' in v_src) > 0 then
      raise exception '239: % does not call round 3', r.sig;
    end if;
  end loop;

  -- (c) The intent reader does what it says on the owner's own sentences.
  select * into v_i from public.hyper_query_intent('Advanced Python interview preparation in Hindi, weekends, under ₹500');
  if v_i.subject_query is distinct from 'python interview' or v_i.budget_paise is distinct from 50000 or v_i.days is distinct from 'weekend'
     or v_i.lvl is distinct from 3::smallint or v_i.lang is distinct from 'hi' then
    raise exception '239: intent of the owner''s #1 sentence is wrong: % % % % %', v_i.subject_query, v_i.budget_paise, v_i.days, v_i.lvl, v_i.lang;
  end if;
  select * into v_i from public.hyper_query_intent('Interview in 3 weeks, weak in graphs and DP, can study evenings');
  if v_i.within_days is distinct from 21 or v_i.daypart is distinct from 'evening' or v_i.subject_query is distinct from 'interview graph dp' then
    raise exception '239: intent of the owner''s #30 sentence is wrong: % % %', v_i.within_days, v_i.daypart, v_i.subject_query;
  end if;
  select * into v_i from public.hyper_query_intent('sql case interviews');
  if v_i.subject_query is distinct from 'sql case interview' or cardinality(v_i.stated) <> 0 then
    raise exception '239: a constraint-free query was read as a constraint: % %', v_i.subject_query, v_i.stated;
  end if;
  select * into v_i from public.hyper_query_intent('python under 1k');
  if v_i.budget_paise is distinct from 100000 or v_i.subject_query is distinct from 'python' then
    raise exception '239: "under 1k" is not a 1,000-rupee budget: % %', v_i.budget_paise, v_i.subject_query;
  end if;
  select * into v_i from public.hyper_query_intent('within 3 weeks');
  if v_i.budget_paise is not null or v_i.within_days is distinct from 21 then
    raise exception '239: "within 3 weeks" was read as a budget';
  end if;
  select * into v_i from public.hyper_query_intent('CUET Hindi language paper');
  if v_i.lang is not null or position('hindi' in v_i.subject_query) = 0 then
    raise exception '239: a subject named Hindi was read as a medium';
  end if;
  if not exists (select 1 from public.hyper_lexicon l where l.kind = 'concept_link' and l.term = 'case interview' and l.value = 'product analytics') then
    raise exception '239: the concept links were not seeded';
  end if;

  -- (d) Stages and subject keys.
  if public.hyper_exam_stage('BPSC Mains Answer Writing Practice') is distinct from 2::smallint
     or public.hyper_exam_stage('BPSC Prelims Polity Crash Course') is distinct from 1::smallint
     or public.hyper_exam_stage('SQL Basics') is not null then
    raise exception '239: exam stages are wrong';
  end if;
  v_keys := public.hyper_subject_keys('Core Java Interview Questions', array['java', 'interview-preparation']);
  if v_keys is distinct from array['java'] then
    raise exception '239: subject keys of a Java class are wrong: %', v_keys;
  end if;
  v_keys := public.hyper_subject_keys('BPSC Prelims Polity Foundation', array['polity']);
  if v_keys is distinct from array['polity'] then
    raise exception '239: an exam name must not be a subject key: %', v_keys;
  end if;

  -- (e) The reason column refuses a reason on anything but a dismissal, and
  --     the lexicon refuses a malformed row.
  v_ok := false;
  begin
    insert into public.recommendation_feedback (user_id, entity_kind, entity_id, action, reason)
    select p.id, 'session', 'x', 'open', 'too_expensive' from public.profiles p limit 1;
  exception when check_violation then
    v_ok := true;
  end;
  if not v_ok and exists (select 1 from public.profiles) then
    raise exception '239: a reason was accepted on a non-dismiss feedback row';
  end if;
  v_ok := false;
  begin
    insert into public.hyper_lexicon (kind, term, value) values ('day', 'caturday', 'someday');
  exception when check_violation then
    v_ok := true;
  end;
  if not v_ok then
    raise exception '239: the lexicon accepted a day word that maps to no day';
  end if;

  -- (f) Every new or re-pointed function runs (signed out: the hyper flag is
  --     off, so the feeds return nothing — but each body executes).
  if public.remember_query_expansion('sql case interviews', array['product analytics'], 'test') then
    raise exception '239: a signed-out caller stored a query expansion';
  end if;
  if public.record_recommendation_feedback_detail('session', 'x', 'dismiss', 'wrong_subject', 3, 'for_you', null) then
    raise exception '239: a signed-out caller recorded feedback';
  end if;
  perform * from public.recommend_learning_feed_hyper_r3('Advanced Python interview preparation in Hindi, weekends, under ₹500', null, null, 10, 0, true, true);
  perform * from public.recommend_learning_feed_hyper_r3(null, null, null, 10, 0, true, true);
  perform * from public.recommend_learning_feed_strict(null, null, null, 10, 0, true, true);
  perform * from public.recommend_learning_feed_explore_hyper('sql case interviews', null, null, 10, 0, true, true);
  perform * from public.recommend_learning_feed_explore('python', null, null, 10, 0, false, false);
exception when others then
  raise exception '239 in-chain check failed: % (%)', sqlerrm, sqlstate;
end $$;

drop table m239_untouched;
drop table m239_vocab_before;
drop table m239_entry_before;
