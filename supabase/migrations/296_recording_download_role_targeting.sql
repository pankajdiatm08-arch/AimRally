-- 296 — RECORDING DOWNLOADS RESOLVE THE ROLE THAT OWNS THE ACTION
--
-- A dual-role person may manage a class as its mentor while their profile's
-- active role is learner, or buy a recording they attended while their active
-- role is mentor.  `flag_on_for_me` deliberately follows that active role;
-- it is therefore the wrong primitive at an ownership boundary.  The five
-- user-facing RPCs below name the role implied by the action and use the
-- hierarchy-aware resolver, so targeting and per-person overrides remain
-- consistent with the UI without weakening the master kill switch.

create or replace function public.submit_recording_download_offer(
  p_recording_id uuid,
  p_suggested_price_paise integer default null,
  p_rights_confirmed boolean default false
) returns json
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_recording public.session_recordings%rowtype;
  v_offer public.recording_download_offers%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_suggested_price_paise is not null and p_suggested_price_paise not between 100 and 5000000 then
    raise exception 'VALIDATION_FAILED: suggested price must be between 100 and 5000000 paise';
  end if;
  if p_rights_confirmed is not true then
    raise exception 'RIGHTS_CONFIRMATION_REQUIRED';
  end if;

  select r.* into v_recording
    from public.session_recordings r
    join public.sessions s on s.id = r.session_id
   where r.id = p_recording_id and s.mentor_id = v_uid
   for update;
  if not found then raise exception 'FORBIDDEN'; end if;
  -- The child can remain off while a mentor and platform operator prepare a
  -- pilot.  The parent recording capability must still be on for THIS mentor.
  if not public.flag_chain_on_for_user('enableRecordings', v_uid, 'mentor') then
    raise exception 'FEATURE_DISABLED';
  end if;
  if not v_recording.visible or v_recording.available_until <= now() then
    raise exception 'RECORDING_UNAVAILABLE';
  end if;

  select * into v_offer from public.recording_download_offers where recording_id = p_recording_id for update;
  if found and v_offer.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;

  if found then
    update public.recording_download_offers
       set status = 'submitted',
           suggested_price_paise = p_suggested_price_paise,
           rights_confirmed_at = coalesce(rights_confirmed_at, now()),
           rights_confirmed_by = coalesce(rights_confirmed_by, v_uid),
           submitted_at = now(),
           reviewed_at = null,
           reviewed_by = null,
           review_reason = null,
           price_paise = null,
           license_version = null,
           updated_at = now()
     where id = v_offer.id
     returning * into v_offer;
  else
    insert into public.recording_download_offers (
      recording_id, session_id, mentor_id, status, suggested_price_paise,
      rights_confirmed_at, rights_confirmed_by, submitted_at
    ) values (
      v_recording.id, v_recording.session_id, v_uid, 'submitted', p_suggested_price_paise,
      now(), v_uid, now()
    ) returning * into v_offer;
  end if;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (
    v_uid, 'mentor', 'recording_download.offer_submitted', 'recording_download_offer', v_offer.id::text,
    jsonb_build_object('recording_id', p_recording_id, 'suggested_price_paise', p_suggested_price_paise)
  );

  return json_build_object('id', v_offer.id, 'status', v_offer.status);
end;
$$;

create or replace function public.recording_download_offer_for_viewer(
  p_recording_id uuid
) returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_offer public.recording_download_offers%rowtype;
  v_is_mentor boolean := false;
  v_has_grant boolean := false;
  v_payments_on boolean := false;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select exists (
    select 1 from public.session_recordings r
    join public.sessions s on s.id = r.session_id
    where r.id = p_recording_id and s.mentor_id = v_uid
  ) into v_is_mentor;

  if v_is_mentor then
    if not public.flag_chain_on_for_user('enableRecordingDownloads', v_uid, 'mentor') then
      return json_build_object('enabled', false);
    end if;
  else
    if not public.flag_chain_on_for_user('enableRecordingDownloads', v_uid, 'learner') then
      return json_build_object('enabled', false);
    end if;
    if not public.recording_download_playback_eligible(p_recording_id, v_uid) then
      return json_build_object('enabled', true, 'available', false);
    end if;
  end if;

  select * into v_offer from public.recording_download_offers
   where recording_id = p_recording_id;
  if not found then
    return json_build_object('enabled', true, 'available', false);
  end if;

  if v_is_mentor then
    return json_build_object(
      'enabled', true, 'available', false, 'mentor_offer', true,
      'status', v_offer.status, 'suggested_price_paise', v_offer.suggested_price_paise,
      'price_paise', v_offer.price_paise, 'license_version', v_offer.license_version,
      'review_reason', v_offer.review_reason
    );
  end if;

  select exists (
    select 1 from public.recording_download_grants g
     where g.recording_id = p_recording_id and g.buyer_id = v_uid and g.revoked_at is null
  ) into v_has_grant;
  v_payments_on := public.flag_chain_on_for_user('enablePayments', v_uid, 'learner');

  if v_offer.status <> 'approved' and not v_has_grant then
    return json_build_object('enabled', true, 'available', false);
  end if;

  return json_build_object(
    'enabled', true,
    'available', true,
    'granted', v_has_grant,
    'purchasable', v_offer.status = 'approved' and not v_has_grant and v_payments_on,
    'price_paise', case when v_offer.status = 'approved' then v_offer.price_paise else null end,
    'license_version', case when v_offer.status = 'approved' then v_offer.license_version else null end
  );
