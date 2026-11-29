-- ═══════════════════════════════════════════════════════════════════════
--  267 · A LAPSED HOLD IS NOT A SEAT · THE REMAINING STAGES PAY WHOEVER
--        TEACHES THEM · OFFERS CLOSE WITH THEIR POOL · THE PLATFORM REFUND
--        ROW CAN BE CHANGED · NO REFUND IS STRANDED FOR WANT OF A PAYMENT ID
-- ═══════════════════════════════════════════════════════════════════════
--
-- Six items handed over after 262-266. Each was verified against the code
-- before anything here was written; the citations are file:line.
--
-- ── 1 · A LAPSED HOLD COUNTED AS THE CALLER'S SEAT ─────────────────────
--
--   create_payment_order (190:110-113) set "seated" for any row that was
--   not `released`, including a `reserved` row whose `reserved_until` had
--   passed. A seated caller skips the capacity check (190:121). 190 itself
--   stopped counting a lapsed hold for everybody ELSE (190:30-45), so:
--
--     · a pool member's 48-hour window lapses (265:648-655);
--     · a stranger buys the place — the member's lapsed row does not count;
--     · the member opens checkout, is "seated", and pays.
--
--   Two people paid for one place. Worse, an EXISTING unpaid order was
--   returned before any seat was looked at (190:103-108), and the capture
--   confirmed every unreleased row (188:333-343) — the capacity trigger
--   does not look at reserved -> confirmed at all (192:51-53). Nothing
--   stopped it at either end, and nothing locked the class (190:87).
--
--   NOW: create_payment_order locks the class row first. A live hold or a
--   confirmed seat pays as before. A lapsed hold is taken again, for one
--   checkout hold, if the class still has room counted under that lock;
--   if it has filled, SEAT_HOLD_LAPSED. The same rule holds for an unpaid
--   order that already exists. At capture, `confirm_paid_seat` confirms a
--   lapsed hold only if the place is still free (under the same lock),
--   otherwise the money is recorded and the order marked unseated exactly
--   as 188 designed for a released seat.
--
--   Two neighbours in the same function, found while proving it and fixed
--   because both strand captured money:
--     · 188:374-382 re-seats a RELEASED row over capacity; 192's trigger
--       refuses that on a full class with SESSION_FULL, which rolled back
--       the whole webhook — the capture was never recorded and the gateway
--       retried for ever. The re-seat now gives way to that refusal and the
--       order is marked unseated and refunded (189).
--     · 188:321-324 moved an order to paid_held only from created,
--       attempted or paid_held. A declined attempt (`payment.failed`)
--       followed by a successful retry on the same gateway order left the
--       money captured and the order `failed` — unreleasable, unrefundable
--       (264's primitive wants captured statuses). `failed` is now captured
--       like the others.
--
-- ── 2 · A PARTLY RELEASED ORDER KEPT PAYING THE PARTNER WHO HANDED OVER ─
--
--   Owner decision, 10 Oct: the remaining stages follow whoever teaches
--   them. release_payout paid `v_order.mentor_id` (040:148-167) and the
--   co-taught path paid the lead as `v_order.mentor_id` (127:470-489).
--   265's handover trigger re-points only orders with nothing released
--   (265:811-822), so an order with stage 1 paid to A kept paying A for
--   stages B taught. The release console already named the CLASS's partner
--   (038:61, 92-98), so finance saw B and the money went to A. And the app
--   chose the Route account as `split.mentorId ?? order.mentorId`
--   (src/lib/payments/service.ts:970, 995) — the order's partner again.
--
--   NOW: `order_release_payee` is the class's current partner (or the
--   order's, for an order on no class). Each release resolves its payee
--   when it happens: released payouts are rows that are never rewritten;
--   KYC, the recovery hold and the payout row all name the payee; the
--   audit row says when the payee followed the class. The co-taught path
--   treats "the lead's share of this stage" as one share whoever was lead
--   when it was paid, so a handover cannot pay a stage's lead share twice.
--   Every stage still comes out of `plan_tranche_release` (040:47-102),
--   which counts every payout on the order whoever it went to, so the
--   order total can never pass what was paid.
--
--   Reachability, stated plainly: a release needs a completed class
--   (040:126, 258:363-364) and a replacement refuses a completed class
--   (130:231), so the product's own paths cannot yet produce a handover
--   after a release. The rule is enforced now for the owner's decision and
--   for the next writer of sessions.mentor_id.
--
-- ── 3 · OPEN OFFERS OUTLIVED THEIR POOL ────────────────────────────────
--
--   Only choose_pool_partner ever closed an offer (265:1183-1192). The
--   sweep expires a pool (src/lib/campaigns/service.ts:478-481) and its
--   offers stayed `open`: the partner's pool page still showed "your
--   offer" (265:1262-1267), and a direct accept with the choice switched
--   off left every other offer open on a taken pool. A trigger now closes
--   them when the pool expires, is cancelled, or is taken directly; the
--   sweep tells each partner once (the notification key is the offer).
--
-- ── 4 · EXPIRED POOLS IN OTHER FEEDS — ALREADY FIXED, NOT CHANGED HERE ─
--
--   Discover, the landing page and the partner demand page all read
--   `campaigns.listByStatus` (discover/page.tsx:97-98, page.tsx:138-139,
--   mentor/demand/page.tsx:50), which 265 filtered at the repository
--   (src/lib/db/repositories/campaigns.ts:491-493). mentor_opportunity_feed
--   has filtered `expires_at > now()` since 103:123 (151:96, and 230:696
--   for the hyper variant); search since 114:143 (234:264). PROOF 1 reads
--   the two live feed bodies to record that.
--
-- ── 5 · set_refund_grant COULD NOT CHANGE THE PLATFORM ROW ─────────────
--
--   `on conflict (scope, subject_id) where subject_id is not null`
--   (158:282) infers only refund_grants_subject_unique (158:231-232). A
--   second platform write collides with refund_grants_platform_unique
--   (158:229-230), which is not an arbiter, so the INSERT raised 23505
--   before the fallback UPDATE (158:293-304) could run. The platform row is
--   now updated first and inserted only when absent; a race to create it
--   ends in an update, not an error.
--
-- ── 6 · A QUEUED REFUND COULD BE STRANDED ──────────────────────────────
--
--   submitQueuedRefund (src/lib/payments/service.ts:841-849) found the
--   captured payment id missing only AFTER the intent was queued
--   (service.ts:718-720) and, for a withdrawal, after the seat was given up
--   (264's request_refund_for_situation). It recorded a gateway failure
--   and threw CONFLICT. The retry sweep (service.ts:904-913) did the same
--   on every pass, and after five 138 marked the refund `failed`
--   (138:122-139): money owed, nothing reserved for it (264:528), no
--   retry (138:184), and nobody told.
--
--   NOW (the TypeScript half refuses BEFORE anything is written): a
--   refund that is already in this state is PARKED — `awaiting_payment_id`,
--   still pending so its money stays reserved, no attempt counted — and is
--   listed for finance in the admin queue and on the reconciliation page.
--   When the order's payment id arrives, a trigger puts parked refunds back
--   in the queue, and revives refunds 138 exhausted for exactly this reason
--   when the order can still cover them. Idempotent throughout.
--
-- ── 7 · A SECOND CAPTURE ON A PAID ORDER WAS ABSORBED ──────────────────
--
--   (Found by the pool end-to-end probe.) The capture branch updated an
--   order already `paid_held`, kept the first payment id (188:321-324) and
--   set `moved_money` unconditionally (188:429). So the gateway's `order.paid`
--   for the SAME payment under a new event id answered "money moved" though
--   nothing changed — and a DIFFERENT payment on an already-paid order, a
--   genuine second charge of the learner, was absorbed the same way: no
--   audit row, no refund, only a payment_events row.
--
--   NOW: an order whose payment id is set has been captured (185 requires
--   one). The same payment again is an economic duplicate — `duplicate`,
--   nothing moved, nothing re-run. A different payment is recorded, audited
--   (`payment.second_capture`) and given back in full through the refund
--   queue: one refund row, keyed `second_capture:<payment id>`, reason
--   `duplicate_charge`, sent against THAT payment (`refunds.gateway_payment_id`,
--   which the retry sweep now reads). It sits outside the order's own
--   books — the order's refundable balance, its policy position and the
--   unseated sweep ignore it, and its `refund.processed` marks the refund
--   without touching the order's refunded amount — because it is money the
--   order never kept. Finance sees it in the same list as item 6.
--
-- ── 8 · A DIRECT ACCEPT LEFT OTHER OFFERS OPEN ─────────────────────────
--
--   With `enablePoolPartnerChoice` off, mentor_accept_campaign (265:547-549)
--   took the pool and closed nothing. Item 3's trigger fires on that same
--   UPDATE, so the standing offers close inside the accept's transaction;
--   PROOF 4 reads `pool_partner_view.myOffer` afterwards.
--
-- ── FUNCTIONS ──────────────────────────────────────────────────────────
--
--   267   create_payment_order(uuid, integer)                body from 190
--   new   confirm_paid_seat(uuid, uuid)                      private
--   267   record_payment_event(text, text, text, integer, boolean, jsonb)
--                                                            body from 188
--   new   order_release_payee(uuid)                          private
--   267   release_payout(uuid, integer)                      body from 040
--   267   release_split_payout(uuid, integer)                body from 127
--   267   repoint_unreleased_orders_to_new_partner()         body from 265
--   new   close_pool_offers_with_the_pool()                  trigger
--   267   set_refund_grant(text, uuid, boolean, boolean, text[], text, boolean, text)
--                                                            body from 158
--   new   park_refund_awaiting_payment_reference(uuid, text) service role
--   new   finance_refunds_needing_attention(integer)         finance
--   new   requeue_refunds_when_payment_reference_arrives()   trigger
--   new   queue_second_capture_refund(uuid, text, integer, text)  private
--   267   queue_refund_intent_internal(uuid, integer, text, text, uuid, text)
--                                                            body from 264
--   267   order_refund_position(uuid)                        body from 264
--   267   queue_unseated_refunds(integer)                    body from 189
--   267   claim_refunds_due_for_submission(integer)          body from 138
--
--   Redefinitions keep their grants (create or replace). New functions are
--   revoked from anon and authenticated BY NAME (225).
--
-- ── PROOFS ─────────────────────────────────────────────────────────────
--
--   PROOF 1  no fixture: the constraint, the triggers, the grants, every
--            new or redefined function CALLED with arguments that cannot
--            write, and the two feed bodies of item 4.
--   PROOF 2  seats: re-take, SEAT_HOLD_LAPSED, a late capture that may
--            not seat, one that may, a failed attempt retried, a full class.
--   PROOF 3  a three-stage order: stage 1 to A, handover, stages 2-3 to B,
--            the total exactly what was paid; the co-taught path too.
--   PROOF 4  offers close on expiry, cancellation and a direct accept; the
--            creator's choice still closes its own.
--   PROOF 5  the platform refund row: set, change, restore.
--   PROOF 6  a stranded refund parked, listed, requeued; an exhausted one
--            revived only while the order can cover it.
--   PROOF 7  the same payment twice moves nothing; a second payment is
--            audited, refunded against itself, processed without touching
--            the order's books, and does not block the order's own refunds
--            or the unseated sweep.
--
--   Every proof ends with a lower-case sentinel its own handler catches,
--   so the implicit savepoint undoes every write. Nothing is deleted to
--   tidy up (211's lesson). Flags are compared against a snapshot.
-- ═══════════════════════════════════════════════════════════════════════


-- ═══════════════════════════════════════════════════════════════════════
--  1. A LAPSED HOLD IS NOT A SEAT
-- ═══════════════════════════════════════════════════════════════════════

/**
 * create_payment_order — 190's body. Marked 267: the class lock, the hold
 * read from the clock, the re-take, the refusal, and the same rule for an
 * unpaid order that already exists.
 */
create or replace function public.create_payment_order(
  p_session_id  uuid,
  p_platform_fee_bps int default 0
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_session   public.sessions%rowtype;
  v_order     public.payment_orders%rowtype;
  v_has_order boolean;
  v_amount    integer;
  v_fee       integer;
  v_bps       integer;
  v_fee_quote json;
  v_id        uuid;
  v_seat      public.session_participants%rowtype;
  v_has_seat  boolean;
  v_hold      text;
  v_taken     integer;
  v_minutes   integer;
  v_until     timestamptz;
  v_retaken   boolean := false;
  v_quote     public.chapter_join_requests%rowtype;
  v_window_open boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  -- 267: THE CLASS ROW IS LOCKED, the same lock 108/192's capacity trigger
  -- takes. Every capacity decision below, and the one a late capture makes
  -- in confirm_paid_seat, is therefore made one at a time.
  select * into v_session from public.sessions where id = p_session_id for update;
  if not found then raise exception 'NOT_FOUND: no such session'; end if;

  -- 119/043: a running class is still purchasable while its join window is
  -- open. Refusing on status alone shut out exactly the late joiner the
  -- feature exists for.
  v_window_open := exists (
    select 1 from public.session_join_windows w
     where w.session_id = p_session_id
       and w.opens_at <= now() and w.closes_at >= now()
  );
  if v_session.status not in ('scheduled','confirmed')
     and not (v_session.status = 'live' and v_window_open) then
    raise exception 'SESSION_CLOSED';
  end if;

  select * into v_order from public.payment_orders
   where session_id = p_session_id and learner_id = v_uid;
  v_has_order := found;

  -- A paid order is history: returned as it stands, and no seat is touched.
  if v_has_order and v_order.status not in ('created', 'attempted', 'failed') then
    return json_build_object('order_id', v_order.id, 'amount_paise', v_order.amount_paise,
                             'status', v_order.status, 'created', false);
  end if;

  /**
   * ⚠️  267. WHAT THE CALLER'S PLACE IS, READ FROM THE CLOCK.
   *
   *     190 counted any unreleased row as the caller's seat, so a hold that
   *     had lapsed — a pool member past their window — skipped the capacity
   *     check while 190's own `seats_taken` had already handed the place to
   *     somebody else. Paying needs a LIVE hold or a confirmed seat.
   */
  select * into v_seat from public.session_participants
   where session_id = p_session_id and user_id = v_uid
     for update;
  v_has_seat := found;

  v_hold := case
    when not v_has_seat or v_seat.seat_status = 'released' then 'none'
    when v_seat.seat_status = 'confirmed' then 'confirmed'
    when v_seat.reserved_until is null or v_seat.reserved_until > now() then 'live'
    else 'lapsed'
  end;

  if v_hold in ('none', 'lapsed') then
    -- 192's predicate, counted here under the class lock: every OTHER seat
    -- genuinely occupied right now. Inline rather than `seats_taken`, so
    -- the count is this transaction's, not a stable function's snapshot.
    select count(*) into v_taken
      from public.session_participants q
     where q.session_id = p_session_id
       and q.user_id <> v_uid
       and q.seat_status in ('reserved', 'confirmed')
       and (q.seat_status <> 'reserved'
            or q.reserved_until is null
            or q.reserved_until > now());

    if v_taken >= v_session.capacity then
      if v_hold = 'lapsed' then
        raise exception 'SEAT_HOLD_LAPSED: the place kept for you lapsed at % and the class has filled since',
          to_char(v_seat.reserved_until at time zone 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC';
      end if;
      raise exception 'SESSION_FULL';
    end if;
  end if;

  -- 267: a lapsed hold whose place is still free is TAKEN AGAIN, for one
  -- checkout hold, and the caller pays. Written by the definer, so 265's
  -- stamp keeps this explicit deadline.
  if v_hold = 'lapsed' then
    select hold_minutes into v_minutes from public.reservation_settings where id = 1;
    v_until := now() + make_interval(mins => coalesce(v_minutes, 15));
    update public.session_participants
       set reserved_until = v_until
     where session_id = p_session_id and user_id = v_uid;
    v_retaken := true;

    insert into public.audit_log(actor_id, actor_role, action, entity_type, entity_id, metadata)
    values (v_uid, 'learner', 'seat.hold_retaken', 'session', p_session_id::text,
            jsonb_build_object('lapsed_at', v_seat.reserved_until, 'held_until', v_until,
                               'existing_order_id', case when v_has_order then v_order.id end));
  end if;

  -- 267: an unpaid order that already exists pays only for a place that is
  -- the caller's now. 190 returned it before looking at the seat at all.
  if v_has_order then
    if v_hold = 'none' then
      insert into public.session_participants (session_id, user_id, seat_status, enrolled_at)
      values (p_session_id, v_uid, 'reserved', now())
      on conflict (session_id, user_id) do update
        set seat_status = 'reserved',
            enrolled_at = coalesce(public.session_participants.enrolled_at, now());
    end if;
    return json_build_object('order_id', v_order.id, 'amount_paise', v_order.amount_paise,
                             'status', v_order.status, 'created', false,
                             'seat_retaken', v_retaken or v_hold = 'none');
  end if;

  -- 119: the FROZEN quote is what the learner agreed to pay. Never a
  -- recomputation — by now the remaining set may have shrunk, and freezing
  -- it is the entire point of the quote.
  select * into v_quote from public.chapter_join_requests
   where session_id = p_session_id and learner_id = v_uid
     and status = 'quoted' and expires_at > now()
   order by created_at desc limit 1;

  v_amount := coalesce(v_quote.amount_paise, v_session.price_paise);
  -- Checked on the AMOUNT, not the session price: a class may cost money
  -- while every chapter still left is free.
  if v_amount = 0 then
    raise exception 'CONFLICT: there is nothing left to pay for';
  end if;

  v_fee_quote := public.platform_fee_quote_for_session(p_session_id, v_amount, now());
  v_bps := coalesce((v_fee_quote->>'fee_bps')::int, 0);
  v_fee := (v_amount::bigint * v_bps / 10000)::int;

  insert into public.payment_orders(
    session_id, learner_id, payer_user_id, mentor_id, amount_paise,
    platform_fee_paise, mentor_amount_paise, platform_fee_bps, platform_fee_rule_id
  ) values (
    p_session_id, v_uid, v_uid, v_session.mentor_id, v_amount,
    v_fee, v_amount - v_fee, v_bps, nullif(v_fee_quote->>'rule_id','')::uuid
  ) returning id into v_id;

  -- 181: the seat and the order are ONE transaction. Split apart, a failed
  -- order strands a held seat nobody is paying for. (A lapsed hold was
  -- taken again above; a live one or a confirmed seat needs nothing.)
  if v_hold = 'none' then
    insert into public.session_participants (session_id, user_id, seat_status, enrolled_at)
    values (p_session_id, v_uid, 'reserved', now())
    on conflict (session_id, user_id) do update
      set seat_status = 'reserved',
          enrolled_at = coalesce(public.session_participants.enrolled_at, now());
  end if;

  -- 180: the parts this order bought, so the ledger can say which.
  if v_quote.id is not null then
    insert into public.order_chapters (order_id, chapter_id)
    select v_id, i.chapter_id from public.chapter_request_items i
     where i.request_id = v_quote.id
    on conflict do nothing;

    update public.chapter_join_requests set order_id = v_id where id = v_quote.id;
  end if;

  insert into public.audit_log(actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, 'learner', 'order.created', 'payment_order', v_id::text,
          json_build_object('amount_paise', v_amount, 'platform_fee_bps', v_bps,
                            'from_quote', v_quote.id is not null,
                            'seat_retaken', v_retaken)::jsonb);

  return json_build_object('order_id', v_id, 'amount_paise', v_amount,
                           'platform_fee_paise', v_fee, 'platform_fee_bps', v_bps,
                           'status', 'created', 'created', true,
                           'seat_retaken', v_retaken);
end;
$$;

comment on function public.create_payment_order(uuid, integer) is
  '267. Locks the class, then pays only for a live hold or a confirmed seat. A lapsed hold is taken again for one checkout hold if the class still has room counted under that lock, else SEAT_HOLD_LAPSED; the same rule for an unpaid order that already exists. Body otherwise 190 (quote, fee rule, order_chapters, one transaction with the seat).';

/**
 * Confirm one paid place, or say why not.
 *
 *   confirmed  the seat is theirs now (a live hold, a hold that lapsed while
 *              the place stayed free, or a seat already confirmed)
 *   gone       the hold lapsed and the class has filled without it
 *   absent     no seat, or a released one (188's GUARD 1)
 *
 * ⚠️  THE CLASS IS LOCKED BEFORE THE SEAT, in that order, only when the
 *     hold has lapsed — the order create_payment_order takes them in, so
 *     the two cannot deadlock, and a capture with a live hold takes no
 *     class lock at all (188 never did).
 */
create or replace function public.confirm_paid_seat(p_session_id uuid, p_user_id uuid)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_seat     public.session_participants%rowtype;
  v_capacity integer;
  v_taken    integer;
begin
  select * into v_seat from public.session_participants
   where session_id = p_session_id and user_id = p_user_id;
  if not found or v_seat.seat_status = 'released' then
    return 'absent';
  end if;
  if v_seat.seat_status = 'confirmed' then
    return 'confirmed';
  end if;

  if v_seat.reserved_until is not null and v_seat.reserved_until <= now() then
    select s.capacity into v_capacity from public.sessions s where s.id = p_session_id for update;

    -- Read again under the lock: create_payment_order may have taken it
    -- again, or the sweep released it, while we waited.
    select * into v_seat from public.session_participants
     where session_id = p_session_id and user_id = p_user_id
       for update;
    if not found or v_seat.seat_status = 'released' then
      return 'absent';
    end if;
    if v_seat.seat_status = 'confirmed' then
      return 'confirmed';
    end if;

    select count(*) into v_taken
      from public.session_participants q
     where q.session_id = p_session_id
       and q.user_id <> p_user_id
       and q.seat_status in ('reserved', 'confirmed')
       and (q.seat_status <> 'reserved'
            or q.reserved_until is null
            or q.reserved_until > now());

    if v_taken >= coalesce(v_capacity, 0) then
      return 'gone';
    end if;
  end if;

  update public.session_participants
     set seat_status = 'confirmed'
   where session_id = p_session_id and user_id = p_user_id;
  return 'confirmed';
end;
$$;

comment on function public.confirm_paid_seat(uuid, uuid) is
  '267. confirmed | gone | absent. A lapsed hold is confirmed only if the class still has room for it, counted under the class lock; a released or missing seat is absent (188). Private: reached through record_payment_event.';

/**
 * record_payment_event — 188's body, verbatim apart from the changes marked
 * 267: `failed` is a capturable state, GUARD 1 asks confirm_paid_seat, the
 * over-capacity re-seat gives way to the capacity trigger, a capture on an
 * order already captured is a duplicate or a second charge (item 7), and a
 * refund of a second charge never touches the order's own refunded amount.
 */
create or replace function public.record_payment_event(
  p_external_event_id text,
  p_gateway_order_id  text,
  p_event_type        text,
  p_amount_paise      integer,
  p_signature_valid   boolean,
  p_payload           jsonb
)
returns json language plpgsql security definer set search_path=public as $$
declare
  v_order public.payment_orders%rowtype;
  v_event_id bigint;
  v_payment_id text;
  v_refund_id text;
  v_remaining integer;
  v_refund public.refunds%rowtype;
  v_refund_known boolean := false;
  v_moved boolean := false;
  v_seated int := 0;
  v_user uuid;
  v_verdict text;
  v_lost uuid[] := '{}'::uuid[];
  v_over_capacity boolean := false;
  v_second_refund uuid;
begin
  if not coalesce(p_signature_valid,false) then
    insert into public.payment_events
      (external_event_id,event_type,amount_paise,signature_valid,payload,error)
    values
      ('rejected:'||coalesce(nullif(p_external_event_id,''),'unknown')||':'||
       extract(epoch from clock_timestamp())::text,
       p_event_type,p_amount_paise,false,coalesce(p_payload,'{}'::jsonb),'signature invalid');
    raise exception 'FORBIDDEN: webhook signature is not valid';
  end if;

  if nullif(trim(coalesce(p_external_event_id,'')),'') is null then
    raise exception 'VALIDATION_FAILED: signed gateway event has no stable id';
  end if;

  v_payment_id := coalesce(
    p_payload #>> '{payload,payment,entity,id}',
    p_payload #>> '{payload,refund,entity,payment_id}'
  );
  v_refund_id := p_payload #>> '{payload,refund,entity,id}';

  if p_gateway_order_id is not null then
    select * into v_order from public.payment_orders where gateway_order_id=p_gateway_order_id for update;
  end if;
  if v_order.id is null and v_payment_id is not null then
    select * into v_order from public.payment_orders where gateway_payment_id=v_payment_id for update;
  end if;
  -- 267 (7): a refund of a SECOND capture names a payment that is not the
  -- order's own; its refund intent knows which order it belongs to.
  if v_order.id is null and v_payment_id is not null then
    select o.* into v_order
      from public.refunds f
      join public.payment_orders o on o.id = f.order_id
     where f.gateway_payment_id = v_payment_id
     order by f.created_at
     limit 1
       for update of o;
  end if;

  insert into public.payment_events
    (external_event_id,order_id,event_type,amount_paise,signature_valid,payload)
  values(p_external_event_id,v_order.id,p_event_type,p_amount_paise,true,coalesce(p_payload,'{}'::jsonb))
  on conflict(external_event_id) do nothing returning id into v_event_id;

  if v_event_id is null then
    return json_build_object('duplicate',true,'moved_money',false);
  end if;
  if v_order.id is null then
    update public.payment_events set processed_at=now(),error='no matching order' where id=v_event_id;
    return json_build_object('duplicate',false,'moved_money',false,'error','no matching order');
  end if;

  if p_event_type in ('payment.captured','order.paid','payment.failed')
     and p_amount_paise is not null and p_amount_paise <> v_order.amount_paise then
    update public.payment_events set processed_at=now(),error='amount mismatch' where id=v_event_id;
    raise exception 'CONFLICT: gateway amount % does not match order amount %',p_amount_paise,v_order.amount_paise;
  end if;

  if p_event_type in ('payment.captured','order.paid') then
    if v_payment_id is null or v_payment_id !~ '^pay_[A-Za-z0-9]+$' then
      update public.payment_events set processed_at=now(),error='missing payment id' where id=v_event_id;
      raise exception 'CONFLICT: signed payment event has no payment id';
    end if;

    /**
     * ⚠️  267 (7). THIS ORDER HAS ALREADY BEEN CAPTURED.
     *
     *     `gateway_payment_id` is written only by a capture, and 185 refuses
     *     a capture without one, so a set id means this order's money already
     *     arrived. 188 went on to "move" it again either way.
     *
     *       · the SAME payment, under another event id (`order.paid` after
     *         `payment.captured` is the gateway's ordinary pair): nothing
     *         moved, and nothing is run twice — answered as a duplicate.
     *       · a DIFFERENT payment: the learner has been charged twice. The
     *         money is recorded, the second charge is audited, and it goes
     *         back in full against that payment (queue_second_capture_refund),
     *         outside this order's own books. The same second payment again
     *         is a duplicate of THAT.
     */
    if v_order.gateway_payment_id is not null then
      if v_order.gateway_payment_id = v_payment_id
         or exists (select 1 from public.refunds f
                     where f.order_id = v_order.id
                       and f.intent_key = 'second_capture:' || v_payment_id) then
        update public.payment_events
           set processed_at=now(),
               error=case when v_order.gateway_payment_id = v_payment_id
                          then 'economic duplicate capture'
                          else 'economic duplicate second capture' end
         where id=v_event_id;
        return json_build_object('duplicate',true,'moved_money',false,'order_id',v_order.id);
      end if;

      v_second_refund := public.queue_second_capture_refund(
        v_order.id, v_payment_id, coalesce(p_amount_paise, v_order.amount_paise), p_external_event_id);

      update public.payment_events
         set processed_at=now(), error='second capture on a paid order; refund queued'
       where id=v_event_id;

      insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
      values(null,'system','payment.second_capture','payment_order',v_order.id::text,
        jsonb_build_object('external_event_id',p_external_event_id,
                           'amount_paise',coalesce(p_amount_paise, v_order.amount_paise),
                           'gateway_payment_id',v_payment_id,
                           'order_gateway_payment_id',v_order.gateway_payment_id,
                           'refund_id',v_second_refund));

      return json_build_object('duplicate',false,'moved_money',true,'order_id',v_order.id,
                               'second_capture',true,'refund_id',v_second_refund,'seated',false);
    end if;

    -- 267: `failed` too. A declined attempt followed by a successful retry
    -- on the same gateway order is ordinary UPI; leaving the order `failed`
    -- left captured money that could be neither released nor refunded.
    update public.payment_orders
       set status='paid_held',paid_at=coalesce(paid_at,now()),
           gateway_payment_id=coalesce(gateway_payment_id,v_payment_id)
     where id=v_order.id and status in ('created','attempted','failed','paid_held');

    /**
     * ⚠️  GUARD 1 (188), AND 267: A LAPSED HOLD IS NOT A SEAT EITHER.
     *
     *     188 confirmed every row that was not `released`. A hold that had
     *     lapsed without the sweep running was therefore confirmed even
     *     after a stranger had bought the place 190 had freed — and 192's
     *     trigger does not look at reserved -> confirmed. confirm_paid_seat
     *     confirms a lapsed hold only while the class still has room.
     */
    for v_user in
      select b.user_id from public.order_beneficiaries b
       where b.order_id = v_order.id
       order by b.user_id
    loop
      v_verdict := public.confirm_paid_seat(v_order.session_id, v_user);
      if v_verdict = 'confirmed' then
        v_seated := v_seated + 1;
      elsif v_verdict = 'gone' then
        v_lost := array_append(v_lost, v_user);
      end if;
    end loop;

    -- 185: kept for any historic order with no beneficiary rows. Same guard.
    if v_seated = 0 then
      v_verdict := public.confirm_paid_seat(v_order.session_id, v_order.learner_id);
      if v_verdict = 'confirmed' then
        v_seated := 1;
      elsif v_verdict = 'gone' and not (v_order.learner_id = any (v_lost)) then
        v_lost := array_append(v_lost, v_order.learner_id);
      end if;
    end if;

    /**
     * ⚠️  THE HOLD LAPSED — BUT ON A CLASS THAT CAN ABSORB ONE MORE, SEAT
     *     THEM ANYWAY (188).
     *
     *     267: re-seating a RELEASED row fires 192's capacity trigger, which
     *     on a full class raises SESSION_FULL — and that rolled back the
     *     whole webhook, so the capture was never recorded and the gateway
     *     retried it for ever. The refusal now stands in a subtransaction:
     *     nobody is seated over the trigger, and GUARD 2 below records the
     *     money and marks the order for its refund.
     */
    if v_seated = 0 and public.session_absorbs_overage(v_order.session_id) then
      begin
        with reseated as (
          update public.session_participants
             set seat_status='confirmed', reserved_until=null
           where session_id=v_order.session_id
             and user_id=v_order.learner_id
          returning 1
        )
        select count(*) into v_seated from reseated;
      exception when others then
        if sqlerrm not like 'SESSION_FULL%' then
          raise;
        end if;
        v_seated := 0;
      end;

      if v_seated > 0 then
        v_over_capacity := true;
        insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
        values(null,'system','seat.reseated_over_capacity','payment_order',v_order.id::text,
          jsonb_build_object('learner_id',v_order.learner_id,'session_id',v_order.session_id,
                             'external_event_id',p_external_event_id));
      end if;
    end if;

    -- 267: what GUARD 1 refused, on the record.
    if cardinality(v_lost) > 0 then
      insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
      values(null,'system','seat.hold_lapsed_at_capture','payment_order',v_order.id::text,
        jsonb_build_object('session_id',v_order.session_id,'not_seated',to_jsonb(v_lost),
                           'seated',v_seated,'reseated_over_capacity',v_over_capacity,
                           'external_event_id',p_external_event_id));
    end if;

    /**
     * ⚠️  GUARD 2 (188): captured, and nobody got a seat.
     *
     *     The money is real and is recorded as held — saying otherwise would
     *     be the false statement 185 exists to prevent. But nobody attends
     *     on this order, so it is marked for refund and the learner is told,
     *     rather than finding out at the class.
     */
    if v_seated = 0 then
      update public.payment_orders
         set unseated_at = now(),
             unseated_reason = 'the hold on this seat lapsed before the payment arrived'
       where id = v_order.id and unseated_at is null;

      insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
      values(null,'system','payment.captured_without_seat','payment_order',v_order.id::text,
        jsonb_build_object('learner_id',v_order.learner_id,'amount_paise',v_order.amount_paise,
                           'external_event_id',p_external_event_id,
                           'gateway_payment_id',v_payment_id));
    end if;

    update public.payment_requests
       set status='paid',
           paid_by=coalesce(claimed_by,v_order.payer_user_id),
           paid_at=now()
     where order_id=v_order.id and status<>'paid';

    v_moved := true;

  elsif p_event_type='payment.failed' then
    update public.payment_orders set status='failed'
     where id=v_order.id and status in ('created','attempted');

    -- 185: a declined card returns the link rather than burning it.
    update public.payment_requests
       set status='pending', order_id=null, claimed_by=null, claimed_at=null
     where order_id=v_order.id and status='claimed';

    /**
     * 188. A failed payment hands the seat straight back. Waiting for the
     * 15-minute sweep would hold a seat for somebody the gateway has
     * already told us is not paying.
     */
    update public.session_participants
       set seat_status='released', reserved_until=null
     where session_id=v_order.session_id
       and user_id=v_order.learner_id
       and seat_status='reserved';

    v_moved := found;

  elsif p_event_type='refund.processed' then
    if v_refund_id is not null then
      select * into v_refund
        from public.refunds
       where gateway_refund_id=v_refund_id
       for update;
      v_refund_known := found;
      if v_refund_known then
        if p_amount_paise is null or p_amount_paise <> v_refund.amount_paise then
          update public.payment_events set processed_at=now(),error='refund intent amount mismatch' where id=v_event_id;
          raise exception 'CONFLICT: gateway refund amount does not match the local refund intent';
        end if;
        if v_refund.status='processed' then
          update public.payment_events set processed_at=now(),error='economic duplicate refund' where id=v_event_id;
          return json_build_object('duplicate',true,'moved_money',false,'order_id',v_order.id);
        end if;
      end if;
    end if;

    if v_refund_known and v_refund.gateway_payment_id is not null then
      -- 267 (7): the refund of a SECOND capture went back against that
      -- payment. It was never part of this order's amount, so the order's
      -- refunded figure and status are not touched.
      update public.refunds set status='processed',processed_at=coalesce(processed_at,now())
       where id=v_refund.id;
      v_moved := true;
    else
      v_remaining := greatest(0,v_order.amount_paise-v_order.refunded_paise);
      if p_amount_paise is null or p_amount_paise <= 0 or p_amount_paise > v_remaining then
        update public.payment_events set processed_at=now(),error='invalid refund amount' where id=v_event_id;
        raise exception 'CONFLICT: refund amount exceeds remaining captured amount';
      end if;
      update public.payment_orders
         set refunded_paise=refunded_paise+p_amount_paise,
             status=case when refunded_paise+p_amount_paise>=amount_paise then 'refunded' else 'partially_refunded' end
       where id=v_order.id;
      if v_refund_known then
        update public.refunds set status='processed',processed_at=coalesce(processed_at,now())
         where id=v_refund.id;
      end if;
      v_moved := true;
    end if;

  elsif p_event_type='refund.failed' then
    if v_refund_id is not null then
      update public.refunds set status='failed'
       where gateway_refund_id=v_refund_id and status in ('requested','pending');
    end if;

  elsif p_event_type='refund.created' then
    if v_refund_id is not null then
      update public.refunds set status='pending'
       where gateway_refund_id=v_refund_id and status in ('requested','pending');
    end if;
  end if;

  update public.payment_events set processed_at=now() where id=v_event_id;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(null,'system','payment.'||p_event_type,'payment_order',v_order.id::text,
    jsonb_build_object('external_event_id',p_external_event_id,'amount_paise',p_amount_paise,
      'gateway_payment_id',v_payment_id,'gateway_refund_id',v_refund_id));
  return json_build_object('duplicate',false,'moved_money',v_moved,'order_id',v_order.id,
                           'seated',v_seated > 0);
end;
$$;

revoke all on function public.record_payment_event(text,text,text,integer,boolean,jsonb) from public;
grant execute on function public.record_payment_event(text,text,text,integer,boolean,jsonb) to service_role;


-- ═══════════════════════════════════════════════════════════════════════
--  2. THE REMAINING STAGES PAY WHOEVER TEACHES THEM
-- ═══════════════════════════════════════════════════════════════════════

/**
 * Who a release on this order pays NOW: the class's current partner, or the
 * order's own partner for an order on no class. Each stage asks when it is
 * released; a stage already released is a payout row and is never asked.
 */
create or replace function public.order_release_payee(p_order_id uuid)
returns uuid
language sql stable security definer set search_path = public
as $$
  select coalesce(s.mentor_id, o.mentor_id)
    from public.payment_orders o
    left join public.sessions s on s.id = o.session_id
   where o.id = p_order_id;
$$;

comment on function public.order_release_payee(uuid) is
  '267. The partner a release on this order pays now: the class''s current partner (sessions.mentor_id), else the order''s. Private.';

/**
 * release_payout — 040's body. Marked 267: the payee is resolved per stage,
 * and KYC, the recovery hold, the payout row, the audit and the return all
 * name that payee.
 */
create or replace function public.release_payout(
  p_order_id uuid, p_tranche int default 1
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_order   public.payment_orders%rowtype;
  v_session public.sessions%rowtype;
  v_held    boolean;
  v_share   int;
  v_final   boolean;
  v_id      uuid;
  v_payee   uuid;
begin
  perform public.require_scope('finance');

  select * into v_order from public.payment_orders where id = p_order_id for update;
  if not found then raise exception 'NOT_FOUND: no such order'; end if;
  if v_order.status <> 'paid_held' then
    raise exception 'CONFLICT: only held funds can be released';
  end if;

  select * into v_session from public.sessions where id = v_order.session_id;
  if v_session.status <> 'completed' then
    raise exception 'SESSION_NOT_COMPLETED: nothing is released before delivery';
  end if;

  if exists (
    select 1 from public.session_disputes d
    where d.session_id = v_order.session_id
      and d.tranche = p_tranche
      and d.status in ('gathering','open')
  ) then
    raise exception 'DISPUTE_OPEN: this tranche is disputed';
  end if;

  -- ⚠️  036's trigger sits on `payouts`, so it fires here too.
  if exists (
    select 1 from public.session_co_mentors
     where session_id = v_order.session_id
       and accepted_at is null and declined_at is null
  ) then
    raise exception 'CO_MENTOR_PENDING: a co-mentor invitation is unanswered';
  end if;

  -- 267: THIS stage pays whoever teaches the class now (owner, 10 Oct).
  v_payee := coalesce(public.order_release_payee(v_order.id), v_order.mentor_id);

  if not exists (
    select 1 from public.payout_accounts
    where user_id = v_payee and kyc_status = 'verified'
  ) then
    raise exception 'KYC_REQUIRED';
  end if;

  select payouts_held into v_held
  from public.payout_accounts where user_id = v_payee;
  if coalesce(v_held, false) then
    raise exception 'PAYOUTS_HELD: an open recovery case is against this mentor';
  end if;

  select share_paise, is_final into v_share, v_final from public.plan_tranche_release(
    v_order.id, v_order.session_id, p_tranche,
    v_order.mentor_amount_paise, v_order.refunded_paise
  );

  insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche)
  values (v_payee, v_order.session_id, v_order.id, v_share, p_tranche)
  returning id into v_id;

  -- ⚠️  040. Only the FINAL tranche flips the order — every earlier one
  --     leaves it `paid_held` so it stays in the release console for the
  --     next milestone instead of vanishing after the first payment.
  if v_final then
    update public.payment_orders
       set status = 'released', released_at = now()
     where id = p_order_id;
  end if;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (auth.uid(), 'admin', 'payout.released', 'payout', v_id::text,
     json_build_object('order_id', p_order_id, 'amount_paise', v_share,
                       'tranche', p_tranche, 'final_tranche', v_final,
                       'payee_id', v_payee, 'order_mentor_id', v_order.mentor_id,
                       'payee_follows_class', v_payee is distinct from v_order.mentor_id)::jsonb);

  return json_build_object('payout_id', v_id, 'amount_paise', v_share, 'mentor_id', v_payee);
end;
$$;

comment on function public.release_payout(uuid, integer) is
  '267. One stage''s fair share (040), paid to order_release_payee: the class''s current partner. KYC and the recovery hold are the payee''s; the payout row, the audit and the return name them. Released stages are never rewritten.';

/**
 * release_split_payout — 127's body. Marked 267: the lead is resolved per
 * release, "the lead's share of this stage" is one share whoever was lead,
 * and the split is audited.
 */
create or replace function public.release_split_payout(
  p_order_id uuid, p_tranche int default 1
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_order   public.payment_orders%rowtype;
  v_session public.sessions%rowtype;
  v_available int;
  v_paid_out  int;
  v_co_total  int;
  v_lead_bps  int;
  v_allocated int := 0;
  v_results json[] := '{}';
  v_skipped json[] := '{}';
  r record;
  v_share int;
  v_id uuid;
  v_lead uuid;
begin
  perform public.require_scope('finance');

  select * into v_order from public.payment_orders where id = p_order_id for update;
  if not found then raise exception 'NOT_FOUND: no such order'; end if;
  if v_order.status not in ('paid_held','released') then
    raise exception 'CONFLICT: only held funds can be released';
  end if;

  select * into v_session from public.sessions where id = v_order.session_id;
  if v_session.status <> 'completed' then
    raise exception 'SESSION_NOT_COMPLETED: nothing is released before delivery';
  end if;

  if exists (
    select 1 from public.session_disputes d
     where d.session_id = v_order.session_id
       and d.tranche = p_tranche
       and d.status in ('gathering', 'open')
  ) then
    raise exception 'DISPUTE_OPEN: this tranche is disputed';
  end if;

  select coalesce(sum(share_bps), 0) into v_co_total
    from public.session_co_mentors
   where session_id = v_order.session_id and declined_at is null;

  if v_co_total = 0 then
    return public.release_payout(p_order_id, p_tranche);
  end if;

  v_lead_bps := 10000 - v_co_total;
  if v_lead_bps <= 0 then raise exception 'SHARES_MUST_TOTAL_10000'; end if;

  select coalesce(sum(amount_paise), 0) into v_paid_out
    from public.payouts
   where order_id = v_order.id
     and status in ('pending', 'processing', 'paid', 'failed');

  v_available := v_order.mentor_amount_paise - v_order.refunded_paise - v_paid_out;
  if v_available <= 0 then
    raise exception 'CONFLICT: nothing left to release on this order';
  end if;

  -- 267: the lead is whoever teaches the class now.
  v_lead := coalesce(public.order_release_payee(v_order.id), v_order.mentor_id);

  for r in
    select mentor_id, share_bps
      from public.session_co_mentors
     where session_id = v_order.session_id and declined_at is null
     order by mentor_id
  loop
    -- Share of the ORIGINAL available, so skipping somebody does not
    -- silently enlarge the next person's cut.
    v_share := (v_available::bigint * r.share_bps / 10000)::int;

    if v_share > 0 then
      if not exists (
        select 1 from public.payout_accounts
         where user_id = r.mentor_id and kyc_status = 'verified'
      ) then
        -- Skipped, not fatal. Their share stays unallocated and a later
        -- call picks it up once KYC clears.
        v_skipped := v_skipped || json_build_object(
          'mentor_id', r.mentor_id, 'amount_paise', v_share, 'reason', 'KYC_REQUIRED');
        continue;
      end if;

      if exists (
        select 1 from public.payouts
         where order_id = v_order.id and mentor_id = r.mentor_id
           and tranche = p_tranche and status <> 'cancelled'
      ) then
        continue;   -- already released to this person for this tranche
      end if;

      insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche)
      values (r.mentor_id, v_order.session_id, v_order.id, v_share, p_tranche)
      returning id into v_id;

      v_allocated := v_allocated + v_share;
      v_results := v_results || json_build_object(
        'mentor_id', r.mentor_id, 'payout_id', v_id, 'amount_paise', v_share);
    end if;
  end loop;

  -- The lead takes their share plus the rounding remainder — but only the
  -- remainder of what was actually distributable. A skipped co-mentor's
  -- share is NOT swept to the lead; it is still owed to that co-mentor.
  v_share := (v_available::bigint * v_lead_bps / 10000)::int
             + (v_available - (v_available::bigint * v_lead_bps / 10000)::int
                - (select coalesce(sum((s->>'amount_paise')::int), 0)
                     from unnest(v_skipped) s)
                - v_allocated);

  -- 267: "already paid the lead for this stage" asks about the LEAD'S
  -- SHARE, not about one person. 127 asked whether v_order.mentor_id had
  -- a payout on the tranche, so after a handover the new lead would have
  -- been paid a share the previous lead already took.
  if v_share > 0 and not exists (
    select 1 from public.payouts p
     where p.order_id = v_order.id
       and p.tranche = p_tranche
       and p.status <> 'cancelled'
       and not exists (
             select 1 from public.session_co_mentors cm
              where cm.session_id = v_order.session_id
                and cm.mentor_id = p.mentor_id
                and cm.declined_at is null)
  ) then
    -- The lead is NOT skippable: the remainder has nowhere else to go.
    if not exists (
      select 1 from public.payout_accounts
       where user_id = v_lead and kyc_status = 'verified'
    ) then
      raise exception 'KYC_REQUIRED';
    end if;

    insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche)
    values (v_lead, v_order.session_id, v_order.id, v_share, p_tranche)
    returning id into v_id;

    v_allocated := v_allocated + v_share;
    v_results := v_results || json_build_object(
      'mentor_id', v_lead, 'payout_id', v_id, 'amount_paise', v_share);
  end if;

  if v_allocated > v_available then
    raise exception 'CONFLICT: split exceeded the available amount';
  end if;

  -- Only fully released once nobody is still owed anything.
  update public.payment_orders
     set status = case when array_length(v_skipped, 1) is null
                       then 'released' else 'paid_held' end,
         updated_at = now()
   where id = v_order.id;

  -- 267: rule 6. 127's split path moved money and wrote no audit row.
  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (auth.uid(), 'admin', 'payout.released_split', 'payment_order', v_order.id::text,
     jsonb_build_object('tranche', p_tranche, 'released_paise', v_allocated,
                        'lead_id', v_lead, 'order_mentor_id', v_order.mentor_id,
                        'lead_follows_class', v_lead is distinct from v_order.mentor_id,
                        'splits', to_jsonb(v_results), 'skipped', to_jsonb(v_skipped)));

  return json_build_object(
    'released_paise', v_allocated,
    'splits', to_json(v_results),
    'skipped', to_json(v_skipped)
  );
end;
$$;

comment on function public.release_split_payout(uuid, integer) is
  '267. 127''s split, with the lead resolved by order_release_payee (the class''s current partner), the lead''s share of a stage counted once whoever was lead, and an audit row per release. No co-mentors: release_payout.';

/**
 * The handover trigger — 265's body, with the orders whose remaining stages
 * now follow the class named on the same audit row.
 */
create or replace function public.repoint_unreleased_orders_to_new_partner()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_moved  uuid[];
  v_kept   int;
  v_follow uuid[];
begin
  if new.mentor_id is not distinct from old.mentor_id or new.mentor_id is null then
    return new;
  end if;

  with moved as (
    update public.payment_orders o
       set mentor_id = new.mentor_id
     where o.session_id = new.id
       and o.mentor_id = old.mentor_id
       and o.status in ('created', 'attempted', 'paid_held')
       -- 040's own definition of "paid out": any of these is money that
       -- left, or is leaving, for the person it was released to.
       and not exists (
             select 1 from public.payouts p
              where p.order_id = o.id
                and p.status in ('pending', 'processing', 'paid', 'failed'))
    returning o.id
  )
  select coalesce(array_agg(moved.id), '{}'::uuid[]) into v_moved from moved;

  select count(*) into v_kept
    from public.payment_orders o
   where o.session_id = new.id and o.mentor_id = old.mentor_id;

  -- 267: an order kept because a stage was already released still pays the
  -- NEW partner for every stage left (release_payout asks the class).
  select coalesce(array_agg(o.id order by o.id), '{}'::uuid[]) into v_follow
    from public.payment_orders o
   where o.session_id = new.id
     and o.mentor_id = old.mentor_id
     and o.status = 'paid_held'
     and exists (
           select 1 from public.payouts p
            where p.order_id = o.id
              and p.status in ('pending', 'processing', 'paid', 'failed'));

  -- The pool names whoever teaches its class.
  if new.campaign_id is not null then
    update public.campaigns c
       set mentor_id = new.mentor_id, updated_at = now()
     where c.id = new.campaign_id
       and c.mentor_id = old.mentor_id
       and c.status = 'mentor_accepted';
  end if;

  if cardinality(v_moved) > 0 or v_kept > 0 then
    insert into public.audit_log
      (actor_id, actor_role, action, entity_type, entity_id, metadata)
    values
      (auth.uid(), 'system', 'payment_order.payee_repointed', 'session', new.id::text,
       jsonb_build_object('from', old.mentor_id, 'to', new.mentor_id,
                          'orders_repointed', to_jsonb(v_moved),
                          'orders_left_with_previous_partner', v_kept,
                          'orders_whose_remaining_stages_pay_the_new_partner', to_jsonb(v_follow)));
  end if;

  return new;
end;
$$;


-- ═══════════════════════════════════════════════════════════════════════
--  3. OFFERS CLOSE WITH THEIR POOL
-- ═══════════════════════════════════════════════════════════════════════
--
-- A trigger, because a pool moves through set_campaign_status_if (the
-- sweep), mentor_accept_campaign and whatever comes next; an offer must not
-- outlive the pool by one path somebody forgot.
--
-- Taken by its creator's CHOICE, choose_pool_partner closes the others
-- itself and returns them to notify (265:1183-1192), so the trigger stays
-- out of that move: with the choice on, the only way to mentor_accepted is
-- the choice.
create or replace function public.close_pool_offers_with_the_pool()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_reason text;
  v_closed uuid[];
begin
  if new.status is not distinct from old.status then
    return new;
  end if;

  v_reason := case
    when new.status = 'expired'   then 'pool_expired'
    when new.status = 'cancelled' then 'pool_cancelled'
    when new.status = 'mentor_accepted' and not public.pool_partner_choice_on() then 'pool_taken'
    else null
  end;
  if v_reason is null then
    return new;
  end if;

  with closed as (
    update public.campaign_partner_offers o
       set status = 'closed', decided_at = now()
     where o.campaign_id = new.id and o.status = 'open'
    returning o.id
  )
  select coalesce(array_agg(closed.id order by closed.id), '{}'::uuid[]) into v_closed from closed;

  if cardinality(v_closed) > 0 then
    insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
    values (auth.uid(), 'system', 'campaign.offers_closed', 'campaign', new.id::text,
            jsonb_build_object('reason', v_reason, 'from', old.status, 'to', new.status,
                               'offers_closed', to_jsonb(v_closed)));
  end if;

  return new;
end;
$$;

comment on function public.close_pool_offers_with_the_pool() is
  '267. When a pool expires, is cancelled or is taken directly (choice off), its open offers close, once, with one audit row naming them.';

drop trigger if exists trg_pool_offers_close_with_the_pool on public.campaigns;
create trigger trg_pool_offers_close_with_the_pool
  after update of status on public.campaigns
  for each row execute function public.close_pool_offers_with_the_pool();


-- ═══════════════════════════════════════════════════════════════════════
--  5. set_refund_grant: THE PLATFORM ROW IS UPDATED, NOT RE-INSERTED
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.set_refund_grant(
  p_scope           text,
  p_subject_id      uuid,
  p_can_initiate    boolean,
  p_can_set_policy  boolean,
  p_allowed_tiers   text[],
  p_default_rail    text,
  p_learner_choice  boolean,
  p_reason          text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid    uuid := auth.uid();
  v_id     uuid;
  v_rail   text := nullif(trim(coalesce(p_default_rail,'')),'');
  v_before jsonb;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not (public.has_scope('finance') or public.has_scope('platform')) then
    raise exception 'SCOPE_REQUIRED: finance or platform';
  end if;
  if length(trim(coalesce(p_reason,''))) < 10 then
    raise exception 'REASON_REQUIRED: these rows withhold capability from named people - say why';
  end if;
  if (p_scope = 'platform') <> (p_subject_id is null) then
    raise exception 'VALIDATION_FAILED: only the platform row has no subject';
  end if;

  -- What it was, for the audit row: a change reviewable months later.
  select to_jsonb(g) - 'created_at' into v_before
    from public.refund_grants g
   where g.scope = p_scope and g.subject_id is not distinct from p_subject_id;

  if p_scope = 'platform' then
    /**
     * ⚠️  267. UPDATE FIRST. 158 inserted with
     *     `on conflict (scope, subject_id) where subject_id is not null`,
     *     which infers only the SUBJECT index; the platform row collides on
     *     `refund_grants_platform_unique`, which was no arbiter, so a second
     *     platform write raised 23505 and its fallback never ran.
     */
    update public.refund_grants
       set can_initiate = p_can_initiate, can_set_policy = p_can_set_policy,
           allowed_tiers = p_allowed_tiers,
           default_refund_rail = v_rail,
           allow_learner_rail_choice = p_learner_choice,
           set_by = v_uid, reason = trim(p_reason), updated_at = now()
     where scope = 'platform'
    returning id into v_id;

    if v_id is null then
      begin
        insert into public.refund_grants
          (scope, subject_id, can_initiate, can_set_policy, allowed_tiers,
           default_refund_rail, allow_learner_rail_choice, set_by, reason)
        values
          ('platform', null, p_can_initiate, p_can_set_policy, p_allowed_tiers,
           v_rail, p_learner_choice, v_uid, trim(p_reason))
        returning id into v_id;
      exception when unique_violation then
        -- Somebody created it between the update and the insert. Theirs is
        -- the row; this write replaces its values.
        update public.refund_grants
           set can_initiate = p_can_initiate, can_set_policy = p_can_set_policy,
               allowed_tiers = p_allowed_tiers,
               default_refund_rail = v_rail,
               allow_learner_rail_choice = p_learner_choice,
               set_by = v_uid, reason = trim(p_reason), updated_at = now()
         where scope = 'platform'
        returning id into v_id;
      end;
    end if;
  else
    insert into public.refund_grants
      (scope, subject_id, can_initiate, can_set_policy, allowed_tiers,
       default_refund_rail, allow_learner_rail_choice, set_by, reason)
    values
      (p_scope, p_subject_id, p_can_initiate, p_can_set_policy, p_allowed_tiers,
       v_rail, p_learner_choice, v_uid, trim(p_reason))
    on conflict (scope, subject_id) where subject_id is not null
      do update set can_initiate = excluded.can_initiate,
                    can_set_policy = excluded.can_set_policy,
                    allowed_tiers = excluded.allowed_tiers,
                    default_refund_rail = excluded.default_refund_rail,
                    allow_learner_rail_choice = excluded.allow_learner_rail_choice,
                    set_by = excluded.set_by,
                    reason = excluded.reason,
                    updated_at = now()
    returning id into v_id;
  end if;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', 'refund.grant_set', 'refund_grant', v_id, trim(p_reason),
          jsonb_build_object('scope', p_scope, 'subjectId', p_subject_id,
                             'canInitiate', p_can_initiate, 'canSetPolicy', p_can_set_policy,
                             'defaultRail', p_default_rail, 'previous', v_before));
  return v_id;
end; $$;

comment on function public.set_refund_grant(text, uuid, boolean, boolean, text[], text, boolean, text) is
  '267. Sets or replaces one grant. The platform row is updated first and inserted only when absent (158''s upsert could not reach it); subjects upsert on their own index. Audited with the previous values.';


-- ═══════════════════════════════════════════════════════════════════════
--  6. NO REFUND IS STRANDED FOR WANT OF A PAYMENT ID
-- ═══════════════════════════════════════════════════════════════════════

-- 138 declared the state list inline, so its name is Postgres's. Found by
-- definition rather than assumed.
do $$
declare
  v_name text;
begin
  for v_name in
    select c.conname
      from pg_constraint c
     where c.conrelid = 'public.refunds'::regclass
       and c.contype = 'c'
       and pg_get_constraintdef(c.oid) ilike '%gateway_submit_state%'
  loop
    execute format('alter table public.refunds drop constraint %I', v_name);
  end loop;
end $$;

alter table public.refunds
  add constraint refunds_gateway_submit_state_check
  check (gateway_submit_state in
    ('queued','retry_due','submitted','completed','exhausted','awaiting_payment_id'));

comment on column public.refunds.gateway_submit_state is
  'Durable outbound-provider state. queued/retry_due remain reserved money; submitted waits for the signed gateway webhook; completed/exhausted are terminal. 267: awaiting_payment_id is reserved money that cannot be sent because the order has no captured payment id yet; finance sees it, and it returns to queued when the id arrives.';

/**
 * Park a pending, unsent refund whose order has no captured payment id.
 *
 * ⚠️  NOT A PROVIDER FAILURE, SO NO ATTEMPT IS COUNTED. 138 spent its five
 *     attempts on exactly this and then marked the refund failed, which
 *     releases the money it reserved. Parked, it stays pending (reserved),
 *     leaves the retry sweep alone, and waits for the id.
 */
create or replace function public.park_refund_awaiting_payment_reference(
  p_refund_id uuid,
  p_error     text default null
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_refund  public.refunds%rowtype;
  v_payment text;
  v_note    text := left(coalesce(nullif(trim(coalesce(p_error, '')), ''),
                    'The captured gateway payment id is not recorded on this order, so the refund cannot be sent to the gateway yet'), 1000);
begin
  if v_uid is not null and not public.has_scope('finance') then
    raise exception 'FORBIDDEN';
  end if;

  select * into v_refund from public.refunds where id = p_refund_id for update;
  if not found then
    raise exception 'NOT_FOUND: refund not found';
  end if;

  if v_refund.status <> 'pending' or v_refund.gateway_refund_id is not null then
    return json_build_object('refund_id', p_refund_id, 'parked', false, 'changed', false,
                             'state', v_refund.gateway_submit_state,
                             'reason', 'only a pending refund that has not been sent can wait for a payment id');
  end if;

  select o.gateway_payment_id into v_payment
    from public.payment_orders o where o.id = v_refund.order_id;

  -- The id is here after all: it goes back in the queue, now.
  if v_payment is not null then
    if v_refund.gateway_submit_state = 'awaiting_payment_id' then
      update public.refunds
         set gateway_submit_state = 'queued', next_gateway_submit_at = now(),
             gateway_submit_error = null
       where id = p_refund_id;
      insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
      values (v_uid, case when v_uid is null then 'system' else 'admin' end,
              'refund.payment_reference_arrived', 'refund', p_refund_id::text,
              jsonb_build_object('order_id', v_refund.order_id, 'requeued', true));
      return json_build_object('refund_id', p_refund_id, 'parked', false, 'changed', true,
                               'state', 'queued');
    end if;
    return json_build_object('refund_id', p_refund_id, 'parked', false, 'changed', false,
                             'state', v_refund.gateway_submit_state);
  end if;

  if v_refund.gateway_submit_state = 'awaiting_payment_id' then
    return json_build_object('refund_id', p_refund_id, 'parked', true, 'changed', false,
                             'state', 'awaiting_payment_id');
  end if;

  update public.refunds
     set gateway_submit_state = 'awaiting_payment_id',
         next_gateway_submit_at = null,
         last_gateway_submit_at = now(),
         gateway_submit_error = v_note
   where id = p_refund_id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, case when v_uid is null then 'system' else 'admin' end,
          'refund.awaiting_payment_reference', 'refund', p_refund_id::text, v_note,
          jsonb_build_object('order_id', v_refund.order_id, 'amount_paise', v_refund.amount_paise,
                             'previous_state', v_refund.gateway_submit_state,
                             'attempts', v_refund.gateway_submit_attempts));

  return json_build_object('refund_id', p_refund_id, 'parked', true, 'changed', true,
                           'state', 'awaiting_payment_id', 'order_id', v_refund.order_id,
                           'amount_paise', v_refund.amount_paise);
end;
$$;

comment on function public.park_refund_awaiting_payment_reference(uuid, text) is
  '267. A pending, unsent refund whose order has no captured payment id waits as awaiting_payment_id: still reserved, no attempt counted, audited once. If the id is already there it is queued instead. Service role (and finance staff).';

/**
 * What finance has to look at, one list for items 6 and 7:
 *
 *   awaiting_payment_id           parked: owed, reserved, waiting for the id
 *   exhausted_without_payment_id  138 spent its attempts on the missing id
 *   second_capture                a second charge, being given back, until
 *                                 the gateway confirms the refund
 *
 * Read through `store()` by the admin queue and the reconciliation page, so
 * `authenticated` executes it and the body checks the scope (205's lesson:
 * an application scope check does not confer EXECUTE, and a service client
 * has no auth.uid() to check).
 */
create or replace function public.finance_refunds_needing_attention(p_limit integer default 200)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_rows json;
begin
  if v_uid is not null then
    perform public.require_scope('finance');
  end if;

  select coalesce(json_agg(x order by x.waiting_since, x.refund_id), '[]'::json)
    into v_rows
    from (
      select f.id                       as refund_id,
             case when f.reason_code = 'duplicate_charge' then 'second_capture'
                  when f.gateway_submit_state = 'awaiting_payment_id' then 'awaiting_payment_id'
                  else 'exhausted_without_payment_id' end as kind,
             f.order_id,
             f.amount_paise,
             f.status,
             f.gateway_submit_state     as state,
             f.gateway_submit_error     as last_error,
             f.gateway_submit_attempts  as attempts,
             f.gateway_payment_id       as refund_payment_id,
             f.created_at,
             coalesce(f.last_gateway_submit_at, f.created_at) as waiting_since,
             o.session_id,
             o.learner_id,
             o.status                   as order_status,
             o.gateway_order_id,
             (o.gateway_payment_id is not null) as payment_reference_known
        from public.refunds f
        join public.payment_orders o on o.id = f.order_id
       where (f.reason_code = 'duplicate_charge' and f.status <> 'processed')
          or (f.gateway_refund_id is null
              and ((f.status = 'pending' and f.gateway_submit_state = 'awaiting_payment_id')
                or (f.status = 'failed' and f.gateway_submit_state = 'exhausted'
                    and f.gateway_submit_error ilike '%payment id is missing%')))
       order by coalesce(f.last_gateway_submit_at, f.created_at), f.id
       limit greatest(1, least(coalesce(p_limit, 200), 500))
    ) x;

  return v_rows;
end;
$$;

comment on function public.finance_refunds_needing_attention(integer) is
  '267. Refunds finance must watch: parked for want of the order''s payment id (still reserved), exhausted by 138 for that reason, and second captures being given back until processed. Each row carries its kind. Finance scope for a signed-in caller.';

/**
 * The payment id arrives (a capture recorded, a webhook replayed): parked
 * refunds go back in the queue, and refunds 138 exhausted for want of it
 * come back too — only while the order can still cover them, oldest first,
 * so a revived refund can never promise money a later refund already took.
 */
create or replace function public.requeue_refunds_when_payment_reference_arrives()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_requeued   uuid[] := '{}'::uuid[];
  v_revived    uuid[] := '{}'::uuid[];
  v_not_revived uuid[] := '{}'::uuid[];
  v_pending    bigint;
  r record;
begin
  if new.gateway_payment_id is null or old.gateway_payment_id is not null then
    return new;
  end if;

  with requeued as (
    update public.refunds f
       set gateway_submit_state = 'queued', next_gateway_submit_at = now(),
           gateway_submit_error = null
     where f.order_id = new.id
       and f.status = 'pending'
       and f.gateway_refund_id is null
       and f.gateway_submit_state = 'awaiting_payment_id'
    returning f.id
  )
  select coalesce(array_agg(requeued.id order by requeued.id), '{}'::uuid[]) into v_requeued from requeued;

  if new.status in ('paid_held', 'partially_refunded', 'released') then
    for r in
      select f.id, f.amount_paise
        from public.refunds f
       where f.order_id = new.id
         and f.status = 'failed'
         and f.gateway_submit_state = 'exhausted'
         and f.gateway_refund_id is null
         and f.gateway_submit_error ilike '%payment id is missing%'
       order by f.created_at, f.id
         for update
    loop
      select coalesce(sum(x.amount_paise), 0) into v_pending
        from public.refunds x
       where x.order_id = new.id and x.status = 'pending';

      if r.amount_paise <= greatest(0, new.amount_paise - new.refunded_paise - v_pending) then
        update public.refunds
           set status = 'pending', gateway_submit_state = 'queued',
               gateway_submit_attempts = 0, next_gateway_submit_at = now(),
               gateway_submit_error = null
         where id = r.id;
        v_revived := array_append(v_revived, r.id);
      else
        v_not_revived := array_append(v_not_revived, r.id);
      end if;
    end loop;
  end if;

  if cardinality(v_requeued) > 0 or cardinality(v_revived) > 0 or cardinality(v_not_revived) > 0 then
    insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
    values (auth.uid(), 'system', 'refund.payment_reference_arrived', 'payment_order', new.id::text,
            jsonb_build_object('gateway_payment_id', new.gateway_payment_id,
                               'requeued', to_jsonb(v_requeued),
                               'revived', to_jsonb(v_revived),
                               'not_revived_balance_already_promised', to_jsonb(v_not_revived)));
  end if;

  return new;
end;
$$;

comment on function public.requeue_refunds_when_payment_reference_arrives() is
  '267. When an order''s gateway_payment_id goes from null to a value, its parked refunds are queued and refunds exhausted for want of that id are revived while the order can still cover them. Audited.';

drop trigger if exists trg_refunds_follow_the_payment_reference on public.payment_orders;
create trigger trg_refunds_follow_the_payment_reference
  after update of gateway_payment_id on public.payment_orders
  for each row execute function public.requeue_refunds_when_payment_reference_arrives();


-- ═══════════════════════════════════════════════════════════════════════
--  7. A SECOND CAPTURE IS GIVEN BACK, OUTSIDE THE ORDER'S OWN BOOKS
-- ═══════════════════════════════════════════════════════════════════════

alter table public.refunds
  add column if not exists gateway_payment_id text;

comment on column public.refunds.gateway_payment_id is
  '267. The captured payment this refund goes back against when it is NOT the order''s own: a second charge on an order already paid. Null for every ordinary refund, which goes back against payment_orders.gateway_payment_id. A refund with this set is outside the order''s books: it never counts against the order''s refundable balance and never moves its refunded amount.';

alter table public.refunds drop constraint if exists refunds_reason_code_check;
alter table public.refunds
  add constraint refunds_reason_code_check
    check (reason_code is null or reason_code in
      ('policy_withdrawal','non_delivery','partial_delivery','chargeback',
       'admin_discretion','mentor_goodwill','institution_discretion',
       'duplicate_charge'));

/**
 * Give a second charge back, once.
 *
 * ⚠️  NOT THROUGH `queue_refund_intent_internal`, and on purpose. That
 *     primitive reserves against the ORDER's refundable balance and writes a
 *     credit note against the ORDER's invoice — both right for the money the
 *     order kept, both wrong for a payment it never should have taken. This
 *     writes the same refunds row (pending, queued, keyed), so the same
 *     sweep submits it, the same gateway result and webhook settle it, and
 *     finance reads it where it reads every refund — but against the second
 *     payment's own id and outside the order's books.
 *
 * Idempotent on the payment id: `second_capture:<pay_…>`, under 139's
 * unique (order_id, intent_key).
 */
create or replace function public.queue_second_capture_refund(
  p_order_id           uuid,
  p_gateway_payment_id text,
  p_amount_paise       integer,
  p_external_event_id  text
)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_order public.payment_orders%rowtype;
  v_key   text := 'second_capture:' || coalesce(p_gateway_payment_id, '');
  v_id    uuid;
begin
  if p_gateway_payment_id is null or p_gateway_payment_id !~ '^pay_[A-Za-z0-9]+$' then
    raise exception 'VALIDATION_FAILED: a second capture needs its own gateway payment id';
  end if;
  if coalesce(p_amount_paise, 0) <= 0 then
    raise exception 'VALIDATION_FAILED: a second capture needs an amount';
  end if;

  select * into v_order from public.payment_orders where id = p_order_id;
  if not found then
    raise exception 'NOT_FOUND: no such order';
  end if;
  if v_order.gateway_payment_id is not distinct from p_gateway_payment_id then
    raise exception 'CONFLICT: that is this order''s own payment, not a second one';
  end if;

  select f.id into v_id from public.refunds f
   where f.order_id = p_order_id and f.intent_key = v_key;
  if found then
    return v_id;
  end if;

  insert into public.refunds
    (order_id, amount_paise, reason, status, requested_by, reason_code, payee_user_id,
     intent_key, gateway_payment_id, gateway_submit_state, gateway_submit_attempts,
     gateway_submit_max_attempts, next_gateway_submit_at)
  values
    (p_order_id, p_amount_paise,
     'A second payment was captured for an order already paid; it goes back in full',
     'pending', null, 'duplicate_charge', coalesce(v_order.payer_user_id, v_order.learner_id),
     v_key, p_gateway_payment_id, 'queued', 0, 5, now())
  on conflict do nothing
  returning id into v_id;

  if v_id is null then
    select f.id into v_id from public.refunds f
     where f.order_id = p_order_id and f.intent_key = v_key;
    return v_id;
  end if;

  insert into public.audit_log(actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (null, 'system', 'refund.queued', 'payment_order', p_order_id::text,
          'A second payment was captured for an order already paid',
          jsonb_build_object('refund_id', v_id, 'amount_paise', p_amount_paise,
                             'reason_code', 'duplicate_charge', 'intent_key', v_key,
                             'gateway_payment_id', p_gateway_payment_id,
                             'external_event_id', p_external_event_id,
                             'payee_user_id', coalesce(v_order.payer_user_id, v_order.learner_id)));

  return v_id;
end;
$$;

comment on function public.queue_second_capture_refund(uuid, text, integer, text) is
  '267. Queues a full refund of a second capture on an order already paid, against that payment''s own id, keyed second_capture:<payment id>, reason duplicate_charge, outside the order''s books. Private: reached through record_payment_event.';

-- 264's body; a refund of a second capture does not reserve this order's
-- balance (marked 267).
create or replace function public.queue_refund_intent_internal(p_order_id uuid, p_amount_paise integer, p_reason text, p_reason_code text, p_requested_by uuid DEFAULT NULL::uuid, p_intent_key text DEFAULT NULL::text)
 returns json
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare
  v_order public.payment_orders%rowtype;
  v_refund public.refunds%rowtype;
  v_invoice public.invoices%rowtype;
  v_pending integer := 0;
  v_available integer := 0;
  v_code text := coalesce(p_reason_code,'admin_discretion');
  v_fy text;
  v_number integer;
  v_label text;
  v_bps integer := 0;
  v_taxable integer := 0;
  v_tax integer := 0;
begin
  if v_code not in ('policy_withdrawal','non_delivery','partial_delivery',
                    'chargeback','admin_discretion',
                    'mentor_goodwill','institution_discretion') then
    raise exception 'VALIDATION_FAILED: unknown refund reason code %',v_code;
  end if;
  if p_amount_paise is null or p_amount_paise <= 0 then
    raise exception 'VALIDATION_FAILED: refund must be greater than zero';
  end if;
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'REASON_REQUIRED';
  end if;

  select * into v_order from public.payment_orders where id=p_order_id for update;
  if not found then raise exception 'NOT_FOUND: no such order'; end if;
  if v_order.status not in ('paid_held','partially_refunded','released') then
    raise exception 'CONFLICT: only captured funds can be queued for refund';
  end if;

  -- Business-level idempotency BEFORE availability: the same scheduled
  -- event returning after a timeout gets the same intent instead of seeing
  -- its own reservation and failing as though it were a second refund.
  if nullif(trim(coalesce(p_intent_key,'')),'') is not null then
    select * into v_refund
      from public.refunds
     where order_id=p_order_id and intent_key=p_intent_key
     limit 1;
    if found then
      select cn.note_number into v_label from public.credit_notes cn
       where cn.refund_id=v_refund.id limit 1;
      return json_build_object('refund_id',v_refund.id,'amount_paise',v_refund.amount_paise,
        'credit_note',v_label,'reason_code',coalesce(v_refund.reason_code,v_code),
        'payee_user_id',v_refund.payee_user_id,'duplicate',true);
    end if;
  end if;

  -- 267: a refund of a SECOND capture is that payment's, not this order's.
  select coalesce(sum(r.amount_paise),0)::integer into v_pending
    from public.refunds r
   where r.order_id=p_order_id and r.status='pending'
     and r.gateway_payment_id is null;
  v_available := greatest(0,v_order.amount_paise-v_order.refunded_paise-v_pending);
  if p_amount_paise > v_available then
    raise exception 'VALIDATION_FAILED: refund exceeds the unreserved refundable balance';
  end if;

  insert into public.refunds
    (order_id,amount_paise,reason,status,requested_by,reason_code,payee_user_id,
     intent_key,gateway_submit_state,gateway_submit_attempts,gateway_submit_max_attempts,
     next_gateway_submit_at)
  values
    (p_order_id,p_amount_paise,p_reason,'pending',p_requested_by,v_code,
     coalesce(v_order.payer_user_id,v_order.learner_id),nullif(trim(coalesce(p_intent_key,'')),''),
     'queued',0,5,now()+interval '2 minutes')
  returning * into v_refund;

  -- Credit-note numbering is serialized per financial year. The previous
  -- max(number)+1 code had a concurrency race under simultaneous refunds.
  select * into v_invoice from public.invoices where order_id=p_order_id;
  if found then
    v_fy := v_invoice.financial_year;
    perform pg_advisory_xact_lock(hashtext('credit_note:'||v_fy));
    select coalesce(max(number),0)+1 into v_number
      from public.credit_notes where financial_year=v_fy;
    v_label := public.document_number('credit_note',v_fy,v_number);
    -- 264: a credit note follows its invoice. An invoice issued while tax
    -- was off carries no rate, so its credit note reverses no tax either.
    if v_invoice.tax_rate_bps is null then
      v_bps := null;
      v_taxable := p_amount_paise;
      v_tax := null;
    else
      v_bps := v_invoice.tax_rate_bps;
      v_taxable := (p_amount_paise::bigint*10000)/(10000+v_bps);
      v_tax := p_amount_paise-v_taxable;
    end if;
    insert into public.credit_notes
      (invoice_id,refund_id,financial_year,number,note_number,amount_paise,
       reason,taxable_value_paise,tax_rate_bps,tax_amount_paise)
    values
      (v_invoice.id,v_refund.id,v_fy,v_number,v_label,p_amount_paise,p_reason,
       v_taxable,v_bps,v_tax);
  end if;

  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason,metadata)
  values(p_requested_by,null,'refund.queued','payment_order',p_order_id::text,p_reason,
    jsonb_build_object('refund_id',v_refund.id,'amount_paise',p_amount_paise,
      'reason_code',v_code,'intent_key',p_intent_key,
      'payee_user_id',coalesce(v_order.payer_user_id,v_order.learner_id),
      'pending_refund_paise_before',v_pending,'tax_reversed_paise',coalesce(v_tax,0)));

  return json_build_object('refund_id',v_refund.id,'amount_paise',p_amount_paise,
    'credit_note',v_label,'reason_code',v_code,
    'payee_user_id',coalesce(v_order.payer_user_id,v_order.learner_id),
    'tax_reversed_paise',coalesce(v_tax,0),'duplicate',false);
end;
$$;

-- 264's body; a refund of a second capture is no part of this order's
-- position (marked 267).
create or replace function public.order_refund_position(p_order_id uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_order     public.payment_orders%rowtype;
  v_policy    bigint := 0;
  v_other     bigint := 0;
  v_processed bigint := 0;
  v_pending   bigint := 0;
  v_untracked bigint := 0;
  v_base      bigint := 0;
  v_unreserved bigint := 0;
begin
  select * into v_order from public.payment_orders o where o.id = p_order_id;
  if not found then
    raise exception 'NOT_FOUND: no such order';
  end if;

  -- Pending AND processed: a pending refund is money already promised
  -- (137), and leaving it out of the quote is how a second submit paid
  -- again. Failed refunds returned nothing and count for nothing.
  -- 267: a refund of a SECOND capture goes back against that payment and
  -- was never this order's money, so it counts for nothing here either.
  select coalesce(sum(r.amount_paise) filter (
           where r.reason_code in ('policy_withdrawal','non_delivery','partial_delivery')), 0),
         coalesce(sum(r.amount_paise) filter (
           where r.reason_code is null
              or r.reason_code not in ('policy_withdrawal','non_delivery','partial_delivery')), 0),
         coalesce(sum(r.amount_paise) filter (where r.status = 'processed'), 0),
         coalesce(sum(r.amount_paise) filter (where r.status = 'pending'), 0)
    into v_policy, v_other, v_processed, v_pending
    from public.refunds r
   where r.order_id = p_order_id
     and r.status in ('pending','processed')
     and r.gateway_payment_id is null;

  -- Money the gateway returned with no intent of ours (a dashboard refund
  -- the webhook recorded): not the policy's, so it reduces the base.
  v_untracked := greatest(0, v_order.refunded_paise::bigint - v_processed);
  v_other := v_other + v_untracked;

  v_base := greatest(0, v_order.amount_paise::bigint - v_other);
  v_unreserved := greatest(0, v_order.amount_paise::bigint - v_order.refunded_paise - v_pending);

  return json_build_object(
    'amount_paise',          v_order.amount_paise,
    'policy_refunded_paise', v_policy,
    'other_refunded_paise',  v_other,
    'base_paise',            v_base,
    'room_paise',            least(greatest(0, v_base - v_policy), v_unreserved),
    'unreserved_paise',      v_unreserved);
end;
$$;

-- 189's body; a second capture's refund is not this order's refund, so it
-- does not stand in for the unseated one (marked 267).
create or replace function public.queue_unseated_refunds(p_limit int default 100)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_order record;
  v_queued int := 0;
  v_failed int := 0;
begin
  if auth.uid() is not null and not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  for v_order in
    select o.id, o.amount_paise, o.refunded_paise, o.learner_id, o.unseated_reason
      from public.payment_orders o
     where o.unseated_at is not null
       and o.status = 'paid_held'
       and o.refunded_paise = 0
       -- Not already queued: the intent key makes a second call harmless,
       -- but skipping is cheaper than a round trip that returns `duplicate`.
       and not exists (
         select 1 from public.refunds r
          where r.order_id = o.id and r.status in ('pending','requested','processed')
            and r.gateway_payment_id is null
       )
     order by o.unseated_at
     limit greatest(1, least(coalesce(p_limit, 100), 500))
  loop
    begin
      /**
       * `non_delivery` is the honest code: the learner paid for a seat and
       * no seat was delivered. It is also the code the refund policy treats
       * as cash-only (027) — store credit would be the wrong remedy for
       * something we failed to give them at all.
       *
       * The full amount, always. A partial refund would imply they received
       * part of what they paid for, and they received none of it.
       */
      perform public.queue_refund_intent_internal(
        v_order.id,
        v_order.amount_paise,
        coalesce(v_order.unseated_reason,
                 'the hold on this seat lapsed before the payment arrived'),
        'non_delivery',
        null,
        'unseated:' || v_order.id::text
      );
      v_queued := v_queued + 1;
    exception when others then
      /**
       * One order that cannot be queued must not stop the rest. The row
       * keeps `unseated_at`, so the next sweep tries again — and the error
       * is recorded rather than swallowed, because a refund that silently
       * never queues is the defect this migration exists to fix, repeating
       * itself one level down.
       */
      v_failed := v_failed + 1;
      insert into public.audit_log(actor_id, actor_role, action, entity_type, entity_id, metadata)
      values (null, 'system', 'refund.unseated_queue_failed', 'payment_order', v_order.id::text,
              jsonb_build_object('error', sqlerrm, 'sqlstate', sqlstate));
    end;
  end loop;

  return json_build_object('queued', v_queued, 'failed', v_failed);
end;
$$;

-- 138's body; a refund goes back against its own payment when it names one
-- (marked 267). Every reference is qualified: `gateway_payment_id` is also
-- an output column of this function (065's family).
create or replace function public.claim_refunds_due_for_submission(
  p_limit integer default 100
)
returns table(
  refund_id uuid,
  order_id uuid,
  amount_paise integer,
  reason text,
  gateway_payment_id text,
  gateway_order_id text,
  attempts integer,
  max_attempts integer
)
language plpgsql security definer set search_path=public as $$
begin
  return query
  with due as (
    select r.id
      from public.refunds r
     where r.status='pending'
       and r.gateway_refund_id is null
       and r.gateway_submit_state in ('queued','retry_due')
       and coalesce(r.next_gateway_submit_at,r.created_at) <= now()
       and r.gateway_submit_attempts < r.gateway_submit_max_attempts
     order by coalesce(r.next_gateway_submit_at,r.created_at), r.created_at
     for update skip locked
     limit greatest(1,least(coalesce(p_limit,100),500))
  ), claimed as (
    update public.refunds r
       set next_gateway_submit_at = now() + interval '5 minutes'
      from due
     where r.id=due.id
     returning r.*
  )
  select c.id,c.order_id,c.amount_paise,c.reason,
         coalesce(c.gateway_payment_id, o.gateway_payment_id),o.gateway_order_id,
         c.gateway_submit_attempts,c.gateway_submit_max_attempts
    from claimed c
    join public.payment_orders o on o.id=c.order_id;
end;
$$;


-- ═══════════════════════════════════════════════════════════════════════
--  GRANTS — named, because `revoke … from public` does not remove
--  Supabase's default grants to anon and authenticated (225).
-- ═══════════════════════════════════════════════════════════════════════
revoke all on function public.confirm_paid_seat(uuid, uuid) from public, anon, authenticated;
grant execute on function public.confirm_paid_seat(uuid, uuid) to service_role;
revoke all on function public.order_release_payee(uuid) from public, anon, authenticated;
grant execute on function public.order_release_payee(uuid) to service_role;
revoke all on function public.park_refund_awaiting_payment_reference(uuid, text) from public, anon, authenticated;
grant execute on function public.park_refund_awaiting_payment_reference(uuid, text) to service_role;
revoke all on function public.finance_refunds_needing_attention(integer) from public, anon;
grant execute on function public.finance_refunds_needing_attention(integer) to authenticated, service_role;
revoke all on function public.queue_second_capture_refund(uuid, text, integer, text) from public, anon, authenticated;
grant execute on function public.queue_second_capture_refund(uuid, text, integer, text) to service_role;
revoke all on function public.close_pool_offers_with_the_pool() from public, anon, authenticated;
revoke all on function public.requeue_refunds_when_payment_reference_arrives() from public, anon, authenticated;
revoke all on function public.repoint_unreleased_orders_to_new_partner() from public, anon, authenticated;


-- ═══════════════════════════════════════════════════════════════════════
--  Flags the proofs switch, as they stood before. Compared at the end.
-- ═══════════════════════════════════════════════════════════════════════
create temp table m267_flags_before as
select f.key, f.rollout, f.enabled, f.learner_enabled, f.mentor_enabled, f.anonymous_enabled
  from public.feature_flags f;


-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 1 · NO FIXTURE: STRUCTURE, GRANTS, AND EVERY FUNCTION CALLED
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_def text;
  v_sig text;
  v_res json;
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  select string_agg(pg_get_constraintdef(c.oid), ' ') into v_def
    from pg_constraint c
   where c.conrelid = 'public.refunds'::regclass and c.contype = 'c'
     and pg_get_constraintdef(c.oid) ilike '%gateway_submit_state%';
  if v_def is null
     or position('awaiting_payment_id' in v_def) = 0
     or position('retry_due' in v_def) = 0
     or position('exhausted' in v_def) = 0 then
    raise exception '267: the refunds submission-state check is not the widened list (%)', v_def;
  end if;

  if not exists (select 1 from pg_trigger
                  where tgrelid = 'public.campaigns'::regclass
                    and tgname = 'trg_pool_offers_close_with_the_pool' and tgenabled <> 'D') then
    raise exception '267: the trigger that closes offers with their pool is missing or disabled';
  end if;
  if not exists (select 1 from pg_trigger
                  where tgrelid = 'public.payment_orders'::regclass
                    and tgname = 'trg_refunds_follow_the_payment_reference' and tgenabled <> 'D') then
    raise exception '267: the trigger that requeues refunds when the payment id arrives is missing or disabled';
  end if;
  if not exists (select 1 from pg_trigger
                  where tgrelid = 'public.sessions'::regclass
                    and tgname = 'trg_session_payee_follows_partner' and tgenabled <> 'D') then
    raise exception '267: 265''s handover trigger is missing or disabled';
  end if;

  -- The private helpers are nobody's but the service role's.
  foreach v_sig in array array[
    'public.confirm_paid_seat(uuid,uuid)',
    'public.order_release_payee(uuid)',
    'public.park_refund_awaiting_payment_reference(uuid,text)',
    'public.queue_second_capture_refund(uuid,text,integer,text)'
  ] loop
    if has_function_privilege('anon', v_sig, 'execute')
       or has_function_privilege('authenticated', v_sig, 'execute') then
      raise exception '267: % is callable by a client role', v_sig;
    end if;
  end loop;
  if has_function_privilege('anon', 'public.finance_refunds_needing_attention(integer)', 'execute') then
    raise exception '267: the finance refund list is callable signed out';
  end if;
  if not has_function_privilege('authenticated', 'public.finance_refunds_needing_attention(integer)', 'execute') then
    raise exception '267: the finance refund list is not callable by the request client that renders it';
  end if;

  -- The second-charge refund kind is allowed by the column, and the new
  -- column exists.
  select string_agg(pg_get_constraintdef(c.oid), ' ') into v_def
    from pg_constraint c
   where c.conrelid = 'public.refunds'::regclass and c.contype = 'c'
     and c.conname = 'refunds_reason_code_check';
  if v_def is null or position('duplicate_charge' in v_def) = 0 or position('institution_discretion' in v_def) = 0 then
    raise exception '267: the refunds reason-code check is not the widened list (%)', v_def;
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'refunds'
                    and column_name = 'gateway_payment_id') then
    raise exception '267: refunds.gateway_payment_id is missing';
  end if;
  begin
    perform public.queue_second_capture_refund(gen_random_uuid(), 'pay_267probe', 100, '267-probe');
    raise exception '267: a second-capture refund was queued for an order that does not exist';
  exception when others then
    if sqlerrm not like 'NOT_FOUND%' then raise; end if;
  end;
  begin
    perform public.queue_second_capture_refund(gen_random_uuid(), 'not a payment id', 100, '267-probe');
    raise exception '267: a second-capture refund was queued with no payment id';
  exception when others then
    if sqlerrm not like 'VALIDATION_FAILED%' then raise; end if;
  end;
  begin
    perform public.order_refund_position(gen_random_uuid());
    raise exception '267: an order that does not exist has a refund position';
  exception when others then
    if sqlerrm not like 'NOT_FOUND%' then raise; end if;
  end;

  -- Called with arguments that reach no row and write nothing.
  if public.order_release_payee(gen_random_uuid()) is not null then
    raise exception '267: an order that does not exist has a payee';
  end if;
  if public.confirm_paid_seat(gen_random_uuid(), gen_random_uuid()) <> 'absent' then
    raise exception '267: a seat that does not exist was confirmed';
  end if;
  begin
    perform public.park_refund_awaiting_payment_reference(gen_random_uuid(), null);
    raise exception '267: a refund that does not exist was parked';
  exception when others then
    if sqlerrm not like 'NOT_FOUND%' then raise; end if;
  end;
  v_res := public.finance_refunds_needing_attention(5);
  if json_typeof(v_res) <> 'array' then
    raise exception '267: the finance refund list is not a list (%)', v_res;
  end if;

  -- The redefinitions refuse a caller with no identity before reading anything.
  begin
    perform public.create_payment_order(gen_random_uuid(), 0);
    raise exception '267: create_payment_order ran with no caller';
  exception when others then
    if sqlerrm not like 'UNAUTHENTICATED%' then raise; end if;
  end;
  begin
    perform public.release_payout(gen_random_uuid(), 1);
    raise exception '267: release_payout ran with no caller';
  exception when others then
    if sqlerrm not like 'FORBIDDEN%' then raise; end if;
  end;
  begin
    perform public.release_split_payout(gen_random_uuid(), 1);
    raise exception '267: release_split_payout ran with no caller';
  exception when others then
    if sqlerrm not like 'FORBIDDEN%' then raise; end if;
  end;
  begin
    perform public.set_refund_grant('platform', null, true, false, null, null, null, '267 probe, no caller');
    raise exception '267: set_refund_grant ran with no caller';
  exception when others then
    if sqlerrm not like 'UNAUTHENTICATED%' then raise; end if;
  end;

  -- Item 4, recorded rather than changed: both live partner feeds read the
  -- deadline (103:123, 151:96, 230:696).
  foreach v_sig in array array[
    'public.mentor_opportunity_feed_pre230(integer,integer)',
    'public.mentor_opportunity_feed_hyper(integer,integer)'
  ] loop
    v_def := pg_get_functiondef(v_sig::regprocedure);
    if v_def !~* 'expires_at\s*>\s*now\(\)' then
      raise exception '267: % lists pools without reading their deadline', v_sig;
    end if;
  end loop;
end $$;


-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 2 · SEATS — rolled back
--
--  Classes and people built here. A one-place class where a member's hold
--  lapses: taken again; lapses again and a stranger buys it; the member is
--  refused; the member's open gateway sheet is paid anyway and seats
--  nobody. A second class where the lapsed place stayed free: the capture
--  seats them. A failed attempt retried. A full class that absorbs one
--  more, with the late payer's seat already released.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_stage   text := 'arrange';
  v_track   text;
  v_tag     text := substr(md5(random()::text), 1, 12);
  v_p1 uuid := gen_random_uuid();
  v_p2 uuid := gen_random_uuid();
  v_p3 uuid := gen_random_uuid();
  v_p4 uuid := gen_random_uuid();
  v_m  uuid := gen_random_uuid();   -- a member whose kept place lapses
  v_s  uuid := gen_random_uuid();   -- a stranger who buys it
  v_x  uuid := gen_random_uuid();   -- a learner whose lapsed place stays free
  v_w  uuid := gen_random_uuid();   -- a learner whose first attempt fails
  v_y  uuid := gen_random_uuid();   -- a learner released from a full class
  v_crowd uuid[];
  v_k  uuid := gen_random_uuid();
  v_k2 uuid := gen_random_uuid();
  v_k3 uuid := gen_random_uuid();
  v_k4 uuid := gen_random_uuid();
  v_cap     int;
  v_overage int;
  v_res     json;
  v_order   uuid;
  v_order_m uuid;
  v_row     record;
begin
  begin
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);

    select v.key into v_track from public.verticals v
     where v.enabled and v.key <> 'general' order by v.key limit 1;
    if v_track is null then
      raise exception 'seat-267-probe-skip: no enabled track to hold a class';
    end if;

    select greatest(r.overage_min_capacity, 2), r.overage_seats into v_cap, v_overage
      from public.reservation_settings r where r.id = 1;
    if v_cap is null then
      raise exception 'seat-267-probe-skip: reservation_settings has no row 1';
    end if;
    select array_agg(gen_random_uuid()) into v_crowd from generate_series(1, v_cap);

    insert into auth.users (id)
      select u from unnest(array[v_p1, v_p2, v_p3, v_p4, v_m, v_s, v_x, v_w, v_y] || v_crowd) u;
    insert into public.profiles (id, full_name)
      select u, '267 probe seat person'
        from unnest(array[v_p1, v_p2, v_p3, v_p4, v_m, v_s, v_x, v_w, v_y] || v_crowd) u
      on conflict (id) do update set full_name = excluded.full_name;
    insert into public.role_memberships (user_id, role, status)
      select u, 'mentor', 'active' from unnest(array[v_p1, v_p2, v_p3, v_p4]) u
      on conflict (user_id, role) do nothing;
    insert into public.role_memberships (user_id, role, status)
      select u, 'learner', 'active' from unnest(array[v_m, v_s, v_x, v_w, v_y] || v_crowd) u
      on conflict (user_id, role) do nothing;

    -- One partner per class: 030's commitment limits are not what this is about.
    insert into public.sessions
      (id, mentor_id, title, vertical_key, price_paise, mode, language,
       scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
    values
      (v_k,  v_p1, '267 probe one-place class',        v_track, 10000, 'video', 'en', now() + interval '7 days',  60, 'Asia/Kolkata', 1, 1,     'scheduled'),
      (v_k2, v_p2, '267 probe second one-place class', v_track, 10000, 'video', 'en', now() + interval '8 days',  60, 'Asia/Kolkata', 1, 1,     'scheduled'),
      (v_k3, v_p3, '267 probe retried class',          v_track, 10000, 'video', 'en', now() + interval '9 days',  60, 'Asia/Kolkata', 1, 1,     'scheduled'),
      (v_k4, v_p4, '267 probe full class',             v_track, 10000, 'video', 'en', now() + interval '10 days', 60, 'Asia/Kolkata', 1, v_cap, 'scheduled');

    -- M's place, kept for them by a members' window that ran out a minute ago.
    insert into public.session_participants (session_id, user_id, seat_status, reserved_until)
    values (v_k, v_m, 'reserved', now() - interval '1 minute');

    -- The full class: every place confirmed, Y's released, Y's sheet open.
    insert into public.session_participants (session_id, user_id, seat_status)
      select v_k4, u, 'confirmed' from unnest(v_crowd) u;
    insert into public.session_participants (session_id, user_id, seat_status)
    values (v_k4, v_y, 'released');
    insert into public.payment_orders
      (session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway,
       amount_paise, platform_fee_paise, mentor_amount_paise, status)
    values (v_k4, v_y, v_y, v_p4, 'order_267y' || v_tag, 'razorpay', 10000, 0, 10000, 'attempted');

    v_stage := 'act';

    -- ── 1. M's place lapsed and is still free: taken again, and M pays ──
    perform set_config('request.jwt.claim.sub', v_m::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_m::text, 'role', 'authenticated')::text, true);
    v_res := public.create_payment_order(v_k, 0);
    v_order_m := (v_res->>'order_id')::uuid;
    if v_order_m is null or (v_res->>'created')::boolean is not true
       or (v_res->>'seat_retaken')::boolean is not true then
      raise exception '267: a lapsed place that was still free was not taken again (%)', v_res;
    end if;
    select p.seat_status, p.reserved_until into v_row
      from public.session_participants p where p.session_id = v_k and p.user_id = v_m;
    if v_row.seat_status <> 'reserved' or v_row.reserved_until <= now() then
      raise exception '267: the re-taken place is not a live hold (% until %)', v_row.seat_status, v_row.reserved_until;
    end if;
    if public.seats_taken(v_k) <> 1 then
      raise exception '267: a one-place class holds % places after a re-take', public.seats_taken(v_k);
    end if;
    if not exists (select 1 from public.audit_log a
                    where a.action = 'seat.hold_retaken' and a.entity_id = v_k::text and a.actor_id = v_m) then
      raise exception '267: re-taking a lapsed place wrote no audit row';
    end if;

    -- ── 2. It lapses again, and a stranger buys the place ──
    update public.session_participants set reserved_until = now() - interval '1 minute'
     where session_id = v_k and user_id = v_m;
    perform set_config('request.jwt.claim.sub', v_s::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_s::text, 'role', 'authenticated')::text, true);
    v_res := public.create_payment_order(v_k, 0);
    if (v_res->>'created')::boolean is not true then
      raise exception '267: a stranger could not buy a place whose hold had lapsed (%)', v_res;
    end if;
    if public.seats_taken(v_k) <> 1 then
      raise exception '267: a one-place class holds % places', public.seats_taken(v_k);
    end if;

    -- ── 3. M comes back to pay: refused, by name, and nothing moves ──
    perform set_config('request.jwt.claim.sub', v_m::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_m::text, 'role', 'authenticated')::text, true);
    begin
      perform public.create_payment_order(v_k, 0);
      raise exception '267: a member past their window was let pay for a place a stranger holds';
    exception when others then
      if sqlerrm not like 'SEAT_HOLD_LAPSED%' then raise; end if;
    end;
    if (select o.status from public.payment_orders o where o.id = v_order_m) <> 'created'
       or (select p.seat_status from public.session_participants p
            where p.session_id = v_k and p.user_id = v_s) <> 'reserved' then
      raise exception '267: the refused checkout changed an order or a seat';
    end if;

    -- ── 4. M's gateway sheet was still open: the money lands anyway ──
    update public.payment_orders set gateway_order_id = 'order_267m' || v_tag where id = v_order_m;
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    v_res := public.record_payment_event('evt_267_m_' || v_tag, 'order_267m' || v_tag, 'payment.captured', 10000, true,
      jsonb_build_object('payload', jsonb_build_object('payment', jsonb_build_object('entity',
        jsonb_build_object('id', 'pay_267m' || v_tag)))));
    if (v_res->>'seated')::boolean is not false or (v_res->>'moved_money')::boolean is not true then
      raise exception '267: a late capture seated a member whose place a stranger holds (%)', v_res;
    end if;
    select o.status, o.unseated_at into v_row from public.payment_orders o where o.id = v_order_m;
    if v_row.status <> 'paid_held' or v_row.unseated_at is null then
      raise exception '267: the late capture was not recorded as held and unseated (% %)', v_row.status, v_row.unseated_at;
    end if;
    if exists (select 1 from public.session_participants p
                where p.session_id = v_k and p.seat_status = 'confirmed') then
      raise exception '267: a one-place class was sold twice';
    end if;
    if public.seats_taken(v_k) <> 1 then
      raise exception '267: a one-place class holds % places after the late capture', public.seats_taken(v_k);
    end if;
    if not exists (select 1 from public.audit_log a
                    where a.action = 'seat.hold_lapsed_at_capture' and a.entity_id = v_order_m::text) then
      raise exception '267: the refused late seat wrote no audit row';
    end if;

    -- ── 5. X's hold lapsed mid-payment and nobody took the place ──
    perform set_config('request.jwt.claim.sub', v_x::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_x::text, 'role', 'authenticated')::text, true);
    v_res := public.create_payment_order(v_k2, 0);
    v_order := (v_res->>'order_id')::uuid;
    update public.session_participants set reserved_until = now() - interval '1 minute'
     where session_id = v_k2 and user_id = v_x;
    update public.payment_orders set gateway_order_id = 'order_267x' || v_tag where id = v_order;
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    v_res := public.record_payment_event('evt_267_x_' || v_tag, 'order_267x' || v_tag, 'payment.captured', 10000, true,
      jsonb_build_object('payload', jsonb_build_object('payment', jsonb_build_object('entity',
        jsonb_build_object('id', 'pay_267x' || v_tag)))));
    if (v_res->>'seated')::boolean is not true
       or (select p.seat_status from public.session_participants p
            where p.session_id = v_k2 and p.user_id = v_x) <> 'confirmed'
       or (select o.unseated_at from public.payment_orders o where o.id = v_order) is not null then
      raise exception '267: a lapsed hold on a place nobody took was not confirmed by the payment (%)', v_res;
    end if;

    -- ── 6. W's first attempt is declined, W tries again, and pays ──
    perform set_config('request.jwt.claim.sub', v_w::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_w::text, 'role', 'authenticated')::text, true);
    v_res := public.create_payment_order(v_k3, 0);
    v_order := (v_res->>'order_id')::uuid;
    update public.payment_orders set gateway_order_id = 'order_267w' || v_tag where id = v_order;
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    perform public.record_payment_event('evt_267_wf_' || v_tag, 'order_267w' || v_tag, 'payment.failed', 10000, true,
      jsonb_build_object('payload', jsonb_build_object('payment', jsonb_build_object('entity',
        jsonb_build_object('id', 'pay_267wf' || v_tag)))));
    if (select o.status from public.payment_orders o where o.id = v_order) <> 'failed'
       or (select p.seat_status from public.session_participants p
            where p.session_id = v_k3 and p.user_id = v_w) <> 'released' then
      raise exception '267: a declined attempt did not fail the order and hand the place back';
    end if;
    perform set_config('request.jwt.claim.sub', v_w::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_w::text, 'role', 'authenticated')::text, true);
    v_res := public.create_payment_order(v_k3, 0);
    if (v_res->>'order_id')::uuid is distinct from v_order or (v_res->>'created')::boolean is not false
       or (select p.seat_status from public.session_participants p
            where p.session_id = v_k3 and p.user_id = v_w) <> 'reserved' then
      raise exception '267: trying again after a declined attempt did not hold the place on the same order (%)', v_res;
    end if;
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    v_res := public.record_payment_event('evt_267_wc_' || v_tag, 'order_267w' || v_tag, 'payment.captured', 10000, true,
      jsonb_build_object('payload', jsonb_build_object('payment', jsonb_build_object('entity',
        jsonb_build_object('id', 'pay_267wc' || v_tag)))));
    if (select o.status from public.payment_orders o where o.id = v_order) <> 'paid_held'
       or (select p.seat_status from public.session_participants p
            where p.session_id = v_k3 and p.user_id = v_w) <> 'confirmed' then
      raise exception '267: a successful retry after a decline left the order % or the seat unconfirmed',
        (select o.status from public.payment_orders o where o.id = v_order);
    end if;

    -- ── 7. A full class that absorbs one more; Y's seat was released ──
    if coalesce(v_overage, 0) > 0 then
      v_res := public.record_payment_event('evt_267_y_' || v_tag, 'order_267y' || v_tag, 'payment.captured', 10000, true,
        jsonb_build_object('payload', jsonb_build_object('payment', jsonb_build_object('entity',
          jsonb_build_object('id', 'pay_267y' || v_tag)))));
      if (v_res->>'seated')::boolean is not false then
        raise exception '267: a released seat on a full class was re-seated past the capacity trigger (%)', v_res;
      end if;
      select o.status, o.unseated_at into v_row
        from public.payment_orders o where o.gateway_order_id = 'order_267y' || v_tag;
      if v_row.status <> 'paid_held' or v_row.unseated_at is null then
        raise exception '267: the capture on a full class was not recorded as held and unseated';
      end if;
      if not exists (select 1 from public.payment_events e
                      where e.external_event_id = 'evt_267_y_' || v_tag and e.processed_at is not null) then
        raise exception '267: the capture on a full class was not recorded';
      end if;
      if (select count(*) from public.session_participants p
           where p.session_id = v_k4 and p.seat_status = 'confirmed') <> v_cap then
        raise exception '267: a full class did not stay at its capacity';
      end if;
    else
      raise notice '267: SKIPPED the full-class capture - reservation_settings.overage_seats is 0 here, so no class absorbs one more';
    end if;

    raise exception 'seat-267-probe-rollback';
  exception when others then
    if sqlerrm like 'seat-267-probe-rollback%' then
      raise notice '267: a lapsed place is taken again only while free, refused by name once filled, never confirmed at capture past a stranger, confirmed when nobody took it; a declined attempt retried is captured; a full class records a late capture instead of failing it - all rolled back';
    elsif sqlerrm like 'seat-267-probe-skip%' then
      raise notice '267: seat probe SKIPPED - %', sqlerrm;
    elsif sqlerrm like '267:%' then
      raise;
    elsif v_stage = 'arrange' then
      raise notice '267: seat probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    else
      raise exception '267: a seat or capture function is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  if exists (select 1 from public.sessions s where s.id in (v_k, v_k2, v_k3, v_k4))
     or exists (select 1 from public.payment_events e where e.external_event_id like 'evt\_267\_%' escape '\'
                                                         and e.external_event_id like '%' || v_tag) then
    raise exception '267: the seat probe left rows behind - the rollback did not take';
  end if;
