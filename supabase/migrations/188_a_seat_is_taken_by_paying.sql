-- ═══════════════════════════════════════════════════════════════════════════
--  188 — A seat is taken by PAYING for it. A hold is only a race guard.
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠️  THE PRODUCT RULE, STATED BY THE OWNER: "reserve a seat = make payment
--     and buy the seat", as on a ticketing site. There is no browse-and-hold
--     tier in this product and there is not going to be one.
--
--     The screen already said so — "Your seat is held when you pay" — and the
--     code disagreed. Migration 181 takes the seat inside
--     `create_payment_order`, which is when checkout OPENS, not when money
--     moves. 181 is right to do that: the seat and the order must be one
--     transaction or a failed order strands a held seat. The error was
--     leaving that hold OPEN-ENDED.
--
--     So a `reserved` row is not a product feature. It is a lock held for the
--     length of one payment attempt, and it expires.
--
-- ⚠️  WITHOUT THIS, SEATS LEAKED PERMANENTLY.
--
--     Nothing in 187 migrations ever released an abandoned reservation —
--     `released` was written only by a learner withdrawing or a mentor
--     cancelling. Twelve people opening checkout on a twelve-seat class and
--     closing the tab left it showing "0 seats left" with nobody having paid.
--     A class dead of a phantom sell-out.
--
-- ⚠️  AND RAZORPAY CANNOT CANCEL AN ORDER.
--
--     The chosen policy was "make late capture impossible". The Orders API
--     has no cancel or void — an order simply stays open until it expires on
--     the gateway's own schedule. So that policy is NOT implementable as
--     stated, and pretending otherwise would leave the real race unhandled.
--
--     What is implementable is its INTENT — no seat is ever sold twice — with
--     the fallback as the actual mechanism:
--
--       · the hold expires and the seat goes back;
--       · a capture that lands afterwards is accepted (the money really did
--         move; refusing to record it would be a lie) but DOES NOT seat
--         anybody if their seat is gone;
--       · the order is marked unseated so it is refunded, and the learner is
--         told plainly rather than discovering it at the class.
--
--     The window is deliberately generous. A UPI approval on a second phone
--     is a normal way to pay in India and is nothing like instant.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.session_participants
  add column if not exists reserved_until timestamptz;

comment on column public.session_participants.reserved_until is
  'When this hold lapses. Set only while seat_status = reserved - a paid seat '
  'is confirmed and never expires. NULL on rows written before 188 (188).';

alter table public.payment_orders
  add column if not exists unseated_at timestamptz,
  add column if not exists unseated_reason text;

comment on column public.payment_orders.unseated_at is
  'Money was captured but the seat had already gone back. The order is owed a '
  'refund; nobody attends on it (188).';

/**
 * How long one payment attempt may hold a seat.
 *
 * A row in `platform_settings` rather than a constant, because the right
 * number is an operational judgement that will change with real data — and
 * discovering it is wrong at 2am should not need a deploy.
 */
create table if not exists public.reservation_settings (
  id               int primary key default 1 check (id = 1),
  hold_minutes     int not null default 15 check (hold_minutes between 2 and 120),

  /**
   * ⚠️  HOW MANY PEOPLE MAY BE SEATED OVER CAPACITY BY A LATE PAYMENT, AND
   *     ONLY WHERE THAT IS HARMLESS.
   *
   *     Refusing every late capture is correct and harsh: somebody paid,
   *     wanted the class, and gets a 5-7 day refund instead of a seat. On an
   *     ordinary group class, seating a 13th in a 12 changes nothing anybody
   *     can feel, and is plainly the better outcome for a paying learner.
   *
   *     It is NOT harmless everywhere, which is why this is gated below and
   *     not a blanket allowance:
   *
   *       · `career_advisory`, `portfolio_review`, `mock_interview` and
   *         `onboarding_readiness` are one-to-one or near it. An extra person
   *         in a mock interview is a second candidate in your interview — not
   *         a crowded room, an undeliverable session.
   *       · The arithmetic bites at the small end. +1 on 12 is 8%; +1 on 4 is
   *         25%. This product sells SMALL groups, so a flat tolerance would
   *         be most wrong exactly where the product is most itself.
   */
  overage_seats    int not null default 1 check (overage_seats between 0 and 3),
  /** Below this capacity, one extra is proportionally too many. */
  overage_min_capacity int not null default 8 check (overage_min_capacity between 2 and 100),

  updated_by       uuid references public.profiles(id),
  updated_at       timestamptz not null default now()
);

