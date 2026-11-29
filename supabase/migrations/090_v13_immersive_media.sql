-- 090 - Immersive/session media. Native panoramas + protected media metadata; no arbitrary script embeds.
create table public.session_immersive_media (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions(id) on delete cascade,
  created_by uuid not null references public.profiles(id),
  media_type text not null check(media_type in ('panorama360','video_walkthrough','floorplan','document','external_tour')),
  title text not null check(length(trim(title)) between 3 and 120),
  storage_path text,
  external_url text,
  mime_type text,
  sort_order int not null default 0,
  visibility text not null default 'participants' check(visibility in ('participants','public')),
  created_at timestamptz not null default now(),
  constraint immersive_one_source check((storage_path is not null)::int + (external_url is not null)::int = 1),
  constraint immersive_external_https check(external_url is null or external_url ~ '^https://')
);
create index idx_immersive_session on public.session_immersive_media(session_id,sort_order,created_at);
alter table public.session_immersive_media enable row level security;
create policy immersive_public_or_party_read on public.session_immersive_media for select using(visibility='public' or public.is_session_party(session_id));
create policy immersive_no_direct_write on public.session_immersive_media for insert with check(false);

create or replace function public.add_session_immersive_media(
 p_session_id uuid,p_media_type text,p_title text,p_storage_path text default null,p_external_url text default null,p_mime_type text default null,p_visibility text default 'participants'
) returns uuid language plpgsql security definer set search_path=public as $$
declare v_id uuid;
begin
 if auth.uid() is null then raise exception 'UNAUTHENTICATED'; end if;
 if not exists(select 1 from public.feature_flags_for_current_user() where key='enable360Sessions' and enabled) then raise exception 'FEATURE_DISABLED'; end if;
 if not exists(select 1 from public.sessions s where s.id=p_session_id and (s.mentor_id=auth.uid() or exists(select 1 from public.session_co_mentors c where c.session_id=s.id and c.mentor_id=auth.uid()))) then raise exception 'FORBIDDEN'; end if;
 if p_media_type not in ('panorama360','video_walkthrough','floorplan','document','external_tour') then raise exception 'VALIDATION_FAILED'; end if;
 if ((p_storage_path is not null)::int + (p_external_url is not null)::int)<>1 then raise exception 'VALIDATION_FAILED'; end if;
 if p_external_url is not null and p_external_url !~ '^https://' then raise exception 'VALIDATION_FAILED'; end if;
 insert into public.session_immersive_media(session_id,created_by,media_type,title,storage_path,external_url,mime_type,visibility)
 values(p_session_id,auth.uid(),p_media_type,trim(p_title),p_storage_path,p_external_url,p_mime_type,p_visibility) returning id into v_id;
 return v_id;
end; $$;

insert into public.feature_flags(key,enabled,description,label,category,risk_level,lifecycle,learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected)
values('enable360Sessions',false,'Allow protected 360 panoramas, walkthroughs, floor plans and approved HTTPS tour links inside session workflows.','Immersive 360 media','delivery','medium','active',false,false,false,false,true)
on conflict(key) do update set description=excluded.description,label=excluded.label,is_connected=true;
