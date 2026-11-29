-- ═══════════════════════════════════════════════════════════════════════
--  030 — PHASE G: CLOSE THE PARTIALS
--
--  F32 review moderation · F34 overcommitment guard · F37 mentor
--  withdrawal · F41 fraud controls, plus K4 (what a suspended mentor's
--  learners see) because F32's suspension has no answer without it.
--
--  ⚠️  F37 IS NOT CANCELLATION, AND CONFLATING THEM IS THE WHOLE POINT.
--
--      A mentor who withdraws BEFORE delivering anything has not
--      abandoned a session — they have declined a job. Full refunds, no
--      abandonment flag, and **the pool survives**: it returns to
--      `open_to_mentors` so the learners who assembled it keep their
--      group and can recruit somebody else.
--
--      Treating that as cancellation punishes the honest early exit and
--      destroys the pool, which is the one asset the learners built.
-- ═══════════════════════════════════════════════════════════════════════

-- ═══════════════════════════════════════════════════════════════════════
--  PART 1 — F32: REVIEW MODERATION
-- ═══════════════════════════════════════════════════════════════════════

alter table public.session_ratings
  -- ⚠️  ONE reply, then the review locks. A thread under a review turns
  --     into an argument in public, and the person with more at stake
  --     (the mentor) always wins it — which makes reviews worth less to
  --     the next learner reading them.
  add column mentor_reply       text,
  add column mentor_replied_at  timestamptz,
  -- Soft-hidden pending review. The row survives so a moderator can read
  -- what was actually written.
  add column hidden_at          timestamptz,
  add column hidden_by          uuid references public.profiles(id) on delete set null,
  add column hidden_reason      text,
  add column report_count       int not null default 0 check (report_count >= 0);

create table public.review_reports (
  id          uuid primary key default gen_random_uuid(),
  rating_id   uuid not null references public.session_ratings(id) on delete cascade,
  reporter_id uuid not null references public.profiles(id) on delete cascade,

  reason      text not null
              check (reason in ('inaccurate','abusive','off_topic','not_a_review','personal_data')),
  detail      text,

  status      text not null default 'open'
              check (status in ('open','upheld','dismissed')),
  resolved_by uuid references public.profiles(id) on delete set null,
  resolved_at timestamptz,
  created_at  timestamptz not null default now(),

  -- One report per person per review. A brigade of one is not a signal.
  unique (rating_id, reporter_id)
);

create index idx_review_reports_open on public.review_reports(status, created_at);

/** Report count is derived, never incremented (rule 16). */
create or replace function public.sync_review_report_count() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  v_id := coalesce(new.rating_id, old.rating_id);
  update public.session_ratings
     set report_count = (select count(*) from public.review_reports
                          where rating_id = v_id and status = 'open')
   where id = v_id;
  return null;
end;
$$;

create trigger trg_review_report_count
after insert or update or delete on public.review_reports
for each row execute function public.sync_review_report_count();

/**
 * A mentor replies. Once.
 *
 * The guard is a NOT NULL check on the existing reply rather than a
 * counter: there is no state in which a second reply is correct, so the
 * cheapest possible expression of "one" is the right one.
 */
create or replace function public.reply_to_review(p_rating_id uuid, p_reply text)
returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_rating public.session_ratings%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if coalesce(trim(p_reply), '') = '' then raise exception 'VALIDATION_FAILED'; end if;

  select * into v_rating from public.session_ratings where id = p_rating_id;
  if v_rating.id is null then raise exception 'NOT_FOUND'; end if;
  if v_rating.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;
  if v_rating.mentor_reply is not null then raise exception 'REVIEW_ALREADY_ANSWERED'; end if;

  update public.session_ratings
     set mentor_reply = p_reply, mentor_replied_at = now(), updated_at = now()
   where id = p_rating_id;
end;
$$;

