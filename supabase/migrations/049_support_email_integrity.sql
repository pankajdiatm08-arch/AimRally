-- ═══════════════════════════════════════════════════════════════════════
--  049 — SUPPORT EMAIL INTEGRITY
--
--  RLS limits rows, not columns. Migration 046's direct UPDATE policy let a
--  platform admin rewrite the body, sender or timestamp of an existing
--  support message. Replace it with one narrow RPC that can only change
--  delivery bookkeeping. Also distinguish provider acceptance from actual
--  mailbox delivery and retain retry/provider identifiers.
-- ═══════════════════════════════════════════════════════════════════════

drop policy if exists support_message_platform_update on public.support_messages;

alter table public.support_messages
  drop constraint if exists support_messages_email_delivery_status_check;

-- Rows previously called "delivered" only meant the Resend API accepted the
-- request. Preserve the fact and correct the name before adding the new CHECK.
update public.support_messages
   set email_delivery_status = 'accepted'
 where email_delivery_status = 'delivered';

alter table public.support_messages
  add constraint support_messages_email_delivery_status_check
  check (email_delivery_status in (
    'not_applicable', 'pending', 'accepted', 'delivered', 'failed', 'bounced'
  )),
  add column email_delivery_attempt_count int not null default 0
    check (email_delivery_attempt_count >= 0),
  add column email_delivery_provider_id text,
  add column email_delivery_next_retry_at timestamptz;

create or replace function public.set_support_email_delivery(
  p_message_id uuid,
  p_status text,
  p_error text default null,
  p_provider_message_id text default null,
  p_retry_after_seconds int default null
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_message public.support_messages%rowtype;
  v_conversation public.support_conversations%rowtype;
  v_attempts int;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.has_scope('platform') then raise exception 'SCOPE_REQUIRED'; end if;
  if p_status not in ('pending', 'accepted', 'delivered', 'failed', 'bounced') then
    raise exception 'VALIDATION_FAILED';
  end if;

  select * into v_message
    from public.support_messages
   where id = p_message_id
   for update;
  if v_message.id is null then raise exception 'NOT_FOUND'; end if;

  select * into v_conversation
    from public.support_conversations
   where id = v_message.conversation_id;

  if v_message.sender_kind <> 'admin'
     or v_conversation.id is null
     or v_conversation.user_id is not null
     or v_conversation.guest_email is null then
    raise exception 'CONFLICT';
  end if;

  v_attempts := v_message.email_delivery_attempt_count
    + case when p_status = 'pending' then 1 else 0 end;

  update public.support_messages
     set email_delivery_status = p_status,
         email_delivery_error = case
           when p_status in ('failed', 'bounced') then nullif(left(coalesce(p_error, 'unknown'), 500), '')
           else null
         end,
         email_delivery_attempted_at = case
           when p_status in ('pending', 'accepted', 'failed', 'bounced') then now()
           else email_delivery_attempted_at
         end,
         email_delivery_attempt_count = v_attempts,
         email_delivery_provider_id = coalesce(nullif(p_provider_message_id, ''), email_delivery_provider_id),
         email_delivery_next_retry_at = case
           when p_status = 'failed' and p_retry_after_seconds is not null
             then now() + make_interval(secs => greatest(60, least(p_retry_after_seconds, 86400)))
           else null
         end
   where id = p_message_id;

  insert into public.audit_log (
    actor_id, actor_role, action, entity_type, entity_id, metadata
  ) values (
    v_uid, 'admin', 'support.email_delivery_changed', 'support_message', p_message_id::text,
    json_build_object(
      'status', p_status,
      'attempt_count', v_attempts,
      'provider_message_id', p_provider_message_id
    )
  );

  return json_build_object('message_id', p_message_id, 'status', p_status, 'attempt_count', v_attempts);
end;
$$;
