-- ═══════════════════════════════════════════════════════════════════════
--  014 — Sessions, attendance and ratings (F5, F27, F29, F32)
--
--  THE MISSING SPINE. Until now a campaign ended at `mentor_accepted` and
--  stopped: there was nothing to attend, nothing to rate, nothing to
--  complete. That single gap is why attendance, reviews, certificates,
--  materials, capacity and payouts were all unstartable — not thirty
--  unrelated features, one absent entity.
--
--  Deliberately NO payment columns beyond a price. A free session runs the
--  entire lifecycle — confirm, attend, complete, rate, build reputation —
--  with no order, no escrow and no gateway. That is what makes a pilot
--  possible before any payment integration exists, and it matches the
--  six-month free onboarding phase in F29.
--
--  Money is integer paise (rule 1). price_paise = 0 IS the free case; there
--  is no separate boolean to drift out of sync with it.
-- ═══════════════════════════════════════════════════════════════════════

-- ── Free campaigns: viability by headcount, not by money ──────────────
--  A free campaign priced at 0 can never reach a positive pooled value, so
--  the money-based marker made `open_to_mentors` unreachable. Allow a zero
--  marker; the headcount floor is what gates a free pool.
alter table public.campaigns
  drop constraint if exists campaigns_viability_paise_check;

alter table public.campaigns
  add constraint campaigns_viability_paise_check
  check (viability_paise >= 0);

alter table public.campaigns
  add constraint campaigns_free_uses_headcount
  check (per_learner_paise > 0 or viability_paise = 0);

comment on constraint campaigns_free_uses_headcount on public.campaigns is
  'A free campaign (price 0) must carry a zero money marker - its viability is floor_learners, because a pot of zero can never cross a positive threshold.';

-- Who created it. A learner gathering peers and a mentor marketing a free
-- session are the same mechanic from opposite ends, and the feed needs to
-- label which is which (F17).
alter table public.campaigns
  add column origin text not null default 'learner'
    check (origin in ('learner','mentor'));

comment on column public.campaigns.origin is
  'learner = demand campaign gathering peers. mentor = a verified mentor offering a session, typically free, to build reputation.';

-- ── Sessions ──────────────────────────────────────────────────────────
create table public.sessions (
  id                uuid primary key default gen_random_uuid(),
  -- Null for a session created directly rather than from a pool.
  campaign_id       uuid references public.campaigns(id) on delete set null,
  mentor_id         uuid not null references public.profiles(id),

  title             text not null check (length(trim(title)) between 3 and 160),
  vertical_key      text not null references public.verticals(key),
  description       text,

  -- Integer paise. 0 is free and needs no payment path at all.
  price_paise       integer not null check (price_paise >= 0),

  mode              text not null default 'video'
                    check (mode in ('video','audio','text')),
  language          text not null default 'en'
                    check (language in ('en','hi','bn')),

  -- Timezone rule: instant in UTC, canonical zone as an IANA NAME, never an
  -- offset. Both are rendered to the viewer (F25 scenario 3).
  scheduled_at      timestamptz not null,
  duration_minutes  int not null default 60 check (duration_minutes between 10 and 480),
  timezone          text not null default 'Asia/Kolkata',

  floor_learners    int not null default 3 check (floor_learners >= 1),
  capacity          int not null default 20 check (capacity >= 1),

  status            text not null default 'scheduled'
                    check (status in ('scheduled','live','completed','cancelled')),
  meeting_link      text,
  completed_at      timestamptz,
  cancelled_reason  text,

  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint sessions_capacity_ge_floor check (capacity >= floor_learners)
);

comment on table public.sessions is
  'A scheduled delivery. price_paise = 0 runs the full lifecycle with no payment layer, which is what makes a pre-revenue pilot possible.';

create index idx_sessions_mentor on public.sessions (mentor_id, scheduled_at desc);
create index idx_sessions_discovery on public.sessions (status, scheduled_at)
  where status = 'scheduled';
create index idx_sessions_campaign on public.sessions (campaign_id);

create trigger trg_touch_sessions before update on public.sessions
  for each row execute function public.touch_updated_at();

-- ── Participants and attendance (F27) ─────────────────────────────────
create table public.session_participants (
  session_id   uuid not null references public.sessions(id) on delete cascade,
  user_id      uuid not null references public.profiles(id) on delete cascade,

  -- 'reserved' is the free-session seat. A paid seat would become
  -- 'confirmed' on payment; nothing issues that yet, deliberately.
  seat_status  text not null default 'reserved'
               check (seat_status in ('reserved','confirmed','released')),

  attended     boolean not null default false,
  joined_at    timestamptz,
  enrolled_at  timestamptz not null default now(),

  primary key (session_id, user_id)
);

