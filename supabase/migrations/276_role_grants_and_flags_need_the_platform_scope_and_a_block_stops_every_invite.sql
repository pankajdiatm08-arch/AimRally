-- ═══════════════════════════════════════════════════════════════════════
--  276 — ROLE GRANTS AND FLAG TOGGLES NEED THE PLATFORM SCOPE, AND A BLOCK
--        STOPS EVERY NAMED INVITE
-- ═══════════════════════════════════════════════════════════════════════
--
--  Two families of the gaps 272 closed one instance of.
--
--  ── A. THREE PLATFORM DOORS ASKED "ADMIN", NOT THE SCOPE 023 GIVES THEM ─
--
--     023 lists `platform` as "feature flags, verticals, and granting the
--     admin role itself", and moved admin_set_scopes / admin_set_policy_override
--     to require_scope('platform'). These three were never moved:
--
--         admin_grant_role   (007:76)   — adds ANY role, admin included
--         admin_revoke_role  (007:124)
--         admin_set_flag     (007:161)  — p_scope 'flag' AND 'vertical':
--                                         023 puts both under platform
--
--     So a verification-only (or finance-only) admin could, at the database,
--     grant a role, revoke one, switch any flag or open a dormant track.
--     None is redefined after 007 (checked by grep; no anchored edit targets
--     them). Each gets exactly one added line, in place:
--
--         perform public.require_scope('platform');
--
--     right after its untouched `is_admin()` check, so a non-admin is still
--     told FORBIDDEN word for word — 272's pattern.
--
--     WHO ELSE CALLS THEM, AND WHY NOTHING ELSE CHANGES:
--       · service_role / no session: `is_admin()` is `has_role('admin')` on
--         `auth.uid()`, which is NULL there, so these three have ALWAYS
--         answered FORBIDDEN to the platform acting alone. Unchanged (proved
--         below). bootstrap:admin and the pglite seed never call them — they
--         insert the first admin directly, and `admin_profiles.scopes`
--         defaults to all four (023), so that admin holds `platform`.
--       · the console: /api/admin/flags already guards with
--         requireScope("platform"); /api/admin/roles/grant moves to it too.
--       · every seeded admin (mock-data 0003, the pglite bootstrap admin, the
--         harness admins) holds all four scopes.
--
--  ── B. FIVE NAMED-INVITE DOORS NEVER ASKED ABOUT A BLOCK ───────────────
--
--     272 made a block, either way, stop a pool invite — refused as an
--     ordinary "no such person" so the refusal is no oracle for the block.
--     These five put a named invitation in front of a person and never
--     consulted `is_blocked_between` (017; either direction):
--
--         invite_partner_to_pool     (265)  pool creator → partner
--         invite_to_cohort           (248)  batch admin  → member
--         invite_institution_mentor  (158)  owner        → teacher
--         add_co_mentor              (224)  lead partner → co-partner
--         invite_webinar_presenter   (094)  host         → presenter
--
--     Each now answers a blocked pair EXACTLY what it already answers for a
--     person who does not exist, at the point it would answer it:
--
--         invite_partner_to_pool     NOT_FOUND: nobody has that username
--         invite_to_cohort           NOT_FOUND: no such person
--         invite_institution_mentor  VERIFICATION_PENDING: that person is not
--                                    a verified partner   (is_verified_mentor
--                                    is false for an id naming nobody)
--         add_co_mentor              assert_mentor_may_teach_in's refusal for
--                                    an id naming nobody: NOT_VERIFIED_IN_DOMAIN:
--                                    you are not verified in <track>, or
--                                    VERIFICATION_REQUIRED on `general`
--         invite_webinar_presenter   NOT_FOUND: no such person — this one had
--                                    no answer of its own (an id naming nobody
--                                    failed on the foreign key at the insert),
--                                    so the platform's ordinary one, placed
--                                    where that insert is
--
--     Every other caller sees the same refusals in the same order, the same
--     success shape and the same audit rows: the check is one statement,
--     added in place, that is false unless a block row exists.
--
--     NOT CHANGED, deliberately: express_learning_circle_interest (066),
--     accept_offline_consulting_request and invite_offline_consulting_learner
--     (076) and send_partner_learning_invite (103) already refuse a block,
--     but say BLOCKED. Whether they stop revealing it is a product decision.
--
--  All eight edits are anchored (the helper refuses unless the anchor occurs
--  exactly once and the stored body is then exactly the old body plus the
--  edit), carry a `-- 276` marker, and are skipped where the marker is
--  already present, so the file is safe to re-run. `create or replace`
--  keeps every function's grants. Every block below is followed by an
--  in-chain proof that RAISES if the defect were back; each proof ends by
--  raising a sentinel, so its fixtures leave no trace.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function pg_temp.anchored_edit(p_fn text, p_old text, p_new text)
returns void
language plpgsql
as $f$
declare
  v_oid   oid;
  v_src   text;
  v_count int;
