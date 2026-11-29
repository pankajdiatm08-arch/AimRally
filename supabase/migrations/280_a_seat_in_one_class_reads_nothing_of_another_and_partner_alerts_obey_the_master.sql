-- ═══════════════════════════════════════════════════════════════════════
--  280 — A SEAT IN ONE CLASS READS NOTHING OF ANOTHER, AND THE
--        "PARTNER IS FREE" ALERT OBEYS THE OPTIONAL-NOTIFICATIONS MASTER
-- ═══════════════════════════════════════════════════════════════════════
--
--  1. TWO POLICIES COMPARED A COLUMN WITH ITSELF (found while writing 278).
--
--     Inside a policy's subquery an UNQUALIFIED column binds to the innermost
--     table that has it, not to the row being guarded. So
--
--       078 assessment_templates_read
--         exists (select 1 from session_participants sp
--                  where sp.session_id = session_id …)      -- sp.session_id = sp.session_id
--         exists (select 1 from cohort_members cm
--                  where cm.cohort_id = cohort_id …)        -- cm.cohort_id = cm.cohort_id
--         … r.template_id = id …                            -- bound inside the join, not the template
--
--       130 session_replacements_participant_read
--         exists (select 1 from session_participants p
--                  where p.session_id = session_id …)       -- p.session_id = p.session_id
--
--     were "does the caller hold ANY live seat / ANY active cohort place".
--     Anybody seated in one class could read every class's published
--     assessment templates and every replacement row (proposed partner,
--     reason, deadline). The migrations applied and every positive test
--     passed, because a tautology only ever grants MORE.
--
--     Both are recreated with every outer reference qualified by its table.
--     Who gains or loses: a learner keeps exactly their OWN classes' and
--     cohorts' published templates, and their own classes' replacements;
--     they lose everyone else's. Creators, partners and staff are untouched
--     (their branches are other policies, or this policy's first branch).
--     `policySelfComparison.test.ts` now sweeps every policy on the chain for
--     `x.col = x.col`, so the next one fails in CI.
--
--  2. `partner_available` IS AN OPTIONAL NOTICE (owner, 13 Oct).
--
--     142's `heartbeat_partner_live_availability` writes it straight into
--     `notification_log`, so neither 251's person-level pause nor 279's admin
--     master saw it. A learner asked to be told, but so did everyone with a
--     saved search, and those are optional and covered; one "stop every
--     optional notice" switch must mean every one. Held notices are NOT
--     consumed: the queue row stays `waiting` (until its own expiry), so the
--     learner is told on a later heartbeat once the master or their pause
--     lifts. Fails closed: an unreadable flag holds the notice.
--
--     Only 142 defines this function, so it is restated whole (142's body
--     unchanged apart from the gate); grants are restated as 142 left them.
--
--  3. A DEFINER ASKING ABOUT SOMEBODY ELSE'S FLAG GOT `FORBIDDEN`.
--
--     `feature_flag_for_user` (125) refuses any caller who is not the user,
--     the service role or platform staff — right for a client, wrong inside
--     a definer acting FOR a partner on their learners. My first draft of 2
--     used it and the heartbeat failed for every partner with a queue
--     (caught by seatScopeAndPartnerAlert280.test.ts). The same call was
--     already live in 143's `assign_session_action_item`: a partner assigning
--     an action item got FORBIDDEN as soon as one learner was seated, behind
--     `enableSessionActionPlans` (shipped off, so nobody saw it; the mock has
--     no caller check, so its tests passed; the bridge sweep runs signed out).
--
--     `flag_on_for_recipient(key, user, role)` is the resolver's order (169)
--     for a named recipient — kill switch, per-user override, 'listed', then
--     the role's audience — WITHOUT the caller check, and callable only from
--     definer functions and the service role (revoked from public, anon AND
--     authenticated: on Supabase `from public` alone leaves the default
--     grants). Like 125 it does not walk `parent_key`. Unknown key: false.
--     `assign_session_action_item` is restated with that one call changed.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.flag_on_for_recipient(p_key text, p_user_id uuid, p_role text default null)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
             when f.rollout = 'none' then false
             when o.user_id is not null then o.enabled
             when f.rollout = 'listed' then false
             when p_role = 'learner' then coalesce(f.learner_enabled, f.enabled)
             when p_role = 'mentor' then coalesce(f.mentor_enabled, f.enabled)
             else f.enabled
           end
      from public.feature_flags f
      left join public.feature_flag_user_overrides o
        on o.flag_key = f.key and o.user_id = p_user_id
     where f.key = p_key), false);
