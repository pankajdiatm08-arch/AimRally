-- ═══════════════════════════════════════════════════════════════════════
--  151 — VISIBILITY IN THE DIGEST GENERATOR AND THE PARTNER FEED
-- ═══════════════════════════════════════════════════════════════════════
--  The last two projections that enumerate sessions or campaigns without
--  honouring 148. Both re-declared verbatim with one predicate added each,
--  machine-diffed by scripts/diff-visibility-redeclarations.mjs.
--
--  ⚠️  THE DIGEST IS THE WORST OF THE SET, BECAUSE IT LEAKS ON A DELAY.
--
--      `generate_due_recommendation_digests` does not return rows to a
--      caller — it WRITES them into `recommendation_digest_items`, which
--      `my_recommendation_digest()` later reads back and a notification
--      turns into a message. So a private class filtered out of every live
--      query would still have arrived in somebody's digest days later, and
--      filtering the read path alone would not have removed rows already
--      written.
--
--      Hence the one-time cleanup at the end of this file as well as the
--      predicate: fixing the generator stops new leaks, and the delete
--      clears any that a previous run had already persisted. It is a no-op
--      on a database where this has never run, which is every database this
--      project currently has — but a migration that is only correct on an
--      empty database is not correct.
-- ═══════════════════════════════════════════════════════════════════════

-- ── generate_due_recommendation_digests — verbatim from 099 + 2 predicates ──

create or replace function public.generate_due_recommendation_digests(p_limit int default 200) returns int
language plpgsql security definer set search_path=public as $$
declare r record; v_count int:=0; v_now timestamptz:=now(); v_next timestamptz; x record; v_h boolean; v_s boolean; v_d boolean; begin
 if coalesce(auth.jwt()->>'role','')<>'service_role' then raise exception 'FORBIDDEN'; end if;
 for r in select p.user_id,p.digest_cadence,p.max_cards from public.recommendation_preferences p
   left join public.recommendation_digest_state d on d.user_id=p.user_id
   where p.enabled and p.digest_cadence<>'off' and (d.next_due_at is null or d.next_due_at<=v_now)
   limit greatest(1,least(p_limit,1000)) loop
   select enabled into v_d from public.feature_flag_for_user('enableRecommendationDigests',r.user_id,'learner');
   select enabled into v_h from public.feature_flag_for_user('enableHyperPersonalRecommendations',r.user_id,'learner');
   select enabled into v_s from public.feature_flag_for_user('enableStrictDomainRecommendations',r.user_id,'learner');
   if not(coalesce(v_d,false) and coalesce(v_h,false) and coalesce(v_s,false)) then continue; end if;
   delete from public.recommendation_digest_items where user_id=r.user_id and expires_at<v_now;
   for x in
     with ctx as (select * from public.strict_learning_context_for_user(r.user_id) limit 1),
     candidates as (
       select 'session'::text kind,s.id::text entity_id,s.title,'/sessions/'||s.id::text href,
              20 + case when s.scheduled_at<now()+interval '30 days' then 8 else 0 end score,
              array_remove(array[case when s.scheduled_at<now()+interval '30 days' then 'Available within the next month' end],null) reasons,
              s.vertical_key||' '||s.title||' '||coalesce(s.description,'') text_for_domain
       -- 151: a private class must never arrive in somebody's digest.
       from public.sessions s where s.status in('scheduled','confirmed') and s.scheduled_at>now() and s.visibility='public'
       union all
       select 'campaign',c.id::text,c.title,'/campaigns/'||c.id::text,15,array['Other learners are gathering'],c.vertical_key||' '||c.title||' '||coalesce(c.description,'')
       -- 151: nor a pool an admin has hidden.
       from public.campaigns c where c.status in('gathering_learners','open_to_mentors','mentor_accepted') and c.expires_at>now() and c.visibility='public'
     ), classified as (
       select q.*,d.domain_key,d.level from candidates q left join lateral public.learning_domain_from_text(q.text_for_domain) d on true
     )
     select c.kind,c.entity_id,c.title,c.href,c.score,
       c.reasons||array[case when c.domain_key=ctx.domain_key then 'Same learning field · same or next level'
         else coalesce((select t.reason from public.learning_domain_transitions t where t.source_domain=ctx.domain_key and t.target_domain=c.domain_key and t.active limit 1),'Curated next step') end] reasons
     from classified c cross join ctx
      where public.learning_domain_transition_allowed(ctx.domain_key,ctx.level,c.domain_key,c.level)
      order by c.score desc,c.title limit r.max_cards
   loop
     insert into public.recommendation_digest_items(user_id,generated_at,expires_at,entity_kind,entity_id,title,href,reasons,score)
     values(r.user_id,v_now,v_now+interval '35 days',x.kind,x.entity_id,x.title,x.href,x.reasons,x.score) on conflict do nothing;
   end loop;
   v_next:=case r.digest_cadence when 'weekly' then v_now+interval '7 days' when 'biweekly' then v_now+interval '14 days' else v_now+interval '1 month' end;
   insert into public.recommendation_digest_state(user_id,last_generated_at,next_due_at) values(r.user_id,v_now,v_next)
   on conflict(user_id) do update set last_generated_at=v_now,next_due_at=v_next,updated_at=now(); v_count:=v_count+1;
 end loop; return v_count;
end; $$;

revoke all on function public.generate_due_recommendation_digests(int) from public,anon,authenticated;
grant execute on function public.generate_due_recommendation_digests(int) to service_role;

-- ── mentor_opportunity_feed — verbatim from 109 + 1 predicate ─────────────

create or replace function public.mentor_opportunity_feed(p_limit int default 20, p_offset int default 0)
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
  -- 151: a hidden pool is not offered to partners either.
  where me.home_on and c.status in('gathering_learners','open_to_mentors') and c.expires_at>now() and c.visibility='public'
    and exists(select 1 from domains md where md.domain_key=d.domain_key)
 ), learners as (
  -- ⚠️  entity_id is s.id — the EXPIRING SIGNAL id, not s.user_id.
  --     This is the whole point of the migration. It is also what
  --     send_partner_learning_invite() consumes, so the feed and the action
  --     now speak the same identifier.
  select 'learner'::text kind,s.id::text entity_id,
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
 -- Same missing aliases as 103: the CTEs emit score and easons; the
 -- return type calls them match_score and ank_reasons. Copied forward
 -- twice, so the same defect appears in three migrations.
 ) select kind,entity_id,title,subtitle,href,
     score as match_score, reasons as rank_reasons,
     metadata,total_count from ranked
 limit greatest(1,least(coalesce(p_limit,20),50)) offset greatest(0,coalesce(p_offset,0));
$$;

-- ── One-time cleanup of anything the old generator already wrote ─────────
--
--  A no-op on every database this project currently has, because none of
--  them have run a migration. Included anyway: a migration that is only
--  correct against an empty database is not correct, and the whole point of
--  the digest bug is that its rows outlive the query that produced them.
delete from public.recommendation_digest_items i
 where (i.entity_kind = 'session'
        and exists (select 1 from public.sessions s
                     where s.id::text = i.entity_id and s.visibility <> 'public'))
    or (i.entity_kind = 'campaign'
        and exists (select 1 from public.campaigns c
                     where c.id::text = i.entity_id and c.visibility <> 'public'));
