-- =====================================================================
-- 134 - Configurable commission rules + server-side fee authority
--
-- Business goals:
--   * keep the existing effective-dated global / vertical base rate;
--   * add operator-defined rules without shipping code;
--   * allow mentor-, session-, vertical-, amount-, recurring-series- and
--     prior-incident targeting;
--   * preserve a global + per-user feature-flag kill/rollout boundary;
--   * NEVER trust a browser-supplied fee percentage when money is split.
--
-- The caller-facing payment RPC signatures retain p_platform_fee_bps only
-- for rolling compatibility. The argument is intentionally ignored. The
-- database resolves the commission from the session/order facts itself.
-- =====================================================================

create table public.platform_fee_rules (
  id                       uuid primary key default gen_random_uuid(),
  name                     text not null check (length(trim(name)) between 3 and 120),
  priority                 int not null default 100 check (priority between -100000 and 100000),
  enabled                  boolean not null default true,
  fee_bps                  int not null check (fee_bps between 0 and 3000),

  -- Optional target selectors. NULL means "any" for that dimension.
  session_id               uuid references public.sessions(id) on delete cascade,
  mentor_id                uuid references public.profiles(id) on delete cascade,
  vertical_key             text references public.verticals(key) on delete cascade,

  -- Amount refers to the effective per-seat / quoted session amount. The
  -- upper bound is exclusive so max_amount_paise=50000 means "< Rs 500".
  min_amount_paise         int check (min_amount_paise is null or min_amount_paise >= 0),
  max_amount_paise         int check (max_amount_paise is null or max_amount_paise > 0),

  -- 1-based session position and total series size. These are independently
  -- optional, so an operator can express "first occurrence of any series"
  -- or "occurrence 3+ only when the series has 4+ classes".
  min_series_index         int check (min_series_index is null or min_series_index >= 1),
  max_series_index         int check (max_series_index is null or max_series_index >= 1),
  min_series_occurrences   int check (min_series_occurrences is null or min_series_occurrences >= 2),
  max_series_occurrences   int check (max_series_occurrences is null or max_series_occurrences >= 2),

  -- Historical mentor reliability trigger. A cancellation counts only when
  -- cancelled_by is the mentor; admin/platform cancellations do not penalise
  -- the mentor. mentor_no_show is the protected state from migrations 128/132.
  mentor_incident_kind     text check (mentor_incident_kind is null or mentor_incident_kind in ('cancelled','no_show','cancelled_or_no_show')),
  min_mentor_incidents     int check (min_mentor_incidents is null or min_mentor_incidents >= 1),
  incident_lookback_days   int check (incident_lookback_days is null or incident_lookback_days between 1 and 3650),

  effective_from           timestamptz not null default now(),
  effective_to             timestamptz,
  note                     text,
  set_by                   uuid references public.profiles(id),
  created_at               timestamptz not null default now(),

  constraint platform_fee_rule_amount_window check (
    min_amount_paise is null or max_amount_paise is null or min_amount_paise < max_amount_paise
  ),
  constraint platform_fee_rule_series_index_window check (
    min_series_index is null or max_series_index is null or min_series_index <= max_series_index
  ),
  constraint platform_fee_rule_series_size_window check (
    min_series_occurrences is null or max_series_occurrences is null or min_series_occurrences <= max_series_occurrences
  ),
  constraint platform_fee_rule_incident_pair check (
    (mentor_incident_kind is null and min_mentor_incidents is null and incident_lookback_days is null)
    or (mentor_incident_kind is not null and min_mentor_incidents is not null)
  ),
  constraint platform_fee_rule_effective_window check (
    effective_to is null or effective_to > effective_from
  )
);

create index idx_platform_fee_rules_resolution
  on public.platform_fee_rules(enabled, priority desc, effective_from desc)
  where effective_to is null;
create index idx_platform_fee_rules_mentor on public.platform_fee_rules(mentor_id, priority desc);
create index idx_platform_fee_rules_vertical on public.platform_fee_rules(vertical_key, priority desc);
create index idx_platform_fee_rules_session on public.platform_fee_rules(session_id, priority desc);

alter table public.platform_fee_rules enable row level security;
create policy platform_fee_rules_finance_read on public.platform_fee_rules
  for select using (public.has_scope('finance'));