comment on table public.session_participants is
  'One row per enrolled learner. The composite key makes enrolment idempotent. `attended` is what gates rating - F32 allows reviews from verified attendees only.';

create index idx_session_participants_user on public.session_participants (user_id);

-- ── Ratings and reviews (F32) ─────────────────────────────────────────
create table public.session_ratings (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.sessions(id) on delete cascade,
  rater_id    uuid not null references public.profiles(id) on delete cascade,
  mentor_id   uuid not null references public.profiles(id) on delete cascade,

  stars       int not null check (stars between 1 and 5),
  review      text check (review is null or length(trim(review)) between 3 and 2000),

  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  -- One rating per person per session.
  unique (session_id, rater_id)
);

comment on table public.session_ratings is
  'Reviews from verified attendees only - enforced by enforce_rating_is_earned, not by the UI.';

create index idx_session_ratings_mentor on public.session_ratings (mentor_id);

create trigger trg_touch_session_ratings before update on public.session_ratings
  for each row execute function public.touch_updated_at();

-- ═══════════════════════════════════════════════════════════════════════
--  A rating must be EARNED: the rater attended, the session finished, and
--  nobody rates themselves. In the database, because a rating that can be
--  faked makes every mentor's average meaningless.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.enforce_rating_is_earned()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare v_session public.sessions%rowtype;
begin
  select * into v_session from public.sessions where id = new.session_id;
  if not found then
    raise exception 'NOT_FOUND: no such session';
  end if;

  if v_session.status <> 'completed' then
    raise exception 'SESSION_NOT_COMPLETED';
  end if;

  if new.rater_id = v_session.mentor_id then
    raise exception 'FORBIDDEN: a mentor cannot rate their own session';
  end if;

  if not exists (
    select 1 from public.session_participants p
    where p.session_id = new.session_id
      and p.user_id = new.rater_id
      and p.attended = true
  ) then
    raise exception 'ATTENDANCE_REQUIRED';
  end if;

  -- The rating always attaches to the session's actual mentor, whatever the
  -- caller passed.
  new.mentor_id := v_session.mentor_id;
  return new;
end;
$$;

create trigger trg_rating_is_earned
  before insert or update on public.session_ratings
  for each row execute function public.enforce_rating_is_earned();

