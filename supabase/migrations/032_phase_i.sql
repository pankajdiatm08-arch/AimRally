-- ═══════════════════════════════════════════════════════════════════════
--  032 — PHASE I: THE GAPS MIGRATION 026 OPENED
--
--  I1 topic moderation · I2 topic merging · I3 follow a topic ·
--  I4 recurring series · I5 the platform fee on a refund
--
--  ⚠️  026 LET ANYONE CREATE ANY TOPIC WITH NO ADMIN IN THE LOOP. That was
--      the right call — gating creation on a human kills the thing topics
--      exist to enable ("I want help with pointers in C" has to be
--      sayable). Three gaps followed, and I1–I3 close them WITHOUT
--      reintroducing the gate:
--
--        · topics stay IMMEDIATELY usable and are reviewed after
--        · blocking removes a topic from search, pickers and the feed while
--          sessions already carrying it keep running
--        · following a topic is the cheapest supply-side intelligence we
--          have: 40 followers and no sessions is a recruitment target with
--          a number attached
--
--  I5 was never specified. The recommendation, implemented: NON-DELIVERY
--  REVERSES THE PLATFORM FEE TOO. We delivered nothing either, and keeping
--  it is the same argument that made "non-refundable on cancellation"
--  unacceptable. On a policy withdrawal, keeping it is defensible — and it
--  is CONFIGURATION, with a test that fails the build on a literal.
-- ═══════════════════════════════════════════════════════════════════════

-- ═══════════════════════════════════════════════════════════════════════
--  PART 1 — I1: TOPIC MODERATION
-- ═══════════════════════════════════════════════════════════════════════

alter table public.topics
  add column blocked_by     uuid references public.profiles(id) on delete set null,
  add column blocked_at     timestamptz,
  add column blocked_reason text,
  -- Null until somebody looks. This is what makes "usable immediately,
  -- reviewed after" observable rather than aspirational.
  add column reviewed_at    timestamptz,
  add column reviewed_by    uuid references public.profiles(id) on delete set null;

create index idx_topics_unreviewed on public.topics(created_at)
  where reviewed_at is null;

/**
 * Creators with a pattern of blocked topics go behind review.
 *
 * Three in thirty days. Not a ban — they can still create, they are simply
 * told it will be looked at first, which is both honest and enough friction
 * to stop the behaviour without stopping the person.
 */
create table public.topic_creator_state (
  user_id            uuid primary key references public.profiles(id) on delete cascade,
  blocked_in_window  int not null default 0 check (blocked_in_window >= 0),
  requires_review    boolean not null default false,
  updated_at         timestamptz not null default now()
);

create or replace function public.topic_creation_requires_review(p_user_id uuid)
returns boolean
language sql security definer set search_path = public stable as $$
  select coalesce(
    (select requires_review from public.topic_creator_state where user_id = p_user_id),
    false
  );
$$;

alter table public.topic_creator_state enable row level security;

-- ⚠️  The person CAN see their own state, and that is deliberate. "Your
--     topics are reviewed before they appear, because three were removed"
--     is information they are owed — telling them is what gives the
--     friction a chance to change the behaviour. Silently queueing their
--     topics would just look broken.
create policy topic_creator_state_own on public.topic_creator_state
for select using (user_id = auth.uid());

/**
 * Block a topic. Safety scope.
 *
 * ⚠️  EXISTING SESSIONS KEEP RUNNING. A topic is a label; withdrawing the
 *     label must not cancel a session somebody has paid for and a mentor
 *     has prepared. So `session_topics` rows survive and only DISCOVERY
 *     filters on status — which is why every read path already joins
 *     `topics` and checks it.
 */
create or replace function public.block_topic(p_slug text, p_reason text)
returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_creator uuid;
  v_recent int;
  v_sessions int;
