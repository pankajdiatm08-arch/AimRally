-- 315 — acceptance-gated campaign control handoff
-- Opting out removes control immediately. A replacement receives an offer;
-- ownership/teaching control changes only after explicit acceptance.

create table if not exists public.campaign_control_offers (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  from_user_id uuid not null references public.profiles(id) on delete restrict,
  to_user_id uuid not null references public.profiles(id) on delete restrict,
  transfer_kind text not null check (transfer_kind in ('owner','teaching_lead')),
  reason text not null check (char_length(trim(reason)) >= 10),
  status text not null default 'pending' check (status in ('pending','accepted','declined','expired')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  check (from_user_id <> to_user_id)
);
create index if not exists idx_campaign_control_offers_recipient
  on public.campaign_control_offers(to_user_id, status, expires_at);
alter table public.campaign_control_offers enable row level security;
drop policy if exists campaign_control_offers_recipient_read on public.campaign_control_offers;
create policy campaign_control_offers_recipient_read on public.campaign_control_offers
  for select to authenticated using (to_user_id = auth.uid());

create or replace function public.my_campaign_control_offers(p_campaign_id uuid)
returns setof public.campaign_control_offers
language sql stable security definer set search_path = public
as $$
  select * from public.campaign_control_offers
  where campaign_id = p_campaign_id and to_user_id = auth.uid()
    and status = 'pending' and expires_at > now()
  order by created_at asc;
$$;
revoke all on function public.my_campaign_control_offers(uuid) from public, anon;
grant execute on function public.my_campaign_control_offers(uuid) to authenticated, service_role;

create or replace function public.respond_campaign_control_offer(p_offer_id uuid, p_decision text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_offer public.campaign_control_offers%rowtype; v_campaign public.campaigns%rowtype;
begin
  if p_decision not in ('accept','decline') then raise exception 'INVALID_DECISION'; end if;
  select * into v_offer from public.campaign_control_offers
    where id = p_offer_id and to_user_id = auth.uid() and status = 'pending' for update;
  if not found then raise exception 'OFFER_NOT_FOUND'; end if;
  if v_offer.expires_at <= now() then
    update public.campaign_control_offers set status = 'expired', responded_at = now() where id = p_offer_id;
    raise exception 'OFFER_EXPIRED';
  end if;
  select * into v_campaign from public.campaigns where id = v_offer.campaign_id for update;
  if p_decision = 'decline' then
    update public.campaign_control_offers set status = 'declined', responded_at = now() where id = p_offer_id;
    return jsonb_build_object('campaign_id', v_offer.campaign_id, 'offer_id', p_offer_id, 'status', 'declined');
  end if;
  if v_offer.transfer_kind = 'owner' then
    update public.campaigns set campaign_owner_id = auth.uid(), updated_at = now() where id = v_offer.campaign_id;
  else
    update public.campaigns set teaching_lead_id = auth.uid(), mentor_id = auth.uid(), status = 'mentor_accepted', updated_at = now() where id = v_offer.campaign_id;
  end if;
  update public.campaign_control_offers set status = 'accepted', responded_at = now() where id = p_offer_id;
  insert into public.campaign_control_transfers(campaign_id, from_user_id, to_user_id, transfer_kind, reason, created_by)
    values (v_offer.campaign_id, v_offer.from_user_id, auth.uid(), v_offer.transfer_kind, v_offer.reason, auth.uid());
  return jsonb_build_object('campaign_id', v_offer.campaign_id, 'offer_id', p_offer_id, 'status', 'accepted', 'transferred_to', auth.uid());
end;
$$;
revoke all on function public.respond_campaign_control_offer(uuid, text) from public, anon;
grant execute on function public.respond_campaign_control_offer(uuid, text) to authenticated, service_role;

comment on table public.campaign_control_offers is
  'Pending handoff offers. Control is transferred only after the recipient accepts; payment custody never transfers.';

create or replace function public.opt_out_campaign_control(p_campaign_id uuid, p_reason text)
returns json language plpgsql security definer set search_path = public as $$
declare v_campaign public.campaigns%rowtype; v_uid uuid := auth.uid(); v_to uuid; v_kind text; v_offer uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if char_length(trim(coalesce(p_reason,''))) < 10 then raise exception 'REASON_REQUIRED'; end if;
  select * into v_campaign from public.campaigns where id = p_campaign_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_campaign.campaign_owner_id <> v_uid and v_campaign.teaching_lead_id <> v_uid then raise exception 'FORBIDDEN'; end if;

  -- The person leaving loses control now. A pending offer is created only for
  -- an eligible successor; the successor must accept before control returns.
  if v_campaign.teaching_lead_id = v_uid or v_campaign.mentor_id = v_uid then
    select partner_id into v_to from public.campaign_partner_offers
      where campaign_id = p_campaign_id and partner_id <> v_uid
        and status in ('accepted','chosen','selected')
      order by created_at asc limit 1;
    update public.campaigns set teaching_lead_id = null, mentor_id = null,
      campaign_owner_id = case when campaign_owner_id = v_uid then null else campaign_owner_id end,
      status = 'open_to_mentors', updated_at = now()
      where id = p_campaign_id;
    v_kind := 'teaching_lead';
  else
    select po.learner_id into v_to from public.payment_orders po
      where po.campaign_id = p_campaign_id and po.learner_id <> v_uid
        and po.status in ('paid_held','released')
      order by coalesce(po.paid_at, po.created_at) asc limit 1;
    v_kind := 'owner';
    update public.campaigns set campaign_owner_id = null, updated_at = now() where id = p_campaign_id;
  end if;
  if v_to is null then
    return json_build_object('campaign_id', p_campaign_id, 'offer_id', null, 'awaiting_acceptance', false, 'transferred_to', null);
  end if;
  insert into public.campaign_control_offers(campaign_id, from_user_id, to_user_id, transfer_kind, reason, expires_at)
    values (p_campaign_id, v_uid, v_to, v_kind, trim(p_reason), now() + interval '24 hours') returning id into v_offer;
  insert into public.notification_log(user_id, event_type, entity_id, channel, status, payload)
    values (v_to, 'campaign_control_offer', p_campaign_id, 'in_app', 'pending', jsonb_build_object('offerId', v_offer, 'transferKind', v_kind, 'expiresAt', now() + interval '24 hours'));
  return json_build_object('campaign_id', p_campaign_id, 'offer_id', v_offer, 'awaiting_acceptance', true, 'transferred_to', v_to);
end;
$$;
revoke all on function public.opt_out_campaign_control(uuid, text) from public, anon;
grant execute on function public.opt_out_campaign_control(uuid, text) to authenticated, service_role;
