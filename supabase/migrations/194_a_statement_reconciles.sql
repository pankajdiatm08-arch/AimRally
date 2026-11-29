-- ═══════════════════════════════════════════════════════════════════════
--  194 — A STATEMENT MUST RECONCILE ON ITS OWN FACE
-- ═══════════════════════════════════════════════════════════════════════
--
--  ⚠️  THE EARNINGS SCREEN SHOWED FOUR NUMBERS THAT DID NOT ADD UP:
--
--          Gross          ₹450
--          Platform fee    ₹50
--          TDS              ₹0
--          Net to you     ₹450        ← 450 − 50 − 0 = 400, not 450
--
--      Reported from the screenshot set by the owner's reviewer, who was
--      right to call it a blocker: "It may have a legitimate underlying
--      explanation, but the UI currently doesn't explain one. For financial
--      UI, that's enough."
--
--      THE MONEY WAS NEVER WRONG. `payouts.amount_paise` is
--      `mentor_amount_paise − refunded − already_paid_out` (023), so it is
--      ALREADY net of the platform fee. `net = gross − tds` was therefore
--      arithmetically correct — for a definition of "gross" that the screen
--      never stated, while printing the fee directly underneath it as though
--      it were about to be subtracted.
--
--      A partner reading that concludes one of two things: the fee was not
--      actually charged, or the net is wrong. Both are worse than the truth.
--
--  THE FIX IS THE INVARIANT THE REVIEWER ASKED FOR, AND NOTHING MORE:
--
--          gross − platform fee − TDS = net
--
--      `net_paise` is UNCHANGED — it is still the sum of what actually
--      reached their account. Only the top line changes, from "the partner's
--      share" to "what learners paid", which is the number the other two
--      lines are deductions from. No money semantics move; the statement
--      just stops implying a subtraction it was not doing.
--
--  ⚠️  AND A SECOND DEFECT, FOUND WHILE READING IT: THE PLATFORM FEE WAS
--      DOUBLE-COUNTED ON ANY ORDER PAID IN MORE THAN ONE TRANCHE.
--
--          select sum(o.platform_fee_paise)
--          from payouts p join payment_orders o on o.id = p.order_id
--
--      That is one row PER PAYOUT, summing the ORDER's whole fee each time.
--      An order released in two tranches counted its fee twice; three
--      tranches, three times. Tranches are not hypothetical — the seed has
--      them, the release path in 023 is explicitly written to release an
--      order in parts, and `/orders/[id]/tranches` is a page.
--
--      The fee is now attributed PROPORTIONALLY to the payout it belongs
--      to, which is also the only answer that stays correct when an order's
--      tranches straddle two financial years — the whole-order fee would
--      otherwise land entirely in whichever year is asked about, in both.
--
--  ⚠️  Rebuilt from 027 verbatim except for the three lines that change.
--      `verify:redefinitions` diffs against the version in force precisely
--      because rebuilding from an older copy is how behaviour gets silently
--      dropped — see `record_payment_event`, rebuilt from 019 instead of 137
--      and nearly losing refund settlement.

create or replace function public.earnings_statement(
  p_mentor_id uuid,
  p_financial_year text
)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_payouts   bigint := 0;   -- what actually reached them, pre-TDS
  v_gross     bigint := 0;   -- what learners paid, for the same payouts
  v_tds       bigint := 0;
  v_fees      bigint := 0;
  v_ledger    bigint := 0;
  v_ident     public.tax_identity%rowtype;
  v_lines     json;
begin
  -- The mentor, or a finance admin. Nobody else's earnings, ever.
  if v_uid is distinct from p_mentor_id and not public.has_scope('finance') then
    raise exception 'FORBIDDEN';
  end if;

  select coalesce(sum(p.amount_paise), 0),
         coalesce(sum(p.tds_paise), 0)
    into v_payouts, v_tds
  from public.payouts p
  where p.mentor_id = p_mentor_id
    and p.status = 'paid'
    and public.financial_year_of(p.paid_at::date) = p_financial_year;

  /*
   * ⚠️  PROPORTIONAL, NOT `sum(o.platform_fee_paise)`.
   *
   *     The fee belongs to the ORDER; the payout is a part of it. Summing
   *     the order's fee once per payout row double-counts every
   *     multi-tranche order, and attributing the whole fee to one year
   *     misstates both years when tranches straddle a year end.
   *
   *     `nullif(…, 0)` rather than a guard: a zero mentor_amount cannot
   *     have produced a paid payout, and dividing by it should yield null
   *     -> 0 rather than raise inside a statement. Integer paise
   *     throughout (rule 1); the rounding residue is bounded by one paisa
   *     per payout and can never touch `net`, which is not derived from
   *     this number.
   */
  select coalesce(sum(
           round(
             o.platform_fee_paise::numeric
             * p.amount_paise::numeric
             / nullif(o.mentor_amount_paise, 0)::numeric
           )
         ), 0)::bigint
    into v_fees
  from public.payouts p
  join public.payment_orders o on o.id = p.order_id
  where p.mentor_id = p_mentor_id
    and p.status = 'paid'
    and public.financial_year_of(p.paid_at::date) = p_financial_year;

  -- The top line is now what the deductions are deductions FROM.
  v_gross := v_payouts + v_fees;

  select coalesce(sum(l.tds_paise), 0) into v_ledger
  from public.tds_ledger l
  join public.payouts p on p.id = l.payout_id
  where l.mentor_id = p_mentor_id
    and l.financial_year = p_financial_year
    and p.status = 'paid';

  if v_tds <> v_ledger then
    raise exception
      'CONFLICT: statement TDS % does not match the ledger % - refusing to render a statement somebody may file a return on',
      v_tds, v_ledger;
  end if;

  select coalesce(json_agg(json_build_object(
           'payout_id', p.id,
           'paid_at', p.paid_at,
           'session_id', p.session_id,
           'session_title', s.title,
           'gross_paise', p.amount_paise,
           'tds_paise', p.tds_paise,
           'net_paise', coalesce(p.net_paise, p.amount_paise - p.tds_paise)
         ) order by p.paid_at), '[]'::json) into v_lines
  from public.payouts p
  left join public.sessions s on s.id = p.session_id
  where p.mentor_id = p_mentor_id
    and p.status = 'paid'
    and public.financial_year_of(p.paid_at::date) = p_financial_year;

  select * into v_ident from public.tax_identity where id;

  return json_build_object(
    'mentor_id', p_mentor_id,
    'financial_year', p_financial_year,
    'gross_paise', v_gross,
    'platform_fee_paise', v_fees,
    'tds_paise', v_tds,
    -- Unchanged in value: still exactly what reached their account, less
    -- TDS. It is now also `gross − fee − tds`, so the four numbers on the
    -- screen reconcile without a footnote.
    'net_paise', v_gross - v_fees - v_tds,
    'payouts', v_lines,
    -- Null until the entity registers. A statement must never print a
    -- placeholder TAN, for the same reason an invoice must not print a
    -- placeholder GSTIN.
    'legal_name', v_ident.legal_name,
    'gstin', v_ident.gstin,
    'tan', v_ident.tan);
end;
$$;

comment on function public.earnings_statement(uuid, text) is
  'Annual earnings statement. gross - platform fee - TDS = net, on its face. '
  'Fee is attributed proportionally per payout, so multi-tranche orders are '
  'not counted twice and tranches straddling a year end land in the right year.';