end $$;


-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 3 · THE REMAINING STAGES PAY WHOEVER TEACHES THEM — rolled back
--
--  A three-stage class, 30,001 paise paid. Stage 1 released to A. The class
--  is handed to B. Stages 2 and 3 release to B. Stage 1's payout is
--  untouched, the order total is exactly what was paid, and nothing more
--  moves after the last stage. Then a co-taught class handed over: the
--  co-mentor keeps their share and the lead's share goes to B.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_stage   text := 'arrange';
  v_track   text;
  v_tag     text := substr(md5(random()::text), 1, 12);
  v_a  uuid := gen_random_uuid();   -- taught stage 1
  v_a2 uuid := gen_random_uuid();   -- led the co-taught class before the handover
  v_b  uuid := gen_random_uuid();   -- the replacement
  v_c  uuid := gen_random_uuid();   -- the co-mentor
  v_l  uuid := gen_random_uuid();
  v_l2 uuid := gen_random_uuid();
  v_g  uuid := gen_random_uuid();
  v_f  uuid := gen_random_uuid();
  v_t  uuid := gen_random_uuid();
  v_t2 uuid := gen_random_uuid();
  v_o  uuid := gen_random_uuid();
  v_o2 uuid := gen_random_uuid();
  v_staff_error text;
  v_res  json;
  v_sum  bigint;
  v_meta jsonb;