$$;
revoke all on function public.flag_on_for_recipient(text, uuid, text) from public, anon, authenticated;
grant execute on function public.flag_on_for_recipient(text, uuid, text) to service_role;

create or replace function public.assign_session_action_item(
  p_session_id uuid,p_learner_id uuid default null,p_title text default null,p_note text default null,p_due_at timestamptz default null
) returns integer language plpgsql security definer set search_path=public as $$
declare v_uid uuid:=auth.uid(); v_session public.sessions%rowtype; v_count integer:=0; v_target record;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not coalesce((select enabled from public.feature_flags_for_current_user() where key='enableSessionActionPlans'),false) then raise exception 'FEATURE_DISABLED'; end if;
  if coalesce(length(trim(p_title)),0) not between 3 and 220 or (p_note is not null and length(trim(p_note))>1200) then raise exception 'VALIDATION_FAILED'; end if;
  select * into v_session from public.sessions where id=p_session_id; if not found then raise exception 'NOT_FOUND'; end if;
  if v_uid<>v_session.mentor_id and not exists(select 1 from public.session_co_mentors cm where cm.session_id=p_session_id and cm.mentor_id=v_uid and cm.accepted_at is not null and cm.declined_at is null) and not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  if v_session.status in('cancelled','mentor_no_show','not_held') then raise exception 'SESSION_CLOSED'; end if;

  for v_target in select sp.user_id from public.session_participants sp
    where sp.session_id=p_session_id and sp.seat_status in('reserved','confirmed') and (p_learner_id is null or sp.user_id=p_learner_id)
      and public.flag_on_for_recipient('enableSessionActionPlans',sp.user_id,'learner') -- 280
  loop
    insert into public.session_action_items(session_id,learner_id,assigned_by,title,note,due_at)
    values(p_session_id,v_target.user_id,v_uid,trim(p_title),nullif(trim(p_note),''),p_due_at);
    v_count:=v_count+1;
  end loop;
  if v_count=0 then raise exception 'NOT_A_PARTICIPANT'; end if;
  return v_count;