comment on table public.platform_fee_rules is
  'Effective-dated, priority-ordered commission rules. First matching active rule wins; platform_fee_rates remains the final global/vertical fallback.';
comment on column public.platform_fee_rules.priority is
  'Higher number wins. Operators can add a narrower rule above a broad one without changing application code.';
comment on column public.platform_fee_rules.max_amount_paise is
  'Exclusive advertised per-seat session-price upper bound. 50000 means a session priced strictly below Rs 500.';

-- Snapshot the policy that produced each money split. Historical orders stay
-- explainable even after an operator retires or replaces a rule.
alter table public.payment_orders
  add column if not exists platform_fee_bps int check (platform_fee_bps is null or platform_fee_bps between 0 and 3000),
  add column if not exists platform_fee_rule_id uuid references public.platform_fee_rules(id);

comment on column public.payment_orders.platform_fee_rule_id is
  'Internal finance/audit link to the immutable commission rule version. Party-readable orders intentionally do not snapshot private rule names or incident reasons.';

-- Global master/rollout + mentor-specific user override. Commission is a
-- property of the partner being paid, not of whichever learner happens to
-- buy a seat, so user targeting resolves against the session mentor.
create or replace function public.platform_fee_enabled_for_mentor(p_mentor_id uuid)
returns boolean
language plpgsql stable security definer set search_path = public
as $$
declare
  v_flag public.feature_flags%rowtype;
  v_override boolean;
  v_has_override boolean := false;
begin
  select * into v_flag from public.feature_flags where key = 'enablePlatformFee';
  if v_flag.key is null then return false; end if;

  if coalesce(v_flag.rollout, case when v_flag.enabled then 'all' else 'none' end) = 'none' then
    return false;
  end if;

  select o.enabled, true into v_override, v_has_override
    from public.feature_flag_user_overrides o
   where o.flag_key = 'enablePlatformFee' and o.user_id = p_mentor_id;

  if v_has_override then return v_override; end if;
  if coalesce(v_flag.rollout, case when v_flag.enabled then 'all' else 'none' end) = 'listed' then
    return false;
  end if;
  return coalesce(v_flag.mentor_enabled, v_flag.enabled, false);
end;
$$;

-- One authoritative quote. All payment-creation functions call this inside
-- Postgres; browser/application fee inputs cannot influence the result.
create or replace function public.platform_fee_quote_for_session(
  p_session_id uuid,
  p_amount_paise int default null,
  p_at timestamptz default now()
)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_session public.sessions%rowtype;
  v_amount int;
  v_series_occurrences int;
  v_incidents int;
  v_rate int;
  r public.platform_fee_rules%rowtype;
