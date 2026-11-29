-- 089 - V13 expertise delivery templates: workshops + webinars.
-- Extends sessions instead of forking the booking/payment/live-room model.

alter table public.sessions
  add column if not exists experience_type text not null default 'class'
    check (experience_type in ('class','workshop','webinar','consultation','research'));

create index if not exists idx_sessions_experience_discovery
  on public.sessions(experience_type,status,scheduled_at);

create table public.workshop_settings (
  session_id uuid primary key references public.sessions(id) on delete cascade,
  preparation_instructions text,
  materials_json jsonb not null default '[]'::jsonb,
  equipment_json jsonb not null default '[]'::jsonb,
  safety_instructions text,
  learner_showcase_enabled boolean not null default false,
  second_camera_recommended boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.webinar_settings (
  session_id uuid primary key references public.sessions(id) on delete cascade,
  presenter_limit int not null default 3 check (presenter_limit between 1 and 8),
  audience_chat_enabled boolean not null default true,
  qna_enabled boolean not null default true,
  polls_enabled boolean not null default true,
  attendee_audio_mode text not null default 'off' check (attendee_audio_mode in ('off','stage_only')),
  attendee_video_mode text not null default 'off' check (attendee_video_mode in ('off','stage_only')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.webinar_presenters (
  session_id uuid not null references public.sessions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'presenter' check (role in ('lead','presenter','moderator')),
  status text not null default 'invited' check (status in ('invited','accepted','declined','removed')),
  invited_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  primary key(session_id,user_id)
);

create trigger trg_touch_workshop_settings before update on public.workshop_settings
for each row execute function public.touch_updated_at();
create trigger trg_touch_webinar_settings before update on public.webinar_settings
for each row execute function public.touch_updated_at();

alter table public.workshop_settings enable row level security;
alter table public.webinar_settings enable row level security;
alter table public.webinar_presenters enable row level security;

create policy workshop_party_read on public.workshop_settings for select using(public.is_session_party(session_id));
create policy webinar_party_read on public.webinar_settings for select using(public.is_session_party(session_id));
create policy webinar_presenter_self_read on public.webinar_presenters for select using(user_id=auth.uid() or public.is_session_party(session_id));
create policy workshop_no_direct_write on public.workshop_settings for insert with check(false);
create policy webinar_no_direct_write on public.webinar_settings for insert with check(false);
create policy webinar_presenters_no_direct_write on public.webinar_presenters for insert with check(false);

create or replace function public.configure_workshop(
  p_session_id uuid,
  p_preparation text default null,
  p_materials jsonb default '[]'::jsonb,
  p_equipment jsonb default '[]'::jsonb,
  p_safety text default null,
  p_showcase boolean default false,
  p_second_camera boolean default false
) returns void language plpgsql security definer set search_path=public as $$
begin
  if auth.uid() is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists(select 1 from public.feature_flags_for_current_user('mentor') where key='enableHandsOnWorkshops' and enabled) then raise exception 'FEATURE_DISABLED'; end if;
  if not exists(select 1 from public.sessions where id=p_session_id and mentor_id=auth.uid()) then raise exception 'FORBIDDEN'; end if;
  update public.sessions set experience_type='workshop' where id=p_session_id;
  insert into public.workshop_settings(session_id,preparation_instructions,materials_json,equipment_json,safety_instructions,learner_showcase_enabled,second_camera_recommended)
  values(p_session_id,nullif(trim(coalesce(p_preparation,'')),''),coalesce(p_materials,'[]'::jsonb),coalesce(p_equipment,'[]'::jsonb),nullif(trim(coalesce(p_safety,'')),''),coalesce(p_showcase,false),coalesce(p_second_camera,false))
  on conflict(session_id) do update set preparation_instructions=excluded.preparation_instructions,materials_json=excluded.materials_json,equipment_json=excluded.equipment_json,safety_instructions=excluded.safety_instructions,learner_showcase_enabled=excluded.learner_showcase_enabled,second_camera_recommended=excluded.second_camera_recommended,updated_at=now();
end; $$;

create or replace function public.configure_webinar(
  p_session_id uuid,p_presenter_limit int default 3,p_chat boolean default true,p_qna boolean default true,p_polls boolean default true
) returns void language plpgsql security definer set search_path=public as $$
begin
  if auth.uid() is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists(select 1 from public.feature_flags_for_current_user('mentor') where key='enableWebinars' and enabled) then raise exception 'FEATURE_DISABLED'; end if;
  if not exists(select 1 from public.sessions where id=p_session_id and mentor_id=auth.uid()) then raise exception 'FORBIDDEN'; end if;
  if coalesce(p_presenter_limit,0) not between 1 and 8 then raise exception 'VALIDATION_FAILED'; end if;
  update public.sessions set experience_type='webinar' where id=p_session_id;
  insert into public.webinar_settings(session_id,presenter_limit,audience_chat_enabled,qna_enabled,polls_enabled)
  values(p_session_id,p_presenter_limit,p_chat,p_qna,p_polls)
  on conflict(session_id) do update set presenter_limit=excluded.presenter_limit,audience_chat_enabled=excluded.audience_chat_enabled,qna_enabled=excluded.qna_enabled,polls_enabled=excluded.polls_enabled,updated_at=now();
  insert into public.webinar_presenters(session_id,user_id,role,status,invited_by)
  values(p_session_id,auth.uid(),'lead','accepted',auth.uid()) on conflict(session_id,user_id) do update set role='lead',status='accepted';
end; $$;

insert into public.feature_flags(key,enabled,description,label,category,risk_level,lifecycle,learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected)
values
 ('enableHandsOnWorkshops',false,'Enable structured practical workshops with preparation, equipment and safety guidance.','Hands-on workshops','learning','medium','active',false,false,false,false,true),
 ('enableWebinars',false,'Enable presenter-led large-audience webinar delivery using the existing live-room and payment model.','Webinars','delivery','medium','active',false,false,false,false,true),
 ('enableWebinarStagePromotion',false,'Allow moderated temporary audience promotion to presenter media. Not connected until the full stage workflow ships.','Webinar stage promotion','delivery','high','planned',false,false,false,true,false)
on conflict(key) do update set description=excluded.description,label=excluded.label,category=excluded.category,risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,is_connected=excluded.is_connected;
