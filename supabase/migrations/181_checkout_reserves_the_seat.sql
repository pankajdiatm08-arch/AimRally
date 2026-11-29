-- ═══════════════════════════════════════════════════════════════════════════
--  181 — Paying for a class takes the seat. One transaction, not two clicks.
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠️  THE MOST COMMERCIALLY IMPORTANT JOURNEY IN THE PRODUCT DID NOT WORK.
--
--     Measured over HTTP as `rahul`, an ordinary learner seeded onto no paid
--     class — which is what every real first-time buyer looks like:
--
--         POST /api/payments/checkout  ->  403 NOT_A_PARTICIPANT
--                                          "take a seat before paying for it"
--
--     `SessionActions.tsx` renders a paid seat as a plain `<a href>` to
--     `/checkout`. It calls nothing. The checkout page creates no seat either.
--     So a button labelled **"Reserve a seat"** made no reservation, and the
--     only path to an order required a `session_participants` row that
--     nothing in the paid flow ever created.
--
--     Every money test passed throughout, because all of them use seeded
--     personas who are ALREADY participants with an ALREADY-SEEDED order — so
--     the function took its idempotent "same order returned" branch and this
--     refusal never fired. Fixture data stood in for the code path.
--
-- ⚠️  WHY THE FIX IS HERE AND NOT IN THE BUTTON.
--
--     Wiring the UI to call `/enrol` first would work for that button and
--     leave the hole open for every other caller — the 64 direct callers of
--     the API, a future screen, a partner integration. Worse, it makes
--     reserving and paying two separate transactions: the seat is taken, the
--     order creation then fails, and the learner holds a seat they are not
--     paying for. There is no sweep that reclaims an unpaid reserved seat.
--
--     Taking the seat INSIDE this function makes it one transaction. plpgsql
--     gives that for free: if the insert into `payment_orders` raises, the
--     seat insert rolls back with it. Nobody ends up holding a seat without
--     an order, or an order without a seat.
--
-- ⚠️  CAPACITY IS ALREADY SAFE, AND CHECKED RATHER THAN ASSUMED.
--
--     108 put `trg_enforce_session_capacity` on `session_participants` as
--     `before insert OR UPDATE OF seat_status`, and it takes `select ... for
--     update` on the session row — so two learners paying for the last seat
--     in the same millisecond serialise, and the second is refused
--     SESSION_FULL. Both branches below are covered by it, including the
--     `on conflict do update` that re-reserves a previously released seat.
--     This function adds no capacity logic of its own; duplicating it here
--     would be a second opinion that can disagree with the trigger.
--
--     The seat is `reserved`, never `confirmed`. 014's comment is the rule:
--     "'reserved' is the free-session seat. A paid seat would become
--     'confirmed' on payment". Payment confirmation is the webhook's job, and
--     nothing here pretends money has arrived.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.create_payment_order(
  p_session_id uuid,
  p_platform_fee_bps int default 0
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_session  public.sessions%rowtype;
  v_fee      integer;
  v_bps      integer;
  v_id       uuid;
  v_existing public.payment_orders%rowtype;
  v_quote    public.chapter_join_requests%rowtype;
  v_amount   integer;
  v_window   boolean;
  v_fee_quote json;
  v_seated   boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND: no such session'; end if;

  -- 119: paying to join late is allowed, but only inside a window the mentor
  -- authorised.
  v_window := exists (
    select 1 from public.session_join_windows w
     where w.session_id = p_session_id and now() between w.opens_at and w.closes_at
  );
  if v_session.status not in ('scheduled','confirmed')
     and not (v_session.status = 'live' and v_window) then raise exception 'SESSION_CLOSED'; end if;

  /**
   * Take the seat if they have not got one. This replaces 019's
   * `NOT_A_PARTICIPANT` refusal, which was correct about the invariant — no
   * order without a seat — and wrong about whose job it was to satisfy it.
   *
   * `on conflict` covers the learner whose seat was released (a withdrawal, a
   * replacement, a ghosting sweep) and who is now paying again: the row
   * exists, so a bare insert would raise 23505. The capacity trigger fires on
   * that update too, so re-reserving cannot oversell.
   */
  select exists (
    select 1 from public.session_participants
     where session_id = p_session_id and user_id = v_uid and seat_status <> 'released'
  ) into v_seated;

  if not v_seated then
    insert into public.session_participants (session_id, user_id, seat_status, enrolled_at)
    values (p_session_id, v_uid, 'reserved', now())
    on conflict (session_id, user_id) do update
      set seat_status = 'reserved', enrolled_at = coalesce(public.session_participants.enrolled_at, now());
  end if;

  select * into v_existing from public.payment_orders
   where session_id=p_session_id and learner_id=v_uid;
  if found then
    return json_build_object('order_id',v_existing.id,'amount_paise',v_existing.amount_paise,
      'platform_fee_paise',v_existing.platform_fee_paise,'platform_fee_bps',v_existing.platform_fee_bps,
      'status',v_existing.status,'created',false,'seat_reserved',v_seated);
  end if;

  -- 119: the frozen quote wins over the sticker price. Someone joining at
  -- chapter three pays for what remains, and pays the amount they were shown.
  select * into v_quote from public.chapter_join_requests
   where session_id=p_session_id and learner_id=v_uid and status='quoted' and expires_at>now();
  v_amount := coalesce(v_quote.amount_paise,v_session.price_paise);
  if v_amount=0 then raise exception 'CONFLICT: there is nothing left to pay for'; end if;

  -- p_platform_fee_bps is intentionally ignored. The database owns money policy.
  v_fee_quote := public.platform_fee_quote_for_session(p_session_id,v_amount,now());
  v_bps := coalesce((v_fee_quote->>'fee_bps')::int,0);
  v_fee := (v_amount::bigint * v_bps / 10000)::int;

  insert into public.payment_orders(
    session_id,learner_id,payer_user_id,mentor_id,amount_paise,platform_fee_paise,mentor_amount_paise,
    platform_fee_bps,platform_fee_rule_id
  ) values (
    p_session_id,v_uid,v_uid,v_session.mentor_id,v_amount,v_fee,v_amount-v_fee,
    v_bps,nullif(v_fee_quote->>'rule_id','')::uuid
  ) returning id into v_id;

  if v_quote.id is not null then
    insert into public.order_chapters(order_id,chapter_id)
      select v_id,chapter_id from public.chapter_request_items where request_id=v_quote.id;
    update public.chapter_join_requests set order_id=v_id where id=v_quote.id;
  end if;

  return json_build_object('order_id',v_id,'amount_paise',v_amount,
    'platform_fee_paise',v_fee,'platform_fee_bps',v_bps,
    'status','created','created',true,'chapter_request_id',v_quote.id,
    'seat_reserved',not v_seated);
end; $$;

revoke all on function public.create_payment_order(uuid,int) from public,anon;
grant execute on function public.create_payment_order(uuid,int) to authenticated;

comment on function public.create_payment_order(uuid,int) is
  'Single-seat self-paid order. Takes a `reserved` seat in the SAME '
  'transaction when the learner has none, so paying for a class is one atomic '
  'act — 019''s NOT_A_PARTICIPANT made the ordinary buy path impossible (181).';
