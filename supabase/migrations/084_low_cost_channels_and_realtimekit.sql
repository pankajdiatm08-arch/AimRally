-- ═══════════════════════════════════════════════════════════════════════
-- 084 — LOW-COST CHANNEL CONTROLS + CLOUDFLARE REALTIMEKIT
--
-- Adds deploy-dark release controls for authentication, outbound channels
-- and the low-cost media topology. Every optional capability uses the same
-- master → user override → audience precedence introduced in 034/039.
--
-- Also stores the provider participant id needed to refresh a RealtimeKit
-- token without creating duplicate participant records on every reconnect.
-- No participant token is persisted.
-- ═══════════════════════════════════════════════════════════════════════

insert into public.feature_flags (
  key, enabled, description, label, category, risk_level, lifecycle,
  learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected
) values
  ('enableAnyEmailLogin', true,
   'Allow passwordless sign-in with any standards-compliant email address, including Outlook, Yahoo, college and company domains.',
   'Any-email sign-in', 'trust', 'medium', 'active', null, null, true, true, true),
  ('enableGoogleLogin', true,
   'Allow Google OAuth sign-in through the configured Supabase Auth provider.',
   'Google sign-in', 'trust', 'low', 'active', null, null, true, false, true),
  ('enableMicrosoftLogin', false,
   'Allow Microsoft / Outlook OAuth sign-in through the configured Supabase Azure provider.',
   'Microsoft and Outlook sign-in', 'trust', 'low', 'beta', null, null, true, false, true),
  ('enablePhoneOtpLogin', false,
   'Allow phone OTP sign-in. Code generation and verification stay in MentorPool; telecom delivery still requires an approved SMS provider.',
   'Phone OTP sign-in', 'trust', 'high', 'beta', null, null, true, true, true),
  ('enableEmailNotifications', true,
   'Permit outbound transactional and opted-in feed notifications by email when an email provider is configured.',
   'Email notifications', 'support', 'medium', 'active', null, null, false, true, true),
  ('enableWhatsAppNotifications', false,
   'Permit WhatsApp Business delivery when the recipient opted for it and the provider is configured.',
   'WhatsApp notifications', 'support', 'high', 'beta', null, null, false, true, true),
  ('enableFormSubmitContactFallback', false,
   'Allow a minimal anonymous contact form to fall back to FormSubmit if the native support database cannot accept the request. Never used for OTPs, payments or account-specific replies.',
   'FormSubmit contact fallback', 'support', 'medium', 'beta', null, null, true, true, true),
  ('enableCloudflareRealtimeKit', false,
   'Use Cloudflare RealtimeKit for embedded small-group audio/video while MentorPool continues to own attendance, chat, questions and permissions.',
   'Cloudflare RealtimeKit', 'delivery', 'high', 'beta', null, null, false, true, true),
  ('enableLiveVideo', true,
   'Permit camera-based live delivery for the current audience or explicitly targeted user.',
   'Live video', 'delivery', 'medium', 'active', null, null, false, true, true),
  ('enableLiveAudio', true,
   'Permit microphone and audio-only live delivery for the current audience or explicitly targeted user.',
   'Live audio', 'delivery', 'medium', 'active', null, null, false, true, true),
  ('enableLiveTextFallback', true,
   'Keep MentorPool attendance, chat, questions and pace signals available when media is disabled or a provider is unavailable.',
   'Text-room fallback', 'delivery', 'low', 'active', null, null, false, true, true),
  ('enableLiveProviderFallback', true,
   'Allow a failed preferred media provider to fall back to the next configured provider and finally the in-product text room.',
   'Live-provider fallback', 'delivery', 'medium', 'active', null, null, false, true, true),
  ('enableLowBandwidthMode', true,
   'Allow an audio-first preset and clear low-bandwidth guidance without changing attendance, chat or learning records.',
   'Low-bandwidth live mode', 'delivery', 'low', 'beta', null, null, false, false, true),
  ('enableR2MediaStorage', false,
   'Reserved release control for Cloudflare R2 recording storage. The current connected storage drivers remain local and Supabase until the R2 direct-upload adapter is completed and verified.',
   'Cloudflare R2 media storage', 'delivery', 'medium', 'planned', null, null, false, false, false),
  ('enableNearbyPartnerDiscovery', false,
   'Verified Learning Partners may privately opt into a coarse-city demand radar. Only aggregate demand and open public-venue opportunities are shown; no learner identity or exact location is exposed.',
   'Nearby demand for Learning Partners', 'growth', 'high', 'beta', false, null, false, true, true)
