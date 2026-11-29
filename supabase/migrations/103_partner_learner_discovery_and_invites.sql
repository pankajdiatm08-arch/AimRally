-- 103 — Bidirectional, privacy-safe learner ↔ Learning Partner discovery.
-- Learners must explicitly opt in before a verified Learning Partner can see
-- an individual opportunity. Contact information is never projected.

create table public.learner_partner_discovery_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  discoverable_to_partners boolean not null default false,
  allow_session_invites boolean not null default false,
  show_activity_band boolean not null default false,
  updated_at timestamptz not null default now()
);

create table public.partner_learning_invites (
  id uuid primary key default gen_random_uuid(),
  mentor_id uuid not null references public.profiles(id) on delete cascade,
  learner_id uuid not null references public.profiles(id) on delete cascade,
  session_id uuid not null references public.sessions(id) on delete cascade,
  message text check(message is null or length(trim(message)) between 3 and 500),
  match_score smallint not null check(match_score between 0 and 100),
  status text not null default 'pending' check(status in ('pending','accepted','declined','expired','cancelled')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now()+interval '7 days'),
  responded_at timestamptz,
  unique(mentor_id,learner_id,session_id)
);
create index idx_partner_learning_invites_learner on public.partner_learning_invites(learner_id,status,created_at desc);
create index idx_partner_learning_invites_mentor on public.partner_learning_invites(mentor_id,status,created_at desc);

alter table public.learner_partner_discovery_preferences enable row level security;
alter table public.partner_learning_invites enable row level security;
create policy learner_partner_pref_owner_read on public.learner_partner_discovery_preferences for select using(user_id=auth.uid());
create policy learner_partner_pref_no_direct_write on public.learner_partner_discovery_preferences for all using(false) with check(false);
create policy partner_learning_invites_party_read on public.partner_learning_invites for select using(mentor_id=auth.uid() or learner_id=auth.uid());
create policy partner_learning_invites_no_direct_write on public.partner_learning_invites for all using(false) with check(false);

insert into public.feature_flags(
 key,enabled,label,description,category,risk_level,lifecycle,
 learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values
 ('enablePersonalizedLearnerHome',true,'Personalized learner home','Signed-in learners see their own ongoing, upcoming and past learning plus strict same-field next steps instead of a generic marketplace wall.','learning','low','active',null,false,false,true,true),
 ('enablePersonalizedPartnerHome',true,'Learning Partner command center','Verified Learning Partners see their classes, matched demand and safe invitation opportunities instead of unrelated marketplace inventory.','learning','low','active',false,null,false,true,true),
 ('enablePartnerLearnerDiscovery',false,'Learner discovery for verified partners','Learners may opt in to appear as pseudonymous, same-field opportunities to verified Learning Partners. No contact information is revealed.','growth','high','beta',null,null,false,true,true),
 ('enablePartnerSessionInvites',false,'Partner-to-learner class invites','Allow verified Learning Partners to invite an opted-in learner to one of their relevant scheduled classes.','growth','high','beta',null,null,false,true,true),
 ('enableProfileMatchScores',true,'Explainable profile match score','Show a bounded, explainable match percentage derived from same-field evidence and current need; it is not a credit/employability score.','growth','medium','active',null,null,false,true,true)
on conflict(key) do update set label=excluded.label,description=excluded.description,category=excluded.category,risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,is_guardrail=excluded.is_guardrail,is_connected=excluded.is_connected;

create or replace function public.set_learner_partner_discovery_preferences(p_discoverable boolean,p_allow_invites boolean,p_show_activity boolean)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); begin
 if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
 if not exists(select 1 from public.role_memberships where user_id=v_uid and role='learner' and status='active') then raise exception 'ROLE_NOT_HELD'; end if;
 if (p_discoverable or p_allow_invites) and not coalesce((select enabled from public.feature_flags_for_current_user('learner') where key='enablePartnerLearnerDiscovery'),false) then raise exception 'FEATURE_DISABLED'; end if;
 if p_allow_invites and not p_discoverable then raise exception 'VALIDATION_FAILED'; end if;
 insert into public.learner_partner_discovery_preferences(user_id,discoverable_to_partners,allow_session_invites,show_activity_band,updated_at)
 values(v_uid,p_discoverable,p_allow_invites,p_show_activity,now())
 on conflict(user_id) do update set discoverable_to_partners=excluded.discoverable_to_partners,allow_session_invites=excluded.allow_session_invites,show_activity_band=excluded.show_activity_band,updated_at=now();
 return jsonb_build_object('discoverable',p_discoverable,'allowInvites',p_allow_invites,'showActivityBand',p_show_activity);