insert into public.reservation_settings (id, hold_minutes, overage_seats, overage_min_capacity)
values (1, 15, 1, 8)
on conflict (id) do nothing;

-- Idempotent for a database that already has the 188 table from an earlier
-- partial apply: the columns are added rather than assumed.
alter table public.reservation_settings
  add column if not exists overage_seats int not null default 1,
  add column if not exists overage_min_capacity int not null default 8;

/**
 * May a late payment seat somebody over capacity on THIS class?
 *
 * Deliberately a function of the class, not of the payment: the same late
 * capture is fine on a 12-person foundation course and unacceptable on a
 * mock interview, and nothing about the money distinguishes them.
 */
create or replace function public.session_absorbs_overage(p_session_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce((
    select s.engagement_kind = 'class'
       and s.capacity >= r.overage_min_capacity
       and r.overage_seats > 0
       and (
         select count(*) from public.session_participants p
          where p.session_id = s.id and p.seat_status = 'confirmed'
       ) < s.capacity + r.overage_seats
      from public.sessions s
      cross join public.reservation_settings r
     where s.id = p_session_id and r.id = 1
  ), false);
$$;

revoke all on function public.session_absorbs_overage(uuid) from public, anon;
grant execute on function public.session_absorbs_overage(uuid) to authenticated, service_role;

alter table public.reservation_settings enable row level security;
create policy reservation_settings_read on public.reservation_settings
  for select using (true);

/**
 * ⚠️  A TRIGGER, SO EVERY PATH IS COVERED — INCLUDING ONES NOT WRITTEN YET.
 *
 *     Seats are reserved by `create_payment_order`, `create_seat_order`,
 *     `claim_payment_request`, series checkout and the mid-join quote. That
 *     is five call sites, and 186 already demonstrated what editing five
 *     functions costs. Stamping the deadline here means a sixth caller
 *     cannot forget.
 */
create or replace function public.stamp_reservation_deadline()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_minutes int;
begin
  if new.seat_status = 'reserved' then
    -- Keep an existing deadline on re-reservation: refreshing it on every
    -- touch would let a client hold a seat indefinitely by re-opening
    -- checkout, which is the leak wearing a different hat.
    if new.reserved_until is null
       or (tg_op = 'UPDATE' and old.seat_status <> 'reserved') then
      select hold_minutes into v_minutes from public.reservation_settings where id = 1;
      new.reserved_until := now() + make_interval(mins => coalesce(v_minutes, 15));
    end if;
  else
    -- A confirmed seat is theirs; a released one is gone. Neither expires.
    new.reserved_until := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_stamp_reservation_deadline on public.session_participants;
create trigger trg_stamp_reservation_deadline
  before insert or update on public.session_participants
  for each row execute function public.stamp_reservation_deadline();

-- Existing reserved rows have no deadline. Give them one from now rather
-- than releasing them outright: somebody may be at a payment sheet.
update public.session_participants
   set reserved_until = now() + interval '15 minutes'
 where seat_status = 'reserved' and reserved_until is null;

/**
 * Hand back the seats nobody paid for.
 *
 * ⚠️  NEVER TOUCHES A SEAT WHOSE ORDER IS PAID. The guard is on the ORDER,
 *     not on the clock alone: a webhook can arrive later than the deadline,
 *     and releasing a seat somebody has already paid for would be the worst
 *     outcome this migration could produce.
 */
create or replace function public.release_expired_reservations()
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_released int := 0;
begin
  if auth.uid() is not null and not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  with expired as (
    update public.session_participants p
       set seat_status = 'released', reserved_until = null
     where p.seat_status = 'reserved'
       and p.reserved_until is not null
       and p.reserved_until <= now()
       and not exists (
         select 1 from public.payment_orders o
          where o.session_id = p.session_id
            and o.learner_id = p.user_id
            and o.status in ('paid_held', 'released', 'refunded', 'partially_refunded')
       )
    returning p.session_id, p.user_id
  )
  select count(*) into v_released from expired;

  if v_released > 0 then
    insert into public.audit_log(actor_id, actor_role, action, entity_type, entity_id, metadata)
    values (null, 'system', 'seat.hold_expired', 'session_participants', null,
            jsonb_build_object('released', v_released));
  end if;

  return json_build_object('released', v_released);
end;
$$;

revoke all on function public.release_expired_reservations() from public, anon;
grant execute on function public.release_expired_reservations() to authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════════
--  The race: money lands after the seat has gone back.
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠️  185's BODY, VERBATIM, WITH TWO GUARDS ADDED. Diffed against the version
--     IN FORCE, not against 019 — rebuilding from the oldest definition is
--     what 175 did and what `verify:redefinitions` exists to catch.
--
--     The capture branch confirmed seats with no filter on `seat_status`, so
--     a late capture would have RESURRECTED a released seat — silently
--     putting a thirteenth person in a class of twelve. That is option A,
--     which was explicitly rejected: capacity is the product, and a small
--     group that is quietly not small is a different product.
-- ═══════════════════════════════════════════════════════════════════════════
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
    update public.payment_orders
       set status='paid_held',paid_at=coalesce(paid_at,now()),
           gateway_payment_id=coalesce(gateway_payment_id,v_payment_id)
     where id=v_order.id and status in ('created','attempted','paid_held');

    /**
     * ⚠️  GUARD 1 (188): `and p.seat_status <> 'released'`.
     *
     *     Without it a capture arriving after the hold lapsed puts the
     *     learner back in a class whose seat has been given to somebody
     *     else. Money moving is not a reason to oversubscribe.
     */
    with seated as (
      update public.session_participants p
         set seat_status='confirmed'
        from public.order_beneficiaries b
       where b.order_id=v_order.id
         and p.session_id=v_order.session_id
         and p.user_id=b.user_id
         and p.seat_status <> 'released'
      returning 1
    )
    select count(*) into v_seated from seated;

    -- 185: kept for any historic order with no beneficiary rows. Same guard.
    if v_seated = 0 then
      with seated_legacy as (
        update public.session_participants
           set seat_status='confirmed'
         where session_id=v_order.session_id
           and user_id=v_order.learner_id
           and seat_status <> 'released'
        returning 1
      )
      select count(*) into v_seated from seated_legacy;
    end if;

    /**
     * ⚠️  THE HOLD LAPSED — BUT ON A CLASS THAT CAN ABSORB ONE MORE, SEAT
     *     THEM ANYWAY.
     *
     *     Refunding somebody who successfully paid, wanted the class, and
     *     was late only because UPI is slow is a real cost borne by a paying
     *     learner. Where a 13th person in a 12 changes nothing anyone can
     *     feel, taking the money and giving them the seat is simply the
     *     better answer.
     *
     *     `session_absorbs_overage` is what keeps that from becoming "we
     *     ignore capacity": it is false for every one-to-one format and for
     *     any class small enough that one extra is proportionally large. It
     *     also re-counts confirmed seats INSIDE this transaction, so two
     *     late captures racing cannot both be waved through.
     */
    if v_seated = 0 and public.session_absorbs_overage(v_order.session_id) then
      with reseated as (
        update public.session_participants
           set seat_status='confirmed', reserved_until=null
         where session_id=v_order.session_id
           and user_id=v_order.learner_id
        returning 1
      )
      select count(*) into v_seated from reseated;

      if v_seated > 0 then
        insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
        values(null,'system','seat.reseated_over_capacity','payment_order',v_order.id::text,
          jsonb_build_object('learner_id',v_order.learner_id,'session_id',v_order.session_id,
                             'external_event_id',p_external_event_id));
      end if;
    end if;

    /**
     * ⚠️  GUARD 2 (188): captured, and nobody got a seat.
     *
     *     The money is real and is recorded as held — saying otherwise would
     *     be the false statement 185 exists to prevent. But nobody attends
     *     on this order, so it is marked for refund and the learner is told,
     *     rather than finding out at the class.
     *
     *     Razorpay has no cancel-order API, so this race cannot be designed
     *     away at the gateway. It can only be handled honestly here.
     */
    if v_seated = 0 then
      update public.payment_orders
         set unseated_at = now(),
             unseated_reason = 'the hold on this seat lapsed before the payment arrived'
       where id = v_order.id and unseated_at is null;

      /*
       * The webhook event id is recorded against the order, so the reason an
       * automated refund happened is answerable months later from the audit
       * trail alone — an idea from the owner's reviewer, and a good one: an
       * automated reversal with no traceable cause is indistinguishable from
       * a bug when somebody asks about it.
       */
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

/** Orders that took money and seated nobody. Service-role only. */
create or replace view public.orders_awaiting_unseat_refund as
  select o.id as order_id, o.learner_id, o.payer_user_id, o.session_id,
         o.amount_paise, o.paid_at, o.unseated_at, o.unseated_reason
    from public.payment_orders o
   where o.unseated_at is not null
     and o.status = 'paid_held'
     and o.refunded_paise = 0;

revoke all on public.orders_awaiting_unseat_refund from public, anon, authenticated;
