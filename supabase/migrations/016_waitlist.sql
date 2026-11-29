-- ═══════════════════════════════════════════════════════════════════════
--  016 — Waitlist (S4.6)
--
--  Today a full session turns a learner away with nothing offered. That is
--  demand walking out of the door at the exact moment it was strongest.
--
--  ⚠️  THE SUBTLE PART, stated plainly: when two participants withdraw at
--      the same instant, two seats must not be offered to two people for
--      one seat. The claim is therefore a CONDITIONAL UPDATE —
--      `update ... where no active offer exists returning *` — and never a
--      read-then-write. A read-then-write here is a race that only shows up
--      in production, with two learners both told the seat is theirs.
--
--  The partial unique index below is the second half of that guarantee: the
--  database physically cannot hold two active offers for one session.
-- ═══════════════════════════════════════════════════════════════════════

create table public.session_waitlist (
  id           uuid primary key default gen_random_uuid(),
  session_id   uuid not null references public.sessions(id) on delete cascade,
  user_id      uuid not null references public.profiles(id) on delete cascade,

  status       text not null default 'waiting'
               check (status in ('waiting','offered','claimed','expired','closed')),

  -- Monotonic per session. Determines offer order.
  position     int not null,

  offered_at   timestamptz,
  -- Feature 31: an offer holds the seat for 12 hours, then passes on.
  offer_expires_at timestamptz,

  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  -- One entry per person per session (F31 scenario 5).
  unique (session_id, user_id)
);

comment on table public.session_waitlist is
  'Ordered queue for a full session. At most ONE active offer per session, enforced by a partial unique index - two simultaneous withdrawals must not promise one seat twice.';

-- The structural half of the race guarantee.
create unique index idx_waitlist_one_active_offer
  on public.session_waitlist (session_id)
  where status = 'offered';

create index idx_waitlist_queue on public.session_waitlist (session_id, position)
  where status = 'waiting';
create index idx_waitlist_expiring on public.session_waitlist (offer_expires_at)
  where status = 'offered';
create index idx_waitlist_user on public.session_waitlist (user_id);

create trigger trg_touch_waitlist before update on public.session_waitlist
  for each row execute function public.touch_updated_at();

alter table public.session_waitlist enable row level security;

create policy waitlist_self_read on public.session_waitlist
  for select using (
    user_id = auth.uid()
    or public.is_admin()
    or exists (select 1 from public.sessions s
               where s.id = session_waitlist.session_id and s.mentor_id = auth.uid())
  );

create policy waitlist_self_join on public.session_waitlist
  for insert with check (user_id = auth.uid() and status = 'waiting');

create policy waitlist_self_leave on public.session_waitlist
  for delete using (user_id = auth.uid() or public.is_admin());

-- Promotion and expiry go through the RPCs below, never a client update.

