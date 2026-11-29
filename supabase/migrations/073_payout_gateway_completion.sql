-- ═══════════════════════════════════════════════════════════════════════
-- 073 — PAYOUT GATEWAY COMPLETION
--
-- A payout row used to remain pending even after Razorpay accepted the
-- transfer. Only a trusted server process may attach the external transfer
-- id and mark it paid. The function is service-role-only so a browser user
-- cannot forge payment completion.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.record_payout_gateway_success(
  p_payout_id uuid,p_gateway_payout_id text
) returns void language plpgsql security definer set search_path=public as $$
begin
  if p_gateway_payout_id is null or length(trim(p_gateway_payout_id))<3 then raise exception 'VALIDATION_FAILED'; end if;
  update public.payouts set status='paid',gateway_payout_id=trim(p_gateway_payout_id),
    paid_at=coalesce(paid_at,now()),failure_reason=null,next_retry_at=null,last_attempt_at=now()
  where id=p_payout_id and status in ('pending','processing','failed');
  if not found then
    if exists(select 1 from public.payouts where id=p_payout_id and status='paid' and gateway_payout_id=trim(p_gateway_payout_id)) then return; end if;
    raise exception 'CONFLICT';
  end if;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(null,'system','payout.gateway_completed','payout',p_payout_id::text,
    jsonb_build_object('gateway_payout_id',trim(p_gateway_payout_id)));
end;$$;

revoke all on function public.record_payout_gateway_success(uuid,text) from public;
grant execute on function public.record_payout_gateway_success(uuid,text) to service_role;