begin
  select p.oid into strict v_oid from pg_proc p
   where p.proname = p_fn and p.pronamespace = 'public'::regnamespace;
  select p.prosrc into v_src from pg_proc p where p.oid = v_oid;
  v_count := (length(v_src) - length(replace(v_src, p_old, ''))) / length(p_old);
  if v_count <> 1 then
    raise exception '276: the anchor "%" occurs % times in %, not once', left(p_old, 70), v_count, p_fn;
  end if;
  execute replace(pg_get_functiondef(v_oid), p_old, p_new);
  if (select p.prosrc from pg_proc p where p.oid = v_oid) is distinct from replace(v_src, p_old, p_new) then
    raise exception '276: % is not exactly its old body plus the edit', p_fn;
  end if;
end;
$f$;

-- What a statement ends in: SUCCEEDED, or the refusal's message. Its own
-- exception block is a subtransaction, so a refused call writes nothing —
-- exactly what a refused request writes.
create or replace function pg_temp.outcome276(p_sql text)
returns text
language plpgsql
as $f$
begin
  execute p_sql;
  return 'SUCCEEDED';
exception when others then
  return sqlerrm;
end;
$f$;

-- $$-quoted, not $f$: verify:migrations counts parentheses outside $$ bodies
-- and reads the '--' in the literal below as the start of a comment.
create or replace function pg_temp.has_marker276(p_fn text)
returns boolean
language sql
as $$
  select position('-- 276' in (select p.prosrc from pg_proc p
                                where p.proname = p_fn and p.pronamespace = 'public'::regnamespace)) > 0;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  A. admin_grant_role, admin_revoke_role, admin_set_flag → PLATFORM
-- ═══════════════════════════════════════════════════════════════════════
do $$
begin
  if not pg_temp.has_marker276('admin_grant_role') then
    perform pg_temp.anchored_edit('admin_grant_role',
$a$if p_reason is null or length(trim(p_reason)) = 0 then$a$,
$a$-- 276: granting a role, the admin role included, is the platform scope's decision (023).
  perform public.require_scope('platform');

  if p_reason is null or length(trim(p_reason)) = 0 then$a$);
  end if;

  if not pg_temp.has_marker276('admin_revoke_role') then
    perform pg_temp.anchored_edit('admin_revoke_role',
$a$if p_reason is null or length(trim(p_reason)) = 0 then$a$,
$a$-- 276: revoking a role is the platform scope's decision, as granting one is (023).
  perform public.require_scope('platform');

  if p_reason is null or length(trim(p_reason)) = 0 then$a$);
  end if;

  if not pg_temp.has_marker276('admin_set_flag') then
    perform pg_temp.anchored_edit('admin_set_flag',
$a$if p_reason is null or length(trim(p_reason)) = 0 then$a$,
$a$-- 276: flags AND verticals (p_scope 'flag' and 'vertical') are both the platform scope's (023).
  perform public.require_scope('platform');

  if p_reason is null or length(trim(p_reason)) = 0 then$a$);
  end if;
end $$;

-- ── PROOF A · the platform scope, and only it, passes all three doors ───
--  A verification-only admin is refused SCOPE_REQUIRED at each; a signed-in
--  learner and the platform with no session are refused FORBIDDEN exactly as
--  before; a platform-only admin flips a flag and a track (to the value each
--  already had) and grants then revokes a role, with the same audit rows.
do $$
declare
  v_g      uuid := gen_random_uuid();
  v_plat   uuid := gen_random_uuid();
  v_verif  uuid := gen_random_uuid();
  v_learn  uuid := gen_random_uuid();
  v_target uuid := gen_random_uuid();
  v_flag   text;
  v_flag_on boolean;
  v_vert   text;
  v_vert_on boolean;
  v_stage  text := 'arrange';
  v_got    text;
  v_n      int;
  r        record;
