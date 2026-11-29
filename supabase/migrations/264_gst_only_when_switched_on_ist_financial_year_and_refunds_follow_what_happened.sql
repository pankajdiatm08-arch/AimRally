-- ═══════════════════════════════════════════════════════════════════════
-- 264 · GST ONLY WHILE IT IS SWITCHED ON · THE FINANCIAL YEAR IS INDIAN ·
--       A LEARNER IS REFUNDED WHAT THE POLICY OWES FOR WHAT HAPPENED, ONCE
-- ═══════════════════════════════════════════════════════════════════════
--
-- Four money-path defects found while 263 was written, each re-checked
-- against the in-force code before anything here was changed, plus the
-- withdrawal that "gives up the seat" and in fact never did.
--
-- ── DEFECT 1 · AN INVOICE CARRIED GST WHILE TAX WAS OFF ────────────────
--
-- `issue_invoice` (263, from 024) never read `enableTaxOnInvoices`. It
-- stored the GST rate, SAC code and tax split from `tax_rates` whenever a
-- rate was in force, and 021 seeds a PLACEHOLDER 18%. The invoice page
-- prints "Tax invoice" and a GST line from exactly those columns
-- (orders/[id]/invoice/page.tsx, `taxed`), so with the switch OFF, which is
-- how docs/GO_LIVE.md 8.4 turns invoices on, every invoice announced an
-- unconfirmed tax. The owner's decision: "GST should not show now as it is
-- off".
--
--   `tax_on_invoices_in_force()` reads the switch the way a document needs
--   it read: the PLATFORM's master setting, not anybody's audience, because
--   an invoice's tax cannot depend on who happens to trigger it (the
--   webhook has no user at all). On means `rollout = 'all'` and `enabled`
--   for the flag AND every ancestor (`parent_key`, 160: enableInvoices).
--   A missing row, `listed`, `none`, a cycle or any error is OFF. Fails
--   closed.
--
--   While OFF a NEW invoice stores no tax: taxable value = amount,
--   tax amount, rate, SAC and GSTIN all NULL, total unchanged. The page
--   already prints "Invoice" with no GST line for exactly that shape.
--   While ON, 263's arithmetic, character for character.
--
--   A credit note follows ITS INVOICE: an untaxed invoice (rate NULL) gets
--   an untaxed credit note; a taxed one keeps the proportional reversal.
--
--   Issued invoices and credit notes are immutable (019's triggers) and
--   nothing here touches one. Only documents issued from now on change.
--
-- ── DEFECT 2 · THE YEAR CAME FROM THE SESSION CLOCK (UTC) ──────────────
--
-- `issue_invoice` took its financial year from the session's current date,
-- which is UTC on Supabase, so an invoice issued between 00:00 and 05:30
-- IST on 1 April was numbered in the year that had just ended.
-- `indian_financial_year_at(ts)` reads the date in Asia/Kolkata (no DST, so
-- the boundary is exactly 18:30 UTC on 31 March). The GST rate lookup uses
-- the same Indian date, so a rate effective "1 April" starts on India's
-- 1 April too.
--
--   Searched every in-force definition that numbers a document or touches
--   `invoice_series`: only `issue_invoice` reads a clock. A credit note
--   takes `financial_year` FROM ITS INVOICE (139, 211, 263), so it inherits
--   the fix. ⚠️ FOR THE CA: that also means a credit note issued in April
--   against a March invoice is numbered in the March year's series. That
--   is pre-existing, and not changed here.
--
-- ── DEFECT 3 · A LEARNER COULD NAME ANY SITUATION, AMOUNT AND CODE ─────
--
-- Confirmed in three doors, each reachable by a signed-in learner:
--
--   · `compute_refund` (213) returned 100% for a CLIENT-SUPPLIED situation
--     such as `mentor_cancelled` without looking at the class. The app's
--     `refundForSituation` takes the situation from the request body
--     (refundBySituationSchema allows all eight) and asks for whatever the
--     quote says. So PUT /api/payments/refund-quote with
--     {situation: "mentor_cancelled"} on a class that ran refunded it in
--     full. `partial_delivery` on an upcoming class with no milestones was
--     100% too, and `learner_no_show` is lifted to 100% by the app while
--     `enableRefundPolicies` is off, whether or not the learner attended.
--   · `request_refund` (263, granted to `authenticated` by 139) let the
--     order's learner or payer choose ANY amount up to the unreserved
--     balance and any reason code. POST /api/payments/refund passes no
--     code at all, which files a learner's request as admin_discretion.
--   · `respond_to_schedule_change` (139) asks `compute_refund` for
--     `schedule_postponed`, 100%, without checking the class was ever
--     moved, so "withdraw after a reschedule" worked on any paid class.
--
-- THE FIX. The server checks the situation against facts:
--
--   non-delivery (mentor_cancelled, pool_not_filled, mentor_no_show,
--     not_held, platform_cancelled): the class did not happen
--     (`class_did_not_happen`): cancelled, a mentor no-show, not held, or
--     its whole slot passed without it ever opening (161: "a class whose
--     start time has passed but which was never opened is a NO-SHOW or a
--     NOT-HELD, and both owe 100%"). Checked as a FAMILY: all five pay the
--     same 100% under the same reason code, and `pool_not_filled` has no
--     fact of its own to check, so a stricter label test would refuse
--     honest learners and protect no money.
--   schedule_postponed: the class has not begun and its partner moved it
--     (`session_schedule_changes`, kind 'reschedule') AFTER this order
--     was paid.
--   partial_delivery: the class finished, or failed, or its partner left
--     and a replacement is being sought. Not for a class still ahead.
--   learner_no_show: the class finished and there is no evidence the
--     learner was there (no `live_attendance`, not marked attended).
--   learner_withdrawal: always true. The amount is the policy's.
--
--   `refund_situation_mismatch` holds those rules. `compute_refund` applies
--   them when the CALLER IS THE ORDER'S LEARNER OR PAYER (the people the
--   money goes to), and raises CONFLICT with a sentence a learner can read.
--   The partner's own "what would they be owed if I cancel" quote
--   (sessions/[id]/manage) and staff quotes stay hypothetical, as before.
--   Backend callers (no JWT) are unchanged: their situations are derived
--   from the class's state already (`auto_refund_session`).
--
--   Leaving a class that did not go ahead is a class not delivered: a
--   withdrawal or no-show quote on a cancelled / no-show / not-held class
--   gets the non-delivery terms, in the learner's favour.
--
--   THE MONEY PATH. `request_refund_for_situation(order, situation,
--   reason)` is the learner's refund: the server checks the situation,
--   computes the amount and the reason code, and takes nothing else from
--   the caller. `request_refund` refuses the learner or payer any code
--   but the three policy codes (FORBIDDEN), and any amount that is not
--   the one the policy computes for a situation that is true for that
--   code (CONFLICT); a matching request is handed to the same function.
--   Staff (not a party to the order) and backend callers keep their
--   discretion, unchanged: a reason, and the primitive's audit row.
--
--   While `enableRefundPolicies` is off the app lifts a tier quote to the
--   most generous terms (refundPolicy.ts `quoteRefund`). The learner's
--   money path applies the same lift, to what is still owed, so the
--   amount paid is the amount shown.
--
-- ── DEFECT 4 · A SECOND SUBMIT PAID AGAIN ──────────────────────────────
--
-- Confirmed: `compute_refund` quoted against `amount - refunded_paise` and
-- `refunded_paise` only moves on the signed webhook, so a pending refund
-- was invisible to the quote. The learner path passed no intent key. On a
-- 50% tier a second click quoted 50% again, the primitive's unreserved
-- balance (100% - 50% pending) allowed it, and 100% was refunded.
--
--   · Every quote now subtracts what has already gone back or is on its
--     way, by kind (`order_refund_position`): refunds under the policy
--     codes count against the policy's entitlement; goodwill, discretion,
--     volume-tier credits and refunds made at the gateway with no intent
--     of ours reduce the base the entitlement is a share of (157: "a
--     partial goodwill refund composes with a later policy claim"). So
--     the policy total for an order can never exceed the most any TRUE
--     situation allows, however many requests arrive: 50% then a
--     cancellation is 50% + 50%; 50% twice is 50%.
--   · The learner's refund is keyed per order, per reason code, per
--     attempt: `learner:<code>:<n>`, where n moves on only when an
--     earlier keyed refund FAILED terminally. A retry, a double click or
--     a timeout replay returns the same refund (`duplicate: true`).
--   · The order row is locked FOR UPDATE before anything is read, the
--     same lock the primitive, the sweep and the webhook take, so two
--     submits at once serialise and the second sees the first.
--
-- ── 5 · "WITHDRAW AND GET NOTHING BACK" ANSWERED CONFLICT ──────────────
--
-- Confirmed: `refundForSituation` throws CONFLICT when the quote is zero,
-- before reaching the database. Worse, NOTHING ever released a seat on
-- withdrawal: not `request_refund`, not the primitive, not the webhook. The
-- withdrawal screen promises "Your seat is released" in both cases; a
-- learner who withdrew with a full refund kept a confirmed seat and could
-- still enter the live room (047 admits any seat that is not released).
--
--   `request_refund_for_situation` gives up the seat for a
--   `learner_withdrawal` from a class that has not begun, whatever comes
--   back, including nothing: ₹0 back is an honest outcome and is what the
--   page promises ("Withdrawing now returns nothing. Your seat is released
--   and the partner keeps the fee"). A class already under way or taught
--   has no seat to give up, so ₹0 there is a clear CONFLICT. The app still
--   has to call this function for the ₹0 case (refundPolicy.ts throws
--   first); that edit is recorded in tests/REGRESSION.md.
--
-- ── FUNCTIONS ──────────────────────────────────────────────────────────
--
--   new   tax_on_invoices_in_force()                 private
--   new   indian_financial_year_at(timestamptz)      private
--   264   issue_invoice(uuid)                        body copied from 263
--   264   queue_refund_intent_internal(...)          body copied from 263
--   new   order_refund_position(uuid)                private
--   new   class_did_not_happen(uuid)                 private
--   new   refund_situation_mismatch(uuid, text)      private
--   264   compute_refund(uuid, text)                 body copied from 213
--   new   learner_refund_quote(uuid, text)           private
--   new   learner_refund_key(uuid, text)             private
--   new   request_refund_for_situation(uuid, text, text)   authenticated
--   264   request_refund(uuid, integer, text, text)  body copied from 263
--
-- Existing grants are not touched (create or replace keeps them). New
-- functions are revoked from anon and authenticated by name, because
-- Supabase grants new functions to both separately (225).
--
-- ── PROOFS ─────────────────────────────────────────────────────────────
--
--   PROOF 1  no fixture: the IST boundary, the live bodies, the grants,
--            and every function CALLED once.
--   PROOF 2  invoices on disposable session-less orders: untaxed while
--            off, taxed exactly while on, the parent switch, credit notes
--            following their invoice, the year and the counter.
--   PROOF 3  refunds on disposable classes and orders, as the learner,
--            the payer's stranger and staff: untrue situations refused at
--            every door, the policy amount paid once, a second submit the
--            same refund, the lift, ₹0 with the seat given up, a class
--            that ran, a class that was moved, then cancelled.
--
--   Every proof ends with a lower-case sentinel its own handler catches,
--   so the implicit savepoint undoes every write. Nothing is deleted
--   (211's lesson). Flags changed inside a proof are compared against a
--   snapshot afterwards.
-- ═══════════════════════════════════════════════════════════════════════


-- ═══════════════════════════════════════════════════════════════════════
--  1. THE TAX SWITCH, READ THE WAY A DOCUMENT NEEDS IT
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.tax_on_invoices_in_force()
returns boolean
language plpgsql stable security definer set search_path = public
as $$
declare
  v_key     text := 'enableTaxOnInvoices';
  v_rollout text;
  v_enabled boolean;
  v_parent  text;
  v_depth   int := 0;
begin
  -- The flag and every ancestor must be ON for everybody. Audiences and
  -- per-user overrides are deliberately not consulted: a document's tax
  -- cannot depend on who issued it, and the webhook that issues most
  -- invoices has no user.
  while v_key is not null loop
    v_depth := v_depth + 1;
    if v_depth > 10 then
      return false;  -- a parent_key cycle: cannot prove it is on
    end if;

    select f.rollout, f.enabled, f.parent_key
      into v_rollout, v_enabled, v_parent
      from public.feature_flags f
     where f.key = v_key;
    if not found then
      return false;
    end if;

    if v_rollout is distinct from 'all' or v_enabled is not true then
      return false;
    end if;

    v_key := nullif(btrim(coalesce(v_parent, '')), '');
  end loop;

  return true;
exception when others then
  -- Unreadable is OFF. Printing a tax nobody confirmed is the failure.
  return false;
end;
$$;

comment on function public.tax_on_invoices_in_force() is
  '264. True only when enableTaxOnInvoices and every ancestor are rollout all and enabled. Missing, listed, none, a cycle or an error is false. Read by issue_invoice; audiences and overrides are not consulted because an invoice''s tax cannot depend on who triggers it.';

revoke all on function public.tax_on_invoices_in_force() from public, anon, authenticated;
-- No grant: only security-definer functions call it, as their owner.


-- ═══════════════════════════════════════════════════════════════════════
--  2. THE FINANCIAL YEAR ON THE INDIAN CALENDAR
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.indian_financial_year_at(p_at timestamptz)
returns text
language sql stable
set search_path = public
as $$
  -- Asia/Kolkata has no daylight saving, so 1 April begins at exactly
  -- 18:30 UTC on 31 March, every year.
  select public.financial_year_of((p_at at time zone 'Asia/Kolkata')::date);
$$;

comment on function public.indian_financial_year_at(timestamptz) is
  '264. The Indian financial year (April to March) containing an instant, read on the Indian calendar. 2027-03-31 18:29:59 UTC is 2026-27; 18:30:00 UTC is 2027-28. issue_invoice numbers documents with it.';

revoke all on function public.indian_financial_year_at(timestamptz) from public, anon, authenticated;
-- No grant: only security-definer functions call it, as their owner.


-- ═══════════════════════════════════════════════════════════════════════
--  3. issue_invoice: 263's body, the year on the Indian calendar and GST
--     only while the switch is on
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.issue_invoice(p_order_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_order   public.payment_orders%rowtype;
  v_fy      text;
  v_number  int;
  v_label   text;
  v_id      uuid;
  v_rate    public.tax_rates%rowtype;
  v_ident   public.tax_identity%rowtype;
  v_taxable integer;
  v_tax     integer;
  v_bps     int;
  v_sac     text;
  v_gstin   text;
  v_taxed   boolean;
begin
  select * into v_order from public.payment_orders where id = p_order_id;
  if not found then
    raise exception 'NOT_FOUND: no such order';
  end if;
  if v_order.status not in ('paid_held','released','partially_refunded','refunded') then
    raise exception 'CONFLICT: an invoice follows payment, not precedes it';
  end if;

  select id into v_id from public.invoices where order_id = p_order_id;
  if v_id is not null then
    return json_build_object('invoice_id', v_id, 'created', false);
  end if;

  -- 264: the year on the Indian calendar, not the database session's.
  v_fy := public.indian_financial_year_at(now());

  -- 264: GST only while the switch is on. Off, the document carries no
  -- rate, no tax, no SAC and no GSTIN, and the whole amount is the value.
  v_taxed := public.tax_on_invoices_in_force();
  if v_taxed then
    select * into v_rate from public.current_tax_rate('gst', (now() at time zone 'Asia/Kolkata')::date);
    select * into v_ident from public.tax_identity where id;

    v_bps     := coalesce(v_rate.rate_bps, 0);
    v_taxable := (v_order.amount_paise::bigint * 10000) / (10000 + v_bps);
    v_tax     := v_order.amount_paise - v_taxable;
    v_sac     := v_rate.code;
    v_gstin   := v_ident.gstin;
  else
    v_bps     := null;
    v_taxable := v_order.amount_paise;
    v_tax     := null;
    v_sac     := null;
    v_gstin   := null;
  end if;

  insert into public.invoice_series (financial_year, last_number)
  values (v_fy, 0) on conflict (financial_year) do nothing;

  update public.invoice_series
     set last_number = last_number + 1
   where financial_year = v_fy
  returning last_number into v_number;

  v_label := public.document_number('invoice', v_fy, v_number);

  insert into public.invoices
    (order_id, financial_year, number, invoice_number, learner_id,
     billed_to_user_id, amount_paise, platform_fee_paise,
     taxable_value_paise, tax_rate_bps, tax_amount_paise, sac_code, gstin)
  values
    (p_order_id, v_fy, v_number, v_label, v_order.learner_id,
     v_order.payer_user_id, v_order.amount_paise, v_order.platform_fee_paise,
     v_taxable, v_bps, v_tax, v_sac, v_gstin)
  returning id into v_id;

  return json_build_object('invoice_id', v_id, 'invoice_number', v_label,
                           'billed_to', v_order.payer_user_id,
                           'financial_year', v_fy,
                           'taxable_value_paise', v_taxable,
                           'tax_rate_bps', v_bps, 'tax_amount_paise', v_tax,
                           'tax_applied', v_taxed,
                           'created', true);
end;
$$;

comment on function public.issue_invoice(uuid) is
  '264. Gapless per Indian financial year (indian_financial_year_at). GST, SAC and GSTIN only while tax_on_invoices_in_force(); otherwise taxable value = amount and the tax columns are NULL. Idempotent per order. Issued invoices are immutable (019).';


-- ═══════════════════════════════════════════════════════════════════════
--  4. queue_refund_intent_internal: 263's body; a credit note follows its
--     invoice's tax treatment
-- ═══════════════════════════════════════════════════════════════════════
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


-- ═══════════════════════════════════════════════════════════════════════
--  5. WHAT HAS ALREADY GONE BACK ON AN ORDER, BY KIND
-- ═══════════════════════════════════════════════════════════════════════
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
     and r.status in ('pending','processed');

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

comment on function public.order_refund_position(uuid) is
  '264. Refunds on an order that are pending or processed, split by kind: policy codes (policy_withdrawal, non_delivery, partial_delivery) count against the policy''s entitlement; everything else, and money the gateway returned with no intent of ours, reduces the base the entitlement is a share of. room_paise is what may still go back under the policy. Private.';

revoke all on function public.order_refund_position(uuid) from public, anon, authenticated;
-- No grant: only security-definer functions call it, as their owner.


-- ═══════════════════════════════════════════════════════════════════════
--  6a. DID THIS CLASS NOT HAPPEN?
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.class_did_not_happen(p_session_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  -- Cancelled, a mentor no-show or not held; or its whole slot has passed
  -- and it was never opened. 161's rule: "a class whose start time has
  -- passed but which was never opened is a NO-SHOW or a NOT-HELD, and both
  -- owe 100%". The END, not the start, so a partner running late is not
  -- yet a class that did not happen.
  select coalesce((
    select s.status in ('cancelled','mentor_no_show','not_held')
        or (s.status in ('scheduled','confirmed') and public.session_ends_at(s.id) <= now())
      from public.sessions s
     where s.id = p_session_id), false);
$$;

comment on function public.class_did_not_happen(uuid) is
  '264. True when a class is cancelled, a mentor no-show or not held, or its whole slot (session_ends_at) has passed without it ever opening. False for no class. Private.';

revoke all on function public.class_did_not_happen(uuid) from public, anon, authenticated;
-- No grant: only security-definer functions call it, as their owner.


-- ═══════════════════════════════════════════════════════════════════════
--  6b. IS THE SITUATION TRUE FOR THIS ORDER? NULL WHEN IT IS.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.refund_situation_mismatch(p_order_id uuid, p_situation text)
returns text
language plpgsql stable security definer set search_path = public
as $$
declare
  v_order   public.payment_orders%rowtype;
  v_session public.sessions%rowtype;
  v_class   boolean;
  v_failed  boolean;
begin
  select * into v_order from public.payment_orders o where o.id = p_order_id;
  if not found then
    return 'there is no such order';
  end if;
  if v_order.session_id is not null then
    select * into v_session from public.sessions s where s.id = v_order.session_id;
  end if;
  v_class := v_session.id is not null;
  v_failed := v_class and public.class_did_not_happen(v_session.id);

  -- Non-delivery, as a family: the class did not happen. All five pay
  -- 100% under the same code.
  if p_situation in ('mentor_cancelled','pool_not_filled','mentor_no_show',
                     'not_held','platform_cancelled') then
    if v_failed then
      return null;
    end if;
    return case when v_class
      then 'this class has not been cancelled and its partner has not missed it, so it is not a class that did not happen'
      else 'this payment is not for a class, so what happened to it cannot be checked' end;
  end if;

  -- Moved by its partner after this order was paid, and not yet begun.
  if p_situation = 'schedule_postponed' then
    if v_class and v_session.status in ('scheduled','confirmed')
       and exists (
         select 1 from public.session_schedule_changes c
          where c.session_id = v_session.id
            and c.kind = 'reschedule'
            and c.created_at > coalesce(v_order.paid_at, v_order.created_at)) then
      return null;
    end if;
    return 'this class has not been moved since you booked it';
  end if;

  -- Part of it went undelivered: it finished, it failed, or its partner
  -- left and a replacement is being sought. Never a class still ahead.
  if p_situation = 'partial_delivery' then
    if v_class and (
         v_session.status = 'completed'
         or v_failed
         or exists (
           select 1 from public.session_replacements sr
            where sr.session_id = v_session.id
              and sr.status in ('seeking','proposed','accepted'))) then
      return null;
    end if;
    return case when v_class
      then 'this class has not finished, so no part of it has gone undelivered yet'
      else 'this payment is not for a class, so what happened to it cannot be checked' end;
  end if;

  -- Did not come: the class ran, and nothing says the learner was there.
  -- A class that did not happen is not a no-show either way; it is paid
  -- as non-delivery (compute_refund).
  if p_situation = 'learner_no_show' then
    if not v_class then
      return 'this payment is not for a class, so attendance cannot be checked';
    end if;
    if v_failed then
      return null;
    end if;
    if v_session.status <> 'completed' then
      return 'this class has not finished, so nobody has missed it yet';
    end if;
    if exists (select 1 from public.live_attendance la
                where la.session_id = v_session.id and la.user_id = v_order.learner_id)
       or exists (select 1 from public.session_participants sp
                   where sp.session_id = v_session.id and sp.user_id = v_order.learner_id
                     and sp.attended is true) then
      return 'you were at this class, so it is not a no-show';
    end if;
    return null;
  end if;

  -- learner_withdrawal is always true: the amount is the policy's. Any
  -- other value is refused by compute_refund as VALIDATION_FAILED.
  return null;
end;
$$;

comment on function public.refund_situation_mismatch(uuid, text) is
  '264. NULL when the refund situation is true for this order from facts (class status, reschedule after payment, a live replacement, attendance evidence); otherwise a sentence a learner can read saying why not. Applied by compute_refund for the order''s learner or payer and by the learner''s money path. Private.';

revoke all on function public.refund_situation_mismatch(uuid, text) from public, anon, authenticated;
-- No grant: only security-definer functions call it, as their owner.


-- ═══════════════════════════════════════════════════════════════════════
--  7. compute_refund: 213's body; the learner is quoted only for what
--     happened, and only what is still owed
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.compute_refund(p_order_id uuid, p_situation text)
returns json
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid       uuid := auth.uid();
  v_order     public.payment_orders%rowtype;
  v_policy    public.refund_policies%rowtype;
  v_frozen    public.order_refund_policy%rowtype;
  v_session   public.sessions%rowtype;
  v_position  json;
  v_base      integer;
  v_already   integer;
  v_room      integer;
  v_entitled  integer;
  v_situation text := p_situation;
  v_why_not   text;
  v_bps       int;
  v_hours     numeric;
  v_band      text;
  v_total     int;
  v_done      int;
begin
  select * into v_order from public.payment_orders where id = p_order_id;
  if not found then
    raise exception 'NOT_FOUND: no such order';
  end if;

  -- 213. Everything below describes somebody's money.
  if not public.caller_may_touch_order(p_order_id) then
    raise exception 'FORBIDDEN: not your order';
  end if;

  -- 264: an unknown or missing situation is refused before anything is
  -- priced (a NULL used to fall through to the withdrawal tier).
  if p_situation is null or p_situation not in (
       'mentor_cancelled','pool_not_filled','mentor_no_show','not_held','platform_cancelled',
       'schedule_postponed','partial_delivery','learner_withdrawal','learner_no_show') then
    raise exception 'VALIDATION_FAILED: unknown refund situation %', coalesce(p_situation, 'null');
  end if;

  -- 264 (3): the people the money goes to are quoted only for what is
  -- TRUE. The partner's "if I cancel" quote, staff and backend callers
  -- stay hypothetical: no money moves through this function.
  if v_uid is not null
     and (v_uid = v_order.learner_id
          or v_uid = coalesce(v_order.payer_user_id, v_order.learner_id)) then
    v_why_not := public.refund_situation_mismatch(p_order_id, p_situation);
    if v_why_not is not null then
      raise exception 'CONFLICT: %', v_why_not;
    end if;
  end if;

  select * into v_session from public.sessions where id = v_order.session_id;

  -- 264: leaving a class that did not go ahead is a class not delivered,
  -- including one whose slot passed without it ever opening (161).
  if p_situation in ('learner_withdrawal','learner_no_show')
     and public.class_did_not_happen(v_order.session_id) then
    v_situation := case v_session.status
      when 'cancelled'      then 'mentor_cancelled'
      when 'mentor_no_show' then 'mentor_no_show'
      else 'not_held' end;
  end if;

  -- 264 (4): what has already gone back, or is on its way.
  v_position := public.order_refund_position(p_order_id);
  v_base    := (v_position->>'base_paise')::integer;
  v_already := (v_position->>'policy_refunded_paise')::integer;
  v_room    := (v_position->>'room_paise')::integer;

  if v_room <= 0 then
    return json_build_object(
      'refund_paise', 0, 'refund_bps', 0,
      'reason_code', case
        when v_situation = 'partial_delivery' then 'partial_delivery'
        when v_situation in ('learner_withdrawal','learner_no_show') then 'policy_withdrawal'
        else 'non_delivery' end,
      'tier_consulted', false, 'situation', v_situation,
      'room_paise', 0, 'already_refunded_paise', v_already,
      'basis', case when v_already > 0
        then 'what this order is owed has already been refunded or is on its way'
        else 'nothing left to refund' end);
  end if;

  -- 1. NON-DELIVERY. 100% of what is left, always, whatever the tier.
  -- The provider failed. This is the branch that must never be narrowed.
  if v_situation in ('mentor_cancelled','pool_not_filled','mentor_no_show',
                     'not_held','platform_cancelled') then
    return json_build_object(
      'refund_paise', v_room,
      'refund_bps', 10000,
      'reason_code', 'non_delivery',
      'tier_consulted', false,
      'situation', v_situation,
      'room_paise', v_room, 'already_refunded_paise', v_already,
      'basis', 'the session did not happen');
  end if;

  -- 1b. THE PROVIDER MOVED IT AND THE LEARNER IS LEAVING. 100%.
  if v_situation = 'schedule_postponed' then
    return json_build_object(
      'refund_paise', v_room,
      'refund_bps', 10000,
      'reason_code', 'non_delivery',
      'tier_consulted', false,
      'situation', v_situation,
      'room_paise', v_room, 'already_refunded_paise', v_already,
      'basis', 'the class was moved after you booked, so you are refunded in full');
  end if;

  -- 2. PARTIAL DELIVERY. Pro-rata by milestone, of the base.
  if v_situation = 'partial_delivery' then
    select count(*), count(*) filter (where d.completed_at is not null)
      into v_total, v_done
    from public.session_deliverables d where d.session_id = v_order.session_id;

    if coalesce(v_total, 0) = 0 then
      -- NOTHING DECLARED IS NOT EVIDENCE OF NOTHING TAUGHT (127).
      if v_session.status = 'completed' then
        return json_build_object('refund_paise', 0, 'refund_bps', 0,
                                 'reason_code', 'partial_delivery', 'tier_consulted', false,
                                 'milestones_total', 0, 'milestones_delivered', 0,
                                 'situation', v_situation,
                                 'room_paise', v_room, 'already_refunded_paise', v_already,
                                 'basis', 'this class was taught in full');
      end if;

      return json_build_object('refund_paise', v_room, 'refund_bps', 10000,
                               'reason_code', 'partial_delivery', 'tier_consulted', false,
                               'situation', v_situation,
                               'room_paise', v_room, 'already_refunded_paise', v_already,
                               'basis', 'this class was not delivered');
    end if;

    v_entitled := ((v_base::bigint * (v_total - v_done)) / v_total)::integer;
    return json_build_object(
      'refund_paise', least(v_room, greatest(0, v_entitled - v_already)),
      'refund_bps', ((v_total - v_done) * 10000) / v_total,
      'reason_code', 'partial_delivery',
      'tier_consulted', false,
      'milestones_total', v_total,
      'milestones_delivered', v_done,
      'situation', v_situation,
      'room_paise', v_room, 'already_refunded_paise', v_already,
      'basis', format('%s of %s milestones delivered', v_done, v_total));
  end if;

  -- 2b. ALREADY DELIVERED (126, 161). Before the frozen-policy lookup.
  if v_situation = 'learner_withdrawal' and v_session.status in ('completed','live') then
    return json_build_object(
      'refund_paise', 0, 'refund_bps', 0,
      'reason_code', 'policy_withdrawal', 'tier_consulted', false,
      'situation', v_situation,
      'room_paise', v_room, 'already_refunded_paise', v_already,
      'basis', case when v_session.status = 'live'
        then 'this class is under way, so there is nothing to refund'
        else 'this class has already been taught, so there is nothing to refund' end);
  end if;

  -- 3. LEARNER CHANGED THEIR MIND, BEFORE DELIVERY. Tier applies, to the
  -- base, less what the policy has already returned.
  select * into v_frozen from public.order_refund_policy where order_id = p_order_id;
  if found then
    select * into v_policy from public.refund_policies where id = v_frozen.policy_id;
  end if;

  if v_policy.id is null then
    return json_build_object('refund_paise', v_room, 'refund_bps', 10000,
                             'reason_code', 'policy_withdrawal', 'tier_consulted', false,
                             'situation', v_situation,
                             'room_paise', v_room, 'already_refunded_paise', v_already,
                             'basis', 'no policy was agreed, so the most generous terms apply');
  end if;

  if v_situation = 'learner_no_show' then
    v_bps := v_policy.refund_bps_no_show;
    v_band := 'no-show';
  else
    v_hours := extract(epoch from (v_session.scheduled_at - now())) / 3600.0;
    if v_hours >= v_policy.far_hours then
      v_bps := v_policy.refund_bps_far;
      v_band := format('%s+ hours before', v_policy.far_hours);
    elsif v_hours >= v_policy.near_hours then
      v_bps := v_policy.refund_bps_mid;
      v_band := format('%s-%s hours before', v_policy.near_hours, v_policy.far_hours);
    else
      v_bps := v_policy.refund_bps_near;
      v_band := format('under %s hours before', v_policy.near_hours);
    end if;
  end if;

  v_entitled := (v_base::bigint * v_bps / 10000)::integer;
  return json_build_object(
    'refund_paise', least(v_room, greatest(0, v_entitled - v_already)),
    'refund_bps', v_bps,
    'reason_code', 'policy_withdrawal',
    'tier_consulted', true,
    'tier', v_policy.tier,
    'band', v_band,
    'situation', v_situation,
    'room_paise', v_room, 'already_refunded_paise', v_already,
    'basis', format('%s policy, %s', v_policy.label, v_band));
end;
$$;

comment on function public.compute_refund(uuid, text) is
  '264. What a situation is worth on an order, less what has already gone back or is on its way (order_refund_position). The order''s learner or payer is quoted only for a situation that is true (refund_situation_mismatch, CONFLICT otherwise); the partner, staff and backend callers may ask hypothetically. Withdrawing from a class that did not go ahead is quoted as non-delivery. room_paise and already_refunded_paise are returned too.';


-- ═══════════════════════════════════════════════════════════════════════
--  8. THE LEARNER'S QUOTE, AS THE MONEY PATH WILL PAY IT
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.learner_refund_quote(p_order_id uuid, p_situation text)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_why_not text;
  v_quote   json;
begin
  v_why_not := public.refund_situation_mismatch(p_order_id, p_situation);
  if v_why_not is not null then
    return json_build_object('holds', false, 'why_not', v_why_not, 'situation', p_situation);
  end if;

  v_quote := public.compute_refund(p_order_id, p_situation);

  -- The same lift `quoteRefund` applies in the app while refund tiers are
  -- off: a tier answer becomes the most generous terms, which is what is
  -- still owed. Read for the caller, as the app reads it, so the amount
  -- paid is the amount the learner was shown.
  if coalesce((v_quote->>'tier_consulted')::boolean, false)
     and not coalesce(public.flag_on_for_me('enableRefundPolicies'), false) then
    v_quote := (v_quote::jsonb || jsonb_build_object(
      'refund_paise', coalesce((v_quote->>'room_paise')::integer, 0),
      'refund_bps', 10000,
      'tier_consulted', false,
      'tier', null,
      'band', null,
      'basis', 'this withdrawal is refunded in full'))::json;
  end if;

  return (v_quote::jsonb || jsonb_build_object('holds', true))::json;
end;
$$;

comment on function public.learner_refund_quote(uuid, text) is
  '264. {holds:false, why_not} when the situation is not true for the order; otherwise compute_refund''s answer with the enableRefundPolicies-off lift the app applies, plus holds:true. The amount the learner''s money path pays. Private.';

revoke all on function public.learner_refund_quote(uuid, text) from public, anon, authenticated;
-- No grant: only security-definer functions call it, as their owner.


-- ═══════════════════════════════════════════════════════════════════════
--  9. ONE KEY PER ORDER, PER REASON CODE, PER ATTEMPT
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.learner_refund_key(p_order_id uuid, p_code text)
returns text
language sql stable security definer set search_path = public
as $$
  -- The attempt moves on only when an earlier keyed refund FAILED at the
  -- gateway for good (138: exhausted), which released its reservation for
  -- a genuinely new decision. Anything pending or paid is the same refund.
  select 'learner:' || p_code || ':' || (1 + count(*))::text
    from public.refunds r
   where r.order_id = p_order_id
     and r.status = 'failed'
     and left(coalesce(r.intent_key, ''), length('learner:' || p_code || ':'))
         = 'learner:' || p_code || ':';
$$;

comment on function public.learner_refund_key(uuid, text) is
  '264. learner:<reason code>:<attempt>, the intent key of a learner''s own refund. The attempt is 1 + the number of keyed refunds of that code on the order that failed terminally. Private.';

revoke all on function public.learner_refund_key(uuid, text) from public, anon, authenticated;
-- No grant: only security-definer functions call it, as their owner.


-- ═══════════════════════════════════════════════════════════════════════
--  10. THE LEARNER'S REFUND: SAY WHAT HAPPENED, THE SERVER DOES THE REST
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.request_refund_for_situation(
  p_order_id  uuid,
  p_situation text,
  p_reason    text default null
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_order     public.payment_orders%rowtype;
  v_session   public.sessions%rowtype;
  v_existing  public.refunds%rowtype;
  v_quote     json;
  v_result    json;
  v_code      text;
  v_key       text;
  v_due       integer;
  v_reason    text;
  v_note      text;
  v_seat      boolean := false;
  v_upcoming  boolean;
begin
  if v_uid is null then
    raise exception 'FORBIDDEN: a refund for what happened to a class is asked for by its learner or the person who paid';
  end if;
  if p_situation is null or p_situation not in (
       'mentor_cancelled','pool_not_filled','mentor_no_show','not_held','platform_cancelled',
       'schedule_postponed','partial_delivery','learner_withdrawal','learner_no_show') then
    raise exception 'VALIDATION_FAILED: unknown refund situation %', coalesce(p_situation, 'null');
  end if;

  -- The order's row lock, the one the primitive, the sweep and the webhook
  -- take: a second submit waits here, and then sees the first one's refund.
  select * into v_order from public.payment_orders where id = p_order_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such order';
  end if;
  if v_uid is distinct from v_order.learner_id
     and v_uid is distinct from coalesce(v_order.payer_user_id, v_order.learner_id) then
    raise exception 'FORBIDDEN';
  end if;

  select * into v_session from public.sessions where id = v_order.session_id;
  v_upcoming := v_session.id is not null
                and v_session.status in ('scheduled','confirmed')
                and not public.class_did_not_happen(v_session.id);

  -- The reason code the policy files this under, decided the way
  -- compute_refund decides it, so the key can be found before pricing.
  v_code := case
    when p_situation = 'partial_delivery' then 'partial_delivery'
    when p_situation in ('learner_withdrawal','learner_no_show') then
      case when public.class_did_not_happen(v_order.session_id)
           then 'non_delivery' else 'policy_withdrawal' end
    else 'non_delivery' end;

  -- 264 (4): the same request again is the same refund.
  v_key := public.learner_refund_key(p_order_id, v_code);
  select * into v_existing from public.refunds r
   where r.order_id = p_order_id and r.intent_key = v_key;
  if found then
    select cn.note_number into v_note from public.credit_notes cn
     where cn.refund_id = v_existing.id limit 1;
    return json_build_object(
      'refund_id', v_existing.id, 'amount_paise', v_existing.amount_paise,
      'credit_note', v_note, 'reason_code', v_existing.reason_code,
      'reason', v_existing.reason, 'payee_user_id', v_existing.payee_user_id,
      'situation', p_situation, 'intent_key', v_key,
      'seat_released', false, 'duplicate', true);
  end if;

  if v_order.status not in ('paid_held','partially_refunded') then
    raise exception 'CONFLICT: only held funds can be refunded';
  end if;

  -- 264 (3): only what is true, at the amount the policy computes.
  v_quote := public.learner_refund_quote(p_order_id, p_situation);
  if not coalesce((v_quote->>'holds')::boolean, false) then
    raise exception 'CONFLICT: %', coalesce(v_quote->>'why_not', 'that is not what happened to this class');
  end if;
  if (v_quote->>'reason_code') is distinct from v_code then
    raise exception 'CONFLICT: this refund could not be classified, so nothing was changed';
  end if;
  v_due := greatest(0, coalesce((v_quote->>'refund_paise')::integer, 0));

  -- 263: the learner or payer may leave without explaining.
  v_reason := p_reason;
  if length(btrim(coalesce(p_reason, ''))) < 3 then
    v_reason := case v_code
      when 'policy_withdrawal' then 'Withdrawn from the class'
      when 'non_delivery'      then 'Refund requested: the class did not go ahead as booked'
      when 'partial_delivery'  then 'Refund requested: part of the class was not delivered'
    end;
  end if;

  if v_due > 0 then
    v_result := public.queue_refund_intent_internal(
      p_order_id, v_due, v_reason, v_code, v_uid, v_key);
  end if;

  -- 264 (5): withdrawing gives up the seat, whatever comes back. Every
  -- seat this order paid for: a parent's order can cover several.
  if p_situation = 'learner_withdrawal' and v_upcoming then
    update public.session_participants sp
       set seat_status = 'released', response = 'withdrawn', responded_at = now()
     where sp.session_id = v_session.id
       and sp.seat_status <> 'released'
       and (sp.user_id = v_order.learner_id
            or sp.user_id in (select b.user_id from public.order_beneficiaries b
                               where b.order_id = p_order_id));
    v_seat := found;
  end if;

  if v_due = 0 and not v_seat then
    -- Withdrawn already, with nothing to pay: the same answer again.
    if p_situation = 'learner_withdrawal' and v_upcoming and exists (
         select 1 from public.session_participants sp
          where sp.session_id = v_session.id
            and sp.user_id = v_order.learner_id
            and sp.seat_status = 'released') then
      return json_build_object(
        'refund_id', null, 'amount_paise', 0, 'credit_note', null,
        'reason_code', v_code, 'reason', v_reason, 'situation', p_situation,
        'basis', v_quote->>'basis', 'seat_released', false,
        'already_withdrawn', true, 'duplicate', true);
    end if;

    if p_situation = 'learner_withdrawal' then
      raise exception 'CONFLICT: no refund is due, and there is no seat to give up: %',
        coalesce(v_quote->>'basis', 'nothing is owed');
    end if;
    raise exception 'CONFLICT: no refund is due: %', coalesce(v_quote->>'basis', 'nothing is owed');
  end if;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid,
          case when v_uid = v_order.learner_id then 'learner' else 'payer' end,
          'refund.requested_for_situation', 'payment_order', p_order_id::text, v_reason,
          jsonb_build_object(
            'situation', p_situation, 'reason_code', v_code, 'refund_paise', v_due,
            'refund_id', v_result->>'refund_id',
            'intent_key', case when v_due > 0 then v_key end,
            'seat_released', v_seat, 'basis', v_quote->>'basis'));

  if v_result is not null then
    return (v_result::jsonb || jsonb_build_object(
      'reason', v_reason, 'situation', p_situation, 'basis', v_quote->>'basis',
      'intent_key', v_key, 'seat_released', v_seat))::json;
  end if;

  return json_build_object(
    'refund_id', null, 'amount_paise', 0, 'credit_note', null,
    'reason_code', v_code, 'reason', v_reason, 'situation', p_situation,
    'basis', v_quote->>'basis', 'seat_released', v_seat, 'duplicate', false);
end;
$$;

comment on function public.request_refund_for_situation(uuid, text, text) is
  '264. The learner''s or payer''s refund. The caller says what happened; the server checks it is true, computes the amount and reason code (less anything already refunded or pending), keys the intent learner:<code>:<attempt> so a repeat is the same refund, locks the order first, and on a withdrawal from a class not yet begun releases the seat whatever comes back, including nothing. Audited as refund.requested_for_situation.';

revoke all on function public.request_refund_for_situation(uuid, text, text) from public, anon;
grant execute on function public.request_refund_for_situation(uuid, text, text) to authenticated, service_role;


-- ═══════════════════════════════════════════════════════════════════════
--  11. request_refund: 263's body; the learner or payer only ever gets
--      the policy's amount for what is true; staff keep their discretion
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.request_refund(
  p_order_id uuid,
  p_amount_paise integer,
  p_reason text,
  p_reason_code text default null
)
returns json
language plpgsql security definer set search_path=public as $$
declare
  v_uid        uuid := auth.uid();
  v_order      public.payment_orders%rowtype;
  v_existing   public.refunds%rowtype;
  v_result     json;
  v_quote      json;
  v_candidates text[];
  v_candidate  text;
  v_key        text;
  v_note       text;
  v_offer      integer;
  v_basis      text;
  v_why_not    text;
begin
  select * into v_order from public.payment_orders where id=p_order_id;
  if not found then raise exception 'NOT_FOUND: no such order'; end if;
  if v_order.learner_id<>v_uid
     and coalesce(v_order.payer_user_id,v_order.learner_id)<>v_uid
     and not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  -- 264 (3): the order's own learner or payer is refunded what the policy
  -- computes for what happened, and nothing else. Whoever else they are.
  if v_uid is not null
     and (v_uid = v_order.learner_id
          or v_uid = coalesce(v_order.payer_user_id, v_order.learner_id)) then

    if p_reason_code is null
       or p_reason_code not in ('policy_withdrawal','non_delivery','partial_delivery') then
      raise exception 'FORBIDDEN: only staff refund at their discretion; your refund is what the policy computes for what happened to the class';
    end if;
    if p_amount_paise is null or p_amount_paise <= 0 then
      raise exception 'VALIDATION_FAILED: refund must be greater than zero';
    end if;

    select * into v_order from public.payment_orders where id = p_order_id for update;

    -- The same request again is the same refund.
    v_key := public.learner_refund_key(p_order_id, p_reason_code);
    select * into v_existing from public.refunds r
     where r.order_id = p_order_id and r.intent_key = v_key;
    if found then
      select cn.note_number into v_note from public.credit_notes cn
       where cn.refund_id = v_existing.id limit 1;
      return json_build_object(
        'refund_id', v_existing.id, 'amount_paise', v_existing.amount_paise,
        'credit_note', v_note, 'reason_code', v_existing.reason_code,
        'reason', v_existing.reason, 'payee_user_id', v_existing.payee_user_id,
        'intent_key', v_key, 'duplicate', true);
    end if;

    if v_order.status not in ('paid_held','partially_refunded') then
      raise exception 'CONFLICT: only held funds can be refunded';
    end if;

    -- Which situations can be filed under this code. learner_withdrawal
    -- appears under non_delivery because leaving a class that did not go
    -- ahead is quoted as non-delivery.
    v_candidates := case p_reason_code
      when 'policy_withdrawal' then array['learner_withdrawal','learner_no_show']
      when 'non_delivery'      then array['mentor_cancelled','schedule_postponed','learner_withdrawal']
      else                          array['partial_delivery']
    end;

    foreach v_candidate in array v_candidates loop
      v_quote := public.learner_refund_quote(p_order_id, v_candidate);
      if coalesce((v_quote->>'holds')::boolean, false) then
        if v_quote->>'reason_code' = p_reason_code then
          if (v_quote->>'refund_paise')::integer = p_amount_paise then
            return public.request_refund_for_situation(p_order_id, v_candidate, p_reason);
          end if;
          if v_offer is null then
            v_offer := (v_quote->>'refund_paise')::integer;
            v_basis := v_quote->>'basis';
          end if;
        end if;
      elsif v_why_not is null then
        v_why_not := v_quote->>'why_not';
      end if;
    end loop;

    if v_offer is not null then
      raise exception 'CONFLICT: a learner''s refund is set by the policy, not chosen: % paise is due here (%), not % paise',
        v_offer, coalesce(v_basis, 'the policy'), p_amount_paise;
    end if;
    raise exception 'CONFLICT: %', coalesce(v_why_not, 'that is not what happened to this class');
  end if;

  -- Staff, and backend callers with no JWT: discretion, unchanged from 263.
  -- The reason is required (REASON_REQUIRED in the primitive) and the
  -- primitive writes the refund.queued audit row with it (rule 6).
  if v_order.status not in ('paid_held','partially_refunded') then
    raise exception 'CONFLICT: only held funds can be refunded';
  end if;

  v_result := public.queue_refund_intent_internal(
    p_order_id,p_amount_paise,p_reason,coalesce(p_reason_code,'admin_discretion'),v_uid,null
  );

  -- The text actually stored, so the gateway is told the same words.
  return (v_result::jsonb || jsonb_build_object('reason', p_reason))::json;
end;
$$;

comment on function public.request_refund(uuid, integer, text, text) is
  '264. Manual refund. The order''s learner or payer may only ask under policy_withdrawal, non_delivery or partial_delivery (FORBIDDEN otherwise), for exactly the amount the policy computes for a situation that is true for that code (CONFLICT otherwise); a matching request is request_refund_for_situation, keyed, so a repeat is the same refund. Staff who are not a party, and backend callers, keep their discretion with a reason, as in 263.';


-- ═══════════════════════════════════════════════════════════════════════
--  Flags the proofs switch, as they stood before. Compared at the end.
-- ═══════════════════════════════════════════════════════════════════════
create temp table m264_flags_before as
select f.key, f.rollout, f.enabled, f.learner_enabled, f.mentor_enabled, f.anonymous_enabled
  from public.feature_flags f;


-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 1 · THE YEAR, THE BODIES, THE GRANTS, AND EVERY FUNCTION CALLED
--            no fixture, never skipped
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_missing uuid := gen_random_uuid();
  v_case    record;
  v_got     text;
  v_def     text;
  v_sig     text;
  v_res     json;
  v_tz      text := current_setting('timezone');
  v_zone    text;
begin
  -- No caller: whatever an earlier statement left in the claims.
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  -- The Indian year, at the boundary and around it.
  for v_case in
    select * from (values
      (timestamptz '2027-03-31 18:29:59+00',    '2026-27'),
      (timestamptz '2027-03-31 18:30:00+00',    '2027-28'),
      (timestamptz '2027-03-31 19:00:00+00',    '2027-28'),
      (timestamptz '2026-03-31 23:59:59+05:30', '2025-26'),
      (timestamptz '2026-04-01 00:00:00+05:30', '2026-27'),
      (timestamptz '2026-10-09 12:00:00+00',    '2026-27'),
      (timestamptz '2099-12-31 20:00:00+00',    '2099-00')
    ) as t(at_instant, fy)
  loop
    v_got := public.indian_financial_year_at(v_case.at_instant);
    if v_got is distinct from v_case.fy then
      raise exception '264: indian_financial_year_at(%) gave % - expected %', v_case.at_instant, v_got, v_case.fy;
    end if;
  end loop;

  -- The defect, stated as arithmetic: 00:30 IST on 1 April, read on the
  -- UTC calendar, is the year that has just ended.
  if public.financial_year_of((timestamptz '2027-03-31 19:00:00+00' at time zone 'UTC')::date) <> '2026-27'
     or public.indian_financial_year_at(timestamptz '2027-03-31 19:00:00+00') <> '2027-28' then
    raise exception '264: the IST boundary is not where this header says it is';
  end if;

  -- Whatever the session's time zone, the same year. Two zones every
  -- build of Postgres carries (PGlite included), so this never skips.
  begin
    foreach v_zone in array array['UTC', 'Asia/Kolkata'] loop
      perform set_config('timezone', v_zone, true);
      if public.indian_financial_year_at(timestamptz '2027-03-31 18:30:00+00') <> '2027-28'
         or public.indian_financial_year_at(timestamptz '2027-03-31 18:29:59+00') <> '2026-27' then
        raise exception '264: the year moved with the session time zone %', v_zone;
      end if;
    end loop;
    raise exception 'tz-264-probe-rollback';
  exception when others then
    if sqlerrm not like 'tz-264-probe-rollback%' then raise; end if;
  end;
  if current_setting('timezone') is distinct from v_tz then
    raise exception '264: the time-zone probe left the session time zone changed';
  end if;

  -- The live bodies.
  v_def := pg_get_functiondef('public.issue_invoice(uuid)'::regprocedure);
  if position('indian_financial_year_at(' in v_def) = 0 then
    raise exception '264: issue_invoice does not take its year from indian_financial_year_at';
  end if;
  if position('tax_on_invoices_in_force(' in v_def) = 0 then
    raise exception '264: issue_invoice does not read the tax switch';
  end if;
  if v_def ~* '\mcurrent_date\M' then
    raise exception '264: issue_invoice still reads the session calendar';
  end if;
  if position('document_number(' in v_def) = 0 or position('''MP/' in v_def) > 0 then
    raise exception '264: issue_invoice lost 263''s document_number';
  end if;

  v_def := pg_get_functiondef('public.queue_refund_intent_internal(uuid,integer,text,text,uuid,text)'::regprocedure);
  if position('tax_rate_bps is null' in v_def) = 0 or position('document_number(' in v_def) = 0 then
    raise exception '264: queue_refund_intent_internal does not follow its invoice''s tax';
  end if;

  v_def := pg_get_functiondef('public.compute_refund(uuid,text)'::regprocedure);
  if position('refund_situation_mismatch(' in v_def) = 0
     or position('order_refund_position(' in v_def) = 0
     or position('caller_may_touch_order(' in v_def) = 0 then
    raise exception '264: compute_refund does not check the situation, the refunds already made and the caller';
  end if;

  v_def := pg_get_functiondef('public.request_refund(uuid,integer,text,text)'::regprocedure);
  if position('learner_refund_quote(' in v_def) = 0
     or position('request_refund_for_situation(' in v_def) = 0
     or position('learner_refund_key(' in v_def) = 0 then
    raise exception '264: request_refund does not hold the learner to the policy';
  end if;

  -- Grants: private helpers are nobody's but the definers'.
  foreach v_sig in array array[
    'public.tax_on_invoices_in_force()',
    'public.indian_financial_year_at(timestamp with time zone)',
    'public.order_refund_position(uuid)',
    'public.class_did_not_happen(uuid)',
    'public.refund_situation_mismatch(uuid,text)',
    'public.learner_refund_quote(uuid,text)',
    'public.learner_refund_key(uuid,text)'
  ] loop
    if has_function_privilege('anon', v_sig, 'execute')
       or has_function_privilege('authenticated', v_sig, 'execute') then
      raise exception '264: a client role can execute %', v_sig;
    end if;
  end loop;
  if has_function_privilege('anon', 'public.request_refund_for_situation(uuid,text,text)', 'execute') then
    raise exception '264: an anonymous caller can ask for a refund';
  end if;
  if not has_function_privilege('authenticated', 'public.request_refund_for_situation(uuid,text,text)', 'execute') then
    raise exception '264: a signed-in learner cannot ask for their own refund';
  end if;

  -- Every function this file defines, CALLED (207's lesson).
  if public.tax_on_invoices_in_force() is null then
    raise exception '264: tax_on_invoices_in_force answered null';
  end if;
  if public.learner_refund_key(v_missing, 'policy_withdrawal') <> 'learner:policy_withdrawal:1' then
    raise exception '264: learner_refund_key is wrong for an order with no refunds';
  end if;
  if public.refund_situation_mismatch(v_missing, 'learner_withdrawal') is null then
    raise exception '264: refund_situation_mismatch accepted an order that does not exist';
  end if;
  if public.class_did_not_happen(v_missing) is distinct from false
     or public.class_did_not_happen(null) is distinct from false then
    raise exception '264: class_did_not_happen is not false for a class that does not exist';
  end if;
  v_res := public.learner_refund_quote(v_missing, 'mentor_cancelled');
  if (v_res->>'holds')::boolean is not false then
    raise exception '264: learner_refund_quote held for an order that does not exist - %', v_res;
  end if;

  begin
    perform public.order_refund_position(v_missing);
    raise exception '264: order_refund_position should have raised NOT_FOUND';
  exception when others then
    if sqlerrm not like 'NOT_FOUND%' then
      raise exception '264: order_refund_position is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
  begin
    perform public.compute_refund(v_missing, 'learner_withdrawal');
    raise exception '264: compute_refund should have raised NOT_FOUND';
  exception when others then
    if sqlerrm not like 'NOT_FOUND%' then
      raise exception '264: compute_refund is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
  begin
    perform public.issue_invoice(v_missing);
    raise exception '264: issue_invoice should have raised NOT_FOUND';
  exception when others then
    if sqlerrm not like 'NOT_FOUND%' then
      raise exception '264: issue_invoice is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
  begin
    perform public.queue_refund_intent_internal(v_missing, 100, '264 probe reason', 'admin_discretion', null, null);
    raise exception '264: queue_refund_intent_internal should have raised NOT_FOUND';
  exception when others then
    if sqlerrm not like 'NOT_FOUND%' then
      raise exception '264: queue_refund_intent_internal is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
  begin
    perform public.request_refund(v_missing, 100, '264 probe reason', null);
    raise exception '264: request_refund should have raised NOT_FOUND';
  exception when others then
    if sqlerrm not like 'NOT_FOUND%' then
      raise exception '264: request_refund is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
  -- With no JWT nobody is asking, so it is refused before anything is read.
  begin
    perform public.request_refund_for_situation(v_missing, 'learner_withdrawal', null);
    raise exception '264: request_refund_for_situation ran with no caller';
  exception when others then
    if sqlerrm not like 'FORBIDDEN%' then
      raise exception '264: request_refund_for_situation is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;

  raise notice '264: the Indian year turns at 18:30 UTC on 31 March whatever the session time zone; issue_invoice reads it and the tax switch; private helpers are not client-callable; every function answered';
end $$;


-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 2 · INVOICES: NO GST WHILE OFF, EXACT GST WHILE ON — rolled back
--
--  Session-less orders (186 lets them through), so nothing here depends on
--  a class being creatable. The tax switch and its ancestors are set inside
--  the block; the series row for this Indian year and tax_identity's GSTIN
--  are advanced/filled and undone with everything else.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_learner  uuid := gen_random_uuid();
  v_partner  uuid := gen_random_uuid();
  v_o_off    uuid := gen_random_uuid();
  v_o_on     uuid := gen_random_uuid();
  v_stage    text := 'arrange';
  v_fy       text;
  v_last     int;
  v_rate     public.tax_rates%rowtype;
  v_gstin    text;
  v_inv      public.invoices%rowtype;
  v_cn       public.credit_notes%rowtype;
  v_res      json;
  v_key      text;
  v_parent   text;
  v_depth    int;
  v_bps      int;
begin
  begin
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);

    if not exists (select 1 from public.feature_flags f where f.key = 'enableTaxOnInvoices') then
      raise exception 'tax-264-probe-skip: there is no enableTaxOnInvoices flag to switch';
    end if;

    insert into auth.users (id) values (v_learner), (v_partner);
    insert into public.profiles (id, full_name) values
      (v_learner, '264 probe learner'), (v_partner, '264 probe partner')
      on conflict (id) do update set full_name = excluded.full_name;

    insert into public.payment_orders
      (id, session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway,
       amount_paise, platform_fee_paise, mentor_amount_paise, status, paid_at)
    values
      (v_o_off, null, v_learner, v_learner, v_partner,
       'order_264off' || replace(v_o_off::text, '-', ''), 'razorpay', 99900, 0, 99900, 'paid_held', now()),
      (v_o_on, null, v_learner, v_learner, v_partner,
       'order_264on' || replace(v_o_on::text, '-', ''), 'razorpay', 99900, 0, 99900, 'paid_held', now());

    update public.tax_identity set gstin = coalesce(gstin, '29AAAAA0000A1Z5') where id;
    select t.gstin into v_gstin from public.tax_identity t where t.id;

    -- The switch OFF, every ancestor ON: only the switch decides.
    v_key := 'enableTaxOnInvoices';
    v_depth := 0;
    loop
      select f.parent_key into v_parent from public.feature_flags f where f.key = v_key;
      v_parent := nullif(btrim(coalesce(v_parent, '')), '');
      exit when v_parent is null or v_depth > 10;
      update public.feature_flags set rollout = 'all' where key = v_parent;
      v_key := v_parent;
      v_depth := v_depth + 1;
    end loop;
    update public.feature_flags set rollout = 'none' where key = 'enableTaxOnInvoices';

    v_fy := public.indian_financial_year_at(now());
    v_last := coalesce((select s.last_number from public.invoice_series s where s.financial_year = v_fy), 0);

    -- ── tax OFF ──
    v_stage := 'tax off';
    if public.tax_on_invoices_in_force() then
      raise exception '264: the tax switch reads on while its row says rollout none';
    end if;
    v_res := public.issue_invoice(v_o_off);
    select * into v_inv from public.invoices i where i.order_id = v_o_off;
    if (v_res->>'created')::boolean is not true or (v_res->>'tax_applied')::boolean is not false then
      raise exception '264: an invoice issued with tax off says - %', v_res;
    end if;
    if v_inv.tax_rate_bps is not null or v_inv.tax_amount_paise is not null
       or v_inv.sac_code is not null or v_inv.gstin is not null
       or v_inv.taxable_value_paise <> 99900 or v_inv.amount_paise <> 99900 then
      raise exception '264: with tax off a fresh invoice still carries tax - %', row_to_json(v_inv);
    end if;
    if v_res->>'tax_rate_bps' is not null or v_res->>'tax_amount_paise' is not null then
      raise exception '264: issue_invoice reported a tax it did not store - %', v_res;
    end if;
    if v_inv.financial_year <> v_fy or v_inv.number <> v_last + 1
       or v_inv.invoice_number is distinct from public.document_number('invoice', v_fy, v_last + 1) then
      raise exception '264: the untaxed invoice is not numbered in the Indian year''s series - % % %',
        v_inv.financial_year, v_inv.number, v_inv.invoice_number;
    end if;
    v_res := public.issue_invoice(v_o_off);
    if (v_res->>'created')::boolean is not false or (v_res->>'invoice_id')::uuid <> v_inv.id then
      raise exception '264: a repeated untaxed issue was not idempotent - %', v_res;
    end if;

    -- Its credit note follows it: no tax reversed, the whole amount is value.
    v_res := public.queue_refund_intent_internal(v_o_off, 10000, '264 probe: refund on an untaxed invoice',
                                                 'admin_discretion', null, '264-probe-untaxed-note');
    select * into v_cn from public.credit_notes c where c.refund_id = (v_res->>'refund_id')::uuid;
    if v_cn.id is null or v_cn.tax_rate_bps is not null or v_cn.tax_amount_paise is not null
       or v_cn.taxable_value_paise <> 10000 or v_cn.amount_paise <> 10000
       or (v_res->>'tax_reversed_paise')::int <> 0
       or v_cn.note_number is distinct from public.document_number('credit_note', v_inv.financial_year, v_cn.number) then
      raise exception '264: the credit note on an untaxed invoice reverses tax - % %', row_to_json(v_cn), v_res;
    end if;

    -- ── tax ON ──
    v_stage := 'tax on';
    update public.feature_flags set rollout = 'all' where key = 'enableTaxOnInvoices';
    if not public.tax_on_invoices_in_force() then
      raise exception '264: the tax switch reads off with it and every ancestor at rollout all';
    end if;
    select * into v_rate from public.current_tax_rate('gst', (now() at time zone 'Asia/Kolkata')::date);
    v_bps := coalesce(v_rate.rate_bps, 0);

    v_res := public.issue_invoice(v_o_on);
    select * into v_inv from public.invoices i where i.order_id = v_o_on;
    if (v_res->>'tax_applied')::boolean is not true then
      raise exception '264: an invoice issued with tax on says it was not taxed - %', v_res;
    end if;
    if v_inv.tax_rate_bps is distinct from v_bps
       or v_inv.taxable_value_paise <> (99900::bigint * 10000) / (10000 + v_bps)
       or v_inv.taxable_value_paise + v_inv.tax_amount_paise <> 99900
       or v_inv.sac_code is distinct from v_rate.code
       or v_inv.gstin is distinct from v_gstin
       or v_inv.number <> v_last + 2 or v_inv.financial_year <> v_fy then
      raise exception '264: with tax on the invoice is not taxed exactly - %', row_to_json(v_inv);
    end if;

    v_res := public.queue_refund_intent_internal(v_o_on, 20000, '264 probe: refund on a taxed invoice',
                                                 'admin_discretion', null, '264-probe-taxed-note');
    select * into v_cn from public.credit_notes c where c.refund_id = (v_res->>'refund_id')::uuid;
    if v_cn.tax_rate_bps is distinct from v_bps
       or v_cn.taxable_value_paise <> (20000::bigint * 10000) / (10000 + v_bps)
       or v_cn.taxable_value_paise + v_cn.tax_amount_paise <> 20000
       or (v_res->>'tax_reversed_paise')::int <> v_cn.tax_amount_paise then
      raise exception '264: the credit note on a taxed invoice is not proportional - %', row_to_json(v_cn);
    end if;

    -- ── a parent off turns the child off ──
    v_stage := 'parent';
    select nullif(btrim(coalesce(f.parent_key, '')), '') into v_parent
      from public.feature_flags f where f.key = 'enableTaxOnInvoices';
    if v_parent is not null then
      update public.feature_flags set rollout = 'none' where key = v_parent;
      if public.tax_on_invoices_in_force() then
        raise exception '264: tax reads on while its parent % is off', v_parent;
      end if;
    end if;

    raise exception 'tax-264-probe-rollback';
  exception when others then
    if sqlerrm like 'tax-264-probe-rollback%' then
      raise notice '264: invoices carry no GST, SAC or GSTIN while tax is off and an exact split while on, credit notes follow their invoice, numbered in the Indian year - all rolled back';
    elsif sqlerrm like 'tax-264-probe-skip%' then
      raise notice '264: tax probe SKIPPED - %', sqlerrm;
    elsif v_stage = 'arrange' then
      raise notice '264: tax probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    elsif sqlerrm like '264:%' then
      raise;
    else
      raise exception '264: the invoice path failed at %: % (%)', v_stage, sqlerrm, sqlstate;
    end if;
  end;

  if exists (select 1 from public.payment_orders o where o.id in (v_o_off, v_o_on))
     or exists (select 1 from public.audit_log a where a.entity_id in (v_o_off::text, v_o_on::text)) then
    raise exception '264: the tax probe left rows behind - the rollback did not take';
  end if;
end $$;


-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 3 · REFUNDS FOLLOW WHAT HAPPENED, ONCE — rolled back
--
--  Its own learners, partners (one per class, so commitment limits never
--  bite), stranger and staff; its own classes and orders, paid an hour ago
--  while every class was still ahead. Classes are moved to their states by
--  the owner, which 256 permits and the 015 state machine checks.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_learner  uuid := gen_random_uuid();
  v_learner2 uuid := gen_random_uuid();
  v_stranger uuid := gen_random_uuid();
  v_granter  uuid := gen_random_uuid();
  v_admin    uuid := gen_random_uuid();
  v_p1       uuid := gen_random_uuid();
  v_p2       uuid := gen_random_uuid();
  v_p3       uuid := gen_random_uuid();
  v_p4       uuid := gen_random_uuid();
  v_p5       uuid := gen_random_uuid();
  v_s_part   uuid := gen_random_uuid();   -- 72 hours ahead, sold under a tier that returns part
  v_s_zero   uuid := gen_random_uuid();   -- 72 hours ahead, sold under a tier that returns nothing
  v_s_done   uuid := gen_random_uuid();   -- ran, and the learner was there
  v_s_moved  uuid := gen_random_uuid();   -- moved by its partner after the learner paid
  v_s_lapsed uuid := gen_random_uuid();   -- its slot passed and it was never opened (161)
  v_o_part   uuid := gen_random_uuid();
  v_o_lift   uuid := gen_random_uuid();   -- learner2, same class, for the tiers-off lift
  v_o_zero   uuid := gen_random_uuid();
  v_o_done   uuid := gen_random_uuid();
  v_o_moved  uuid := gen_random_uuid();
  v_o_lapsed uuid := gen_random_uuid();
  v_track    text;
  v_stage    text := 'arrange';
  v_part_tier text;
  v_zero_tier text;
  v_pol      public.refund_policies%rowtype;
  v_tier     text;
  v_bps      int;
  v_part_due int;
  v_staff    boolean;
  v_staff_error text;
  v_res      json;
  v_res2     json;
  v_q        json;
  v_sit      text;
  v_code     text;
  v_ref      public.refunds%rowtype;
  v_n        int;
  v_sum      bigint;
begin
  begin
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);

    select v.key into v_track from public.verticals v
     where v.enabled and v.key <> 'general' order by v.key limit 1;
    if v_track is null then
      raise exception 'refund-264-probe-skip: no enabled track to hold a class';
    end if;

    -- A tier whose band at exactly 72 hours returns part, and one that
    -- returns nothing, read from the policies in force rather than assumed.
    foreach v_tier in array array['standard', 'flexible', 'strict'] loop
      select * into v_pol from public.current_refund_policy(v_tier);
      continue when v_pol.id is null;
      v_bps := case when 72 >= v_pol.far_hours then v_pol.refund_bps_far
                    when 72 >= v_pol.near_hours then v_pol.refund_bps_mid
                    else v_pol.refund_bps_near end;
      if v_part_tier is null and v_bps > 0 and v_bps < 10000 then
        v_part_tier := v_tier;
        v_part_due := ((100000::bigint * v_bps) / 10000)::int;
      end if;
      if v_zero_tier is null and v_bps = 0 then
        v_zero_tier := v_tier;
      end if;
    end loop;
    if v_part_tier is null or v_zero_tier is null then
      raise exception 'refund-264-probe-skip: no tier returns part (%) or nothing (%) at 72 hours', v_part_tier, v_zero_tier;
    end if;

    insert into auth.users (id) values
      (v_learner), (v_learner2), (v_stranger), (v_granter), (v_admin),
      (v_p1), (v_p2), (v_p3), (v_p4), (v_p5);
    insert into public.profiles (id, full_name) values
      (v_learner, '264 probe learner'), (v_learner2, '264 probe learner two'),
      (v_stranger, '264 probe stranger'),
      (v_p1, '264 probe partner one'), (v_p2, '264 probe partner two'),
      (v_p3, '264 probe partner three'), (v_p4, '264 probe partner four'),
      (v_p5, '264 probe partner five')
      on conflict (id) do update set full_name = excluded.full_name;
    insert into public.role_memberships (user_id, role, status) values
      (v_learner, 'learner', 'active'), (v_learner2, 'learner', 'active'),
      (v_stranger, 'learner', 'active'),
      (v_p1, 'mentor', 'active'), (v_p2, 'mentor', 'active'),
      (v_p3, 'mentor', 'active'), (v_p4, 'mentor', 'active'), (v_p5, 'mentor', 'active')
      on conflict (user_id, role) do update set status = 'active';
    insert into public.mentor_profiles (user_id, verified_title) values
      (v_p1, '264 probe qualifier'), (v_p2, '264 probe qualifier'),
      (v_p3, '264 probe qualifier'), (v_p4, '264 probe qualifier'), (v_p5, '264 probe qualifier');
    insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class) values
      (v_p1, v_track, '264 probe qualifier', 'document'), (v_p2, v_track, '264 probe qualifier', 'document'),
      (v_p3, v_track, '264 probe qualifier', 'document'), (v_p4, v_track, '264 probe qualifier', 'document'),
      (v_p5, v_track, '264 probe qualifier', 'document');

    -- Staff the way 005's trigger demands, in its own savepoint (as 263):
    -- a database that refuses it loses only the staff assertions.
    begin
      insert into public.admin_email_domains (domain, note)
        values ('refund264-probe.invalid', '264 proof, rolled back') on conflict (domain) do nothing;
      insert into public.profiles (id, full_name, email, is_internal) values
        (v_granter, '264 probe granter', 'granter@refund264-probe.invalid', true),
        (v_admin,   '264 probe admin',   'admin@refund264-probe.invalid',   true)
        on conflict (id) do update
          set full_name = excluded.full_name, email = excluded.email, is_internal = true;
      insert into public.role_memberships (user_id, role, status, granted_by)
        values (v_admin, 'admin', 'active', v_granter)
        on conflict (user_id, role) do update set status = 'active', granted_by = excluded.granted_by;
      insert into public.admin_profiles (user_id, granted_by, scopes)
        values (v_admin, v_granter, array['finance']::text[])
        on conflict (user_id) do update set scopes = array['finance']::text[], granted_by = excluded.granted_by;
    exception when others then
      v_staff_error := sqlerrm;
    end;

    insert into public.sessions
      (id, mentor_id, title, vertical_key, price_paise, mode, language,
       scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
    values
      (v_s_part,  v_p1, '264 probe class, part back',    v_track, 100000, 'video', 'en',
       now() + interval '72 hours', 60, 'Asia/Kolkata', 1, 10, 'scheduled'),
      (v_s_zero,  v_p2, '264 probe class, nothing back', v_track, 100000, 'video', 'en',
       now() + interval '72 hours', 60, 'Asia/Kolkata', 1, 10, 'scheduled'),
      (v_s_done,  v_p3, '264 probe class that ran',      v_track, 100000, 'video', 'en',
       now() + interval '1 day',    60, 'Asia/Kolkata', 1, 10, 'scheduled'),
      (v_s_moved, v_p4, '264 probe class that moved',    v_track, 100000, 'video', 'en',
       now() + interval '10 days',  60, 'Asia/Kolkata', 1, 10, 'scheduled'),
      (v_s_lapsed, v_p5, '264 probe class never opened', v_track, 100000, 'video', 'en',
       now() + interval '2 days',   60, 'Asia/Kolkata', 1, 10, 'scheduled');

    insert into public.session_participants (session_id, user_id, seat_status) values
      (v_s_part, v_learner, 'confirmed'), (v_s_part, v_learner2, 'confirmed'),
      (v_s_zero, v_learner, 'confirmed'), (v_s_done, v_learner, 'confirmed'),
      (v_s_moved, v_learner, 'confirmed'), (v_s_lapsed, v_learner, 'confirmed');

    -- Paid an hour ago, while every class was still ahead.
    insert into public.payment_orders
      (id, session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway,
       amount_paise, platform_fee_paise, mentor_amount_paise, status, paid_at)
    values
      (v_o_part,  v_s_part,  v_learner,  v_learner,  v_p1, 'order_264pt' || replace(v_o_part::text, '-', ''),  'razorpay', 100000, 0, 100000, 'paid_held', now() - interval '1 hour'),
      (v_o_lift,  v_s_part,  v_learner2, v_learner2, v_p1, 'order_264lf' || replace(v_o_lift::text, '-', ''),  'razorpay', 100000, 0, 100000, 'paid_held', now() - interval '1 hour'),
      (v_o_zero,  v_s_zero,  v_learner,  v_learner,  v_p2, 'order_264zr' || replace(v_o_zero::text, '-', ''),  'razorpay', 100000, 0, 100000, 'paid_held', now() - interval '1 hour'),
      (v_o_done,  v_s_done,  v_learner,  v_learner,  v_p3, 'order_264dn' || replace(v_o_done::text, '-', ''),  'razorpay', 100000, 0, 100000, 'paid_held', now() - interval '1 hour'),
      (v_o_moved, v_s_moved, v_learner,  v_learner,  v_p4, 'order_264mv' || replace(v_o_moved::text, '-', ''), 'razorpay', 100000, 0, 100000, 'paid_held', now() - interval '1 hour'),
      (v_o_lapsed, v_s_lapsed, v_learner, v_learner, v_p5, 'order_264lp' || replace(v_o_lapsed::text, '-', ''), 'razorpay', 100000, 0, 100000, 'paid_held', now() - interval '1 hour');

    insert into public.order_refund_policy (order_id, tier, policy_id)
    select o.id, t.tier, (public.current_refund_policy(t.tier)).id
      from (values (v_o_part, v_part_tier), (v_o_lift, v_part_tier), (v_o_zero, v_zero_tier),
                   (v_o_done, 'standard'), (v_o_moved, 'standard'),
                   (v_o_lapsed, 'standard')) as t(order_id, tier)
      join public.payment_orders o on o.id = t.order_id;

    -- Its slot passes and nobody ever opened it: still `scheduled`.
    update public.sessions set scheduled_at = now() - interval '3 hours' where id = v_s_lapsed;

    -- The class that ran, and the learner was there.
    update public.sessions set scheduled_at = now() - interval '3 hours' where id = v_s_done;
    update public.sessions set status = 'live' where id = v_s_done;
    update public.sessions set status = 'completed', completed_at = now() - interval '2 hours' where id = v_s_done;
    update public.session_participants set attended = true where session_id = v_s_done and user_id = v_learner;

    -- The class its partner moved after the learner paid.
    insert into public.session_schedule_changes
      (session_id, changed_by, kind, old_starts_at, new_starts_at, reason, notice_hours, late)
    values
      (v_s_moved, v_p4, 'reschedule', now() + interval '3 days', now() + interval '10 days',
       '264 probe: moved after booking', 71, false);

    -- Tiers ON for the learner, until the lift is tested.
    update public.feature_flags
       set rollout = 'all', learner_enabled = null, mentor_enabled = null, anonymous_enabled = null
     where key = 'enableRefundPolicies';
    if not found then
      raise exception 'refund-264-probe-skip: there is no enableRefundPolicies flag';
    end if;

    -- ── A: what did not happen is refused at every door ──
    v_stage := 'refuse what did not happen';
    perform set_config('request.jwt.claim.sub', v_learner::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_learner::text, 'role', 'authenticated')::text, true);

    foreach v_sit in array array['mentor_cancelled','pool_not_filled','mentor_no_show','not_held',
                                 'platform_cancelled','partial_delivery','schedule_postponed'] loop
      begin
        perform public.compute_refund(v_o_part, v_sit);
        raise exception '264: the learner was quoted % on a class that is going ahead', v_sit;
      exception when others then
        if sqlerrm not like 'CONFLICT%' then raise; end if;
      end;
      begin
        perform public.request_refund_for_situation(v_o_part, v_sit, null);
        raise exception '264: the learner was refunded for % on a class that is going ahead', v_sit;
      exception when others then
        if sqlerrm not like 'CONFLICT%' then raise; end if;
      end;
    end loop;

    begin
      perform public.compute_refund(v_o_done, 'learner_no_show');
      raise exception '264: a learner who attended was quoted a no-show';
    exception when others then
      if sqlerrm not like 'CONFLICT%' then raise; end if;
    end;

    -- The old door: the right amount for the wrong situation.
    begin
      perform public.request_refund(v_o_part, 100000, null, 'non_delivery');
      raise exception '264: request_refund paid non_delivery on a class that is going ahead';
    exception when others then
      if sqlerrm not like 'CONFLICT%' then raise; end if;
    end;
    -- A staff code, from the learner, whatever the reason.
    foreach v_code in array array['admin_discretion','chargeback','mentor_goodwill','institution_discretion',''] loop
      begin
        perform public.request_refund(v_o_part, 1000, 'I would like my money back please', nullif(v_code, ''));
        raise exception '264: the learner refunded at staff discretion under %', coalesce(nullif(v_code, ''), 'no code');
      exception when others then
        if sqlerrm not like 'FORBIDDEN%' then raise; end if;
      end;
    end loop;
    -- The right code, an amount the policy did not compute.
    foreach v_n in array array[100000, v_part_due - 1, v_part_due + 1, 1] loop
      begin
        perform public.request_refund(v_o_part, v_n, null, 'policy_withdrawal');
        raise exception '264: the learner chose their own refund of % paise', v_n;
      exception when others then
        if sqlerrm not like 'CONFLICT%' then raise; end if;
      end;
    end loop;

    -- "Withdraw after a reschedule" from a class that was never moved.
    begin
      perform public.respond_to_schedule_change(v_s_part, 'withdrawn');
      raise exception '264: a learner was refunded a postponement that never happened';
    exception when others then
      if sqlerrm not like 'CONFLICT%' then raise; end if;
    end;

    -- A stranger, at every door.
    perform set_config('request.jwt.claim.sub', v_stranger::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_stranger::text, 'role', 'authenticated')::text, true);
    begin
      perform public.request_refund_for_situation(v_o_part, 'learner_withdrawal', null);
      raise exception '264: a stranger withdrew somebody else''s order';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;
    begin
      perform public.request_refund(v_o_part, v_part_due, null, 'policy_withdrawal');
      raise exception '264: a stranger refunded somebody else''s order';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;
    begin
      perform public.compute_refund(v_o_part, 'learner_withdrawal');
      raise exception '264: a stranger was quoted somebody else''s order';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;

    if exists (select 1 from public.refunds r
                where r.order_id in (v_o_part, v_o_lift, v_o_zero, v_o_done, v_o_moved, v_o_lapsed)) then
      raise exception '264: a refused request left a refund behind';
    end if;
    if (select sp.seat_status from public.session_participants sp
         where sp.session_id = v_s_part and sp.user_id = v_learner) <> 'confirmed' then
      raise exception '264: a refused request gave up the learner''s seat';
    end if;

    -- ── B: the policy's amount, once, however many times it is asked ──
    v_stage := 'pay the policy once';
    perform set_config('request.jwt.claim.sub', v_learner::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_learner::text, 'role', 'authenticated')::text, true);

    v_q := public.compute_refund(v_o_part, 'learner_withdrawal');
    if (v_q->>'refund_paise')::int <> v_part_due or (v_q->>'tier_consulted')::boolean is not true then
      raise exception '264: the % tier at 72 hours should quote % paise - %', v_part_tier, v_part_due, v_q;
    end if;

    v_res := public.request_refund_for_situation(v_o_part, 'learner_withdrawal', null);
    select * into v_ref from public.refunds r where r.id = (v_res->>'refund_id')::uuid;
    if (v_res->>'amount_paise')::int <> v_part_due or (v_res->>'duplicate')::boolean is not false
       or (v_res->>'seat_released')::boolean is not true
       or v_res->>'reason' is distinct from 'Withdrawn from the class'
       or v_ref.id is null or v_ref.amount_paise <> v_part_due
       or v_ref.reason_code <> 'policy_withdrawal'
       or v_ref.intent_key is distinct from 'learner:policy_withdrawal:1'
       or v_ref.requested_by <> v_learner or v_ref.payee_user_id <> v_learner
       or v_ref.status <> 'pending' then
      raise exception '264: the learner''s withdrawal was not the policy''s refund - % / %', v_res, row_to_json(v_ref);
    end if;
    if (select sp.seat_status from public.session_participants sp
         where sp.session_id = v_s_part and sp.user_id = v_learner) <> 'released' then
      raise exception '264: a withdrawal with money back kept the seat';
    end if;
    if not exists (select 1 from public.audit_log a
                    where a.action = 'refund.requested_for_situation' and a.entity_id = v_o_part::text
                      and a.actor_id = v_learner and a.metadata->>'situation' = 'learner_withdrawal'
                      and (a.metadata->>'refund_paise')::int = v_part_due) then
      raise exception '264: the withdrawal wrote no audit row';
    end if;

    -- Again, and again by the old door: the same refund, nothing new.
    v_res2 := public.request_refund_for_situation(v_o_part, 'learner_withdrawal', 'a second click');
    if (v_res2->>'duplicate')::boolean is not true or v_res2->>'refund_id' <> v_res->>'refund_id' then
      raise exception '264: a second submit was not the same refund - % then %', v_res, v_res2;
    end if;
    v_res2 := public.request_refund(v_o_part, v_part_due, null, 'policy_withdrawal');
    if (v_res2->>'duplicate')::boolean is not true or v_res2->>'refund_id' <> v_res->>'refund_id' then
      raise exception '264: the old door paid the withdrawal twice - % then %', v_res, v_res2;
    end if;

    -- And the quote knows: nothing more is owed under the policy.
    v_q := public.compute_refund(v_o_part, 'learner_withdrawal');
    if (v_q->>'refund_paise')::int <> 0 or (v_q->>'already_refunded_paise')::int <> v_part_due then
      raise exception '264: the quote ignores a pending refund - %', v_q;
    end if;
    select count(*), coalesce(sum(r.amount_paise), 0) into v_n, v_sum
      from public.refunds r where r.order_id = v_o_part;
    if v_n <> 1 or v_sum <> v_part_due then
      raise exception '264: % refund(s) totalling % on one withdrawal', v_n, v_sum;
    end if;

    -- ── C: tiers OFF lifts to the most generous terms, and the old door
    --       must ask for exactly that ──
    v_stage := 'the lift';
    update public.feature_flags set rollout = 'none' where key = 'enableRefundPolicies';
    perform set_config('request.jwt.claim.sub', v_learner2::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_learner2::text, 'role', 'authenticated')::text, true);
    begin
      perform public.request_refund(v_o_lift, v_part_due, null, 'policy_withdrawal');
      raise exception '264: with tiers off a learner was refunded the tier''s figure';
    exception when others then
      if sqlerrm not like 'CONFLICT%' then raise; end if;
    end;
    v_res := public.request_refund_for_situation(v_o_lift, 'learner_withdrawal', null);
    if (v_res->>'amount_paise')::int <> 100000
       or v_res->>'basis' is distinct from 'this withdrawal is refunded in full' then
      raise exception '264: with tiers off the withdrawal was not the full amount - %', v_res;
    end if;
    v_res2 := public.request_refund_for_situation(v_o_lift, 'learner_withdrawal', null);
    if (v_res2->>'duplicate')::boolean is not true or v_res2->>'refund_id' <> v_res->>'refund_id' then
      raise exception '264: the lifted withdrawal paid twice - % then %', v_res, v_res2;
    end if;
    update public.feature_flags set rollout = 'all' where key = 'enableRefundPolicies';

    -- ── D: nothing back, and the seat is still given up ──
    v_stage := 'nothing back';
    perform set_config('request.jwt.claim.sub', v_learner::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_learner::text, 'role', 'authenticated')::text, true);
    v_q := public.compute_refund(v_o_zero, 'learner_withdrawal');
    if (v_q->>'refund_paise')::int <> 0 then
      raise exception '264: the % tier at 72 hours should owe nothing - %', v_zero_tier, v_q;
    end if;
    v_res := public.request_refund_for_situation(v_o_zero, 'learner_withdrawal', null);
    if v_res->>'refund_id' is not null or (v_res->>'amount_paise')::int <> 0
       or (v_res->>'seat_released')::boolean is not true then
      raise exception '264: a withdrawal owed nothing did not release the seat - %', v_res;
    end if;
    if exists (select 1 from public.refunds r where r.order_id = v_o_zero)
       or (select sp.seat_status from public.session_participants sp
            where sp.session_id = v_s_zero and sp.user_id = v_learner) <> 'released'
       or not exists (select 1 from public.audit_log a
                       where a.action = 'refund.requested_for_situation' and a.entity_id = v_o_zero::text
                         and (a.metadata->>'refund_paise')::int = 0
                         and (a.metadata->>'seat_released')::boolean) then
      raise exception '264: the zero withdrawal wrote a refund, kept the seat or left no audit row';
    end if;
    v_res2 := public.request_refund_for_situation(v_o_zero, 'learner_withdrawal', null);
    if (v_res2->>'already_withdrawn')::boolean is not true then
      raise exception '264: withdrawing twice with nothing owed did not say so - %', v_res2;
    end if;
    begin
      perform public.request_refund(v_o_zero, 1, null, 'policy_withdrawal');
      raise exception '264: a learner owed nothing was refunded through the old door';
    exception when others then
      if sqlerrm not like 'CONFLICT%' then raise; end if;
    end;

    -- ── E: a class that ran ──
    v_stage := 'a class that ran';
    begin
      perform public.request_refund_for_situation(v_o_done, 'learner_withdrawal', null);
      raise exception '264: a withdrawal from a class that ran was accepted';
    exception when others then
      if sqlerrm not like 'CONFLICT%' then raise; end if;
    end;
    v_q := public.compute_refund(v_o_done, 'partial_delivery');
    if (v_q->>'refund_paise')::int <> 0 then
      raise exception '264: a class taught in full was quoted a partial refund - %', v_q;
    end if;

    -- Staff keep their discretion, with a reason, and it is audited.
    perform set_config('request.jwt.claim.sub', v_admin::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
    v_staff := v_staff_error is null and public.is_admin();
    if not v_staff then
      raise notice '264: staff-discretion part SKIPPED - the admin fixture did not become an admin (%)',
        coalesce(v_staff_error, 'is_admin() is false');
    else
      begin
        perform public.request_refund(v_o_done, 5000, ' ', null);
        raise exception '264: staff refunded without a reason';
      exception when others then
        if sqlerrm not like 'REASON_REQUIRED%' then raise; end if;
      end;
      v_res := public.request_refund(v_o_done, 5000, 'Goodwill after a complaint about the room', null);
      select * into v_ref from public.refunds r where r.id = (v_res->>'refund_id')::uuid;
      if v_ref.reason_code <> 'admin_discretion' or v_ref.requested_by <> v_admin or v_ref.amount_paise <> 5000
         or not exists (select 1 from public.audit_log a
                         where a.action = 'refund.queued' and a.actor_id = v_admin
                           and a.reason = 'Goodwill after a complaint about the room'
                           and a.metadata->>'refund_id' = v_ref.id::text) then
        raise exception '264: a staff refund with a reason was not recorded as given - %', row_to_json(v_ref);
      end if;
    end if;

    -- ── F: a class its partner moved after the learner paid ──
    v_stage := 'a class that moved';
    perform set_config('request.jwt.claim.sub', v_learner::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_learner::text, 'role', 'authenticated')::text, true);
    v_q := public.compute_refund(v_o_moved, 'schedule_postponed');
    if (v_q->>'refund_paise')::int <> 100000 or v_q->>'reason_code' <> 'non_delivery' then
      raise exception '264: a real postponement was not refunded in full - %', v_q;
    end if;
    v_res := public.respond_to_schedule_change(v_s_moved, 'withdrawn');
    if (v_res->>'refund_paise')::int <> 100000 then
      raise exception '264: withdrawing after a real postponement did not refund it - %', v_res;
    end if;
    v_q := public.compute_refund(v_o_moved, 'schedule_postponed');
    if (v_q->>'refund_paise')::int <> 0 then
      raise exception '264: a postponement already refunded is quoted again - %', v_q;
    end if;

    -- ── H: a class whose slot passed without it ever opening (161) ──
    v_stage := 'a class never opened';
    v_q := public.compute_refund(v_o_lapsed, 'mentor_no_show');
    if (v_q->>'refund_paise')::int <> 100000 or v_q->>'reason_code' <> 'non_delivery' then
      raise exception '264: a class nobody opened was not owed in full as a no-show - %', v_q;
    end if;
    v_q := public.compute_refund(v_o_lapsed, 'learner_withdrawal');
    if (v_q->>'refund_paise')::int <> 100000 or v_q->>'reason_code' <> 'non_delivery' then
      raise exception '264: leaving a class nobody opened was priced as a withdrawal - %', v_q;
    end if;

    -- ── G: the first class is then cancelled. The sweep pays what is left,
    --       never more ──
    v_stage := 'cancelled afterwards';
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);
    update public.sessions
       set status = 'cancelled', cancelled_at = now(), cancelled_by = v_p1,
           cancelled_reason = '264 probe: called off by its partner'
     where id = v_s_part;
    v_res := public.auto_refund_session(v_s_part);
    select coalesce(sum(r.amount_paise), 0) into v_sum from public.refunds r where r.order_id = v_o_part;
    if v_sum <> 100000 then
      raise exception '264: a withdrawal and a cancellation refunded % of 100000 - %', v_sum, v_res;
    end if;
    select coalesce(sum(r.amount_paise), 0) into v_sum from public.refunds r where r.order_id = v_o_lift;
    if v_sum <> 100000 then
      raise exception '264: the lifted withdrawal and the cancellation refunded % of 100000', v_sum;
    end if;

    perform set_config('request.jwt.claim.sub', v_learner::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_learner::text, 'role', 'authenticated')::text, true);
    v_q := public.compute_refund(v_o_part, 'mentor_cancelled');
    if (v_q->>'refund_paise')::int <> 0 then
      raise exception '264: a fully refunded order is quoted more - %', v_q;
    end if;
    begin
      perform public.request_refund_for_situation(v_o_part, 'mentor_cancelled', null);
      raise exception '264: a fully refunded order was refunded again';
    exception when others then
      if sqlerrm not like 'CONFLICT%' then raise; end if;
    end;

    -- Money only moves on the signed webhook: every order is untouched.
    if exists (select 1 from public.payment_orders o
                where o.id in (v_o_part, v_o_lift, v_o_zero, v_o_done, v_o_moved, v_o_lapsed)
                  and (o.refunded_paise <> 0 or o.status <> 'paid_held')) then
      raise exception '264: a refund intent moved an order''s money before the gateway did';
    end if;

    raise exception 'refund-264-probe-rollback';
  exception when others then
    if sqlerrm like 'refund-264-probe-rollback%' then
      raise notice '264: untrue situations refused at compute_refund, request_refund, request_refund_for_situation and respond_to_schedule_change; the policy amount paid once however asked; the lift; nothing back with the seat given up; a class that ran; a real postponement; a later cancellation paying only what was left - all rolled back';
    elsif sqlerrm like 'refund-264-probe-skip%' then
      raise notice '264: refund probe SKIPPED - %', sqlerrm;
    elsif v_stage = 'arrange' then
      raise notice '264: refund probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    elsif sqlerrm like '264:%' then
      raise;
    else
      raise exception '264: the refund path failed at %: % (%)', v_stage, sqlerrm, sqlstate;
    end if;
  end;

  if exists (select 1 from public.payment_orders o
              where o.id in (v_o_part, v_o_lift, v_o_zero, v_o_done, v_o_moved, v_o_lapsed))
     or exists (select 1 from public.sessions s
                 where s.id in (v_s_part, v_s_zero, v_s_done, v_s_moved, v_s_lapsed))
     or exists (select 1 from public.admin_email_domains d where d.domain = 'refund264-probe.invalid') then
    raise exception '264: the refund probe left rows behind - the rollback did not take';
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
         from m264_flags_before b) then
    raise exception '264: the proofs did not roll back - a feature flag is not as it was';
  end if;
end $$;

drop table m264_flags_before;
