-- ═══════════════════════════════════════════════════════════════════════
-- 056 — PRIVATE COHORT SPACES
--
-- Cohort discussion and shared text notes live inside the institution
-- boundary. They are not public social posts, do not change enrolment or
-- payment, and render as plain text rather than executable markup.
-- ═══════════════════════════════════════════════════════════════════════

create table public.cohort_posts (
  id            uuid primary key default gen_random_uuid(),
  cohort_id     uuid not null references public.cohorts(id) on delete cascade,
  author_id     uuid not null references public.profiles(id) on delete cascade,
  kind          text not null default 'discussion'
                check (kind in ('discussion','resource','announcement')),
  body          text not null check (length(trim(body)) between 1 and 5000),
  resource_url  text check (resource_url is null or resource_url ~ '^https://[^[:space:]]+$'),
  pinned        boolean not null default false,
  hidden_at     timestamptz,
  hidden_by     uuid references public.profiles(id),
  hidden_reason text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check ((kind = 'resource' and resource_url is not null) or kind <> 'resource')
);

create table public.cohort_post_replies (
  id            uuid primary key default gen_random_uuid(),
  post_id       uuid not null references public.cohort_posts(id) on delete cascade,
  author_id     uuid not null references public.profiles(id) on delete cascade,
  body          text not null check (length(trim(body)) between 1 and 3000),
  hidden_at     timestamptz,
  hidden_by     uuid references public.profiles(id),
  hidden_reason text,
  created_at    timestamptz not null default now()
);

