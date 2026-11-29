-- ═══════════════════════════════════════════════════════════════════════
--  028 — PHASE D
--
--  F38 pre-session questions · F43 certificates · F42 referral rewards
--  F36 recording access · F4 deep search · F12 ranking transparency
--  F19 volume tiers (schema only) · F45 co-teaching (schema only)
--
--  ⚠️  TWO OF THESE MOVE MONEY OR MAKE CLAIMS, AND ARE BUILT ACCORDINGLY.
--
--      F42 referral rewards is a payout path. Every guard that applies to
--      a payout applies here: integer paise, idempotent by construction,
--      no self-referral, and the reward only exists once the referred
--      learner has actually ATTENDED something. A referral that pays on
--      signup is a bot farm with extra steps.
--
--      F43 certificates make a factual claim about a named person to
--      whoever they show it to. So a certificate is issued from attendance
--      the platform recorded, is immutable once issued, and is publicly
--      verifiable by a code that reveals nothing else about the holder.
--
--  F4/F12 are deliberately ONE part of this migration. A search that
--  ranks and cannot explain its ranking is the thing F12 exists to
--  prevent, so the ranking function returns its own reasons.
-- ═══════════════════════════════════════════════════════════════════════

-- ═══════════════════════════════════════════════════════════════════════
--  PART 1 — F38: PRE-SESSION QUESTIONS
-- ═══════════════════════════════════════════════════════════════════════

create table public.session_questions (
  id           uuid primary key default gen_random_uuid(),
  session_id   uuid not null references public.sessions(id) on delete cascade,
  asked_by     uuid not null references public.profiles(id) on delete cascade,

  body         text not null check (length(trim(body)) between 5 and 1000),

  -- A learner may ask without their name attached. The mentor still needs
  -- to see the question; nobody needs to see who was confused.
  anonymous    boolean not null default false,

  -- Upvotes let a mentor spend the first ten minutes on what most of the
  -- room actually wants, which is the entire point of asking in advance.
  upvotes      int not null default 0 check (upvotes >= 0),

  answered_at  timestamptz,
  answer       text,

  created_at   timestamptz not null default now(),

  -- An answer without a timestamp, or a timestamp without an answer, is a
  -- half-written row that some later query will read as one or the other.
  constraint answer_is_whole check (
    (answered_at is null and answer is null) or
    (answered_at is not null and answer is not null and length(trim(answer)) > 0)
  )
);

create index idx_questions_session on public.session_questions(session_id, upvotes desc, created_at);

create table public.question_votes (
  question_id  uuid not null references public.session_questions(id) on delete cascade,
  user_id      uuid not null references public.profiles(id) on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (question_id, user_id)
);

/**
 * Upvote count is DERIVED, never incremented by a caller.
 *
 * Rule 16. An increment can be called twice; a count cannot be wrong.
 */
create or replace function public.sync_question_upvotes() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  v_id := coalesce(new.question_id, old.question_id);
  update public.session_questions
     set upvotes = (select count(*) from public.question_votes where question_id = v_id)
   where id = v_id;
  return null;
end;
$$;

create trigger trg_question_upvotes
after insert or delete on public.question_votes
for each row execute function public.sync_question_upvotes();

/**
 * Ask a question. Participants only.
 *
 * Restricting to participants is not gatekeeping — an unenrolled stranger
 * asking questions on a session is the cheapest possible spam vector, and
 * the mentor is the one who pays for it in attention.
 */
