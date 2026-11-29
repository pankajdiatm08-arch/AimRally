-- 104 — Seasonal / announcement spotlights.
-- These are admin-curated, source-attributed events. A high-priority event can
-- reorder relevant cards, but it can never bypass V15's same-field guardrail.
-- Do not create one feature flag per exam; event inventory belongs in data.

create table public.seasonal_events (
  id uuid primary key default gen_random_uuid(),
  title text not null check(length(trim(title)) between 5 and 180),
  summary text not null check(length(trim(summary)) between 10 and 700),
  event_type text not null check(event_type in ('exam_announcement','application_window','interview_window','result_window','hiring_drive','seasonal_demand','other')),
  vertical_key text references public.verticals(key),
  domain_key text,
  source_url text not null check(source_url ~ '^https://'),
  source_label text not null check(length(trim(source_label)) between 2 and 120),
  official_source boolean not null default false,
  important_at timestamptz,
  visible_from timestamptz not null default now(),
  visible_until timestamptz not null,
  priority smallint not null default 50 check(priority between 1 and 100),
  cta_label text not null default 'Explore relevant learning' check(length(trim(cta_label)) between 2 and 60),
  cta_href text check(cta_href is null or cta_href ~ '^/'),
  status text not null default 'draft' check(status in ('draft','active','paused','expired')),
  created_by uuid references public.profiles(id),
  updated_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint seasonal_window_valid check(visible_until>visible_from)
);
create index idx_seasonal_events_active on public.seasonal_events(status,visible_from,visible_until,priority desc);
alter table public.seasonal_events enable row level security;
create policy seasonal_events_platform_admin_read on public.seasonal_events for select using(public.has_scope('platform'));
create policy seasonal_events_no_direct_write on public.seasonal_events for all using(false) with check(false);
create trigger trg_touch_seasonal_events before update on public.seasonal_events for each row execute function public.touch_updated_at();

