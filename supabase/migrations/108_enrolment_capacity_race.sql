-- ═══════════════════════════════════════════════════════════════════════
--  108 — C2: THE ENROLMENT RACE. SESSIONS COULD BE OVERSOLD.
--
--  ⚠️  A MONEY BUG THAT FIRES EXACTLY WHEN THE PLATFORM IS WORKING.
--
--      `src/lib/sessions/service.ts` did this:
--
--        if (summary.seatsLeft <= 0) throw new DataError("SESSION_FULL");
--        await data.sessions.enrol(sessionId, userId, summary.free);
--
--      A read, then a separate write. No row lock, no transaction, and —
--      the part that matters — NO DATABASE CONSTRAINT. `capacity int check
--      (capacity >= 1)` constrains the COLUMN VALUE, not the participant
--      count. `unique (session_id, user_id)` stops one learner booking
--      twice and does nothing about two learners racing.
--
--      N concurrent requests all read seatsLeft = 1. All insert.
--
--      Consequences, in order of cost:
--        · the waitlist (F31) exists to absorb overflow and is bypassed
--        · on a PAID session, money is taken for seats that do not exist —
--          refunds, an abandonment flag against a blameless mentor, and a
--          support incident
--        · it fires during a seasonal surge, i.e. the growth mechanism is
--          the trigger for the defect
--
--  THIS CODEBASE ALREADY KNEW HOW. `076_offline_consulting.sql` counts and
--  raises CAPACITY_REACHED inside the database. Sessions — the core entity —
--  did not get the same treatment, which is the more dangerous omission.
--
--  ENFORCED AT THE ROW, NOT IN THE SERVICE. An application check is a good
--  error message; the trigger is what holds when two requests arrive in the
--  same millisecond, when a future route forgets to check, and when someone
--  calls the RPC directly.
-- ═══════════════════════════════════════════════════════════════════════

/**
 * Refuse an enrolment that would exceed capacity.
 *
 * ⚠️  THE LOCK IS THE POINT. `select ... for update` on the session row
 *     serialises concurrent enrolments for THAT session: the second
 *     transaction blocks until the first commits, then counts a roster that
 *     includes it. Without the lock, both count the same stale roster and
 *     both pass — which is precisely the V16 behaviour.
 *
 *     Locking the SESSION row (not the participants) also means two people
 *     enrolling in DIFFERENT sessions never contend, so this costs nothing
 *     under ordinary load and only serialises the case that must be
 *     serialised.
 *
 *  Counts `reserved` and `confirmed`. A reserved seat is a seat: it is held
 *  while payment completes, and treating it as free is how the same seat
 *  gets sold to two people.
 */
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

  -- On UPDATE, ignore rows that already held a seat: a reserved→confirmed
  -- transition is the same seat, not a new one.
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

  select count(*) into v_taken
  from public.session_participants p
  where p.session_id = new.session_id
    and p.seat_status in ('reserved','confirmed')
    and p.user_id <> new.user_id;  -- exclude self so re-entry is idempotent

  if v_taken >= v_capacity then
    raise exception 'SESSION_FULL: % of % seats are taken', v_taken, v_capacity;
  end if;

  return new;
end;
$$;

create trigger trg_enforce_session_capacity
  before insert or update of seat_status on public.session_participants
  for each row execute function public.enforce_session_capacity();

comment on function public.enforce_session_capacity() is
  'C2. Closes the check-then-act race in the enrolment service. The for-update lock on the session row is what makes concurrent enrolments serialise; the count alone would not.';

/**
 * Seats remaining, counted the same way the trigger counts them.
 *
 * Exists so the UI and the constraint can never disagree about what "full"
 * means — a display that says "2 left" while the trigger refuses is a bug
 * report from a confused learner.
 */
create or replace function public.session_seats_left(p_session_id uuid)
returns int
language sql stable security definer set search_path = public
as $$
  select greatest(0, s.capacity - (
    select count(*)::int from public.session_participants p
    where p.session_id = s.id and p.seat_status in ('reserved','confirmed')
  ))
  from public.sessions s where s.id = p_session_id;
$$;
