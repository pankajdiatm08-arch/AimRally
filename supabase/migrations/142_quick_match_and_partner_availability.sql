-- ═══════════════════════════════════════════════════════════════════════
-- 142 — QUICK MATCH + OPT-IN LEARNING PARTNER AVAILABILITY
--
-- All capabilities are SAFE-OFF and use the existing global/audience/user
-- rollout model. They do not alter booking, checkout, payment or live-room
-- state. Quick Match reuses the existing recommendation engine; this migration
-- only adds the opt-in presence/queue primitives that explicit intent can use.
-- ═══════════════════════════════════════════════════════════════════════

insert into public.feature_flags (
  key, enabled, rollout, description, label, category, risk_level, lifecycle,
  learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail, is_connected
) values
(
  'enableQuickMatch', false, 'none',
  'Let a signed-in learner turn an explicit current need, topic, language, budget and time window into a finite explainable result set, with a learning-pool fallback when inventory is absent.',
  'Quick Match', 'growth', 'low', 'beta',
  null, false, false, true, true
),
(
  'enableInstantPartnerAvailability', false, 'none',
  'Let a verified Learning Partner opt into a temporary available-now presence window. Presence expires unless the partner keeps the dashboard alive; it never creates a class or moves money by itself.',
  'Learning Partner available now', 'delivery', 'medium', 'beta',
  null, null, false, true, true
),
(
  'enableAvailabilityQueue', false, 'none',
  'Let a learner ask to be notified when a specific opted-in Learning Partner becomes available. The queue stores no contact details and never bypasses normal booking/advisory/payment flows.',
  'Notify me when available', 'growth', 'low', 'beta',
  null, false, false, true, true
)
on conflict (key) do update set
  description=excluded.description,label=excluded.label,category=excluded.category,
  risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,
  learner_enabled=excluded.learner_enabled,mentor_enabled=excluded.mentor_enabled,
  anonymous_enabled=excluded.anonymous_enabled,is_guardrail=excluded.is_guardrail,
  is_connected=excluded.is_connected;

create table public.partner_live_availability (
  mentor_id           uuid primary key references public.profiles(id) on delete cascade,
  available_until     timestamptz not null,
  last_heartbeat_at   timestamptz not null default now(),
  quick_call_minutes  integer not null default 30 check (quick_call_minutes between 20 and 120),
  note                text check (note is null or length(trim(note)) <= 240),
  updated_at          timestamptz not null default now()
);

create index idx_partner_live_availability_active
  on public.partner_live_availability(available_until desc,last_heartbeat_at desc);

create table public.partner_availability_queue (
  id          uuid primary key default gen_random_uuid(),
  mentor_id   uuid not null references public.profiles(id) on delete cascade,
  learner_id  uuid not null references public.profiles(id) on delete cascade,
  status      text not null default 'waiting' check (status in ('waiting','notified','cancelled','expired')),
  requested_at timestamptz not null default now(),
  expires_at   timestamptz not null default (now()+interval '24 hours'),
  notified_at  timestamptz,
  updated_at   timestamptz not null default now()
);

create unique index uq_partner_availability_queue_active
  on public.partner_availability_queue(mentor_id,learner_id)
  where status='waiting';
create index idx_partner_availability_queue_mentor
  on public.partner_availability_queue(mentor_id,status,expires_at);

alter table public.partner_live_availability enable row level security;
alter table public.partner_availability_queue enable row level security;
-- RPC-only by design: no direct policies. Public projections expose only the
-- minimum presence data needed for matching; queue membership is self-only.

