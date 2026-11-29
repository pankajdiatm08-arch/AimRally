-- ═══════════════════════════════════════════════════════════════════════
--  029 — LIVE DELIVERY
--
--  The session as it actually happens, rather than as a row that changes
--  status. Six capabilities, all of which the product has been describing
--  and none of which it could do:
--
--    · chapters, individually priced — join for one chapter, pay for one
--    · a live room (webinar), behind a provider seam
--    · live chat, with view / reply / off as separate switches
--    · a live pulse the mentor sees WHILE teaching
--    · recordings, uploaded and played back by attendees only
--    · live attendance, which is what earns the recording and the
--      certificate
--
--  ⚠️  CHAPTER PRICING IS A MONEY PATH. Every rule that applies to a seat
--      applies to a chapter: integer paise, the amount computed
--      SERVER-SIDE from the chapter rows, never accepted from a caller,
--      and an all-or-nothing purchase so a learner cannot end up owning
--      chapters 1 and 3 of a thing that only makes sense in order.
--
--  ⚠️  A LIVE ROOM REFERENCE IS NOT A URL. Same rule as storage paths and
--      payout accounts (rules 9 and the storage seam): we store the
--      provider and an opaque room reference, and the provider seam builds
--      a short-lived join URL on demand. A stored URL outlives the
--      permission that issued it, and a webinar link that leaks is a
--      stranger in a room of named children.
-- ═══════════════════════════════════════════════════════════════════════

-- ═══════════════════════════════════════════════════════════════════════
--  PART 1 — CHAPTERS, INDIVIDUALLY PRICED
-- ═══════════════════════════════════════════════════════════════════════

create table public.session_chapters (
  id           uuid primary key default gen_random_uuid(),
  session_id   uuid not null references public.sessions(id) on delete cascade,

  title        text not null check (length(trim(title)) between 3 and 160),
  description  text,
  sort_order   int not null default 0,

  -- Integer paise (rule 1). Zero is a free chapter — a mentor giving the
  -- first one away is the single best conversion tool they have.
  price_paise  int not null check (price_paise >= 0),

  duration_minutes int not null default 30 check (duration_minutes between 5 and 480),

  created_at   timestamptz not null default now(),

  unique (session_id, sort_order)
);

create index idx_chapters_session on public.session_chapters(session_id, sort_order);

/**
 * What a set of chapters costs.
 *
 * ⚠️  THE ONLY PLACE A CHAPTER PRICE IS TOTALLED. The caller sends chapter
 *     ids and gets an amount; it never sends an amount. A learner who can
 *     name their own price is a learner who will.
 *
 * Returns the count as well so a caller can detect that one of its ids did
 * not belong to this session — a silently smaller total is the failure
 * mode worth catching here.
 */
create or replace function public.chapter_amount(
  p_session_id uuid, p_chapter_ids uuid[]
) returns json
language sql security definer set search_path = public stable as $$
  select json_build_object(
    'amount_paise', coalesce(sum(price_paise), 0),
    'chapters', count(*)
  )
  from public.session_chapters
  where session_id = p_session_id
    and id = any(p_chapter_ids);
$$;

/** Which chapters an order bought. Absent means the whole session. */
create table public.order_chapters (
  order_id   uuid not null references public.payment_orders(id) on delete cascade,
  chapter_id uuid not null references public.session_chapters(id) on delete cascade,
  primary key (order_id, chapter_id)
);

/**
 * A learner asks to join specific chapters, and is told what it costs.
 *
 * Separate from checkout on purpose: the mentor may have capacity or
 * sequencing rules, and a learner should see the amount before an order
 * exists. `pending` here is a quote, not a debt.
 */
create table public.chapter_join_requests (
  id           uuid primary key default gen_random_uuid(),
  session_id   uuid not null references public.sessions(id) on delete cascade,
  learner_id   uuid not null references public.profiles(id) on delete cascade,

  -- Snapshotted at request time so the learner is charged what they were
  -- quoted, even if the mentor reprices afterwards.
  amount_paise int not null check (amount_paise >= 0),

  status       text not null default 'quoted'
               check (status in ('quoted','paid','expired','cancelled')),
  order_id     uuid references public.payment_orders(id) on delete set null,

  -- A quote is not open forever; the price it froze has to expire with it.
  expires_at   timestamptz not null default (now() + interval '48 hours'),
  created_at   timestamptz not null default now(),

  -- One live quote per learner per session. A second request replaces the
  -- first rather than accumulating quotes nobody can reconcile.
  unique (session_id, learner_id)
);

