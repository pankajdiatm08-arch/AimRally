-- ═══════════════════════════════════════════════════════════════════════════
--  186 — A class that has already happened is not for sale.
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠️  A PROGRAMME WHOSE EVERY PART HAD FINISHED STILL SHOWED SEATS, "WILL
--     RUN", AND ITS FULL STICKER PRICE.
--
--     `MilestoneProgress` gets this right on its own — it computes which
--     parts are done and hides its offer when none remain. The enclosing
--     page then renders, independently and with no such check:
--
--         Seats left: 11
--         will run
--         ₹1,899
--
--     Neither component is wrong in isolation. The contradiction only exists
--     between them, which is why every test of either one passed. Nothing
--     anywhere asserted the sentence that matters:
--
--         When every part has finished, the class must not present a price,
--         availability, "will run", or a way to buy.
--
--     Found by an external audit, reproduced on this tree against two real
--     seeded classes.
--
-- ⚠️  AND HIDING THE BUTTON WOULD NOT HAVE BEEN A FIX.
--
--     The page is cosmetic; `POST /api/sessions/<id>/checkout` is not. Rule 7
--     says fail closed on payments, so the authority lives here, in the
--     database, and the page merely agrees with it.
--
-- ⚠️  A TRIGGER, NOT A CHECK IN EACH FUNCTION. There are FIVE distinct
--     `insert into payment_orders` sites across 019, 024, 119 and 134 (twice),
--     reaching the table through `create_payment_order`, `create_seat_order`,
--     `claim_payment_request`, series checkout and mid-join quotes. Editing
--     five functions means five chances to miss one now and a sixth caller
--     added later with no guard at all. One trigger covers every path that
--     exists and every path that will.
-- ═══════════════════════════════════════════════════════════════════════════

/**
 * When did this class actually finish?
 *
 * With parts, their ends are DERIVED (119): the class start plus the
 * cumulative durations before each one. So the last part ends at the start
 * plus the sum of every part's minutes — `session_chapters` stores no
 * timestamps of its own, which is exactly why a data-level check for "all
 * parts finished" finds nothing and the contradiction is only visible at
 * render time.
 *
 * `greatest` of the two, deliberately. The parts' total and the class's own
 * declared duration can disagree, and between refusing a sale a moment early
 * and selling something a moment after it ends, only one of those is
 * recoverable by the learner.
 */
create or replace function public.session_ends_at(p_session_id uuid)
returns timestamptz
language sql stable security definer set search_path = public
as $$
  -- ⚠️  `sum()` returns bigint and `make_interval(mins => …)` takes int, so
  --     both arms are cast explicitly. Without the cast this migration
  --     APPLIES against a permissive reading and fails on real Postgres with
  --     "function make_interval(mins => bigint) does not exist" — caught by
  --     the migration chain, which is what it is for.
  select greatest(
    s.scheduled_at + make_interval(mins => coalesce(s.duration_minutes, 0)::int),
    s.scheduled_at + make_interval(mins => coalesce(
      (select sum(c.duration_minutes) from public.session_chapters c
        where c.session_id = s.id), 0)::int)
  )
  from public.sessions s
  where s.id = p_session_id;
$$;

comment on function public.session_ends_at(uuid) is
  'When the last of this class is over. Parts carry no timestamps - their '
  'ends are derived from the class start plus cumulative durations (119, 186).';

/**
 * Is there anything left to sell?
 *
 * Deliberately NOT a question about `status`. A class left `scheduled` after
 * it ran is precisely the case that produced the bug, so a rule keyed on
 * status would have agreed with the bug.
 */
create or replace function public.session_is_sellable(p_session_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.sessions s
    where s.id = p_session_id
      and s.status not in ('cancelled', 'completed')
      and public.session_ends_at(s.id) > now()
  );
$$;

revoke all on function public.session_ends_at(uuid) from public, anon;
grant execute on function public.session_ends_at(uuid) to authenticated, service_role;
revoke all on function public.session_is_sellable(uuid) from public, anon;
grant execute on function public.session_is_sellable(uuid) to authenticated, anon, service_role;

/**
 * The guard itself.
 *
 * ⚠️  INSERT ONLY. An existing order must stay updatable after the class
 *     ends — capture, release, refund and dispute all happen afterwards, and
 *     blocking those would strand money rather than protect it. The rule is
 *     "do not START a purchase for something finished", not "freeze the row".
 */
create or replace function public.refuse_order_for_finished_session()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_ends timestamptz;
begin
  -- Orders that are not against a class at all (advisory, cohort-level) are
  -- outside this rule and must pass through untouched.
  if new.session_id is null then
    return new;
  end if;

  v_ends := public.session_ends_at(new.session_id);
  if v_ends is not null and v_ends <= now() then
    raise exception
      'SESSION_CLOSED: this class finished on % and is no longer for sale',
      to_char(v_ends at time zone 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_no_orders_for_finished_sessions on public.payment_orders;
create trigger trg_no_orders_for_finished_sessions
  before insert on public.payment_orders
  for each row execute function public.refuse_order_for_finished_session();

comment on function public.refuse_order_for_finished_session() is
  'Refuses a NEW order against a class that has already finished. Insert only '
  '- capture, release and refund all legitimately happen afterwards (186).';