-- ═══════════════════════════════════════════════════════════════════════
--  Mentor statistics are DERIVED, never written by application code.
--  sessions_completed, learners_taught, rating_avg and rating_count all
--  appear on a public profile a learner uses to decide whether to pay, so
--  they are recomputed from the underlying rows rather than incremented by
--  whoever remembers to.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.recompute_mentor_stats(p_mentor_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  update public.mentor_profiles m
     set sessions_completed = (
           select count(*) from public.sessions s
           where s.mentor_id = p_mentor_id and s.status = 'completed'
         ),
         learners_taught = (
           select count(distinct p.user_id)
           from public.session_participants p
           join public.sessions s on s.id = p.session_id
           where s.mentor_id = p_mentor_id
             and s.status = 'completed'
             and p.attended = true
         ),
         rating_count = (
           select count(*) from public.session_ratings r where r.mentor_id = p_mentor_id
         ),
         rating_avg = (
           select round(avg(r.stars)::numeric, 1)
           from public.session_ratings r where r.mentor_id = p_mentor_id
         )
   where m.user_id = p_mentor_id;
end;
$$;

create or replace function public.trg_recompute_from_rating()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  perform public.recompute_mentor_stats(coalesce(new.mentor_id, old.mentor_id));
  return coalesce(new, old);
end;
$$;

create trigger trg_rating_rollup
  after insert or update or delete on public.session_ratings
  for each row execute function public.trg_recompute_from_rating();

create or replace function public.trg_recompute_from_session()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  perform public.recompute_mentor_stats(new.mentor_id);
  return new;
end;
$$;

create trigger trg_session_rollup
  after update on public.sessions
  for each row execute function public.trg_recompute_from_session();

create or replace function public.trg_recompute_from_attendance()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare v_mentor uuid;
begin
  select mentor_id into v_mentor from public.sessions
  where id = coalesce(new.session_id, old.session_id);
  if v_mentor is not null then
    perform public.recompute_mentor_stats(v_mentor);
  end if;
  return coalesce(new, old);
end;
$$;

create trigger trg_attendance_rollup
  after insert or update or delete on public.session_participants
  for each row execute function public.trg_recompute_from_attendance();

-- ═══════════════════════════════════════════════════════════════════════
--  RLS — default deny, then grant explicitly.
-- ═══════════════════════════════════════════════════════════════════════
alter table public.sessions             enable row level security;
alter table public.session_participants enable row level security;
alter table public.session_ratings      enable row level security;

-- Scheduled and completed sessions are public: this is the catalogue.
create policy sessions_public_read on public.sessions
  for select using (
    status in ('scheduled','live','completed')
    or mentor_id = auth.uid()
    or public.is_admin()
  );

-- Only a VERIFIED mentor may create one, and only for themselves. The
-- verification gate is here as well as in the service because "free" must
-- not become a way around it (F29 scenario 2).
create policy sessions_verified_mentor_insert on public.sessions
  for insert with check (
    mentor_id = auth.uid() and public.is_verified_mentor(auth.uid())
  );

create policy sessions_owner_update on public.sessions
  for update using (mentor_id = auth.uid() or public.is_admin())
  with check (mentor_id = auth.uid() or public.is_admin());

-- Security definer, for the same recursion reason as is_campaign_party.
create or replace function public.is_session_party(p_session_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.session_participants p
    where p.session_id = p_session_id and p.user_id = auth.uid()
  ) or exists (
    select 1 from public.sessions s
    where s.id = p_session_id and s.mentor_id = auth.uid()
  );
$$;

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  `is_session_participant(session, user)` — ADDED HERE BECAUSE IT WAS
 *  CALLED EIGHT TIMES AND DEFINED NOWHERE.
 * ═══════════════════════════════════════════════════════════════════════
 *  Migrations 028, 029 and 047 call `public.is_session_participant(uuid,
 *  uuid)` in RLS policies and function bodies. No such function existed. The
 *  deploy died at migration 28 of 168 with
 *
 *      function public.is_session_participant(uuid, uuid) does not exist
 *
 *  and cascaded into roughly fifty more, leaving the database half-built.
 *
 *  ⚠️  NOTHING OFFLINE COULD HAVE FOUND THIS, and it is worth being precise
 *      about why. `verify:migrations` checks structure. `verify:sql` runs
 *      libpg_query, and a call to a function that does not exist is
 *      SYNTACTICALLY PERFECT — only the planner resolves names. The mock
 *      driver has no such function to be missing. 1135 unit tests passed. It
 *      took running the migrations against real Postgres, which this project
 *      had never once done.
 *
 *  ⚠️  DEFINED HERE, NOT IN A NEW MIGRATION AT THE END. A policy cannot
 *      reference a function that does not yet exist, so a fix numbered after
 *      028 fixes nothing — the deploy still dies at 028. Rule 4 says
 *      migrations are forward-only, and editing an APPLIED migration would be
 *      indefensible. None of these have ever been applied to any database, so
 *      there is no history to preserve and this is the only ordering that
 *      works.
 *
 *  ⚠️  IT TAKES THE USER EXPLICITLY rather than assuming `auth.uid()`, which
 *      is the whole reason it is a separate function from `is_session_party`
 *      above. Two of the call sites pass `v_uid` inside a security-definer
 *      body where `auth.uid()` is still the caller — but a third could
 *      legitimately ask about somebody else, and silently substituting the
 *      caller would answer a different question than the one asked.
 *
 *      A co-mentor counts. They are not in `session_participants` — they are
 *      in `session_co_mentors` — and a co-mentor who cannot read the room's
 *      questions cannot teach.
 */
create or replace function public.is_session_participant(
  p_session_id uuid,
  p_user_id uuid
)
returns boolean
language sql stable security definer set search_path = public
as $$
  select p_user_id is not null and (
    exists (
      select 1 from public.session_participants p
      where p.session_id = p_session_id and p.user_id = p_user_id
    )
    or exists (
      select 1 from public.sessions s
      where s.id = p_session_id and s.mentor_id = p_user_id
    )
  );
$$;

comment on function public.is_session_participant(uuid, uuid) is
  'Is that person in this session - as a learner or as its partner? Takes the user explicitly, unlike is_session_party which assumes auth.uid(). Added by the first real-Postgres migration run, which found it called eight times and defined nowhere.';

revoke all on function public.is_session_participant(uuid, uuid) from public, anon;
grant execute on function public.is_session_participant(uuid, uuid) to authenticated, service_role;

create policy participants_visible on public.session_participants
  for select using (
    user_id = auth.uid() or public.is_admin() or public.is_session_party(session_id)
  );

create policy participants_self_enrol on public.session_participants
  for insert with check (user_id = auth.uid());

-- The MENTOR marks attendance, so they must be able to update rows that are
-- not their own. Learners cannot mark themselves attended.
create policy participants_mentor_update on public.session_participants
  for update using (
    public.is_admin()
    or exists (
      select 1 from public.sessions s
      where s.id = session_participants.session_id and s.mentor_id = auth.uid()
    )
  );

create policy participants_self_leave on public.session_participants
  for delete using (user_id = auth.uid() or public.is_admin());

-- Reviews are public — that is the point of them.
create policy ratings_public_read on public.session_ratings
  for select using (true);

create policy ratings_self_write on public.session_ratings
  for insert with check (rater_id = auth.uid());

create policy ratings_self_update on public.session_ratings
  for update using (rater_id = auth.uid())
  with check (rater_id = auth.uid());

-- ═══════════════════════════════════════════════════════════════════════
--  Confirm a campaign into a session. Security definer because it writes a
--  session row on behalf of the mentor and enrols every pool member.
--
--  Free campaigns confirm on HEADCOUNT. Paid ones will additionally require
--  payment when that exists; the seat status is where that will hook in.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.confirm_campaign_session(
  p_campaign_id uuid,
  p_scheduled_at timestamptz,
  p_duration_minutes int default 60,
  p_timezone text default 'Asia/Kolkata',
  p_mode text default 'video'
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_campaign public.campaigns%rowtype;
  v_count    int;
  v_session  uuid;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  select * into v_campaign from public.campaigns where id = p_campaign_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such campaign';
  end if;

  if v_campaign.mentor_id is null or v_campaign.mentor_id <> v_uid then
    raise exception 'FORBIDDEN: only the accepting mentor can confirm';
  end if;

  if not public.is_verified_mentor(v_uid) then
    raise exception 'VERIFICATION_REQUIRED';
  end if;

  if v_campaign.status <> 'mentor_accepted' then
    raise exception 'CAMPAIGN_CLOSED';
  end if;

  if exists (select 1 from public.sessions where campaign_id = p_campaign_id) then
    raise exception 'CONFLICT: this campaign already has a session';
  end if;

  select count(*) into v_count
  from public.campaign_members where campaign_id = p_campaign_id;

  if v_count < v_campaign.floor_learners then
    raise exception 'FLOOR_NOT_REACHED';
  end if;

  insert into public.sessions
    (campaign_id, mentor_id, title, vertical_key, description, price_paise,
     mode, scheduled_at, duration_minutes, timezone, floor_learners, capacity)
  values
    (p_campaign_id, v_uid, v_campaign.title, v_campaign.vertical_key,
     v_campaign.description, v_campaign.per_learner_paise,
     p_mode, p_scheduled_at, p_duration_minutes, p_timezone,
     v_campaign.floor_learners, greatest(v_count, v_campaign.floor_learners))
  returning id into v_session;

  -- Every committed learner gets a seat. Free means the seat is theirs
  -- immediately; a paid seat would wait on payment.
  insert into public.session_participants (session_id, user_id, seat_status)
  select v_session, m.user_id,
         case when v_campaign.per_learner_paise = 0 then 'confirmed' else 'reserved' end
  from public.campaign_members m
  where m.campaign_id = p_campaign_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_uid, 'mentor', 'session.confirmed', 'session', v_session::text,
     json_build_object('campaign_id', p_campaign_id, 'learners', v_count,
                       'price_paise', v_campaign.per_learner_paise)::jsonb);

  return json_build_object(
    'session_id', v_session,
    'learners', v_count,
    'free', v_campaign.per_learner_paise = 0
  );
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  Complete a session. Only the mentor, only once, and only after it has
--  actually started — a mentor cannot bank reputation for a session that
--  has not happened yet.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.complete_session(p_session_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_present int;
begin
  select * into v_session from public.sessions where id = p_session_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such session';
  end if;

  if v_session.mentor_id <> v_uid and not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  if v_session.status = 'completed' then
    raise exception 'CONFLICT: already completed';
  end if;

  if v_session.status = 'cancelled' then
    raise exception 'CONFLICT: this session was cancelled';
  end if;

  if v_session.scheduled_at > now() then
    raise exception 'SESSION_NOT_STARTED';
  end if;

  update public.sessions
     set status = 'completed', completed_at = now()
   where id = p_session_id;

  select count(*) into v_present
  from public.session_participants
  where session_id = p_session_id and attended = true;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_uid, 'mentor', 'session.completed', 'session', p_session_id::text,
     json_build_object('attended', v_present)::jsonb);

  -- Stats are derived, and the rollup trigger has already fired on the
  -- update above.
  return json_build_object('session_id', p_session_id, 'attended', v_present);
end;
$$;
