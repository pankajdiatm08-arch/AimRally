-- 094 - V13 operational projections, research moderation, presenter management and digest sweep.

create or replace function public.webinar_qna_for_session(p_session_id uuid)
returns table(id uuid,body text,status text,answer text,created_at timestamptz,vote_count bigint,viewer_voted boolean,viewer_owns boolean)
language sql stable security definer set search_path=public as $$
 select q.id,q.body,q.status,q.answer,q.created_at,
        (select count(*) from public.webinar_question_votes v where v.question_id=q.id) vote_count,
        exists(select 1 from public.webinar_question_votes v where v.question_id=q.id and v.user_id=auth.uid()) viewer_voted,
        q.asked_by=auth.uid() viewer_owns
 from public.webinar_questions q
 where q.session_id=p_session_id and public.is_session_party(p_session_id) and q.status<>'hidden'
 order by (select count(*) from public.webinar_question_votes v where v.question_id=q.id) desc,q.created_at asc;
$$;

create or replace function public.webinar_polls_for_session(p_session_id uuid)
returns table(id uuid,question text,options_json jsonb,status text,viewer_option int,response_counts jsonb)
language sql stable security definer set search_path=public as $$
 select p.id,p.question,p.options_json,p.status,
   (select r.option_index from public.webinar_poll_responses r where r.poll_id=p.id and r.user_id=auth.uid()),
   (select coalesce(jsonb_object_agg(x.option_index,x.cnt),'{}'::jsonb) from (select r.option_index,count(*) cnt from public.webinar_poll_responses r where r.poll_id=p.id group by r.option_index) x)
 from public.webinar_polls p where p.session_id=p_session_id and public.is_session_party(p_session_id) order by p.created_at desc;
$$;

create or replace function public.invite_webinar_presenter(p_session_id uuid,p_user_id uuid,p_role text default 'presenter') returns void
language plpgsql security definer set search_path=public as $$ declare v_limit int; v_count int; begin
 if p_role not in ('presenter','moderator') then raise exception 'VALIDATION_FAILED'; end if;
 if not exists(select 1 from public.sessions where id=p_session_id and mentor_id=auth.uid() and experience_type='webinar') then raise exception 'FORBIDDEN'; end if;
 select presenter_limit into v_limit from public.webinar_settings where session_id=p_session_id;
 select count(*) into v_count from public.webinar_presenters where session_id=p_session_id and status in ('invited','accepted');
 if v_count>=coalesce(v_limit,3) then raise exception 'CAPACITY_REACHED'; end if;
 insert into public.webinar_presenters(session_id,user_id,role,status,invited_by) values(p_session_id,p_user_id,p_role,'invited',auth.uid())
 on conflict(session_id,user_id) do update set role=excluded.role,status='invited',invited_by=auth.uid(),responded_at=null; end; $$;

create or replace function public.respond_webinar_presenter_invite(p_session_id uuid,p_accept boolean) returns void
language plpgsql security definer set search_path=public as $$ begin
 update public.webinar_presenters set status=case when p_accept then 'accepted' else 'declined' end,responded_at=now() where session_id=p_session_id and user_id=auth.uid() and status='invited';
 if not found then raise exception 'NOT_FOUND'; end if; end; $$;

create or replace function public.review_research_study(p_study_id uuid,p_approve boolean,p_reason text) returns void
language plpgsql security definer set search_path=public as $$ begin
 perform public.require_scope('verification'); if length(trim(coalesce(p_reason,'')))<5 then raise exception 'REASON_REQUIRED'; end if;
 update public.research_studies set status=case when p_approve then 'recruiting' else 'rejected' end,updated_at=now() where id=p_study_id and status in ('pending_review','paused');
 if not found then raise exception 'CONFLICT'; end if;
 insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata) values(auth.uid(),'admin','research.study_reviewed','research_study',p_study_id::text,jsonb_build_object('approved',p_approve,'reason',p_reason)); end; $$;

create or replace function public.review_research_participant(p_study_id uuid,p_participant_code text,p_eligible boolean) returns void
language plpgsql security definer set search_path=public as $$ begin
 if not exists(select 1 from public.research_studies where id=p_study_id and researcher_id=auth.uid()) then raise exception 'FORBIDDEN'; end if;
 update public.research_participation set status=case when p_eligible then 'eligible' else 'ineligible' end,updated_at=now() where study_id=p_study_id and participant_code=p_participant_code and status='screening';
 if not found then raise exception 'NOT_FOUND'; end if; end; $$;

create or replace function public.export_research_responses(p_study_id uuid)
returns table(participant_code text,status text,screening_answers jsonb,recording_consented boolean,consented_at timestamptz)
language plpgsql security definer set search_path=public as $$ begin
 if not exists(select 1 from public.feature_flags_for_current_user() where key='enableResearchDataExport' and enabled) then raise exception 'FEATURE_DISABLED'; end if;
 if not exists(select 1 from public.research_studies where id=p_study_id and researcher_id=auth.uid()) and not public.has_scope('verification') then raise exception 'FORBIDDEN'; end if;
 insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata) values(auth.uid(),coalesce((select active_role from public.profiles where id=auth.uid()),'admin'),'research.responses_exported','research_study',p_study_id::text,'{}'::jsonb);
 return query select rp.participant_code,rp.status,rp.screening_answers,(rp.recording_consented_at is not null),rp.consented_at from public.research_participation rp where rp.study_id=p_study_id and rp.status<>'withdrawn' order by rp.created_at; end; $$;