insert into public.feature_flags(
 key,enabled,label,description,category,risk_level,lifecycle,
 learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values
 ('enableSeasonalSpotlights',false,'Seasonal and announcement spotlights','Show source-attributed, time-bounded exam/hiring/application spotlights only when they match the viewer learning field.','growth','medium','beta',null,null,false,true,true),
 ('enableSeasonalCountdowns',false,'Seasonal countdowns','Show a calm countdown for a relevant official deadline or event. Countdown does not imply scarcity or guarantee availability.','growth','low','beta',null,null,false,true,true)
on conflict(key) do update set label=excluded.label,description=excluded.description,category=excluded.category,risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,is_guardrail=excluded.is_guardrail,is_connected=excluded.is_connected;

create or replace function public.seasonal_spotlights_for_current_user(p_role text default 'learner',p_limit int default 3)
returns table(id uuid,title text,summary text,event_type text,source_url text,source_label text,official_source boolean,important_at timestamptz,visible_until timestamptz,priority smallint,cta_label text,cta_href text,rank_reason text)
language sql stable security definer set search_path=public as $$
 with flag as (
   select coalesce((select f.enabled from public.feature_flags_for_current_user(p_role) f where f.key='enableSeasonalSpotlights'),false) as enabled
 ), learner_ctx as (
   select c.domain_key from public.strict_learning_context_for_user(auth.uid()) c where p_role='learner' limit 1
 ), mentor_ctx as (
   select d.domain_key from public.mentor_domain_evidence(auth.uid()) d where p_role='mentor'
 ), relevant as (
   select e.*,
     case when p_role='learner' then 'Matches your current learning field' else 'Matches your verified teaching field' end reason
   from public.seasonal_events e cross join flag f
   where f.enabled and e.status='active' and now() between e.visible_from and e.visible_until
     and (
       (p_role='learner' and exists(select 1 from learner_ctx c where c.domain_key=coalesce(e.domain_key,(select d.domain_key from public.learning_domain_from_text(coalesce(e.vertical_key,'')||' '||e.title) d limit 1))))
       or (p_role='mentor' and exists(select 1 from mentor_ctx c where c.domain_key=coalesce(e.domain_key,(select d.domain_key from public.learning_domain_from_text(coalesce(e.vertical_key,'')||' '||e.title) d limit 1))))
     )
 ) select e.id,e.title,e.summary,e.event_type,e.source_url,e.source_label,e.official_source,e.important_at,e.visible_until,e.priority,e.cta_label,coalesce(e.cta_href,'/search') cta_href,e.reason
 from relevant e order by e.priority desc,coalesce(e.important_at,e.visible_until) asc limit greatest(1,least(coalesce(p_limit,3),6));
$$;

create or replace function public.admin_upsert_seasonal_event(
 p_id uuid,p_title text,p_summary text,p_event_type text,p_vertical_key text,p_domain_key text,p_source_url text,p_source_label text,p_official boolean,
 p_important_at timestamptz,p_visible_from timestamptz,p_visible_until timestamptz,p_priority smallint,p_cta_label text,p_cta_href text,p_status text,p_reason text
) returns uuid language plpgsql security definer set search_path=public as $$
declare v_id uuid:=coalesce(p_id,gen_random_uuid());
begin
 perform public.require_scope('platform');
 if p_reason is null or length(trim(p_reason))<3 then raise exception 'REASON_REQUIRED'; end if;
 if p_source_url !~ '^https://' or p_visible_until<=p_visible_from or p_priority not between 1 and 100 or p_status not in ('draft','active','paused','expired') then raise exception 'VALIDATION_FAILED'; end if;
 if p_vertical_key is not null and not exists(select 1 from public.verticals where key=p_vertical_key) then raise exception 'VALIDATION_FAILED'; end if;
 if p_status='active' and p_domain_key is null and p_vertical_key is null then raise exception 'DOMAIN_REQUIRED'; end if;
 insert into public.seasonal_events(id,title,summary,event_type,vertical_key,domain_key,source_url,source_label,official_source,important_at,visible_from,visible_until,priority,cta_label,cta_href,status,created_by,updated_by)
 values(v_id,trim(p_title),trim(p_summary),p_event_type,p_vertical_key,nullif(trim(p_domain_key),''),trim(p_source_url),trim(p_source_label),p_official,p_important_at,p_visible_from,p_visible_until,p_priority,trim(p_cta_label),p_cta_href,p_status,auth.uid(),auth.uid())
 on conflict(id) do update set title=excluded.title,summary=excluded.summary,event_type=excluded.event_type,vertical_key=excluded.vertical_key,domain_key=excluded.domain_key,source_url=excluded.source_url,source_label=excluded.source_label,official_source=excluded.official_source,important_at=excluded.important_at,visible_from=excluded.visible_from,visible_until=excluded.visible_until,priority=excluded.priority,cta_label=excluded.cta_label,cta_href=excluded.cta_href,status=excluded.status,updated_by=auth.uid(),updated_at=now();
 insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason,metadata) values(auth.uid(),'admin','seasonal_event.upserted','seasonal_event',v_id::text,trim(p_reason),jsonb_build_object('status',p_status,'priority',p_priority,'official',p_official));
 return v_id;
end; $$;

create or replace function public.admin_list_seasonal_events()
returns setof public.seasonal_events language plpgsql stable security definer set search_path=public as $$
begin perform public.require_scope('platform'); return query select * from public.seasonal_events order by created_at desc; end; $$;

revoke all on function public.seasonal_spotlights_for_current_user(text,int) from public;
revoke all on function public.admin_upsert_seasonal_event(uuid,text,text,text,text,text,text,text,boolean,timestamptz,timestamptz,timestamptz,smallint,text,text,text,text) from public;
revoke all on function public.admin_list_seasonal_events() from public;
grant execute on function public.seasonal_spotlights_for_current_user(text,int) to authenticated;
grant execute on function public.admin_upsert_seasonal_event(uuid,text,text,text,text,text,text,text,boolean,timestamptz,timestamptz,timestamptz,smallint,text,text,text,text) to authenticated,service_role;
grant execute on function public.admin_list_seasonal_events() to authenticated,service_role;