begin
  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND: no such session'; end if;

  -- Amount-window rules describe the session's advertised per-seat price, not
  -- a temporary late-join residual or a multi-seat basket total. The caller
  -- amount remains in the signature for compatibility; fee arithmetic still
  -- applies the selected percentage to the amount actually being charged.
  v_amount := v_session.price_paise;
  if v_amount < 0 then raise exception 'VALIDATION_FAILED: amount cannot be negative'; end if;

  if not public.platform_fee_enabled_for_mentor(v_session.mentor_id) then
    return json_build_object(
      'fee_bps', 0, 'rule_id', null, 'rule_name', 'Commission disabled',
      'reason', 'enablePlatformFee is off for this Learning Partner', 'source', 'feature_flag'
    );
  end if;

  if v_session.series_id is not null then
    select ss.occurrences into v_series_occurrences
      from public.session_series ss where ss.id = v_session.series_id;
  end if;

  for r in
    select x.* from public.platform_fee_rules x
     where x.enabled
       and x.effective_from <= p_at
       and (x.effective_to is null or x.effective_to > p_at)
       and (x.session_id is null or x.session_id = v_session.id)
       and (x.mentor_id is null or x.mentor_id = v_session.mentor_id)
       and (x.vertical_key is null or x.vertical_key = v_session.vertical_key)
       and (x.min_amount_paise is null or v_amount >= x.min_amount_paise)
       and (x.max_amount_paise is null or v_amount < x.max_amount_paise)
       and (x.min_series_index is null or coalesce(v_session.series_index, 0) >= x.min_series_index)
       and (x.max_series_index is null or coalesce(v_session.series_index, 0) <= x.max_series_index)
       and (x.min_series_occurrences is null or coalesce(v_series_occurrences, 0) >= x.min_series_occurrences)
       and (x.max_series_occurrences is null or coalesce(v_series_occurrences, 0) <= x.max_series_occurrences)
     order by x.priority desc, x.effective_from desc, x.created_at desc, x.id
  loop
    if r.min_mentor_incidents is not null then
      select count(*)::int into v_incidents
      from public.sessions s
      where s.mentor_id = v_session.mentor_id
        and s.id <> v_session.id
        and (
          (r.mentor_incident_kind in ('cancelled','cancelled_or_no_show')
            and s.status = 'cancelled' and s.cancelled_by = v_session.mentor_id)
          or
          (r.mentor_incident_kind in ('no_show','cancelled_or_no_show')
            and s.status = 'mentor_no_show')
        )
        and coalesce(s.cancelled_at, s.scheduled_at) < p_at
        and (
          r.incident_lookback_days is null
          or coalesce(s.cancelled_at, s.scheduled_at) >= p_at - make_interval(days => r.incident_lookback_days)
        );
      if coalesce(v_incidents, 0) < r.min_mentor_incidents then continue; end if;
    end if;

    return json_build_object(
      'fee_bps', r.fee_bps,
      'rule_id', r.id,
      'rule_name', r.name,
      'reason', coalesce(r.note, 'Matched configured commission rule'),
      'source', 'rule',
      'priority', r.priority
    );
  end loop;

  v_rate := public.platform_fee_bps_for(v_session.vertical_key, p_at);
  return json_build_object(
    'fee_bps', v_rate,
    'rule_id', null,
    'rule_name', case when v_rate = 0 then 'No matching commission rule' else 'Base commission rate' end,
    'reason', case when v_rate = 0 then 'No rule or non-zero global/vertical base rate matched' else 'Global/vertical effective-dated base rate' end,
    'source', 'base_rate'
  );
end;
$$;

create or replace function public.platform_fee_bps_for_session(p_session_id uuid)
returns int
language sql stable security definer set search_path = public
as $$
  select coalesce((public.platform_fee_quote_for_session(p_session_id, null, now())->>'fee_bps')::int, 0);
$$;

-- Finance-console projection. Risk/mentor-targeting rules are intentionally
-- not public catalogue data.
create or replace function public.platform_fee_rules_current()
returns table(
  id uuid, name text, priority int, enabled boolean, fee_bps int,
  session_id uuid, mentor_id uuid, vertical_key text,
  min_amount_paise int, max_amount_paise int,
  min_series_index int, max_series_index int,
  min_series_occurrences int, max_series_occurrences int,
  mentor_incident_kind text, min_mentor_incidents int, incident_lookback_days int,
  effective_from timestamptz, note text, set_by uuid
)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.has_scope('finance') then raise exception 'SCOPE_REQUIRED'; end if;
  return query
  select r.id,r.name,r.priority,r.enabled,r.fee_bps,
         r.session_id,r.mentor_id,r.vertical_key,
         r.min_amount_paise,r.max_amount_paise,
         r.min_series_index,r.max_series_index,
         r.min_series_occurrences,r.max_series_occurrences,
         r.mentor_incident_kind,r.min_mentor_incidents,r.incident_lookback_days,
         r.effective_from,r.note,r.set_by
  from public.platform_fee_rules r
  where r.effective_to is null
  order by r.priority desc,r.created_at desc;
end;
$$;

