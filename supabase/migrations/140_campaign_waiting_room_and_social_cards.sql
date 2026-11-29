-- ═══════════════════════════════════════════════════════════════════════
-- 140 — CAMPAIGN WAITING ROOM + SHAREABLE CAMPAIGN ASSETS
--
-- Both features are SAFE-OFF by default and use the existing rollout model:
--   none   = nobody (kill switch)
--   listed = named users only
--   all    = everyone, with audience/user overrides respected
--
-- The waiting room never changes booking, price, payment or campaign state.
-- It adds lightweight resources, learner questions and votes while demand is
-- gathering. Member identities remain private: the read projection returns
-- question text + aggregate votes only, never author ids/names.
--
-- Social cards are a presentation-only capability. Their numbers come from a
-- security-definer aggregate so anonymous visitors can see genuine progress
-- without gaining access to campaign_members.
-- ═══════════════════════════════════════════════════════════════════════

insert into public.feature_flags (
  key, enabled, rollout, description, label, category, risk_level, lifecycle,
  learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail, is_connected
) values
(
  'enableCampaignWaitingRoom', false, 'none',
  'Give committed campaign participants a lightweight pre-launch room for organiser/mentor resources, learner questions and aggregate voting. Does not change campaign viability, price, booking or payment state.',
  'Campaign waiting room', 'learning', 'low', 'beta',
  null, null, false, false, true
),
(
  'enableCampaignSocialCards', false, 'none',
  'Generate first-party campaign share assets using genuine learner-count and unlock-threshold data for WhatsApp, Instagram and LinkedIn, plus the canonical campaign link and QR.',
  'Campaign social cards', 'growth', 'low', 'beta',
  null, null, true, false, true
)
on conflict (key) do update set
  description = excluded.description,
  label = excluded.label,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  learner_enabled = excluded.learner_enabled,
  mentor_enabled = excluded.mentor_enabled,
  anonymous_enabled = excluded.anonymous_enabled,
  is_guardrail = excluded.is_guardrail,
  is_connected = excluded.is_connected;

create table public.campaign_waiting_resources (
  id            uuid primary key default gen_random_uuid(),
  campaign_id   uuid not null references public.campaigns(id) on delete cascade,
  created_by    uuid not null references public.profiles(id) on delete cascade,
  kind          text not null check (kind in ('intro','resource','checklist','link')),
  title         text not null check (length(trim(title)) between 3 and 160),
  url           text check (
                  url is null or (
                    length(url) <= 1200 and
                    (url ~ '^https://[^[:space:]]+$' or url ~ '^/[^/].*$')
                  )
                ),
  note          text check (note is null or length(trim(note)) <= 1200),
  sort_order    integer not null default 100 check (sort_order between 0 and 10000),
  created_at    timestamptz not null default now()
);

create index idx_campaign_waiting_resources_campaign
  on public.campaign_waiting_resources(campaign_id, sort_order, created_at);

create table public.campaign_waiting_questions (
  id            uuid primary key default gen_random_uuid(),
  campaign_id   uuid not null references public.campaigns(id) on delete cascade,
  asked_by      uuid not null references public.profiles(id) on delete cascade,
  body          text not null check (length(trim(body)) between 5 and 1000),
  hidden_at     timestamptz,
  hidden_by     uuid references public.profiles(id),
  created_at    timestamptz not null default now()
);

create index idx_campaign_waiting_questions_campaign
  on public.campaign_waiting_questions(campaign_id, created_at desc)
  where hidden_at is null;

create table public.campaign_waiting_votes (
  question_id   uuid not null references public.campaign_waiting_questions(id) on delete cascade,
  user_id       uuid not null references public.profiles(id) on delete cascade,
  created_at    timestamptz not null default now(),
  primary key(question_id, user_id)
);

alter table public.campaign_waiting_resources enable row level security;
alter table public.campaign_waiting_questions enable row level security;
alter table public.campaign_waiting_votes enable row level security;

-- RPC-only. No direct policies are intentionally created; callers receive a
-- privacy-preserving projection instead of author/member identities.

create or replace function public.campaign_waiting_room_enabled()
returns boolean
language sql stable security definer set search_path=public
as $$
  select coalesce((
    select enabled
      from public.feature_flags_for_current_user()
     where key = 'enableCampaignWaitingRoom'
  ), false);
$$;

create or replace function public.campaign_waiting_room_party(
  p_campaign_id uuid,
  p_uid uuid default auth.uid()
) returns boolean
language sql stable security definer set search_path=public
as $$
  select p_uid is not null and (
    exists(select 1 from public.campaign_members m where m.campaign_id=p_campaign_id and m.user_id=p_uid)
    or exists(select 1 from public.campaigns c where c.id=p_campaign_id and (c.originator_id=p_uid or c.mentor_id=p_uid))
    or (p_uid = auth.uid() and public.is_admin())
  );
$$;