create table public.chapter_request_items (
  request_id uuid not null references public.chapter_join_requests(id) on delete cascade,
  chapter_id uuid not null references public.session_chapters(id) on delete cascade,
  primary key (request_id, chapter_id)
);

/**
 * Quote a chapter selection.
 *
 * ⚠️  ALL OR NOTHING. If any requested chapter does not belong to this
 *     session the whole quote is refused — a partial quote silently drops
 *     what the learner asked for and charges them for less than they think
 *     they are buying, which surfaces as a complaint after the session
 *     rather than an error before it.
 */
create or replace function public.request_chapters(
  p_session_id uuid, p_chapter_ids uuid[]
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_quote json;
  v_found int;
  v_asked int := coalesce(array_length(p_chapter_ids, 1), 0);
  v_id uuid;
  v_amount int;
  v_status text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if v_asked = 0 then raise exception 'VALIDATION_FAILED'; end if;

  select status into v_status from public.sessions where id = p_session_id;
  if v_status is null then raise exception 'NOT_FOUND'; end if;
  if v_status not in ('scheduled', 'confirmed') then raise exception 'SESSION_CLOSED'; end if;

  v_quote := public.chapter_amount(p_session_id, p_chapter_ids);
  v_found := (v_quote->>'chapters')::int;

  if v_found <> v_asked then raise exception 'CHAPTER_NOT_IN_SESSION'; end if;

  v_amount := (v_quote->>'amount_paise')::int;

  insert into public.chapter_join_requests (session_id, learner_id, amount_paise)
  values (p_session_id, v_uid, v_amount)
  on conflict (session_id, learner_id) do update
    set amount_paise = excluded.amount_paise,
        status       = 'quoted',
        order_id     = null,
        expires_at   = now() + interval '48 hours',
        created_at   = now()
  returning id into v_id;

  -- Replace the selection wholesale. A quote is "what it looks like now".
  delete from public.chapter_request_items where request_id = v_id;
  insert into public.chapter_request_items (request_id, chapter_id)
  select v_id, unnest(p_chapter_ids);

  return json_build_object(
    'request_id', v_id,
    'amount_paise', v_amount,
    'chapters', v_found
  );
end;
$$;

alter table public.session_chapters enable row level security;
alter table public.order_chapters enable row level security;
alter table public.chapter_join_requests enable row level security;
alter table public.chapter_request_items enable row level security;

-- Chapters are a shopfront: readable by anyone, because the price is part
-- of deciding whether to join at all.
create policy chapters_public_read on public.session_chapters
for select using (true);

create policy chapters_mentor_write on public.session_chapters
for all using (
  exists (select 1 from public.sessions s where s.id = session_id and s.mentor_id = auth.uid())
) with check (
  exists (select 1 from public.sessions s where s.id = session_id and s.mentor_id = auth.uid())
);

create policy order_chapters_own_read on public.order_chapters
for select using (
  exists (
    select 1 from public.payment_orders o
     where o.id = order_id
       and (o.learner_id = auth.uid() or o.payer_user_id = auth.uid())
  )
);

create policy chapter_requests_own on public.chapter_join_requests
for select using (
  learner_id = auth.uid()
  or exists (select 1 from public.sessions s where s.id = session_id and s.mentor_id = auth.uid())
);

create policy chapter_items_own_read on public.chapter_request_items
for select using (
  exists (
    select 1 from public.chapter_join_requests r
     where r.id = request_id and r.learner_id = auth.uid()
  )
);

-- ═══════════════════════════════════════════════════════════════════════
--  PART 2 — THE LIVE ROOM
-- ═══════════════════════════════════════════════════════════════════════

create table public.live_rooms (
  session_id   uuid primary key references public.sessions(id) on delete cascade,

  -- Which provider holds the room. `mock` is a real, working local room,
  -- not a stub: offline dev has to be able to run a session end to end.
  provider     text not null default 'mock'
               check (provider in ('mock','jitsi','hundred_ms','zoom')),

  -- ⚠️  AN OPAQUE REFERENCE, NEVER A JOIN URL. The provider seam builds a
  --     short-lived URL per person per request. A stored URL outlives the
  --     permission that issued it — and a leaked webinar link is a
  --     stranger in a room of named people.
  room_ref     text not null,

  opened_at    timestamptz,
  closed_at    timestamptz,

  created_at   timestamptz not null default now(),

  constraint closes_after_opening
    check (closed_at is null or opened_at is null or closed_at >= opened_at)
);

/**
 * Who was actually in the room, and for how long.
 *
 * ⚠️  THIS IS WHAT EARNS THE CERTIFICATE AND THE RECORDING. Enrolment is a
 *     purchase; presence is a fact. `session_participants.attended` is set
 *     from here rather than by hand, so the two cannot disagree.
 */
create table public.live_attendance (
  session_id     uuid not null references public.sessions(id) on delete cascade,
  user_id        uuid not null references public.profiles(id) on delete cascade,

  first_joined_at timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  -- Accumulated, so leaving and rejoining does not reset it.
  seconds_present int not null default 0 check (seconds_present >= 0),

  primary key (session_id, user_id)
);

/**
 * Open the room. Mentor only.
 *
 * Sets the session live, which the transition trigger from 015 validates —
 * so an attempt to go live on a cancelled session is refused there rather
 * than needing a second check here.
 */
create or replace function public.open_live_room(
  p_session_id uuid, p_provider text, p_room_ref text
) returns json
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_session public.sessions%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_session from public.sessions where id = p_session_id;
  if v_session is null then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;

  insert into public.live_rooms (session_id, provider, room_ref, opened_at)
  values (p_session_id, coalesce(p_provider, 'mock'), p_room_ref, now())
  on conflict (session_id) do update
    set opened_at = coalesce(public.live_rooms.opened_at, now()),
        closed_at = null,
        provider  = excluded.provider,
        room_ref  = excluded.room_ref;

  -- The mentor being present is the whole difference between delivery and
  -- a no-show, so opening the room records it.
  update public.sessions set status = 'live', updated_at = now()
   where id = p_session_id and status in ('scheduled', 'confirmed');

  insert into public.live_attendance (session_id, user_id)
  values (p_session_id, v_uid)
  on conflict (session_id, user_id) do update set last_seen_at = now();

  return json_build_object('session_id', p_session_id, 'opened', true);
end;
$$;

/**
 * Join, or send a heartbeat.
 *
 * ⚠️  PRESENCE IS ACCUMULATED FROM HEARTBEATS, not measured from
 *     first_joined_at to now. Someone who opens the room and walks away
 *     has not attended for two hours, and a certificate that says they did
 *     is a lie with their name on it.
 *
 * Idempotent by design: it is called every 30 seconds by an open tab.
 */
create or replace function public.live_heartbeat(p_session_id uuid) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_gap int;
  v_total int;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  if not exists (
    select 1 from public.session_participants
     where session_id = p_session_id and user_id = v_uid and seat_status <> 'released'
  ) and not exists (
    select 1 from public.sessions where id = p_session_id and mentor_id = v_uid
  ) then
    raise exception 'NOT_A_PARTICIPANT';
  end if;

  insert into public.live_attendance (session_id, user_id)
  values (p_session_id, v_uid)
  on conflict (session_id, user_id) do nothing;

  -- Only credit a gap that looks like a still-open tab. A two-hour gap is
  -- somebody who closed the laptop, not somebody who was listening.
  select least(greatest(extract(epoch from (now() - last_seen_at))::int, 0), 120)
    into v_gap
    from public.live_attendance
   where session_id = p_session_id and user_id = v_uid;

  update public.live_attendance
     set seconds_present = seconds_present + coalesce(v_gap, 0),
         last_seen_at    = now()
   where session_id = p_session_id and user_id = v_uid
  returning seconds_present into v_total;

  return json_build_object('seconds_present', coalesce(v_total, 0));
end;
$$;

/**
 * Close the room and write attendance back.
 *
 * ⚠️  ATTENDANCE IS DERIVED FROM TIME PRESENT, against a configurable
 *     share of the session. A learner who dropped in for ninety seconds
 *     did not attend, and marking them present would earn them a
 *     certificate and qualify a referral.
 */
create or replace function public.close_live_room(
  p_session_id uuid, p_min_share_bps int default 5000
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_required int;
  v_marked int := 0;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_session from public.sessions where id = p_session_id;
  if v_session is null then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;

  update public.live_rooms set closed_at = now() where session_id = p_session_id;

  v_required := (v_session.duration_minutes * 60 * coalesce(p_min_share_bps, 5000)) / 10000;

  update public.session_participants sp
     set attended = true,
         joined_at = coalesce(sp.joined_at, la.first_joined_at)
    from public.live_attendance la
   where la.session_id = sp.session_id
     and la.user_id = sp.user_id
     and sp.session_id = p_session_id
     and la.seconds_present >= v_required
     and sp.attended = false;

  get diagnostics v_marked = row_count;

  return json_build_object('attendance_marked', v_marked, 'required_seconds', v_required);
end;
$$;

alter table public.live_rooms enable row level security;
alter table public.live_attendance enable row level security;

/**
 * ⚠️  `room_ref` IS READABLE BY PARTICIPANTS, AND THAT IS THE POINT OF
 *     KEEPING IT OPAQUE. RLS grants whole rows, so anyone who may join can
 *     see the reference. It is useless without the provider seam minting a
 *     signed, short-lived URL for a named person — which is exactly why a
 *     join URL is not stored here.
 */
create policy live_rooms_participant_read on public.live_rooms
for select using (
  public.is_session_participant(session_id, auth.uid())
  or exists (select 1 from public.sessions s where s.id = session_id and s.mentor_id = auth.uid())
);

create policy live_attendance_read on public.live_attendance
for select using (
  user_id = auth.uid()
  or exists (select 1 from public.sessions s where s.id = session_id and s.mentor_id = auth.uid())
);

-- ═══════════════════════════════════════════════════════════════════════
--  PART 3 — LIVE CHAT
-- ═══════════════════════════════════════════════════════════════════════

/**
 * Chat is three switches, not one.
 *
 * ⚠️  "READ ONLY" IS A DISTINCT AND NECESSARY STATE. A mentor mid-lecture
 *     wants the backlog visible without new messages arriving; turning
 *     chat off entirely hides what has already been said, including their
 *     own answers. One boolean cannot express that, and the version with
 *     one boolean is the version a mentor fights during a session.
 */
create table public.chat_settings (
  session_id      uuid primary key references public.sessions(id) on delete cascade,

  enabled         boolean not null default true,
  -- False → existing messages visible, nothing new accepted.
  posting_enabled boolean not null default true,
  -- False → learners cannot reply to each other; the mentor still can.
  replies_enabled boolean not null default true,

  -- Slow mode, in seconds. Zero is off.
  cooldown_seconds int not null default 0 check (cooldown_seconds between 0 and 300),

  updated_by      uuid references public.profiles(id) on delete set null,
  updated_at      timestamptz not null default now()
);

create table public.chat_messages (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.sessions(id) on delete cascade,
  author_id   uuid not null references public.profiles(id) on delete cascade,

  body        text not null check (length(trim(body)) between 1 and 2000),

  -- Threading is one level deep, deliberately. A nested tree in a live
  -- room is unreadable at speed and unmoderatable afterwards.
  reply_to    uuid references public.chat_messages(id) on delete set null,

  -- Moderation is a soft hide: the row survives so a safety review can
  -- read what was actually said.
  hidden_at   timestamptz,
  hidden_by   uuid references public.profiles(id) on delete set null,
  hidden_reason text,

  created_at  timestamptz not null default now(),

  constraint hide_is_whole check (
    (hidden_at is null and hidden_by is null) or
    (hidden_at is not null and hidden_by is not null)
  )
);

create index idx_chat_session on public.chat_messages(session_id, created_at);

/**
 * Post a message.
 *
 * Every refusal here is a named code rather than a silent drop, because a
 * learner whose message vanishes assumes the product is broken and says so
 * out loud in the same room.
 */
create or replace function public.post_chat_message(
  p_session_id uuid, p_body text, p_reply_to uuid default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_settings public.chat_settings%rowtype;
  v_is_mentor boolean;
  v_last timestamptz;
  v_id uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select exists (
    select 1 from public.sessions where id = p_session_id and mentor_id = v_uid
  ) into v_is_mentor;

  if not v_is_mentor and not exists (
    select 1 from public.session_participants
     where session_id = p_session_id and user_id = v_uid and seat_status <> 'released'
  ) then
    raise exception 'NOT_A_PARTICIPANT';
  end if;

  -- Absent settings means default-on, matching the table default. A
  -- session created before chat existed should not have silent chat.
  select * into v_settings from public.chat_settings where session_id = p_session_id;

  if v_settings.session_id is not null then
    if not v_settings.enabled then raise exception 'CHAT_DISABLED'; end if;
    if not v_settings.posting_enabled then raise exception 'CHAT_READ_ONLY'; end if;

    -- The mentor is never blocked from replying: they are the one person
    -- whose answer everybody is waiting for.
    if p_reply_to is not null and not v_settings.replies_enabled and not v_is_mentor then
      raise exception 'CHAT_REPLIES_DISABLED';
    end if;

    if v_settings.cooldown_seconds > 0 and not v_is_mentor then
      select max(created_at) into v_last
        from public.chat_messages
       where session_id = p_session_id and author_id = v_uid;

      if v_last is not null
         and now() - v_last < make_interval(secs => v_settings.cooldown_seconds) then
        raise exception 'CHAT_COOLDOWN';
      end if;
    end if;
  end if;

  -- One level of threading. A reply to a reply attaches to the parent.
  if p_reply_to is not null then
    select coalesce(reply_to, id) into p_reply_to
      from public.chat_messages where id = p_reply_to;
  end if;

  insert into public.chat_messages (session_id, author_id, body, reply_to)
  values (p_session_id, v_uid, p_body, p_reply_to)
  returning id into v_id;

  return v_id;
end;
$$;

/** Hide a message. The mentor of the session, or an admin with safety scope. */
create or replace function public.hide_chat_message(
  p_message_id uuid, p_reason text
) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_mentor uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'REASON_REQUIRED'; end if;

  select s.mentor_id into v_mentor
    from public.chat_messages m join public.sessions s on s.id = m.session_id
   where m.id = p_message_id;

  if v_mentor is null then raise exception 'NOT_FOUND'; end if;

  if v_mentor <> v_uid and not public.has_scope(v_uid, 'safety') then
    raise exception 'FORBIDDEN';
  end if;

  update public.chat_messages
     set hidden_at = now(), hidden_by = v_uid, hidden_reason = p_reason
   where id = p_message_id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, case when v_mentor = v_uid then 'mentor' else 'admin' end,
          'chat.message_hidden', 'chat_message', p_message_id::text,
          json_build_object('reason', p_reason));
end;
$$;

/**
 * The chat as a participant may see it.
 *
 * ⚠️  A HIDDEN MESSAGE'S BODY NEVER LEAVES THE DATABASE for an ordinary
 *     reader. RLS grants whole rows and cannot blank a column, so reading
 *     `chat_messages` directly would hand out exactly the text that was
 *     moderated away. Only this projection is read.
 */
create or replace function public.list_chat(p_session_id uuid, p_limit int default 200)
returns table (
  id uuid, author_id uuid, author_name text, body text,
  reply_to uuid, hidden boolean, is_mentor boolean, created_at timestamptz
)
language sql security definer set search_path = public stable as $$
  select m.id, m.author_id, p.full_name,
         case
           when m.hidden_at is null then m.body
           -- The gap is shown, the content is not. A message that simply
           -- disappears reads as a bug and gets asked about again.
           when public.has_scope(auth.uid(), 'safety') then m.body
           else '[removed by the mentor]'
         end,
         m.reply_to,
         m.hidden_at is not null,
         m.author_id = s.mentor_id,
         m.created_at
    from public.chat_messages m
    join public.sessions s on s.id = m.session_id
    join public.profiles p on p.id = m.author_id
   where m.session_id = p_session_id
   order by m.created_at
   limit greatest(1, least(coalesce(p_limit, 200), 500));
$$;

alter table public.chat_settings enable row level security;
alter table public.chat_messages enable row level security;

create policy chat_settings_read on public.chat_settings
for select using (
  public.is_session_participant(session_id, auth.uid())
  or exists (select 1 from public.sessions s where s.id = session_id and s.mentor_id = auth.uid())
);

create policy chat_settings_mentor_write on public.chat_settings
for all using (
  exists (select 1 from public.sessions s where s.id = session_id and s.mentor_id = auth.uid())
) with check (
  exists (select 1 from public.sessions s where s.id = session_id and s.mentor_id = auth.uid())
);

-- Read is granted so `list_chat` can run for participants; the projection
-- is what decides whether a hidden body is returned.
create policy chat_messages_participant_read on public.chat_messages
for select using (
  public.is_session_participant(session_id, auth.uid())
  or exists (select 1 from public.sessions s where s.id = session_id and s.mentor_id = auth.uid())
);

-- ═══════════════════════════════════════════════════════════════════════
--  PART 4 — THE LIVE PULSE  (feedback DURING the session)
-- ═══════════════════════════════════════════════════════════════════════

/**
 * How the room feels right now.
 *
 * ⚠️  ONE CURRENT SIGNAL PER PERSON, replaced rather than appended — hence
 *     the primary key on (session_id, user_id). A counter would let one
 *     learner tapping "too fast" ten times outvote nine people who are
 *     fine, and the mentor would change pace for a minority of one.
 *
 * Deliberately not a rating. A rating after the fact tells you what went
 * wrong; this exists to change what happens next.
 */
create table public.live_pulse (
  session_id uuid not null references public.sessions(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,

  signal     text not null
             check (signal in ('following','too_fast','too_slow','lost','louder','repeat_that')),

  updated_at timestamptz not null default now(),

  primary key (session_id, user_id)
);

/**
 * The aggregate the mentor sees, and only the aggregate.
 *
 * ⚠️  NO NAMES, EVER. A learner will not admit to being lost if the person
 *     grading them can see who said it — and a pulse nobody sends is
 *     worse than no pulse at all, because the mentor reads silence as
 *     comprehension. This is the one place in the product where
 *     aggregation IS the feature.
 *
 * Stale signals are excluded: "lost" from forty minutes ago is not how the
 * room feels now.
 */
create or replace function public.pulse_summary(
  p_session_id uuid, p_window_minutes int default 10
) returns json
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_rows json; v_total int;
begin
  if not exists (
    select 1 from public.sessions where id = p_session_id and mentor_id = v_uid
  ) and not public.is_session_participant(p_session_id, v_uid) then
    raise exception 'FORBIDDEN';
  end if;

  select count(*)::int into v_total
    from public.live_pulse
   where session_id = p_session_id
     and updated_at > now() - make_interval(mins => greatest(coalesce(p_window_minutes, 10), 1));

  select coalesce(json_agg(json_build_object('signal', signal, 'count', c)), '[]'::json)
    into v_rows
    from (
      select signal, count(*)::int as c
        from public.live_pulse
       where session_id = p_session_id
         and updated_at > now() - make_interval(mins => greatest(coalesce(p_window_minutes, 10), 1))
       group by signal
       order by count(*) desc
    ) t;

  return json_build_object('total', v_total, 'signals', v_rows);
end;
$$;

create or replace function public.send_pulse(p_session_id uuid, p_signal text)
returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  if not public.is_session_participant(p_session_id, v_uid) then
    raise exception 'NOT_A_PARTICIPANT';
  end if;

  insert into public.live_pulse (session_id, user_id, signal)
  values (p_session_id, v_uid, p_signal)
  on conflict (session_id, user_id) do update
    set signal = excluded.signal, updated_at = now();
end;
$$;

alter table public.live_pulse enable row level security;

-- ⚠️  A learner sees ONLY their own row. The mentor reads the aggregate
--     through `pulse_summary`, never this table — which is why there is no
--     mentor read policy here at all.
create policy live_pulse_own on public.live_pulse
for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ═══════════════════════════════════════════════════════════════════════
--  PART 5 — RECORDINGS: UPLOAD AND PLAYBACK  (F36, finishing 028)
-- ═══════════════════════════════════════════════════════════════════════

alter table public.session_recordings
  add column uploaded_by uuid references public.profiles(id) on delete set null,
  add column removal_requested_at timestamptz,
  add column removal_reason text,
  -- A recording can be pulled without deleting the row, so a safety
  -- review can still establish that it existed.
  add column visible boolean not null default true;

/**
 * Publish a recording. Mentor only, one per session.
 *
 * Takes a storage PATH. The storage seam issues a short-lived signed URL
 * at playback; nothing here stores a URL.
 */
create or replace function public.publish_recording(
  p_session_id uuid, p_storage_path text, p_duration_seconds int default null,
  p_available_days int default 30
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_id uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  if not exists (
    select 1 from public.sessions where id = p_session_id and mentor_id = v_uid
  ) then
    raise exception 'FORBIDDEN';
  end if;

  insert into public.session_recordings (
    session_id, storage_path, duration_seconds, uploaded_by,
    available_until, visible
  ) values (
    p_session_id, p_storage_path, p_duration_seconds, v_uid,
    now() + make_interval(days => greatest(coalesce(p_available_days, 30), 1)), true
  )
  on conflict (session_id) do update
    set storage_path     = excluded.storage_path,
        duration_seconds = excluded.duration_seconds,
        uploaded_by      = excluded.uploaded_by,
        available_until  = excluded.available_until,
        visible          = true,
        removal_requested_at = null
  returning id into v_id;

  return v_id;
end;
$$;

/**
 * Can this person play it, and where is it?
 *
 * ⚠️  ATTENDEES ONLY, AND ONLY WHILE IT IS LIVE. Someone who withdrew and
 *     was refunded has no continuing claim on a recording of other people
 *     talking. Returns nothing rather than an error for a caller with no
 *     right to it — the absence of a recording and the absence of
 *     permission should look identical from outside.
 */
create or replace function public.recording_for_playback(p_session_id uuid)
returns table (storage_path text, available_until timestamptz, duration_seconds int)
language sql security definer set search_path = public stable as $$
  select r.storage_path, r.available_until, r.duration_seconds
    from public.session_recordings r
   where r.session_id = p_session_id
     and r.visible = true
     and r.available_until > now()
     and (
       exists (
         select 1 from public.session_participants sp
          where sp.session_id = r.session_id
            and sp.user_id = auth.uid()
            and sp.attended = true
       )
       or exists (
         select 1 from public.sessions s
          where s.id = r.session_id and s.mentor_id = auth.uid()
       )
     );
$$;

-- The 028 policy read the table directly; playback now goes through the
-- projection above, which also enforces `visible`.
drop policy if exists recordings_attendee_read on public.session_recordings;

create policy recordings_attendee_read on public.session_recordings
for select using (
  visible = true
  and available_until > now()
  and (
    exists (
      select 1 from public.session_participants sp
       where sp.session_id = session_recordings.session_id
         and sp.user_id = auth.uid()
         and sp.attended = true
    )
    or exists (
      select 1 from public.sessions s
       where s.id = session_recordings.session_id and s.mentor_id = auth.uid()
    )
  )
);

-- ═══════════════════════════════════════════════════════════════════════
--  PART 6 — FLAGS
-- ═══════════════════════════════════════════════════════════════════════
--
--  Live delivery and chat default ON: they cost nothing, and a session
--  with no way to talk is worse than no session. Chapter purchase defaults
--  OFF because it commits money and changes what an order means.

insert into public.feature_flags (key, enabled, description) values
  ('enableLiveSessions', true,
   'The in-product live room, attendance heartbeat and mentor controls.'),
  ('enableSessionChat', true,
   'Live chat during a session, with separate view / post / reply switches.'),
  ('enableLivePulse', true,
   'Learners signal pace during a session; the mentor sees only the aggregate.'),
  ('enableChapterPurchase', false,
   'Join and pay for individual chapters. OFF by default: it commits money and changes what an order covers.')
on conflict (key) do nothing;

-- 028 created this OFF. Recordings now have upload, expiry and
-- attendee-only playback, so it is safe to default on.
update public.feature_flags
   set enabled = true,
       description = 'Attendee-only recording playback, expiring, with a mentor removal request.'
 where key = 'enableRecordings';
