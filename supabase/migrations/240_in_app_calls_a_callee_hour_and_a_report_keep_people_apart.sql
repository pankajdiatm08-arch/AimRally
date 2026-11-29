-- â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
--  240 â€” IN-APP CALLS: ONE PERSON CANNOT BE RUNG BY MANY ACCOUNTS, AND A
--        REPORT KEEPS TWO PEOPLE APART AS A BLOCK DOES
-- â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
--  Two defects in 229, both found by the owner's masked-calling suite (S5).
--
--  â”€â”€ 1. THE RATE LIMITS WERE PER ACCOUNT, SO ACCOUNTS MULTIPLIED THEM (#114)
--
--     229 limits a caller to 30 calls a day and a callerâ†’callee pair to 6
--     an hour. Nothing bounded how often ONE person could be rung: every
--     extra account with a confirmed seat in a partner's class brought a
--     fresh 6-an-hour budget against the same partner. A free class makes a
--     seat cost nothing, so "dozens of rings an hour at one partner" needed
--     only a handful of sign-ups. Measured over HTTP before this migration:
--     three learners of one class rang one partner 17 times in an hour, and
--     every one of the 17 was accepted.
--
--     Fixed with a per-CALLEE hourly limit, `call_settings.callee_hourly_
--     limit` (default 10), checked in `start_in_app_call` after the two
--     existing limits. It counts every call created FOR that person in the
--     last hour, whoever placed it, so neither more accounts nor more
--     devices (a device is the same account, already on the same counters)
--     raise the ceiling. 10 is generous for real use â€” a partner can only
--     be on one call at a time and a call lasts up to 15 minutes â€” and it is
--     a row, so it can move without a deploy. The refusal is
--     `RATE_LIMITED: in_app_call=callee_limit`, worded to the caller without
--     saying how many calls the other person has had.
--
--  â”€â”€ 2. A REPORT DID NOT STOP A CALL (#10)
--
--     The owner's rule: "either party has blocked/reported the other â€”
--     calling immediately rejected". 229 refused a block and nothing else,
--     so a learner who had just reported their partner for harassment could
--     still be rung by them. `in_app_call_pair_reason` now also refuses a
--     pair with an OPEN or UPHELD safety report in either direction. A
--     DISMISSED report no longer counts â€” it was reviewed and not upheld;
--     anybody who still wants distance has the block. Everywhere the pair
--     rule is read (start, accept, the target list) the caller sees only
--     the generic `unavailable` it already sees for a block, so neither
--     person is told that a report exists or who filed it (017's rule).
--
--  â”€â”€ HOW: ANCHORED EDITS OF THE LIVE DEFINITIONS â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
--
--     Both functions are edited from `pg_get_functiondef`, at a one-line
--     anchor that must occur exactly once, and each edit asserts that the
--     new body is EXACTLY the old body plus the edit (231's technique). No
--     other line of 229 is restated, so nothing else can drift.
--     `create or replace` keeps each function's owner and grants; the
--     grants are asserted again below anyway.
--
--  â”€â”€ ISOLATION (unchanged) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
--
--     The new reads are `call_sessions` (a call table) and `safety_reports`
--     (the safety domain). Neither edit reaches a payment, recommendation,
--     search or LeadOps table, asserted below as 229 asserts it.
-- â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

-- â”€â”€ 1. The setting â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
alter table public.call_settings
  add column if not exists callee_hourly_limit int not null default 10
    check (callee_hourly_limit between 1 and 200);

comment on column public.call_settings.callee_hourly_limit is
  'Calls one person may RECEIVE in an hour, from every caller together, so several accounts cannot multiply the per-pair limit (240).';

comment on table public.call_settings is
  'Singleton. Ring window, connect timeout, 15-minute cap, eligibility window after a class, and the rate limits for in-app calls: per caller per day, per caller-callee pair per hour (229) and per callee per hour across every caller (240).';

-- â”€â”€ 2. start_in_app_call: the per-callee hour â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
-- The anchor is the pair-limit refusal. The replacement keeps that line,
-- closes its `if` with a new `end if;`, and opens the callee check, whose
-- own `end if;` is the one that already followed the anchor.
do $$
declare
  v_sig constant regprocedure := 'public.start_in_app_call(uuid,uuid)'::regprocedure;
  v_src text;
  v_def text;
  a1 constant text := $a$raise exception 'RATE_LIMITED: in_app_call=pair_limit';$a$;
  b1 constant text := $b$raise exception 'RATE_LIMITED: in_app_call=pair_limit';
  end if;

  -- 240: and a limit on the CALLEE's hour, across every caller. The two
  -- limits above are per account, so each extra account with a seat in
  -- the class brought a fresh budget against the same person.
  select count(*) into v_count from public.call_sessions c
   where c.callee_id = v_callee
     and c.created_at > now() - interval '1 hour';
  if v_count >= coalesce(v_cfg.callee_hourly_limit, 10) then
    raise exception 'RATE_LIMITED: in_app_call=callee_limit';$b$;
begin
  select p.prosrc into v_src from pg_proc p where p.oid = v_sig;
  v_def := pg_get_functiondef(v_sig);
  if (length(v_src) - length(replace(v_src, a1, ''))) / length(a1) <> 1
     or (length(v_def) - length(replace(v_def, a1, ''))) / length(a1) <> 1 then
    raise exception '240: the pair-limit anchor does not occur exactly once in start_in_app_call';
  end if;
  if position('callee_limit' in v_src) > 0 then
    raise exception '240: start_in_app_call already has a callee limit - is 240 being applied twice?';
  end if;
  execute replace(v_def, a1, b1);
  if (select p.prosrc from pg_proc p where p.oid = v_sig) is distinct from replace(v_src, a1, b1) then
    raise exception '240: start_in_app_call is not exactly the old body plus the per-callee limit';
  end if;
end $$;

-- â”€â”€ 3. in_app_call_pair_reason: an open or upheld report â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
do $$
declare
  v_sig constant regprocedure := 'public.in_app_call_pair_reason(uuid,uuid)'::regprocedure;
  v_src text;
  v_def text;
  a1 constant text := $a$when public.is_blocked_between(p_learner, p_partner) then 'blocked'$a$;
  b1 constant text := $b$when public.is_blocked_between(p_learner, p_partner) then 'blocked'
    -- 240: a report in either direction keeps the pair apart as a block
    -- does, while it is open or once upheld. Callers only ever see the
    -- generic `unavailable`, so the report and its author stay private.
    when exists (select 1 from public.safety_reports r
                  where r.status in ('open','upheld')
                    and ((r.reporter_id = p_learner and r.reported_id = p_partner)
                      or (r.reporter_id = p_partner and r.reported_id = p_learner)))
      then 'reported'$b$;
begin
  select p.prosrc into v_src from pg_proc p where p.oid = v_sig;
  v_def := pg_get_functiondef(v_sig);
  if (length(v_src) - length(replace(v_src, a1, ''))) / length(a1) <> 1
     or (length(v_def) - length(replace(v_def, a1, ''))) / length(a1) <> 1 then
    raise exception '240: the block anchor does not occur exactly once in in_app_call_pair_reason';
  end if;
  if position('safety_reports' in v_src) > 0 then
    raise exception '240: in_app_call_pair_reason already reads safety_reports - is 240 being applied twice?';
  end if;
  execute replace(v_def, a1, b1);
  if (select p.prosrc from pg_proc p where p.oid = v_sig) is distinct from replace(v_src, a1, b1) then
    raise exception '240: in_app_call_pair_reason is not exactly the old body plus the report rule';
  end if;
end $$;

-- â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
--  PROVE IT â€” structure, grants and isolation.
-- â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
do $$
declare
  v_fn    record;
  v_def   text;
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'call_settings'
                    and column_name = 'callee_hourly_limit' and is_nullable = 'NO') then
    raise exception '240: call_settings.callee_hourly_limit is missing or nullable';
  end if;
  if (select cs.callee_hourly_limit from public.call_settings cs where cs.id = 1) is distinct from 10 then
    raise exception '240: the shipped per-callee limit must be 10';
  end if;

  -- The edited functions keep the grants 229 gave them (create or replace
  -- preserves an ACL; asserted rather than assumed â€” 225).
  if has_function_privilege('anon', 'public.start_in_app_call(uuid,uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.start_in_app_call(uuid,uuid)', 'execute') then
    raise exception '240: start_in_app_call must be executable by authenticated and not by anon';
  end if;
  if has_function_privilege('anon', 'public.in_app_call_pair_reason(uuid,uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.in_app_call_pair_reason(uuid,uuid)', 'execute') then
    raise exception '240: in_app_call_pair_reason is an internal helper - service role only';
  end if;

  -- Still security definer, still pinned search_path.
  for v_fn in
    select p.oid, p.proname, p.prosecdef, p.proconfig from pg_proc p
     where p.oid in ('public.start_in_app_call(uuid,uuid)'::regprocedure,
                     'public.in_app_call_pair_reason(uuid,uuid)'::regprocedure)
  loop
    if not v_fn.prosecdef or not ('search_path=public' = any (coalesce(v_fn.proconfig, array[]::text[]))) then
      raise exception '240: % lost security definer or its search_path', v_fn.proname;
    end if;
    -- Isolation, as 229 asserts it: no payment, recommendation, search or
    -- LeadOps table is reached by either edited function.
    v_def := lower(pg_get_functiondef(v_fn.oid));
    if v_def ~ '(insert\s+into|update|delete\s+from)\s+public\.(payment|refund|payout|invoice|credit|order_|ledger)'
       or v_def ~ 'public\.(recommend|search_|learner_search|product_events|lead_|crm_)' then
      raise exception '240: % reaches a payments, recommendations, search or LeadOps table', v_fn.proname;
    end if;
  end loop;

  -- The per-callee count is served by an index that leads with callee_id.
  if not exists (select 1 from pg_indexes
                  where schemaname = 'public' and tablename = 'call_sessions'
                    and indexname = 'call_sessions_by_callee') then
    raise exception '240: call_sessions_by_callee (229) is missing - the per-callee count would scan the table';
  end if;
end $$;

-- â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
--  PROVE IT â€” behaviour. One block, one savepoint, one rollback (214).
--  A disposable class with one partner and four learners:
--    Â· with the per-callee limit lowered to 2, two learners ring the partner
--      and a THIRD learner, whose own budgets are untouched, is refused
--      `callee_limit`; the partner can still ring that learner (the limit
--      is the callee's, not the pair's or the class's);
--    Â· a learner who has an OPEN report against the partner cannot ring
--      them, is shown the partner as unavailable, and cannot be rung by
--      them; once the report is DISMISSED the call goes through.
--  Everything is rolled back; a database where the fixture cannot be
--  arranged says so and skips.
--
--  The flag may legitimately be ON where this runs (QA, say), so the
--  rollback is checked against the row as it stood BEFORE the probe, not
--  against "off".
-- â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
create temp table m240_flag_before as
select f.rollout, f.enabled, f.learner_enabled, f.mentor_enabled, f.anonymous_enabled
  from public.feature_flags f where f.key = 'enableInAppCalls';

do $$
declare
  v_partner   uuid := gen_random_uuid();
  v_l1        uuid := gen_random_uuid();
  v_l2        uuid := gen_random_uuid();
  v_l3        uuid := gen_random_uuid();
  v_l4        uuid := gen_random_uuid();
  v_session   uuid := gen_random_uuid();
  v_report    uuid;
  v_track     text;
  v_stage     text := 'arrange';
  v_res       json;
  v_call      uuid;
  v_who       uuid;
begin
  begin
    select v.key into v_track from public.verticals v
     where v.enabled and v.key <> 'general' order by v.key limit 1;
    if v_track is null then
      raise exception 'in-app-call-240-skip: no enabled track';
    end if;

    insert into auth.users (id) values (v_partner), (v_l1), (v_l2), (v_l3), (v_l4);
    insert into public.profiles (id, full_name) values
      (v_partner, '240 probe partner'), (v_l1, '240 probe learner one'),
      (v_l2, '240 probe learner two'), (v_l3, '240 probe learner three'),
      (v_l4, '240 probe learner four')
      on conflict (id) do update set full_name = excluded.full_name;
    insert into public.role_memberships (user_id, role, status) values
      (v_partner, 'mentor', 'active'), (v_partner, 'learner', 'active'),
      (v_l1, 'learner', 'active'), (v_l2, 'learner', 'active'),
      (v_l3, 'learner', 'active'), (v_l4, 'learner', 'active')
      on conflict (user_id, role) do update set status = 'active';
    insert into public.mentor_profiles (user_id, verified_title) values (v_partner, '240 probe qualifier');
    insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class)
      values (v_partner, v_track, '240 probe qualifier', 'document');
    insert into public.sessions
      (id, mentor_id, title, vertical_key, price_paise, mode, language,
       scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
    values (v_session, v_partner, '240 probe class', v_track, 10000, 'video', 'en',
            now() + interval '3 days', 60, 'Asia/Kolkata', 1, 10, 'scheduled');
    insert into public.session_participants (session_id, user_id, seat_status)
      values (v_session, v_l1, 'confirmed'), (v_session, v_l2, 'confirmed'),
             (v_session, v_l3, 'confirmed'), (v_session, v_l4, 'confirmed');
    insert into public.partner_call_preferences (user_id, allow_learner_calls) values (v_partner, true);

    update public.feature_flags
       set rollout = 'all', learner_enabled = true, mentor_enabled = true
     where key = 'enableInAppCalls';

    v_stage := 'act';

    -- â”€â”€ The per-callee hour â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    update public.call_settings set callee_hourly_limit = 2 where id = 1;
    foreach v_who in array array[v_l1, v_l2] loop
      perform set_config('request.jwt.claim.sub', v_who::text, true);
      perform set_config('request.jwt.claims', json_build_object('sub', v_who::text, 'role', 'authenticated')::text, true);
      v_res := public.start_in_app_call(v_session, null);
      if v_res->'call'->>'status' <> 'requested' then
        raise exception '240: learner % should have rung the partner - got %', v_who, v_res;
      end if;
      v_call := (v_res->'call'->>'id')::uuid;
      perform public.end_in_app_call(v_call, 'hangup');
    end loop;

    perform set_config('request.jwt.claim.sub', v_l3::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_l3::text, 'role', 'authenticated')::text, true);
    begin
      perform public.start_in_app_call(v_session, null);
      raise exception '240: a third account rang a partner already at the per-callee limit';
    exception when others then
      if sqlerrm not like 'RATE_LIMITED: in_app_call=callee_limit%' then raise; end if;
    end;

    -- The limit is the CALLEE's: the partner may still ring that learner.
    perform set_config('request.jwt.claim.sub', v_partner::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_partner::text, 'role', 'authenticated')::text, true);
    v_res := public.start_in_app_call(v_session, v_l3);
    if v_res->'call'->>'status' <> 'requested' then
      raise exception '240: the per-callee limit must not stop the partner ringing a learner - got %', v_res;
    end if;
    perform public.end_in_app_call((v_res->'call'->>'id')::uuid, 'hangup');

    update public.call_settings set callee_hourly_limit = 10 where id = 1;

    -- â”€â”€ A report keeps the pair apart â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    insert into public.safety_reports (reporter_id, reported_id, session_id, category, detail)
    values (v_l4, v_partner, v_session, 'harassment', '240 probe: an open report between the two people')
    returning id into v_report;

    perform set_config('request.jwt.claim.sub', v_l4::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_l4::text, 'role', 'authenticated')::text, true);
    begin
      perform public.start_in_app_call(v_session, null);
      raise exception '240: a learner with an open report against the partner could ring them';
    exception when others then
      if sqlerrm not like 'FORBIDDEN: in_app_call=unavailable%' then raise; end if;
    end;
    v_res := public.in_app_call_targets(v_session);
    if (v_res->'targets'->0->>'callable')::boolean is not false
       or v_res->'targets'->0->>'reason' <> 'unavailable' then
      raise exception '240: the reporter should see the partner as unavailable - got %', v_res;
    end if;

    perform set_config('request.jwt.claim.sub', v_partner::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_partner::text, 'role', 'authenticated')::text, true);
    begin
      perform public.start_in_app_call(v_session, v_l4);
      raise exception '240: the reported partner could ring the learner who reported them';
    exception when others then
      if sqlerrm not like 'FORBIDDEN: in_app_call=unavailable%' then raise; end if;
    end;
    if exists (select 1 from json_array_elements(public.in_app_call_targets(v_session)->'targets') t
                where (t->>'userId')::uuid = v_l4) then
      raise exception '240: the reported partner was still offered the reporter as a call target';
    end if;

    -- Dismissed: reviewed and not upheld, so it no longer keeps them apart.
    update public.safety_reports set status = 'dismissed', resolution = '240 probe', resolved_at = now()
     where id = v_report;
    perform set_config('request.jwt.claim.sub', v_l4::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_l4::text, 'role', 'authenticated')::text, true);
    v_res := public.start_in_app_call(v_session, null);
    if v_res->'call'->>'status' <> 'requested' then
      raise exception '240: a dismissed report should no longer refuse the call - got %', v_res;
    end if;

    raise exception 'in-app-call-240-rollback';
  exception when others then
    if sqlerrm like 'in-app-call-240-rollback%' then
      raise notice '240: three accounts against one callee hit callee_limit; an open report refused the pair both ways and a dismissed one did not - rolled back';
    elsif sqlerrm like 'in-app-call-240-skip%' then
      raise notice '240: behaviour probe SKIPPED - %', sqlerrm;
    elsif v_stage = 'arrange' then
      raise notice '240: behaviour probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    elsif sqlerrm like '240:%' then
      raise;
    else
      raise exception '240: the edited call functions are not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
end $$;

do $$
begin
  if exists (
       select f.rollout, f.enabled, f.learner_enabled, f.mentor_enabled, f.anonymous_enabled
         from public.feature_flags f where f.key = 'enableInAppCalls'
       except
       select b.rollout, b.enabled, b.learner_enabled, b.mentor_enabled, b.anonymous_enabled
         from m240_flag_before b) then
    raise exception '240: the probe did not roll back - enableInAppCalls is not as it was';
  end if;
  if (select cs.callee_hourly_limit from public.call_settings cs where cs.id = 1) is distinct from 10 then
    raise exception '240: the probe left call_settings changed';
  end if;
  if exists (select 1 from public.profiles p where p.full_name like '240 probe %')
     or exists (select 1 from public.safety_reports r where r.detail like '240 probe:%') then
    raise exception '240: the probe left rows behind - the rollback did not take';
  end if;
end $$;

drop table m240_flag_before;
