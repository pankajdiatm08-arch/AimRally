-- ═══════════════════════════════════════════════════════════════════════
-- 072 — SAFE RAZORPAY ROUTE PAYOUT-ONBOARDING HANDOFF
--
-- MentorPool never collects a bank account, IFSC or PAN. A Learning Partner
-- asks to be onboarded; an authorised finance operator completes KYC in the
-- Razorpay dashboard (or a future approved Partner API) and records only the
-- opaque acc_... linked-account reference and provider verdict here.
-- ═══════════════════════════════════════════════════════════════════════

insert into public.feature_flags(
  key,enabled,description,label,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values (
  'enablePayoutOnboarding',false,
  'Verified Learning Partners may request Razorpay Route onboarding. Bank, IFSC and PAN data remain entirely at the payment provider; MentorPool stores only the opaque linked-account reference and KYC verdict.',
  'Razorpay payout onboarding','money','high','beta',
  false,null,false,true,true
) on conflict(key) do update set
  description=excluded.description,label=excluded.label,category=excluded.category,
  risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,
  is_guardrail=excluded.is_guardrail,is_connected=excluded.is_connected;

create table public.payout_onboarding_requests(
  id uuid primary key default gen_random_uuid(),
  mentor_id uuid not null references public.profiles(id) on delete cascade,
  provider text not null default 'razorpay' check(provider='razorpay'),
  status text not null default 'requested' check(status in (
    'requested','awaiting_provider','linked','rejected','cancelled'
  )),
  mentor_note text check(mentor_note is null or length(mentor_note)<=500),
  gateway_account_ref text check(gateway_account_ref is null or gateway_account_ref ~ '^acc_[A-Za-z0-9]+$'),
  kyc_status text check(kyc_status is null or kyc_status in ('pending','verified','rejected')),
  operator_note text check(operator_note is null or length(operator_note)<=1200),
  requested_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.profiles(id) on delete set null
);
create unique index idx_payout_onboarding_one_open on public.payout_onboarding_requests(mentor_id)
where status in ('requested','awaiting_provider');
create index idx_payout_onboarding_queue on public.payout_onboarding_requests(status,requested_at);
create trigger trg_touch_payout_onboarding_requests before update on public.payout_onboarding_requests
for each row execute function public.touch_updated_at();
alter table public.payout_onboarding_requests enable row level security;
create policy payout_onboarding_owner_read on public.payout_onboarding_requests
for select using(mentor_id=auth.uid() or public.has_scope('finance'));

create or replace function public.request_payout_onboarding(p_note text default null)
returns json language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_id uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.learner_credential_flag_on('enablePayoutOnboarding','mentor') then raise exception 'FEATURE_DISABLED'; end if;
  if not public.is_verified_mentor(v_uid) then raise exception 'VERIFICATION_REQUIRED'; end if;
  if exists(select 1 from public.payout_accounts where user_id=v_uid and kyc_status='verified') then raise exception 'CONFLICT: payout account is already verified'; end if;
  select id into v_id from public.payout_onboarding_requests
  where mentor_id=v_uid and status in ('requested','awaiting_provider') order by requested_at desc limit 1;
  if v_id is not null then return json_build_object('id',v_id,'duplicate',true); end if;
  insert into public.payout_onboarding_requests(mentor_id,mentor_note)
  values(v_uid,nullif(trim(p_note),'')) returning id into v_id;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(v_uid,'mentor','payout_onboarding.requested','payout_onboarding_request',v_id::text,
    jsonb_build_object('provider','razorpay'));
  return json_build_object('id',v_id,'duplicate',false);
end;$$;

create or replace function public.my_payout_onboarding_request()
returns table(
  id uuid,status text,provider text,mentor_note text,operator_note text,
  kyc_status text,requested_at timestamptz,updated_at timestamptz,resolved_at timestamptz
) language sql stable security definer set search_path=public as $$
  select r.id,r.status,r.provider,r.mentor_note,r.operator_note,r.kyc_status,
    r.requested_at,r.updated_at,r.resolved_at
  from public.payout_onboarding_requests r where r.mentor_id=auth.uid()
  order by r.requested_at desc limit 1
$$;

create or replace function public.admin_list_payout_onboarding(p_status text default null,p_limit integer default 100)
returns table(
  id uuid,mentor_id uuid,mentor_name text,mentor_username text,status text,provider text,
  mentor_note text,operator_note text,kyc_status text,requested_at timestamptz,updated_at timestamptz
) language plpgsql stable security definer set search_path=public as $$
begin
  if not public.has_scope('finance') then raise exception 'SCOPE_REQUIRED'; end if;
  return query
  select r.id,r.mentor_id,p.full_name,p.username,r.status,r.provider,r.mentor_note,
    r.operator_note,r.kyc_status,r.requested_at,r.updated_at
  from public.payout_onboarding_requests r join public.profiles p on p.id=r.mentor_id
  where p_status is null or r.status=p_status
  order by case when r.status='requested' then 0 when r.status='awaiting_provider' then 1 else 2 end,
    r.requested_at asc limit least(greatest(coalesce(p_limit,100),1),500);
end;$$;

create or replace function public.admin_resolve_payout_onboarding(
  p_request_id uuid,p_action text,p_gateway_account_ref text,p_kyc_status text,p_note text
) returns void language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_req public.payout_onboarding_requests%rowtype;
begin
  if not public.has_scope('finance') then raise exception 'SCOPE_REQUIRED'; end if;
  if p_action not in ('awaiting_provider','link','reject') then raise exception 'VALIDATION_FAILED'; end if;
  if p_note is null or length(trim(p_note))<5 then raise exception 'REASON_REQUIRED'; end if;
  select * into v_req from public.payout_onboarding_requests where id=p_request_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_req.status not in ('requested','awaiting_provider') then raise exception 'CONFLICT'; end if;

  if p_action='link' then
    if p_gateway_account_ref is null or trim(p_gateway_account_ref) !~ '^acc_[A-Za-z0-9]+$' then raise exception 'VALIDATION_FAILED'; end if;
    if p_kyc_status not in ('pending','verified','rejected') then raise exception 'VALIDATION_FAILED'; end if;
    insert into public.payout_accounts(user_id,gateway_account_ref,gateway,kyc_status,kyc_note)
    values(v_req.mentor_id,trim(p_gateway_account_ref),'razorpay',p_kyc_status,trim(p_note))
    on conflict(user_id) do update set gateway_account_ref=excluded.gateway_account_ref,
      gateway=excluded.gateway,kyc_status=excluded.kyc_status,kyc_note=excluded.kyc_note,updated_at=now();
    update public.payout_onboarding_requests set status='linked',gateway_account_ref=trim(p_gateway_account_ref),
      kyc_status=p_kyc_status,operator_note=trim(p_note),resolved_at=now(),resolved_by=v_uid where id=p_request_id;
  elsif p_action='awaiting_provider' then
    update public.payout_onboarding_requests set status='awaiting_provider',operator_note=trim(p_note),
      resolved_by=v_uid where id=p_request_id;
  else
    update public.payout_onboarding_requests set status='rejected',kyc_status='rejected',operator_note=trim(p_note),
      resolved_at=now(),resolved_by=v_uid where id=p_request_id;
  end if;

  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason,metadata)
  values(v_uid,'admin','payout_onboarding.'||p_action,'payout_onboarding_request',p_request_id::text,trim(p_note),
    jsonb_build_object('mentor_id',v_req.mentor_id,'kyc_status',p_kyc_status,
      'gateway_reference_recorded',p_action='link'));
end;$$;

revoke all on function public.request_payout_onboarding(text) from public;
revoke all on function public.my_payout_onboarding_request() from public;
revoke all on function public.admin_list_payout_onboarding(text,integer) from public;
revoke all on function public.admin_resolve_payout_onboarding(uuid,text,text,text,text) from public;
grant execute on function public.request_payout_onboarding(text) to authenticated;
grant execute on function public.my_payout_onboarding_request() to authenticated;
grant execute on function public.admin_list_payout_onboarding(text,integer) to authenticated;
grant execute on function public.admin_resolve_payout_onboarding(uuid,text,text,text,text) to authenticated;
