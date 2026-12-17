-- 311 — campaign control transfer and mentor replacement safeguards
--
-- Control is deliberately separate from payment custody.  A campaign owner
-- may manage delivery decisions, but payment capture, refunds and payouts
-- remain platform/payment-provider operations.

alter table public.campaigns
  add column if not exists campaign_owner_id uuid references public.profiles(id) on delete set null,
  add column if not exists teaching_lead_id uuid references public.profiles(id) on delete set null,
  add column if not exists mentor_slots integer not null default 1
    check (mentor_slots between 1 and 10);

update public.campaigns
   set campaign_owner_id = coalesce(campaign_owner_id, originator_id),
       teaching_lead_id = coalesce(teaching_lead_id, mentor_id)
 where campaign_owner_id is null or teaching_lead_id is null;

create index if not exists idx_campaigns_owner on public.campaigns(campaign_owner_id);
create index if not exists idx_campaigns_teaching_lead on public.campaigns(teaching_lead_id);

create table if not exists public.campaign_control_settings (
  id                         integer primary key default 1 check (id = 1),
  enabled                    boolean not null default false,
  max_mentor_slots           integer not null default 3 check (max_mentor_slots between 1 and 10),
  max_replacement_requests   integer not null default 3 check (max_replacement_requests between 0 and 20),
  max_extensions             integer not null default 2 check (max_extensions between 0 and 10),
  extension_days             integer not null default 14 check (extension_days between 1 and 90),
  updated_by                 uuid references public.profiles(id),
  updated_at                 timestamptz not null default now()
);

insert into public.campaign_control_settings(id) values (1) on conflict (id) do nothing;

create table if not exists public.campaign_control_transfers (
  id              uuid primary key default gen_random_uuid(),
  campaign_id     uuid not null references public.campaigns(id) on delete cascade,
  from_user_id    uuid references public.profiles(id) on delete set null,
  to_user_id      uuid references public.profiles(id) on delete set null,
  transfer_kind   text not null check (transfer_kind in ('owner','teaching_lead')),
  reason          text not null check (length(trim(reason)) between 10 and 500),
  created_by      uuid references public.profiles(id) on delete set null,
  created_at      timestamptz not null default now()
);

create index if not exists idx_campaign_control_transfers_campaign
  on public.campaign_control_transfers(campaign_id, created_at desc);

create table if not exists public.campaign_mentor_replacement_requests (
  id               uuid primary key default gen_random_uuid(),
  campaign_id      uuid not null references public.campaigns(id) on delete cascade,
  requested_by     uuid not null references public.profiles(id) on delete cascade,
  replacing_user_id uuid references public.profiles(id) on delete set null,
  requested_slots  integer not null check (requested_slots between 1 and 10),
  reason           text not null check (length(trim(reason)) between 10 and 500),
  status           text not null default 'open'
                   check (status in ('open','fulfilled','cancelled','expired')),
  created_at       timestamptz not null default now(),
  resolved_at      timestamptz
);

create index if not exists idx_campaign_mentor_replacements_campaign
  on public.campaign_mentor_replacement_requests(campaign_id, status, created_at desc);

alter table public.campaign_control_settings enable row level security;
alter table public.campaign_control_transfers enable row level security;
alter table public.campaign_mentor_replacement_requests enable row level security;

drop policy if exists campaign_control_settings_admin on public.campaign_control_settings;
create policy campaign_control_settings_admin on public.campaign_control_settings
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists campaign_control_transfers_party_read on public.campaign_control_transfers;
create policy campaign_control_transfers_party_read on public.campaign_control_transfers
  for select using (
    created_by = auth.uid()
    or from_user_id = auth.uid()
    or to_user_id = auth.uid()
    or public.is_admin()
  );

drop policy if exists campaign_mentor_replacements_party_read on public.campaign_mentor_replacement_requests;
create policy campaign_mentor_replacements_party_read on public.campaign_mentor_replacement_requests
  for select using (
    requested_by = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.campaigns c
      where c.id = campaign_id
        and (c.campaign_owner_id = auth.uid() or c.teaching_lead_id = auth.uid())
    )
  );

-- Existing owner update policy is extended to transferred owners.  The
-- protected-state trigger/RPC rules still govern status and mentor changes.
drop policy if exists campaigns_owner_update on public.campaigns;
create policy campaigns_owner_update on public.campaigns
  for update using (
    campaign_owner_id = auth.uid()
    or originator_id = auth.uid()
    or mentor_id = auth.uid()
    or public.is_admin()
  )
  with check (
    campaign_owner_id = auth.uid()
    or originator_id = auth.uid()
    or mentor_id = auth.uid()
    or public.is_admin()
  );