end; $$;

create or replace function public.my_learner_partner_discovery_preferences()
returns jsonb language sql stable security definer set search_path=public as $$
 select jsonb_build_object('discoverable',coalesce(p.discoverable_to_partners,false),'allowInvites',coalesce(p.allow_session_invites,false),'showActivityBand',coalesce(p.show_activity_band,false))
 from (select auth.uid() uid) x left join public.learner_partner_discovery_preferences p on p.user_id=x.uid;
$$;

create or replace function public.mentor_domain_evidence(p_mentor uuid)
returns table(domain_key text,level smallint) language sql stable security definer set search_path=public as $$
 with raw(v) as (
   select coalesce(m.domain,'') from public.mentor_profiles m where m.user_id=p_mentor
   /**
    * ⚠️  `mc.status='verified'` FILTERED ON A COLUMN THAT HAS NEVER EXISTED.
    *
    *     `mentor_credentials` (026) has no `status`. A row in it IS the
    *     verified credential — the table's own comment says "one row per
    *     verified domain", and it carries `approved_by` and `approved_at`
    *     rather than a lifecycle. Existence is the verification.
    *
    *     The whole migration was rejected with `column mc.status does not
    *     exist`, and because `mentor_domain_evidence` is defined HERE, that
    *     took 104, 109 and 151 down with it — seasonal spotlights, the
    *     partner demand feed and the digest visibility work.
    *
    *     Removing the clause is not a loosening: it selects exactly the rows
    *     the author intended, which is all of them.
    */
   union all select mc.domain from public.mentor_credentials mc where mc.user_id=p_mentor
   union all select t.label from public.mentor_topics mt join public.topics t on t.slug=mt.topic_slug where mt.user_id=p_mentor and t.status='active'
 ), classified as (
   select d.domain_key,d.level from raw r cross join lateral public.learning_domain_from_text(r.v) d
 ) select domain_key,max(level)::smallint from classified group by domain_key;
$$;

create or replace function public.learner_activity_band(p_learner uuid)
returns text language sql stable security definer set search_path=public as $$
 with last_seen as (
  select greatest(
    coalesce((select max(s.last_searched_at) from public.learner_search_signals s where s.user_id=p_learner),'epoch'::timestamptz),
    coalesce((select max(sp.enrolled_at) from public.session_participants sp where sp.user_id=p_learner),'epoch'::timestamptz),
    -- `occurred_at`, not `created_at`: product_events (054) records WHEN THE
    -- THING HAPPENED, not when the row was written, and only has the former.
    coalesce((select max(pe.occurred_at) from public.product_events pe where pe.actor_id=p_learner),'epoch'::timestamptz)
  ) at
 ) select case when at>now()-interval '24 hours' then 'active_today' when at>now()-interval '7 days' then 'active_this_week' when at>now()-interval '30 days' then 'active_this_month' else 'quiet' end from last_seen;
$$;