create or replace function public.partner_availability_is_on(p_uid uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select p_uid is not null and coalesce((
    select enabled from public.feature_flag_for_user('enableInstantPartnerAvailability',p_uid,'mentor') limit 1
  ),false);
$$;

create or replace function public.partner_is_busy(p_mentor_id uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists(
    select 1 from public.sessions s
     where s.mentor_id=p_mentor_id and s.status='live'
  );
$$;

create or replace function public.set_partner_live_availability(
  p_available boolean,
  p_window_minutes integer default 30,
  p_quick_call_minutes integer default 30,
  p_note text default null
) returns jsonb
language plpgsql security definer set search_path=public as $$
declare
  v_uid uuid:=auth.uid();
  v_until timestamptz;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.partner_availability_is_on(v_uid) then raise exception 'FEATURE_DISABLED'; end if;
  if not exists(select 1 from public.role_memberships where user_id=v_uid and role='mentor' and status='active') then raise exception 'ROLE_NOT_HELD'; end if;
  if not exists(select 1 from public.mentor_profiles where user_id=v_uid and verified_title is not null) then raise exception 'VERIFICATION_REQUIRED'; end if;
  if p_window_minutes not between 5 and 240 or p_quick_call_minutes not between 20 and 120 then raise exception 'VALIDATION_FAILED'; end if;
  if p_note is not null and length(trim(p_note))>240 then raise exception 'VALIDATION_FAILED'; end if;

  if not coalesce(p_available,false) then
    delete from public.partner_live_availability where mentor_id=v_uid;
    return jsonb_build_object('available',false);
  end if;

  v_until:=now()+make_interval(mins=>p_window_minutes);
  insert into public.partner_live_availability(mentor_id,available_until,last_heartbeat_at,quick_call_minutes,note,updated_at)
  values(v_uid,v_until,now(),p_quick_call_minutes,nullif(trim(p_note),''),now())
  on conflict(mentor_id) do update set
    available_until=excluded.available_until,last_heartbeat_at=now(),
    quick_call_minutes=excluded.quick_call_minutes,note=excluded.note,updated_at=now();

  return jsonb_build_object('available',true,'availableUntil',v_until,'quickCallMinutes',p_quick_call_minutes);
end;
$$;

create or replace function public.heartbeat_partner_live_availability()
returns jsonb
language plpgsql security definer set search_path=public as $$
declare
  v_uid uuid:=auth.uid();
  v_row public.partner_live_availability%rowtype;
  v_queue record;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.partner_availability_is_on(v_uid) then raise exception 'FEATURE_DISABLED'; end if;
  select * into v_row from public.partner_live_availability where mentor_id=v_uid for update;
  if not found or v_row.available_until<=now() then
    delete from public.partner_live_availability where mentor_id=v_uid;
    return jsonb_build_object('available',false);
  end if;
  update public.partner_live_availability set last_heartbeat_at=now(),updated_at=now() where mentor_id=v_uid;

  -- Keep the opt-in window alive while a partner is teaching, but do not
  -- advertise or notify another learner until that live class has ended.
  if public.partner_is_busy(v_uid) then
    return jsonb_build_object('available',true,'busy',true,'availableUntil',v_row.available_until,'quickCallMinutes',v_row.quick_call_minutes);
  end if;

  -- The queue becomes useful only if it actually notifies. In-app notices are
  -- idempotent by notification_log's (user,event_type,entity_id) constraint.
  for v_queue in
    select q.id,q.learner_id from public.partner_availability_queue q
     where q.mentor_id=v_uid and q.status='waiting' and q.expires_at>now()
     order by q.requested_at limit 100
  loop
    insert into public.notification_log(user_id,event_type,entity_id,channel,status,payload,sent_at)
    values(v_queue.learner_id,'partner_available',v_queue.id::text,'in_app','sent',
      jsonb_build_object('mentorId',v_uid,'href','/mentors/'||v_uid::text),now())
    on conflict(user_id,event_type,entity_id) do nothing;
    update public.partner_availability_queue set status='notified',notified_at=now(),updated_at=now() where id=v_queue.id;
  end loop;

  return jsonb_build_object('available',true,'availableUntil',v_row.available_until,'quickCallMinutes',v_row.quick_call_minutes);
end;
$$;

create or replace function public.active_partner_availability(
  p_vertical text default null,
  p_limit integer default 20
) returns table(
  mentor_id uuid,mentor_name text,verified_title text,quick_call_minutes integer,
  note text,available_until timestamptz,last_heartbeat_at timestamptz,vertical_keys text[]
)
language sql stable security definer set search_path=public as $$
  with flag as (
    select coalesce((select enabled from public.feature_flags_for_current_user('learner') where key='enableInstantPartnerAvailability'),false) ok
  ), rows as (
    select a.mentor_id,p.full_name,mp.verified_title,a.quick_call_minutes,a.note,a.available_until,a.last_heartbeat_at,
           coalesce(array_agg(distinct s.vertical_key) filter(where s.vertical_key is not null),'{}'::text[]) vertical_keys
      from public.partner_live_availability a
      join public.profiles p on p.id=a.mentor_id
      join public.mentor_profiles mp on mp.user_id=a.mentor_id and mp.verified_title is not null
      left join public.sessions s on s.mentor_id=a.mentor_id and s.status in('scheduled','confirmed','live')
     where a.available_until>now()
       and a.last_heartbeat_at>now()-interval '75 seconds'
       and not public.partner_is_busy(a.mentor_id)
       and public.partner_availability_is_on(a.mentor_id)
     group by a.mentor_id,p.full_name,mp.verified_title,a.quick_call_minutes,a.note,a.available_until,a.last_heartbeat_at
  )
  select r.mentor_id,r.full_name,r.verified_title,r.quick_call_minutes,r.note,r.available_until,r.last_heartbeat_at,r.vertical_keys
    from rows r cross join flag f
   where f.ok and (p_vertical is null or p_vertical=any(r.vertical_keys))
   order by r.available_until asc,r.full_name
   limit greatest(1,least(coalesce(p_limit,20),50));
$$;

create or replace function public.join_partner_availability_queue(
  p_mentor_id uuid,
  p_expiry_hours integer default 24
) returns jsonb
language plpgsql security definer set search_path=public as $$
declare
  v_uid uuid:=auth.uid(); v_id uuid; v_available boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not coalesce((select enabled from public.feature_flags_for_current_user('learner') where key='enableAvailabilityQueue'),false) then raise exception 'FEATURE_DISABLED'; end if;
  if not exists(select 1 from public.role_memberships where user_id=v_uid and role='learner' and status='active') then raise exception 'ROLE_NOT_HELD'; end if;
  if not exists(select 1 from public.mentor_profiles where user_id=p_mentor_id and verified_title is not null) then raise exception 'NOT_FOUND'; end if;
  if not public.partner_availability_is_on(p_mentor_id) then raise exception 'NOT_FOUND'; end if;
  if p_mentor_id=v_uid then raise exception 'VALIDATION_FAILED'; end if;
  if p_expiry_hours not between 1 and 72 then raise exception 'VALIDATION_FAILED'; end if;

  select exists(select 1 from public.partner_live_availability a where a.mentor_id=p_mentor_id and a.available_until>now() and a.last_heartbeat_at>now()-interval '75 seconds' and not public.partner_is_busy(p_mentor_id)) into v_available;
  -- Close the render-to-click race without leaving behind a fake queue row.
  -- The caller should route straight into the existing advisory/request flow.
  if v_available then
    return jsonb_build_object('id',null,'availableNow',true,'status','available');
  end if;

  insert into public.partner_availability_queue(mentor_id,learner_id,status,expires_at)
  values(p_mentor_id,v_uid,'waiting',now()+make_interval(hours=>p_expiry_hours))
  on conflict(mentor_id,learner_id) where status='waiting' do update set expires_at=excluded.expires_at,updated_at=now()
  returning id into v_id;

  return jsonb_build_object('id',v_id,'availableNow',false,'status','waiting');
end;
$$;

create or replace function public.my_partner_availability_queue()
returns table(id uuid,mentor_id uuid,mentor_name text,status text,requested_at timestamptz,expires_at timestamptz,notified_at timestamptz)
language sql stable security definer set search_path=public as $$
  select q.id,q.mentor_id,p.full_name,q.status,q.requested_at,q.expires_at,q.notified_at
    from public.partner_availability_queue q join public.profiles p on p.id=q.mentor_id
   where q.learner_id=auth.uid() and q.status in('waiting','notified') and q.expires_at>now()
   order by q.requested_at desc;
$$;

create or replace function public.cancel_partner_availability_queue(p_id uuid)
returns void language plpgsql security definer set search_path=public as $$
begin
  if auth.uid() is null then raise exception 'UNAUTHENTICATED'; end if;
  update public.partner_availability_queue set status='cancelled',updated_at=now() where id=p_id and learner_id=auth.uid() and status in('waiting','notified');
  if not found then raise exception 'NOT_FOUND'; end if;
end;
$$;


create or replace function public.my_partner_live_availability()
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_row public.partner_live_availability%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.partner_availability_is_on(v_uid) then raise exception 'FEATURE_DISABLED'; end if;
  select * into v_row from public.partner_live_availability where mentor_id=v_uid;
  if not found or v_row.available_until<=now() then return jsonb_build_object('available',false); end if;
  return jsonb_build_object('available',v_row.last_heartbeat_at>now()-interval '75 seconds','availableUntil',v_row.available_until,
    'lastHeartbeatAt',v_row.last_heartbeat_at,'quickCallMinutes',v_row.quick_call_minutes,'note',v_row.note);
end;
$$;

create or replace function public.partner_live_availability_for(p_mentor_id uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_row public.partner_live_availability%rowtype; v_p public.profiles%rowtype; v_m public.mentor_profiles%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not coalesce((select enabled from public.feature_flags_for_current_user('learner') where key='enableInstantPartnerAvailability'),false) then raise exception 'FEATURE_DISABLED'; end if;
  if not public.partner_availability_is_on(p_mentor_id) then return jsonb_build_object('available',false); end if;
  select * into v_row from public.partner_live_availability where mentor_id=p_mentor_id and available_until>now() and last_heartbeat_at>now()-interval '75 seconds';
  if not found then return jsonb_build_object('available',false); end if;
  if public.partner_is_busy(p_mentor_id) then return jsonb_build_object('available',false,'busy',true); end if;
  select * into v_p from public.profiles where id=p_mentor_id; select * into v_m from public.mentor_profiles where user_id=p_mentor_id;
  if v_m.verified_title is null then return jsonb_build_object('available',false); end if;
  return jsonb_build_object('available',true,'mentorId',p_mentor_id,'mentorName',v_p.full_name,'verifiedTitle',v_m.verified_title,
    'quickCallMinutes',v_row.quick_call_minutes,'note',v_row.note,'availableUntil',v_row.available_until,'lastHeartbeatAt',v_row.last_heartbeat_at);
end;
$$;

revoke all on function public.set_partner_live_availability(boolean,integer,integer,text) from public,anon,authenticated;
grant execute on function public.set_partner_live_availability(boolean,integer,integer,text) to authenticated;
revoke all on function public.heartbeat_partner_live_availability() from public,anon,authenticated;
grant execute on function public.heartbeat_partner_live_availability() to authenticated;
revoke all on function public.my_partner_live_availability() from public,anon,authenticated;
grant execute on function public.my_partner_live_availability() to authenticated;
revoke all on function public.partner_live_availability_for(uuid) from public,anon,authenticated;
grant execute on function public.partner_live_availability_for(uuid) to authenticated;
revoke all on function public.active_partner_availability(text,integer) from public;
grant execute on function public.active_partner_availability(text,integer) to authenticated;
revoke all on function public.join_partner_availability_queue(uuid,integer) from public,anon,authenticated;
grant execute on function public.join_partner_availability_queue(uuid,integer) to authenticated;
revoke all on function public.my_partner_availability_queue() from public,anon,authenticated;
grant execute on function public.my_partner_availability_queue() to authenticated;
revoke all on function public.cancel_partner_availability_queue(uuid) from public,anon,authenticated;
grant execute on function public.cancel_partner_availability_queue(uuid) to authenticated;