-- ═══════════════════════════════════════════════════════════════════════
--  Join the waitlist. Idempotent: joining twice keeps your position rather
--  than sending you to the back, which would punish an impatient click.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.join_waitlist(p_session_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_existing public.session_waitlist%rowtype;
  v_session  public.sessions%rowtype;
  v_position int;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then
    raise exception 'NOT_FOUND: no such session';
  end if;
  if v_session.status not in ('scheduled','confirmed') then
    raise exception 'SESSION_CLOSED';
  end if;
  if v_session.mentor_id = v_uid then
    raise exception 'FORBIDDEN: you are the mentor';
  end if;
  if exists (select 1 from public.session_participants
             where session_id = p_session_id and user_id = v_uid
               and seat_status <> 'released') then
    raise exception 'CONFLICT: you already hold a seat';
  end if;

  select * into v_existing from public.session_waitlist
  where session_id = p_session_id and user_id = v_uid;

  if found then
    return json_build_object('position', v_existing.position,
                             'status', v_existing.status, 'created', false);
  end if;

  select coalesce(max(position), 0) + 1 into v_position
  from public.session_waitlist where session_id = p_session_id;

  insert into public.session_waitlist (session_id, user_id, position)
  values (p_session_id, v_uid, v_position);

  return json_build_object('position', v_position, 'status', 'waiting', 'created', true);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  Offer the next seat.
--
--  The conditional insert is the whole point: `where not exists (an active
--  offer)` makes the claim atomic. Two concurrent callers cannot both win,
--  because the second sees the first's row — and if both slip past the
--  check, the partial unique index refuses the second outright.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.offer_next_waitlist_seat(
  p_session_id uuid,
  p_hours      int default 12
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_offered public.session_waitlist%rowtype;
begin
  update public.session_waitlist w
     set status = 'offered',
         offered_at = now(),
         offer_expires_at = now() + make_interval(hours => p_hours)
   where w.id = (
           select id from public.session_waitlist
           where session_id = p_session_id and status = 'waiting'
           order by position
           limit 1
           for update skip locked
         )
     and not exists (
           select 1 from public.session_waitlist active
           where active.session_id = p_session_id and active.status = 'offered'
         )
  returning * into v_offered;

  if not found then
    return json_build_object('offered', false);
  end if;

  return json_build_object(
    'offered', true,
    'user_id', v_offered.user_id,
    'expires_at', v_offered.offer_expires_at
  );
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  Claim an offered seat.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.claim_waitlist_seat(p_session_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_entry   public.session_waitlist%rowtype;
  v_session public.sessions%rowtype;
  v_taken   int;
begin
  select * into v_entry from public.session_waitlist
  where session_id = p_session_id and user_id = v_uid for update;

  if not found then
    raise exception 'NOT_FOUND: you are not on this waitlist';
  end if;
  if v_entry.status <> 'offered' then
    raise exception 'CONFLICT: no seat is currently offered to you';
  end if;
  if v_entry.offer_expires_at <= now() then
    raise exception 'OFFER_EXPIRED';
  end if;

  select * into v_session from public.sessions where id = p_session_id for update;
  select count(*) into v_taken from public.session_participants
  where session_id = p_session_id and seat_status <> 'released';

  if v_taken >= v_session.capacity then
    raise exception 'SESSION_FULL';
  end if;

  insert into public.session_participants (session_id, user_id, seat_status)
  values (p_session_id, v_uid,
          case when v_session.price_paise = 0 then 'confirmed' else 'reserved' end)
  on conflict (session_id, user_id) do update set seat_status = excluded.seat_status;

  update public.session_waitlist set status = 'claimed' where id = v_entry.id;

  return json_build_object('session_id', p_session_id, 'claimed', true);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  Expire stale offers. Called by the sweep.
--
--  The person who let it lapse goes to the BACK of the queue rather than
--  being removed: they asked for a seat, they simply missed one window.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.expire_waitlist_offers()
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_expired int := 0;
  r record;
  v_next int;
begin
  for r in
    select id, session_id from public.session_waitlist
    where status = 'offered' and offer_expires_at <= now()
  loop
    select coalesce(max(position), 0) + 1 into v_next
    from public.session_waitlist where session_id = r.session_id;

    update public.session_waitlist
       set status = 'waiting', position = v_next,
           offered_at = null, offer_expires_at = null
     where id = r.id;

    v_expired := v_expired + 1;

    -- Hand it straight to the next person.
    perform public.offer_next_waitlist_seat(r.session_id);
  end loop;

  return json_build_object('expired', v_expired);
end;
$$;

-- Closing a session closes its waitlist — nobody should sit waiting for a
-- seat in something that already happened.
create or replace function public.close_waitlist_for_session(p_session_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare v_closed int;
begin
  update public.session_waitlist
     set status = 'closed'
   where session_id = p_session_id and status in ('waiting','offered');
  get diagnostics v_closed = row_count;
  return json_build_object('closed', v_closed);
end;
$$;