/** Report a review. Any signed-in person who can see it. */
create or replace function public.report_review(
  p_rating_id uuid, p_reason text, p_detail text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_id uuid; v_author uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select rater_id into v_author from public.session_ratings where id = p_rating_id;
  if v_author is null then raise exception 'NOT_FOUND'; end if;
  -- Reporting your own review is a request to delete it, which is a
  -- different action we do not offer.
  if v_author = v_uid then raise exception 'CONFLICT'; end if;

  insert into public.review_reports (rating_id, reporter_id, reason, detail)
  values (p_rating_id, v_uid, p_reason, p_detail)
  on conflict (rating_id, reporter_id) do update set reason = excluded.reason
  returning id into v_id;

  return v_id;
end;
$$;

/**
 * An admin with the safety scope hides or restores a review.
 *
 * ⚠️  HIDING A REVIEW CHANGES A MENTOR'S RATING, so `recompute_mentor_stats`
 *     runs after. A hidden review that still counts toward the average is
 *     the worst of both: invisible to a reader and yet affecting the number
 *     they are shown.
 */
create or replace function public.moderate_review(
  p_rating_id uuid, p_hide boolean, p_reason text
) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_mentor uuid;
begin
  if not public.has_scope(v_uid, 'safety') then raise exception 'SCOPE_REQUIRED'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'REASON_REQUIRED'; end if;

  select mentor_id into v_mentor from public.session_ratings where id = p_rating_id;
  if v_mentor is null then raise exception 'NOT_FOUND'; end if;

  update public.session_ratings
     set hidden_at     = case when p_hide then now() else null end,
         hidden_by     = case when p_hide then v_uid else null end,
         hidden_reason = case when p_hide then p_reason else null end,
         updated_at    = now()
   where id = p_rating_id;

  update public.review_reports
     set status = case when p_hide then 'upheld' else 'dismissed' end,
         resolved_by = v_uid, resolved_at = now()
   where rating_id = p_rating_id and status = 'open';

  perform public.recompute_mentor_stats(v_mentor);

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, 'admin',
          case when p_hide then 'review.hidden' else 'review.restored' end,
          'session_rating', p_rating_id::text,
          json_build_object('reason', p_reason));
end;
$$;

alter table public.review_reports enable row level security;

create policy review_reports_own on public.review_reports
for select using (reporter_id = auth.uid());

-- ═══════════════════════════════════════════════════════════════════════
--  PART 2 — F34: OVERCOMMITMENT GUARD
-- ═══════════════════════════════════════════════════════════════════════

create table public.commitment_settings (
  id                   int primary key default 1 check (id = 1),
  -- What a brand-new mentor may run at once.
  base_concurrent      int not null default 2 check (base_concurrent >= 1),
  -- Earned per clean delivery, up to the ceiling.
  per_clean_delivery   numeric(4,2) not null default 0.5,
  max_concurrent       int not null default 10 check (max_concurrent >= 1),
  -- Minutes either side of a session that must stay free.
  buffer_minutes       int not null default 30 check (buffer_minutes >= 0),
  updated_at           timestamptz not null default now()
);

insert into public.commitment_settings (id) values (1) on conflict do nothing;

/**
 * How many sessions this mentor may have in flight.
 *
 * ⚠️  RISES WITH A CLEAN RECORD, and falls with abandonment. A flat cap
 *     punishes the mentor who has delivered forty sessions exactly as much
 *     as the one who has delivered none — which is both unfair and bad for
 *     supply, the scarce side of this marketplace.
 */
create or replace function public.concurrent_limit(p_mentor_id uuid) returns int
language plpgsql security definer set search_path = public stable as $$
declare
  v public.commitment_settings%rowtype;
  v_clean int;
  v_flags int;
begin
  select * into v from public.commitment_settings where id = 1;
  if v.id is null then return 2; end if;

  select coalesce(sessions_completed, 0), coalesce(abandonment_flags, 0)
    into v_clean, v_flags
    from public.mentor_profiles where user_id = p_mentor_id;

  -- Each abandonment costs two clean deliveries' worth of trust. Cheap to
  -- state, and it makes the incentive obvious to the mentor.
  v_clean := greatest(coalesce(v_clean, 0) - (coalesce(v_flags, 0) * 2), 0);

  return least(
    v.base_concurrent + floor(v_clean * v.per_clean_delivery)::int,
    v.max_concurrent
  );