end;
$$;
revoke all on function public.assign_session_action_item(uuid,uuid,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.assign_session_action_item(uuid,uuid,text,text,timestamptz) to authenticated;

drop policy if exists assessment_templates_read on public.assessment_templates;
create policy assessment_templates_read on public.assessment_templates for select using (
  assessment_templates.creator_id = auth.uid()
  or (assessment_templates.status = 'published' and (
    exists (select 1 from public.session_participants sp
             where sp.session_id = assessment_templates.session_id
               and sp.user_id = auth.uid() and sp.seat_status <> 'released')
    or exists (select 1 from public.cohort_members cm
                where cm.cohort_id = assessment_templates.cohort_id
                  and cm.user_id = auth.uid() and cm.status = 'active')
    or exists (select 1 from public.assessment_runs r
                 join public.assessment_assignments a on a.run_id = r.id
                where r.template_id = assessment_templates.id
                  and a.learner_id = auth.uid() and a.status <> 'excused')
  ))
);

drop policy if exists session_replacements_participant_read on public.session_replacements;
create policy session_replacements_participant_read
  on public.session_replacements for select
  using (exists (
    select 1 from public.session_participants p
     where p.session_id = session_replacements.session_id
       and p.user_id = auth.uid()
       and p.seat_status <> 'released'
  ));

create or replace function public.heartbeat_partner_live_availability()
returns jsonb
language plpgsql security definer set search_path=public as $$
declare
  v_uid uuid:=auth.uid();
  v_row public.partner_live_availability%rowtype;
  v_queue record;
  v_master boolean;
  v_paused boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.partner_availability_is_on(v_uid) then raise exception 'FEATURE_DISABLED'; end if;
  select * into v_row from public.partner_live_availability where mentor_id=v_uid for update;
  if not found or v_row.available_until<=now() then
    delete from public.partner_live_availability where mentor_id=v_uid;
    return jsonb_build_object('available',false);
  end if;
  update public.partner_live_availability set last_heartbeat_at=now(),updated_at=now() where mentor_id=v_uid;

  -- Keep the opt-in window alive while a partner is teaching, but do not
  -- advertise or notify another learner until that live class has ended.
  if public.partner_is_busy(v_uid) then
    return jsonb_build_object('available',true,'busy',true,'availableUntil',v_row.available_until,'quickCallMinutes',v_row.quick_call_minutes);
  end if;

  -- The queue becomes useful only if it actually notifies. In-app notices are
  -- idempotent by notification_log's (user,event_type,entity_id) constraint.
  for v_queue in
    select q.id,q.learner_id from public.partner_availability_queue q
     where q.mentor_id=v_uid and q.status='waiting' and q.expires_at>now()
     order by q.requested_at limit 100
  loop
    -- 280: optional, so the admin master (279) and the person's pause (251)
    -- both hold it. Held, not consumed: the row stays 'waiting'. Through
    -- flag_on_for_recipient, not feature_flag_for_user — see 3 above.
    v_master := public.flag_on_for_recipient('enableOptionalNotifications', v_queue.learner_id, 'learner');
    select coalesce((select np.optional_paused from public.notification_preferences np where np.user_id = v_queue.learner_id), false)
      into v_paused;
    if not v_master or v_paused then continue; end if;

    insert into public.notification_log(user_id,event_type,entity_id,channel,status,payload,sent_at)
    values(v_queue.learner_id,'partner_available',v_queue.id::text,'in_app','sent',
      jsonb_build_object('mentorId',v_uid,'href','/mentors/'||v_uid::text),now())
    on conflict(user_id,event_type,entity_id) do nothing;
    update public.partner_availability_queue set status='notified',notified_at=now(),updated_at=now() where id=v_queue.id;
  end loop;

  return jsonb_build_object('available',true,'availableUntil',v_row.available_until,'quickCallMinutes',v_row.quick_call_minutes);
end;
$$;

revoke all on function public.heartbeat_partner_live_availability() from public,anon,authenticated;
grant execute on function public.heartbeat_partner_live_availability() to authenticated;

do $proof$
declare
  v_bad text;
  v_src text;
begin
  -- No policy anywhere compares a column with itself (Postgres deparses every
  -- reference qualified, so the mistake is visible as x.col = x.col).
  select string_agg(tablename || '.' || policyname, ', ') into v_bad
    from pg_policies
   where schemaname = 'public'
     and (coalesce(qual, '') ~* '\m([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s*=\s*\1\.\2\M'
       or coalesce(with_check, '') ~* '\m([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s*=\s*\1\.\2\M');
  if v_bad is not null then
    raise exception '280: a policy still compares a column with itself: %', v_bad;
  end if;

  select qual into v_src from pg_policies
   where schemaname = 'public' and tablename = 'assessment_templates' and policyname = 'assessment_templates_read';
  if v_src is null or v_src !~ 'assessment_templates\.session_id' or v_src !~ 'assessment_templates\.cohort_id'
     or v_src !~ 'r\.template_id = assessment_templates\.id' then
    raise exception '280: assessment_templates_read does not bind to the template row: %', v_src;
  end if;

  select pg_get_functiondef('public.heartbeat_partner_live_availability()'::regprocedure) into v_src;
  if position('enableOptionalNotifications' in v_src) = 0 or position('optional_paused' in v_src) = 0 then
    raise exception '280: heartbeat_partner_live_availability does not consult the master and the pause';
  end if;
  if has_function_privilege('anon', 'public.flag_on_for_recipient(text,uuid,text)', 'execute')
     or has_function_privilege('authenticated', 'public.flag_on_for_recipient(text,uuid,text)', 'execute') then
    raise exception '280: flag_on_for_recipient must not be callable by a client';
  end if;
  select pg_get_functiondef('public.assign_session_action_item(uuid,uuid,text,text,timestamptz)'::regprocedure) into v_src;
  if position('feature_flag_for_user' in v_src) > 0 or position('flag_on_for_recipient' in v_src) = 0 then
    raise exception '280: assign_session_action_item still asks feature_flag_for_user about other people';
  end if;
  raise notice '280: policies bind to their own row; partner_available obeys the master and the pause; definers read recipients'' flags';
end $proof$;