on conflict (key) do update set
  description = excluded.description,
  label = excluded.label,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  is_guardrail = excluded.is_guardrail,
  is_connected = excluded.is_connected;

-- Resolve a release control for a named target. Background delivery needs
-- this because a cron or mentor action notifies somebody else and therefore
-- cannot rely on auth.uid() being the recipient. The caller may only inspect
-- their own result, be a platform admin, or use the service-role boundary.
create or replace function public.feature_flag_for_user(
  p_key text,
  p_user_id uuid,
  p_role text default null
) returns table(enabled boolean, source text)
language plpgsql stable security definer set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt()->>'role', '');
  v_role text;
  v_flag public.feature_flags%rowtype;
  v_override boolean;
  v_has_override boolean := false;
begin
  if p_user_id is null then raise exception 'VALIDATION_FAILED'; end if;
  if v_caller is distinct from p_user_id
     and v_jwt_role <> 'service_role'
     and not public.has_scope('platform') then
    raise exception 'FORBIDDEN';
  end if;

  select * into v_flag from public.feature_flags where key = p_key;
  if v_flag.key is null then raise exception 'UNKNOWN_FLAG'; end if;

  if p_role in ('learner','mentor','admin') and exists (
    select 1 from public.role_memberships
     where user_id = p_user_id and role = p_role and status = 'active'
  ) then
    v_role := p_role;
  else
    select p.active_role into v_role
      from public.profiles p
     where p.id = p_user_id
       and exists (
         select 1 from public.role_memberships r
          where r.user_id = p.id and r.role = p.active_role and r.status = 'active'
       );

    if v_role is null then
      select r.role into v_role
        from public.role_memberships r
       where r.user_id = p_user_id and r.status = 'active'
       order by case r.role when 'learner' then 1 when 'mentor' then 2 else 3 end
       limit 1;
    end if;
  end if;

  select o.enabled, true into v_override, v_has_override
    from public.feature_flag_user_overrides o
   where o.flag_key = p_key and o.user_id = p_user_id;

  if not v_flag.enabled then
    return query select false, 'master_off'::text;
  elsif v_has_override then
    return query select v_override, 'user_override'::text;
  elsif v_role = 'learner' then
    return query select coalesce(v_flag.learner_enabled, v_flag.enabled), 'learner'::text;
  elsif v_role = 'mentor' then
    return query select coalesce(v_flag.mentor_enabled, v_flag.enabled), 'mentor'::text;
  else
    return query select v_flag.enabled, 'master'::text;
  end if;
end;
$$;

revoke all on function public.feature_flag_for_user(text,uuid,text) from public;
grant execute on function public.feature_flag_for_user(text,uuid,text) to authenticated, service_role;

-- The token is deliberately absent. Only the durable provider participant
-- id is retained so a fresh short-lived token can be issued on reconnect.
create table public.live_provider_participants (
  session_id              uuid not null references public.sessions(id) on delete cascade,
  provider                text not null,
  user_id                 uuid not null references public.profiles(id) on delete cascade,
  provider_participant_id text not null check (length(trim(provider_participant_id)) between 3 and 200),
  custom_participant_id   text not null check (length(trim(custom_participant_id)) between 8 and 128),
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  primary key (session_id, provider, user_id),
  unique (provider, provider_participant_id),
  constraint live_provider_participants_provider_check
    check (provider in ('cloudflare_realtimekit'))
);

create trigger trg_touch_live_provider_participants
before update on public.live_provider_participants
for each row execute function public.touch_updated_at();

alter table public.live_provider_participants enable row level security;

create policy live_provider_participants_self_read
on public.live_provider_participants for select
using (
  user_id = auth.uid()
  and (
    exists (
      select 1 from public.sessions s
       where s.id = session_id and s.mentor_id = auth.uid()
    )
    or exists (
      select 1 from public.session_participants sp
       where sp.session_id = session_id and sp.user_id = auth.uid()
         and sp.seat_status <> 'released'
    )
  )
);