end;
$$;

/**
 * Refuse a new session that overcommits, or that clashes.
 *
 * A BEFORE trigger rather than a service check: the rule has to hold for
 * campaign acceptance, direct publication and any path added later.
 */
create or replace function public.enforce_commitment_limits() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_active int;
  v_limit  int;
  v_buffer int;
  v_clash  int;
begin
  -- Only guards taking on NEW work. A reschedule is handled by its own
  -- rules, and completing or cancelling must never be blocked.
  if new.status not in ('scheduled', 'confirmed') then return new; end if;
  if tg_op = 'UPDATE' and old.status in ('scheduled', 'confirmed')
     and old.scheduled_at = new.scheduled_at then
    return new;
  end if;

  select buffer_minutes into v_buffer from public.commitment_settings where id = 1;
  v_buffer := coalesce(v_buffer, 30);

  select count(*) into v_active
    from public.sessions
   where mentor_id = new.mentor_id
     and id <> new.id
     and status in ('scheduled', 'confirmed', 'live');

  v_limit := public.concurrent_limit(new.mentor_id);

  if v_active >= v_limit then
    raise exception 'TOO_MANY_ACTIVE_SESSIONS';
  end if;

  -- Overlap, including the buffer. `tstzrange` does the interval maths so
  -- there is no chance of an off-by-one in hand-rolled comparisons.
  select count(*) into v_clash
    from public.sessions s
   where s.mentor_id = new.mentor_id
     and s.id <> new.id
     and s.status in ('scheduled', 'confirmed', 'live')
     and tstzrange(
           s.scheduled_at - make_interval(mins => v_buffer),
           s.scheduled_at + make_interval(mins => s.duration_minutes + v_buffer)
         ) && tstzrange(
           new.scheduled_at,
           new.scheduled_at + make_interval(mins => new.duration_minutes)
         );

  if v_clash > 0 then
    raise exception 'SCHEDULE_CONFLICT';
  end if;

  return new;
end;
$$;

create trigger trg_commitment_limits
before insert or update on public.sessions
for each row execute function public.enforce_commitment_limits();

alter table public.commitment_settings enable row level security;
create policy commitment_settings_read on public.commitment_settings for select using (true);

-- ═══════════════════════════════════════════════════════════════════════
--  PART 3 — F37: MENTOR WITHDRAWAL  (not cancellation)
-- ═══════════════════════════════════════════════════════════════════════

alter table public.sessions
  add column withdrawn_at     timestamptz,
  add column withdrawn_reason text;

/**
 * A mentor steps away from a session they have not started delivering.
 *
 * ⚠️  THREE THINGS THAT MAKE THIS NOT A CANCELLATION:
 *
 *       1. Full refunds, unconditionally — nothing was delivered, so the
 *          non-delivery floor applies and no tier is consulted.
 *       2. NO abandonment flag. Declining a job early is the behaviour we
 *          want; flagging it teaches mentors to hang on and no-show
 *          instead, which is strictly worse for the learners.
 *       3. **The pool survives.** It returns to `open_to_mentors` with its
 *          members intact. The group is the one asset the learners built,
 *          and destroying it punishes them for the mentor's decision.
 *
 * Refused once any milestone is delivered: at that point value has changed
 * hands and this is a cancellation with a refund calculation.
 */
