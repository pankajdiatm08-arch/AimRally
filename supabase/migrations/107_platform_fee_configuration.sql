-- ═══════════════════════════════════════════════════════════════════════
--  107 — C1: THE TAKE RATE BECOMES CONFIGURATION
--
--  ⚠️  REVENUE WAS AN ENVIRONMENT VARIABLE.
--
--      `PLATFORM_FEE_BPS = Number(process.env.PLATFORM_FEE_BPS ?? "0")`
--
--      One global number, defaulting to zero, changeable only by redeploy.
--      This codebase moved rate limits, tax rates, refund policies and 133
--      feature flags into runtime rows precisely so an operator could change
--      behaviour without shipping. The single number that decides whether
--      the company earns anything was the exception.
--
--      It also could not price two markets. A ₹99 exam seat and a ₹7,000
--      professional group are the same mechanic at ~70x the revenue per
--      unit of operational effort. A flat global rate makes one unviable
--      and the other underpriced, and there is no third setting that fixes
--      both.
--
--  SHAPE COPIED DELIBERATELY FROM `tax_rates` (021): effective-dated, in
--  basis points, resolved at order creation. Last quarter's orders keep
--  last quarter's rate because the rate is looked up by date, not read from
--  whatever the environment happened to say. `payment_orders` already
--  stores the resulting `platform_fee_paise`, so history was recoverable —
--  what was missing was the POLICY that produced it.
--
--  A rate is NOT a feature flag. Flags fail closed; a missing fee row must
--  fail to ZERO, because charging a commission nobody configured is worse
--  than charging none.
-- ═══════════════════════════════════════════════════════════════════════

create table public.platform_fee_rates (
  id             uuid primary key default gen_random_uuid(),

  -- null = the default rate, applied to any vertical without its own row.
  vertical_key   text references public.verticals(key) on delete cascade,

  fee_bps        int not null check (fee_bps between 0 and 3000),

  effective_from timestamptz not null default now(),
  effective_to   timestamptz,

  note           text,
  set_by         uuid references public.profiles(id),
  created_at     timestamptz not null default now(),

  constraint fee_window_ordered check (effective_to is null or effective_to > effective_from)
);

comment on table public.platform_fee_rates is
  'Effective-dated commission, per vertical. Same discipline as tax_rates: an order resolves the rate that applied on its own date, so changing the rate never rewrites history.';
comment on column public.platform_fee_rates.fee_bps is
  'Basis points. Capped at 3000 (30%) by CHECK — a marketplace taking more than that has a different business, and a fat-fingered 30000 should fail rather than bankrupt a mentor.';
comment on column public.platform_fee_rates.vertical_key is
  'NULL is the platform default. A vertical-specific row overrides it for that vertical only.';

-- At most one open-ended rate per vertical, and one platform default.
create unique index idx_fee_rate_open_vertical
  on public.platform_fee_rates(vertical_key)
  where effective_to is null and vertical_key is not null;
create unique index idx_fee_rate_open_default
  on public.platform_fee_rates((true))
  where effective_to is null and vertical_key is null;
create index idx_fee_rate_lookup
  on public.platform_fee_rates(vertical_key, effective_from desc);

alter table public.platform_fee_rates enable row level security;

-- Readable by anyone: a mentor is entitled to know the commission before
-- they publish, and a learner's invoice decomposes it anyway.
create policy fee_rates_read on public.platform_fee_rates
  for select using (true);

/**
 * The rate that applies to a vertical at a moment in time.
 *
 * Resolution order: a vertical-specific row, then the platform default,
 * then ZERO. Zero is the correct floor — see the header. A session whose
 * vertical has no row and where no default exists takes no commission,
 * which is a revenue miss rather than an over-charge.
 */
create or replace function public.platform_fee_bps_for(
  p_vertical_key text,
  p_at timestamptz default now()
)
returns int
language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select r.fee_bps from public.platform_fee_rates r
      where r.vertical_key = p_vertical_key
        and r.effective_from <= p_at
        and (r.effective_to is null or r.effective_to > p_at)
      order by r.effective_from desc limit 1),
    (select r.fee_bps from public.platform_fee_rates r
      where r.vertical_key is null
        and r.effective_from <= p_at
        and (r.effective_to is null or r.effective_to > p_at)
      order by r.effective_from desc limit 1),
    0
  );
$$;

/** The rate for a specific session, resolved through its vertical. */
create or replace function public.platform_fee_bps_for_session(p_session_id uuid)
returns int
language sql stable security definer set search_path = public
as $$
  select public.platform_fee_bps_for(s.vertical_key, now())
  from public.sessions s where s.id = p_session_id;
$$;

/**
 * Set a rate. Finance scope only — this decides what every mentor is paid.
 *
 * Closes the current open-ended row rather than updating it, so the previous
 * rate remains queryable for reconciliation. A commission change is a fact
 * about a period, not a mutable setting.
 */
create or replace function public.admin_set_platform_fee(
  p_vertical_key text,
  p_fee_bps int,
  p_note text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_prev int;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.has_scope(v_uid, 'finance') then raise exception 'SCOPE_REQUIRED'; end if;
  if p_note is null or length(trim(p_note)) < 3 then raise exception 'REASON_REQUIRED'; end if;
  if p_fee_bps is null or p_fee_bps < 0 or p_fee_bps > 3000 then raise exception 'FEE_OUT_OF_RANGE'; end if;
  if p_vertical_key is not null
     and not exists (select 1 from public.verticals where key = p_vertical_key) then
    raise exception 'UNKNOWN_VERTICAL';
  end if;

  v_prev := public.platform_fee_bps_for(p_vertical_key, v_now);

  update public.platform_fee_rates
     set effective_to = v_now
   where effective_to is null
     and vertical_key is not distinct from p_vertical_key;

  insert into public.platform_fee_rates (vertical_key, fee_bps, effective_from, note, set_by)
  values (p_vertical_key, p_fee_bps, v_now, p_note, v_uid);

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', 'platform_fee.changed', 'vertical',
          coalesce(p_vertical_key, '*'), p_note,
          jsonb_build_object('from_bps', v_prev, 'to_bps', p_fee_bps));

  return json_build_object('vertical_key', p_vertical_key, 'fee_bps', p_fee_bps, 'previous_bps', v_prev);
end;
$$;

/** Every current rate, for the finance console. */
create or replace function public.platform_fee_schedule()
returns table(vertical_key text, vertical_label text, fee_bps int, effective_from timestamptz, note text)
language sql stable security definer set search_path = public
as $$
  select r.vertical_key,
         coalesce(v.label, 'All verticals (default)'),
         r.fee_bps, r.effective_from, r.note
  from public.platform_fee_rates r
  left join public.verticals v on v.key = r.vertical_key
  where r.effective_to is null
  order by (r.vertical_key is not null), r.vertical_key;
$$;

-- ── Seed: an explicit 0% default ───────────────────────────────────────
--  Written as a row rather than left absent so the finance console shows a
--  rate that exists and can be changed, instead of an empty table that
--  looks like a broken feature. Behaviour is identical to V16's default.
insert into public.platform_fee_rates (vertical_key, fee_bps, note)
values (null, 0, 'V17 initial: no commission while the product is free to operate.')
on conflict do nothing;

insert into public.feature_flags(
  key,enabled,label,description,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values
 ('enablePlatformFee',false,'Platform commission',
  'Resolve the take rate from platform_fee_rates at checkout. OFF keeps the effective rate at zero regardless of configured rows, so a rate can be staged and reviewed before it charges anyone.',
  'money','high','beta',null,null,false,true,true)
on conflict (key) do nothing;