create policy live_provider_participants_self_insert
on public.live_provider_participants for insert
with check (
  user_id = auth.uid()
  and provider = 'cloudflare_realtimekit'
  and (
    exists (
      select 1 from public.sessions s
       where s.id = session_id and s.mentor_id = auth.uid()
    )
    or exists (
      select 1 from public.session_participants sp
       where sp.session_id = session_id and sp.user_id = auth.uid()
         and sp.seat_status <> 'released'
    )
  )
);

create policy live_provider_participants_self_update
on public.live_provider_participants for update
using (user_id = auth.uid())
with check (user_id = auth.uid() and provider = 'cloudflare_realtimekit');

alter table public.live_rooms drop constraint if exists live_rooms_provider_check;
alter table public.live_rooms add constraint live_rooms_provider_check
  check (provider in ('mock', 'jitsi', 'hundred_ms', 'daily', 'cloudflare_realtimekit'));

-- Replace the two validation-bearing RPCs from 047 so the new provider can
-- be finalised through the same leased, concurrency-safe path.
create or replace function public.finalize_live_room_open(
  p_session_id uuid,
  p_token uuid,
  p_provider text,
  p_room_ref text
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_lease public.live_room_open_leases%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_provider not in ('mock', 'jitsi', 'hundred_ms', 'daily', 'cloudflare_realtimekit') then
    raise exception 'VALIDATION_FAILED';
  end if;
  if coalesce(trim(p_room_ref), '') = '' then raise exception 'VALIDATION_FAILED'; end if;

  select * into v_session from public.sessions where id = p_session_id for update;
  if v_session is null then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;
  if v_session.status not in ('scheduled', 'confirmed', 'live') then raise exception 'SESSION_CLOSED'; end if;

  select * into v_lease from public.live_room_open_leases where session_id = p_session_id for update;
  if v_lease.session_id is null
     or v_lease.token <> p_token
     or v_lease.claimed_by <> v_uid
     or v_lease.expires_at <= now() then
    raise exception 'ROOM_OPENING';
  end if;

  insert into public.live_rooms (session_id, provider, room_ref, opened_at, closed_at)
  values (p_session_id, p_provider, p_room_ref, now(), null)
  on conflict (session_id) do update
    set provider = excluded.provider,
        room_ref = excluded.room_ref,
        opened_at = coalesce(public.live_rooms.opened_at, excluded.opened_at),
        closed_at = null;

  if v_session.status in ('scheduled', 'confirmed') then
    update public.sessions
       set status = 'live', updated_at = now(),
           mentor_joined_at = coalesce(mentor_joined_at, now())
     where id = p_session_id;
  end if;

  insert into public.live_attendance (session_id, user_id)
  values (p_session_id, v_uid)
  on conflict (session_id, user_id) do update set last_seen_at = now();

  delete from public.live_room_open_leases where session_id = p_session_id and token = p_token;
  return json_build_object('session_id', p_session_id, 'opened', true);
end;
$$;

create or replace function public.open_live_room(
  p_session_id uuid, p_provider text, p_room_ref text
) returns json
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_session public.sessions%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_session from public.sessions where id = p_session_id for update;
  if v_session is null then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;
  if v_session.status not in ('scheduled', 'confirmed', 'live') then raise exception 'SESSION_CLOSED'; end if;
  if p_provider not in ('mock', 'jitsi', 'hundred_ms', 'daily', 'cloudflare_realtimekit')
     or coalesce(trim(p_room_ref), '') = '' then
    raise exception 'VALIDATION_FAILED';
  end if;

  insert into public.live_rooms (session_id, provider, room_ref, opened_at)
  values (p_session_id, p_provider, p_room_ref, now())
  on conflict (session_id) do update
    set opened_at = coalesce(public.live_rooms.opened_at, now()),
        closed_at = null,
        provider = excluded.provider,
        room_ref = excluded.room_ref;

  if v_session.status in ('scheduled', 'confirmed') then
    update public.sessions
       set status = 'live', updated_at = now(),
           mentor_joined_at = coalesce(mentor_joined_at, now())
     where id = p_session_id;
  end if;

  insert into public.live_attendance (session_id, user_id)
  values (p_session_id, v_uid)
  on conflict (session_id, user_id) do update set last_seen_at = now();

  return json_build_object('session_id', p_session_id, 'opened', true);
end;
$$;
