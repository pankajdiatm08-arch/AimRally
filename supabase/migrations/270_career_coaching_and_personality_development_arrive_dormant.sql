-- ═══════════════════════════════════════════════════════════════════════
--  270 — CAREER COACHING AND PERSONALITY DEVELOPMENT ARRIVE DORMANT
-- ═══════════════════════════════════════════════════════════════════════
--  The owner, 11 Oct 2026: "add more different personas for diverse search
--  and discover experience" — then "add career coach, personality
--  developer, gym trainer and students seeking those also". The people are
--  demo data (`scripts/seed-diverse-personas.mjs`); the two TRACKS they teach
--  in did not exist, so they are created here, and they ship OFF.
--
--    career_coaching          "Career coaching"          category career
--    personality_development  "Personality development"  category career
--    gym                      "Fitness Training"         unchanged (003, wellness, dormant)
--
--  ⚠️  OFF MEANS ABSENT, NOT HIDDEN (CLAUDE.md). `enabled = false` is the
--      whole switch: the RLS policy `verticals_enabled_read` (006) keeps the
--      rows out of the payload `getConfig()` builds for anybody who is not an
--      admin, every search function joins `verticals ... and v.enabled`, a
--      pool in a dormant track is refused by `trg_campaign_vertical_enabled`,
--      and a partner whose only credentials are dormant is dropped from search
--      by `partner_verified_only_in_dormant_tracks` (231). An admin turns a
--      track on with `admin_set_flag('vertical', key, true, reason)` — audited
--      to flag_audit and audit_log — and off again the same way. No deploy.
--      Neither row carries `requiresFeatureFlag`, so that one switch is all.
--      (These are verticals, not feature flags: `rollout` and its derived
--      `enabled` (125, 178) do not apply to this table.)
--
--  ⚠️  A NEW CATEGORY, `career`, BECAUSE EVERY EXISTING ONE MISREPRESENTS
--      THESE TRACKS. Read before reusing one:
--
--        · exam / tech / research — plainly not what these are.
--        · vocational — renders as "Skilled trades" on the landing field
--          choice, lists the track on /vocational beside solar installers,
--          and draws a wrench.
--        · wellness — renders as "Health and wellbeing" with a dumbbell, and
--          src/lib/advisory/applicability.ts says outright that a wellness
--          partner "has no standing on somebody's career" — the opposite of a
--          career coach.
--
--      Every reader of `verticals.category` was checked, and each decision is
--      stated rather than left to fall through:
--
--        · `verticals_category_check` (067)             widened here
--        · Vertical / VerticalCategory types (flags.ts, types.ts, rows.ts),
--          the landing field choice (fieldChoice.ts), the landing search
--          example (app/page.tsx), the search filter's group labels
--          (app/search/page.tsx), DomainArtwork's family, icon and hue
--          (+ globals.css)                                handled in the app
--        · `partner_takes_advisory` (152) and ADVISORY_CATEGORIES
--                                                         NOT widened — fails
--          closed. Whether career partners take advisory requests is the
--          owner's call when a track goes live, and 152 does not check
--          `enabled`, so widening it now would let a crafted advisory request
--          reach a partner in a track that is switched off.
--        · `landing_settings.featured_category` (262) and
--          `onboarding_questions.applies_category` (102)  NOT widened. Both are
--          admin settings for a field that is live; no career track is. The
--          readers already treat an unknown category as "none", and the
--          migration that switches a career track on can widen them.
--
--  ⚠️  THE LEXICON (098's `learning_domain_terms`) GAINS FOURTEEN TERMS so the
--      tracks classify and search the moment they are switched on:
--
--        career_coaching          career coaching, career coach, career
--                                 counselling, career guidance, resume writing
--        personality_development  personality development, soft skills,
--                                 communication skills, interview confidence
--        wellness (gym, 003)      gym, fitness trainer, fitness training,
--                                 personal trainer, strength training
--
--      `learning_domain_from_vertical` reads a track's own key as words, so
--      `career_coaching`, `personality_development` and `gym` now each resolve
--      to a field. Multi-word on purpose (098: "must not infer a cross-career
--      jump merely because two titles share generic words such as
--      'interview'"). Two candidates were DROPPED after a scan of the shipped
--      dataset and the eval fixtures: "campus placement" (a Durgapur cohort and
--      an eval Python class carry it, and would have moved field) and
--      "public speaking" (an eval topic). Proof 4 below asserts that no
--      existing class, pool, partner or learner changes field.
--
--  ⚠️  ONE PRE-EXISTING GAP THIS WOULD HAVE OPENED, CLOSED IN THE SAME CHANGE.
--      Partner Home (`mentor_opportunity_feed`, on by default through
--      `enablePersonalizedPartnerHome`) offers a partner every open pool whose
--      words classify into the partner's verified field — and never asked
--      whether the pool's TRACK is live. Until now a dormant-track pool could
--      not classify into anybody's field; with the lexicon above, a career
--      coach would be offered a career-coaching pool in a track that is
--      switched off. Both bodies (`_hyper`, `_pre230`) gain ONE line in their
--      pool branch, through 269's anchored edit. Their learner-intent branch is
--      unchanged: a learner's typed need names no track.
--
--  WHAT 270 DELIBERATELY DOES NOT CHANGE: any other function, policy,
--  trigger or grant. Proof 1 asserts every other function body is
--  byte-identical.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 0. What was live before anything changes ──────────────────────────────
create temp table m270_functions as
select p.oid::regprocedure::text sig, p.prosrc src
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname not in ('mentor_opportunity_feed_hyper', 'mentor_opportunity_feed_pre230');

-- Every existing thing's field, read the way 098's classifier reads it.
create temp table m270_fields as
select 'session:' || s.id::text item,
       (select d.domain_key from public.learning_domain_from_text(
          coalesce(s.vertical_key, '') || ' ' || s.title || ' ' || coalesce(s.description, '')) d) domain_key
  from public.sessions s
union all
select 'campaign:' || c.id::text,
       (select d.domain_key from public.learning_domain_from_text(
          coalesce(c.vertical_key, '') || ' ' || c.title || ' ' || coalesce(c.description, '')) d)
  from public.campaigns c
union all
select 'partner:' || m.user_id::text,
       (select d.domain_key from public.learning_domain_from_text(
          coalesce(m.domain, '') || ' ' || coalesce(m.verified_title, '') || ' ' || coalesce(m.bio, '')) d)
  from public.mentor_profiles m
union all
-- The learner's own words are what `strict_learning_context_for_user` reads.
select 'learner:' || lp.user_id::text,
       (select d.domain_key from public.learning_domain_from_text(
          coalesce(lp.background, '') || ' ' || coalesce(lp.goal, '')) d)
  from public.learner_profiles lp
union all
select 'track:' || v.key,
       (select d.domain_key from public.learning_domain_from_vertical(v.key) d)
  from public.verticals v;

-- ── 1. The category ────────────────────────────────────────────────────────
alter table public.verticals drop constraint if exists verticals_category_check;
alter table public.verticals add constraint verticals_category_check
  check (category in ('exam', 'tech', 'wellness', 'research', 'vocational', 'career'));

-- ── 2. The two tracks, dormant ─────────────────────────────────────────────
-- `do nothing` rather than `do update`: a row an admin has already switched
-- on must never be switched off by a re-run. Proof 2 checks the shape, so a
-- pre-existing row that differs fails loudly instead of being trusted.
insert into public.verticals (key, label, category, enabled, sort_order, config) values
  ('career_coaching',         'Career coaching',         'career', false, 150, '{}'::jsonb),
  ('personality_development', 'Personality development', 'career', false, 160, '{}'::jsonb)
on conflict (key) do nothing;

-- ── 3. The lexicon ─────────────────────────────────────────────────────────
insert into public.learning_domain_terms (term, domain_key, level) values
  ('career coaching',         'career_coaching',         1),
  ('career coach',            'career_coaching',         1),
  ('career counselling',      'career_coaching',         1),
  ('career guidance',         'career_coaching',         1),
  ('resume writing',          'career_coaching',         2),
  ('personality development', 'personality_development', 1),
  ('soft skills',             'personality_development', 1),
  ('communication skills',    'personality_development', 1),
  ('interview confidence',    'personality_development', 2),
  ('gym',                     'wellness',                1),
  ('fitness trainer',         'wellness',                1),
  ('fitness training',        'wellness',                1),
  ('personal trainer',        'wellness',                1),
  ('strength training',       'wellness',                2)
on conflict (term) do nothing;

-- ── 4. Partner Home offers no pool in a switched-off track ─────────────────
-- 269's helper: refuses unless the anchor occurs exactly once and the result
-- is exactly the old body plus the edit.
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
    raise exception '270: the anchor "%" occurs % times in %, not once', left(p_old, 70), v_count, p_fn;
  end if;
  execute replace(pg_get_functiondef(v_oid), p_old, p_new);
  if (select p.prosrc from pg_proc p where p.oid = v_oid) is distinct from replace(v_src, p_old, p_new) then
    raise exception '270: % is not exactly its old body plus the edit', p_fn;
  end if;
end;
$f$;

do $$
begin
  perform pg_temp.anchored_edit('mentor_opportunity_feed_hyper',
$a$where me.home_on and c.status in ('gathering_learners', 'open_to_mentors') and c.expires_at > now() and c.visibility = 'public'$a$,
$a$where me.home_on and c.status in ('gathering_learners', 'open_to_mentors') and c.expires_at > now() and c.visibility = 'public'
    -- 270: a pool in a switched-off track is not offered (dormant tracks are absent).
    and exists (select 1 from public.verticals v where v.key = c.vertical_key and v.enabled)$a$);

  perform pg_temp.anchored_edit('mentor_opportunity_feed_pre230',
$a$where me.home_on and c.status in('gathering_learners','open_to_mentors') and c.expires_at>now() and c.visibility='public'$a$,
$a$where me.home_on and c.status in('gathering_learners','open_to_mentors') and c.expires_at>now() and c.visibility='public'
    -- 270: a pool in a switched-off track is not offered (dormant tracks are absent).
    and exists (select 1 from public.verticals v where v.key = c.vertical_key and v.enabled)$a$);
end $$;
-- `create or replace` (inside anchored_edit) keeps both functions' own grants.

-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 1 · ONLY THE TWO FEED BODIES CHANGED — no fixture, never skipped
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  r record;
  v_src text;
  v_fn  text;
begin
  for r in select * from m270_functions loop
    select p.prosrc into v_src from pg_proc p where p.oid = r.sig::regprocedure;
    if v_src is distinct from r.src then
      raise exception '270: % changed, and 270 changes only the two partner-feed bodies', r.sig;
    end if;
  end loop;
  if (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace
        and p.proname not in ('mentor_opportunity_feed_hyper', 'mentor_opportunity_feed_pre230'))
     <> (select count(*) from m270_functions) then
    raise exception '270: the set of public functions changed';
  end if;

  foreach v_fn in array array['mentor_opportunity_feed_hyper', 'mentor_opportunity_feed_pre230'] loop
    select p.prosrc into v_src from pg_proc p where p.proname = v_fn and p.pronamespace = 'public'::regnamespace;
    if (length(v_src) - length(replace(v_src, '-- 270: a pool in a switched-off track', ''))) / length('-- 270: a pool in a switched-off track') <> 1 then
      raise exception '270: % does not carry the dormant-track line exactly once', v_fn;
    end if;
  end loop;

  -- Callable with no session: plpgsql-style traps surface only on execution.
  perform * from public.mentor_opportunity_feed_hyper(20, 0);
  perform * from public.mentor_opportunity_feed_pre230(20, 0);
  perform * from public.mentor_opportunity_feed(20, 0);
exception when others then
  if sqlerrm like '270:%' then raise; end if;
  raise exception '270 in-chain check failed: % (%)', sqlerrm, sqlstate;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 2 · THE TRACKS EXIST, ARE DORMANT, AND THE CATEGORY IS REAL
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v record;
  v_refused boolean := false;
begin
  for v in
    select * from (values
      ('career_coaching',         'Career coaching',         'career'),
      ('personality_development', 'Personality development', 'career'),
      ('gym',                     'Fitness Training',        'wellness')
    ) as t(key, label, category)
  loop
    if not exists (select 1 from public.verticals x where x.key = v.key) then
      raise exception '270: the % track is missing', v.key;
    end if;
    if exists (select 1 from public.verticals x where x.key = v.key and x.enabled) then
      raise exception '270: the % track is enabled - every new track ships dormant', v.key;
    end if;
    if (select x.label from public.verticals x where x.key = v.key) is distinct from v.label
       or (select x.category from public.verticals x where x.key = v.key) is distinct from v.category then
      raise exception '270: the % track is not labelled % in category %', v.key, v.label, v.category;
    end if;
  end loop;

  -- One switch, not two: no hidden flag gate behind either new track.
  if exists (select 1 from public.verticals x
              where x.key in ('career_coaching', 'personality_development')
                and x.config <> '{}'::jsonb) then
    raise exception '270: a new track carries config - enabling the vertical must be the only switch';
  end if;

  -- The widened constraint still refuses a category nobody reads.
  begin
    insert into public.verticals (key, label, category) values ('zz_proof_270', 'proof 270', 'not_a_category');
  exception when check_violation then
    v_refused := true;
  end;
  if not v_refused then
    raise exception '270: verticals_category_check accepted an unknown category';
  end if;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 3 · ABSENT FROM THE PUBLIC PAYLOAD
--
--  `getConfig()` reads `verticals` through RLS (`listVerticals`). Run as a
--  real `anon` caller and a real signed-in non-admin, inside a sub-block that
--  is ALWAYS rolled back (260's pattern): the temporary SELECT grant (a no-op
--  on Supabase, where both roles already hold it), the role switch and the
--  claims leave no trace. Not vacuous: the same read must see BPSC.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_skip      boolean := false;
  v_anon_new  int;
  v_anon_live int;
  v_auth_new  int;
  v_auth_live int;
begin
  begin
    begin
      grant select on public.verticals to anon, authenticated;
    exception when insufficient_privilege then
      null;
    end;

    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    begin
      set local role anon;
    exception when insufficient_privilege then
      v_skip := true;
    end;

    if not v_skip then
      select count(*) into v_anon_new from public.verticals
       where key in ('career_coaching', 'personality_development', 'gym');
      select count(*) into v_anon_live from public.verticals where key = 'bpsc';
      reset role;

      perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
      perform set_config('request.jwt.claims',
        json_build_object('sub', current_setting('request.jwt.claim.sub'), 'role', 'authenticated')::text, true);
      set local role authenticated;
      select count(*) into v_auth_new from public.verticals
       where key in ('career_coaching', 'personality_development', 'gym');
      select count(*) into v_auth_live from public.verticals where key = 'bpsc';
      reset role;
    end if;

    raise exception 'proof-270-payload-rollback';
  exception when others then
    if sqlerrm <> 'proof-270-payload-rollback' then
      raise;
    end if;
  end;

  if v_skip then
    raise notice '270: SKIPPED the real-role payload proof - this role cannot SET ROLE anon; pglite/diversePersonas270.test.ts covers it';
    return;
  end if;
  if v_anon_live <> 1 or v_auth_live <> 1 then
    raise exception '270: the payload proof is vacuous - BPSC is not visible either (anon %, signed in %)', v_anon_live, v_auth_live;
  end if;
  if v_anon_new <> 0 then
    raise exception '270: % dormant track(s) are in the anonymous payload', v_anon_new;
  end if;
  if v_auth_new <> 0 then
    raise exception '270: % dormant track(s) are in a signed-in learner''s payload', v_auth_new;
  end if;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 4 · THE LEXICON PLACES THE NEW TRACKS AND MOVES NOTHING ELSE
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  r record;
  v_now text;
begin
  for r in
    select * from (values
      ('career_coaching',         'career_coaching'),
      ('personality_development', 'personality_development'),
      ('gym',                     'wellness')
    ) as t(track, field)
  loop
    if (select d.domain_key from public.learning_domain_from_vertical(r.track) d) is distinct from r.field then
      raise exception '270: the % track does not resolve to the % field', r.track, r.field;
    end if;
  end loop;

  -- The natural words a learner types, longest term winning as 098 decides.
  for r in
    select * from (values
      ('Career coaching for campus placements', 'career_coaching'),
      ('Interview confidence and self-presentation', 'personality_development'),
      ('Strength basics with a certified fitness trainer', 'wellness')
    ) as t(words, field)
  loop
    if (select d.domain_key from public.learning_domain_from_text(r.words) d) is distinct from r.field then
      raise exception '270: "%" does not classify into %', r.words, r.field;
    end if;
  end loop;

  -- A term that already existed with another meaning is not silently kept.
  if exists (
    select 1 from public.learning_domain_terms t
      join (values
        ('career coaching', 'career_coaching'), ('career coach', 'career_coaching'),
        ('career counselling', 'career_coaching'), ('career guidance', 'career_coaching'),
        ('resume writing', 'career_coaching'), ('personality development', 'personality_development'),
        ('soft skills', 'personality_development'), ('communication skills', 'personality_development'),
        ('interview confidence', 'personality_development'), ('gym', 'wellness'),
        ('fitness trainer', 'wellness'), ('fitness training', 'wellness'),
        ('personal trainer', 'wellness'), ('strength training', 'wellness')
      ) as w(term, field) on w.term = t.term
     where t.domain_key <> w.field or not t.active
  ) then
    raise exception '270: a lexicon term already existed with a different field or inactive';
  end if;

  -- Nothing that already existed moves field. On a fresh chain this reads no
  -- rows; on QA and production it reads every class, pool, partner and learner.
  for r in select * from m270_fields loop
    -- The three tracks this migration means to place.
    if r.item in ('track:career_coaching', 'track:personality_development', 'track:gym') then
      continue;
    end if;
    if r.item like 'track:%' then
      select d.domain_key into v_now from public.learning_domain_from_vertical(substr(r.item, 7)) d;
    elsif r.item like 'session:%' then
      select (select d.domain_key from public.learning_domain_from_text(
                coalesce(s.vertical_key, '') || ' ' || s.title || ' ' || coalesce(s.description, '')) d)
        into v_now from public.sessions s where s.id::text = substr(r.item, 9);
    elsif r.item like 'campaign:%' then
      select (select d.domain_key from public.learning_domain_from_text(
                coalesce(c.vertical_key, '') || ' ' || c.title || ' ' || coalesce(c.description, '')) d)
        into v_now from public.campaigns c where c.id::text = substr(r.item, 10);
    elsif r.item like 'partner:%' then
      select (select d.domain_key from public.learning_domain_from_text(
                coalesce(m.domain, '') || ' ' || coalesce(m.verified_title, '') || ' ' || coalesce(m.bio, '')) d)
        into v_now from public.mentor_profiles m where m.user_id::text = substr(r.item, 9);
    else
      select (select d.domain_key from public.learning_domain_from_text(
                coalesce(lp.background, '') || ' ' || coalesce(lp.goal, '')) d)
        into v_now from public.learner_profiles lp where lp.user_id::text = substr(r.item, 9);
    end if;
    if v_now is distinct from r.domain_key then
      raise exception '270: % moved from field % to % - the new terms must not reclassify existing content',
        r.item, coalesce(r.domain_key, '<none>'), coalesce(v_now, '<none>');
    end if;
  end loop;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 5 · A CLASS IN A DORMANT TRACK IS UNFINDABLE, AND IS FOUND THE
--            MOMENT THE TRACK IS SWITCHED ON
--
--  A disposable partner with a reviewed career-coaching credential and one
--  public upcoming class, built and searched inside a block that is always
--  rolled back (211's lesson: the rollback IS the cleanup). The enabled half
--  is what makes the dormant half mean something: the same calls that return
--  nothing while the track is off must return the class once it is on.
--
--  ⚠️  A FIXTURE THAT CANNOT BE BUILT IS A NOTICE, NOT A PASS (254).
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_partner   uuid := gen_random_uuid();
  v_learner   uuid := gen_random_uuid();
  v_session   uuid;
  v_stage     text := 'arrange';
  v_q         constant text := 'proof two seventy career coaching';
  v_n         int;
  v_pool      text;
begin
  begin
    insert into auth.users (id) values (v_partner), (v_learner);
    insert into public.profiles (id, full_name) values
      (v_partner, 'Proof Twoseventy Coach'),
      (v_learner, 'Proof Twoseventy Learner')
      on conflict (id) do update set full_name = excluded.full_name;
    insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class)
    values (v_partner, 'career_coaching', 'Certified career coach', 'document');
    insert into public.sessions (mentor_id, title, vertical_key, description, price_paise, scheduled_at)
    values (v_partner, 'Proof two seventy career coaching class', 'career_coaching',
            'CV, interviews and offers.', 49900, now() + interval '5 days')
    returning id into v_session;

    v_stage := 'dormant';
    select count(*) into v_n from public.recommend_learning_feed(v_q, null, null, 30, 0) f
     where f.entity_id = v_session::text;
    if v_n <> 0 then raise exception '270: search found a class in a dormant track'; end if;
    -- Classes, pools and notes carry a track; partner rows are ranked by it,
    -- not filtered, so they are not what this asks about.
    select count(*) into v_n from public.recommend_learning_feed(null, 'career_coaching', null, 30, 0) f
     where f.kind in ('session', 'campaign', 'note');
    if v_n <> 0 then raise exception '270: a crafted search filtered by a dormant track returned % row(s)', v_n; end if;
    select count(*) into v_n from public.search_sessions(v_q) s where s.session_id = v_session;
    if v_n <> 0 then raise exception '270: search_sessions found a class in a dormant track'; end if;
    select count(*) into v_n from public.search_sessions(null, 'career_coaching');
    if v_n <> 0 then raise exception '270: search_sessions filtered by a dormant track returned % row(s)', v_n; end if;
    if not public.partner_verified_only_in_dormant_tracks(v_partner) then
      raise exception '270: a partner verified only in a dormant track is not treated as dormant-only';
    end if;
    -- A pool cannot be started in a dormant track, however it is asked for.
    begin
      insert into public.campaigns (originator_id, title, vertical_key, per_learner_paise, viability_paise, floor_learners, expires_at)
      values (v_learner, 'Proof two seventy pool', 'career_coaching', 50000, 150000, 3, now() + interval '14 days');
      v_pool := 'ACCEPTED';
    exception when others then
      v_pool := sqlerrm;
    end;
    if v_pool not like 'VERTICAL_DORMANT%' then
      raise exception '270: a pool in a dormant track was not refused as dormant (%)', v_pool;
    end if;

    v_stage := 'enabled';
    update public.verticals set enabled = true where key = 'career_coaching';
    select count(*) into v_n from public.recommend_learning_feed(v_q, null, null, 30, 0) f
     where f.entity_id = v_session::text;
    if v_n <> 1 then raise exception '270: with the track on, search did not find the class (% row(s))', v_n; end if;
    select count(*) into v_n from public.search_sessions(v_q) s where s.session_id = v_session;
    if v_n <> 1 then raise exception '270: with the track on, search_sessions did not find the class (% row(s))', v_n; end if;
    if public.partner_verified_only_in_dormant_tracks(v_partner) then
      raise exception '270: with the track on, the partner is still treated as dormant-only';
    end if;

    raise exception 'proof-270-search-rollback';
  exception when others then
    if sqlerrm = 'proof-270-search-rollback' then
      raise notice '270: a dormant-track class was unfindable, then found once switched on - rolled back';
    elsif v_stage = 'arrange' then
      raise notice '270: dormant-search fixture probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    elsif sqlerrm like '270:%' then
      raise;
    else
      raise exception '270: the dormant-search probe failed at %: % (%)', v_stage, sqlerrm, sqlstate;
    end if;
  end;

  -- And the rollback really rolled back.
  if exists (select 1 from public.verticals where key = 'career_coaching' and enabled)
     or exists (select 1 from public.sessions where mentor_id = v_partner) then
    raise exception '270: the search probe left something behind';
  end if;
end $$;

drop table m270_functions;
drop table m270_fields;