begin
  if not public.has_scope(v_uid, 'safety') then raise exception 'SCOPE_REQUIRED'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'REASON_REQUIRED'; end if;

  select created_by into v_creator from public.topics where slug = p_slug;
  if not found then raise exception 'NOT_FOUND'; end if;

  update public.topics
     set status = 'blocked', blocked_by = v_uid, blocked_at = now(),
         blocked_reason = p_reason, reviewed_at = now(), reviewed_by = v_uid
   where slug = p_slug;

  select count(*) into v_sessions
    from public.session_topics st
    join public.sessions s on s.id = st.session_id
   where st.topic_slug = p_slug and s.status in ('scheduled', 'confirmed', 'live');

  -- Repeat-offender accounting, on a rolling thirty days.
  if v_creator is not null then
    select count(*) into v_recent
      from public.topics
     where created_by = v_creator
       and status = 'blocked'
       and blocked_at > now() - interval '30 days';

    insert into public.topic_creator_state (user_id, blocked_in_window, requires_review)
    values (v_creator, v_recent, v_recent >= 3)
    on conflict (user_id) do update
      set blocked_in_window = excluded.blocked_in_window,
          requires_review   = excluded.requires_review,
          updated_at        = now();
  end if;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, 'admin', 'topic.blocked', 'topic', p_slug,
          json_build_object('reason', p_reason, 'running_sessions', v_sessions));

  return json_build_object('blocked', true, 'running_sessions_unaffected', v_sessions);
end;
$$;

/** Unblocking is a separate, separately audited action. */
create or replace function public.unblock_topic(p_slug text, p_reason text)
returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if not public.has_scope(v_uid, 'safety') then raise exception 'SCOPE_REQUIRED'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'REASON_REQUIRED'; end if;

  update public.topics
     set status = 'active', blocked_by = null, blocked_at = null, blocked_reason = null
   where slug = p_slug and status = 'blocked';

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, 'admin', 'topic.unblocked', 'topic', p_slug,
          json_build_object('reason', p_reason));
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  PART 2 — I3: FOLLOW A TOPIC   (before merging, which has to move these)
-- ═══════════════════════════════════════════════════════════════════════

create table public.topic_follows (
  user_id    uuid not null references public.profiles(id) on delete cascade,
  topic_slug text not null references public.topics(slug) on delete cascade,
  -- Set once the first session is announced, so nobody is told twice.
  notified_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (user_id, topic_slug)
);

create index idx_topic_follows_slug on public.topic_follows(topic_slug);

alter table public.topic_follows enable row level security;

create policy topic_follows_own on public.topic_follows
for all using (user_id = auth.uid()) with check (user_id = auth.uid());

/**
 * Unmet demand, with a number on it.
 *
 * ⚠️  THE MOST USEFUL QUERY IN THE PRODUCT for deciding who to recruit. A
 *     topic with forty followers and no sessions is not a gap in the
 *     catalogue — it is a specific, quantified ask that a mentor can be
 *     shown and paid for.
 */
create or replace function public.unmet_demand(p_limit int default 30)
returns table (
  slug text, label text, followers int, upcoming_sessions int, learners_interested int
)
language sql security definer set search_path = public stable as $$
  select t.slug, t.label,
         (select count(*)::int from public.topic_follows f where f.topic_slug = t.slug),
         (select count(*)::int
            from public.session_topics st
            join public.sessions s on s.id = st.session_id
           where st.topic_slug = t.slug
             and s.status in ('scheduled', 'confirmed')
             and s.scheduled_at > now()),
         (select count(*)::int from public.learner_topics lt where lt.topic_slug = t.slug)
    from public.topics t
   where t.status = 'active'
   order by
     -- Zero-session topics first, then by follower count. The ordering IS
     -- the recommendation.
     (select count(*) from public.session_topics st
       join public.sessions s on s.id = st.session_id
      where st.topic_slug = t.slug and s.status in ('scheduled','confirmed')
        and s.scheduled_at > now()) asc,
     (select count(*) from public.topic_follows f where f.topic_slug = t.slug) desc
   limit greatest(1, least(coalesce(p_limit, 30), 100));
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  PART 3 — I2: TOPIC MERGING
-- ═══════════════════════════════════════════════════════════════════════

/**
 * Near-duplicates, offered at creation.
 *
 * Trigram similarity would be better and needs `pg_trgm`; this uses a
 * cheap normalised-token overlap so it works on a stock database. Good
 * enough for "pointers in C" → "c-pointers", which is the case that
 * matters.
 */
create or replace function public.similar_topics(p_label text, p_limit int default 5)
returns table (slug text, label text, usage_count int)
language sql security definer set search_path = public stable as $$
  with needle as (
    select regexp_split_to_array(
             lower(regexp_replace(trim(p_label), '[^a-z0-9 ]+', ' ', 'gi')), '\s+'
           ) as words
  )
  select t.slug, t.label, t.usage_count
    from public.topics t, needle n
   where t.status = 'active'
     and exists (
       select 1
         from unnest(n.words) w
        where length(w) > 2
          and t.slug like '%' || w || '%'
     )
   order by t.usage_count desc, t.label
   limit greatest(1, least(coalesce(p_limit, 5), 20));
