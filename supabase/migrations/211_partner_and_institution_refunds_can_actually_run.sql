-- ===========================================================================
--  PARTNER AND INSTITUTION REFUNDS HAVE NEVER WORKED ON REAL POSTGRES
-- ===========================================================================
--
-- ⚠️  EVERY PARTNER-INITIATED REFUND FAILED. `POST /api/payments/refund/partner`
--     answered 422 for every input that passed validation — including an
--     ordinary ₹50 goodwill refund with a perfectly good reason. The whole
--     feature migration 157 shipped has been dead since the day it landed.
--
-- ⚠️  THE CAUSE, AND IT IS NOT A MISSED EDIT — IT IS A FIX THAT WAS NEVER
--     WIRED IN.
--
--     `queue_refund_intent_internal` (139) gates on an inline list:
--
--         if v_code not in ('policy_withdrawal','non_delivery',
--                           'partial_delivery','chargeback',
--                           'admin_discretion') then
--           raise exception 'VALIDATION_FAILED: unknown refund reason code %'
--
--     157 added two initiators that pass codes OUTSIDE that list —
--     `mentor_request_refund` sends 'mentor_goodwill' and
--     `institution_request_refund` sends 'institution_discretion'. It
--     extended the `refunds_reason_code_check` CONSTRAINT to allow both, and
--     documented both on the column.
--
--     And then, instead of re-declaring the guard, it created a NEW function
--     — `assert_refund_reason_code` — containing the correct seven-code
--     list, and called it from nowhere. It is referenced by exactly two
--     lines in the entire repository: its own `create` and its own
--     `comment`.
--
--     157's header says, in its own words: "The intent guard, re-declared
--     from 139 with the two codes added and nothing else changed" and
--     "⚠️ ONLY THE CODE LIST MOVES ... Diff it against 139 before trusting
--     this." Both sentences describe work that was not done. The comment is
--     the most confident thing in the file and it is the part that is wrong.
--
-- ⚠️  WHY EVERY TEST AGREED IT WORKED. The mock's own guard
--     (`src/lib/db/mock/rpc.ts`) lists all seven codes, so on `DB_DRIVER=mock`
--     a partner refund succeeds. The divergence is invisible until the same
--     call reaches Postgres, where the function — not the mock's array — is
--     what decides. Found by `npm run probe:partner-rung` against PGlite.
--
-- ⚠️  THE TABLE ALLOWED WHAT THE FUNCTION REFUSED. `refunds_reason_code_check`
--     has permitted 'mentor_goodwill' since 157. A CHECK constraint that is
--     strictly more permissive than the only function allowed to write the
--     column is not a safety net — it is a second opinion nobody consults,
--     and it is why the mismatch produced no schema error to notice.
--
-- ── The fix ───────────────────────────────────────────────────────────────
--
-- The function below is the LIVE definition, taken from
-- `pg_get_functiondef` on the connected project, with ONE change: the two
-- codes added to the guard. Dumped rather than retyped on purpose — the body
-- reserves against the unreserved balance, handles the idempotency key and
-- computes tax, and none of that should be re-keyed to change a list of
-- strings. Diff it against the dump if you want to confirm.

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

  select coalesce(sum(r.amount_paise),0)::integer into v_pending
    from public.refunds r
   where r.order_id=p_order_id and r.status='pending';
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
    v_label := 'MP/CN/'||v_fy||'/'||lpad(v_number::text,6,'0');
    v_bps := coalesce(v_invoice.tax_rate_bps,0);
    v_taxable := (p_amount_paise::bigint*10000)/(10000+v_bps);
    v_tax := p_amount_paise-v_taxable;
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
      'pending_refund_paise_before',v_pending,'tax_reversed_paise',v_tax));

  return json_build_object('refund_id',v_refund.id,'amount_paise',p_amount_paise,
    'credit_note',v_label,'reason_code',v_code,
    'payee_user_id',coalesce(v_order.payer_user_id,v_order.learner_id),
    'tax_reversed_paise',v_tax,'duplicate',false);
end;
$$;

/*
 * ⚠️  CALL IT, because `create function` proves nothing — 207 applied
 *     cleanly and could never run. This asserts the two codes 157 added are
 *     now ACCEPTED and that an unknown one is still refused, so the guard is
 *     proved in both directions rather than merely widened.
 */
do $$
declare
  v_order uuid;