create or replace function public.mentor_opportunity_feed(p_limit int default 20,p_offset int default 0)
returns table(kind text,entity_id text,title text,subtitle text,href text,match_score smallint,rank_reasons text[],metadata jsonb,total_count bigint)
language sql stable security definer set search_path=public as $$
 with me as (
   select auth.uid() uid,
    coalesce((select enabled from public.feature_flags_for_current_user('mentor') where key='enablePersonalizedPartnerHome'),false) home_on,
    coalesce((select enabled from public.feature_flags_for_current_user('mentor') where key='enablePartnerLearnerDiscovery'),false) learner_on,
    coalesce((select enabled from public.feature_flags_for_current_user('mentor') where key='enableProfileMatchScores'),false) score_on
 ), domains as (select * from public.mentor_domain_evidence((select uid from me))),
 campaigns as (
  select 'campaign'::text kind,c.id::text entity_id,c.title,(select count(*)::text from public.campaign_members cm where cm.campaign_id=c.id)||' learners gathering' subtitle,
    '/campaigns/'||c.id::text href,
    least(100,55+least(25,(select count(*)::int*5 from public.campaign_members cm where cm.campaign_id=c.id))+case when c.status='open_to_mentors' then 15 else 5 end)::smallint score,
    array_remove(array['matches your verified field',case when c.status='open_to_mentors' then 'the group is ready for a Learning Partner' end],null) reasons,
    jsonb_build_object('verticalKey',c.vertical_key,'status',c.status,'learnerCount',(select count(*) from public.campaign_members cm where cm.campaign_id=c.id)) metadata
  from public.campaigns c cross join me
  cross join lateral public.learning_domain_from_text(c.vertical_key||' '||c.title||' '||coalesce(c.description,'')) d
  where me.home_on and c.status in('gathering_learners','open_to_mentors') and c.expires_at>now()
    and exists(select 1 from domains md where md.domain_key=d.domain_key)
 ), learners as (
  select 'learner'::text kind,s.user_id::text entity_id,
    coalesce(case when cp.public_enabled and p.username is not null then p.full_name end,'Opted-in learner') title,
    left(s.query_text,120) subtitle,
    case when cp.public_enabled and p.username is not null then '/learners/'||p.username else '/mentor/demand' end href,
    least(100,60 + case when s.last_searched_at>now()-interval '7 days' then 20 else 8 end + case when pref.allow_session_invites then 10 else 0 end)::smallint score,
    array_remove(array['their current need matches your verified field',case when s.last_searched_at>now()-interval '7 days' then 'recent learning intent' end,case when pref.allow_session_invites then 'open to relevant class invitations' end],null) reasons,
    jsonb_build_object('searchSignalId',s.id,'activityBand',case when pref.show_activity_band then public.learner_activity_band(s.user_id) else null end,'allowInvites',pref.allow_session_invites,'query',s.query_text,'verticalKey',s.vertical_key,'publicUsername',case when cp.public_enabled then p.username else null end) metadata
  from public.learner_search_signals s
  join public.learner_partner_discovery_preferences pref on pref.user_id=s.user_id and pref.discoverable_to_partners
  join public.profiles p on p.id=s.user_id
  left join public.learner_credential_profiles cp on cp.user_id=s.user_id
  cross join me
  cross join lateral public.learning_domain_from_text(coalesce(s.vertical_key,'')||' '||s.query_text) d
  where me.home_on and me.learner_on and s.expires_at>now() and s.user_id<>me.uid
    and exists(select 1 from domains md where md.domain_key=d.domain_key)
    and not exists(select 1 from public.user_blocks b where (b.blocker_id=me.uid and b.blocked_id=s.user_id) or (b.blocker_id=s.user_id and b.blocked_id=me.uid))
 ), all_rows as (select * from campaigns union all select * from learners), ranked as (
  select a.*,count(*) over() total_count from all_rows a order by a.score desc,a.title
 /**
  * ⚠️  TWO COLUMNS WERE SELECTED BY THEIR RETURN-TYPE NAMES RATHER THAN THE
  *     NAMES THE CTEs ACTUALLY PRODUCE.
  *
  *     Both branches emit `score` (lines 118, 130) and `reasons` (119, 131);
  *     the declared return type calls them `match_score` and `rank_reasons`.
  *     Postgres does not map a return type onto a final select positionally
  *     when the columns are named — it looks them up, and neither existed.
  *
  *     The migration was rejected outright, which took 104, 109 and 151 with
  *     it, because `mentor_domain_evidence` is defined in this file.
  *
  *     The `order by a.score` on the line above is the tell: it resolves
  *     against the real name, which is why the error surfaced one line later.
  */
 ) select kind,entity_id,title,subtitle,href,
     score as match_score, reasons as rank_reasons,
     metadata,total_count from ranked
 limit greatest(1,least(coalesce(p_limit,20),50)) offset greatest(0,coalesce(p_offset,0));
$$;