create table public.cohort_notes (
  id          uuid primary key default gen_random_uuid(),
  cohort_id   uuid not null references public.cohorts(id) on delete cascade,
  title       text not null check (length(trim(title)) between 2 and 120),
  content     text not null default '' check (length(content) <= 50000),
  version     int not null default 1 check (version > 0),
  created_by  uuid not null references public.profiles(id),
  updated_by  uuid not null references public.profiles(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (cohort_id, title)
);

create index idx_cohort_posts_feed on public.cohort_posts(cohort_id, pinned desc, created_at desc);
create index idx_cohort_post_replies_post on public.cohort_post_replies(post_id, created_at);
create index idx_cohort_notes_cohort on public.cohort_notes(cohort_id, updated_at desc);

alter table public.cohort_posts enable row level security;
alter table public.cohort_post_replies enable row level security;
alter table public.cohort_notes enable row level security;

create policy cohort_posts_member_read on public.cohort_posts
  for select using (public.can_admin_cohort(cohort_id) or public.is_cohort_member(cohort_id));
create policy cohort_replies_member_read on public.cohort_post_replies
  for select using (
    exists (
      select 1 from public.cohort_posts p
       where p.id = post_id
         and (public.can_admin_cohort(p.cohort_id) or public.is_cohort_member(p.cohort_id))
    )
  );
create policy cohort_notes_member_read on public.cohort_notes
  for select using (public.can_admin_cohort(cohort_id) or public.is_cohort_member(cohort_id));

create or replace function public.create_cohort_post(
  p_cohort_id uuid,
  p_kind text,
  p_body text,
  p_resource_url text default null
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_is_admin boolean;
  v_is_partner boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  v_is_admin := public.can_admin_cohort(p_cohort_id);
  v_is_partner := exists (
    select 1 from public.cohort_members
     where cohort_id = p_cohort_id and user_id = v_uid
       and member_role = 'mentor' and status = 'active'
  );
  if not (v_is_admin or public.is_cohort_member(p_cohort_id)) then raise exception 'FORBIDDEN'; end if;
  if p_kind not in ('discussion','resource','announcement') then raise exception 'VALIDATION_FAILED'; end if;
  if p_kind = 'announcement' and not (v_is_admin or v_is_partner) then raise exception 'FORBIDDEN'; end if;
  if length(trim(coalesce(p_body,''))) not between 1 and 5000 then raise exception 'VALIDATION_FAILED'; end if;
  if p_kind = 'resource' and coalesce(p_resource_url,'') !~ '^https://[^[:space:]]+$' then raise exception 'VALIDATION_FAILED'; end if;

  insert into public.cohort_posts (cohort_id, author_id, kind, body, resource_url, pinned)
  values (p_cohort_id, v_uid, p_kind, trim(p_body), case when p_kind='resource' then p_resource_url else null end,
          p_kind='announcement' and v_is_admin)
  returning id into v_id;
  return json_build_object('post_id',v_id);
end;
$$;

create or replace function public.reply_to_cohort_post(p_post_id uuid, p_body text)
returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_cohort uuid;
  v_id uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select cohort_id into v_cohort from public.cohort_posts where id = p_post_id and hidden_at is null;
  if v_cohort is null then raise exception 'NOT_FOUND'; end if;
  if not (public.can_admin_cohort(v_cohort) or public.is_cohort_member(v_cohort)) then raise exception 'FORBIDDEN'; end if;
  if length(trim(coalesce(p_body,''))) not between 1 and 3000 then raise exception 'VALIDATION_FAILED'; end if;
  insert into public.cohort_post_replies(post_id,author_id,body)
  values (p_post_id,v_uid,trim(p_body)) returning id into v_id;
  return json_build_object('reply_id',v_id);
end;
$$;

create or replace function public.cohort_space_posts(p_cohort_id uuid)
returns table (
  post_id uuid, kind text, body text, resource_url text, pinned boolean,
  author_id uuid, author_name text, created_at timestamptz, reply_count int
)
language sql stable security definer set search_path = public as $$
  select p.id,p.kind,
         case when p.hidden_at is null then p.body else '[removed by a cohort administrator]' end,
         case when p.hidden_at is null then p.resource_url else null end,
         p.pinned,p.author_id,pr.full_name,p.created_at,
         (select count(*)::int from public.cohort_post_replies r where r.post_id=p.id) as reply_count
    from public.cohort_posts p join public.profiles pr on pr.id=p.author_id
   where p.cohort_id=p_cohort_id
     and (public.can_admin_cohort(p_cohort_id) or public.is_cohort_member(p_cohort_id))
   order by p.pinned desc,p.created_at desc;
$$;

create or replace function public.cohort_space_replies(p_post_id uuid)
returns table (
  reply_id uuid, body text, author_id uuid, author_name text, created_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select r.id,
         case when r.hidden_at is null then r.body else '[removed by a cohort administrator]' end,
         r.author_id,pr.full_name,r.created_at
    from public.cohort_post_replies r
    join public.cohort_posts p on p.id=r.post_id
    join public.profiles pr on pr.id=r.author_id
   where r.post_id=p_post_id
     and (public.can_admin_cohort(p.cohort_id) or public.is_cohort_member(p.cohort_id))
   order by r.created_at;
$$;

create or replace function public.cohort_space_notes(p_cohort_id uuid)
returns table (
  note_id uuid,title text,content text,version int,
  updated_by uuid,updated_by_name text,updated_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select n.id,n.title,n.content,n.version,n.updated_by,p.full_name,n.updated_at
    from public.cohort_notes n join public.profiles p on p.id=n.updated_by
   where n.cohort_id=p_cohort_id
     and (public.can_admin_cohort(p_cohort_id) or public.is_cohort_member(p_cohort_id))
   order by n.updated_at desc;
$$;

create or replace function public.save_cohort_note(
  p_cohort_id uuid,
  p_note_id uuid,
  p_title text,
  p_content text,
  p_expected_version int default null
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_version int;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not (public.can_admin_cohort(p_cohort_id) or public.is_cohort_member(p_cohort_id)) then raise exception 'FORBIDDEN'; end if;
  if length(trim(coalesce(p_title,''))) not between 2 and 120 or length(coalesce(p_content,'')) > 50000 then raise exception 'VALIDATION_FAILED'; end if;

  if p_note_id is null then
    insert into public.cohort_notes(cohort_id,title,content,created_by,updated_by)
    values(p_cohort_id,trim(p_title),coalesce(p_content,''),v_uid,v_uid)
    returning id,version into v_id,v_version;
  else
    update public.cohort_notes
       set title=trim(p_title),content=coalesce(p_content,''),
           version=version+1,updated_by=v_uid,updated_at=now()
     where id=p_note_id and cohort_id=p_cohort_id
       and (p_expected_version is null or version=p_expected_version)
     returning id,version into v_id,v_version;
    if v_id is null then
      if exists(select 1 from public.cohort_notes where id=p_note_id and cohort_id=p_cohort_id) then
        raise exception 'VERSION_CONFLICT';
      end if;
      raise exception 'NOT_FOUND';
    end if;
  end if;
  return json_build_object('note_id',v_id,'version',v_version);
end;
$$;

create or replace function public.moderate_cohort_content(
  p_kind text,p_id uuid,p_reason text
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_cohort uuid;
begin
  if length(trim(coalesce(p_reason,''))) < 3 then raise exception 'REASON_REQUIRED'; end if;
  if p_kind='post' then
    select cohort_id into v_cohort from public.cohort_posts where id=p_id;
    if v_cohort is null then raise exception 'NOT_FOUND'; end if;
    if not public.can_admin_cohort(v_cohort) then raise exception 'FORBIDDEN'; end if;
    update public.cohort_posts set hidden_at=now(),hidden_by=v_uid,hidden_reason=trim(p_reason),updated_at=now() where id=p_id;
  elsif p_kind='reply' then
    select p.cohort_id into v_cohort from public.cohort_post_replies r join public.cohort_posts p on p.id=r.post_id where r.id=p_id;
    if v_cohort is null then raise exception 'NOT_FOUND'; end if;
    if not public.can_admin_cohort(v_cohort) then raise exception 'FORBIDDEN'; end if;
    update public.cohort_post_replies set hidden_at=now(),hidden_by=v_uid,hidden_reason=trim(p_reason) where id=p_id;
  else
    raise exception 'VALIDATION_FAILED';
  end if;
end;
$$;

revoke all on function public.create_cohort_post(uuid,text,text,text) from public;
grant execute on function public.create_cohort_post(uuid,text,text,text) to authenticated;
revoke all on function public.reply_to_cohort_post(uuid,text) from public;
grant execute on function public.reply_to_cohort_post(uuid,text) to authenticated;
revoke all on function public.cohort_space_posts(uuid) from public;
grant execute on function public.cohort_space_posts(uuid) to authenticated;
revoke all on function public.cohort_space_replies(uuid) from public;
grant execute on function public.cohort_space_replies(uuid) to authenticated;
revoke all on function public.cohort_space_notes(uuid) from public;
grant execute on function public.cohort_space_notes(uuid) to authenticated;
revoke all on function public.save_cohort_note(uuid,uuid,text,text,int) from public;
grant execute on function public.save_cohort_note(uuid,uuid,text,text,int) to authenticated;
revoke all on function public.moderate_cohort_content(text,uuid,text) from public;
grant execute on function public.moderate_cohort_content(text,uuid,text) to authenticated;

insert into public.feature_flags (
  key,enabled,description,label,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values (
  'enableCohortSpaces',true,
  'Private cohort discussions, resource links and versioned shared text notes for active members and institution administrators.',
  'Private cohort collaboration spaces','learning','medium','beta',null,null,false,true,true
) on conflict (key) do update set
  description=excluded.description,label=excluded.label,category=excluded.category,
  risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,
  is_guardrail=excluded.is_guardrail,is_connected=excluded.is_connected;