insert into public.feature_flags(
  key, enabled, description, label, category, risk_level, lifecycle,
  is_guardrail, is_connected, rollout
)
values
  ('enableCampaignOwnershipTransfer', false,
   'Allow audited campaign ownership and teaching-lead transfer before delivery starts.',
   'Campaign ownership transfer', 'learning', 'high', 'beta', true, true, 'none'),
  ('enableCampaignMentorReplacement', false,
   'Allow controlled mentor replacement requests before a class starts.',
   'Campaign mentor replacement', 'learning', 'high', 'beta', true, true, 'none'),
  ('enableCampaignExtensions', false,
   'Allow eligible campaign owners to extend an unfilled campaign within admin limits.',
   'Campaign extensions', 'learning', 'medium', 'beta', true, true, 'none')
on conflict (key) do nothing;

create or replace function public.campaign_delivery_locked(p_campaign_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1
      from public.sessions s
     where s.campaign_id = p_campaign_id
       and (s.scheduled_at <= now() or s.status in ('live','completed','cancelled'))
  );
$$;

-- 265 normally marks a reopen from the mentor_withdraw RPC by the cancelled
-- session timestamp. Campaigns can also be abandoned before a session exists,
-- so this migration adds a transaction-local marker used only by the guarded
-- opt-out RPC below.
create or replace function public.campaign_reopen_is_a_withdrawal(p_campaign_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select current_setting('app.campaign_control_reopen', true) = '1'
      or (
        exists (
          select 1 from public.sessions s
           where s.campaign_id = p_campaign_id
             and s.status = 'cancelled'
             and s.withdrawn_at = now())
        and not exists (
          select 1 from public.sessions s
           where s.campaign_id = p_campaign_id and s.status <> 'cancelled')
      );
$$;

create or replace function public.transfer_campaign_control(
  p_campaign_id uuid,
  p_to_user_id uuid,
  p_kind text,
  p_reason text
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_campaign public.campaigns%rowtype;
  v_from uuid;
  v_target_exists boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.is_admin() and not exists (
    select 1 from public.campaigns c
     where c.id = p_campaign_id and c.campaign_owner_id = v_uid
  ) then raise exception 'FORBIDDEN'; end if;
  if p_kind not in ('owner','teaching_lead') then raise exception 'INVALID_CONTROL_KIND'; end if;
  if length(trim(coalesce(p_reason, ''))) < 10 then raise exception 'REASON_REQUIRED'; end if;
  if public.campaign_delivery_locked(p_campaign_id) then raise exception 'CAMPAIGN_LOCKED'; end if;

  select * into v_campaign from public.campaigns where id = p_campaign_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;

  if p_kind = 'owner' then
    select exists (
      select 1 from public.campaign_members m
       where m.campaign_id = p_campaign_id and m.user_id = p_to_user_id
    ) into v_target_exists;
    if not v_target_exists and not public.is_admin() then raise exception 'TARGET_NOT_A_MEMBER'; end if;
    v_from := v_campaign.campaign_owner_id;
    update public.campaigns set campaign_owner_id = p_to_user_id where id = p_campaign_id;
  else
    select exists (
      select 1 from public.profiles p where p.id = p_to_user_id
    ) into v_target_exists;
    if not v_target_exists then raise exception 'TARGET_NOT_FOUND'; end if;
    v_from := v_campaign.teaching_lead_id;
    update public.campaigns set teaching_lead_id = p_to_user_id, mentor_id = p_to_user_id
      where id = p_campaign_id;
  end if;

  insert into public.campaign_control_transfers
    (campaign_id, from_user_id, to_user_id, transfer_kind, reason, created_by)
  values (p_campaign_id, v_from, p_to_user_id, p_kind, trim(p_reason), v_uid);

  return json_build_object('campaign_id', p_campaign_id, 'kind', p_kind, 'to_user_id', p_to_user_id);
end;
$$;

create or replace function public.request_campaign_mentor_replacement(
  p_campaign_id uuid,
  p_requested_slots integer,
  p_reason text
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_campaign public.campaigns%rowtype;
  v_settings public.campaign_control_settings%rowtype;
  v_count integer;
  v_id uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.is_admin() and not exists (
    select 1 from public.campaigns c
     where c.id = p_campaign_id
       and (c.campaign_owner_id = v_uid or c.teaching_lead_id = v_uid)
  ) then raise exception 'FORBIDDEN'; end if;
  if public.campaign_delivery_locked(p_campaign_id) then raise exception 'CAMPAIGN_LOCKED'; end if;
  select * into v_campaign from public.campaigns where id = p_campaign_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  select * into v_settings from public.campaign_control_settings where id = 1;
  if p_requested_slots < 1 or p_requested_slots > v_settings.max_mentor_slots then
    raise exception 'MENTOR_SLOT_LIMIT';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 10 then raise exception 'REASON_REQUIRED'; end if;
  select count(*) into v_count from public.campaign_mentor_replacement_requests
   where campaign_id = p_campaign_id and status in ('open','fulfilled');
  if v_count >= v_settings.max_replacement_requests then raise exception 'REPLACEMENT_LIMIT'; end if;

  insert into public.campaign_mentor_replacement_requests
    (campaign_id, requested_by, replacing_user_id, requested_slots, reason)
  values (p_campaign_id, v_uid, v_campaign.teaching_lead_id, p_requested_slots, trim(p_reason))
  returning id into v_id;

  update public.campaigns
     set mentor_id = null, teaching_lead_id = null, status = 'open_to_mentors'
   where id = p_campaign_id and status = 'mentor_accepted';

  return json_build_object('id', v_id, 'campaign_id', p_campaign_id, 'requested_slots', p_requested_slots);
end;
$$;

create or replace function public.opt_out_campaign_control(
  p_campaign_id uuid,
  p_reason text
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_campaign public.campaigns%rowtype;
  v_next_owner uuid;
  v_next_lead uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if length(trim(coalesce(p_reason, ''))) < 10 then raise exception 'REASON_REQUIRED'; end if;
  if public.campaign_delivery_locked(p_campaign_id) then raise exception 'CAMPAIGN_LOCKED'; end if;

  select * into v_campaign from public.campaigns where id = p_campaign_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_campaign.campaign_owner_id <> v_uid and v_campaign.teaching_lead_id <> v_uid
     and not public.is_admin() then raise exception 'FORBIDDEN'; end if;

  if v_campaign.teaching_lead_id = v_uid or v_campaign.mentor_id = v_uid then
    perform set_config('app.campaign_control_reopen', '1', true);
    select cm.mentor_id into v_next_lead
      from public.sessions s
      join public.session_co_mentors cm on cm.session_id = s.id
     where s.campaign_id = p_campaign_id and cm.mentor_id <> v_uid
       and cm.accepted_at is not null
     order by cm.accepted_at asc limit 1;

    update public.campaigns
       set teaching_lead_id = v_next_lead,
           mentor_id = v_next_lead,
           status = case when v_next_lead is null then 'open_to_mentors' else status end
     where id = p_campaign_id;

    insert into public.campaign_control_transfers
      (campaign_id, from_user_id, to_user_id, transfer_kind, reason, created_by)
    values (p_campaign_id, v_uid, v_next_lead, 'teaching_lead', trim(p_reason), v_uid);
  else
    select po.learner_id into v_next_owner
      from public.payment_orders po
     where po.campaign_id = p_campaign_id
       and po.status in ('paid_held','released')
       and po.learner_id <> v_uid
     order by po.paid_at nulls last, po.created_at asc limit 1;

    update public.campaigns set campaign_owner_id = v_next_owner where id = p_campaign_id;
    insert into public.campaign_control_transfers
      (campaign_id, from_user_id, to_user_id, transfer_kind, reason, created_by)
    values (p_campaign_id, v_uid, v_next_owner, 'owner', trim(p_reason), v_uid);
  end if;

  return json_build_object('campaign_id', p_campaign_id, 'transferred_to', coalesce(v_next_owner, v_next_lead));
end;
$$;

revoke all on function public.transfer_campaign_control(uuid, uuid, text, text) from public, anon;
grant execute on function public.transfer_campaign_control(uuid, uuid, text, text) to authenticated, service_role;
revoke all on function public.request_campaign_mentor_replacement(uuid, integer, text) from public, anon;
grant execute on function public.request_campaign_mentor_replacement(uuid, integer, text) to authenticated, service_role;
revoke all on function public.opt_out_campaign_control(uuid, text) from public, anon;
grant execute on function public.opt_out_campaign_control(uuid, text) to authenticated, service_role;

comment on table public.campaign_control_transfers is
  'Immutable audit of ownership and teaching-lead changes. Payment custody is never transferred.';
comment on table public.campaign_mentor_replacement_requests is
  'Audited, pre-delivery requests to replace or add mentors; shares are negotiated separately and privately.';