$$;

/**
 * Merge one topic into another.
 *
 * ⚠️  FOLLOWERS ARE UNIONED, NOT SUMMED. Four follow the source, six the
 *     target, two follow both — the answer is eight, not ten. `on conflict
 *     do nothing` is what makes that true, and it is the scenario most
 *     likely to be got wrong by hand.
 *
 * The old slug survives as a `merged` row pointing at the survivor, so an
 * existing link redirects instead of 404ing.
 */
create or replace function public.merge_topics(
  p_source text, p_target text, p_reason text
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_moved_sessions int;
  v_moved_followers int;
  v_moved_interests int;
  v_moved_mentors int;
begin
  if not public.has_scope(v_uid, 'safety') then raise exception 'SCOPE_REQUIRED'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'REASON_REQUIRED'; end if;
  if p_source = p_target then raise exception 'CONFLICT'; end if;

  if not exists (select 1 from public.topics where slug = p_source) then
    raise exception 'NOT_FOUND';
  end if;
  if not exists (select 1 from public.topics where slug = p_target and status = 'active') then
    raise exception 'NOT_FOUND';
  end if;

  -- Sessions. `do nothing` because a session may already carry both.
  insert into public.session_topics (session_id, topic_slug)
  select session_id, p_target from public.session_topics where topic_slug = p_source
  on conflict do nothing;
  select count(*) into v_moved_sessions from public.session_topics where topic_slug = p_source;
  delete from public.session_topics where topic_slug = p_source;

  -- Followers, UNIONED.
  insert into public.topic_follows (user_id, topic_slug)
  select user_id, p_target from public.topic_follows where topic_slug = p_source
  on conflict do nothing;
  select count(*) into v_moved_followers from public.topic_follows where topic_slug = p_source;
  delete from public.topic_follows where topic_slug = p_source;

  insert into public.learner_topics (user_id, topic_slug)
  select user_id, p_target from public.learner_topics where topic_slug = p_source
  on conflict do nothing;
  select count(*) into v_moved_interests from public.learner_topics where topic_slug = p_source;
  delete from public.learner_topics where topic_slug = p_source;

  insert into public.mentor_topics (user_id, topic_slug)
  select user_id, p_target from public.mentor_topics where topic_slug = p_source
  on conflict do nothing;
  select count(*) into v_moved_mentors from public.mentor_topics where topic_slug = p_source;
  delete from public.mentor_topics where topic_slug = p_source;

  -- The redirect. Kept rather than deleted so an existing link still works.
  update public.topics
     set status = 'merged', merged_into = p_target, reviewed_at = now(), reviewed_by = v_uid
   where slug = p_source;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, 'admin', 'topic.merged', 'topic', p_source,
          json_build_object('into', p_target, 'reason', p_reason,
                            'sessions', v_moved_sessions,
                            'followers', v_moved_followers,
                            'interests', v_moved_interests,
                            'mentor_topics', v_moved_mentors));

  return json_build_object(
    'target', p_target,
    'sessions_moved', v_moved_sessions,
    'followers_moved', v_moved_followers,
    'interests_moved', v_moved_interests,
    'followers_now', (select count(*) from public.topic_follows where topic_slug = p_target)
  );
end;
$$;

/** Follow the survivor of a merge chain, so a redirect resolves once. */
create or replace function public.resolve_topic(p_slug text) returns text
language plpgsql security definer set search_path = public stable as $$
declare v_slug text := p_slug; v_next text; v_hops int := 0;
begin
  loop
    select merged_into into v_next from public.topics where slug = v_slug;
    exit when v_next is null;
    v_slug := v_next;
    v_hops := v_hops + 1;
    -- A cycle should be impossible (no_self_merge, and a merged topic is
    -- never a merge target), but a runaway loop in a stable function would
    -- hang a page render.
    exit when v_hops > 10;
  end loop;
  return v_slug;
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  PART 4 — I4: RECURRING SERIES
-- ═══════════════════════════════════════════════════════════════════════

create table public.session_series (
  id            uuid primary key default gen_random_uuid(),
  mentor_id     uuid not null references public.profiles(id) on delete cascade,

  title         text not null check (length(trim(title)) between 3 and 160),
  vertical_key  text not null references public.verticals(key),
  cadence       text not null default 'weekly' check (cadence in ('daily','weekly','fortnightly')),
  occurrences   int not null check (occurrences between 2 and 52),

  -- Integer paise, per session. A series enrolment is this times the count.
  price_paise   int not null check (price_paise >= 0),

  created_at    timestamptz not null default now()
);