end;
$$;

create or replace function public.begin_recording_download_order(
  p_recording_id uuid
) returns json
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_offer public.recording_download_offers%rowtype;
  v_order public.recording_download_orders%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.flag_chain_on_for_user('enableRecordingDownloads', v_uid, 'learner')
     or not public.flag_chain_on_for_user('enablePayments', v_uid, 'learner') then
    raise exception 'FEATURE_DISABLED';
  end if;
  if not public.recording_download_playback_eligible(p_recording_id, v_uid) then
    raise exception 'FORBIDDEN';
  end if;

  select * into v_offer from public.recording_download_offers
   where recording_id = p_recording_id and status = 'approved'
   for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_offer.price_paise is null or v_offer.license_version is null then
    raise exception 'DOWNLOAD_COMMERCE_NOT_CONFIGURED';
  end if;

  select * into v_order from public.recording_download_orders
   where buyer_id = v_uid and recording_id = p_recording_id
   for update;
  if found then
    if v_order.status = 'captured' then
      return json_build_object('order_id', v_order.id, 'status', 'captured',
                               'amount_paise', v_order.amount_paise, 'gateway_order_id', v_order.gateway_order_id);
    end if;
    if v_order.status = 'cancelled' then
      raise exception 'CONFLICT: this recording download order is cancelled';
    end if;
    return json_build_object('order_id', v_order.id, 'status', v_order.status,
                             'amount_paise', v_order.amount_paise, 'gateway_order_id', v_order.gateway_order_id,
                             'gateway', v_order.gateway);
  end if;

  insert into public.recording_download_orders (
    offer_id, recording_id, buyer_id, amount_paise, license_version
  ) values (
    v_offer.id, p_recording_id, v_uid, v_offer.price_paise, v_offer.license_version
  ) returning * into v_order;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, 'learner', 'recording_download.order_started', 'recording_download_order', v_order.id::text,
          jsonb_build_object('recording_id', p_recording_id, 'amount_paise', v_order.amount_paise));

  return json_build_object('order_id', v_order.id, 'status', v_order.status,
                           'amount_paise', v_order.amount_paise, 'gateway_order_id', null, 'gateway', null);
end;
$$;

create or replace function public.bind_recording_download_gateway_order(
  p_order_id uuid,
  p_gateway_order_id text,
  p_gateway text default null
) returns json
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_gateway_order_id text := nullif(btrim(coalesce(p_gateway_order_id, '')), '');
  v_gateway text := nullif(lower(btrim(coalesce(p_gateway, ''))), '');
  v_order public.recording_download_orders%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.flag_chain_on_for_user('enableRecordingDownloads', v_uid, 'learner')
     or not public.flag_chain_on_for_user('enablePayments', v_uid, 'learner') then
    raise exception 'FEATURE_DISABLED';
  end if;
  if v_gateway_order_id is null or length(v_gateway_order_id) not between 4 and 180 then
    raise exception 'VALIDATION_FAILED: invalid gateway order id';
  end if;
  if v_gateway is not null and not exists (select 1 from public.payment_gateways g where g.key = v_gateway) then
    raise exception 'VALIDATION_FAILED: unknown payment provider';
  end if;

  select * into v_order from public.recording_download_orders
   where id = p_order_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_order.buyer_id <> v_uid then raise exception 'FORBIDDEN'; end if;
  if v_order.status <> 'created' then raise exception 'CONFLICT'; end if;
  if v_order.gateway_order_id is not null and v_order.gateway_order_id <> v_gateway_order_id then
    raise exception 'GATEWAY_BINDING_CONFLICT';
  end if;

  update public.recording_download_orders
     set gateway_order_id = v_gateway_order_id,
         gateway = coalesce(v_gateway, gateway),
         updated_at = now()
   where id = v_order.id
  returning * into v_order;

  return json_build_object('order_id', v_order.id, 'gateway_order_id', v_order.gateway_order_id,
                           'amount_paise', v_order.amount_paise, 'gateway', v_order.gateway);
exception
  when unique_violation then
    raise exception 'GATEWAY_BINDING_CONFLICT';
end;
$$;

create or replace function public.recording_download_grant_status(
  p_recording_id uuid
) returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_granted boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.flag_chain_on_for_user('enableRecordingDownloads', v_uid, 'learner') then
    return json_build_object('enabled', false, 'granted', false);
  end if;
  select exists (
    select 1 from public.recording_download_grants g
    join public.session_recordings r on r.id = g.recording_id
    where g.recording_id = p_recording_id
      and g.buyer_id = v_uid
      and g.revoked_at is null
      and r.visible
      and r.available_until > now()
  ) into v_granted;
  return json_build_object('enabled', true, 'granted', v_granted);
end;
$$;

-- CREATE OR REPLACE preserves the narrow grants established in 294.  Pin the
-- intent here as a migration proof, so a later refactor cannot quietly return
-- to active-role resolution for money or rights actions.
do $$
begin
  if position('flag_chain_on_for_user' in pg_get_functiondef('public.submit_recording_download_offer(uuid,integer,boolean)'::regprocedure)) = 0
     or position('flag_chain_on_for_user' in pg_get_functiondef('public.begin_recording_download_order(uuid)'::regprocedure)) = 0
     or position('flag_chain_on_for_user' in pg_get_functiondef('public.recording_download_grant_status(uuid)'::regprocedure)) = 0 then
    raise exception '296: recording downloads must resolve feature flags for the action role';
  end if;
end;
$$;
