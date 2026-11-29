-- ═══════════════════════════════════════════════════════════════════════
-- 062 — COLLABORATIVE CODE PADS + OPT-IN COHORT LEADERBOARD
--
-- Extends private cohort spaces without creating a public engagement score.
-- Shared notes can be rendered as ordinary text or a code pad, and a private
-- cohort leaderboard includes only active learners who explicitly opt in.
-- Points are transparent: 100 per attended cohort class + 25 per attendance-
-- backed certificate. Posts/replies earn nothing, so spam cannot buy rank.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.cohort_notes
  add column if not exists note_format text not null default 'text'
    check (note_format in ('text','code')),
  add column if not exists language text
    check (language is null or language ~ '^[A-Za-z0-9_+#.-]{1,40}$');

alter table public.cohort_members
  add column if not exists leaderboard_opt_in boolean not null default false;

create or replace function public.cohort_space_notes_v2(p_cohort_id uuid)
returns table (
  note_id uuid,title text,content text,version int,note_format text,language text,
  updated_by uuid,updated_by_name text,updated_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select n.id,n.title,n.content,n.version,n.note_format,n.language,
         n.updated_by,p.full_name,n.updated_at
    from public.cohort_notes n join public.profiles p on p.id=n.updated_by
   where n.cohort_id=p_cohort_id
     and (public.can_admin_cohort(p_cohort_id) or public.is_cohort_member(p_cohort_id))
   order by n.updated_at desc;
$$;

create or replace function public.save_cohort_note_v2(
  p_cohort_id uuid,
  p_note_id uuid,
  p_title text,
  p_content text,
  p_expected_version int default null,
  p_note_format text default 'text',
  p_language text default null
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_version int;
  v_format text := coalesce(p_note_format,'text');
  v_language text := nullif(trim(coalesce(p_language,'')),'');
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not (public.can_admin_cohort(p_cohort_id) or public.is_cohort_member(p_cohort_id)) then
    raise exception 'FORBIDDEN';
  end if;
  if length(trim(coalesce(p_title,''))) not between 2 and 120
     or length(coalesce(p_content,'')) > 50000
     or v_format not in ('text','code')
     or (v_language is not null and v_language !~ '^[A-Za-z0-9_+#.-]{1,40}$') then
    raise exception 'VALIDATION_FAILED';
  end if;
  if v_format = 'text' then v_language := null; end if;

  if p_note_id is null then
    insert into public.cohort_notes(
      cohort_id,title,content,note_format,language,created_by,updated_by
    ) values (
      p_cohort_id,trim(p_title),coalesce(p_content,''),v_format,v_language,v_uid,v_uid
    ) returning id,version into v_id,v_version;
  else
    update public.cohort_notes
       set title=trim(p_title),content=coalesce(p_content,''),
           note_format=v_format,language=v_language,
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

create or replace function public.set_cohort_leaderboard_opt_in(
  p_cohort_id uuid,
  p_opt_in boolean
) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  update public.cohort_members
     set leaderboard_opt_in=coalesce(p_opt_in,false)
   where cohort_id=p_cohort_id and user_id=v_uid
     and member_role='learner' and status='active';
  if not found then raise exception 'FORBIDDEN'; end if;

  insert into public.audit_log(
    actor_id,actor_role,action,entity_type,entity_id,metadata
  ) values (
    v_uid,'learner',
    case when coalesce(p_opt_in,false) then 'cohort.leaderboard_joined' else 'cohort.leaderboard_left' end,
    'cohort',p_cohort_id::text,jsonb_build_object('opted_in',coalesce(p_opt_in,false))
  );
  return coalesce(p_opt_in,false);
end;
$$;

create or replace function public.cohort_learning_leaderboard(p_cohort_id uuid)
returns table (
  rank bigint,user_id uuid,display_name text,attended_classes bigint,
  certificates bigint,points bigint,is_current_user boolean
)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'UNAUTHENTICATED'; end if;
  if not (public.can_admin_cohort(p_cohort_id) or public.is_cohort_member(p_cohort_id)) then
    raise exception 'FORBIDDEN';
  end if;

  return query
  with facts as (
    select cm.user_id,p.full_name,
           count(distinct sp.session_id) filter (where sp.attended=true)::bigint as attended,
           count(distinct c.id)::bigint as certificates,
           (
             count(distinct sp.session_id) filter (where sp.attended=true) * 100
             + count(distinct c.id) * 25
           )::bigint as points
      from public.cohort_members cm
      join public.profiles p on p.id=cm.user_id
      left join public.cohort_sessions cs on cs.cohort_id=cm.cohort_id
      left join public.session_participants sp
        on sp.session_id=cs.session_id and sp.user_id=cm.user_id
      left join public.certificates c
        on c.session_id=cs.session_id and c.learner_id=cm.user_id
     where cm.cohort_id=p_cohort_id
       and cm.member_role='learner' and cm.status='active'
       and cm.leaderboard_opt_in=true
     group by cm.user_id,p.full_name
  )
  select dense_rank() over(order by f.points desc,f.attended desc,f.certificates desc),
         f.user_id,f.full_name,f.attended,f.certificates,f.points,
         f.user_id=auth.uid()
    from facts f
   order by f.points desc,f.attended desc,f.certificates desc,f.full_name,f.user_id;
end;
$$;

revoke all on function public.cohort_space_notes_v2(uuid) from public;
grant execute on function public.cohort_space_notes_v2(uuid) to authenticated;
revoke all on function public.save_cohort_note_v2(uuid,uuid,text,text,int,text,text) from public;
grant execute on function public.save_cohort_note_v2(uuid,uuid,text,text,int,text,text) to authenticated;
revoke all on function public.set_cohort_leaderboard_opt_in(uuid,boolean) from public;
grant execute on function public.set_cohort_leaderboard_opt_in(uuid,boolean) to authenticated;
revoke all on function public.cohort_learning_leaderboard(uuid) from public;
grant execute on function public.cohort_learning_leaderboard(uuid) to authenticated;

insert into public.feature_flags(
  key,enabled,description,label,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values
  ('enableCohortCodePads',true,
   'Allow private cohort shared notes to use an explicitly labelled plain-text code-pad presentation. Content remains plain text and no code is executed.',
   'Cohort code pads','learning','low','beta',null,null,false,true,true),
  ('enableCohortLeaderboard',false,
   'Show a private, opt-in cohort leaderboard using transparent attendance and certificate points. No global leaderboard and no points for posting.',
   'Opt-in cohort leaderboard','growth','medium','beta',null,null,false,true,true)
on conflict (key) do update set
  description=excluded.description,label=excluded.label,category=excluded.category,
  risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,
  is_guardrail=excluded.is_guardrail,is_connected=excluded.is_connected;