-- Add or replace a rule. Editing closes the old version and inserts a new
-- row, preserving policy history rather than mutating it in place.
create or replace function public.admin_save_platform_fee_rule(
  p_rule_id uuid default null,
  p_name text default null,
  p_priority int default 100,
  p_enabled boolean default true,
  p_fee_bps int default 0,
  p_session_id uuid default null,
  p_mentor_id uuid default null,
  p_vertical_key text default null,
  p_min_amount_paise int default null,
  p_max_amount_paise int default null,
  p_min_series_index int default null,
  p_max_series_index int default null,
  p_min_series_occurrences int default null,
  p_max_series_occurrences int default null,
  p_mentor_incident_kind text default null,
  p_min_mentor_incidents int default null,
  p_incident_lookback_days int default null,
  p_reason text default null
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_new_id uuid;
  v_old public.platform_fee_rules%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.has_scope('finance') then raise exception 'SCOPE_REQUIRED'; end if;
  if p_name is null or length(trim(p_name)) < 3 then raise exception 'VALIDATION_FAILED: rule name is required'; end if;
  if p_reason is null or length(trim(p_reason)) < 5 then raise exception 'REASON_REQUIRED'; end if;
  if p_fee_bps < 0 or p_fee_bps > 3000 then raise exception 'FEE_OUT_OF_RANGE'; end if;

  if p_rule_id is not null then
    select * into v_old from public.platform_fee_rules where id = p_rule_id and effective_to is null for update;
    if not found then raise exception 'NOT_FOUND: active commission rule'; end if;
    update public.platform_fee_rules set effective_to = v_now where id = p_rule_id;
  end if;

  insert into public.platform_fee_rules(
    name,priority,enabled,fee_bps,session_id,mentor_id,vertical_key,
    min_amount_paise,max_amount_paise,min_series_index,max_series_index,
    min_series_occurrences,max_series_occurrences,mentor_incident_kind,
    min_mentor_incidents,incident_lookback_days,effective_from,note,set_by
  ) values (
    trim(p_name),p_priority,coalesce(p_enabled,true),p_fee_bps,p_session_id,p_mentor_id,p_vertical_key,
    p_min_amount_paise,p_max_amount_paise,p_min_series_index,p_max_series_index,
    p_min_series_occurrences,p_max_series_occurrences,p_mentor_incident_kind,
    p_min_mentor_incidents,p_incident_lookback_days,v_now,p_reason,v_uid
  ) returning id into v_new_id;

  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason,metadata)
  values(v_uid,'admin',case when p_rule_id is null then 'platform_fee_rule.created' else 'platform_fee_rule.replaced' end,
         'platform_fee_rule',v_new_id::text,p_reason,
         jsonb_build_object('previous_rule_id',p_rule_id,'fee_bps',p_fee_bps,'priority',p_priority,'enabled',p_enabled));

  return json_build_object('id',v_new_id,'replaced_id',p_rule_id);
end;
$$;

create or replace function public.admin_retire_platform_fee_rule(p_rule_id uuid,p_reason text)
returns json
language plpgsql security definer set search_path = public
as $$
declare v_uid uuid:=auth.uid(); v_row public.platform_fee_rules%rowtype; begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.has_scope('finance') then raise exception 'SCOPE_REQUIRED'; end if;
  if p_reason is null or length(trim(p_reason)) < 5 then raise exception 'REASON_REQUIRED'; end if;
  select * into v_row from public.platform_fee_rules where id=p_rule_id and effective_to is null for update;
  if not found then raise exception 'NOT_FOUND: active commission rule'; end if;
  update public.platform_fee_rules set effective_to=now(),enabled=false where id=p_rule_id;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason,metadata)
  values(v_uid,'admin','platform_fee_rule.retired','platform_fee_rule',p_rule_id::text,p_reason,
         jsonb_build_object('name',v_row.name,'fee_bps',v_row.fee_bps,'priority',v_row.priority));
  return json_build_object('id',p_rule_id,'retired',true);
end; $$;

-- Seed the requested policy examples. Higher priority wins.
-- 1) Any prior mentor cancellation/no-show -> 30%.
insert into public.platform_fee_rules(
  name,priority,fee_bps,mentor_incident_kind,min_mentor_incidents,note
) values (
  'Prior mentor cancellation or no-show',400,3000,'cancelled_or_no_show',1,
  'Risk override: at least one prior mentor-caused cancellation or protected no-show.'
);

-- 2) Four-or-more recurring classes: first 20%, second 10%, third+ 5%.
insert into public.platform_fee_rules(
  name,priority,fee_bps,min_series_index,max_series_index,min_series_occurrences,note
) values
  ('Recurring series - first class',320,2000,1,1,4,'For series with at least four classes: first occurrence.'),
  ('Recurring series - second class',310,1000,2,2,4,'For series with at least four classes: second occurrence.'),
  ('Recurring series - later classes',300,500,3,null,4,'For series with at least four classes: third and later occurrences.');

