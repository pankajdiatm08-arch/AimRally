-- ═══════════════════════════════════════════════════════════════════════
-- 086 — REALTIMEKIT MONTHLY BUDGET GUARD
--
-- Realtime media is usage-priced after Cloudflare RealtimeKit leaves beta.
-- This migration makes the budget a database invariant rather than a note in
-- deployment documentation. A participant receives video/audio only after a
-- conservative reservation succeeds; otherwise the caller is downgraded to
-- audio and finally MentorPool's in-product text room.
--
-- Reservations intentionally use the complete scheduled class duration.
-- This over-estimates provider billing for no-shows and early departures, but
-- it is the safe direction for an owner who needs a hard monthly ceiling.
-- One participant/session/provider row means reconnects never reserve twice.
-- ═══════════════════════════════════════════════════════════════════════

create table public.media_budget_settings (
  id                              smallint primary key default 1 check (id = 1),
  monthly_budget_microusd         bigint not null default 3000000
                                  check (monthly_budget_microusd between 0 and 1000000000),
  video_microusd_per_minute       integer not null default 2000
                                  check (video_microusd_per_minute between 0 and 1000000),
  audio_microusd_per_minute       integer not null default 500
                                  check (audio_microusd_per_minute between 0 and 1000000),
  video_soft_limit_bps            integer not null default 8000
                                  check (video_soft_limit_bps between 0 and 10000),
  max_reserved_minutes_per_person integer not null default 480
                                  check (max_reserved_minutes_per_person between 10 and 480),
  updated_by                      uuid references public.profiles(id),
  updated_at                      timestamptz not null default now()
);

insert into public.media_budget_settings(id) values (1)
on conflict (id) do nothing;

create table public.media_usage_reservations (
  id                      uuid primary key default gen_random_uuid(),
  billing_month           date not null,
  session_id              uuid not null references public.sessions(id) on delete cascade,
  user_id                 uuid not null references public.profiles(id) on delete cascade,
  provider                text not null check (provider = 'cloudflare_realtimekit'),
  media_mode              text not null check (media_mode in ('video_audio','audio_only')),
  reserved_minutes        integer not null check (reserved_minutes between 1 and 480),
  reserved_microusd       bigint not null check (reserved_microusd >= 0),
  created_at              timestamptz not null default now(),
  unique (session_id, provider, user_id)
);

create index idx_media_usage_reservations_month
  on public.media_usage_reservations(billing_month, media_mode);

alter table public.media_budget_settings enable row level security;
alter table public.media_usage_reservations enable row level security;

create policy media_budget_settings_platform_read
on public.media_budget_settings for select
using (public.has_scope('platform'));

create policy media_usage_reservations_self_read
on public.media_usage_reservations for select
using (user_id = auth.uid() or public.has_scope('platform'));

-- No direct mutation policies. The RPCs below serialize the monthly budget
-- and restrict which columns an administrator may change.