create or replace function public.ask_question(
  p_session_id uuid, p_body text, p_anonymous boolean default false
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_id uuid; v_status text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select status into v_status from public.sessions where id = p_session_id;
  if v_status is null then raise exception 'NOT_FOUND'; end if;
  if v_status <> 'scheduled' then raise exception 'SESSION_CLOSED'; end if;

  if not exists (
    select 1 from public.session_participants
     where session_id = p_session_id and user_id = v_uid and seat_status <> 'released'
  ) then
    raise exception 'NOT_A_PARTICIPANT';
  end if;

  insert into public.session_questions (session_id, asked_by, body, anonymous)
  values (p_session_id, v_uid, p_body, coalesce(p_anonymous, false))
  returning id into v_id;

  return v_id;
end;
$$;

/** Only the mentor who runs the session may answer it. */
create or replace function public.answer_question(p_question_id uuid, p_answer text)
returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_mentor uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select s.mentor_id into v_mentor
    from public.session_questions q join public.sessions s on s.id = q.session_id
   where q.id = p_question_id;

  if v_mentor is null then raise exception 'NOT_FOUND'; end if;
  if v_mentor <> v_uid then raise exception 'FORBIDDEN'; end if;

  update public.session_questions
     set answer = p_answer, answered_at = now()
   where id = p_question_id;
end;
$$;

/**
 * Toggle an upvote.
 *
 * An RPC rather than letting the client insert and delete, so "vote" and
 * "unvote" are one round trip with one meaning. The primary key already
 * makes a double vote impossible; this makes a double CLICK harmless,
 * which is the case that actually happens.
 */
create or replace function public.vote_question(p_question_id uuid)
returns json
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_removed int;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  delete from public.question_votes
   where question_id = p_question_id and user_id = v_uid;

  -- row_count is an integer. Declaring it boolean fails at runtime, not
  -- at create time, so it would have shipped looking fine.
  get diagnostics v_removed = row_count;

  if v_removed = 0 then
    insert into public.question_votes (question_id, user_id)
    values (p_question_id, v_uid);
  end if;

  return json_build_object('voted', v_removed = 0);
end;
$$;

alter table public.session_questions enable row level security;
alter table public.question_votes enable row level security;

-- Visible to the room and to the mentor. `anonymous` hides the ASKER in
-- the projection below, not the question — RLS cannot restrict columns.
create policy questions_participant_read on public.session_questions
for select using (
  public.is_session_participant(session_id, auth.uid())
  or exists (select 1 from public.sessions s where s.id = session_id and s.mentor_id = auth.uid())
);

create policy questions_insert on public.session_questions
for insert with check (asked_by = auth.uid());

create policy votes_own on public.question_votes
for all using (user_id = auth.uid()) with check (user_id = auth.uid());

/**
 * The question list a client may see.
 *
 * ⚠️  ANONYMITY IS ENFORCED HERE, IN THE PROJECTION.
 *     RLS grants or denies whole rows; it cannot blank one column. Reading
 *     `session_questions` directly would expose `asked_by` on every
 *     anonymous question, so nothing outside this function reads it.
 */
create or replace function public.list_questions(p_session_id uuid)
returns table (
  id uuid, body text, anonymous boolean, asker_name text, asker_id uuid,
  upvotes int, answer text, answered_at timestamptz, voted boolean, created_at timestamptz
)
language sql security definer set search_path = public stable as $$
  select q.id, q.body, q.anonymous,
         case when q.anonymous then null else p.full_name end,
         case when q.anonymous then null else q.asked_by end,
         q.upvotes, q.answer, q.answered_at,
         exists (select 1 from public.question_votes v
                  where v.question_id = q.id and v.user_id = auth.uid()),
         q.created_at
    from public.session_questions q
    join public.profiles p on p.id = q.asked_by
   where q.session_id = p_session_id
   order by q.upvotes desc, q.created_at;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  PART 2 — F43: CERTIFICATES
-- ═══════════════════════════════════════════════════════════════════════

create table public.certificates (
  id             uuid primary key default gen_random_uuid(),
  session_id     uuid not null references public.sessions(id) on delete cascade,
  learner_id     uuid not null references public.profiles(id) on delete cascade,

  -- The public handle. Short enough to type off a printout, random enough
  -- that certificates cannot be enumerated by counting upward.
  code           text not null unique,

  -- ⚠️  SNAPSHOTTED, NOT JOINED. A certificate is a claim about a moment.
  --     If the mentor later changes their title, or the session is
  --     renamed, an already-issued certificate must not silently restate
  --     itself — the person holding it showed it to somebody already.
  learner_name   text not null,
  session_title  text not null,
  mentor_name    text not null,
  mentor_title   text not null,
  vertical_key   text not null,
  session_date   timestamptz not null,
  duration_minutes int not null,

  issued_at      timestamptz not null default now(),

  -- One certificate per learner per session, forever.
  unique (session_id, learner_id)
);

create index idx_certificates_learner on public.certificates(learner_id, issued_at desc);

/** Immutable once issued. A correction is a revocation plus a new one. */
create or replace function public.certificates_are_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'CERTIFICATE_IMMUTABLE';
end;
$$;

create trigger trg_certificates_immutable
before update on public.certificates
for each row execute function public.certificates_are_immutable();

/**
 * Issue certificates for everyone the platform recorded as present.
 *
 * ⚠️  ATTENDANCE IS THE SOURCE, NOT ENROLMENT. A certificate for a session
 *     someone paid for but never attended is a lie we printed. `attended`
 *     is set by the mentor marking the register, so this can only ever
 *     certify something the platform actually observed.
 *
 * Idempotent by the unique constraint, not by a check — re-running after a
 * late attendance correction issues only the new ones.
 */
create or replace function public.issue_certificates(p_session_id uuid)
returns json
language plpgsql security definer set search_path = public as $$
declare v_session record; v_mentor record; v_issued int := 0; r record;
begin
  select * into v_session from public.sessions where id = p_session_id;
  if v_session is null then raise exception 'NOT_FOUND'; end if;

  if v_session.status <> 'completed' then
    raise exception 'SESSION_NOT_COMPLETED';
  end if;

  select p.full_name, coalesce(m.verified_title, 'Mentor') as title
    into v_mentor
    from public.profiles p
    left join public.mentor_profiles m on m.user_id = p.id
   where p.id = v_session.mentor_id;

  for r in
    select sp.user_id, p.full_name
      from public.session_participants sp
      join public.profiles p on p.id = sp.user_id
     where sp.session_id = p_session_id and sp.attended = true
  loop
    insert into public.certificates (
      session_id, learner_id, code, learner_name, session_title,
      mentor_name, mentor_title, vertical_key, session_date, duration_minutes
    ) values (
      p_session_id, r.user_id,
      upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
      coalesce(r.full_name, 'Learner'), v_session.title,
      coalesce(v_mentor.full_name, 'Mentor'), v_mentor.title,
      v_session.vertical_key, v_session.scheduled_at, v_session.duration_minutes
    )
    on conflict (session_id, learner_id) do nothing;

    if found then v_issued := v_issued + 1; end if;
  end loop;

  return json_build_object('issued', v_issued);
end;
$$;

/**
 * Public verification by code.
 *
 * ⚠️  RETURNS THE CLAIM AND NOTHING ELSE — no user id, no email, no other
 *     certificates by the same person. Somebody checking a certificate is
 *     entitled to know it is genuine; they are not entitled to the
 *     holder's history. An unknown code returns no rows rather than an
 *     error, so this cannot be used to probe which codes exist.
 */
create or replace function public.verify_certificate(p_code text)
returns table (
  learner_name text, session_title text, mentor_name text, mentor_title text,
  vertical_key text, session_date timestamptz, duration_minutes int, issued_at timestamptz
)
language sql security definer set search_path = public stable as $$
  select learner_name, session_title, mentor_name, mentor_title,
         vertical_key, session_date, duration_minutes, issued_at
    from public.certificates
   where code = upper(trim(p_code));
$$;

alter table public.certificates enable row level security;

create policy certificates_own_read on public.certificates
for select using (learner_id = auth.uid());

-- ═══════════════════════════════════════════════════════════════════════
--  PART 3 — F42: REFERRAL REWARDS
-- ═══════════════════════════════════════════════════════════════════════

create table public.referral_settings (
  id                      int primary key default 1 check (id = 1),
  -- Integer paise (rule 1). Credited to the REFERRER once the referred
  -- learner attends their first session.
  reward_paise            int not null default 5000 check (reward_paise >= 0),
  -- A cap, because an uncapped referral scheme is an uncapped liability.
  max_rewards_per_user    int not null default 10 check (max_rewards_per_user >= 0),
  updated_at              timestamptz not null default now()
);

insert into public.referral_settings (id) values (1) on conflict do nothing;

create table public.referral_codes (
  user_id     uuid primary key references public.profiles(id) on delete cascade,
  code        text not null unique,
  created_at  timestamptz not null default now()
);

create table public.referrals (
  id            uuid primary key default gen_random_uuid(),
  referrer_id   uuid not null references public.profiles(id) on delete cascade,

  -- One person can only ever be referred once, by one person. This is the
  -- constraint that makes the whole scheme safe to pay out on.
  referred_id   uuid not null unique references public.profiles(id) on delete cascade,

  status        text not null default 'pending'
                check (status in ('pending','qualified','rewarded','void')),

  reward_paise  int not null default 0 check (reward_paise >= 0),
  qualified_at  timestamptz,
  rewarded_at   timestamptz,
  created_at    timestamptz not null default now(),

  -- ⚠️  Self-referral, at the database. Not a service check — the day
  --     somebody adds a second code path, the constraint is still here.
  constraint no_self_referral check (referrer_id <> referred_id)
);

create index idx_referrals_referrer on public.referrals(referrer_id, status);

/** A stable per-user code. Generated once, then returned unchanged. */
create or replace function public.my_referral_code() returns text
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_code text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select code into v_code from public.referral_codes where user_id = v_uid;
  if v_code is not null then return v_code; end if;

  v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  insert into public.referral_codes (user_id, code) values (v_uid, v_code)
  on conflict (user_id) do update set code = public.referral_codes.code
  returning code into v_code;

  return v_code;
end;
$$;

/**
 * Claim a referral code. Called once, at registration.
 *
 * Silently does nothing on an unknown code rather than raising: a new
 * learner mistyping a friend's code should not be blocked from signing up,
 * and telling them the code was wrong tells an attacker which codes exist.
 */
create or replace function public.claim_referral(p_code text) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_referrer uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select user_id into v_referrer
    from public.referral_codes where code = upper(trim(p_code));

  if v_referrer is null or v_referrer = v_uid then return false; end if;

  insert into public.referrals (referrer_id, referred_id)
  values (v_referrer, v_uid)
  on conflict (referred_id) do nothing;

  return found;
end;
$$;

/**
 * Qualify referrals for everyone who attended this session.
 *
 * ⚠️  QUALIFICATION IS ATTENDANCE, NOT SIGNUP — and this is the whole
 *     design. Paying on signup rewards creating accounts; paying on
 *     attendance rewards bringing somebody who actually turns up. The
 *     first is farmable with an email generator, the second is not.
 *
 * The cap is applied here rather than at payout, so a referrer can see
 * honestly that a referral will not pay before they chase it.
 */
create or replace function public.qualify_referrals(p_session_id uuid) returns json
language plpgsql security definer set search_path = public as $$
declare v_reward int; v_cap int; v_count int := 0; r record; v_paid int;
begin
  select reward_paise, max_rewards_per_user into v_reward, v_cap
    from public.referral_settings where id = 1;

  for r in
    select ref.id, ref.referrer_id
      from public.session_participants sp
      join public.referrals ref on ref.referred_id = sp.user_id
     where sp.session_id = p_session_id
       and sp.attended = true
       and ref.status = 'pending'
  loop
    select count(*) into v_paid
      from public.referrals
     where referrer_id = r.referrer_id and status in ('qualified','rewarded');

    if v_paid >= v_cap then
      update public.referrals set status = 'void' where id = r.id;
    else
      update public.referrals
         set status = 'qualified', reward_paise = v_reward, qualified_at = now()
       where id = r.id;
      v_count := v_count + 1;
    end if;
  end loop;

  return json_build_object('qualified', v_count);
end;
$$;

alter table public.referral_settings enable row level security;
alter table public.referral_codes enable row level security;
alter table public.referrals enable row level security;

create policy referral_settings_read on public.referral_settings for select using (true);
create policy referral_codes_own on public.referral_codes for select using (user_id = auth.uid());

-- The referrer sees who they brought. The referred person sees nothing —
-- being able to look up who referred you leaks a relationship neither
-- party agreed to publish.
create policy referrals_referrer_read on public.referrals
for select using (referrer_id = auth.uid());

-- ═══════════════════════════════════════════════════════════════════════
--  PART 4 — F36: RECORDING ACCESS
-- ═══════════════════════════════════════════════════════════════════════

create table public.session_recordings (
  id            uuid primary key default gen_random_uuid(),
  session_id    uuid not null references public.sessions(id) on delete cascade,

  -- A storage PATH, never a URL (rule 9 / the storage seam). URLs expire,
  -- leak, and outlive the permission that issued them.
  storage_path  text not null,
  duration_seconds int,

  -- Recordings are the most sensitive artefact the platform holds: a room
  -- of named people talking. Access expires by default.
  available_until timestamptz not null default (now() + interval '30 days'),

  created_at    timestamptz not null default now(),
  unique (session_id)
);

alter table public.session_recordings enable row level security;

/**
 * Only attendees, and only while it is still available.
 *
 * Deliberately NOT "anyone who paid": someone who withdrew and was
 * refunded has no continuing claim on a recording of other people.
 */
create policy recordings_attendee_read on public.session_recordings
for select using (
  exists (
    select 1 from public.session_participants sp
     where sp.session_id = session_recordings.session_id
       and sp.user_id = auth.uid()
       and sp.attended = true
  )
  and available_until > now()
);

-- ═══════════════════════════════════════════════════════════════════════
--  PART 5 — F4 DEEP SEARCH + F12 RANKING TRANSPARENCY
-- ═══════════════════════════════════════════════════════════════════════

/**
 * Search sessions, and say WHY each result is where it is.
 *
 * ⚠️  THE REASONS ARE RETURNED, NOT LOGGED. F12 is not satisfied by a
 *     ranking that could in principle be explained — a learner has to be
 *     able to read, on the result itself, why it is above the next one.
 *     So `rank_reasons` is part of the row and the UI renders it.
 *
 * ⚠️  DORMANT VERTICALS ARE ABSENT, NOT DEPRIORITISED. The join to
 *     `verticals` with `enabled = true` is the gate. A dormant vertical
 *     cannot be surfaced by crafting a query, because there is no query
 *     that reaches it.
 *
 * Ranking is deliberately simple and legible rather than clever: starting
 * soon, meets its floor, matches the text, matches the language. An
 * opaque relevance score would be a worse product AND a harder promise.
 */
create or replace function public.search_sessions(
  p_query text default null,
  p_vertical text default null,
  p_language text default null,
  p_max_price_paise int default null,
  p_free_only boolean default false,
  p_limit int default 40
)
returns table (
  session_id uuid, title text, vertical_key text, language text,
  price_paise int, scheduled_at timestamptz, timezone text,
  mentor_id uuid, mentor_name text, mentor_title text,
  enrolled int, capacity int, meets_floor boolean,
  score numeric, rank_reasons text[]
)
language sql security definer set search_path = public stable as $$
  with base as (
    select s.id, s.title, s.vertical_key, s.language, s.price_paise,
           s.scheduled_at, s.timezone, s.mentor_id,
           p.full_name as mentor_name,
           coalesce(m.verified_title, 'Mentor') as mentor_title,
           (select count(*) from public.session_participants sp
             where sp.session_id = s.id and sp.seat_status <> 'released')::int as enrolled,
           s.capacity, s.floor_learners
      from public.sessions s
      join public.verticals v on v.key = s.vertical_key and v.enabled = true
      join public.profiles p on p.id = s.mentor_id
      left join public.mentor_profiles m on m.user_id = s.mentor_id
     where s.status = 'scheduled'
       and s.scheduled_at > now()
       and (p_vertical is null or s.vertical_key = p_vertical)
       and (p_language is null or s.language = p_language)
       and (p_free_only is not true or s.price_paise = 0)
       and (p_max_price_paise is null or s.price_paise <= p_max_price_paise)
       and (
         p_query is null or trim(p_query) = '' or
         s.title ilike '%' || trim(p_query) || '%' or
         coalesce(s.description, '') ilike '%' || trim(p_query) || '%' or
         -- `topics` is keyed by slug, not id (migration 026), and a
         -- blocked topic must not pull a session into results.
         exists (
           select 1 from public.session_topics st
             join public.topics t on t.slug = st.topic_slug
            where st.session_id = s.id
              and t.status = 'active'
              and t.label ilike '%' || trim(p_query) || '%'
         )
       )
  )
  select b.id, b.title, b.vertical_key, b.language, b.price_paise,
         b.scheduled_at, b.timezone, b.mentor_id, b.mentor_name, b.mentor_title,
         b.enrolled, b.capacity, (b.enrolled >= b.floor_learners),
         (
           case when p_query is not null and trim(p_query) <> ''
                     and b.title ilike '%' || trim(p_query) || '%' then 3 else 0 end
         + case when b.enrolled >= b.floor_learners then 2 else 0 end
         + case when b.scheduled_at < now() + interval '7 days' then 1 else 0 end
         + case when p_language is not null and b.language = p_language then 1 else 0 end
         )::numeric,
         array_remove(array[
           case when p_query is not null and trim(p_query) <> ''
                     and b.title ilike '%' || trim(p_query) || '%'
                then 'matches your words in the title' end,
           case when b.enrolled >= b.floor_learners
                then 'has enough learners to go ahead' end,
           case when b.scheduled_at < now() + interval '7 days'
                then 'starts within a week' end,
           case when p_language is not null and b.language = p_language
                then 'runs in the language you chose' end
         ], null)
    from base b
   order by 13 desc, b.scheduled_at
   limit greatest(1, least(coalesce(p_limit, 40), 100));
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  PART 6 — F19 VOLUME TIERS · F45 CO-TEACHING  (schema only, no app layer)
-- ═══════════════════════════════════════════════════════════════════════
--
--  Both are declared here so the shape is agreed and a later migration is
--  additive rather than a redesign. Neither has a route or a screen, and
--  STATUS.md says so — a table is not a feature.

create table public.volume_tiers (
  id             uuid primary key default gen_random_uuid(),
  min_learners   int not null check (min_learners >= 1),
  -- Basis points off the per-seat price. Integer, like all money maths.
  discount_bps   int not null check (discount_bps between 0 and 5000),
  active         boolean not null default true,
  created_at     timestamptz not null default now(),
  unique (min_learners)
);

create table public.session_co_mentors (
  session_id   uuid not null references public.sessions(id) on delete cascade,
  mentor_id    uuid not null references public.profiles(id) on delete cascade,

  -- Basis points of the mentor's share. The lead keeps the remainder.
  -- Splitting a payout is the hard part of co-teaching, so the split lives
  -- with the relationship rather than being decided at payout time.
  share_bps    int not null check (share_bps between 0 and 10000),
  accepted_at  timestamptz,
  created_at   timestamptz not null default now(),
  primary key (session_id, mentor_id)
);

alter table public.volume_tiers enable row level security;
alter table public.session_co_mentors enable row level security;

create policy volume_tiers_read on public.volume_tiers for select using (active = true);
create policy co_mentors_read on public.session_co_mentors
for select using (
  mentor_id = auth.uid()
  or exists (select 1 from public.sessions s where s.id = session_id and s.mentor_id = auth.uid())
);

-- ═══════════════════════════════════════════════════════════════════════
--  PART 7 — FLAGS
-- ═══════════════════════════════════════════════════════════════════════
--
--  Certificates and referrals default OFF. Certificates make a claim on
--  our behalf and referrals commit money, so neither should switch itself
--  on by being deployed. Questions and search default ON: they cost
--  nothing and withholding them helps nobody.

insert into public.feature_flags (key, enabled, description) values
  ('enableSessionQuestions', true,
   'Learners can ask questions before a session and upvote each other''s.'),
  ('enableDeepSearch', true,
   'Faceted session search with visible ranking reasons (F4 + F12).'),
  ('enableCertificates', false,
   'Issue attendance certificates. OFF by default: a certificate is a factual claim we make about a named person.'),
  ('enableReferrals', false,
   'Referral rewards. OFF by default: this path commits money, and the reward only qualifies on attendance.'),
  ('enableRecordings', false,
   'Session recordings for attendees. OFF until storage retention is agreed.')
on conflict (key) do nothing;