begin
  begin
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);

    select v.key into v_track from public.verticals v
     where v.enabled and v.key <> 'general' order by v.key limit 1;
    if v_track is null then
      raise exception 'payee-267-probe-skip: no enabled track to hold a class';
    end if;

    insert into auth.users (id) values (v_a), (v_a2), (v_b), (v_c), (v_l), (v_l2), (v_g), (v_f);
    insert into public.profiles (id, full_name) values
      (v_a, '267 probe first partner'), (v_a2, '267 probe co-taught lead'),
      (v_b, '267 probe replacement'), (v_c, '267 probe co-mentor'),
      (v_l, '267 probe learner'), (v_l2, '267 probe learner two')
      on conflict (id) do update set full_name = excluded.full_name;
    insert into public.role_memberships (user_id, role, status) values
      (v_a, 'mentor', 'active'), (v_a2, 'mentor', 'active'), (v_b, 'mentor', 'active'),
      (v_c, 'mentor', 'active'), (v_l, 'learner', 'active'), (v_l2, 'learner', 'active')
      on conflict (user_id, role) do update set status = 'active';
    insert into public.payout_accounts (user_id, gateway_account_ref, kyc_status) values
      (v_a, 'acc_267a' || v_tag, 'verified'), (v_a2, 'acc_267d' || v_tag, 'verified'),
      (v_b, 'acc_267b' || v_tag, 'verified'), (v_c, 'acc_267c' || v_tag, 'verified');

    begin
      insert into public.admin_email_domains (domain, note)
        values ('payee267-probe.invalid', '267 proof, rolled back') on conflict (domain) do nothing;
      insert into public.profiles (id, full_name, email, is_internal) values
        (v_g, '267 probe granter', 'granter@payee267-probe.invalid', true),
        (v_f, '267 probe finance', 'finance@payee267-probe.invalid', true)
        on conflict (id) do update
          set full_name = excluded.full_name, email = excluded.email, is_internal = true;
      insert into public.role_memberships (user_id, role, status, granted_by)
        values (v_f, 'admin', 'active', v_g)
        on conflict (user_id, role) do update set status = 'active', granted_by = excluded.granted_by;
      insert into public.admin_profiles (user_id, granted_by, scopes)
        values (v_f, v_g, array['finance']::text[])
        on conflict (user_id) do update set scopes = array['finance']::text[], granted_by = excluded.granted_by;
    exception when others then
      v_staff_error := sqlerrm;
    end;

    insert into public.sessions
      (id, mentor_id, title, vertical_key, price_paise, mode, language,
       scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
    values
      (v_t,  v_a,  '267 probe three-stage class', v_track, 30001, 'video', 'en', now() + interval '1 day', 60, 'Asia/Kolkata', 1, 5, 'scheduled'),
      (v_t2, v_a2, '267 probe co-taught class',   v_track, 10000, 'video', 'en', now() + interval '2 days', 60, 'Asia/Kolkata', 1, 5, 'scheduled');

    insert into public.session_deliverables (session_id, label, sort_order, tranche) values
      (v_t, '267 probe stage one', 0, 1),
      (v_t, '267 probe stage two', 1, 2),
      (v_t, '267 probe stage three', 2, 3);
    insert into public.session_co_mentors (session_id, mentor_id, share_bps, accepted_at)
      values (v_t2, v_c, 2000, now());

    insert into public.session_participants (session_id, user_id, seat_status) values
      (v_t, v_l, 'confirmed'), (v_t2, v_l2, 'confirmed');

    -- Paid while both classes were still ahead.
    insert into public.payment_orders
      (id, session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway_payment_id, gateway,
       amount_paise, platform_fee_paise, mentor_amount_paise, status, paid_at)
    values
      (v_o,  v_t,  v_l,  v_l,  v_a,  'order_267t' || v_tag, 'pay_267t' || v_tag, 'razorpay', 30001, 0, 30001, 'paid_held', now()),
      (v_o2, v_t2, v_l2, v_l2, v_a2, 'order_267u' || v_tag, 'pay_267u' || v_tag, 'razorpay', 10000, 0, 10000, 'paid_held', now());

    -- Both classes ran and finished.
    update public.sessions set scheduled_at = now() - interval '3 hours' where id in (v_t, v_t2);
    update public.sessions set status = 'live' where id in (v_t, v_t2);
    update public.sessions set status = 'completed', completed_at = now() - interval '2 hours' where id in (v_t, v_t2);

    v_stage := 'act';
    perform set_config('request.jwt.claim.sub', v_f::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_f::text, 'role', 'authenticated')::text, true);
    if v_staff_error is not null or not public.has_scope('finance') then
      raise exception 'payee-267-probe-skip: the admin fixture did not become finance staff (%)',
        coalesce(v_staff_error, 'has_scope is false');
    end if;

    -- ── Stage 1, while A teaches ──
    v_res := public.release_split_payout(v_o, 1);
    if (v_res->>'mentor_id')::uuid is distinct from v_a or (v_res->>'amount_paise')::int <> 10000 then
      raise exception '267: stage 1 did not pay its teacher a third (%)', v_res;
    end if;

    -- ── The class changes hands, after a stage was released ──
    update public.sessions set mentor_id = v_b where id in (v_t, v_t2);

    if (select o.mentor_id from public.payment_orders o where o.id = v_o) is distinct from v_a then
      raise exception '267: an order with a released stage was re-pointed (265''s rule changed)';
    end if;
    select a.metadata into v_meta from public.audit_log a
     where a.action = 'payment_order.payee_repointed' and a.entity_id = v_t::text
     order by a.id desc limit 1;
    if v_meta is null
       or not coalesce((v_meta->'orders_whose_remaining_stages_pay_the_new_partner') @> to_jsonb(array[v_o]), false) then
      raise exception '267: the handover did not record which orders'' remaining stages follow the class (%)', v_meta;
    end if;

    -- ── Stages 2 and 3 pay B ──
    v_res := public.release_split_payout(v_o, 2);
    if (v_res->>'mentor_id')::uuid is distinct from v_b or (v_res->>'amount_paise')::int <> 10000 then
      raise exception '267: stage 2 did not pay the partner who taught it (%)', v_res;
    end if;
    begin
      perform public.release_split_payout(v_o, 2);
      raise exception '267: stage 2 was released twice';
    exception when others then
      if sqlerrm not like 'TRANCHE_ALREADY_RELEASED%' then raise; end if;
    end;
    v_res := public.release_split_payout(v_o, 3);
    if (v_res->>'mentor_id')::uuid is distinct from v_b or (v_res->>'amount_paise')::int <> 10001 then
      raise exception '267: the last stage did not pay B what was left (%)', v_res;
    end if;

    if (select p.mentor_id from public.payouts p where p.order_id = v_o and p.tranche = 1) is distinct from v_a
       or (select p.amount_paise from public.payouts p where p.order_id = v_o and p.tranche = 1) <> 10000
       or (select p.mentor_id from public.payouts p where p.order_id = v_o and p.tranche = 2) is distinct from v_b
       or (select p.mentor_id from public.payouts p where p.order_id = v_o and p.tranche = 3) is distinct from v_b then
      raise exception '267: the stages were not paid to who taught them';
    end if;
    select coalesce(sum(p.amount_paise), 0) into v_sum from public.payouts p where p.order_id = v_o;
    if v_sum <> 30001 then
      raise exception '267: three stages paid % of the 30001 the learner paid', v_sum;
    end if;
    if (select o.status from public.payment_orders o where o.id = v_o) <> 'released' then
      raise exception '267: the last stage did not release the order';
    end if;
    begin
      perform public.release_split_payout(v_o, 3);
      raise exception '267: a released order released again';
    exception when others then
      if sqlerrm not like 'CONFLICT%' then raise; end if;
    end;
    select coalesce(sum(p.amount_paise), 0) into v_sum from public.payouts p where p.order_id = v_o;
    if v_sum <> 30001 then
      raise exception '267: money moved after the last stage (% paid out)', v_sum;
    end if;

    if (select count(*) from public.audit_log a
         where a.action = 'payout.released' and a.metadata->>'order_id' = v_o::text) <> 3
       or not exists (select 1 from public.audit_log a
                       where a.action = 'payout.released' and a.metadata->>'order_id' = v_o::text
                         and a.metadata->>'tranche' = '1' and (a.metadata->>'payee_follows_class')::boolean is false)
       or (select count(*) from public.audit_log a
            where a.action = 'payout.released' and a.metadata->>'order_id' = v_o::text
              and a.metadata->>'payee_id' = v_b::text
              and (a.metadata->>'payee_follows_class')::boolean is true) <> 2 then
      raise exception '267: the releases did not record who was paid and that the payee followed the class';
    end if;

    -- ── The co-taught class: the co-mentor keeps their share ──
    v_res := public.release_split_payout(v_o2, 1);
    if (select coalesce(sum(p.amount_paise), 0) from public.payouts p where p.order_id = v_o2 and p.mentor_id = v_c) <> 2000
       or (select coalesce(sum(p.amount_paise), 0) from public.payouts p where p.order_id = v_o2 and p.mentor_id = v_b) <> 8000
       or exists (select 1 from public.payouts p where p.order_id = v_o2 and p.mentor_id = v_a2) then
      raise exception '267: the co-taught split did not pay the co-mentor 2000 and the new lead 8000 (%)', v_res;
    end if;
    if (select o.status from public.payment_orders o where o.id = v_o2) <> 'released'
       or not exists (select 1 from public.audit_log a
                       where a.action = 'payout.released_split' and a.entity_id = v_o2::text
                         and a.metadata->>'lead_id' = v_b::text) then
      raise exception '267: the co-taught release did not release the order with an audit row';
    end if;
    begin
      perform public.release_split_payout(v_o2, 1);
      raise exception '267: the co-taught order released twice';
    exception when others then
      if sqlerrm not like 'CONFLICT%' then raise; end if;
    end;

    raise exception 'payee-267-probe-rollback';
  exception when others then
    if sqlerrm like 'payee-267-probe-rollback%' then
      raise notice '267: stage 1 paid A, the handover left it there, stages 2 and 3 paid B, 30001 of 30001 and nothing after; the co-taught lead''s share followed the class - all rolled back';
    elsif sqlerrm like 'payee-267-probe-skip%' then
      raise notice '267: payee probe SKIPPED - %', sqlerrm;
    elsif sqlerrm like '267:%' then
      raise;
    elsif v_stage = 'arrange' then
      raise notice '267: payee probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    else
      raise exception '267: a release function is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  if exists (select 1 from public.sessions s where s.id in (v_t, v_t2))
     or exists (select 1 from public.payment_orders o where o.id in (v_o, v_o2))
     or exists (select 1 from public.admin_email_domains x where x.domain = 'payee267-probe.invalid') then
    raise exception '267: the payee probe left rows behind - the rollback did not take';
  end if;
