-- ═══════════════════════════════════════════════════════════════════════════
--  192 — The capacity gate counts exactly what the display counts.
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠️  188 BROKE 108's OWN STATED INVARIANT, AND 190 ONLY HALF-FIXED IT.
--
--     108 closed the oversell race properly — a `before insert or update`
--     trigger on `session_participants` taking `for update` on the session
--     row, so concurrent enrolments serialise. That is the authoritative
--     gate and it is correct.
--
--     It counts `seat_status in ('reserved','confirmed')`. After 188 a
--     `reserved` row can be EXPIRED, and 190 taught the display and the
--     purchase functions to ignore those — but not this trigger. So:
--
--       · `seats_taken` says a seat is free (the hold lapsed);
--       · the catalogue and the class page show it as free;
--       · `create_payment_order` lets the buyer through;
--       · and the trigger counts the lapsed hold and raises SESSION_FULL.
--
--     108's own comment says exactly why that must not happen: "a display
--     that says '2 left' while the trigger refuses is a bug report from a
--     confused learner." 188 made it true again.
--
-- ⚠️  THE LOCK STAYS. It is the whole reason the trigger exists, and the
--     only thing that makes two simultaneous buyers serialise rather than
--     both reading the same stale roster. `for update` on the session row,
--     unchanged.
--
--     What changes is only WHICH rows count: the same predicate as
--     `seats_taken` (190), so the gate and every display are one definition.
-- ═══════════════════════════════════════════════════════════════════════════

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

  if v_taken >= v_capacity then
    raise exception 'SESSION_FULL: % of % seats are taken', v_taken, v_capacity;
  end if;

  return new;
end;
$$;

comment on function public.enforce_session_capacity() is
  'C2 + 192. Closes the check-then-act race; the for-update lock is what '
  'makes concurrent enrolments serialise. Counts the same rows `seats_taken` '
  'counts, so the gate and the display can never disagree.';

/**
 * 108's seats-remaining helper, brought onto the same definition.
 *
 * It exists so the UI and the constraint cannot disagree about "full" — so
 * leaving it counting expired holds would defeat its entire purpose.
 */
create or replace function public.session_seats_left(p_session_id uuid)
returns int
language sql stable security definer set search_path = public
as $$
  select greatest(0, s.capacity - public.seats_taken(s.id))
    from public.sessions s
   where s.id = p_session_id;
$$;
