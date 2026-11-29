-- 100 — Strict relevance v2: curated cross-domain moves must also be same-level or one level higher.
--
-- 099 separated unrelated career/exam families and made cross-family transitions explicit.
-- This follow-up closes the remaining level loophole: a curated transition can never
-- push a learner backwards merely because the target is under the transition's max level.

create or replace function public.learning_domain_transition_allowed(
 p_source_domain text,p_source_level smallint,p_target_domain text,p_target_level smallint
) returns boolean language sql stable security definer set search_path=public as $$
 select case
   when p_source_domain is null or p_target_domain is null then false
   when coalesce(p_target_level,1) < coalesce(p_source_level,1) then false
   when coalesce(p_target_level,1) > least(5,coalesce(p_source_level,1)+1) then false
   when p_source_domain=p_target_domain then true
   else exists(select 1 from public.learning_domain_transitions t
     where t.source_domain=p_source_domain and t.target_domain=p_target_domain and t.active
       and coalesce(p_source_level,1)>=t.min_source_level
       and coalesce(p_target_level,1)<=t.max_target_level)
 end;
$$;

revoke all on function public.learning_domain_transition_allowed(text,smallint,text,smallint) from public;
grant execute on function public.learning_domain_transition_allowed(text,smallint,text,smallint) to authenticated,service_role;