end $$;


-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 4 · OFFERS CLOSE WITH THEIR POOL — rolled back
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_stage text := 'arrange';
  v_track text;
  v_cr uuid := gen_random_uuid();
  v_p1 uuid := gen_random_uuid();
  v_p2 uuid := gen_random_uuid();
  v_q1 uuid; v_q2 uuid; v_q3 uuid; v_q4 uuid;
  v_o1 uuid; v_o2 uuid; v_o3 uuid; v_o4 uuid; v_o5 uuid; v_o6 uuid;
  v_res  json;
  v_text text;
begin
  begin
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);

    select v.key into v_track from public.verticals v
     where v.enabled and v.key <> 'general' order by v.key limit 1;
    if v_track is null then
      raise exception 'offers-267-probe-skip: no enabled track for a pool';
    end if;

    insert into auth.users (id) values (v_cr), (v_p1), (v_p2);
    insert into public.profiles (id, full_name) values
      (v_cr, '267 probe pool creator'), (v_p1, '267 probe partner one'), (v_p2, '267 probe partner two')
      on conflict (id) do update set full_name = excluded.full_name;
    insert into public.role_memberships (user_id, role, status) values
      (v_cr, 'learner', 'active'), (v_p1, 'mentor', 'active'), (v_p2, 'mentor', 'active')
      on conflict (user_id, role) do update set status = 'active';
    -- `do nothing`: a verified title is written once and is immutable (011).
    insert into public.mentor_profiles (user_id, verified_title) values
      (v_p1, '267 probe qualifier'), (v_p2, '267 probe qualifier')
      on conflict (user_id) do nothing;
    insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class) values
      (v_p1, v_track, '267 probe qualifier', 'document'),
      (v_p2, v_track, '267 probe qualifier', 'document');

    insert into public.campaigns
      (originator_id, title, vertical_key, per_learner_paise, viability_paise,
       floor_learners, status, expires_at, description)
    values (v_cr, '267 probe pool - expires', v_track, 10000, 10000, 1,
            'open_to_mentors', now() + interval '30 days', 'We want this taught.')
    returning id into v_q1;
    insert into public.campaigns
      (originator_id, title, vertical_key, per_learner_paise, viability_paise,
       floor_learners, status, expires_at, description)
    values (v_cr, '267 probe pool - cancelled', v_track, 10000, 10000, 1,
            'open_to_mentors', now() + interval '30 days', 'We want this taught.')
    returning id into v_q2;
    insert into public.campaigns
      (originator_id, title, vertical_key, per_learner_paise, viability_paise,
       floor_learners, status, expires_at, description)
    values (v_cr, '267 probe pool - taken directly', v_track, 10000, 10000, 1,
            'open_to_mentors', now() + interval '30 days', 'We want this taught.')
    returning id into v_q3;
    insert into public.campaigns
      (originator_id, title, vertical_key, per_learner_paise, viability_paise,
       floor_learners, status, expires_at, description)
    values (v_cr, '267 probe pool - chosen', v_track, 10000, 10000, 1,
            'open_to_mentors', now() + interval '30 days', 'We want this taught.')
    returning id into v_q4;
    insert into public.campaign_members (campaign_id, user_id, invite_depth) values
      (v_q1, v_cr, 0), (v_q2, v_cr, 0), (v_q3, v_cr, 0), (v_q4, v_cr, 0);

    -- Offers standing on each pool, written as the owner (the RPC is behind
    -- the switch, and the switch is what case 3 needs off).
    insert into public.campaign_partner_offers (campaign_id, partner_id, outline)
      values (v_q1, v_p1, 'Week 1 basics, week 2 drills.') returning id into v_o1;
    insert into public.campaign_partner_offers (campaign_id, partner_id, outline)
      values (v_q1, v_p2, 'Two parts, then a full mock.') returning id into v_o2;
    insert into public.campaign_partner_offers (campaign_id, partner_id, outline)
      values (v_q2, v_p1, 'Week 1 basics, week 2 drills.') returning id into v_o3;
    insert into public.campaign_partner_offers (campaign_id, partner_id, outline)
      values (v_q3, v_p1, 'Week 1 basics, week 2 drills.') returning id into v_o4;
    insert into public.campaign_partner_offers (campaign_id, partner_id, outline)
      values (v_q4, v_p1, 'Week 1 basics, week 2 drills.') returning id into v_o5;
    insert into public.campaign_partner_offers (campaign_id, partner_id, outline)
      values (v_q4, v_p2, 'Two parts, then a full mock.') returning id into v_o6;

    update public.feature_flags set rollout = 'none' where key = 'enablePoolPartnerChoice';

    v_stage := 'act';

    -- ── 1. The sweep expires a pool: both offers close, once ──
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    v_text := public.set_campaign_status_if(v_q1, 'open_to_mentors', 'expired');
    if v_text <> 'expired' then
      raise exception '267: the service role could not expire a pool (got %)', v_text;
    end if;
    if exists (select 1 from public.campaign_partner_offers o
                where o.id in (v_o1, v_o2) and (o.status <> 'closed' or o.decided_at is null)) then
      raise exception '267: an offer stayed open on an expired pool';
    end if;
    v_text := public.set_campaign_status_if(v_q1, 'open_to_mentors', 'expired');
    if (select count(*) from public.audit_log a
         where a.action = 'campaign.offers_closed' and a.entity_id = v_q1::text
           and a.metadata->>'reason' = 'pool_expired'
           and jsonb_array_length(a.metadata->'offers_closed') = 2) <> 1 then
      raise exception '267: closing the offers on an expired pool was not audited exactly once';
    end if;

    -- ── 2. A pool is cancelled ──
    v_text := public.set_campaign_status_if(v_q2, 'open_to_mentors', 'cancelled');
    if (select o.status from public.campaign_partner_offers o where o.id = v_o3) <> 'closed'
       or not exists (select 1 from public.audit_log a
                       where a.action = 'campaign.offers_closed' and a.entity_id = v_q2::text
                         and a.metadata->>'reason' = 'pool_cancelled') then
      raise exception '267: an offer stayed open on a cancelled pool';
    end if;

    -- The partner's own view no longer offers them a withdrawal of a dead offer.
    perform set_config('request.jwt.claim.sub', v_p1::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_p1::text, 'role', 'authenticated')::text, true);
    v_res := public.pool_partner_view(v_q1);
    if v_res->'myOffer' is not null and json_typeof(v_res->'myOffer') <> 'null' then
      raise exception '267: a partner still sees an open offer on an expired pool (%)', v_res->'myOffer';
    end if;
    begin
      perform public.withdraw_pool_offer(v_o1);
      raise exception '267: an offer closed with its pool was withdrawn';
    exception when others then
      if sqlerrm not like 'CONFLICT%' then raise; end if;
    end;

    -- ── 3. The creator's choice is off and a partner takes a pool directly ──
    perform set_config('request.jwt.claim.sub', v_p2::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_p2::text, 'role', 'authenticated')::text, true);
    v_res := public.mentor_accept_campaign(v_q3, 'Part 1 diagnostic. Part 2 drills. Part 3 a mock.');
    if (select o.status from public.campaign_partner_offers o where o.id = v_o4) <> 'closed'
       or not exists (select 1 from public.audit_log a
                       where a.action = 'campaign.offers_closed' and a.entity_id = v_q3::text
                         and a.metadata->>'reason' = 'pool_taken') then
      raise exception '267: an offer stayed open on a pool another partner took';
    end if;
    -- Item 8, as the lead's probe saw it: the other partner's own view.
    perform set_config('request.jwt.claim.sub', v_p1::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_p1::text, 'role', 'authenticated')::text, true);
    v_res := public.pool_partner_view(v_q3);
    if v_res->'myOffer' is not null and json_typeof(v_res->'myOffer') <> 'null' then
      raise exception '267: after a direct accept another partner still sees their offer open (%)', v_res->'myOffer';
    end if;

    -- ── 4. The choice is on: choosing still closes the others itself ──
    update public.feature_flags set rollout = 'all' where key = 'enablePoolPartnerChoice';
    if not public.pool_partner_choice_on() then
      raise exception 'offers-267-probe-skip: the pool choice did not switch on (a parent flag is off here)';
    end if;
    perform set_config('request.jwt.claim.sub', v_cr::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_cr::text, 'role', 'authenticated')::text, true);
    v_res := public.choose_pool_partner(v_o5);
    if json_array_length(v_res->'closed') <> 1
       or (select o.status from public.campaign_partner_offers o where o.id = v_o6) <> 'closed'
       or (select o.status from public.campaign_partner_offers o where o.id = v_o5) <> 'chosen' then
      raise exception '267: the creator''s choice no longer closes and reports the other offers (%)', v_res;
    end if;
    if exists (select 1 from public.audit_log a
                where a.action = 'campaign.offers_closed' and a.entity_id = v_q4::text) then
      raise exception '267: the trigger closed offers the creator''s choice owns';
    end if;

    raise exception 'offers-267-probe-rollback';
  exception when others then
    if sqlerrm like 'offers-267-probe-rollback%' then
      raise notice '267: offers closed with their pool on expiry, cancellation and a direct accept, each audited once; the creator''s choice still closes and reports its own - all rolled back';
    elsif sqlerrm like 'offers-267-probe-skip%' then
      raise notice '267: offers probe SKIPPED - %', sqlerrm;
    elsif sqlerrm like '267:%' then
      raise;
    elsif v_stage = 'arrange' then
      raise notice '267: offers probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    else
      raise exception '267: a pool function is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  if exists (select 1 from public.campaigns c where c.title like '267 probe pool%') then
    raise exception '267: the offers probe left pools behind - the rollback did not take';
  end if;
