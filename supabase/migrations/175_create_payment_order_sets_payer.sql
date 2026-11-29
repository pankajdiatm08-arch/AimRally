-- ═══════════════════════════════════════════════════════════════════════════
--  175 — The ordinary buy path could not create an order at all.
-- ═══════════════════════════════════════════════════════════════════════════
--
-- `create_payment_order` (019) inserts:
--
--     insert into public.payment_orders
--       (session_id, learner_id, mentor_id, amount_paise,
--        platform_fee_paise, mentor_amount_paise)
--
-- Migration **024** then added `payer_user_id`, backfilled it from
-- `learner_id`, and made it NOT NULL — and did not touch 019's insert. So
-- every order created through that function has raised
--
--     23502  null value in column "payer_user_id" of relation
--            "payment_orders" violates not-null constraint
--
-- since 024 shipped. `startCheckout` catches nothing, so `POST
-- /api/payments/checkout` answered **500** and the learner saw
-- "Could not start the payment."
--
-- ⚠️  024'S OWN COMMENT ASSERTS THE OPPOSITE, AND THAT IS THE LESSON:
--
--       "Supersedes create_payment_order for anything multi-seat or
--        paid-by-someone-else. The single-seat self-paid path still works
--        through the old function, which 019 keeps."
--
--     It did not still work. Adding a NOT NULL column supersedes every
--     writer of that table, not only the ones you are thinking about — and
--     the note recording the intention is the reason nobody re-checked.
--
-- ⚠️  WHY NO TEST CAUGHT IT, WHICH IS THE MORE USEFUL HALF:
--
--     `payment_orders.csv` seeds a `paid_held` order for session 0009 and the
--     `learner` persona. All four money journeys use that pair, so the
--     function always took its idempotent "asking twice returns the same
--     order" branch and **the INSERT never ran.** A row of test data was
--     standing in for the code path. Found only by pointing a new journey at
--     a session with no seeded order — 0013 — to exercise the payment sheet.
--
-- Self-paid means payer = learner = `auth.uid()`. Multi-seat and
-- paid-by-someone-else go through `create_seat_order` (024), which sets the
-- column correctly and is unchanged here.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.create_payment_order(
  p_session_id  uuid,
  p_platform_fee_bps int default 0
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_fee     integer;
  v_id      uuid;
  v_existing public.payment_orders%rowtype;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then
    raise exception 'NOT_FOUND: no such session';
  end if;

  if v_session.price_paise = 0 then
    raise exception 'CONFLICT: this session is free - there is nothing to pay';
  end if;
  if v_session.status not in ('scheduled','confirmed') then
    raise exception 'SESSION_CLOSED';
  end if;

  if not exists (
    select 1 from public.session_participants
     where session_id = p_session_id and user_id = v_uid and seat_status <> 'released'
  ) then
    raise exception 'NOT_A_PARTICIPANT: take a seat before paying for it';
  end if;

  -- Idempotent: asking twice returns the same order rather than a second one.
  select * into v_existing from public.payment_orders
   where session_id = p_session_id and learner_id = v_uid;

  if found then
    return json_build_object('order_id', v_existing.id,
                             'amount_paise', v_existing.amount_paise,
                             'status', v_existing.status, 'created', false);
  end if;

  -- The split. Both halves are settled BY the aggregator; neither passes
  -- through us.
  v_fee := (v_session.price_paise * p_platform_fee_bps) / 10000;

  /**
   * `payer_user_id` is the column 024 added and this insert never set. For a
   * single-seat self-paid order the payer IS the learner, so it takes the
   * same `v_uid`. Stated explicitly rather than left to a default, because
   * the column has none — deliberately: 024's comment records that a refund
   * returns to the payer's instrument and the gateway will not send money
   * anywhere else, so guessing who paid is not an acceptable fallback.
   */
  insert into public.payment_orders
    (session_id, learner_id, payer_user_id, mentor_id, amount_paise,
     platform_fee_paise, mentor_amount_paise)
  values
    (p_session_id, v_uid, v_uid, v_session.mentor_id, v_session.price_paise,
     v_fee, v_session.price_paise - v_fee)
  returning id into v_id;

  return json_build_object('order_id', v_id, 'amount_paise', v_session.price_paise,
                           'platform_fee_paise', v_fee, 'status', 'created',
                           'created', true);
end;
$$;
