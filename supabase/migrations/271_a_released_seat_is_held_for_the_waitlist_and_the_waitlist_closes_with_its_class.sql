-- ═══════════════════════════════════════════════════════════════════════
--  271 — A RELEASED SEAT IS HELD FOR THE WAITLIST, AND THE WAITLIST CLOSES
--        WITH ITS CLASS
-- ═══════════════════════════════════════════════════════════════════════
--
--  Found by automating tests/features/waitlist.feature (11 Oct 2026), on
--  PGlite and on QA:
--
--   DEFECT 1b  An offered seat was not held. `enforce_session_capacity`
--              (192:34-93) counts reserved and confirmed seats only, and no
--              seat door looked at an active offer, so a learner who was
--              NOT on the waitlist enrolled into the seat being offered to
--              the first in line.
--   DEFECT 2   `cancel_session` (132:59-140) released every seat and never
--              touched `session_waitlist`. `close_waitlist_for_session`
--              (016:258) existed with no caller, so a cancelled class kept a
--              live queue, and any signed-in user could call it on any
--              class (206 only revoked anon).
--   DEFECT 3   Only `respondToChange` handed a released seat to the
--              waitlist. The paid withdrawal (`request_refund_for_situation`,
--              264:1070-1074) released the seat and nobody was offered it.
--   (DEFECT 1a, nobody being told, is TypeScript: `notify()` is the only
--   sender. This migration adds the service-only outbox it reads.)
--
--  THE FIX, AT THE ROW, NOT IN THE CALLERS (108's reasoning):
--
--   1. The capacity gate counts an active, unexpired offer as a taken seat
--      for everybody except its holder. The refusal is the ordinary
--      SESSION_FULL, with counts only: it never says who holds the offer.
--      `session_seat_counts` and `session_seats_left` count it the same way
--      for the viewer, so the page and the gate cannot disagree (192).
--   2. A seat released from a class that is still open is offered to the
--      next person waiting, by trigger. Every release path, including the
--      paid withdrawal, now hands the seat on. The money functions are NOT
--      redefined: their bodies are hashed before and after, below.
--   3. Taking a seat by any door takes the person off the queue (`claimed`),
--      so an offer never holds a second seat for somebody already seated.
--   4. A class that is cancelled, not held, completed or flagged as a
--      no-show closes its waitlist, by trigger.
--   5. `close_waitlist_for_session` refuses a stranger.
--   6. `waitlist_offer_notices` lists live offers nobody has been told
--      about yet, for `announceWaitlistOffers()` (TypeScript), which sends
--      each through `notify()`. The notification key is the offer itself,
--      so somebody offered a second time after a lapse is told again.
--
--  `offer_next_waitlist_seat`, `join_waitlist` and `claim_waitlist_seat`
--  are not rewritten, so 248's roster rule in them is untouched. The proof
--  asserts it is still there.
-- ═══════════════════════════════════════════════════════════════════════

-- Hashes of the money functions, compared at the end of this file.
create temporary table m271_money_before as
  select p.oid as fn_oid, p.proname::text as fn, md5(p.prosrc) as body
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('request_refund_for_situation', 'request_refund', 'compute_refund',
                       'respond_to_schedule_change', 'cancel_session', 'create_payment_order',
                       'create_seat_order', 'record_payment_event');

-- ── 1. The gate counts a seat held for the waitlist ────────────────────
-- 192's body, with one addition marked 271.
create or replace function public.enforce_session_capacity()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_capacity int;
  v_taken    int;
  v_status   text;
begin
  -- Only seat-holding rows consume capacity.
  if new.seat_status not in ('reserved','confirmed') then
    return new;
  end if;

  -- An UPDATE that does not change the seat's capacity-consuming nature
  -- needs no check: re-confirming a seat somebody already holds is not a
  -- new claim on capacity.
  if tg_op = 'UPDATE' and old.seat_status in ('reserved','confirmed') then
    return new;
  end if;

  select s.capacity, s.status into v_capacity, v_status
  from public.sessions s
  where s.id = new.session_id
  for update;                      -- ← serialises concurrent enrolment

  if v_capacity is null then
    raise exception 'NOT_FOUND: no such session';
  end if;

  /**
   * ⚠️  THE SAME PREDICATE AS `seats_taken` (190), INLINE.
   *
   *     Not a call to `seats_taken` — that function is `stable`, and a
   *     stable function inside a trigger may be evaluated against the
   *     snapshot taken before this statement, which is precisely the stale
   *     roster the `for update` above exists to avoid. The count has to be
   *     a live one in this transaction.
   *
   *     An expired hold does not consume a seat. `user_id <> new.user_id`
   *     excludes self, so re-entry stays idempotent.
   */
  select count(*) into v_taken
  from public.session_participants p
  where p.session_id = new.session_id
    and p.seat_status in ('reserved','confirmed')
    and p.user_id <> new.user_id
    and (
      p.seat_status <> 'reserved'
      -- A reserved row with no deadline predates 188. Count it, rather than
      -- silently freeing a seat somebody may be paying for.
      or p.reserved_until is null
      or p.reserved_until > now()
    );

  -- 271: a seat offered to the first in line is theirs for the offer's
  -- window. It counts as taken for everybody else, inline for the same
  -- reason as above. An expired offer holds nothing, whether or not the
  -- sweep has passed it on (190: the cron is cleanup, never correctness).
  if exists (select 1 from public.session_waitlist w
              where w.session_id = new.session_id
                and w.status = 'offered'
                and w.offer_expires_at > now()
                and w.user_id <> new.user_id) then
    v_taken := v_taken + 1;
  end if;

  -- The refusal names counts only, never who holds an offer.
  if v_taken >= v_capacity then
    raise exception 'SESSION_FULL: % of % seats are taken', v_taken, v_capacity;
  end if;

  return new;
end;
$$;

comment on function public.enforce_session_capacity() is
  'C2 + 192 + 271. Closes the check-then-act race; the for-update lock is what '
  'makes concurrent enrolments serialise. Counts the rows `seats_taken` counts, '
  'plus a live waitlist offer held for somebody else (271).';

-- ── 1b. The display counts it the same way, for the person looking ─────
-- 0 or 1: at most one offer is active per class (016's partial index).
create or replace function public.waitlist_seat_held_for_other(p_session_id uuid, p_user_id uuid)
returns int
language sql stable security definer set search_path = public
as $$
  select case when exists (
    select 1 from public.session_waitlist w
     where w.session_id = p_session_id
       and w.status = 'offered'
       and w.offer_expires_at > now()
       and w.user_id is distinct from p_user_id
  ) then 1 else 0 end;
$$;

revoke all on function public.waitlist_seat_held_for_other(uuid, uuid) from public, anon, authenticated;
grant execute on function public.waitlist_seat_held_for_other(uuid, uuid) to service_role;

comment on function public.waitlist_seat_held_for_other(uuid, uuid) is
  '271: 1 when a live waitlist offer holds a seat for somebody other than this person. '
  'Internal to the seat counts; says nothing about who holds it.';

-- 191's projection. `enrolled` and `meets_floor` are unchanged: an offer is
-- not an enrolment. Only the seats a viewer could take move.
create or replace function public.session_seat_counts(p_session_ids uuid[])
returns table (
  session_id uuid,
  enrolled int,
  seats_left int,
  meets_floor boolean
)
language sql stable security definer set search_path = public
as $$
  select
    s.id,
    public.seats_taken(s.id),
    -- 271: minus a seat held for the first in line, unless that is the viewer.
    greatest(0, s.capacity - public.seats_taken(s.id) - public.waitlist_seat_held_for_other(s.id, auth.uid())),
    public.seats_taken(s.id) >= s.floor_learners
  from public.sessions s
  where s.id = any(p_session_ids);
$$;

create or replace function public.session_seats_left(p_session_id uuid)
returns int
language sql stable security definer set search_path = public
as $$
  select greatest(0, s.capacity - public.seats_taken(s.id)
                     - public.waitlist_seat_held_for_other(s.id, auth.uid()))
    from public.sessions s
   where s.id = p_session_id;
$$;

-- ── 2. A released seat is offered to the next person waiting ───────────
-- The same conditional update as `offer_next_waitlist_seat` (016:135), with
-- no caller check: it is reached only from the trigger below, as the
-- definer. Kept separate so 248's patched lever is not rewritten.
create or replace function public.waitlist_offer_released_seat(p_session_id uuid, p_hours int default 12)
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
           select q.id from public.session_waitlist q
            where q.session_id = p_session_id and q.status = 'waiting'
            order by q.position
            limit 1
            for update skip locked
         )
     and not exists (
           select 1 from public.session_waitlist a
            where a.session_id = p_session_id and a.status = 'offered'
         )
  returning * into v_offered;

  if not found then
    return json_build_object('offered', false);
  end if;
  return json_build_object('offered', true, 'user_id', v_offered.user_id,
                           'expires_at', v_offered.offer_expires_at);
end;
$$;

revoke all on function public.waitlist_offer_released_seat(uuid, int) from public, anon, authenticated;
grant execute on function public.waitlist_offer_released_seat(uuid, int) to service_role;

create or replace function public.hand_released_seat_to_waitlist()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  -- A cancelled or finished class has no seat to hand on: `cancel_session`
  -- sets the status before it releases the seats.
  if not exists (select 1 from public.sessions s
                  where s.id = new.session_id and s.status in ('scheduled','confirmed')) then
    return null;
  end if;
  -- ⚠️  NEVER FAILS THE RELEASE. This fires inside the paid withdrawal and
  --     the chargeback paths; an error here must not roll back a refund.
  --     The sweep's `expire_waitlist_offers` is the second chance.
  begin
    perform public.waitlist_offer_released_seat(new.session_id);
  exception when others then
    raise warning '271: could not offer the released seat in % to the waitlist: %', new.session_id, sqlerrm;
  end;
  return null;
end;
$$;

revoke all on function public.hand_released_seat_to_waitlist() from public, anon, authenticated;

drop trigger if exists trg_hand_released_seat_to_waitlist on public.session_participants;
create trigger trg_hand_released_seat_to_waitlist
  after update of seat_status on public.session_participants
  for each row
  when (old.seat_status in ('reserved','confirmed') and new.seat_status = 'released')
  execute function public.hand_released_seat_to_waitlist();

-- ── 3. Taking a seat takes you off the queue ───────────────────────────
create or replace function public.waitlist_entry_taken_with_seat()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  update public.session_waitlist w
     set status = 'claimed'
   where w.session_id = new.session_id
     and w.user_id = new.user_id
     and w.status in ('waiting','offered');
  return null;
end;
$$;

revoke all on function public.waitlist_entry_taken_with_seat() from public, anon, authenticated;

drop trigger if exists trg_waitlist_entry_taken_with_seat on public.session_participants;
create trigger trg_waitlist_entry_taken_with_seat
  after insert or update of seat_status on public.session_participants
  for each row
  when (new.seat_status in ('reserved','confirmed'))
  execute function public.waitlist_entry_taken_with_seat();

-- ── 4. The waitlist closes with its class ──────────────────────────────
create or replace function public.close_waitlist_with_session()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  update public.session_waitlist w
     set status = 'closed'
   where w.session_id = new.id
     and w.status in ('waiting','offered');
  return null;
end;
$$;

revoke all on function public.close_waitlist_with_session() from public, anon, authenticated;

drop trigger if exists trg_close_waitlist_with_session on public.sessions;
create trigger trg_close_waitlist_with_session
  after update of status on public.sessions
  for each row
  when (new.status in ('cancelled','not_held','completed','mentor_no_show')
        and old.status is distinct from new.status)
  execute function public.close_waitlist_with_session();

-- ── 5. Closing a waitlist by hand is not a stranger's lever ────────────
create or replace function public.close_waitlist_for_session(p_session_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare v_closed int;
begin
  -- 271: the platform, an admin, or the class's partner. It had no check.
  if not (
       (auth.uid() is null and coalesce(auth.jwt() ->> 'role', '') not in ('anon', 'authenticated'))
    or public.is_admin()
    or exists (select 1 from public.sessions s where s.id = p_session_id and s.mentor_id = auth.uid())
  ) then
    raise exception 'FORBIDDEN';
  end if;

  update public.session_waitlist
     set status = 'closed'
   where session_id = p_session_id and status in ('waiting','offered');
  get diagnostics v_closed = row_count;
  return json_build_object('closed', v_closed);
end;
$$;

-- ── 6. The offers nobody has been told about ───────────────────────────
-- The key is the offer: the class and the second it was made. A person
-- offered again after a lapse is a new key, so `notify()` does not dedupe
-- the second offer away. Signed-in callers get nothing (in the body as well
-- as by grant: PGlite re-grants every function).
create or replace function public.waitlist_offer_notices(p_session_id uuid default null)
returns table (
  session_id       uuid,
  user_id          uuid,
  entity_id        text,
  session_title    text,
  offer_expires_at timestamptz
)
language sql stable security definer set search_path = public
as $$
  select w.session_id,
         w.user_id,
         w.session_id::text || ':' || floor(extract(epoch from w.offered_at))::bigint::text,
         s.title,
         w.offer_expires_at
    from public.session_waitlist w
    join public.sessions s on s.id = w.session_id
   where w.status = 'offered'
     and w.offer_expires_at > now()
     and (p_session_id is null or w.session_id = p_session_id)
     and ((auth.uid() is null and coalesce(auth.jwt() ->> 'role', '') not in ('anon', 'authenticated'))
          or public.is_admin())
     and not exists (
           select 1 from public.notification_log n
            where n.user_id = w.user_id
              and n.event_type = 'waitlist_offer'
              and n.entity_id = w.session_id::text || ':' || floor(extract(epoch from w.offered_at))::bigint::text)
   order by w.offered_at
   limit 500;
$$;

revoke all on function public.waitlist_offer_notices(uuid) from public, anon, authenticated;
grant execute on function public.waitlist_offer_notices(uuid) to service_role;

comment on function public.waitlist_offer_notices(uuid) is
  '271: live waitlist offers whose holder has no waitlist_offer notification yet. '
  'Read by announceWaitlistOffers(), which sends each through notify(). Service only.';

-- ── PROOF, in the chain — rolled back ──────────────────────────────────
do $$
declare
  v_track text;
  v_p uuid := gen_random_uuid();   -- the partner
  v_a uuid := gen_random_uuid();   -- seated, withdraws
  v_b uuid := gen_random_uuid();   -- seated
  v_w1 uuid := gen_random_uuid();  -- first in line
  v_w2 uuid := gen_random_uuid();  -- second in line
  v_o uuid := gen_random_uuid();   -- not on the waitlist
  v_k uuid := gen_random_uuid();
  v_row record;
  v_msg text;
  v_n int;
begin
  begin
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);

    select v.key into v_track from public.verticals v
     where v.enabled and v.key <> 'general' order by v.key limit 1;
    if v_track is null then
      raise exception 'wl-271-probe-skip: no enabled track to hold a class';
    end if;

    insert into auth.users (id) select u from unnest(array[v_p, v_a, v_b, v_w1, v_w2, v_o]) u;
    insert into public.profiles (id, full_name)
      select u, '271 probe person' from unnest(array[v_p, v_a, v_b, v_w1, v_w2, v_o]) u
      on conflict (id) do update set full_name = excluded.full_name;
    insert into public.role_memberships (user_id, role, status) values (v_p, 'mentor', 'active')
      on conflict (user_id, role) do nothing;
    insert into public.role_memberships (user_id, role, status)
      select u, 'learner', 'active' from unnest(array[v_a, v_b, v_w1, v_w2, v_o]) u
      on conflict (user_id, role) do nothing;

    insert into public.sessions
      (id, mentor_id, title, vertical_key, price_paise, mode, language,
       scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
    values (v_k, v_p, '271 probe full class', v_track, 0, 'video', 'en',
            now() + interval '7 days', 60, 'Asia/Kolkata', 1, 2, 'scheduled');
    insert into public.session_participants (session_id, user_id, seat_status)
    values (v_k, v_a, 'confirmed'), (v_k, v_b, 'confirmed');
    insert into public.session_waitlist (session_id, user_id, position)
    values (v_k, v_w1, 1), (v_k, v_w2, 2);

    -- A releases: the first in line is offered it, for 12 hours.
    update public.session_participants set seat_status = 'released'
     where session_id = v_k and user_id = v_a;
    select * into v_row from public.session_waitlist where session_id = v_k and user_id = v_w1;
    if v_row.status <> 'offered' then
      raise exception '271: a released seat was not offered to the first in line (%)', v_row.status;
    end if;
    if abs(extract(epoch from (v_row.offer_expires_at - v_row.offered_at)) - 43200) > 1 then
      raise exception '271: the offer is not held for 12 hours';
    end if;
    if (select status from public.session_waitlist where session_id = v_k and user_id = v_w2) <> 'waiting' then
      raise exception '271: the second in line was offered a seat too';
    end if;

    -- The platform is owed a notice for it, under the offer's own key.
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    select count(*) into v_n from public.waitlist_offer_notices(v_k) n
     where n.user_id = v_w1 and n.entity_id like v_k::text || ':%';
    if v_n <> 1 then raise exception '271: the offer is not listed for its notice (%)', v_n; end if;
    -- A signed-in caller is told nothing.
    perform set_config('request.jwt.claim.sub', v_o::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_o::text, 'role', 'authenticated')::text, true);
    if exists (select 1 from public.waitlist_offer_notices(null)) then
      raise exception '271: a signed-in stranger can read the waitlist offer notices';
    end if;

    -- The outsider sees no seat and is refused one, without learning who holds it.
    if (select c.seats_left from public.session_seat_counts(array[v_k]) c) <> 0
       or public.session_seats_left(v_k) <> 0 then
      raise exception '271: the held seat is shown to an outsider as free';
    end if;
    begin
      insert into public.session_participants (session_id, user_id, seat_status) values (v_k, v_o, 'confirmed');
      raise exception '271: an outsider took the seat held for the first in line';
    exception when others then
      v_msg := sqlerrm;
      if v_msg like '271:%' then raise; end if;
      if v_msg not like 'SESSION_FULL%' then raise exception '271: the outsider was refused for the wrong reason: %', v_msg; end if;
      if position(v_w1::text in v_msg) > 0 then raise exception '271: the refusal names the offer holder'; end if;
    end;

    -- The holder sees the seat, takes it by the ordinary door, and leaves the queue.
    perform set_config('request.jwt.claim.sub', v_w1::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_w1::text, 'role', 'authenticated')::text, true);
    if (select c.seats_left from public.session_seat_counts(array[v_k]) c) <> 1 then
      raise exception '271: the offer holder is not shown the seat held for them';
    end if;
    insert into public.session_participants (session_id, user_id, seat_status) values (v_k, v_w1, 'confirmed');
    if (select status from public.session_waitlist where session_id = v_k and user_id = v_w1) <> 'claimed' then
      raise exception '271: taking the seat left the holder on the queue';
    end if;

    -- A stranger cannot close the waitlist by hand.
    perform set_config('request.jwt.claim.sub', v_o::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_o::text, 'role', 'authenticated')::text, true);
    begin
      perform public.close_waitlist_for_session(v_k);
      raise exception '271: a stranger closed a class''s waitlist';
    exception when others then
      if sqlerrm like '271:%' then raise; end if;
      if sqlerrm not like 'FORBIDDEN%' then raise exception '271: refused for the wrong reason: %', sqlerrm; end if;
    end;

    -- The partner cancels: the waitlist closes with the class.
    perform set_config('request.jwt.claim.sub', v_p::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_p::text, 'role', 'authenticated')::text, true);
    perform public.cancel_session(v_k, '271 probe cancellation');
    if (select status from public.session_waitlist where session_id = v_k and user_id = v_w2) <> 'closed' then
      raise exception '271: the class was cancelled and its waitlist is still open';
    end if;
    if exists (select 1 from public.session_waitlist where session_id = v_k and status = 'offered') then
      raise exception '271: a cancelled class still offers a seat';
    end if;

    raise exception 'wl-271-probe-rollback';
  exception when others then
    if sqlerrm like 'wl-271-probe-rollback%' then
      raise notice '271: a released seat is offered to the first in line for 12 hours, held from an outsider without naming its holder, shown only to its holder, taken off the queue when taken, and closed with its class - all rolled back';
    elsif sqlerrm like 'wl-271-probe-skip%' then
      raise notice '271: waitlist probe SKIPPED - %', sqlerrm;
    else
      raise;
    end if;
  end;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
