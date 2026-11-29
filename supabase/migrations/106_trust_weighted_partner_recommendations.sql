-- 106 — Trust-weighted Learning Partner cards for the personalized learner home.
--
-- This does NOT create a universal popularity leaderboard. A partner first has
-- to pass the learner's strict same-field/same-or-next-level guardrail. Trust
-- evidence only orders partners that are already relevant.

insert into public.feature_flags(
 key,enabled,label,description,category,risk_level,lifecycle,
 learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values
 ('enableTrustWeightedPartnerRanking',true,'Trust-weighted partner ranking','Within the learner current field, rank verified Learning Partners using delivery history, reviewed credentials/profile links, attendance-backed endorsements and ratings. Relevance is always checked before popularity.','growth','medium','active',null,false,false,true,true)
on conflict(key) do update set label=excluded.label,description=excluded.description,category=excluded.category,
 risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,is_guardrail=excluded.is_guardrail,is_connected=excluded.is_connected;

create or replace function public.recommended_mentors_for_learner(p_limit int default 6)
returns table(
 mentor_id uuid,mentor_name text,verified_title text,domain text,bio text,
 rating_avg numeric,rating_count int,sessions_completed int,learners_taught int,
 match_score smallint,rank_reasons text[],credential_count int,approved_link_count int,endorsement_count int
)
language sql stable security definer set search_path=public as $$
 with flag as (
   select coalesce((select enabled from public.feature_flags_for_current_user('learner') where key='enableTrustWeightedPartnerRanking'),false) ok,
          coalesce((select enabled from public.feature_flags_for_current_user('learner') where key='enableStrictDomainRecommendations'),false) strict_on
 ), ctx as (select * from public.strict_learning_context_for_user(auth.uid()) limit 1),
 candidates as (
   select m.user_id,p.full_name,m.verified_title,m.domain,m.bio,m.rating_avg,m.rating_count,m.sessions_completed,coalesce(m.learners_taught,0) learners_taught,
          d.domain_key,d.level,
          (select count(*)::int from public.mentor_credentials mc where mc.user_id=m.user_id) credential_count,
          (select count(*)::int from public.mentor_profile_links ml where ml.user_id=m.user_id and ml.status='approved') approved_link_count,
          (select count(*)::int from public.mentor_skill_endorsements me where me.mentor_id=m.user_id and me.visible) endorsement_count
   from public.mentor_profiles m
   join public.profiles p on p.id=m.user_id
   cross join lateral public.learning_domain_from_text(coalesce(m.domain,'')||' '||coalesce(m.verified_title,'')||' '||coalesce(m.bio,'')) d
   where m.verified_title is not null
     and not exists(select 1 from public.user_blocks b where (b.blocker_id=auth.uid() and b.blocked_id=m.user_id) or (b.blocker_id=m.user_id and b.blocked_id=auth.uid()))
 ), eligible as (
   select c.*,x.domain_key learner_domain,x.level learner_level
   from candidates c cross join ctx x cross join flag f
   where f.ok and f.strict_on and public.learning_domain_transition_allowed(x.domain_key,x.level,c.domain_key,c.level)
 ), scored as (
   select e.*,
     least(100,
       55
       + least(15,coalesce(e.sessions_completed,0))
       + least(8,e.credential_count*3)
       + least(5,e.approved_link_count*2)
       + least(7,e.endorsement_count*2)
       + case when coalesce(e.rating_count,0)>=3 then least(10,round(coalesce(e.rating_avg,0)*2)::int) else 0 end
     )::smallint as score
   from eligible e
 )
 select s.user_id,s.full_name,s.verified_title,s.domain,s.bio,s.rating_avg,s.rating_count,s.sessions_completed,s.learners_taught,
        s.score,
        array_remove(array[
          'Verified in your current learning field',
          case when s.credential_count>0 then s.credential_count||' reviewed domain credential'||case when s.credential_count=1 then '' else 's' end end,
          case when s.endorsement_count>0 then s.endorsement_count||' attendance-backed skill endorsement'||case when s.endorsement_count=1 then '' else 's' end end,
          case when s.approved_link_count>0 then s.approved_link_count||' reviewed professional profile link'||case when s.approved_link_count=1 then '' else 's' end end,
          case when coalesce(s.sessions_completed,0)>0 then s.sessions_completed||' completed class'||case when s.sessions_completed=1 then '' else 'es' end end,
          case when coalesce(s.rating_count,0)>=3 then 'Learner rating '||s.rating_avg::text||' from '||s.rating_count::text||' reviews' end
        ],null)::text[],
        s.credential_count,s.approved_link_count,s.endorsement_count
 from scored s
 order by s.score desc,coalesce(s.rating_count,0) desc,coalesce(s.sessions_completed,0) desc,s.full_name
 limit greatest(1,least(coalesce(p_limit,6),12));
$$;

revoke all on function public.recommended_mentors_for_learner(int) from public;
grant execute on function public.recommended_mentors_for_learner(int) to authenticated;
