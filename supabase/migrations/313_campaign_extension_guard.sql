-- 313 — reopen an unfilled campaign only through a bounded, audited extension.

alter table public.campaigns
  add column if not exists extension_count integer not null default 0
    check (extension_count between 0 and 10);

create or replace function public.enforce_campaign_status_transition()
returns trigger language plpgsql as $$
declare v_legal boolean;
begin
  if new.status = old.status then return new; end if;
  if current_setting('app.campaign_control_extend', true) = '1'
     and old.status = 'expired'
     and new.status in ('gathering_learners','open_to_mentors') then
    return new;
  end if;
  if current_setting('app.campaign_control_replacement', true) = '1'
     and old.status = 'mentor_accepted'
     and new.status = 'open_to_mentors' then
    return new;
  end if;
  if current_setting('app.campaign_control_reopen', true) = '1'
     and old.status = 'mentor_accepted'
     and new.status = 'open_to_mentors'
     and new.mentor_id is null
     and public.campaign_reopen_is_a_withdrawal(old.id) then
    return new;
  end if;
  v_legal := case old.status
    when 'gathering_learners' then new.status in ('open_to_mentors','expired','cancelled')
    when 'open_to_mentors' then new.status in ('mentor_accepted','gathering_learners','expired','cancelled')
    when 'mentor_accepted' then new.status = 'cancelled'
    when 'expired' then false
    when 'cancelled' then false
    else false
  end;
  if not v_legal then
    raise exception 'CONFLICT: a campaign cannot move from % to %', old.status, new.status;
  end if;
  return new;
end;
$$;

-- 311's replacement RPC predates the status-transition guard above. Recreate
-- it here so a replacement request can reopen a mentor-accepted campaign only
-- through this audited, pre-delivery path.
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

  perform set_config('app.campaign_control_replacement', '1', true);
  update public.campaigns
     set mentor_id = null, teaching_lead_id = null, status = 'open_to_mentors'
   where id = p_campaign_id and status = 'mentor_accepted';

  return json_build_object('id', v_id, 'campaign_id', p_campaign_id, 'requested_slots', p_requested_slots);
end;
$$;

revoke all on function public.request_campaign_mentor_replacement(uuid, integer, text) from public, anon;
grant execute on function public.request_campaign_mentor_replacement(uuid, integer, text) to authenticated, service_role;

-- Keep the already-applied opt-out RPC from creating an ownerless paid pool.
-- A learner creator may leave only when an eligible settled payer can take
-- control, or an explicit transfer is completed first.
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
    if v_next_owner is null then raise exception 'NO_ELIGIBLE_OWNER'; end if;
    update public.campaigns set campaign_owner_id = v_next_owner where id = p_campaign_id;
    insert into public.campaign_control_transfers
      (campaign_id, from_user_id, to_user_id, transfer_kind, reason, created_by)
    values (p_campaign_id, v_uid, v_next_owner, 'owner', trim(p_reason), v_uid);
  end if;
  return json_build_object('campaign_id', p_campaign_id,
    'transferred_to', coalesce(v_next_owner, v_next_lead));
end;
$$;

revoke all on function public.opt_out_campaign_control(uuid, text) from public, anon;
grant execute on function public.opt_out_campaign_control(uuid, text) to authenticated, service_role;

create or replace function public.extend_campaign(
  p_campaign_id uuid, p_reason text
) returns json language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_campaign public.campaigns%rowtype;
  v_settings public.campaign_control_settings%rowtype;
  v_enabled boolean;
  v_new_expiry timestamptz;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if length(trim(coalesce(p_reason,''))) < 10 then raise exception 'REASON_REQUIRED'; end if;
  select enabled into v_enabled from public.feature_flag_for_user('enableCampaignExtensions', v_uid, null);
  if not coalesce(v_enabled,false) then raise exception 'FEATURE_DISABLED'; end if;
  select * into v_campaign from public.campaigns where id=p_campaign_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if not public.is_admin() and coalesce(v_campaign.campaign_owner_id,v_campaign.originator_id) <> v_uid then
    raise exception 'FORBIDDEN';
  end if;
  if v_campaign.status <> 'expired' then raise exception 'CAMPAIGN_NOT_EXPIRED'; end if;
  if public.campaign_delivery_locked(p_campaign_id) then raise exception 'CAMPAIGN_LOCKED'; end if;
  select * into v_settings from public.campaign_control_settings where id=1;
  if v_campaign.extension_count >= v_settings.max_extensions then raise exception 'EXTENSION_LIMIT'; end if;
  if exists (select 1 from public.payment_orders where campaign_id=p_campaign_id and status in ('paid_held','released')) then
    raise exception 'PAYMENT_ALREADY_CAPTURED';
  end if;
  v_new_expiry := now() + make_interval(days => v_settings.extension_days);
  perform set_config('app.campaign_control_extend','1',true);
  update public.campaigns set status='gathering_learners', expires_at=v_new_expiry,
    extension_count=extension_count+1, updated_at=now() where id=p_campaign_id;
  insert into public.audit_log(actor_id, action, entity_type, entity_id, reason, metadata)
  values (v_uid,'campaign.extended','campaign',p_campaign_id::text,trim(p_reason),
    jsonb_build_object('extension_count',v_campaign.extension_count+1,'expires_at',v_new_expiry));
  return json_build_object('campaign_id',p_campaign_id,'expires_at',v_new_expiry,
    'extension_count',v_campaign.extension_count+1);
end;
$$;

revoke all on function public.extend_campaign(uuid,text) from public, anon;
grant execute on function public.extend_campaign(uuid,text) to authenticated, service_role;
