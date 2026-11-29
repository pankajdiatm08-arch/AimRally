-- ═══════════════════════════════════════════════════════════════════════
--  203 — TDS IS A SEPARATE, DORMANT PAYOUT CONTROL
-- ═══════════════════════════════════════════════════════════════════════
--
-- GST shown on an invoice and TDS withheld from a Learning Partner payout
-- are separate finance operations. The old `enableTaxOnInvoices` flag was
-- used for both, so switching on invoice tax presentation could silently
-- change the amount transferred to a partner. This migration splits them.
--
-- The new TDS control deliberately ships OFF. `rollout = 'none'` is the
-- authoritative off state; migration 125 derives `enabled` from rollout.
-- It remains visible and switchable in the admin console for a future date
-- when rates, thresholds, ledger identity and operating approval are ready.
-- ═══════════════════════════════════════════════════════════════════════

update public.feature_flags
set label = 'GST on invoices',
    description = 'Show the configured GST breakdown on invoices and credit notes. This does not deduct TDS from Learning Partner payouts.',
    category = 'money',
    risk_level = 'high',
    lifecycle = 'beta',
    is_connected = true,
    parent_key = 'enableInvoices'
where key = 'enableTaxOnInvoices';

insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableTdsDeductions',
  'TDS deductions on payouts',
  'Deduct configured TDS from Learning Partner payouts and show it in earnings statements. Ships off; enable only after finance and compliance configuration is approved.',
  'money', 'high', 'beta',
  'none', false, false, false,
  false, true, 'enablePayouts'
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  learner_enabled = false,
  mentor_enabled = false,
  anonymous_enabled = false,
  is_guardrail = false,
  is_connected = true,
  parent_key = 'enablePayouts',
  rollout = 'none';

-- Fail the migration rather than leave a money-changing control in an
-- ambiguous state. The switch must exist, be connected, and be fully off.
do $$
declare v_tds public.feature_flags%rowtype;
begin
  select * into v_tds
  from public.feature_flags
  where key = 'enableTdsDeductions';

  if not found then
    raise exception '203: enableTdsDeductions was not created';
  end if;
  if v_tds.rollout <> 'none' or v_tds.enabled is not false then
    raise exception '203: TDS must ship off (rollout=%, enabled=%)', v_tds.rollout, v_tds.enabled;
  end if;
  if v_tds.is_connected is not true or v_tds.is_guardrail is not false then
    raise exception '203: TDS must be connected and admin-switchable';
  end if;
  if v_tds.parent_key <> 'enablePayouts' then
    raise exception '203: TDS must be suppressed unless payouts are enabled';
  end if;
end $$;

-- ── The database boundary owns the switch too ─────────────────────────
-- Application code skips this RPC while the flag is off, but an RPC that
-- changes money must also refuse a direct call. Otherwise a stale client,
-- script or future route could bypass the product-layer guard.
--
-- Enabling the flag alone is intentionally not enough: migration 021 ships
-- placeholder tax values and the platform TAN starts null. A finance admin
-- must first install an approved effective-dated TDS rate and TAN. The
-- failure mode is a visible, recoverable unpaid payout — never an unapproved
-- deduction or an overpayment.
create or replace function public.apply_payout_tds(p_payout_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_payout public.payouts%rowtype;
  v_calc   json;
  v_tds    integer;
  v_fy     text := public.financial_year_of(current_date);
  v_flag_on boolean := false;
  v_rate   public.tax_rates%rowtype;
  v_tan    text;
begin
  perform public.require_scope('finance');

  select coalesce(f.enabled, false)
    into v_flag_on
    from public.feature_flags_for_current_user('admin') f
   where f.key = 'enableTdsDeductions';

  if not coalesce(v_flag_on, false) then
    raise exception 'FEATURE_DISABLED: TDS deductions are switched off';
  end if;

  select nullif(btrim(t.tan), '')
    into v_tan
    from public.tax_identity t
   where t.id;

  if v_tan is null then
    raise exception 'CONFIGURATION_REQUIRED: set the platform TAN before enabling TDS deductions';
  end if;

  select * into v_rate
    from public.tax_rates
   where kind = 'tds'
     and effective_from <= current_date
     and (effective_to is null or effective_to > current_date)
   order by effective_from desc
   limit 1;

  if not found then
    raise exception 'CONFIGURATION_REQUIRED: no current TDS rate is configured';
  end if;
  if upper(coalesce(v_rate.note, '')) like '%PLACEHOLDER%' then
    raise exception 'CONFIGURATION_REQUIRED: replace the placeholder TDS rate before enabling deductions';
  end if;

  select * into v_payout
    from public.payouts
   where id = p_payout_id
   for update;
  if not found then
    raise exception 'NOT_FOUND: no such payout';
  end if;

  -- One ledger row per payout, enforced by the unique constraint. Asking
  -- twice while the control is active is a no-op, not a double deduction.
  if exists (select 1 from public.tds_ledger where payout_id = p_payout_id) then
    return json_build_object('payout_id', p_payout_id, 'applied', false,
                             'tds_paise', v_payout.tds_paise,
                             'net_paise', v_payout.net_paise);
  end if;

  if v_payout.status not in ('pending', 'processing', 'failed') then
    raise exception 'CONFLICT: TDS must be finalised before a payout is paid or cancelled';
  end if;

  v_calc := public.compute_payout_tds(v_payout.mentor_id, v_payout.amount_paise);
  v_tds  := (v_calc->>'tds_paise')::integer;

  insert into public.tds_ledger
    (mentor_id, payout_id, financial_year, gross_paise, tds_paise,
     section, rate_bps, cumulative_gross_paise)
  values
    (v_payout.mentor_id, p_payout_id, v_fy, v_payout.amount_paise, v_tds,
     v_rate.code, v_rate.rate_bps,
     (v_calc->>'cumulative_gross_paise')::bigint);

  update public.payouts
     set tds_paise = v_tds,
         net_paise = amount_paise - v_tds
   where id = p_payout_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (auth.uid(), 'admin', 'payout.tds_applied', 'payout', p_payout_id::text,
     jsonb_build_object(
       'gross_paise', v_payout.amount_paise,
       'tds_paise', v_tds,
       'net_paise', v_payout.amount_paise - v_tds,
       'financial_year', v_fy,
       'section', v_rate.code,
       'rate_bps', v_rate.rate_bps,
       'threshold_crossed', (v_calc->>'threshold_crossed')::boolean
     ));

  return json_build_object('payout_id', p_payout_id, 'applied', true,
                           'tds_paise', v_tds,
                           'net_paise', v_payout.amount_paise - v_tds,
                           'threshold_crossed', (v_calc->>'threshold_crossed')::boolean);
end;
$$;

revoke all on function public.apply_payout_tds(uuid) from public;
revoke all on function public.apply_payout_tds(uuid) from anon;
grant execute on function public.apply_payout_tds(uuid) to authenticated;

comment on function public.apply_payout_tds(uuid) is
  'Finance-scoped, feature-gated and fail-closed. Refuses placeholder tax configuration and a missing TAN; writes one immutable TDS ledger row per payout and an audit event.';