create or replace function public.mentor_withdraw(p_session_id uuid, p_reason text)
returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_delivered int;
  v_refunded int := 0;
  v_result json;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'REASON_REQUIRED'; end if;

  select * into v_session from public.sessions where id = p_session_id;
  if v_session.id is null then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;

  if v_session.status not in ('scheduled', 'confirmed') then
    raise exception 'INVALID_TRANSITION';
  end if;

  select count(*) into v_delivered
    from public.session_deliverables
   where session_id = p_session_id and completed_at is not null;

  if v_delivered > 0 then
    -- Value has changed hands. Cancel it instead, where the refund is
    -- computed rather than assumed.
    raise exception 'MILESTONES_ALREADY_DELIVERED';
  end if;

  update public.sessions
     set status = 'cancelled',
         withdrawn_at = now(),
         withdrawn_reason = p_reason,
         cancelled_at = now(),
         cancelled_by = v_uid,
         cancelled_reason = 'Mentor withdrew before delivery',
         updated_at = now()
   where id = p_session_id;

  -- ⚠️  REUSES `auto_refund_session` rather than looping here. That is the
  --     function 027 wired for non-delivery: it refunds every held order at
  --     100% and is the only place that arithmetic lives. A second refund
  --     loop in this file is a second place to get it wrong, and the two
  --     would drift.
  v_result := public.auto_refund_session(p_session_id);
  v_refunded := coalesce((v_result->>'refunded')::int, 0);

  -- ⚠️  THE POOL SURVIVES. Members stay, the price lock lifts, and it goes
  --     back on the mentor demand feed.
  if v_session.campaign_id is not null then
    update public.campaigns
       set status = 'open_to_mentors', mentor_id = null, mentor_outline = null,
           updated_at = now()
     where id = v_session.campaign_id;
  end if;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, 'mentor', 'session.mentor_withdrew', 'session', p_session_id::text,
          json_build_object('reason', p_reason, 'orders_refunded', v_refunded,
                            'pool_reopened', v_session.campaign_id is not null));

  return json_build_object(
    'orders_refunded', v_refunded,
    'pool_reopened', v_session.campaign_id is not null,
    -- Said explicitly so the caller can tell the mentor, and so nobody
    -- later "fixes" this into an abandonment.
    'abandonment_flag', false
  );
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  PART 4 — F41: FRAUD CONTROLS
-- ═══════════════════════════════════════════════════════════════════════

/**
 * The same document appearing under a DIFFERENT person, or in a different
 * domain for the same person.
 *
 * ⚠️  A HASH COLLISION HERE IS NOT AUTOMATICALLY FRAUD, and the function is
 *     named to say so. Two candidates legitimately submit the same
 *     published result PDF. What it flags is "a human should look", which
 *     is why nothing is blocked and a row is written for review instead.
 */
create table public.identity_flags (
  id            uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.verification_submissions(id) on delete cascade,
  user_id       uuid not null references public.profiles(id) on delete cascade,

  kind          text not null
                check (kind in ('document_reuse_other_person',
                                'document_reuse_other_domain',
                                'multiple_identities')),
  detail        text not null,

  status        text not null default 'open'
                check (status in ('open','cleared','confirmed')),
  reviewed_by   uuid references public.profiles(id) on delete set null,
  reviewed_at   timestamptz,
  created_at    timestamptz not null default now()
);

create index idx_identity_flags_open on public.identity_flags(status, created_at);

create or replace function public.flag_document_reuse() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid;
  v_domain text;
  r record;
begin
  if new.sha256 is null then return new; end if;

  select s.user_id, s.vertical_key into v_user, v_domain
    from public.verification_submissions s where s.id = new.submission_id;

  for r in
    select s.user_id, s.vertical_key
      from public.verification_documents d
      join public.verification_submissions s on s.id = d.submission_id
     where d.sha256 = new.sha256
       and d.submission_id <> new.submission_id
  loop
    if r.user_id <> v_user then
      insert into public.identity_flags (submission_id, user_id, kind, detail)
      values (new.submission_id, v_user, 'document_reuse_other_person',
              'The same document hash was submitted by a different person.');
    elsif r.vertical_key is distinct from v_domain then
      -- Same person, different track. Usually innocent — one result
      -- document can evidence two things — but worth a glance.
      insert into public.identity_flags (submission_id, user_id, kind, detail)
      values (new.submission_id, v_user, 'document_reuse_other_domain',
              format('The same document was already used for the %s track.', r.vertical_key));
    end if;
  end loop;

  return new;
end;
$$;

create trigger trg_flag_document_reuse
after insert on public.verification_documents
for each row execute function public.flag_document_reuse();

alter table public.identity_flags enable row level security;