create or replace function public.reserve_realtimekit_budget(
  p_session_id uuid,
  p_requested_mode text,
  p_allow_audio_fallback boolean default true
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_existing public.media_usage_reservations%rowtype;
  v_settings public.media_budget_settings%rowtype;
  v_month date := date_trunc('month', now())::date;
  v_minutes integer;
  v_used bigint := 0;
  v_soft_limit bigint;
  v_video_cost bigint;
  v_audio_cost bigint;
  v_mode text := 'text_only';
  v_cost bigint := 0;
  v_reason text := null;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_requested_mode not in ('video_audio','audio_only','text_only') then
    raise exception 'VALIDATION_FAILED';
  end if;

  select * into v_session from public.sessions where id = p_session_id;
  if v_session.id is null then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid and not exists (
    select 1 from public.session_participants sp
     where sp.session_id = p_session_id and sp.user_id = v_uid
       and sp.seat_status <> 'released'
  ) then raise exception 'NOT_A_PARTICIPANT'; end if;

  if not exists (
    select 1 from public.live_rooms lr
     where lr.session_id = p_session_id
       and lr.provider = 'cloudflare_realtimekit'
       and lr.opened_at is not null and lr.closed_at is null
  ) then raise exception 'ROOM_NOT_OPEN'; end if;

  if p_requested_mode = 'text_only' then
    return json_build_object(
      'media_mode','text_only','reason','requested_text','reserved_minutes',0,
      'reserved_microusd',0,'used_microusd',0,'budget_microusd',0
    );
  end if;

  -- Reconnects reuse the original budget decision. They receive a fresh
  -- provider token, but no second reservation and no double-counted cost.
  select * into v_existing
    from public.media_usage_reservations
   where session_id = p_session_id
     and provider = 'cloudflare_realtimekit'
     and user_id = v_uid;
  if v_existing.id is not null then
    select coalesce(sum(reserved_microusd),0) into v_used
      from public.media_usage_reservations where billing_month = v_month;
    select * into v_settings from public.media_budget_settings where id = 1;
    return json_build_object(
      'media_mode',v_existing.media_mode,'reason','existing_reservation',
      'reserved_minutes',v_existing.reserved_minutes,
      'reserved_microusd',v_existing.reserved_microusd,
      'used_microusd',v_used,'budget_microusd',v_settings.monthly_budget_microusd
    );
  end if;

  -- One lock for the monthly allowance. Without this, two first-time joins
  -- on separate Worker isolates could both read the same remaining budget.
  perform pg_advisory_xact_lock(hashtext('realtimekit-budget:' || v_month::text));

  -- Re-check after acquiring the lock because another request may have
  -- inserted this participant while we waited.
  select * into v_existing
    from public.media_usage_reservations
   where session_id = p_session_id
     and provider = 'cloudflare_realtimekit'
     and user_id = v_uid;
  if v_existing.id is not null then
    select coalesce(sum(reserved_microusd),0) into v_used
      from public.media_usage_reservations where billing_month = v_month;
    select * into v_settings from public.media_budget_settings where id = 1;
    return json_build_object(
      'media_mode',v_existing.media_mode,'reason','existing_reservation',
      'reserved_minutes',v_existing.reserved_minutes,
      'reserved_microusd',v_existing.reserved_microusd,
      'used_microusd',v_used,'budget_microusd',v_settings.monthly_budget_microusd
    );
  end if;

  select * into v_settings from public.media_budget_settings where id = 1 for update;
  if v_settings.id is null then raise exception 'CONFIGURATION_MISSING'; end if;

  v_minutes := greatest(10, least(v_session.duration_minutes, v_settings.max_reserved_minutes_per_person));
  select coalesce(sum(reserved_microusd),0) into v_used
    from public.media_usage_reservations where billing_month = v_month;

  v_soft_limit := floor(v_settings.monthly_budget_microusd * v_settings.video_soft_limit_bps / 10000.0)::bigint;
  v_video_cost := v_minutes::bigint * v_settings.video_microusd_per_minute::bigint;
  v_audio_cost := v_minutes::bigint * v_settings.audio_microusd_per_minute::bigint;

  if p_requested_mode = 'video_audio'
     and v_used < v_soft_limit
     and v_used + v_video_cost <= v_settings.monthly_budget_microusd then
    v_mode := 'video_audio'; v_cost := v_video_cost; v_reason := 'within_video_budget';
  elsif coalesce(p_allow_audio_fallback,false)
     and v_used + v_audio_cost <= v_settings.monthly_budget_microusd then
    v_mode := 'audio_only'; v_cost := v_audio_cost;
    v_reason := case when p_requested_mode = 'audio_only' then 'within_audio_budget' else 'video_budget_soft_or_hard_limit' end;
  else
    v_mode := 'text_only'; v_cost := 0; v_reason := 'monthly_media_budget_reached';
  end if;

  if v_mode <> 'text_only' then
    insert into public.media_usage_reservations(
      billing_month,session_id,user_id,provider,media_mode,reserved_minutes,reserved_microusd
    ) values (
      v_month,p_session_id,v_uid,'cloudflare_realtimekit',v_mode,v_minutes,v_cost
    );
    v_used := v_used + v_cost;
  end if;

  return json_build_object(
    'media_mode',v_mode,'reason',v_reason,'reserved_minutes',case when v_mode='text_only' then 0 else v_minutes end,
    'reserved_microusd',v_cost,'used_microusd',v_used,
    'budget_microusd',v_settings.monthly_budget_microusd
  );
end;
$$;

create or replace function public.admin_media_budget_snapshot()
returns json
language plpgsql stable security definer set search_path = public as $$
declare
  v_settings public.media_budget_settings%rowtype;
  v_month date := date_trunc('month', now())::date;
  v_video_minutes bigint;
  v_audio_minutes bigint;
  v_used bigint;
  v_participants bigint;
begin
  if not public.has_scope('platform') then raise exception 'SCOPE_REQUIRED'; end if;
  select * into v_settings from public.media_budget_settings where id = 1;
  if v_settings.id is null then raise exception 'CONFIGURATION_MISSING'; end if;

  select
    coalesce(sum(reserved_minutes) filter (where media_mode='video_audio'),0),
    coalesce(sum(reserved_minutes) filter (where media_mode='audio_only'),0),
    coalesce(sum(reserved_microusd),0),
    count(*)
  into v_video_minutes,v_audio_minutes,v_used,v_participants
  from public.media_usage_reservations where billing_month=v_month;

  return json_build_object(
    'billing_month',v_month,
    'monthly_budget_microusd',v_settings.monthly_budget_microusd,
    'video_microusd_per_minute',v_settings.video_microusd_per_minute,
    'audio_microusd_per_minute',v_settings.audio_microusd_per_minute,
    'video_soft_limit_bps',v_settings.video_soft_limit_bps,
    'max_reserved_minutes_per_person',v_settings.max_reserved_minutes_per_person,
    'used_microusd',v_used,
    'remaining_microusd',greatest(v_settings.monthly_budget_microusd-v_used,0),
    'video_reserved_minutes',v_video_minutes,
    'audio_reserved_minutes',v_audio_minutes,
    'participant_reservations',v_participants,
    'updated_at',v_settings.updated_at
  );
end;
$$;

create or replace function public.admin_set_media_budget(
  p_monthly_budget_microusd bigint,
  p_video_microusd_per_minute integer,
  p_audio_microusd_per_minute integer,
  p_video_soft_limit_bps integer,
  p_max_reserved_minutes_per_person integer,
  p_reason text
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_old public.media_budget_settings%rowtype;
begin
  if not public.has_scope('platform') then raise exception 'SCOPE_REQUIRED'; end if;
  if length(trim(coalesce(p_reason,''))) < 3 then raise exception 'REASON_REQUIRED'; end if;
  if p_monthly_budget_microusd not between 0 and 1000000000
     or p_video_microusd_per_minute not between 0 and 1000000
     or p_audio_microusd_per_minute not between 0 and 1000000
     or p_video_soft_limit_bps not between 0 and 10000
     or p_max_reserved_minutes_per_person not between 10 and 480 then
    raise exception 'VALIDATION_FAILED';
  end if;

  select * into v_old from public.media_budget_settings where id=1 for update;
  update public.media_budget_settings set
    monthly_budget_microusd=p_monthly_budget_microusd,
    video_microusd_per_minute=p_video_microusd_per_minute,
    audio_microusd_per_minute=p_audio_microusd_per_minute,
    video_soft_limit_bps=p_video_soft_limit_bps,
    max_reserved_minutes_per_person=p_max_reserved_minutes_per_person,
    updated_by=v_uid,updated_at=now()
  where id=1;

  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason,metadata)
  values (v_uid,'admin','media.budget_updated','media_budget_settings','1',trim(p_reason),
    jsonb_build_object(
      'old_budget_microusd',v_old.monthly_budget_microusd,
      'new_budget_microusd',p_monthly_budget_microusd,
      'video_rate',p_video_microusd_per_minute,
      'audio_rate',p_audio_microusd_per_minute,
      'video_soft_limit_bps',p_video_soft_limit_bps,
      'max_reserved_minutes_per_person',p_max_reserved_minutes_per_person
    ));

  return public.admin_media_budget_snapshot();
end;
$$;

revoke all on function public.reserve_realtimekit_budget(uuid,text,boolean) from public;
revoke all on function public.admin_media_budget_snapshot() from public;
revoke all on function public.admin_set_media_budget(bigint,integer,integer,integer,integer,text) from public;
grant execute on function public.reserve_realtimekit_budget(uuid,text,boolean) to authenticated;
grant execute on function public.admin_media_budget_snapshot() to authenticated;
grant execute on function public.admin_set_media_budget(bigint,integer,integer,integer,integer,text) to authenticated;
