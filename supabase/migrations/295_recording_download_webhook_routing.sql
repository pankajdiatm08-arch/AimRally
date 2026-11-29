-- 295 — RECORDING DOWNLOAD WEBHOOK ROUTING + ADMIN REVIEW PROJECTION
--
-- 294 created an isolated digital-product ledger. This follow-up makes the
-- shared payment webhook safe to dispatch: a class-seat event must never be
-- claimed by the download ledger merely because both use the same provider.

create or replace function public.record_recording_download_gateway_event(
  p_gateway text,
  p_external_event_id text,
  p_gateway_order_id text,
  p_event_type text,
  p_amount_paise integer,
  p_gateway_payment_id text default null
) returns json
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_gateway text := nullif(lower(btrim(coalesce(p_gateway, ''))), '');
  v_event_id text := nullif(btrim(coalesce(p_external_event_id, '')), '');
  v_gateway_order_id text := nullif(btrim(coalesce(p_gateway_order_id, '')), '');
  v_event_type text := nullif(btrim(coalesce(p_event_type, '')), '');
  v_payment_id text := nullif(btrim(coalesce(p_gateway_payment_id, '')), '');
  v_order public.recording_download_orders%rowtype;
  v_event_id_row uuid;
  v_existing_order_id uuid;
  v_grant_id uuid;
begin
  if auth.uid() is not null or coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;
  if v_gateway is null or length(v_gateway) not between 2 and 40
     or v_event_id is null or length(v_event_id) not between 3 and 240
     or v_gateway_order_id is null or length(v_gateway_order_id) not between 4 and 180
     or v_event_type is null or length(v_event_type) not between 3 and 120
     or p_amount_paise is null or p_amount_paise < 0
     or (v_payment_id is not null and length(v_payment_id) not between 4 and 180) then
    raise exception 'VALIDATION_FAILED';
  end if;

  -- Match before inserting an idempotency event. A payment for a class seat
  -- belongs to `payment_orders`; recording it here first would make a later
  -- webhook retry ambiguous and could hide a class-payment recovery.
  select * into v_order
    from public.recording_download_orders
   where gateway_order_id = v_gateway_order_id
   for update;
  if not found then
    return json_build_object('matched', false, 'duplicate', false, 'moved_money', false, 'order_id', null);
  end if;
  if v_order.gateway is not null and v_order.gateway <> v_gateway then
    raise exception 'CONFLICT: gateway does not match the order';
  end if;
  if v_order.amount_paise <> p_amount_paise then
    raise exception 'CONFLICT: amount does not match the order';
  end if;

  insert into public.recording_download_gateway_events (
    gateway, external_event_id, gateway_order_id, event_type, amount_paise, order_id
  ) values (
    v_gateway, v_event_id, v_gateway_order_id, v_event_type, p_amount_paise, v_order.id
  ) on conflict (gateway, external_event_id) do nothing
  returning id into v_event_id_row;

  if v_event_id_row is null then
    select order_id into v_existing_order_id
      from public.recording_download_gateway_events
     where gateway = v_gateway and external_event_id = v_event_id;
    -- 294 could have written an unmatched event before this routing repair.
    -- Bind that one once, then process it in this call; a bound event is a
    -- normal provider retry and must never capture twice.
    if v_existing_order_id is not null then
      if v_existing_order_id <> v_order.id then
        raise exception 'CONFLICT: webhook event is bound to another order';
      end if;
      return json_build_object('matched', true, 'duplicate', true, 'moved_money', false, 'order_id', v_order.id);
    end if;
    update public.recording_download_gateway_events
       set order_id = v_order.id
     where gateway = v_gateway and external_event_id = v_event_id and order_id is null
     returning id into v_event_id_row;
    if v_event_id_row is null then
      raise exception 'CONFLICT: webhook event could not be claimed safely';
    end if;
  end if;

  if v_event_type not in ('payment.captured', 'order.paid') then
    return json_build_object('matched', true, 'duplicate', false, 'moved_money', false, 'order_id', v_order.id);
  end if;
  if v_order.status = 'captured' then
    return json_build_object('matched', true, 'duplicate', false, 'moved_money', false, 'order_id', v_order.id);
  end if;
  if v_order.status <> 'created' then
    raise exception 'CONFLICT';
  end if;

  update public.recording_download_orders
     set status = 'captured',
         captured_at = now(),
         gateway = coalesce(gateway, v_gateway),
         gateway_payment_id = coalesce(v_payment_id, gateway_payment_id),
         updated_at = now()
   where id = v_order.id
  returning * into v_order;

  insert into public.recording_download_grants (order_id, recording_id, buyer_id)
  values (v_order.id, v_order.recording_id, v_order.buyer_id)
  on conflict (order_id) do update set order_id = excluded.order_id
  returning id into v_grant_id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (
    v_order.buyer_id, 'learner', 'recording_download.captured', 'recording_download_order', v_order.id::text,
    jsonb_build_object('gateway', v_gateway, 'gateway_order_id', v_gateway_order_id,
                       'gateway_payment_id', v_payment_id, 'grant_id', v_grant_id,
                       'amount_paise', v_order.amount_paise)
  );

  return json_build_object('matched', true, 'duplicate', false, 'moved_money', true,
                           'order_id', v_order.id, 'grant_id', v_grant_id);