end $$;

-- ── PROOF: 248's roster rule survives, and no money function changed ───
do $$
declare
  v_fn text;
  v_changed text[];
begin
  foreach v_fn in array array['join_waitlist', 'claim_waitlist_seat'] loop
    if position('may_hold_seat' in (select p.prosrc from pg_proc p
                                      where p.proname = v_fn and p.pronamespace = 'public'::regnamespace)) = 0 then
      raise exception '271: % lost 248''s roster rule', v_fn;
    end if;
  end loop;
  if position('-- 248' in (select p.prosrc from pg_proc p
                             where p.proname = 'offer_next_waitlist_seat' and p.pronamespace = 'public'::regnamespace)) = 0 then
    raise exception '271: offer_next_waitlist_seat lost 248''s caller check';
  end if;

  -- By oid: a function redefined in place keeps its oid, and overloads stay apart.
  select array_agg(b.fn) into v_changed
    from m271_money_before b
    left join pg_proc p on p.oid = b.fn_oid
   where p.oid is null or md5(p.prosrc) <> b.body;
  if cardinality(v_changed) > 0 then
    raise exception '271: money functions changed: %', v_changed;
  end if;
  raise notice '271: 248''s roster rule intact; % money function bodies unchanged',
    (select count(*) from m271_money_before);
end $$;

drop table m271_money_before;