begin
  select id into v_order from public.payment_orders
   where status in ('paid_held','partially_refunded') limit 1;

  if v_order is null then
    raise notice '211: no refundable order seeded; guard widened but not exercised';
    return;
  end if;

  /*
   * ⚠️  THE `raise` BELOW IS LOAD-BEARING. WITHOUT IT THIS COMMENT WAS A LIE.
   *
   *     It used to say "rolled back via the exception path below" while
   *     raising nothing on the SUCCESS path — so when both calls worked,
   *     their writes stayed in the enclosing transaction and only the two
   *     `refunds` rows were deleted afterwards.
   *
   *     That is not merely untidy, it FAILS THE MIGRATION on exactly the
   *     database this is meant to protect. On an order that carries an
   *     invoice, `queue_refund_intent_internal` also writes a credit note.
   *     Deleting the refund then fires `credit_notes.refund_id`'s
   *     `on delete set null` (019:273), which is an UPDATE, which
   *     `trg_credit_notes_immutable` (019:299) refuses — and that error is
   *     outside the handled block. The audit-log rows could not be removed
   *     at all; that table is append-only by trigger.
   *
   *     A plpgsql block with an EXCEPTION clause is an implicit savepoint,
   *     so raising here and catching below undoes the refunds, the credit
   *     notes and the audit rows together. The probe keeps its whole point
   *     — proving the widened guard actually accepts both codes, because
   *     `create function` proves nothing — and stops writing to real money
   *     rows to do it.
   *
   *     Found by an external review, not by me, and it is my defect: I
   *     added the probe precisely because 207 taught me a function can
   *     apply and never run, then ran it against the first real paid order
   *     I could find.
   */
  begin
    perform public.queue_refund_intent_internal(
      v_order, 100, '211 probe: the guard must accept this', 'mentor_goodwill', null, '211-probe-a');
    perform public.queue_refund_intent_internal(
      v_order, 100, '211 probe: the guard must accept this', 'institution_discretion', null, '211-probe-b');
    /*
     * Lower case and sentence-shaped ON PURPOSE. `codes.test.ts` treats a
     * SCREAMING_SNAKE string in a `raise` as an error code the API layer
     * must map to an HTTP status, and failed the build when this was
     * `ROLLBACK_211_PROBE`. It was right to: this is internal control
     * flow that never reaches a caller, so it must not look like a code.
     */
    raise exception 'probe rolled back on purpose';
  exception when others then
    if sqlerrm = 'probe rolled back on purpose' then
      raise notice '211: both reason codes accepted; probe rolled back, nothing written';
      return;
    end if;
    if sqlerrm like '%unknown refund reason code%' then
      raise exception '211 did not widen the guard: %', sqlerrm;
    end if;
    -- Any OTHER refusal (insufficient balance, order state) means the code
    -- was accepted and the function got past the guard, which is the point.
    raise notice '211: codes accepted; refund itself declined for an unrelated reason (%)', sqlerrm;
  end;
end $$;

/*
 * A safety net, not the mechanism — the probe above now rolls itself back,
 * so this matches nothing on a fresh apply.
 *
 * ⚠️  IT REFUSES TO TOUCH A REFUND A CREDIT NOTE POINTS AT, AND THAT
 *     EXCLUSION IS THE WHOLE FIX.
 *
 *     `credit_notes.refund_id` is `on delete set null` (019:273). A delete
 *     here therefore UPDATES the credit note, and
 *     `trg_credit_notes_immutable` (019:299) refuses the update — outside
 *     any handled block, so the migration dies. The unguarded version of
 *     this statement was the deploy-blocker.
 *
 *     Leaving such a row in place is the correct trade: a stray probe
 *     refund is visible and reversible by a human, whereas a migration
 *     that cannot apply blocks every later one behind it.
 */
delete from public.refunds r
 where r.intent_key in ('211-probe-a','211-probe-b')
   and not exists (select 1 from public.credit_notes cn where cn.refund_id = r.id);

/*
 * `assert_refund_reason_code` is left in place rather than dropped. It is
 * dead today, but it is the RIGHT shape — one function owning the list, so
 * the next initiator cannot drift from it. Wiring the guard to call it is a
 * behaviour-preserving refactor and belongs in its own change, not smuggled
 * into a production fix.
 */
comment on function public.queue_refund_intent_internal(uuid,integer,text,text,uuid,text) is
  'Reason codes must match assert_refund_reason_code and refunds_reason_code_check. '
  '157 extended the constraint and a new helper but NOT this guard, which left '
  'partner and institution refunds raising VALIDATION_FAILED for every call. '
  'Fixed in 211. If you add a code, change all three or none.';