-- 3) Effective per-seat / quoted session amount strictly below Rs 500 -> 5%.
insert into public.platform_fee_rules(
  name,priority,fee_bps,max_amount_paise,note
) values (
  'Low-ticket session below Rs 500',200,500,50000,
  'Low-ticket commission. Upper bound is exclusive: Rs 500 exactly does not match.'
);

-- Re-declare the latest single-seat order RPC (119) with server-resolved fee.
create or replace function public.create_payment_order(
  p_session_id uuid,
  p_platform_fee_bps int default 0
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_session  public.sessions%rowtype;
  v_fee      integer;
  v_bps      integer;
  v_id       uuid;
  v_existing public.payment_orders%rowtype;
  v_quote    public.chapter_join_requests%rowtype;
  v_amount   integer;
  v_window   boolean;
  v_fee_quote json;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND: no such session'; end if;

  v_window := exists (
    select 1 from public.session_join_windows w
     where w.session_id = p_session_id and now() between w.opens_at and w.closes_at
  );
  if v_session.status not in ('scheduled','confirmed')
     and not (v_session.status = 'live' and v_window) then raise exception 'SESSION_CLOSED'; end if;

  if not exists (
    select 1 from public.session_participants
     where session_id=p_session_id and user_id=v_uid and seat_status<>'released'
  ) then raise exception 'NOT_A_PARTICIPANT: take a seat before paying for it'; end if;

  select * into v_existing from public.payment_orders
   where session_id=p_session_id and learner_id=v_uid;
  if found then
    return json_build_object('order_id',v_existing.id,'amount_paise',v_existing.amount_paise,
      'platform_fee_paise',v_existing.platform_fee_paise,'platform_fee_bps',v_existing.platform_fee_bps,
      'status',v_existing.status,'created',false);
  end if;

  select * into v_quote from public.chapter_join_requests
   where session_id=p_session_id and learner_id=v_uid and status='quoted' and expires_at>now();
  v_amount := coalesce(v_quote.amount_paise,v_session.price_paise);
  if v_amount=0 then raise exception 'CONFLICT: there is nothing left to pay for'; end if;

  -- p_platform_fee_bps is intentionally ignored. The database owns money policy.
  v_fee_quote := public.platform_fee_quote_for_session(p_session_id,v_amount,now());
  v_bps := coalesce((v_fee_quote->>'fee_bps')::int,0);
  v_fee := (v_amount::bigint * v_bps / 10000)::int;

  insert into public.payment_orders(
    session_id,learner_id,mentor_id,amount_paise,platform_fee_paise,mentor_amount_paise,
    platform_fee_bps,platform_fee_rule_id
  ) values (
    p_session_id,v_uid,v_session.mentor_id,v_amount,v_fee,v_amount-v_fee,
    v_bps,nullif(v_fee_quote->>'rule_id','')::uuid
  ) returning id into v_id;

  if v_quote.id is not null then
    insert into public.order_chapters(order_id,chapter_id)
      select v_id,chapter_id from public.chapter_request_items where request_id=v_quote.id;
    update public.chapter_join_requests set order_id=v_id where id=v_quote.id;
  end if;

  return json_build_object('order_id',v_id,'amount_paise',v_amount,
    'platform_fee_paise',v_fee,'platform_fee_bps',v_bps,
    'status','created','created',true,'chapter_request_id',v_quote.id);
end; $$;

-- Multi-seat/payer path: rule matching uses the per-seat session price, then
-- applies the resulting percentage to the complete multi-seat order amount.
create or replace function public.create_seat_order(
  p_session_id uuid,
  p_beneficiaries uuid[],
  p_platform_fee_bps int default 0
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_payer uuid:=auth.uid(); v_session public.sessions%rowtype; v_count int;
  v_amount integer; v_fee integer; v_bps integer; v_id uuid; v_who uuid; v_primary uuid;
  v_fee_quote json;
begin
  if v_payer is null then raise exception 'UNAUTHENTICATED'; end if;
  v_count:=coalesce(array_length(p_beneficiaries,1),0);
  if v_count=0 then raise exception 'VALIDATION_FAILED: name at least one person the seat is for'; end if;
  if v_count>10 then raise exception 'VALIDATION_FAILED: at most 10 seats per order'; end if;

  select * into v_session from public.sessions where id=p_session_id;
  if not found then raise exception 'NOT_FOUND: no such session'; end if;
  if v_session.price_paise=0 then raise exception 'CONFLICT: this session is free - there is nothing to pay'; end if;
  if v_session.status not in ('scheduled','confirmed') then raise exception 'SESSION_CLOSED'; end if;
  if (select count(*) from public.session_participants where session_id=p_session_id and seat_status<>'released')+v_count>v_session.capacity then
    raise exception 'SESSION_FULL';
  end if;

  v_primary:=p_beneficiaries[1]; v_amount:=v_session.price_paise*v_count;
  v_fee_quote:=public.platform_fee_quote_for_session(p_session_id,v_session.price_paise,now());
  v_bps:=coalesce((v_fee_quote->>'fee_bps')::int,0);
  v_fee:=(v_amount::bigint*v_bps/10000)::int;

  insert into public.payment_orders(
    session_id,learner_id,payer_user_id,mentor_id,amount_paise,platform_fee_paise,mentor_amount_paise,
    platform_fee_bps,platform_fee_rule_id
  ) values (
    p_session_id,v_primary,v_payer,v_session.mentor_id,v_amount,v_fee,v_amount-v_fee,
    v_bps,nullif(v_fee_quote->>'rule_id','')::uuid
  ) returning id into v_id;

  foreach v_who in array p_beneficiaries loop
    insert into public.order_beneficiaries(order_id,user_id) values(v_id,v_who);
    insert into public.session_participants(session_id,user_id,seat_status)
      values(p_session_id,v_who,'reserved') on conflict(session_id,user_id) do nothing;
  end loop;

  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(v_payer,'learner','order.created','payment_order',v_id::text,
    json_build_object('seats',v_count,'amount_paise',v_amount,'platform_fee_bps',v_bps,
      'platform_fee_rule_id',v_fee_quote->>'rule_id','platform_fee_rule_name',v_fee_quote->>'rule_name',
      'payer_is_beneficiary',v_payer=any(p_beneficiaries))::jsonb);

  return json_build_object('order_id',v_id,'amount_paise',v_amount,
    'platform_fee_paise',v_fee,'platform_fee_bps',v_bps,
    'seats',v_count,'status','created','created',true);
end; $$;

-- Internal resolver details can encode business-risk policy. Browser roles do
-- not call them directly; authenticated users may request only the effective
-- numeric rate through platform_fee_bps_for_session when a server surface
-- needs a preview. Order creation itself always resolves as the function owner.
revoke all on function public.platform_fee_enabled_for_mentor(uuid) from public,anon,authenticated;
revoke all on function public.platform_fee_quote_for_session(uuid,int,timestamptz) from public,anon,authenticated;
revoke all on function public.platform_fee_bps_for_session(uuid) from public,anon;
grant execute on function public.platform_fee_bps_for_session(uuid) to authenticated;

-- Explicit permissions: payment creation is authenticated-only; admin rule
-- mutation cannot be called by anon/public even before the scope check.
revoke all on function public.create_payment_order(uuid,int) from public,anon;
grant execute on function public.create_payment_order(uuid,int) to authenticated;
revoke all on function public.create_seat_order(uuid,uuid[],int) from public,anon;
grant execute on function public.create_seat_order(uuid,uuid[],int) to authenticated;

revoke all on function public.platform_fee_rules_current() from public,anon,authenticated;
grant execute on function public.platform_fee_rules_current() to authenticated;
revoke all on function public.admin_save_platform_fee_rule(uuid,text,int,boolean,int,uuid,uuid,text,int,int,int,int,int,int,text,int,int,text) from public,anon,authenticated;
grant execute on function public.admin_save_platform_fee_rule(uuid,text,int,boolean,int,uuid,uuid,text,int,int,int,int,int,int,text,int,int,text) to authenticated;
revoke all on function public.admin_retire_platform_fee_rule(uuid,text) from public,anon,authenticated;
grant execute on function public.admin_retire_platform_fee_rule(uuid,text) to authenticated;