-- Cron-safe digest generation. It intentionally uses only opted-in stored learning signals,
-- saved interests and active sessions/campaigns; no protected traits and no cross-user identity exposure.
create or replace function public.generate_due_recommendation_digests(p_limit int default 200) returns int
language plpgsql security definer set search_path=public as $$
declare r record; c record; v_now timestamptz:=now(); v_next timestamptz; v_count int:=0; v_query text; v_tokens text[]; begin
 for r in
   select p.user_id,p.digest_cadence,p.max_cards from public.recommendation_preferences p
   left join public.recommendation_digest_state d on d.user_id=p.user_id
   where p.enabled and p.digest_cadence<>'off' and (d.next_due_at is null or d.next_due_at<=v_now)
     and coalesce((select ff.enabled from public.feature_flag_for_user('enableRecommendationDigests',p.user_id,'learner') ff limit 1),false)
   order by coalesce(d.next_due_at,'epoch'::timestamptz) limit greatest(1,least(coalesce(p_limit,200),1000))
 loop
   select query_normalized,topic_tokens into v_query,v_tokens from public.learner_search_signals where user_id=r.user_id and expires_at>v_now order by last_searched_at desc limit 1;
   v_query:=coalesce(v_query,''); v_tokens:=coalesce(v_tokens,'{}'::text[]);
   delete from public.recommendation_digest_items where user_id=r.user_id and (expires_at<v_now or generated_at<v_now-interval '45 days');
   for c in
     with target as (
       select e.target_term,e.weight,e.reason from public.learning_affinity_edges e where e.active and (lower(e.source_term)=any(v_tokens) or v_query like '%'||lower(e.source_term)||'%')
     ), candidates as (
       select 'session'::text kind,s.id::text entity_id,s.title,'/sessions/'||s.id::text href,
         20 + case when s.vertical_key in (select li.vertical_key from public.learner_interests li where li.user_id=r.user_id) then 20 else 0 end
         + coalesce((select max(t.weight) from target t where lower(s.title||' '||coalesce(s.description,'')) like '%'||lower(t.target_term)||'%'),0) score,
         array_remove(array[
           case when s.vertical_key in (select li.vertical_key from public.learner_interests li where li.user_id=r.user_id) then 'matches a saved learning track' end,
           (select 'related next step: '||t.reason from target t where lower(s.title||' '||coalesce(s.description,'')) like '%'||lower(t.target_term)||'%' order by t.weight desc limit 1),
           case when s.scheduled_at<now()+interval '30 days' then 'available within the next month' end
         ],null) reasons
       from public.sessions s where s.status in ('scheduled','confirmed') and s.scheduled_at>now() and s.scheduled_at<now()+interval '90 days'
       union all
       select 'campaign',cp.id::text,cp.title,'/campaigns/'||cp.id::text,
         15 + case when cp.vertical_key in (select li.vertical_key from public.learner_interests li where li.user_id=r.user_id) then 20 else 0 end
         + coalesce((select max(t.weight) from target t where lower(cp.title||' '||coalesce(cp.description,'')) like '%'||lower(t.target_term)||'%'),0),
         array_remove(array[
           case when cp.vertical_key in (select li.vertical_key from public.learner_interests li where li.user_id=r.user_id) then 'matches a saved learning track' end,
           (select 'related next step: '||t.reason from target t where lower(cp.title||' '||coalesce(cp.description,'')) like '%'||lower(t.target_term)||'%' order by t.weight desc limit 1)
         ],null)
       from public.campaigns cp where cp.status in ('gathering_learners','open_to_mentors','mentor_accepted') and (cp.expires_at is null or cp.expires_at>now())
     ) select * from candidates where score>20 order by score desc,title limit r.max_cards
   loop
     insert into public.recommendation_digest_items(user_id,generated_at,expires_at,entity_kind,entity_id,title,href,reasons,score)
     values(r.user_id,v_now,v_now+interval '35 days',c.kind,c.entity_id,c.title,c.href,c.reasons,c.score) on conflict do nothing;
   end loop;
   v_next:=case r.digest_cadence when 'weekly' then v_now+interval '7 days' when 'biweekly' then v_now+interval '14 days' else v_now+interval '1 month' end;
   insert into public.recommendation_digest_state(user_id,last_generated_at,next_due_at) values(r.user_id,v_now,v_next)
   on conflict(user_id) do update set last_generated_at=v_now,next_due_at=v_next,updated_at=now(); v_count:=v_count+1;
 end loop; return v_count; end; $$;

create or replace function public.my_recommendation_digest()
returns table(entity_kind text,entity_id text,title text,href text,reasons text[],score numeric,generated_at timestamptz,expires_at timestamptz)
language sql stable security definer set search_path=public as $$
 select d.entity_kind,d.entity_id,d.title,d.href,d.reasons,d.score,d.generated_at,d.expires_at from public.recommendation_digest_items d where d.user_id=auth.uid() and d.expires_at>now() order by d.generated_at desc,d.score desc;
$$;