end $$;


-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 5 · THE PLATFORM REFUND ROW: SET, CHANGE, RESTORE — rolled back
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_stage  text := 'arrange';
  v_g      uuid := gen_random_uuid();
  v_f      uuid := gen_random_uuid();
  v_mentor uuid := gen_random_uuid();
  v_staff_error text;
  v_before public.refund_grants%rowtype;
  v_row    public.refund_grants%rowtype;
  v_id1    uuid;
  v_id2    uuid;
  v_id3    uuid;
  v_m1     uuid;
  v_m2     uuid;
begin
  begin
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);

    insert into auth.users (id) values (v_g), (v_f), (v_mentor);
    insert into public.profiles (id, full_name) values (v_mentor, '267 probe refund subject')
      on conflict (id) do update set full_name = excluded.full_name;
    begin
      insert into public.admin_email_domains (domain, note)
        values ('grant267-probe.invalid', '267 proof, rolled back') on conflict (domain) do nothing;
      insert into public.profiles (id, full_name, email, is_internal) values
        (v_g, '267 probe granter', 'granter@grant267-probe.invalid', true),
        (v_f, '267 probe finance', 'finance@grant267-probe.invalid', true)
        on conflict (id) do update
          set full_name = excluded.full_name, email = excluded.email, is_internal = true;
      insert into public.role_memberships (user_id, role, status, granted_by)
        values (v_f, 'admin', 'active', v_g)
        on conflict (user_id, role) do update set status = 'active', granted_by = excluded.granted_by;
      insert into public.admin_profiles (user_id, granted_by, scopes)
        values (v_f, v_g, array['finance']::text[])
        on conflict (user_id) do update set scopes = array['finance']::text[], granted_by = excluded.granted_by;
    exception when others then
      v_staff_error := sqlerrm;
    end;

    select * into v_before from public.refund_grants g where g.scope = 'platform';

    v_stage := 'act';
    perform set_config('request.jwt.claim.sub', v_f::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_f::text, 'role', 'authenticated')::text, true);
    if v_staff_error is not null or not public.has_scope('finance') then
      raise exception 'grant-267-probe-skip: the admin fixture did not become finance staff (%)',
        coalesce(v_staff_error, 'has_scope is false');
    end if;

    v_id1 := public.set_refund_grant('platform', null, true, false, null, 'cash', true,
                                     '267 probe: set the platform row');
    v_id2 := public.set_refund_grant('platform', null, false, true, null, 'credit', false,
                                     '267 probe: change the platform row');
    select * into v_row from public.refund_grants g where g.scope = 'platform';
    if v_id2 is distinct from v_id1 or v_row.id is distinct from v_id1
       or v_row.can_initiate is not false or v_row.can_set_policy is not true
       or v_row.default_refund_rail is distinct from 'credit'
       or v_row.allow_learner_rail_choice is not false then
      raise exception '267: changing the platform row did not change the one row (% %)', v_id1, v_id2;
    end if;

    v_id3 := public.set_refund_grant('platform', null,
                                     coalesce(v_before.can_initiate, true),
                                     coalesce(v_before.can_set_policy, false),
                                     v_before.allowed_tiers,
                                     v_before.default_refund_rail,
                                     v_before.allow_learner_rail_choice,
                                     '267 probe: restore the platform row');
    select * into v_row from public.refund_grants g where g.scope = 'platform';
    if v_id3 is distinct from v_id1
       or v_row.can_initiate is distinct from coalesce(v_before.can_initiate, true)
       or v_row.can_set_policy is distinct from coalesce(v_before.can_set_policy, false)
       or v_row.default_refund_rail is distinct from v_before.default_refund_rail
       or v_row.allow_learner_rail_choice is distinct from v_before.allow_learner_rail_choice then
      raise exception '267: restoring the platform row did not restore it';
    end if;
    if (select count(*) from public.refund_grants g where g.scope = 'platform') <> 1 then
      raise exception '267: there is not exactly one platform refund row';
    end if;
    if (select count(*) from public.audit_log a
         where a.action = 'refund.grant_set' and a.entity_id = v_id1::text
           and a.actor_id = v_f and a.actor_role = 'admin') <> 3 then
      raise exception '267: the three platform writes were not each audited';
    end if;
    if not exists (select 1 from public.audit_log a
                    where a.action = 'refund.grant_set' and a.entity_id = v_id1::text
                      and a.reason = '267 probe: restore the platform row'
                      and a.metadata->'previous'->>'default_refund_rail' = 'credit') then
      raise exception '267: the audit row does not record what the platform row was before';
    end if;

    -- A subject still upserts on its own index.
    v_m1 := public.set_refund_grant('mentor', v_mentor, true, false, null, null, null,
                                    '267 probe: a partner''s own refund row');
    v_m2 := public.set_refund_grant('mentor', v_mentor, false, false, null, null, null,
                                    '267 probe: the same partner''s row, changed');
    if v_m2 is distinct from v_m1
       or (select g.can_initiate from public.refund_grants g where g.id = v_m1) is not false then
      raise exception '267: a subject''s refund row did not upsert';
    end if;

    raise exception 'grant-267-probe-rollback';
  exception when others then
    if sqlerrm like 'grant-267-probe-rollback%' then
      raise notice '267: the platform refund row was set, changed and restored as one row, each write audited with what it replaced; a subject still upserts - all rolled back';
    elsif sqlerrm like 'grant-267-probe-skip%' then
      raise notice '267: refund-grant probe SKIPPED - %', sqlerrm;
    elsif sqlerrm like '267:%' then
      raise;
    elsif v_stage = 'arrange' then
      raise notice '267: refund-grant probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    else
      raise exception '267: set_refund_grant is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  if exists (select 1 from public.refund_grants g where g.reason like '267 probe%')
     or exists (select 1 from public.admin_email_domains x where x.domain = 'grant267-probe.invalid') then
    raise exception '267: the refund-grant probe left rows behind - the rollback did not take';
  end if;
