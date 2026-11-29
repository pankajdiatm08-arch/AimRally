-- ═══════════════════════════════════════════════════════════════════════════
--  183 — Two orders racing for one gateway order, said in words.
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠️  THE UNIQUE CONSTRAINT WAS ALREADY THERE. THE ERROR MESSAGE WAS NOT.
--
--     A reviewer asked whether `gateway_order_id` is globally unique so the
--     same aggregator order cannot bind to two local orders under a race.
--     Checked rather than assumed: **it is**, and has been since 019 —
--
--         gateway_order_id   text unique,
--         -- The aggregator's order id. Null only in the instant before creation.
--
--     That comment is worth reading twice. The column was designed on the
--     assumption that NULL is a momentary state, and for 163 migrations it
--     was the PERMANENT state of every order the application created,
--     because the write was silently dropped by RLS (182).
--
--     So uniqueness holds. What 182 lacked was a readable failure: a losing
--     race surfaced as a raw `23505 duplicate key value violates unique
--     constraint "payment_orders_gateway_order_id_key"`, which reaches a
--     learner as "Could not start the payment" and tells an operator
--     nothing about which two orders collided.
--
-- ⚠️  AND A RACE HERE IS NOT HYPOTHETICAL.
--
--     `attach_gateway_order` locks OUR order row, which serialises two
--     attempts to bind the same local order. It cannot lock the aggregator's
--     id, so two DIFFERENT local orders offered the same gateway id — a
--     provider retry, a replayed response, a bug in a future caller — are
--     serialised only by the unique index. That is the correct mechanism;
--     this migration just makes its verdict legible.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.attach_gateway_order(
  p_order_id uuid,
  p_gateway_order_id text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_order public.payment_orders%rowtype;
  v_owner uuid;
begin
  if coalesce(trim(p_gateway_order_id), '') = '' then
    raise exception 'VALIDATION_FAILED: a gateway order id is required';
  end if;

  select * into v_order from public.payment_orders where id = p_order_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such order';
  end if;

  if v_uid is not null
     and v_order.learner_id <> v_uid
     and coalesce(v_order.payer_user_id, v_order.learner_id) <> v_uid
     and not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  if v_order.gateway_order_id is not null then
    if v_order.gateway_order_id = trim(p_gateway_order_id) then
      return json_build_object('order_id', v_order.id,
                               'gateway_order_id', v_order.gateway_order_id,
                               'bound', false);
    end if;
    raise exception 'CONFLICT: this order is already bound to a different gateway order';
  end if;

  if v_order.status not in ('created', 'attempted', 'failed') then
    raise exception 'CONFLICT: only an unpaid order can be bound to a gateway order';
  end if;

  /**
   * ⚠️  THE LOSING SIDE OF THE RACE GETS A SENTENCE, NOT A SQLSTATE.
   *
   *     Without this the caller sees `23505` and the learner sees "Could not
   *     start the payment", with nothing recording WHICH other order already
   *     owns that gateway id — which is the one fact an operator needs to
   *     reconcile it.
   */
  begin
    update public.payment_orders
       set gateway_order_id = trim(p_gateway_order_id),
           status = case when status = 'created' then 'attempted' else status end
     where id = p_order_id;
  exception
    when unique_violation then
      select learner_id into v_owner from public.payment_orders
       where gateway_order_id = trim(p_gateway_order_id);
      raise exception
        'CONFLICT: gateway order % is already bound to another order (learner %)',
        trim(p_gateway_order_id), v_owner;
  end;

  return json_build_object('order_id', v_order.id,
                           'gateway_order_id', trim(p_gateway_order_id),
                           'bound', true);
end;
$$;

revoke all on function public.attach_gateway_order(uuid, text) from public, anon;
grant execute on function public.attach_gateway_order(uuid, text) to authenticated, service_role;

/**
 * Reconciliation support (the reviewer's item 1).
 *
 * ⚠️  182 FIXES TOMORROW'S PAYMENTS AND REPAIRS NONE OF YESTERDAY'S.
 *
 *     Any order created before 182 has `gateway_order_id = NULL` forever, and
 *     any capture against it is sitting in `payment_events` with
 *     `error = 'no matching order'`. If this code has ever faced a real
 *     gateway, that is money taken with no internal record — and no amount of
 *     forward correctness finds it.
 *
 *     This view is the operator's first question: what is orphaned? Kept as a
 *     view rather than a script so it is queryable from the SQL console during
 *     an incident, when running a Node script may not be an option.
 */
create or replace view public.unbound_payment_orders as
  select
    o.id              as order_id,
    o.session_id,
    o.learner_id,
    o.payer_user_id,
    o.amount_paise,
    o.status,
    o.created_at,
    -- Signed captures that arrived and could not be matched to any order.
    (select count(*) from public.payment_events e
      where e.error = 'no matching order'
        and e.event_type in ('payment.captured','order.paid')) as unmatched_capture_events
  from public.payment_orders o
  where o.gateway_order_id is null
    and o.status in ('created','attempted');

comment on view public.unbound_payment_orders is
  'Orders with no aggregator binding — every one of them is unreachable by a '
  'webhook. Non-empty on any database that ran before 182. Cross-check '
  'against payment_events where error = ''no matching order'' (183).';

revoke all on public.unbound_payment_orders from public, anon, authenticated;
grant select on public.unbound_payment_orders to service_role;

comment on function public.attach_gateway_order(uuid, text) is
  'Bind an aggregator order id to one of OUR unpaid orders. Refuses a '
  'second local order claiming the same gateway id with a readable CONFLICT '
  'rather than a raw 23505 (183).';