alter table public.sessions
  add column series_id uuid references public.session_series(id) on delete set null,
  add column series_index int;

create index idx_sessions_series on public.sessions(series_id, series_index);

/**
 * One order covering every session in a series.
 *
 * ⚠️  THE REFUND APPLIES PER REMAINING SESSION, NOT TO THE BLOCK. Cancelling
 *     session 3 of 8 refunds one eighth; withdrawing after four have run
 *     refunds four eighths. Treating a series as one indivisible purchase
 *     would mean either refunding everything (unfair to the mentor who
 *     delivered four) or nothing (indefensible).
 */
create table public.series_enrolments (
  id          uuid primary key default gen_random_uuid(),
  series_id   uuid not null references public.session_series(id) on delete cascade,
  learner_id  uuid not null references public.profiles(id) on delete cascade,
  order_id    uuid references public.payment_orders(id) on delete set null,

  -- How many sessions the order paid for, snapshotted. The series may be
  -- extended later; this enrolment covers what was bought.
  sessions_covered int not null check (sessions_covered > 0),
  created_at  timestamptz not null default now(),

  unique (series_id, learner_id)
);

/**
 * Create a series and its sessions in one call.
 *
 * Each session is independently dated, enrollable and cancellable — they
 * simply share an id. Cancelling one must not touch the rest, which is why
 * they are real `sessions` rows rather than a recurrence rule expanded at
 * read time.
 */