begin
  begin
    select f.key, f.enabled into v_flag, v_flag_on from public.feature_flags f
     where f.rollout = 'none' order by f.key limit 1;
    select v.key, v.enabled into v_vert, v_vert_on from public.verticals v order by v.key limit 1;
    if v_flag is null or v_vert is null then
      raise exception 'scopes-276-probe-skip: no switched-off flag or no track to re-save';
    end if;

    insert into auth.users (id) values (v_g), (v_plat), (v_verif), (v_learn), (v_target);
    insert into public.admin_email_domains (domain, note)
      values ('scopes276-probe.invalid', '276 proof, rolled back') on conflict (domain) do nothing;
    insert into public.profiles (id, full_name, email, is_internal) values
      (v_g,      '276 granter',            'granter@scopes276-probe.invalid',  true),
      (v_plat,   '276 platform admin',     'platform@scopes276-probe.invalid', true),
      (v_verif,  '276 verification admin', 'verif@scopes276-probe.invalid',    true),
      (v_learn,  '276 learner',            null,                               false),
      (v_target, '276 target',             null,                               false)
      on conflict (id) do update
        set full_name = excluded.full_name, email = excluded.email, is_internal = excluded.is_internal;
    insert into public.role_memberships (user_id, role, status, granted_by) values
      (v_plat, 'admin', 'active', v_g), (v_verif, 'admin', 'active', v_g)
      on conflict (user_id, role) do update set status = 'active', granted_by = excluded.granted_by;
    insert into public.role_memberships (user_id, role, status) values
      (v_learn, 'learner', 'active'), (v_target, 'learner', 'active')
      on conflict (user_id, role) do nothing;
    insert into public.admin_profiles (user_id, granted_by, scopes) values
      (v_plat, v_g, array['platform']::text[]), (v_verif, v_g, array['verification']::text[])
      on conflict (user_id) do update set scopes = excluded.scopes, granted_by = excluded.granted_by;

    v_stage := 'act';
    for r in
      select * from (values
        (1,  v_verif, format('select public.admin_grant_role(%L, %L, %L)', v_target, 'mentor', '276 probe grant'),
             'SCOPE_REQUIRED: this action needs the platform scope'),
        (2,  v_verif, format('select public.admin_revoke_role(%L, %L, %L)', v_target, 'learner', '276 probe revoke'),
             'SCOPE_REQUIRED: this action needs the platform scope'),
        (3,  v_verif, format('select public.admin_set_flag(%L, %L, %L, %L)', 'flag', v_flag, v_flag_on, '276 probe flag'),
             'SCOPE_REQUIRED: this action needs the platform scope'),
        (4,  v_verif, format('select public.admin_set_flag(%L, %L, %L, %L)', 'vertical', v_vert, v_vert_on, '276 probe track'),
             'SCOPE_REQUIRED: this action needs the platform scope'),
        (5,  v_learn, format('select public.admin_grant_role(%L, %L, %L)', v_target, 'mentor', '276 probe grant'), 'FORBIDDEN'),
        (6,  v_learn, format('select public.admin_revoke_role(%L, %L, %L)', v_target, 'learner', '276 probe revoke'), 'FORBIDDEN'),
        (7,  v_learn, format('select public.admin_set_flag(%L, %L, %L, %L)', 'flag', v_flag, v_flag_on, '276 probe flag'), 'FORBIDDEN'),
        (8,  v_learn, format('select public.admin_set_flag(%L, %L, %L, %L)', 'vertical', v_vert, v_vert_on, '276 probe track'), 'FORBIDDEN'),
        (9,  null::uuid, format('select public.admin_grant_role(%L, %L, %L)', v_target, 'mentor', '276 probe grant'), 'FORBIDDEN'),
        (10, null::uuid, format('select public.admin_revoke_role(%L, %L, %L)', v_target, 'learner', '276 probe revoke'), 'FORBIDDEN'),
        (11, null::uuid, format('select public.admin_set_flag(%L, %L, %L, %L)', 'flag', v_flag, v_flag_on, '276 probe flag'), 'FORBIDDEN'),
        (12, null::uuid, format('select public.admin_set_flag(%L, %L, %L, %L)', 'vertical', v_vert, v_vert_on, '276 probe track'), 'FORBIDDEN'),
        (13, v_plat,  format('select public.admin_set_flag(%L, %L, %L, %L)', 'flag', v_flag, v_flag_on, '276 probe flag'), 'SUCCEEDED'),
        (14, v_plat,  format('select public.admin_set_flag(%L, %L, %L, %L)', 'vertical', v_vert, v_vert_on, '276 probe track'), 'SUCCEEDED'),
        (15, v_plat,  format('select public.admin_grant_role(%L, %L, %L)', v_target, 'mentor', '276 probe grant'), 'SUCCEEDED'),
        (16, v_plat,  format('select public.admin_revoke_role(%L, %L, %L)', v_target, 'mentor', '276 probe revoke'), 'SUCCEEDED')
      ) t(n, who, stmt, expect)
      order by n
    loop
      if r.who is null then
        perform set_config('request.jwt.claim.sub', '', true);
        perform set_config('request.jwt.claims', '', true);
      else
        perform set_config('request.jwt.claim.sub', r.who::text, true);
        perform set_config('request.jwt.claims', json_build_object('sub', r.who, 'role', 'authenticated')::text, true);
      end if;
      v_got := pg_temp.outcome276(r.stmt);
      if v_got is distinct from r.expect then
        raise exception '276: "%" answered "%", not "%"', r.stmt, v_got, r.expect;
      end if;
    end loop;
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);

    -- The refusals wrote nothing; the platform admin's four acts are on the record.
    if exists (select 1 from public.audit_log where actor_id in (v_verif, v_learn)) then
      raise exception '276: a refused call wrote an audit row';
    end if;
    select count(*) into v_n from public.audit_log
     where actor_id = v_plat and action in ('flag.toggled', 'vertical.toggled', 'role.granted', 'role.revoked');
    if v_n <> 4 then
      raise exception '276: the platform admin''s four acts wrote % audit rows, not 4', v_n;
    end if;
    if (select status from public.role_memberships where user_id = v_target and role = 'mentor') is distinct from 'revoked' then
      raise exception '276: the platform admin''s grant and revoke did not land';
    end if;
    if (select status from public.role_memberships where user_id = v_target and role = 'learner') is distinct from 'active' then
      raise exception '276: a refused revoke still moved the learner membership';
    end if;

    raise exception 'scopes-276-probe-rollback';
  exception when others then
    if sqlerrm like 'scopes-276-probe-rollback%' then
      raise notice '276: grant, revoke and both flag doors refuse a verification-only admin (SCOPE_REQUIRED) and pass a platform admin; FORBIDDEN unchanged - rolled back';
    elsif sqlerrm like 'scopes-276-probe-skip%' then
      raise notice '276: scope probe SKIPPED - %', sqlerrm;
    elsif v_stage = 'arrange' then
      raise notice '276: scope probe SKIPPED - could not arrange scoped admins (%)', sqlerrm;
    elsif sqlerrm like '276:%' then
      raise;
    else
      raise exception '276: the scope probe failed at %: % (%)', v_stage, sqlerrm, sqlstate;
    end if;
  end;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  B. A block, either way, refuses five named invites — as "no such person"
