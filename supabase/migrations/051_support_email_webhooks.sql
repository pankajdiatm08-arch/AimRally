-- ═══════════════════════════════════════════════════════════════════════
--  051 — VERIFIED SUPPORT-EMAIL DELIVERY WEBHOOKS
--
--  Migration 049 stopped calling a provider acceptance "delivered" and
--  narrowed message mutation to bookkeeping columns. This migration closes
--  the other half of that contract:
--
--    • every send attempt starts atomically and yields a stable attempt id
--    • Resend's idempotency key is derived from message + attempt
--    • signed webhook events are de-duplicated by their Svix event id
--    • only the service role can apply provider delivery/bounce outcomes
--    • stale/out-of-order events cannot overwrite a newer fact
--
--  The webhook table stores only a small, sanitised metadata object. The
--  provider payload can contain recipient addresses and is deliberately not
--  retained wholesale.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.support_messages
  add column if not exists email_delivery_last_event_at timestamptz;

-- A provider id identifies exactly one outbound message. Dry-run ids are
-- synthetic and deliberately excluded because many lower-environment rows
-- can share them.
create unique index if not exists idx_support_message_provider_email_unique
  on public.support_messages (email_delivery_provider_id)
  where email_delivery_provider_id is not null
    and email_delivery_provider_id <> ''
    and email_delivery_provider_id not like 'dry-run%';

create table public.support_email_webhook_events (
  svix_id text primary key check (length(svix_id) between 1 and 255),
  provider_message_id text,
  event_type text not null check (length(event_type) between 1 and 100),
  event_created_at timestamptz not null,
  received_at timestamptz not null default now(),
  matched_message_id uuid references public.support_messages(id) on delete set null,
  processing_result text not null default 'received'
    check (processing_result in ('received', 'applied', 'duplicate', 'unmatched', 'ignored', 'stale')),
  metadata jsonb not null default '{}'::jsonb,
  check (jsonb_typeof(metadata) = 'object')
);

alter table public.support_email_webhook_events enable row level security;

-- Provider events are operational evidence. Platform staff may inspect them;
-- nobody with an authenticated browser session can insert/update/delete them.
create policy support_email_webhook_platform_read
  on public.support_email_webhook_events for select
  using (public.has_scope('platform'));