end $$;


-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 6 · A STRANDED REFUND IS PARKED, LISTED AND RETRIED — rolled back
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_stage text := 'arrange';
  v_tag   text := substr(md5(random()::text), 1, 12);
  v_l  uuid := gen_random_uuid();
  v_p  uuid := gen_random_uuid();
  v_r1 uuid := gen_random_uuid();   -- no payment id: parked, then requeued
  v_r2 uuid := gen_random_uuid();   -- has a payment id: never parked
  v_r3 uuid := gen_random_uuid();   -- no payment id, exhausted before 267: revived
  v_r4 uuid := gen_random_uuid();   -- no payment id, exhausted, balance since promised: not revived
  v_f1 uuid; v_f2 uuid; v_f3 uuid; v_f4 uuid; v_f5 uuid;
  v_res  json;
  v_ids  uuid[];
  v_row  record;
begin
  begin
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);

    insert into auth.users (id) values (v_l), (v_p);
    insert into public.profiles (id, full_name) values
      (v_l, '267 probe refunded learner'), (v_p, '267 probe refund partner')
      on conflict (id) do update set full_name = excluded.full_name;

    -- Captured, held orders on no class (186 lets session-less orders through).
    insert into public.payment_orders
      (id, session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway_payment_id, gateway,
       amount_paise, platform_fee_paise, mentor_amount_paise, status, paid_at)
    values
      (v_r1, null, v_l, v_l, v_p, 'order_267r1' || v_tag, null,                  'razorpay', 50000, 0, 50000, 'paid_held', now()),
      (v_r2, null, v_l, v_l, v_p, 'order_267r2' || v_tag, 'pay_267r2' || v_tag,  'razorpay', 50000, 0, 50000, 'paid_held', now()),
      (v_r3, null, v_l, v_l, v_p, 'order_267r3' || v_tag, null,                  'razorpay', 50000, 0, 50000, 'paid_held', now()),
      (v_r4, null, v_l, v_l, v_p, 'order_267r4' || v_tag, null,                  'razorpay', 50000, 0, 50000, 'paid_held', now());

    v_f1 := (public.queue_refund_intent_internal(v_r1, 20000, '267 probe: an owed refund', 'admin_discretion', null, '267-probe-f1-' || v_tag)->>'refund_id')::uuid;
    v_f2 := (public.queue_refund_intent_internal(v_r2, 20000, '267 probe: an owed refund', 'admin_discretion', null, '267-probe-f2-' || v_tag)->>'refund_id')::uuid;
    v_f3 := (public.queue_refund_intent_internal(v_r3, 20000, '267 probe: an owed refund', 'admin_discretion', null, '267-probe-f3-' || v_tag)->>'refund_id')::uuid;
    v_f4 := (public.queue_refund_intent_internal(v_r4, 20000, '267 probe: an owed refund', 'admin_discretion', null, '267-probe-f4-' || v_tag)->>'refund_id')::uuid;

    -- What 138 left behind before 267: five attempts spent on the missing id.
    update public.refunds
       set status = 'failed', gateway_submit_state = 'exhausted', gateway_submit_attempts = 5,
           next_gateway_submit_at = null, gateway_submit_error = 'Captured gateway payment id is missing.'
     where id in (v_f3, v_f4);
    -- On r4 the balance has since been promised to a later refund.
    v_f5 := (public.queue_refund_intent_internal(v_r4, 50000, '267 probe: a later full refund', 'admin_discretion', null, '267-probe-f5-' || v_tag)->>'refund_id')::uuid;

    v_stage := 'act';
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);

    -- ── 1. Parked: still pending and reserved, no attempt counted ──
    v_res := public.park_refund_awaiting_payment_reference(v_f1, null);
    if (v_res->>'parked')::boolean is not true or (v_res->>'changed')::boolean is not true then
      raise exception '267: a refund with no payment id was not parked (%)', v_res;
    end if;
    select f.status, f.gateway_submit_state, f.gateway_submit_attempts, f.next_gateway_submit_at into v_row
      from public.refunds f where f.id = v_f1;
    if v_row.status <> 'pending' or v_row.gateway_submit_state <> 'awaiting_payment_id'
       or v_row.gateway_submit_attempts <> 0 or v_row.next_gateway_submit_at is not null then
      raise exception '267: a parked refund is not pending and waiting (% % % %)',
        v_row.status, v_row.gateway_submit_state, v_row.gateway_submit_attempts, v_row.next_gateway_submit_at;
    end if;
    if (public.order_refund_position(v_r1)->>'unreserved_paise')::int <> 30000 then
      raise exception '267: a parked refund stopped reserving its money';
    end if;
    v_res := public.park_refund_awaiting_payment_reference(v_f1, null);
    if (v_res->>'changed')::boolean is not false then
      raise exception '267: parking twice changed something (%)', v_res;
    end if;
    if (select count(*) from public.audit_log a
         where a.action = 'refund.awaiting_payment_reference' and a.entity_id = v_f1::text) <> 1 then
      raise exception '267: parking was not audited exactly once';
    end if;
    v_res := public.park_refund_awaiting_payment_reference(v_f2, null);
    if (v_res->>'parked')::boolean is not false
       or (select f.gateway_submit_state from public.refunds f where f.id = v_f2) <> 'queued' then
      raise exception '267: a refund whose payment id is known was parked (%)', v_res;
    end if;

    -- The sweep leaves a parked refund alone.
    select coalesce(array_agg(c.refund_id), '{}'::uuid[]) into v_ids
      from public.claim_refunds_due_for_submission(500) c;
    if v_f1 = any (v_ids) then
      raise exception '267: the retry sweep claimed a refund that is waiting for its payment id';
    end if;

    -- ── 2. Finance can see it, and the ones 138 exhausted ──
    v_res := public.finance_refunds_needing_attention(500);
    select coalesce(array_agg((e->>'refund_id')::uuid), '{}'::uuid[]) into v_ids
      from json_array_elements(v_res) e;
    if not (v_f1 = any (v_ids)) or not (v_f3 = any (v_ids)) or not (v_f4 = any (v_ids))
       or v_f2 = any (v_ids) or v_f5 = any (v_ids) then
      raise exception '267: the finance list is not the stranded refunds (%)', v_ids;
    end if;
    if not exists (select 1 from json_array_elements(v_res) e
                    where (e->>'refund_id')::uuid = v_f1 and e->>'kind' = 'awaiting_payment_id')
       or not exists (select 1 from json_array_elements(v_res) e
                       where (e->>'refund_id')::uuid = v_f3 and e->>'kind' = 'exhausted_without_payment_id') then
      raise exception '267: the finance list does not say what kind of attention each refund needs';
    end if;

    -- ── 3. The payment id arrives ──
    update public.payment_orders set gateway_payment_id = 'pay_267r1' || v_tag where id = v_r1;
    select f.status, f.gateway_submit_state, f.next_gateway_submit_at, f.gateway_submit_error into v_row
      from public.refunds f where f.id = v_f1;
    if v_row.status <> 'pending' or v_row.gateway_submit_state <> 'queued'
       or v_row.next_gateway_submit_at > now() or v_row.gateway_submit_error is not null then
      raise exception '267: a parked refund did not go back in the queue when its payment id arrived';
    end if;
    update public.refunds set next_gateway_submit_at = timestamptz '2000-01-01 00:00:00+00' where id = v_f1;
    select coalesce(array_agg(c.refund_id), '{}'::uuid[]) into v_ids
      from public.claim_refunds_due_for_submission(500) c
     where c.gateway_payment_id = 'pay_267r1' || v_tag;
    if not (v_f1 = any (v_ids)) then
      raise exception '267: the retry sweep did not pick up a refund once its payment id arrived';
    end if;

    -- ── 4. An exhausted one comes back only while the order can cover it ──
    update public.payment_orders set gateway_payment_id = 'pay_267r3' || v_tag where id = v_r3;
    select f.status, f.gateway_submit_state, f.gateway_submit_attempts into v_row
      from public.refunds f where f.id = v_f3;
    if v_row.status <> 'pending' or v_row.gateway_submit_state <> 'queued' or v_row.gateway_submit_attempts <> 0 then
      raise exception '267: a refund exhausted for want of its payment id was not revived (% % %)',
        v_row.status, v_row.gateway_submit_state, v_row.gateway_submit_attempts;
    end if;
    update public.payment_orders set gateway_payment_id = 'pay_267r4' || v_tag where id = v_r4;
    if (select f.status from public.refunds f where f.id = v_f4) <> 'failed' then
      raise exception '267: a refund was revived past what the order can still pay back';
    end if;
    if exists (select 1 from public.payment_orders o
                where o.id in (v_r1, v_r2, v_r3, v_r4)
                  and (select coalesce(sum(f.amount_paise), 0) from public.refunds f
                        where f.order_id = o.id and f.status in ('pending', 'processed')) > o.amount_paise) then
      raise exception '267: an order has more refunds pending than was paid';
    end if;
    if not exists (select 1 from public.audit_log a
                    where a.action = 'refund.payment_reference_arrived' and a.entity_id = v_r4::text
                      and a.metadata->'not_revived_balance_already_promised' @> to_jsonb(array[v_f4])) then
      raise exception '267: the refund left failed was not recorded as such';
    end if;

    -- ── 5. A refund already sent cannot be parked ──
    update public.refunds set gateway_refund_id = 'rfnd_267' || v_tag, gateway_submit_state = 'submitted'
     where id = v_f2;
    v_res := public.park_refund_awaiting_payment_reference(v_f2, null);
    if (v_res->>'parked')::boolean is not false
       or (select f.gateway_submit_state from public.refunds f where f.id = v_f2) <> 'submitted' then
      raise exception '267: a refund already sent to the gateway was parked (%)', v_res;
    end if;

    raise exception 'stranded-267-probe-rollback';
  exception when others then
    if sqlerrm like 'stranded-267-probe-rollback%' then
      raise notice '267: a refund with no payment id waits reserved and visible, is left alone by the sweep, returns to the queue when the id arrives, and an exhausted one is revived only within what the order can pay back - all rolled back';
    elsif sqlerrm like 'stranded-267-probe-skip%' then
      raise notice '267: stranded-refund probe SKIPPED - %', sqlerrm;
    elsif sqlerrm like '267:%' then
      raise;
    elsif v_stage = 'arrange' then
      raise notice '267: stranded-refund probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    else
      raise exception '267: a refund function is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  if exists (select 1 from public.payment_orders o where o.id in (v_r1, v_r2, v_r3, v_r4)) then
    raise exception '267: the stranded-refund probe left orders behind - the rollback did not take';
  end if;