-- ═══════════════════════════════════════════════════════════════════════
do $$
begin
  if not pg_temp.has_marker276('invite_partner_to_pool') then
    perform pg_temp.anchored_edit('invite_partner_to_pool',
$a$v_partner := v_matches[1];$a$,
$a$v_partner := v_matches[1];
  -- 276: a block, either way, answers exactly as a username that names nobody (272's rule).
  if public.is_blocked_between(v_uid, v_partner) then raise exception 'NOT_FOUND: nobody has that username'; end if;$a$);
  end if;

  if not pg_temp.has_marker276('invite_to_cohort') then
    perform pg_temp.anchored_edit('invite_to_cohort',
$a$select * into v_existing from public.cohort_members$a$,
$a$-- 276: a block, either way, answers exactly as a person who does not exist (272's rule).
  if public.is_blocked_between(v_uid, p_user_id) then raise exception 'NOT_FOUND: no such person'; end if;

  select * into v_existing from public.cohort_members$a$);
  end if;

  if not pg_temp.has_marker276('invite_institution_mentor') then
    perform pg_temp.anchored_edit('invite_institution_mentor',
$a$if not public.is_verified_mentor(p_user_id) then$a$,
$a$-- 276: a block, either way, answers exactly as an id that names nobody, for whom the check below is false.
  if public.is_blocked_between(v_uid, p_user_id) then
    raise exception 'VERIFICATION_PENDING: that person is not a verified partner';
  end if;
  if not public.is_verified_mentor(p_user_id) then$a$);
  end if;

  if not pg_temp.has_marker276('add_co_mentor') then
    perform pg_temp.anchored_edit('add_co_mentor',
$a$perform public.assert_mentor_may_teach_in(p_mentor_id, v_session.vertical_key);$a$,
$a$-- 276: a block, either way, answers exactly as an id that names nobody: the refusal the
  -- call below raises for a person with no membership and no credential.
  if public.is_blocked_between(v_uid, p_mentor_id) then
    if v_session.vertical_key = 'general' then raise exception 'VERIFICATION_REQUIRED'; end if;
    raise exception 'NOT_VERIFIED_IN_DOMAIN: you are not verified in %', v_session.vertical_key;
  end if;
  perform public.assert_mentor_may_teach_in(p_mentor_id, v_session.vertical_key);$a$);
  end if;

  if not pg_temp.has_marker276('invite_webinar_presenter') then
    perform pg_temp.anchored_edit('invite_webinar_presenter',
$a$if v_count>=coalesce(v_limit,3) then raise exception 'CAPACITY_REACHED'; end if;$a$,
$a$if v_count>=coalesce(v_limit,3) then raise exception 'CAPACITY_REACHED'; end if;
 -- 276: a block, either way, is refused as the platform's ordinary "no such person", where an id naming nobody fails (the insert).
 if public.is_blocked_between(auth.uid(),p_user_id) then raise exception 'NOT_FOUND: no such person'; end if;$a$);
  end if;
end $$;

-- Every door edited above carries its marker (and so its rule).
do $$
declare
  v_fn text;
  v_missing text[] := '{}';
begin
  foreach v_fn in array array['admin_grant_role', 'admin_revoke_role', 'admin_set_flag',
                              'invite_partner_to_pool', 'invite_to_cohort', 'invite_institution_mentor',
                              'add_co_mentor', 'invite_webinar_presenter'] loop
    if not pg_temp.has_marker276(v_fn) then v_missing := v_missing || v_fn; end if;
  end loop;
  if cardinality(v_missing) > 0 then
    raise exception '276: these doors do not carry the 276 rule: %', v_missing;
  end if;
  -- 248's roster rule on the seat doors is not this migration's to touch: still there.
  foreach v_fn in array array['create_payment_order', 'create_seat_order', 'join_waitlist',
                              'claim_waitlist_seat', 'offer_next_waitlist_seat', 'admit_to_session'] loop
    if position('-- 248' in (select p.prosrc from pg_proc p
                              where p.proname = v_fn and p.pronamespace = 'public'::regnamespace)) = 0 then
      raise exception '276: % lost its 248 roster rule', v_fn;
    end if;
  end loop;
end $$;

-- ── PROOF B · blocked either way: the answer for nobody; not blocked: invited ─
--  One inviter, who is a pool creator, a centre owner and a lead partner at
--  once; one partner they blocked, one who blocked them, one with no block.
--  All three are verified in the track, so the ONLY difference between the
--  refused two and the invited one is the block.
do $$
declare
  v_owner   uuid := gen_random_uuid();
  v_t1      uuid := gen_random_uuid();
  v_t2      uuid := gen_random_uuid();
  v_ok      uuid := gen_random_uuid();
  v_tag     text := substr(md5(random()::text), 1, 10);
  v_track   text;
  v_pool    uuid;
  v_inst    uuid;
  v_cohort  uuid;
  v_class   uuid := gen_random_uuid();
  v_webinar uuid := gen_random_uuid();
  v_stage   text := 'arrange';
  v_a       text;
  v_b       text;
  v_c       text;
  v_nobody  text;
  r         record;
begin
  begin
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);

    select v.key into v_track from public.verticals v
     where v.enabled and v.key <> 'general' order by v.key limit 1;
    if v_track is null then raise exception 'blocks-276-probe-skip: no enabled track'; end if;
    if not exists (select 1 from public.feature_flags where key = 'enablePoolPartnerChoice') then
      raise exception 'blocks-276-probe-skip: enablePoolPartnerChoice is not defined';
    end if;

    insert into auth.users (id) values (v_owner), (v_t1), (v_t2), (v_ok);
    insert into public.profiles (id, full_name, username) values
      (v_owner, '276 inviter',                'p276o' || v_tag),
      (v_t1,    '276 blocked by the inviter', 'p276a' || v_tag),
      (v_t2,    '276 has blocked the inviter','p276b' || v_tag),
      (v_ok,    '276 no block',               'p276c' || v_tag)
      on conflict (id) do update set full_name = excluded.full_name, username = excluded.username;
    insert into public.role_memberships (user_id, role, status) values
      (v_owner, 'mentor', 'active'), (v_t1, 'mentor', 'active'), (v_t2, 'mentor', 'active'), (v_ok, 'mentor', 'active')
      on conflict (user_id, role) do update set status = 'active';
    -- `do nothing`: a verified title is written once (011).
    insert into public.mentor_profiles (user_id, verified_title) values
      (v_owner, '276 probe qualifier'), (v_t1, '276 probe qualifier'),
      (v_t2, '276 probe qualifier'), (v_ok, '276 probe qualifier')
      on conflict (user_id) do nothing;
    insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class) values
      (v_owner, v_track, '276 probe qualifier', 'document'), (v_t1, v_track, '276 probe qualifier', 'document'),
      (v_t2, v_track, '276 probe qualifier', 'document'), (v_ok, v_track, '276 probe qualifier', 'document');

    insert into public.user_blocks (blocker_id, blocked_id, reason) values
      (v_owner, v_t1, '276 probe'), (v_t2, v_owner, '276 probe');

    -- the pool: 265's creator-chooses rule must be on for its invite door to open
    update public.feature_flags set rollout = 'all' where key = 'enablePoolPartnerChoice';
    insert into public.campaigns (originator_id, title, vertical_key, per_learner_paise, viability_paise,
                                  floor_learners, status, expires_at)
      values (v_owner, '276 probe pool', v_track, 10000, 10000, 1, 'open_to_mentors', now() + interval '30 days')
      returning id into v_pool;
    insert into public.campaign_members (campaign_id, user_id, invite_depth) values (v_pool, v_owner, 0);

    -- the centre and its batch
    insert into public.institutions (name, created_by) values ('276 probe centre', v_owner) returning id into v_inst;
    insert into public.institution_admins (institution_id, user_id, admin_role, granted_by)
      values (v_inst, v_owner, 'owner', v_owner);
    insert into public.cohorts (institution_id, name, vertical_key, created_by)
      values (v_inst, '276 probe batch', v_track, v_owner) returning id into v_cohort;

    -- the lead's class and webinar
    insert into public.sessions
      (id, mentor_id, title, vertical_key, price_paise, mode, language,
       scheduled_at, duration_minutes, timezone, floor_learners, capacity, status, experience_type)
    values
      (v_class, v_owner, '276 probe class', v_track, 10000, 'video', 'en',
       now() + interval '10 days', 60, 'Asia/Kolkata', 1, 10, 'scheduled', 'class'),
      (v_webinar, v_owner, '276 probe webinar', v_track, 0, 'video', 'en',
       now() + interval '11 days', 60, 'Asia/Kolkata', 1, 50, 'scheduled', 'webinar');

    v_stage := 'act';
    perform set_config('request.jwt.claim.sub', v_owner::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);

    for r in
      select * from (values
        (1, 'invite_partner_to_pool',
            format('select public.invite_partner_to_pool(%L, %L)', v_pool, 'p276a' || v_tag),
            format('select public.invite_partner_to_pool(%L, %L)', v_pool, 'p276b' || v_tag),
            format('select public.invite_partner_to_pool(%L, %L)', v_pool, 'nobody276' || v_tag),
            format('select public.invite_partner_to_pool(%L, %L)', v_pool, 'p276c' || v_tag)),
        (2, 'invite_to_cohort',
            format('select public.invite_to_cohort(%L, %L)', v_cohort, v_t1),
            format('select public.invite_to_cohort(%L, %L)', v_cohort, v_t2),
            format('select public.invite_to_cohort(%L, %L)', v_cohort, gen_random_uuid()),
            format('select public.invite_to_cohort(%L, %L)', v_cohort, v_ok)),
        (3, 'invite_institution_mentor',
            format('select public.invite_institution_mentor(%L, %L)', v_inst, v_t1),
            format('select public.invite_institution_mentor(%L, %L)', v_inst, v_t2),
            format('select public.invite_institution_mentor(%L, %L)', v_inst, gen_random_uuid()),
            format('select public.invite_institution_mentor(%L, %L)', v_inst, v_ok)),
        (4, 'add_co_mentor',
            format('select public.add_co_mentor(%L, %L, 2000)', v_class, v_t1),
            format('select public.add_co_mentor(%L, %L, 2000)', v_class, v_t2),
            format('select public.add_co_mentor(%L, %L, 2000)', v_class, gen_random_uuid()),
            format('select public.add_co_mentor(%L, %L, 2000)', v_class, v_ok)),
        (5, 'invite_webinar_presenter',
            format('select public.invite_webinar_presenter(%L, %L)', v_webinar, v_t1),
            format('select public.invite_webinar_presenter(%L, %L)', v_webinar, v_t2),
            null,
            format('select public.invite_webinar_presenter(%L, %L)', v_webinar, v_ok))
      ) t(n, fn, blocked_one, blocker, nobody, fine)
      order by n
    loop
      v_a := pg_temp.outcome276(r.blocked_one);
      v_b := pg_temp.outcome276(r.blocker);
      -- the webinar door had no "no such person" of its own (see the header)
      v_nobody := case when r.nobody is null then 'NOT_FOUND: no such person'
                       else pg_temp.outcome276(r.nobody) end;
      if v_nobody = 'SUCCEEDED' then
        raise exception '276: %: inviting nobody succeeded, so there is no neutral answer to compare with', r.fn;
      end if;
      if v_a is distinct from v_nobody or v_b is distinct from v_nobody then
        raise exception '276: %: a blocked pair was answered "%" / "%", not "%" (the answer for nobody)',
          r.fn, v_a, v_b, v_nobody;
      end if;
      v_c := pg_temp.outcome276(r.fine);
      if v_c <> 'SUCCEEDED' then
        raise exception '276: %: an invite with no block was refused: %', r.fn, v_c;
      end if;
    end loop;
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);

    if exists (select 1 from public.campaign_partner_invites where campaign_id = v_pool and partner_id in (v_t1, v_t2))
       or exists (select 1 from public.cohort_members where cohort_id = v_cohort and user_id in (v_t1, v_t2))
       or exists (select 1 from public.institution_mentors where institution_id = v_inst and user_id in (v_t1, v_t2))
       or exists (select 1 from public.session_co_mentors where session_id = v_class and mentor_id in (v_t1, v_t2))
       or exists (select 1 from public.webinar_presenters where session_id = v_webinar and user_id in (v_t1, v_t2)) then
      raise exception '276: a refused invite across a block left a row behind';
    end if;
    if not (exists (select 1 from public.campaign_partner_invites where campaign_id = v_pool and partner_id = v_ok)
        and exists (select 1 from public.cohort_members where cohort_id = v_cohort and user_id = v_ok and status = 'invited')
        and exists (select 1 from public.institution_mentors where institution_id = v_inst and user_id = v_ok and status = 'invited')
        and exists (select 1 from public.session_co_mentors where session_id = v_class and mentor_id = v_ok)
        and exists (select 1 from public.webinar_presenters where session_id = v_webinar and user_id = v_ok and status = 'invited')) then
      raise exception '276: an invite with no block did not write its row';
    end if;

    raise exception 'blocks-276-probe-rollback';
  exception when others then
    if sqlerrm like 'blocks-276-probe-rollback%' then
      raise notice '276: a block either way refuses all five named invites with the answer for nobody; no block, no change - rolled back';
    elsif sqlerrm like 'blocks-276-probe-skip%' then
      raise notice '276: block probe SKIPPED - %', sqlerrm;
    elsif v_stage = 'arrange' then
      raise notice '276: block probe SKIPPED - could not arrange the inviter (%)', sqlerrm;
    elsif sqlerrm like '276:%' then
      raise;
    else
      raise exception '276: the block probe failed at %: % (%)', v_stage, sqlerrm, sqlstate;
    end if;
  end;
end $$;