create or replace function public.send_partner_learning_invite(p_search_signal_id uuid,p_session_id uuid,p_message text default null)
returns uuid language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_learner_id uuid; v_pref public.learner_partner_discovery_preferences%rowtype; v_session public.sessions%rowtype; v_id uuid; v_candidate record; v_match smallint:=0;
begin
 if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
 if not coalesce((select enabled from public.feature_flags_for_current_user('mentor') where key='enablePartnerSessionInvites'),false) then raise exception 'FEATURE_DISABLED'; end if;
 if not exists(select 1 from public.mentor_profiles where user_id=v_uid and verified_title is not null) then raise exception 'VERIFICATION_REQUIRED'; end if;
 select user_id into v_learner_id from public.learner_search_signals where id=p_search_signal_id and expires_at>now();
 if v_learner_id is null then raise exception 'NOT_FOUND'; end if;
 select * into v_pref from public.learner_partner_discovery_preferences where user_id=v_learner_id;
 if not found or not v_pref.discoverable_to_partners or not v_pref.allow_session_invites then raise exception 'LEARNER_NOT_OPEN_TO_INVITES'; end if;
 select * into v_session from public.sessions where id=p_session_id and mentor_id=v_uid and status='scheduled' and scheduled_at>now();
 if not found then raise exception 'NOT_FOUND'; end if;
 if exists(select 1 from public.user_blocks b where (b.blocker_id=v_uid and b.blocked_id=v_learner_id) or (b.blocker_id=v_learner_id and b.blocked_id=v_uid)) then raise exception 'BLOCKED'; end if;
 select d.* into v_candidate from public.learning_domain_from_text(v_session.vertical_key||' '||v_session.title||' '||coalesce(v_session.description,'')) d;
 if v_candidate.domain_key is null or not exists(select 1 from public.mentor_domain_evidence(v_uid) md where md.domain_key=v_candidate.domain_key) then raise exception 'DOMAIN_MISMATCH'; end if;
 if not exists(select 1 from public.learner_search_signals s cross join lateral public.learning_domain_from_text(coalesce(s.vertical_key,'')||' '||s.query_text) ld where s.id=p_search_signal_id and s.user_id=v_learner_id and s.expires_at>now() and ld.domain_key=v_candidate.domain_key) then raise exception 'DOMAIN_MISMATCH'; end if;
 v_match:=85;
 insert into public.partner_learning_invites(mentor_id,learner_id,session_id,message,match_score)
 values(v_uid,v_learner_id,p_session_id,nullif(trim(p_message),''),v_match)
 on conflict(mentor_id,learner_id,session_id) do update set message=excluded.message,match_score=excluded.match_score,status='pending',created_at=now(),expires_at=now()+interval '7 days',responded_at=null
 returning id into v_id;
 insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata) values(v_uid,'mentor','partner.learning_invite.sent','partner_learning_invite',v_id::text,jsonb_build_object('sessionId',p_session_id,'matchScore',v_match));
 return v_id;
end; $$;

create or replace function public.my_partner_learning_invites()
returns table(id uuid,mentor_id uuid,mentor_name text,session_id uuid,session_title text,status text,match_score smallint,message text,created_at timestamptz,expires_at timestamptz)
language sql stable security definer set search_path=public as $$
 select i.id,i.mentor_id,p.full_name,i.session_id,s.title,i.status,i.match_score,i.message,i.created_at,i.expires_at
 from public.partner_learning_invites i join public.profiles p on p.id=i.mentor_id join public.sessions s on s.id=i.session_id
 where i.learner_id=auth.uid() order by i.created_at desc limit 50;
$$;

create or replace function public.respond_partner_learning_invite(p_invite_id uuid,p_accept boolean)
returns text language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_row public.partner_learning_invites%rowtype; begin
 select * into v_row from public.partner_learning_invites where id=p_invite_id and learner_id=v_uid for update;
 if not found then raise exception 'NOT_FOUND'; end if;
 if v_row.status<>'pending' or v_row.expires_at<=now() then raise exception 'CONFLICT'; end if;
 update public.partner_learning_invites set status=case when p_accept then 'accepted' else 'declined' end,responded_at=now() where id=p_invite_id;
 return case when p_accept then 'accepted' else 'declined' end;
end; $$;

revoke all on function public.set_learner_partner_discovery_preferences(boolean,boolean,boolean) from public;
revoke all on function public.my_learner_partner_discovery_preferences() from public;
revoke all on function public.mentor_domain_evidence(uuid) from public;
revoke all on function public.learner_activity_band(uuid) from public;
revoke all on function public.mentor_opportunity_feed(int,int) from public;
revoke all on function public.send_partner_learning_invite(uuid,uuid,text) from public;
revoke all on function public.my_partner_learning_invites() from public;
revoke all on function public.respond_partner_learning_invite(uuid,boolean) from public;
grant execute on function public.set_learner_partner_discovery_preferences(boolean,boolean,boolean) to authenticated;
grant execute on function public.my_learner_partner_discovery_preferences() to authenticated;
grant execute on function public.mentor_opportunity_feed(int,int) to authenticated;
grant execute on function public.send_partner_learning_invite(uuid,uuid,text) to authenticated;
grant execute on function public.my_partner_learning_invites() to authenticated;
grant execute on function public.respond_partner_learning_invite(uuid,boolean) to authenticated;
grant execute on function public.mentor_domain_evidence(uuid) to authenticated,service_role;
grant execute on function public.learner_activity_band(uuid) to authenticated,service_role;
