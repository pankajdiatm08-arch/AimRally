-- 105 — V16 context/release hardening.
-- Prefer the explicit editable learner focus from 102 before inferred history,
-- so changing a profile immediately changes automatic same-field discovery.

create or replace function public.strict_learning_context_for_user(p_user_id uuid)
returns table(domain_key text,level smallint,source text)
language plpgsql stable security definer set search_path=public as $$
declare v public.learner_profiles%rowtype; d record; r record;
begin
 if p_user_id is null then return; end if;
 select * into v from public.learner_profiles where user_id=p_user_id;
 if v.primary_vertical_key is not null then
   select * into d from public.learning_domain_from_text(replace(v.primary_vertical_key,'_',' ')||' '||coalesce(v.area_of_study,'')||' '||coalesce(v.goal,'')) limit 1;
   if d.domain_key is not null then return query select d.domain_key,coalesce(v.current_level,d.level,1)::smallint,'profile_focus'::text; return; end if;
 end if;
 for r in select li.vertical_key,li.sub_vertical from public.learner_interests li where li.user_id=p_user_id order by li.priority,li.id loop
   select * into d from public.learning_domain_from_text(replace(coalesce(r.vertical_key,'')||' '||coalesce(r.sub_vertical,''),'_',' ')) limit 1;
   if d.domain_key is not null then return query select d.domain_key,coalesce(v.current_level,d.level,1)::smallint,'saved_interest'::text; return; end if;
 end loop;
 select * into d from public.learning_domain_from_text(coalesce(v.background,'')||' '||coalesce(v.goal,'')) limit 1;
 if d.domain_key is not null then return query select d.domain_key,coalesce(v.current_level,d.level,1)::smallint,'learner_profile'::text; return; end if;
 /**
  * ⚠️  THIS HAD TWO `from` CLAUSES AND COULD NEVER HAVE PARSED.
  *
  *     `select * into d from f(s.query_text) from learner_search_signals s ...`
  *     — the function call was in the first FROM while its argument came from
  *     the second, which is not a thing SQL can do. Postgres refused with
  *     `syntax error at or near "from"`.
  *
  *     The intent is clear: take this learner's most recent live search and
  *     feed its text to the domain classifier. That is a LATERAL join — the
  *     function has to be evaluated per row of the signal table, because its
  *     argument depends on that row.
  *
  *     `t.*` rather than `*`: with the join, `*` would return the signal's
  *     columns alongside the classifier's and the INTO would bind the wrong
  *     ones.
  */
 select t.* into d
   from public.learner_search_signals s
   cross join lateral public.learning_domain_from_text(
     s.query_text||' '||coalesce(s.vertical_key,'')
   ) t
  where s.user_id=p_user_id and s.expires_at>now()
  order by s.last_searched_at desc limit 1;
 if d.domain_key is not null then return query select d.domain_key,d.level,'recent_search'::text; end if;
end; $$;

-- Expired partner invitations should never remain actionable forever.
create or replace function public.expire_partner_learning_invites() returns int
language plpgsql security definer set search_path=public as $$
declare n int; begin
 if coalesce(auth.jwt()->>'role','')<>'service_role' then raise exception 'FORBIDDEN'; end if;
 update public.partner_learning_invites set status='expired' where status='pending' and expires_at<=now(); get diagnostics n=row_count; return n;
end; $$;
revoke all on function public.expire_partner_learning_invites() from public,anon,authenticated;
grant execute on function public.expire_partner_learning_invites() to service_role;