end $$;


-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 7 · THE SAME PAYMENT TWICE MOVES NOTHING; A SECOND PAYMENT GOES
--            BACK — rolled back
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_stage text := 'arrange';
  v_track text;
  v_tag   text := substr(md5(random()::text), 1, 12);
  v_p  uuid := gen_random_uuid();
  v_l  uuid := gen_random_uuid();
  v_k  uuid := gen_random_uuid();
  v_o  uuid := gen_random_uuid();   -- a class order, paid once, then charged again
  v_u  uuid := gen_random_uuid();   -- an order on no class: captured unseated, then charged again
  v_res json;
  v_dup uuid;
  v_pay text;
  v_row record;
  v_n   int;
begin
  begin
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);

    select v.key into v_track from public.verticals v
     where v.enabled and v.key <> 'general' order by v.key limit 1;
    if v_track is null then
      raise exception 'capture-267-probe-skip: no enabled track to hold a class';
    end if;

    insert into auth.users (id) values (v_p), (v_l);
    insert into public.profiles (id, full_name) values
      (v_p, '267 probe charged partner'), (v_l, '267 probe twice-charged learner')
      on conflict (id) do update set full_name = excluded.full_name;
    insert into public.role_memberships (user_id, role, status) values
      (v_p, 'mentor', 'active'), (v_l, 'learner', 'active')
      on conflict (user_id, role) do update set status = 'active';

    insert into public.sessions
      (id, mentor_id, title, vertical_key, price_paise, mode, language,
       scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
    values
      (v_k, v_p, '267 probe twice-paid class', v_track, 10000, 'video', 'en',
       now() + interval '6 days', 60, 'Asia/Kolkata', 1, 5, 'scheduled');
    insert into public.session_participants (session_id, user_id, seat_status, reserved_until)
    values (v_k, v_l, 'reserved', now() + interval '10 minutes');

    insert into public.payment_orders
      (id, session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway,
       amount_paise, platform_fee_paise, mentor_amount_paise, status)
    values
      (v_o, v_k,  v_l, v_l, v_p, 'order_267d' || v_tag, 'razorpay', 10000, 0, 10000, 'attempted'),
      (v_u, null, v_l, v_l, v_p, 'order_267e' || v_tag, 'razorpay', 10000, 0, 10000, 'attempted');

    v_stage := 'act';
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);

    -- ── 1. The capture ──
    v_res := public.record_payment_event('evt_267_d1_' || v_tag, 'order_267d' || v_tag, 'payment.captured', 10000, true,
      jsonb_build_object('payload', jsonb_build_object('payment', jsonb_build_object('entity',
        jsonb_build_object('id', 'pay_267d1' || v_tag)))));
    if (v_res->>'seated')::boolean is not true
       or (select o.gateway_payment_id from public.payment_orders o where o.id = v_o) <> 'pay_267d1' || v_tag then
      raise exception '267: the first capture did not pay and seat (%)', v_res;
    end if;

    -- ── 2. The gateway's `order.paid` for the SAME payment ──
    v_res := public.record_payment_event('evt_267_d2_' || v_tag, 'order_267d' || v_tag, 'order.paid', 10000, true,
      jsonb_build_object('payload', jsonb_build_object('payment', jsonb_build_object('entity',
        jsonb_build_object('id', 'pay_267d1' || v_tag)))));
    if (v_res->>'duplicate')::boolean is not true or (v_res->>'moved_money')::boolean is not false then
      raise exception '267: the same payment reported again was said to move money (%)', v_res;
    end if;
    if exists (select 1 from public.refunds f where f.order_id = v_o)
       or (select e.error from public.payment_events e
            where e.external_event_id = 'evt_267_d2_' || v_tag) is distinct from 'economic duplicate capture'
       or exists (select 1 from public.audit_log a
                   where a.action = 'payment.order.paid' and a.entity_id = v_o::text) then
      raise exception '267: the same payment reported again changed something';
    end if;

    -- ── 3. A DIFFERENT payment on the paid order: the learner charged twice ──
    v_res := public.record_payment_event('evt_267_d3_' || v_tag, 'order_267d' || v_tag, 'payment.captured', 10000, true,
      jsonb_build_object('payload', jsonb_build_object('payment', jsonb_build_object('entity',
        jsonb_build_object('id', 'pay_267d2' || v_tag)))));
    v_dup := (v_res->>'refund_id')::uuid;
    if (v_res->>'second_capture')::boolean is not true or (v_res->>'moved_money')::boolean is not true
       or v_dup is null then
      raise exception '267: a second charge on a paid order was not recognised (%)', v_res;
    end if;
    select f.order_id, f.amount_paise, f.reason_code, f.gateway_payment_id, f.status, f.intent_key into v_row
      from public.refunds f where f.id = v_dup;
    if v_row.order_id <> v_o or v_row.amount_paise <> 10000 or v_row.reason_code <> 'duplicate_charge'
       or v_row.gateway_payment_id <> 'pay_267d2' || v_tag or v_row.status <> 'pending'
       or v_row.intent_key <> 'second_capture:pay_267d2' || v_tag then
      raise exception '267: the second charge''s refund is not the full amount against that payment (%)', row_to_json(v_row);
    end if;
    select o.gateway_payment_id, o.refunded_paise, o.status into v_row
      from public.payment_orders o where o.id = v_o;
    if v_row.gateway_payment_id <> 'pay_267d1' || v_tag or v_row.refunded_paise <> 0 or v_row.status <> 'paid_held' then
      raise exception '267: a second charge changed the order''s own books';
    end if;
    if not exists (select 1 from public.audit_log a
                    where a.action = 'payment.second_capture' and a.entity_id = v_o::text
                      and a.metadata->>'gateway_payment_id' = 'pay_267d2' || v_tag) then
      raise exception '267: the second charge wrote no audit row';
    end if;
    if (public.order_refund_position(v_o)->>'unreserved_paise')::int <> 10000 then
      raise exception '267: the second charge''s refund reserved the order''s own balance';
    end if;

    -- ── 4. The same second payment reported again: still one refund ──
    v_res := public.record_payment_event('evt_267_d4_' || v_tag, 'order_267d' || v_tag, 'order.paid', 10000, true,
      jsonb_build_object('payload', jsonb_build_object('payment', jsonb_build_object('entity',
        jsonb_build_object('id', 'pay_267d2' || v_tag)))));
    select count(*) into v_n from public.refunds f where f.order_id = v_o;
    if (v_res->>'duplicate')::boolean is not true or v_n <> 1 then
      raise exception '267: the second charge reported again queued % refunds (%)', v_n, v_res;
    end if;

    -- ── 5. Finance sees it ──
    v_res := public.finance_refunds_needing_attention(500);
    if not exists (select 1 from json_array_elements(v_res) e
                    where (e->>'refund_id')::uuid = v_dup and e->>'kind' = 'second_capture') then
      raise exception '267: finance cannot see the second charge being given back';
    end if;

    -- ── 6. The sweep sends it against the SECOND payment ──
    update public.refunds set next_gateway_submit_at = timestamptz '2000-01-01 00:00:00+00' where id = v_dup;
    select c.gateway_payment_id into v_pay
      from public.claim_refunds_due_for_submission(500) c where c.refund_id = v_dup;
    if v_pay is distinct from 'pay_267d2' || v_tag then
      raise exception '267: the retry sweep would refund the wrong payment (%)', v_pay;
    end if;

    -- ── 7. The gateway refunds it; the order's books do not move ──
    perform public.record_refund_gateway_result(v_dup, 'rfnd_267d' || v_tag, true, null);
    v_res := public.record_payment_event('evt_267_d5_' || v_tag, null, 'refund.processed', 10000, true,
      jsonb_build_object('payload', jsonb_build_object('refund', jsonb_build_object('entity',
        jsonb_build_object('id', 'rfnd_267d' || v_tag, 'payment_id', 'pay_267d2' || v_tag)))));
    if (v_res->>'order_id')::uuid is distinct from v_o
       or (select f.status from public.refunds f where f.id = v_dup) <> 'processed' then
      raise exception '267: the second charge''s refund was not settled against its order (%)', v_res;
    end if;
    select o.refunded_paise, o.status into v_row from public.payment_orders o where o.id = v_o;
    if v_row.refunded_paise <> 0 or v_row.status <> 'paid_held' then
      raise exception '267: settling the second charge''s refund moved the order''s own refunded amount (% %)',
        v_row.refunded_paise, v_row.status;
    end if;

    -- ── 8. The order's own refund is still whole ──
    v_res := public.queue_refund_intent_internal(v_o, 10000, '267 probe: the order''s own refund',
                                                 'admin_discretion', null, '267-probe-own-' || v_tag);
    if (v_res->>'refund_id') is null or (v_res->>'amount_paise')::int <> 10000 then
      raise exception '267: the second charge blocked the order''s own refund (%)', v_res;
    end if;

    -- ── 9. An unseated order charged twice still gets its unseated refund ──
    perform public.record_payment_event('evt_267_e1_' || v_tag, 'order_267e' || v_tag, 'payment.captured', 10000, true,
      jsonb_build_object('payload', jsonb_build_object('payment', jsonb_build_object('entity',
        jsonb_build_object('id', 'pay_267e1' || v_tag)))));
    perform public.record_payment_event('evt_267_e2_' || v_tag, 'order_267e' || v_tag, 'payment.captured', 10000, true,
      jsonb_build_object('payload', jsonb_build_object('payment', jsonb_build_object('entity',
        jsonb_build_object('id', 'pay_267e2' || v_tag)))));
    if (select o.unseated_at from public.payment_orders o where o.id = v_u) is null
       or not exists (select 1 from public.refunds f where f.order_id = v_u and f.reason_code = 'duplicate_charge') then
      raise exception '267: the unseated order was not captured once and charged twice as arranged';
    end if;
    if (select count(*) from public.payment_orders o
         where o.unseated_at is not null and o.status = 'paid_held' and o.refunded_paise = 0) > 400 then
      raise notice '267: SKIPPED the unseated-sweep check - more unseated orders here than one sweep batch reaches';
    else
      perform public.queue_unseated_refunds(500);
      if not exists (select 1 from public.refunds f
                      where f.order_id = v_u and f.intent_key = 'unseated:' || v_u::text) then
        raise exception '267: a second charge''s refund stood in for the unseated order''s own refund';
      end if;
    end if;

    raise exception 'capture-267-probe-rollback';
  exception when others then
    if sqlerrm like 'capture-267-probe-rollback%' then
      raise notice '267: the same payment twice is a duplicate that moves nothing; a second payment is audited, refunded in full against itself, listed for finance, settled without touching the order''s books, and leaves the order''s own and unseated refunds whole - all rolled back';
    elsif sqlerrm like 'capture-267-probe-skip%' then
      raise notice '267: second-capture probe SKIPPED - %', sqlerrm;
    elsif sqlerrm like '267:%' then
      raise;
    elsif v_stage = 'arrange' then
      raise notice '267: second-capture probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    else
      raise exception '267: a capture or refund function is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  if exists (select 1 from public.payment_orders o where o.id in (v_o, v_u))
     or exists (select 1 from public.sessions s where s.id = v_k) then
    raise exception '267: the second-capture probe left rows behind - the rollback did not take';
  end if;
end $$;


-- ═══════════════════════════════════════════════════════════════════════
--  The flags the proofs switched are exactly as they were.
-- ═══════════════════════════════════════════════════════════════════════
do $$
begin
  if exists (
       select f.key, f.rollout, f.enabled, f.learner_enabled, f.mentor_enabled, f.anonymous_enabled
         from public.feature_flags f
       except
       select b.key, b.rollout, b.enabled, b.learner_enabled, b.mentor_enabled, b.anonymous_enabled
         from m267_flags_before b) then
    raise exception '267: the proofs did not roll back - a feature flag is not as it was';
  end if;
end $$;

drop table m267_flags_before;