-- Deliberately no self-read policy: telling somebody their submission was
-- flagged tells them what to change before a human looks.
create policy identity_flags_admin_read on public.identity_flags
for select using (public.has_scope(auth.uid(), 'verification'));

-- ═══════════════════════════════════════════════════════════════════════
--  PART 5 — K4: WHAT A SUSPENDED MENTOR'S LEARNERS SEE
-- ═══════════════════════════════════════════════════════════════════════

alter table public.sessions
  -- Set when the mentor is suspended mid-flight. NOT a cancellation: an
  -- admin decides per session, and the learners are offered a choice
  -- meanwhile.
  add column flagged_for_review_at timestamptz,
  add column flagged_reason        text;

/**
 * Flag every upcoming session of a suspended mentor.
 *
 * ⚠️  NOT SILENTLY CANCELLED, and the reason is NOT disclosed to learners.
 *
 *     Cancelling outright destroys a session an admin might reasonably
 *     reassign, and telling learners *why* a mentor was suspended
 *     publishes an unproven allegation about a named person to a group of
 *     strangers.
 *
 *     So: learners are told the session is under review and offered a full
 *     refund now or a decision shortly. That is the honest position — we
 *     genuinely do not know yet.
 */
create or replace function public.flag_sessions_of_suspended_mentor(
  p_mentor_id uuid, p_reason text
) returns json
language plpgsql security definer set search_path = public as $$
declare v_flagged int;
begin
  update public.sessions
     set flagged_for_review_at = now(),
         flagged_reason = p_reason,
         updated_at = now()
   where mentor_id = p_mentor_id
     and status in ('scheduled', 'confirmed')
     and flagged_for_review_at is null;

  get diagnostics v_flagged = row_count;

  return json_build_object('sessions_flagged', v_flagged);
end;
$$;

/**
 * A learner takes the refund rather than waiting.
 *
 * Full, because the session's delivery is now in doubt through no act of
 * theirs — the tier is not consulted.
 */
create or replace function public.exit_flagged_session(p_session_id uuid)
returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_flagged timestamptz;
  v_order record;
  v_refunded int := 0;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select flagged_for_review_at into v_flagged
    from public.sessions where id = p_session_id;

  if v_flagged is null then raise exception 'CONFLICT'; end if;

  if not exists (
    select 1 from public.session_participants
     where session_id = p_session_id and user_id = v_uid and seat_status <> 'released'
  ) then
    raise exception 'NOT_A_PARTICIPANT';
  end if;

  update public.session_participants
     set seat_status = 'released', response = 'withdrawn'
   where session_id = p_session_id and user_id = v_uid;

  -- Per learner, so this cannot use `auto_refund_session` (which takes the
  -- whole session). The remaining balance is computed rather than assumed:
  -- a partially refunded order must not be refunded twice.
  for v_order in
    select id, (amount_paise - coalesce(refunded_paise, 0)) as outstanding
      from public.payment_orders
     where session_id = p_session_id
       and learner_id = v_uid
       and status in ('paid_held', 'partially_refunded')
  loop
    if v_order.outstanding > 0 then
      perform public.request_refund(
        v_order.id, v_order.outstanding,
        'Learner exited a session under review; full refund'
      );
      v_refunded := v_refunded + 1;
    end if;
  end loop;

  return json_build_object('refunded', v_refunded);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  PART 6 — FLAGS
-- ═══════════════════════════════════════════════════════════════════════
--
--  Review moderation and the commitment guard default ON: both protect
--  somebody, and neither costs anything. The fraud flag is ON because it
--  only writes a row for a human to read — it blocks nothing.

insert into public.feature_flags (key, enabled, description) values
  ('enableReviewModeration', true,
   'Report a review; one mentor reply, after which it locks; safety-scoped hide.'),
  ('enableCommitmentLimits', true,
   'Concurrent-session cap rising with a clean record, and schedule-conflict rejection.'),
  ('enableMentorWithdrawal', true,
   'A mentor may withdraw before delivery: full refunds, no abandonment flag, the pool survives.'),
  ('enableIdentityFlags', true,
   'Flag document reuse for human review. Blocks nothing on its own.')
on conflict (key) do nothing;
