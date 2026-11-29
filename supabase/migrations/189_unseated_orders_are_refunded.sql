-- ═══════════════════════════════════════════════════════════════════════════
--  189 — An order that took money and seated nobody is actually refunded.
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠️  188 MARKED THESE AND STOPPED. THAT IS A HALF-BUILT MONEY PATH.
--
--     `unseated_at` was set, the audit row written, the view created — and
--     nothing ever gave the learner their money back. A flag on a row is not
--     a refund, and "we recorded that we owe you" is the kind of almost-done
--     that looks finished in a diff and is indistinguishable from theft to
--     the person waiting.
--
-- ⚠️  QUEUED FROM THE SWEEP, NOT FROM INSIDE THE WEBHOOK TRANSACTION.
--
--     Calling `queue_refund_intent_internal` directly from
--     `record_payment_event` is the obvious shape and it is wrong. That
--     function raises on any refusal — an unexpected reason code, a
--     balance check, anything — and a raise inside the webhook transaction
--     would ROLL BACK THE CAPTURE ITSELF. The money moved; losing the record
--     of it to a failure in the follow-up action is far worse than a refund
--     queued a minute later.
--
--     So the webhook records the truth and nothing else, and this reads that
--     record afterwards. The retry rail already exists: a queued intent is
--     claimed, submitted to the gateway and retried up to five times by
--     `retryPendingRefunds`, which runs in the same sweep.
--
-- ⚠️  IDEMPOTENT BY `intent_key`, not by caller discipline. The sweep is
--     safe to run as often as anybody likes, so it WILL see the same
--     unseated order repeatedly until the refund clears. `unseated:<order>`
--     makes the second call return the first intent instead of queueing a
--     second refund for the same money.
-- ═══════════════════════════════════════════════════════════════════════════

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

revoke all on function public.queue_unseated_refunds(int) from public, anon;
grant execute on function public.queue_unseated_refunds(int) to authenticated, service_role;

comment on function public.queue_unseated_refunds(int) is
  'Queues a full refund for every order that captured money and seated '
  'nobody (188). Idempotent by intent_key; called from the cron sweep, never '
  'from the webhook transaction - a raise there would roll back the capture.';
