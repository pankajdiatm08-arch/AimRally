-- 312 — admin controls for campaign ownership and mentor replacement

create or replace function public.admin_campaign_control_settings()
returns json
language plpgsql security definer set search_path = public
as $$
begin
  perform public.require_scope('platform');
  return (select row_to_json(s) from public.campaign_control_settings s where s.id = 1);
end;
$$;

create or replace function public.admin_set_campaign_control_settings(
  p_max_mentor_slots integer,
  p_max_replacement_requests integer,
  p_max_extensions integer,
  p_extension_days integer,
  p_reason text
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  perform public.require_scope('platform');
  if length(trim(coalesce(p_reason, ''))) < 10 then raise exception 'REASON_REQUIRED'; end if;
  if p_max_mentor_slots not between 1 and 10
     or p_max_replacement_requests not between 0 and 20
     or p_max_extensions not between 0 and 10
     or p_extension_days not between 1 and 90 then
    raise exception 'INVALID_CAMPAIGN_CONTROL_SETTINGS';
  end if;

  update public.campaign_control_settings
     set max_mentor_slots = p_max_mentor_slots,
         max_replacement_requests = p_max_replacement_requests,
         max_extensions = p_max_extensions,
         extension_days = p_extension_days,
         updated_by = v_uid,
         updated_at = now()
   where id = 1;

  insert into public.audit_log(actor_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'campaign_control_settings_updated', 'platform', '00000000-0000-0000-0000-000000000000',
          jsonb_build_object('reason', trim(p_reason), 'max_mentor_slots', p_max_mentor_slots,
            'max_replacement_requests', p_max_replacement_requests, 'max_extensions', p_max_extensions,
            'extension_days', p_extension_days));

  return public.admin_campaign_control_settings();
end;
$$;

revoke all on function public.admin_campaign_control_settings() from public, anon, authenticated;
grant execute on function public.admin_campaign_control_settings() to authenticated, service_role;
revoke all on function public.admin_set_campaign_control_settings(integer, integer, integer, integer, text) from public, anon, authenticated;
grant execute on function public.admin_set_campaign_control_settings(integer, integer, integer, integer, text) to authenticated, service_role;