-- Public aggregate used by campaign pages and social cards. It fixes a subtle
-- RLS problem in the old repository: outsiders may read a public campaign but
-- cannot read campaign_members, so counting that table directly returned zero.
create or replace function public.campaign_summary_secure(p_campaign_id uuid)
returns table (
  id uuid,
  originator_id uuid,
  title text,
  vertical_key text,
  description text,
  per_learner_paise integer,
  viability_paise integer,
  floor_learners integer,
  status text,
  mentor_id uuid,
  mentor_outline text,
  expires_at timestamptz,
  created_at timestamptz,
  learner_count bigint,
  pooled_paise bigint,
  viable boolean
)
language sql stable security definer set search_path=public
as $$
  select c.id,c.originator_id,c.title,c.vertical_key,c.description,
         c.per_learner_paise,c.viability_paise,c.floor_learners,c.status,
         c.mentor_id,c.mentor_outline,c.expires_at,c.created_at,
         count(m.user_id)::bigint as learner_count,
         (count(m.user_id) * c.per_learner_paise)::bigint as pooled_paise,
         case when c.per_learner_paise=0
              then count(m.user_id) >= c.floor_learners
              else count(m.user_id) >= c.floor_learners
                   and count(m.user_id) * c.per_learner_paise >= c.viability_paise
          end as viable
    from public.campaigns c
    left join public.campaign_members m on m.campaign_id=c.id
   where c.id=p_campaign_id
     and (
       c.status in ('gathering_learners','open_to_mentors','mentor_accepted')
       or c.originator_id=auth.uid()
       or c.mentor_id=auth.uid()
       or public.is_admin()
     )
   group by c.id;
$$;

create or replace function public.campaign_waiting_room(p_campaign_id uuid)
returns jsonb
language plpgsql stable security definer set search_path=public
as $$
declare
  v_uid uuid:=auth.uid();
  v_campaign public.campaigns%rowtype;
  v_resources jsonb;
  v_questions jsonb;
begin
  if not public.campaign_waiting_room_enabled() then raise exception 'FEATURE_DISABLED'; end if;
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.campaign_waiting_room_party(p_campaign_id,v_uid) then raise exception 'FORBIDDEN'; end if;

  select * into v_campaign from public.campaigns where id=p_campaign_id;
  if not found then raise exception 'NOT_FOUND'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id',r.id,'kind',r.kind,'title',r.title,'url',r.url,'note',r.note,
      'sortOrder',r.sort_order,'createdAt',r.created_at,
      'canManage',(v_uid=v_campaign.originator_id or v_uid=v_campaign.mentor_id or public.is_admin())
    ) order by r.sort_order,r.created_at),'[]'::jsonb)
    into v_resources
    from public.campaign_waiting_resources r
   where r.campaign_id=p_campaign_id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id',q.id,'body',q.body,'votes',coalesce(v.votes,0),
      'voted',exists(select 1 from public.campaign_waiting_votes mv where mv.question_id=q.id and mv.user_id=v_uid),
      'createdAt',q.created_at,
      'canModerate',(v_uid=v_campaign.originator_id or v_uid=v_campaign.mentor_id or public.is_admin())
    ) order by coalesce(v.votes,0) desc,q.created_at),'[]'::jsonb)
    into v_questions
    from public.campaign_waiting_questions q
    left join lateral (
      select count(*)::integer votes from public.campaign_waiting_votes cv where cv.question_id=q.id
    ) v on true
   where q.campaign_id=p_campaign_id and q.hidden_at is null;

  return jsonb_build_object(
    'campaignId',p_campaign_id,
    'status',v_campaign.status,
    'resources',v_resources,
    'questions',v_questions,
    'canManage',(v_uid=v_campaign.originator_id or v_uid=v_campaign.mentor_id or public.is_admin())
  );
end;
$$;

create or replace function public.add_campaign_waiting_resource(
  p_campaign_id uuid,
  p_kind text,
  p_title text,
  p_url text default null,
  p_note text default null,
  p_sort_order integer default 100
) returns uuid
language plpgsql security definer set search_path=public
as $$
declare
  v_uid uuid:=auth.uid();
  v_campaign public.campaigns%rowtype;
  v_id uuid;
begin
  if not public.campaign_waiting_room_enabled() then raise exception 'FEATURE_DISABLED'; end if;
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into v_campaign from public.campaigns where id=p_campaign_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_uid<>v_campaign.originator_id and v_uid is distinct from v_campaign.mentor_id and not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  if v_campaign.status not in ('gathering_learners','open_to_mentors','mentor_accepted') then raise exception 'CAMPAIGN_CLOSED'; end if;
  if p_kind not in ('intro','resource','checklist','link') then raise exception 'VALIDATION_FAILED'; end if;
  if length(trim(coalesce(p_title,''))) not between 3 and 160 then raise exception 'VALIDATION_FAILED'; end if;
  if p_url is not null and not (p_url ~ '^https://[^[:space:]]+$' or p_url ~ '^/[^/].*$') then raise exception 'VALIDATION_FAILED'; end if;

  insert into public.campaign_waiting_resources(campaign_id,created_by,kind,title,url,note,sort_order)
  values(p_campaign_id,v_uid,p_kind,trim(p_title),nullif(trim(p_url),''),nullif(trim(p_note),''),coalesce(p_sort_order,100))
  returning id into v_id;

  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(v_uid,case when public.has_role('mentor') then 'mentor' else 'learner' end,
         'campaign.waiting_resource_added','campaign',p_campaign_id::text,
         jsonb_build_object('resourceId',v_id,'kind',p_kind));
  return v_id;
