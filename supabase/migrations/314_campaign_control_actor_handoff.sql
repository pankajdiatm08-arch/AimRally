-- 314 — complete control handoff invariants for the campaign-control flow.
-- This migration only tightens the existing 311–313 model; it does not add a
-- second flag or a second ownership system.

-- A former originator/mentor must not retain write access after handoff.
drop policy if exists campaigns_owner_update on public.campaigns;
create policy campaigns_owner_update on public.campaigns
  for update using (
    campaign_owner_id = auth.uid()
    or teaching_lead_id = auth.uid()
    or public.is_admin()
  )
  with check (
    campaign_owner_id = auth.uid()
    or teaching_lead_id = auth.uid()
    or public.is_admin()
  );

-- If a mentor-originated campaign's lead opts out, the next approved mentor
-- who claims it becomes the owner/lead. The assignment happens in the same
-- guarded update as the existing mentor_accept_campaign RPC.
create or replace function public.assign_campaign_control_lead()
returns trigger
language plpgsql
as $$
begin
  if new.mentor_id is not null
     and new.status = 'mentor_accepted'
     and new.campaign_owner_id is null then
    new.campaign_owner_id := new.mentor_id;
  end if;
  if new.status = 'mentor_accepted'
     and new.mentor_id is not null
     and new.teaching_lead_id is null then
    new.teaching_lead_id := new.mentor_id;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_campaign_control_lead on public.campaigns;
create trigger trg_campaign_control_lead
  before insert or update on public.campaigns
  for each row execute function public.assign_campaign_control_lead();

-- The mentor creator is both owner and teaching lead initially. On opt-out,
-- pass both controls to the existing co-mentor when one exists; otherwise
-- clear owner control so the next approved mentor receives it on acceptance.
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
           campaign_owner_id = case
             when campaign_owner_id = v_uid then v_next_lead
             else campaign_owner_id
           end,
           status = case when v_next_lead is null then 'open_to_mentors' else status end
     where id = p_campaign_id;

    insert into public.campaign_control_transfers
      (campaign_id, from_user_id, to_user_id, transfer_kind, reason, created_by)
    values (p_campaign_id, v_uid, v_next_lead, 'teaching_lead', trim(p_reason), v_uid);
    if v_campaign.campaign_owner_id = v_uid then
      insert into public.campaign_control_transfers
        (campaign_id, from_user_id, to_user_id, transfer_kind, reason, created_by)
      values (p_campaign_id, v_uid, v_next_lead, 'owner', trim(p_reason), v_uid);
    end if;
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

