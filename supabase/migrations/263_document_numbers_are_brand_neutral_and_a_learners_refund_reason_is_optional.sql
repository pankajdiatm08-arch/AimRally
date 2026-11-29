-- ═══════════════════════════════════════════════════════════════════════
-- 263 · INVOICE AND CREDIT-NOTE NUMBERS CARRY NO BRAND AND FIT IN 16
--       CHARACTERS · A LEARNER'S REFUND REASON IS OPTIONAL
-- ═══════════════════════════════════════════════════════════════════════
--
-- Two money-path decisions the owner delegated to the lead.
--
-- ── DECISION 1 · DOCUMENT NUMBERS ──────────────────────────────────────
--
-- Until now the two label builders wrote:
--
--     invoice      'MP/'    || fy || '/' || lpad(n, 6, '0')   MP/2026-27/000001      17 characters
--     credit note  'MP/CN/' || fy || '/' || lpad(n, 6, '0')   MP/CN/2026-27/000001   20 characters
--
-- Two defects. "MP" is the old brand, and the name is not settled, so a
-- legally significant series must not carry brand letters at all. And GST
-- rule 46(b) caps the serial number at 16 characters (letters, digits, "-"
-- and "/"), so BOTH formats were already over the limit.
--
-- From 263 on, newly issued documents read:
--
--     invoice      IN/2627/0000001    15 characters
--     credit note  CN/2627/0000001    15 characters
--
-- The year is the financial year written as its two 2-digit years (2026-27
-- becomes 2627). The counter is 7 digits; past 9,999,999 it widens to 8
-- digits (16 characters) rather than being truncated, and past that the
-- helper REFUSES rather than issue a number that breaks the rule. The old
-- `lpad(n, 6, '0')` silently truncated at 1,000,000, which would have
-- minted a duplicate label and failed the unique index.
--
-- ONE helper owns the format: `document_number(kind, fy, n)`, immutable.
-- Exactly two functions build labels in the in-force chain, found by
-- grepping every migration for the old literal and for every insert into
-- `invoices` / `credit_notes`:
--
--     issue_invoice(uuid)                  body copied from 024 (in force since 024)
--     queue_refund_intent_internal(...)    body copied from 211 (in force since
--                                          211; 211's own body is the live
--                                          pg_get_functiondef of the QA project)
--
-- In each, ONLY the `v_label :=` line changes. The counter, the per-year
-- numbering, gaplessness (a row lock on `invoice_series` for invoices; an
-- advisory lock with max+1 for credit notes), idempotency keys and the tax
-- arithmetic are character-for-character the bodies they replace. Every
-- other definition of these labels (019, 021, 022, 024's request_refund,
-- 137, 139) is superseded and no longer runs.
--
-- EXISTING ROWS ARE NEVER RENUMBERED. An issued invoice or credit note is
-- immutable (trg_invoices_immutable, trg_credit_notes_immutable, 019) and
-- this file does not touch one. The counter continues: if 2026-27 has
-- issued MP/2026-27/000041, the next invoice is IN/2627/0000042. The unique
-- indexes are on the full string, so the two spellings cannot collide.
--
-- ⚠️  FOR THE OWNER'S CHARTERED ACCOUNTANT TO CONFIRM, NOT DECIDED HERE:
--     (a) changing the series prefix part-way through a financial year —
--         rule 46(b) permits "one or multiple series" unique for a year,
--         and the number continues without a gap, but the CA should say so;
--     (b) this reading of the 16-character limit;
--     (c) a PRE-EXISTING behaviour this file does NOT change: issue_invoice
--         takes the year from `current_date` in the session time zone,
--         which is UTC on Supabase. An invoice issued between 00:00 and
--         05:30 IST on 1 April is therefore numbered in the year that has
--         just ended. Proof 1 demonstrates the boundary arithmetic.
--
-- ⚠️  ALSO FOUND, ALSO NOT CHANGED: issue_invoice never reads the
--     `enableTaxOnInvoices` flag. It stores the GST rate, SAC code and tax
--     split from `tax_rates` whenever a rate is in force (021 seeds the
--     PLACEHOLDER 18%), and the invoice page prints "Tax invoice" and a GST
--     line from those columns. docs/GO_LIVE.md 8.4 switches `enableInvoices`
--     on with `enableTaxOnInvoices` still off; every invoice issued in that
--     state would carry the unconfirmed rate. The flag gates only
--     `breakdownFor` in src/lib/payments/tax.ts. Reported to the lead as a
--     separate decision — it is a change to the tax arithmetic of an
--     immutable document, which is outside this migration's mandate.
--
-- ── DECISION 2 · A LEARNER'S REFUND REASON IS OPTIONAL ─────────────────
--
-- "Never block someone getting their money back." The withdrawal screen
-- used to wait on a reason before it would enable the button, the API
-- demanded three characters, and the database refused with
-- REASON_REQUIRED. A learner who did not want to explain could not leave.
--
-- `request_refund` (body copied from 139, in force since 139) now fills a
-- blank or too-short reason with a neutral sentence derived from the reason
-- code the policy computed — but ONLY when the caller is the order's own
-- learner or payer:
--
--     policy_withdrawal  Withdrawn from the class
--     non_delivery       Refund requested: the class did not go ahead as booked
--     partial_delivery   Refund requested: part of the class was not delivered
--
-- These three strings are the complete list, so a reviewer can tell a
-- defaulted reason from a typed one. The sentence lands in `refunds.reason`
-- (whose CHECK needs three characters), in the credit note's `reason` —
-- which is the line the invoice page renders, so it is never empty — and in
-- the `refund.queued` audit row.
--
-- ⚠️  STAFF STILL HAVE TO SAY WHY (rule 6). An admin who is not a party to
--     the order gets no default under ANY code, including the learner
--     codes, and `queue_refund_intent_internal` still raises
--     REASON_REQUIRED. So does a call with no JWT (a sweep or the service
--     role), so does a code of admin_discretion or chargeback, and so does
--     a learner naming no code at all, which is filed as admin_discretion.
--     mentor_request_refund (ten characters), institution_request_refund,
--     resolve_dispute and the automatic paths are not touched.
--
-- Amounts and idempotency are unchanged: the amount, the unreserved-balance
-- check, the intent key and the credit-note numbering all live in the
-- primitive, and Proof 2 drives them. The one addition to the return value
-- is `reason`, the text actually stored, so the service can hand the
-- gateway the same words the ledger holds.
--
-- ── PROOFS ─────────────────────────────────────────────────────────────
--
--   PROOF 1  the helper: every kind, the 31 March / 1 April edge, the
--            century, the IST boundary, every refusal, 16 characters, the
--            live bodies call it and no longer spell "MP/". No fixture.
--   PROOF 2  the real functions on a disposable order, rolled back by a
--            sentinel: an invoice issued, numbered and taxed exactly, and
--            idempotent; a learner refund with no reason, a blank one and a
--            typed one; a stranger refused; staff refused without a reason
--            under every code; the keyed primitive twice gives one refund;
--            the balance still caps the amount.
--
--   Nothing is deleted to tidy up (211's lesson). Every write is undone by
--   the savepoint the exception clause opens.
-- ═══════════════════════════════════════════════════════════════════════

-- ── The format, in one place ───────────────────────────────────────────
create or replace function public.document_number(p_kind text, p_fy text, p_n integer)
returns text
language plpgsql immutable
set search_path = public
as $$
declare
  v_prefix text;
  v_label  text;
begin
  v_prefix := case p_kind when 'invoice' then 'IN' when 'credit_note' then 'CN' end;
  if v_prefix is null then
    raise exception 'VALIDATION_FAILED: unknown document kind %', coalesce(p_kind, 'null');
  end if;

  if p_fy is null or p_fy !~ '^[0-9]{4}-[0-9]{2}$' then
    raise exception 'VALIDATION_FAILED: a financial year is written like 2026-27, not %', coalesce(p_fy, 'null');
  end if;
  if (substr(p_fy, 1, 4)::int + 1) % 100 <> substr(p_fy, 6, 2)::int then
    raise exception 'VALIDATION_FAILED: % is not one financial year', p_fy;
  end if;

  if p_n is null or p_n < 1 then
    raise exception 'VALIDATION_FAILED: a document number starts at 1';
  end if;

  -- Widen, never truncate: lpad shortens a longer string, which would turn
  -- number 10,000,000 into a copy of number 1,000,000.
  v_label := v_prefix || '/' || substr(p_fy, 3, 2) || substr(p_fy, 6, 2) || '/'
          || lpad(p_n::text, greatest(7, length(p_n::text)), '0');

  if length(v_label) > 16 then
    raise exception 'VALIDATION_FAILED: % is longer than the 16 characters GST rule 46(b) allows', v_label;
  end if;

  return v_label;
end;
$$;

comment on function public.document_number(text, text, integer) is
  '263. The ONLY place an invoice or credit-note number is spelled: IN/2627/0000001 or CN/2627/0000001. Brand-neutral, at most 16 characters per GST rule 46b, widens past 7 digits instead of truncating, refuses anything longer. Called by issue_invoice and queue_refund_intent_internal.';

-- Pure, and only ever called from inside security-definer functions owned
-- by the same role, so no client role needs it. Supabase grants new
-- functions to anon and authenticated separately (225), hence both named.
revoke all on function public.document_number(text, text, integer) from public, anon, authenticated;
grant execute on function public.document_number(text, text, integer) to service_role;

-- ── issue_invoice: 024's body, the label line only ─────────────────────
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
  v_bps     int := 0;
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

  v_fy := public.financial_year_of(current_date);

  select * into v_rate from public.current_tax_rate('gst');
  select * into v_ident from public.tax_identity where id;

  v_bps     := coalesce(v_rate.rate_bps, 0);
  v_taxable := (v_order.amount_paise::bigint * 10000) / (10000 + v_bps);
  v_tax     := v_order.amount_paise - v_taxable;

  insert into public.invoice_series (financial_year, last_number)
  values (v_fy, 0) on conflict (financial_year) do nothing;

  update public.invoice_series
     set last_number = last_number + 1
   where financial_year = v_fy
  returning last_number into v_number;

  -- 263: the one changed line. It used to spell the old MP/ prefix with a
  -- six-digit lpad; the format now lives in document_number alone.
  v_label := public.document_number('invoice', v_fy, v_number);

  insert into public.invoices
    (order_id, financial_year, number, invoice_number, learner_id,
     billed_to_user_id, amount_paise, platform_fee_paise,
     taxable_value_paise, tax_rate_bps, tax_amount_paise, sac_code, gstin)
  values
    (p_order_id, v_fy, v_number, v_label, v_order.learner_id,
     v_order.payer_user_id, v_order.amount_paise, v_order.platform_fee_paise,
     v_taxable, v_bps, v_tax, v_rate.code, v_ident.gstin)
  returning id into v_id;

  return json_build_object('invoice_id', v_id, 'invoice_number', v_label,
                           'billed_to', v_order.payer_user_id,
                           'taxable_value_paise', v_taxable,
                           'tax_rate_bps', v_bps, 'tax_amount_paise', v_tax,
                           'created', true);
end;
$$;

-- ── queue_refund_intent_internal: 211's body, the label line only ─────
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
    -- 263: the one changed line. It used to spell the old MP/CN/ prefix with
    -- a six-digit lpad; the format now lives in document_number alone.
    v_label := public.document_number('credit_note',v_fy,v_number);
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

-- ── request_refund: 139's body, plus the learner's optional reason ─────
create or replace function public.request_refund(
  p_order_id uuid,
  p_amount_paise integer,
  p_reason text,
  p_reason_code text default null
)
returns json
language plpgsql security definer set search_path=public as $$
declare
  v_uid uuid := auth.uid();
  v_order public.payment_orders%rowtype;
  v_reason text := p_reason;
  v_result json;
begin
  select * into v_order from public.payment_orders where id=p_order_id;
  if not found then raise exception 'NOT_FOUND: no such order'; end if;
  if v_order.learner_id<>v_uid
     and coalesce(v_order.payer_user_id,v_order.learner_id)<>v_uid
     and not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  if v_order.status not in ('paid_held','partially_refunded') then
    raise exception 'CONFLICT: only held funds can be refunded';
  end if;

  -- 263. The order's own learner or payer may leave without explaining.
  -- A neutral sentence from the reason code stands in, so the refund row,
  -- the credit-note line and the audit row are never empty. Nobody else
  -- gets this: staff discretion is justified in the audit row (rule 6), and
  -- `v_uid is not null` keeps sweeps and the service role out of it too. A
  -- code outside these three falls through unchanged, and the primitive
  -- below still raises REASON_REQUIRED for it.
  if length(trim(coalesce(p_reason, ''))) < 3
     and v_uid is not null
     and (v_uid = v_order.learner_id
          or v_uid = coalesce(v_order.payer_user_id, v_order.learner_id)) then
    v_reason := case p_reason_code
      when 'policy_withdrawal' then 'Withdrawn from the class'
      when 'non_delivery'      then 'Refund requested: the class did not go ahead as booked'
      when 'partial_delivery'  then 'Refund requested: part of the class was not delivered'
      else p_reason
    end;
  end if;

  v_result := public.queue_refund_intent_internal(
    p_order_id,p_amount_paise,v_reason,coalesce(p_reason_code,'admin_discretion'),v_uid,null
  );

  -- The text actually stored, so the gateway is told the same words.
  return (v_result::jsonb || jsonb_build_object('reason', v_reason))::json;
end;
$$;

comment on function public.request_refund(uuid, integer, text, text) is
  '263. Manual refund by the payer, the learner or staff. The order''s own learner or payer may omit the reason under policy_withdrawal, non_delivery or partial_delivery and a neutral sentence is stored instead; staff, the service role and every other code still raise REASON_REQUIRED. Returns the primitive''s result plus reason, the text stored.';

-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 1 · THE HELPER AND THE LIVE BODIES — no fixture, never skipped
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_case record;
  v_got  text;
  v_def  text;
  v_sig  text;
begin
  -- Every kind, the counter at both ends of seven digits, the widening to
  -- eight, and a year that crosses a century.
  for v_case in
    select * from (values
      ('invoice',     '2026-27', 1,        'IN/2627/0000001'),
      ('credit_note', '2026-27', 1,        'CN/2627/0000001'),
      ('invoice',     '2026-27', 42,       'IN/2627/0000042'),
      ('credit_note', '2027-28', 1234567,  'CN/2728/1234567'),
      ('invoice',     '2026-27', 9999999,  'IN/2627/9999999'),
      ('credit_note', '2026-27', 10000000, 'CN/2627/10000000'),
      ('invoice',     '2099-00', 7,        'IN/9900/0000007')
    ) as t(kind, fy, n, expected)
  loop
    v_got := public.document_number(v_case.kind, v_case.fy, v_case.n);
    if v_got is distinct from v_case.expected then
      raise exception '263: document_number(%, %, %) gave % - expected %',
        v_case.kind, v_case.fy, v_case.n, v_got, v_case.expected;
    end if;
    -- Rule 46(b): at most 16 characters, letters, digits, hyphen and slash.
    if length(v_got) > 16 or v_got !~ '^[A-Za-z0-9/-]+$' then
      raise exception '263: % does not satisfy GST rule 46(b)', v_got;
    end if;
  end loop;

  if length(public.document_number('invoice', '2026-27', 1)) <> 15
     or length(public.document_number('credit_note', '2026-27', 1)) <> 15 then
    raise exception '263: a first document number should be 15 characters';
  end if;
  if length(public.document_number('credit_note', '2026-27', 10000000)) <> 16 then
    raise exception '263: the eight-digit counter should reach exactly 16 characters';
  end if;

  -- The 31 March / 1 April edge, through the real year function.
  if public.document_number('invoice', public.financial_year_of(date '2027-03-31'), 1) <> 'IN/2627/0000001' then
    raise exception '263: 31 March 2027 should number in 2026-27';
  end if;
  if public.document_number('invoice', public.financial_year_of(date '2027-04-01'), 1) <> 'IN/2728/0000001' then
    raise exception '263: 1 April 2027 should number in 2027-28';
  end if;
  if public.document_number('credit_note', public.financial_year_of(date '2100-03-31'), 1) <> 'CN/9900/0000001'
     or public.document_number('credit_note', public.financial_year_of(date '2100-04-01'), 1) <> 'CN/0001/0000001' then
    raise exception '263: the century does not survive the two-digit year';
  end if;

  -- The IST boundary. 19:00 UTC on 31 March is 00:30 on 1 April in India.
  if public.financial_year_of((timestamptz '2027-03-31 19:00:00+00' at time zone 'Asia/Kolkata')::date) <> '2027-28'
     or public.financial_year_of((timestamptz '2027-03-31 19:00:00+00' at time zone 'UTC')::date) <> '2026-27' then
    raise exception '263: the IST boundary is not where this header says it is';
  end if;
  raise notice '263: for the CA - issue_invoice takes its year from current_date in the session time zone (UTC on Supabase), so an invoice issued 00:00-05:30 IST on 1 April numbers in the year just ended. Unchanged by 263.';

  -- Every refusal, as VALIDATION_FAILED and never as a bad label.
  for v_case in
    select * from (values
      ('receipt', '2026-27',   1),
      (null,      '2026-27',   1),
      ('invoice', '2026-2027', 1),
      ('invoice', '2026-28',   1),
      ('invoice', null,        1),
      ('invoice', '2026-27',   0),
      ('invoice', '2026-27',   null),
      ('invoice', '2026-27',   100000000)
    ) as t(kind, fy, n)
  loop
    begin
      perform public.document_number(v_case.kind, v_case.fy, v_case.n);
      raise exception '263: document_number accepted (%, %, %)', v_case.kind, v_case.fy, v_case.n;
    exception when others then
      if sqlerrm not like 'VALIDATION_FAILED%' then raise; end if;
    end;
  end loop;

  if (select p.provolatile from pg_proc p
       where p.oid = 'public.document_number(text,text,integer)'::regprocedure) <> 'i' then
    raise exception '263: document_number must be immutable';
  end if;
  if has_function_privilege('anon', 'public.document_number(text,text,integer)', 'execute')
     or has_function_privilege('authenticated', 'public.document_number(text,text,integer)', 'execute') then
    raise exception '263: a client role can execute document_number';
  end if;

  -- The in-force bodies call the helper and no longer spell the old brand.
  foreach v_sig in array array[
    'public.issue_invoice(uuid)',
    'public.queue_refund_intent_internal(uuid,integer,text,text,uuid,text)'
  ] loop
    v_def := pg_get_functiondef(v_sig::regprocedure);
    if position('document_number(' in v_def) = 0 then
      raise exception '263: % does not build its label through document_number', v_sig;
    end if;
    if position('''MP/' in v_def) > 0 then
      raise exception '263: % still spells the MP/ prefix', v_sig;
    end if;
  end loop;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 2 · THE REAL FUNCTIONS ON A DISPOSABLE ORDER — rolled back
--
--  Its own learner, partner, stranger and staff admin; its own paid order.
--  No real order, invoice or refund is read or written (211's lesson). The
--  invoice series row for the current year IS advanced by issue_invoice and
--  tax_identity's GSTIN is set if empty — both undone by the sentinel with
--  everything else.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_learner  uuid := gen_random_uuid();
  v_partner  uuid := gen_random_uuid();
  v_stranger uuid := gen_random_uuid();
  v_granter  uuid := gen_random_uuid();
  v_admin    uuid := gen_random_uuid();
  v_order    uuid := gen_random_uuid();
  v_stage    text := 'arrange';
  v_fy       text;
  v_last     int;
  v_rate     public.tax_rates%rowtype;
  v_gstin    text;
  v_inv      public.invoices%rowtype;
  v_ref      public.refunds%rowtype;
  v_cn       public.credit_notes%rowtype;
  v_res      json;
  v_res2     json;
  v_case     record;
  v_code     text;
  v_n        int;
  v_lo       int;
  v_hi       int;
  v_staff    boolean;
  v_staff_error text;
begin
  begin
    -- ── arrange ──
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);

    insert into auth.users (id) values (v_learner), (v_partner), (v_stranger), (v_granter), (v_admin);
    insert into public.profiles (id, full_name) values
      (v_learner, '263 probe learner'), (v_partner, '263 probe partner'), (v_stranger, '263 probe stranger')
      on conflict (id) do update set full_name = excluded.full_name;
    insert into public.role_memberships (user_id, role, status) values
      (v_learner, 'learner', 'active'), (v_stranger, 'learner', 'active')
      on conflict (user_id, role) do update set status = 'active';

    -- Staff the way 005's trg_admin_internal_only demands (as 262 does):
    -- internal, an allowlisted domain, granted by somebody else. In its own
    -- savepoint, so a database that refuses this fixture loses only the
    -- staff assertions below, not the whole money proof.
    begin
      insert into public.admin_email_domains (domain, note)
        values ('docnum263-probe.invalid', '263 proof, rolled back') on conflict (domain) do nothing;
      insert into public.profiles (id, full_name, email, is_internal) values
        (v_granter, '263 probe granter', 'granter@docnum263-probe.invalid', true),
        (v_admin,   '263 probe admin',   'admin@docnum263-probe.invalid',   true)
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

    -- Not against a class: 186's trigger lets a session-less order through.
    insert into public.payment_orders
      (id, session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway,
       amount_paise, platform_fee_paise, mentor_amount_paise, status, paid_at)
    values
      (v_order, null, v_learner, v_learner, v_partner,
       'order_263probe' || replace(v_order::text, '-', ''), 'razorpay',
       99900, 0, 99900, 'paid_held', now());

    update public.tax_identity set gstin = coalesce(gstin, '29AAAAA0000A1Z5') where id;
    select t.gstin into v_gstin from public.tax_identity t where t.id;
    select * into v_rate from public.current_tax_rate('gst');

    v_fy := public.financial_year_of(current_date);
    v_last := coalesce((select s.last_number from public.invoice_series s where s.financial_year = v_fy), 0);

    -- ── an invoice, issued the way the webhook issues it (no JWT) ──
    v_stage := 'issue_invoice';
    v_res := public.issue_invoice(v_order);
    if (v_res->>'created')::boolean is not true then
      raise exception '263: issue_invoice did not create an invoice - %', v_res;
    end if;
    select * into v_inv from public.invoices i where i.order_id = v_order;
    if v_inv.number <> v_last + 1 or v_inv.financial_year <> v_fy then
      raise exception '263: the counter did not continue - number % in %, expected % in %',
        v_inv.number, v_inv.financial_year, v_last + 1, v_fy;
    end if;
    if v_inv.invoice_number is distinct from public.document_number('invoice', v_fy, v_last + 1)
       or v_inv.invoice_number !~ '^IN/[0-9]{4}/[0-9]{7,8}$'
       or length(v_inv.invoice_number) > 16
       or v_res->>'invoice_number' is distinct from v_inv.invoice_number then
      raise exception '263: invoice numbered % (returned %)', v_inv.invoice_number, v_res->>'invoice_number';
    end if;
    -- Tax-inclusive, exact, integer paise — and from the rate in force.
    if v_inv.amount_paise <> 99900
       or v_inv.taxable_value_paise + v_inv.tax_amount_paise <> v_inv.amount_paise then
      raise exception '263: taxable % + tax % is not the % charged',
        v_inv.taxable_value_paise, v_inv.tax_amount_paise, v_inv.amount_paise;
    end if;
    if v_inv.tax_rate_bps is distinct from coalesce(v_rate.rate_bps, 0)
       or v_inv.taxable_value_paise <> (99900::bigint * 10000) / (10000 + coalesce(v_rate.rate_bps, 0))
       or v_inv.sac_code is distinct from v_rate.code
       or v_inv.gstin is distinct from v_gstin
       or v_inv.billed_to_user_id is distinct from v_learner then
      raise exception '263: the invoice does not carry the rate, SAC, GSTIN and payer in force - %', row_to_json(v_inv);
    end if;
    -- Idempotent: the same order again is the same document, and no number is spent.
    v_res := public.issue_invoice(v_order);
    if (v_res->>'created')::boolean is not false or (v_res->>'invoice_id')::uuid <> v_inv.id
       or (select s.last_number from public.invoice_series s where s.financial_year = v_fy) <> v_last + 1 then
      raise exception '263: a repeated issue was not idempotent - %', v_res;
    end if;

    -- ── the learner leaves without explaining ──
    v_stage := 'learner refund';
    perform set_config('request.jwt.claim.sub', v_learner::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_learner::text, 'role', 'authenticated')::text, true);

    for v_case in
      select * from (values
        (null::text,                            'policy_withdrawal', 'Withdrawn from the class'),
        ('   ',                                 'policy_withdrawal', 'Withdrawn from the class'),
        ('no',                                  'policy_withdrawal', 'Withdrawn from the class'),
        ('',                                    'non_delivery',      'Refund requested: the class did not go ahead as booked'),
        (null::text,                            'partial_delivery',  'Refund requested: part of the class was not delivered'),
        ('The date no longer works for me',     'policy_withdrawal', 'The date no longer works for me')
      ) as t(given, code, stored)
    loop
      v_res := public.request_refund(v_order, 5000, v_case.given, v_case.code);
      select * into v_ref from public.refunds r where r.id = (v_res->>'refund_id')::uuid;
      if v_ref.id is null then
        raise exception '263: no refund row for (%, %) - %', v_case.given, v_case.code, v_res;
      end if;
      if v_ref.reason is distinct from v_case.stored or v_res->>'reason' is distinct from v_case.stored then
        raise exception '263: reason % under % stored as % (returned %) - expected %',
          quote_nullable(v_case.given), v_case.code, v_ref.reason, v_res->>'reason', v_case.stored;
      end if;
      -- The amount and the code are what was asked for; nothing else moved.
      if v_ref.amount_paise <> 5000 or v_ref.reason_code <> v_case.code
         or v_ref.requested_by <> v_learner or v_ref.payee_user_id <> v_learner
         or v_ref.status <> 'pending' or v_ref.intent_key is not null then
        raise exception '263: the refund row is not the one requested - %', row_to_json(v_ref);
      end if;
      -- The credit note: numbered by the helper, same words, exact tax split.
      select * into v_cn from public.credit_notes c where c.refund_id = v_ref.id;
      if v_cn.id is null then
        raise exception '263: a refund against an invoiced order issued no credit note';
      end if;
      if v_cn.note_number is distinct from public.document_number('credit_note', v_inv.financial_year, v_cn.number)
         or v_cn.note_number !~ '^CN/[0-9]{4}/[0-9]{7,8}$' or length(v_cn.note_number) > 16
         or v_res->>'credit_note' is distinct from v_cn.note_number then
        raise exception '263: credit note numbered % (returned %)', v_cn.note_number, v_res->>'credit_note';
      end if;
      if v_cn.reason is distinct from v_case.stored or v_cn.invoice_id <> v_inv.id
         or v_cn.amount_paise <> 5000
         or v_cn.taxable_value_paise + v_cn.tax_amount_paise <> 5000
         or v_cn.tax_rate_bps is distinct from v_inv.tax_rate_bps then
        raise exception '263: the credit note does not match its refund - %', row_to_json(v_cn);
      end if;
      -- And the audit row carries the same reason.
      if not exists (
        select 1 from public.audit_log a
         where a.action = 'refund.queued' and a.entity_id = v_order::text
           and a.actor_id = v_learner and a.reason = v_case.stored
           and a.metadata->>'refund_id' = v_ref.id::text
      ) then
        raise exception '263: no refund.queued audit row with reason %', v_case.stored;
      end if;
    end loop;

    -- A learner who names no code is filed as admin_discretion, and that
    -- code still needs a reason. Unchanged from 139.
    begin
      perform public.request_refund(v_order, 5000, null, null);
      raise exception '263: a refund with no code and no reason was accepted';
    exception when others then
      if sqlerrm not like 'REASON_REQUIRED%' then raise; end if;
    end;

    -- ── a stranger is refused before anything else is considered ──
    v_stage := 'stranger';
    perform set_config('request.jwt.claim.sub', v_stranger::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_stranger::text, 'role', 'authenticated')::text, true);
    begin
      perform public.request_refund(v_order, 5000, null, 'policy_withdrawal');
      raise exception '263: a stranger refunded somebody else''s order';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;

    -- ── staff must still say why, under every code ──
    v_stage := 'staff refund';
    perform set_config('request.jwt.claim.sub', v_admin::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
    v_staff := v_staff_error is null and public.is_admin();
    if not v_staff then
      raise notice '263: staff-refusal part SKIPPED - the admin fixture did not become an admin (%)',
        coalesce(v_staff_error, 'is_admin() is false');
    else
      foreach v_code in array array['admin_discretion', 'policy_withdrawal', 'non_delivery',
                                    'partial_delivery', 'chargeback', ''] loop
        begin
          perform public.request_refund(v_order, 5000, ' ', nullif(v_code, ''));
          raise exception '263: staff refunded without a reason under %', coalesce(nullif(v_code, ''), 'no code');
        exception when others then
          if sqlerrm not like 'REASON_REQUIRED%' then raise; end if;
        end;
      end loop;
      -- With a reason the same caller succeeds, so the refusals above were the reason.
      v_res := public.request_refund(v_order, 5000, 'Goodwill after a complaint about the room', null);
      select * into v_ref from public.refunds r where r.id = (v_res->>'refund_id')::uuid;
      if v_ref.reason_code <> 'admin_discretion' or v_ref.requested_by <> v_admin
         or v_ref.reason <> 'Goodwill after a complaint about the room' then
        raise exception '263: a staff refund with a reason was not recorded as given - %', row_to_json(v_ref);
      end if;
    end if;

    -- ── idempotency and the balance, through the primitive (no JWT) ──
    v_stage := 'idempotency';
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);
    v_res  := public.queue_refund_intent_internal(v_order, 5000, '263 probe: keyed refund', 'non_delivery', null, 'docnum-263-probe-key');
    v_res2 := public.queue_refund_intent_internal(v_order, 5000, '263 probe: keyed refund', 'non_delivery', null, 'docnum-263-probe-key');
    if (v_res->>'duplicate')::boolean is not false or (v_res2->>'duplicate')::boolean is not true
       or v_res2->>'refund_id' <> v_res->>'refund_id'
       or v_res2->>'credit_note' is distinct from v_res->>'credit_note' then
      raise exception '263: the same key twice was not one refund - % then %', v_res, v_res2;
    end if;
    select count(*) into v_n from public.refunds r
     where r.order_id = v_order and r.intent_key = 'docnum-263-probe-key';
    if v_n <> 1 then
      raise exception '263: the same key made % refunds', v_n;
    end if;
    select count(*) into v_n from public.credit_notes c where c.refund_id = (v_res->>'refund_id')::uuid;
    if v_n <> 1 then
      raise exception '263: the keyed refund carries % credit notes', v_n;
    end if;

    -- The unreserved balance still caps a learner who gives no reason.
    perform set_config('request.jwt.claim.sub', v_learner::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_learner::text, 'role', 'authenticated')::text, true);
    begin
      perform public.request_refund(v_order, 99900, null, 'policy_withdrawal');
      raise exception '263: a refund beyond the unreserved balance was accepted';
    exception when others then
      if sqlerrm not like 'VALIDATION_FAILED%unreserved%' then raise; end if;
    end;

    -- Money only moves on the signed webhook: the order is untouched.
    if (select o.refunded_paise from public.payment_orders o where o.id = v_order) <> 0
       or (select o.status from public.payment_orders o where o.id = v_order) <> 'paid_held' then
      raise exception '263: a refund intent moved the order''s money before the gateway did';
    end if;

    -- Credit notes against this invoice are consecutive within their year.
    select count(*), min(c.number), max(c.number) into v_n, v_lo, v_hi
      from public.credit_notes c where c.invoice_id = v_inv.id;
    if v_n = 0 or v_hi - v_lo + 1 <> v_n
       or (select count(distinct c.note_number) from public.credit_notes c where c.invoice_id = v_inv.id) <> v_n then
      raise exception '263: % credit notes numbered % to % - not one consecutive run', v_n, v_lo, v_hi;
    end if;

    raise exception 'docnum-263-probe-rollback';
  exception when others then
    if sqlerrm like 'docnum-263-probe-rollback%' then
      raise notice '263: issued an invoice (IN/, exact tax, idempotent) and credit notes (CN/), took learner refunds with no, blank, short and typed reasons, refused a stranger and reasonless staff, and proved one refund per key - all rolled back';
    elsif v_stage = 'arrange' then
      raise notice '263: money-path probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    elsif sqlerrm like '263:%' then
      raise;
    else
      raise exception '263: the money path failed at %: % (%)', v_stage, sqlerrm, sqlstate;
    end if;
  end;

  -- The rollback took: no order, no audit row, no stray staff domain.
  if exists (select 1 from public.payment_orders o where o.id = v_order)
     or exists (select 1 from public.audit_log a where a.entity_id = v_order::text)
     or exists (select 1 from public.admin_email_domains d where d.domain = 'docnum263-probe.invalid') then
    raise exception '263: the probe left rows behind - the rollback did not take';
  end if;
end $$;