create or replace function public.create_series(
  p_title text, p_vertical_key text, p_cadence text, p_occurrences int,
  p_price_paise int, p_first_at timestamptz, p_duration_minutes int default 60,
  p_timezone text default 'Asia/Kolkata', p_floor_learners int default 2,
  p_capacity int default 20
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_series uuid;
  v_step interval;
  v_at timestamptz;
  i int;
  v_created int := 0;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  -- ⚠️  ONE ARGUMENT, NOT TWO. `assert_can_publish_in` (026) reads
  --     auth.uid() itself; it was never defined to take a caller-supplied
  --     user id. The two-argument call below would raise
  --     42883 (function does not exist) on real Postgres every time this
  --     ran — invisible until now because no migration has ever executed
  --     against a real database yet.
  perform public.assert_can_publish_in(p_vertical_key);

  v_step := case p_cadence
              when 'daily' then interval '1 day'
              when 'fortnightly' then interval '14 days'
              else interval '7 days'
            end;

  insert into public.session_series (
    mentor_id, title, vertical_key, cadence, occurrences, price_paise
  ) values (
    v_uid, p_title, p_vertical_key, coalesce(p_cadence, 'weekly'), p_occurrences, p_price_paise
  ) returning id into v_series;

  for i in 1 .. p_occurrences loop
    v_at := p_first_at + (v_step * (i - 1));

    -- The commitment trigger from 030 may refuse a clash. Letting it
    -- propagate is correct: half a series is worse than a clear refusal,
    -- and the whole call is one transaction.
    insert into public.sessions (
      mentor_id, title, vertical_key, price_paise, scheduled_at,
      duration_minutes, timezone, floor_learners, capacity, status,
      series_id, series_index
    ) values (
      v_uid, format('%s — %s of %s', p_title, i, p_occurrences), p_vertical_key,
      p_price_paise, v_at, p_duration_minutes, p_timezone, p_floor_learners,
      p_capacity, 'scheduled', v_series, i
    );

    v_created := v_created + 1;
  end loop;

  return json_build_object('series_id', v_series, 'sessions_created', v_created);
end;
$$;

/** Discovery shows a series ONCE, with its cadence and next date. */
create or replace function public.series_summary(p_series_id uuid)
returns table (
  series_id uuid, title text, cadence text, occurrences int, price_paise int,
  next_at timestamptz, remaining int, enrolled int
)
language sql security definer set search_path = public stable as $$
  select s.id, s.title, s.cadence, s.occurrences, s.price_paise,
         (select min(x.scheduled_at) from public.sessions x
           where x.series_id = s.id and x.scheduled_at > now()
             and x.status in ('scheduled', 'confirmed')),
         (select count(*)::int from public.sessions x
           where x.series_id = s.id and x.scheduled_at > now()
             and x.status in ('scheduled', 'confirmed')),
         (select count(*)::int from public.series_enrolments e where e.series_id = s.id)
    from public.session_series s
   where s.id = p_series_id;
$$;

alter table public.session_series enable row level security;
alter table public.series_enrolments enable row level security;

create policy series_public_read on public.session_series for select using (true);

create policy series_enrolments_own on public.series_enrolments
for select using (
  learner_id = auth.uid()
  or exists (select 1 from public.session_series s
              where s.id = series_id and s.mentor_id = auth.uid())
);

-- ═══════════════════════════════════════════════════════════════════════
--  PART 5 — I5: THE PLATFORM FEE ON A REFUND
-- ═══════════════════════════════════════════════════════════════════════

create table public.fee_refund_policy (
  id                       int primary key default 1 check (id = 1),

  -- ⚠️  NON-DELIVERY REVERSES THE FEE. Not configurable to false, by CHECK:
  --     we delivered nothing either, and keeping a fee for a service nobody
  --     received is the same unfair trade practice that made
  --     "non-refundable on cancellation" unacceptable.
  reverse_on_non_delivery  boolean not null default true,

  -- A learner-initiated withdrawal under a tier is different: they got the
  -- option they paid for and chose not to use it. Defensible either way, so
  -- it is a setting.
  reverse_on_withdrawal    boolean not null default false,

  updated_by               uuid references public.profiles(id) on delete set null,
  updated_at               timestamptz not null default now(),

  constraint non_delivery_always_reverses check (reverse_on_non_delivery = true)
);

insert into public.fee_refund_policy (id) values (1) on conflict do nothing;

/**
 * Is the platform fee returned for this refund reason?
 *
 * ⚠️  RESOLVED FROM CONFIGURATION, NEVER A LITERAL. A unit test scans the
 *     source and fails the build if a fee percentage appears inline —
 *     the same guard already applied to the tax rates in 021.
 */
create or replace function public.fee_reversed_for(p_reason_code text) returns boolean
language sql security definer set search_path = public stable as $$
  select case
    when p_reason_code in ('non_delivery', 'mentor_no_show', 'not_held', 'floor_not_reached')
      then (select reverse_on_non_delivery from public.fee_refund_policy where id = 1)
    else coalesce((select reverse_on_withdrawal from public.fee_refund_policy where id = 1), false)
  end;
$$;

/**
 * What a refund of this size actually returns, split into the mentor's
 * share and ours.
 *
 * The credit note must match what was ACTUALLY returned — a note claiming a
 * full reversal while we kept the fee is a document that misstates a
 * transaction, which is a worse problem than the fee itself.
 */
create or replace function public.refund_breakdown(
  p_order_id uuid, p_refund_paise int, p_reason_code text
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_order public.payment_orders%rowtype;
  v_reverse boolean;
  v_fee_share int;
begin
  select * into v_order from public.payment_orders where id = p_order_id;
  if not found then raise exception 'NOT_FOUND'; end if;

  v_reverse := public.fee_reversed_for(p_reason_code);

  -- The fee proportionate to the refunded share, so a partial refund
  -- returns a partial fee rather than all or none of it.
  v_fee_share := case
    when v_order.amount_paise = 0 then 0
    else (v_order.platform_fee_paise::bigint * p_refund_paise / v_order.amount_paise)::int
  end;

  return json_build_object(
    'refund_paise', p_refund_paise,
    'platform_fee_reversed_paise', case when v_reverse then v_fee_share else 0 end,
    'platform_fee_retained_paise', case when v_reverse then 0 else v_fee_share end,
    'fee_reversed', v_reverse,
    'reason_code', p_reason_code
  );
end;
$$;

alter table public.fee_refund_policy enable row level security;
create policy fee_policy_read on public.fee_refund_policy for select using (true);

-- ═══════════════════════════════════════════════════════════════════════
--  PART 6 — FLAGS
-- ═══════════════════════════════════════════════════════════════════════

insert into public.feature_flags (key, enabled, description) values
  ('enableTopicModeration', true,
   'Block, unblock and merge topics. Blocking hides a topic from discovery; running sessions keep it.'),
  ('enableTopicFollows', true,
   'Follow a topic and hear when the first session publishes. Feeds the unmet-demand list.'),
  ('enableSeries', false,
   'Recurring sessions from one definition. OFF by default: a series enrolment is one order covering many sessions.')
on conflict (key) do nothing;