end;
$$;

-- Admins need a bounded review queue; direct table access remains revoked.
create or replace function public.recording_download_offers_for_admin()
returns json
language plpgsql stable security definer set search_path = public
as $$
begin
  perform public.require_scope('platform');
  return coalesce((
    select json_agg(row_to_json(q) order by q.updated_at desc)
      from (
        select
          o.id,
          o.recording_id,
          o.session_id,
          o.mentor_id,
          p.full_name as mentor_name,
          s.title as session_title,
          o.status,
          o.suggested_price_paise,
          o.price_paise,
          o.license_version,
          o.rights_confirmed_at,
          o.submitted_at,
          o.reviewed_at,
          o.review_reason,
          o.created_at,
          o.updated_at,
          (select count(*) from public.recording_download_grants g where g.recording_id = o.recording_id and g.revoked_at is null)::integer as active_grant_count
        from public.recording_download_offers o
        join public.profiles p on p.id = o.mentor_id
        join public.sessions s on s.id = o.session_id
      ) q
  ), '[]'::json);
end;
$$;

-- A copyright, consent or safety incident may need an immediate individual
-- revocation. It intentionally does not invent a refund or payout policy.
create or replace function public.admin_revoke_recording_download_grant(
  p_recording_id uuid,
  p_buyer_id uuid,
  p_reason text
) returns json
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_grant public.recording_download_grants%rowtype;
begin
  perform public.require_scope('platform');
  if v_reason is null or length(v_reason) not between 3 and 500 then
    raise exception 'REASON_REQUIRED: explain why this personal download grant is revoked';
  end if;
  select * into v_grant
    from public.recording_download_grants
   where recording_id = p_recording_id and buyer_id = p_buyer_id
   for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_grant.revoked_at is not null then
    return json_build_object('grant_id', v_grant.id, 'revoked', true, 'already_revoked', true);
  end if;

  update public.recording_download_grants
     set revoked_at = now(), revoked_by = v_uid, revoke_reason = v_reason
   where id = v_grant.id;
  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (
    v_uid, 'admin', 'recording_download.grant_revoked', 'recording_download_grant', v_grant.id::text, v_reason,
    jsonb_build_object('recording_id', p_recording_id, 'buyer_id', p_buyer_id, 'order_id', v_grant.order_id)
  );
  return json_build_object('grant_id', v_grant.id, 'revoked', true, 'already_revoked', false);
end;
$$;

revoke all on function public.recording_download_offers_for_admin() from public, anon;
revoke all on function public.admin_revoke_recording_download_grant(uuid, uuid, text) from public, anon;
grant execute on function public.recording_download_offers_for_admin() to authenticated, service_role;
grant execute on function public.admin_revoke_recording_download_grant(uuid, uuid, text) to authenticated, service_role;

do $$
begin
  if not has_function_privilege('authenticated', 'public.recording_download_offers_for_admin()', 'execute')
     or has_function_privilege('anon', 'public.recording_download_offers_for_admin()', 'execute') then
    raise exception '295: recording-download admin review projection privileges are unsafe';
  end if;
  if not has_function_privilege('service_role', 'public.record_recording_download_gateway_event(text, text, text, text, integer, text)', 'execute')
     or has_function_privilege('authenticated', 'public.record_recording_download_gateway_event(text, text, text, text, integer, text)', 'execute') then
    raise exception '295: recording-download webhook routing privileges are unsafe';
  end if;
end;
$$;