end;
$$;

create or replace function public.submit_campaign_waiting_question(
  p_campaign_id uuid,
  p_body text
) returns uuid
language plpgsql security definer set search_path=public
as $$
declare
  v_uid uuid:=auth.uid();
  v_campaign public.campaigns%rowtype;
  v_id uuid;
  v_open integer;
begin
  if not public.campaign_waiting_room_enabled() then raise exception 'FEATURE_DISABLED'; end if;
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.campaign_waiting_room_party(p_campaign_id,v_uid) then raise exception 'FORBIDDEN'; end if;
  select * into v_campaign from public.campaigns where id=p_campaign_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_campaign.status not in ('gathering_learners','open_to_mentors','mentor_accepted') then raise exception 'CAMPAIGN_CLOSED'; end if;
  if length(trim(coalesce(p_body,''))) not between 5 and 1000 then raise exception 'VALIDATION_FAILED'; end if;

  select count(*) into v_open
    from public.campaign_waiting_questions
   where campaign_id=p_campaign_id and asked_by=v_uid and hidden_at is null;
  if v_open >= 20 then raise exception 'RATE_LIMITED'; end if;

  insert into public.campaign_waiting_questions(campaign_id,asked_by,body)
  values(p_campaign_id,v_uid,trim(p_body)) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.vote_campaign_waiting_question(
  p_question_id uuid,
  p_voted boolean
) returns jsonb
language plpgsql security definer set search_path=public
as $$
declare
  v_uid uuid:=auth.uid();
  v_campaign_id uuid;
  v_votes integer;
begin
  if not public.campaign_waiting_room_enabled() then raise exception 'FEATURE_DISABLED'; end if;
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select campaign_id into v_campaign_id from public.campaign_waiting_questions where id=p_question_id and hidden_at is null;
  if v_campaign_id is null then raise exception 'NOT_FOUND'; end if;
  if not public.campaign_waiting_room_party(v_campaign_id,v_uid) then raise exception 'FORBIDDEN'; end if;

  if p_voted then
    insert into public.campaign_waiting_votes(question_id,user_id) values(p_question_id,v_uid)
    on conflict do nothing;
  else
    delete from public.campaign_waiting_votes where question_id=p_question_id and user_id=v_uid;
  end if;
  select count(*) into v_votes from public.campaign_waiting_votes where question_id=p_question_id;
  return jsonb_build_object('voted',p_voted,'votes',v_votes);
end;
$$;

create or replace function public.moderate_campaign_waiting_question(
  p_question_id uuid,
  p_hidden boolean
) returns void
language plpgsql security definer set search_path=public
as $$
declare
  v_uid uuid:=auth.uid();
  v_campaign public.campaigns%rowtype;
  v_campaign_id uuid;
begin
  if not public.campaign_waiting_room_enabled() then raise exception 'FEATURE_DISABLED'; end if;
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select campaign_id into v_campaign_id from public.campaign_waiting_questions where id=p_question_id;
  if v_campaign_id is null then raise exception 'NOT_FOUND'; end if;
  select * into v_campaign from public.campaigns where id=v_campaign_id;
  if v_uid<>v_campaign.originator_id and v_uid is distinct from v_campaign.mentor_id and not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  update public.campaign_waiting_questions
     set hidden_at=case when p_hidden then now() else null end,
         hidden_by=case when p_hidden then v_uid else null end
   where id=p_question_id;
end;
$$;

revoke all on function public.campaign_waiting_room_enabled() from public,anon,authenticated;
revoke all on function public.campaign_waiting_room_party(uuid,uuid) from public,anon,authenticated;
revoke all on function public.campaign_summary_secure(uuid) from public;
revoke all on function public.campaign_waiting_room(uuid) from public,anon;
revoke all on function public.add_campaign_waiting_resource(uuid,text,text,text,text,integer) from public,anon;
revoke all on function public.submit_campaign_waiting_question(uuid,text) from public,anon;
revoke all on function public.vote_campaign_waiting_question(uuid,boolean) from public,anon;
revoke all on function public.moderate_campaign_waiting_question(uuid,boolean) from public,anon;

grant execute on function public.campaign_summary_secure(uuid) to anon,authenticated;
grant execute on function public.campaign_waiting_room(uuid) to authenticated;
grant execute on function public.add_campaign_waiting_resource(uuid,text,text,text,text,integer) to authenticated;
grant execute on function public.submit_campaign_waiting_question(uuid,text) to authenticated;
grant execute on function public.vote_campaign_waiting_question(uuid,boolean) to authenticated;
grant execute on function public.moderate_campaign_waiting_question(uuid,boolean) to authenticated;