-- Begin or safely resume one outbound attempt. A stale pending row resumes the
-- SAME attempt count, hence the same provider idempotency key: this is what
-- makes "the provider accepted it but our status write failed" safe to retry.
create or replace function public.begin_support_email_delivery(
  p_message_id uuid,
  p_stale_after_seconds int default 900
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_message public.support_messages%rowtype;
  v_conversation public.support_conversations%rowtype;
  v_attempts int;
  v_stale_after int := greatest(60, least(coalesce(p_stale_after_seconds, 900), 86400));
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.has_scope('platform') then raise exception 'SCOPE_REQUIRED'; end if;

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

  if v_message.email_delivery_status in ('accepted', 'delivered') then
    raise exception 'CONFLICT: email already accepted by provider';
  end if;

  if v_message.email_delivery_status = 'pending'
     and v_message.email_delivery_attempted_at is not null
     and v_message.email_delivery_attempted_at > now() - make_interval(secs => v_stale_after) then
    raise exception 'EMAIL_IN_FLIGHT';
  end if;

  if v_message.email_delivery_status in ('failed', 'bounced')
     and v_message.email_delivery_next_retry_at is not null
     and v_message.email_delivery_next_retry_at > now() then
    raise exception 'RATE_LIMITED';
  end if;

  -- A stale pending send resumes the existing attempt/idempotency key. Every
  -- other eligible state begins a new attempt.
  if v_message.email_delivery_status = 'pending' then
    v_attempts := greatest(1, v_message.email_delivery_attempt_count);
  else
    v_attempts := v_message.email_delivery_attempt_count + 1;
  end if;

  update public.support_messages
     set email_delivery_status = 'pending',
         email_delivery_error = null,
         email_delivery_attempted_at = now(),
         email_delivery_attempt_count = v_attempts,
         email_delivery_next_retry_at = null
   where id = p_message_id;

  insert into public.audit_log (
    actor_id, actor_role, action, entity_type, entity_id, metadata
  ) values (
    v_uid, 'admin', 'support.email_delivery_started', 'support_message', p_message_id::text,
    json_build_object('attempt_count', v_attempts)
  );

  return json_build_object(
    'message_id', p_message_id,
    'status', 'pending',
    'attempt_count', v_attempts
  );
end;
$$;

-- Staff code may record only the immediate outcome of its provider request.
-- Mailbox delivery and bounce facts come exclusively from the signed service-
-- role webhook below.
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
  v_replayed_event public.support_email_webhook_events%rowtype;
  v_replayed_status text;
  v_final_status text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.has_scope('platform') then raise exception 'SCOPE_REQUIRED'; end if;
  if p_status not in ('accepted', 'failed') then raise exception 'VALIDATION_FAILED'; end if;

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
  if v_message.email_delivery_status <> 'pending' then raise exception 'CONFLICT'; end if;
  if p_status = 'accepted' and nullif(trim(coalesce(p_provider_message_id, '')), '') is null then
    raise exception 'VALIDATION_FAILED: provider message id required';
  end if;

  update public.support_messages
     set email_delivery_status = p_status,
         email_delivery_error = case
           when p_status = 'failed' then nullif(left(coalesce(p_error, 'unknown'), 500), '')
           else null
         end,
         email_delivery_provider_id = case
           when p_status = 'accepted' then nullif(trim(p_provider_message_id), '')
           else coalesce(nullif(trim(coalesce(p_provider_message_id, '')), ''), email_delivery_provider_id)
         end,
         email_delivery_next_retry_at = case
           when p_status = 'failed'
             then now() + make_interval(secs => greatest(60, least(coalesce(p_retry_after_seconds, 900), 86400)))
           else null
         end
   where id = p_message_id;

  v_final_status := p_status;

  -- A delivery webhook can beat the HTTP response that carries Resend's
  -- message id. In that race the verified event is stored as `unmatched`.
  -- Once the accepted response binds the provider id, replay the newest
  -- relevant event from our trusted event table instead of waiting for a
  -- provider retry that may reuse the same Svix id and be de-duplicated.
  if p_status = 'accepted' then
    select * into v_replayed_event
      from public.support_email_webhook_events
     where provider_message_id = trim(p_provider_message_id)
       and processing_result = 'unmatched'
       and event_type in ('email.delivered', 'email.bounced', 'email.failed')
     order by event_created_at desc, received_at desc
     limit 1
     for update;

    if v_replayed_event.svix_id is not null then
      v_replayed_status := case v_replayed_event.event_type
        when 'email.delivered' then 'delivered'
        when 'email.bounced' then 'bounced'
        when 'email.failed' then 'failed'
      end;

      update public.support_messages
         set email_delivery_status = v_replayed_status,
             email_delivery_error = case
               when v_replayed_status in ('failed', 'bounced')
                 then left(coalesce(v_replayed_event.event_type, 'delivery failed'), 500)
               else null
             end,
             email_delivery_next_retry_at = case
               when v_replayed_status in ('failed', 'bounced') then now() + interval '15 minutes'
               else null
             end,
             email_delivery_last_event_at = v_replayed_event.event_created_at
       where id = p_message_id;

      update public.support_email_webhook_events
         set matched_message_id = p_message_id,
             processing_result = 'applied'
       where svix_id = v_replayed_event.svix_id;

      update public.support_email_webhook_events
         set matched_message_id = p_message_id,
             processing_result = 'stale'
       where provider_message_id = trim(p_provider_message_id)
         and processing_result = 'unmatched'
         and event_type in ('email.delivered', 'email.bounced', 'email.failed')
         and svix_id <> v_replayed_event.svix_id
         and event_created_at <= v_replayed_event.event_created_at;

      v_final_status := v_replayed_status;
    end if;
  end if;

  insert into public.audit_log (
    actor_id, actor_role, action, entity_type, entity_id, metadata
  ) values (
    v_uid, 'admin', 'support.email_delivery_changed', 'support_message', p_message_id::text,
    json_build_object(
      'status', v_final_status,
      'attempt_count', v_message.email_delivery_attempt_count,
      'provider_message_id', p_provider_message_id
    )
  );

  return json_build_object(
    'message_id', p_message_id,
    'status', v_final_status,
    'attempt_count', v_message.email_delivery_attempt_count
  );
end;
$$;

-- Apply one verified provider event. The route verifies the Svix signature
-- against the raw body first; this RPC is a second boundary and refuses every
-- ordinary browser-authenticated caller.
create or replace function public.apply_support_email_webhook(
  p_svix_id text,
  p_event_type text,
  p_provider_message_id text,
  p_event_created_at timestamptz,
  p_error text default null,
  p_metadata jsonb default '{}'::jsonb
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_service boolean := coalesce(auth.role(), '') = 'service_role';
  v_message public.support_messages%rowtype;
  v_target_status text;
  v_inserted int := 0;
  v_result text := 'ignored';
begin
  if not v_service then raise exception 'FORBIDDEN'; end if;
  if nullif(trim(coalesce(p_svix_id, '')), '') is null
     or length(p_svix_id) > 255
     or nullif(trim(coalesce(p_event_type, '')), '') is null
     or length(p_event_type) > 100
     or p_event_created_at is null
     or jsonb_typeof(coalesce(p_metadata, '{}'::jsonb)) <> 'object' then
    raise exception 'VALIDATION_FAILED';
  end if;

  insert into public.support_email_webhook_events (
    svix_id, provider_message_id, event_type, event_created_at, metadata
  ) values (
    trim(p_svix_id), nullif(trim(coalesce(p_provider_message_id, '')), ''),
    trim(p_event_type), p_event_created_at, coalesce(p_metadata, '{}'::jsonb)
  ) on conflict (svix_id) do nothing;
  get diagnostics v_inserted = row_count;

  if v_inserted = 0 then
    return json_build_object('duplicate', true, 'matched', false, 'result', 'duplicate');
  end if;

  if nullif(trim(coalesce(p_provider_message_id, '')), '') is null then
    update public.support_email_webhook_events
       set processing_result = 'unmatched'
     where svix_id = p_svix_id;
    return json_build_object('duplicate', false, 'matched', false, 'result', 'unmatched');
  end if;

  select * into v_message
    from public.support_messages
   where email_delivery_provider_id = trim(p_provider_message_id)
   for update;

  if v_message.id is null then
    update public.support_email_webhook_events
       set processing_result = 'unmatched'
     where svix_id = p_svix_id;
    return json_build_object('duplicate', false, 'matched', false, 'result', 'unmatched');
  end if;

  update public.support_email_webhook_events
     set matched_message_id = v_message.id
   where svix_id = p_svix_id;

  if v_message.email_delivery_last_event_at is not null
     and p_event_created_at < v_message.email_delivery_last_event_at then
    update public.support_email_webhook_events
       set processing_result = 'stale'
     where svix_id = p_svix_id;
    return json_build_object(
      'duplicate', false, 'matched', true, 'message_id', v_message.id, 'result', 'stale'
    );
  end if;

  v_target_status := case p_event_type
    when 'email.delivered' then 'delivered'
    when 'email.bounced' then 'bounced'
    when 'email.failed' then 'failed'
    else null
  end;

  if v_target_status is null then
    update public.support_email_webhook_events
       set processing_result = 'ignored'
     where svix_id = p_svix_id;
    return json_build_object(
      'duplicate', false, 'matched', true, 'message_id', v_message.id, 'result', 'ignored'
    );
  end if;

  update public.support_messages
     set email_delivery_status = v_target_status,
         email_delivery_error = case
           when v_target_status in ('failed', 'bounced')
             then left(coalesce(nullif(trim(coalesce(p_error, '')), ''), p_event_type), 500)
           else null
         end,
         email_delivery_next_retry_at = case
           when v_target_status in ('failed', 'bounced') then now() + interval '15 minutes'
           else null
         end,
         email_delivery_last_event_at = p_event_created_at
   where id = v_message.id;

  v_result := 'applied';
  update public.support_email_webhook_events
     set processing_result = v_result
   where svix_id = p_svix_id;

  insert into public.audit_log (
    actor_id, actor_role, action, entity_type, entity_id, metadata
  ) values (
    null, 'system', 'support.email_webhook_applied', 'support_message', v_message.id::text,
    json_build_object(
      'svix_id', p_svix_id,
      'event_type', p_event_type,
      'status', v_target_status,
      'provider_message_id', p_provider_message_id
    )
  );

  return json_build_object(
    'duplicate', false,
    'matched', true,
    'message_id', v_message.id,
    'status', v_target_status,
    'result', v_result
  );
end;
$$;

revoke all on function public.begin_support_email_delivery(uuid, int) from public;
revoke all on function public.set_support_email_delivery(uuid, text, text, text, int) from public;
revoke all on function public.apply_support_email_webhook(text, text, text, timestamptz, text, jsonb) from public;

grant execute on function public.begin_support_email_delivery(uuid, int) to authenticated;
grant execute on function public.set_support_email_delivery(uuid, text, text, text, int) to authenticated;
grant execute on function public.apply_support_email_webhook(text, text, text, timestamptz, text, jsonb) to service_role;
