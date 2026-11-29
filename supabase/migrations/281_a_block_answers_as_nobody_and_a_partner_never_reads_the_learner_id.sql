-- ═══════════════════════════════════════════════════════════════════════
--  281 — A BLOCK ANSWERS AS NOBODY EVERYWHERE, AND A PARTNER NEVER READS
--        THE LEARNER'S ID
-- ═══════════════════════════════════════════════════════════════════════
--
--  Three small privacy leaks, each closed in place.
--
--  ── 1. A PARTNER COULD READ THE LEARNER'S PROFILE ID (ledger 208) ──────
--
--     `send_partner_learning_invite` (103) stores `learner_id`, and
--     `partner_learning_invites_party_read` (103:33) let the inviting partner
--     SELECT the row, learner_id included — the permanent id 109 deliberately
--     took out of the partner feed (the partner names a learner only by an
--     opaque search signal).
--
--     Every read path, checked by grep (src/, scripts/, tests/, migrations):
--       · learner: my_partner_learning_invites (definer, learner_id = caller)
--         and respond_partner_learning_invite (definer). Unchanged.
--       · partner: NONE in the app. Nothing in src/ reads the table as the
--         partner; the only partner read was the raw table over PostgREST.
--       · platform: expire_partner_learning_invites (service_role) and the
--         definer send. Neither reads through RLS. No staff policy exists.
--     Fix: the select policy keeps the learner's own rows only, and the
--     partner's legitimate read (what they sent, and what became of it) is
--     `my_sent_partner_learning_invites()`, a definer that never returns
--     learner_id — the invite id is its stable key. 277's pattern.
--
--  ── 2. FOUR DOORS STILL SAID "BLOCKED" (276 left them out) ─────────────
--
--     Each now answers a blocked pair, either way, EXACTLY what it already
--     answers for a target that does not exist, at the point it answers it:
--
--       express_learning_circle_interest (066)  CIRCLE_PROFILE_REQUIRED — a
--                    peer id naming nobody has no enabled circle profile; the
--                    block check already sat right after that check.
--       accept_offline_consulting_request (076) NOT_FOUND — the block check
--                    moves up to the request lookup, so a blocked pair is no
--                    longer told CONFLICT / FORBIDDEN either.
--       invite_offline_consulting_learner (076) NOT_FOUND — moves up to the
--                    username lookup, ahead of CONFLICT and ROLE_NOT_HELD.
--       send_partner_learning_invite      (103) NOT_FOUND — moves up to the
--                    search-signal lookup, ahead of LEARNER_NOT_OPEN_TO_INVITES.
--
--     A caller with no block sees the same refusals in the same order, the
--     same success value and the same audit row: the moved check is false
--     unless a block row exists.
--
--  ── 3. /api/people/lookup RESOLVED A BLOCKED PERSON ───────────────────
--
--     The route (and the cohort, cohort-admin, institution-mentor and
--     institution-admin routes) resolve a username through
--     `find_profile_by_username` (037). It now resolves nobody for a person
--     blocked either way by the caller, so each route answers exactly its
--     "No account with that username." With no session (service_role)
--     auth.uid() is NULL, is_blocked_between is false, nothing changes.
--
--  Every function edit is anchored (276's helper: the anchor must occur
--  exactly once and the stored body must then be exactly the old body plus
--  the edit), carries a `-- 281` marker, and is skipped where the marker is
--  present, so the file is safe to re-run. `create or replace` keeps grants.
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
    raise exception '281: the anchor "%" occurs % times in %, not once', left(p_old, 70), v_count, p_fn;
  end if;
  execute replace(pg_get_functiondef(v_oid), p_old, p_new);
  if (select p.prosrc from pg_proc p where p.oid = v_oid) is distinct from replace(v_src, p_old, p_new) then
    raise exception '281: % is not exactly its old body plus the edit', p_fn;
  end if;
end;
$f$;

-- $$-quoted: verify:migrations reads the '--' in the literal as a comment otherwise.
create or replace function pg_temp.has_marker281(p_fn text)
returns boolean
language sql
as $$
  select position('-- 281' in (select p.prosrc from pg_proc p
                                where p.proname = p_fn and p.pronamespace = 'public'::regnamespace)) > 0;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  1. the partner reads their sent invites without the learner's id
-- ═══════════════════════════════════════════════════════════════════════
drop policy if exists partner_learning_invites_party_read on public.partner_learning_invites;
drop policy if exists partner_learning_invites_learner_read on public.partner_learning_invites;
create policy partner_learning_invites_learner_read on public.partner_learning_invites
  for select using (learner_id = auth.uid());

-- What the inviting partner may know: their invite, its class and its fate.
-- Never learner_id; the invite id is the key.
create or replace function public.my_sent_partner_learning_invites()
returns table(id uuid, session_id uuid, session_title text, status text, match_score smallint,
              message text, created_at timestamptz, expires_at timestamptz, responded_at timestamptz)
language sql stable security definer set search_path = public as $$
  select i.id, i.session_id, s.title, i.status, i.match_score, i.message, i.created_at, i.expires_at, i.responded_at
    from public.partner_learning_invites i
    join public.sessions s on s.id = i.session_id
   where i.mentor_id = auth.uid()
   order by i.created_at desc
   limit 50;
$$;

-- On Supabase `revoke ... from public` leaves the default grant to anon (225).
revoke all on function public.my_sent_partner_learning_invites() from public;
revoke all on function public.my_sent_partner_learning_invites() from anon;
grant execute on function public.my_sent_partner_learning_invites() to authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════
--  2. four doors answer a block as they answer nobody
--  3. a username names nobody to a person blocked either way
-- ═══════════════════════════════════════════════════════════════════════
do $$
begin
  if not pg_temp.has_marker281('express_learning_circle_interest') then
    perform pg_temp.anchored_edit('express_learning_circle_interest',
$a$if public.is_blocked_between(v_uid,p_peer_id) then raise exception 'BLOCKED'; end if;$a$,
$a$-- 281: a block, either way, answers exactly as a peer id naming nobody: no circle profile (276's rule).
  if public.is_blocked_between(v_uid,p_peer_id) then raise exception 'CIRCLE_PROFILE_REQUIRED'; end if;$a$);
  end if;

  if not pg_temp.has_marker281('accept_offline_consulting_request') then
    perform pg_temp.anchored_edit('accept_offline_consulting_request',
$a$if public.is_blocked_between(v_uid,v_row.requester_id) then raise exception 'BLOCKED'; end if;$a$,
$a$-- 281: the block is refused at the lookup above, as a request that does not exist.$a$);
    perform pg_temp.anchored_edit('accept_offline_consulting_request',
$a$if not found then raise exception 'NOT_FOUND'; end if;$a$,
$a$if not found then raise exception 'NOT_FOUND'; end if;
  -- 281: a block, either way, answers exactly as a request that does not exist (276's rule).
  if public.is_blocked_between(v_uid,v_row.requester_id) then raise exception 'NOT_FOUND'; end if;$a$);
  end if;

  if not pg_temp.has_marker281('invite_offline_consulting_learner') then
    perform pg_temp.anchored_edit('invite_offline_consulting_learner',
$a$if public.is_blocked_between(v_uid,v_target) then raise exception 'BLOCKED'; end if;$a$,
$a$-- 281: the block is refused at the lookup above, as a username naming nobody.$a$);
    perform pg_temp.anchored_edit('invite_offline_consulting_learner',
$a$if v_target is null then raise exception 'NOT_FOUND'; end if;$a$,
$a$if v_target is null then raise exception 'NOT_FOUND'; end if;
  -- 281: a block, either way, answers exactly as a username naming nobody (276's rule).
  if public.is_blocked_between(v_uid,v_target) then raise exception 'NOT_FOUND'; end if;$a$);
  end if;

  if not pg_temp.has_marker281('send_partner_learning_invite') then
    perform pg_temp.anchored_edit('send_partner_learning_invite',
$a$if exists(select 1 from public.user_blocks b where (b.blocker_id=v_uid and b.blocked_id=v_learner_id) or (b.blocker_id=v_learner_id and b.blocked_id=v_uid)) then raise exception 'BLOCKED'; end if;$a$,
$a$-- 281: the block is refused at the signal lookup above, as a signal that does not exist.$a$);
    perform pg_temp.anchored_edit('send_partner_learning_invite',
$a$if v_learner_id is null then raise exception 'NOT_FOUND'; end if;$a$,
$a$if v_learner_id is null then raise exception 'NOT_FOUND'; end if;
 -- 281: a block, either way, answers exactly as a search signal that does not exist (276's rule).
 if public.is_blocked_between(v_uid,v_learner_id) then raise exception 'NOT_FOUND'; end if;$a$);
  end if;

  if not pg_temp.has_marker281('find_profile_by_username') then
    perform pg_temp.anchored_edit('find_profile_by_username',
$a$where lower(username) = lower(trim(p_username))$a$,
$a$where lower(username) = lower(trim(p_username))
     -- 281: a person blocked either way by the caller is nobody by that username (276's rule).
     and not public.is_blocked_between(auth.uid(), id)$a$);
  end if;
end $$;

-- ── PROOF · every change is in force; a blocked pair is nobody; rolled back ─
do $proof$
declare
  v_fn      text;
  v_src     text;
  v_qual    text;
  v_a       uuid := gen_random_uuid();
  v_b       uuid := gen_random_uuid();
  v_c       uuid := gen_random_uuid();
  v_tag     text := substr(md5(random()::text), 1, 10);
  v_track   text;
  v_class   uuid := gen_random_uuid();
  v_invite  uuid;
  v_n       int;
  v_stage   text := 'structure';
begin
  -- the four doors: marker present, no BLOCKED answer left
  foreach v_fn in array array['express_learning_circle_interest', 'accept_offline_consulting_request',
                              'invite_offline_consulting_learner', 'send_partner_learning_invite',
                              'find_profile_by_username'] loop
    select p.prosrc into v_src from pg_proc p
     where p.proname = v_fn and p.pronamespace = 'public'::regnamespace;
    if not pg_temp.has_marker281(v_fn) then
      raise exception '281: % does not carry the 281 rule', v_fn;
    end if;
    if position('''BLOCKED''' in v_src) > 0 then
      raise exception '281: % still answers BLOCKED, which tells the caller they were blocked', v_fn;
    end if;
  end loop;
  if position('is_blocked_between' in (select p.prosrc from pg_proc p where p.proname = 'find_profile_by_username'
                                         and p.pronamespace = 'public'::regnamespace)) = 0 then
    raise exception '281: find_profile_by_username does not consult the block';
  end if;

  -- no select policy on partner_learning_invites admits the partner
  select string_agg(policyname || ': ' || coalesce(qual, ''), '; ') into v_qual from pg_policies
   where schemaname = 'public' and tablename = 'partner_learning_invites'
     and cmd in ('SELECT', 'ALL') and coalesce(qual, '') ~ 'mentor_id';
  if v_qual is not null then
    raise exception '281: a policy still lets the partner read partner_learning_invites (%)', v_qual;
  end if;
  if exists (select 1 from pg_proc p where p.proname = 'my_sent_partner_learning_invites'
                and p.pronamespace = 'public'::regnamespace and 'learner_id' = any(coalesce(p.proargnames, '{}'))) then
    raise exception '281: my_sent_partner_learning_invites returns learner_id';
  end if;
  if has_function_privilege('anon', 'public.my_sent_partner_learning_invites()', 'execute')
     or not has_function_privilege('authenticated', 'public.my_sent_partner_learning_invites()', 'execute') then
    raise exception '281: my_sent_partner_learning_invites is callable by anon, or not by a signed-in caller';
  end if;

  begin
    v_stage := 'arrange';
    select v.key into v_track from public.verticals v where v.enabled and v.key <> 'general' order by v.key limit 1;
    if v_track is null then raise exception 'blocks-281-probe-skip: no enabled track'; end if;
    insert into auth.users (id) values (v_a), (v_b), (v_c);
    insert into public.profiles (id, full_name, username) values
      (v_a, '281 caller',               'p281a' || v_tag),
      (v_b, '281 blocked by the caller','p281b' || v_tag),
      (v_c, '281 no block',             'p281c' || v_tag)
      on conflict (id) do update set full_name = excluded.full_name, username = excluded.username;
    insert into public.user_blocks (blocker_id, blocked_id, reason) values (v_a, v_b, '281 probe');
    insert into public.sessions
      (id, mentor_id, title, vertical_key, price_paise, mode, language,
       scheduled_at, duration_minutes, timezone, floor_learners, capacity, status, experience_type)
    values (v_class, v_a, '281 probe class', v_track, 10000, 'video', 'en',
            now() + interval '10 days', 60, 'Asia/Kolkata', 1, 10, 'scheduled', 'class');
    insert into public.partner_learning_invites (mentor_id, learner_id, session_id, match_score)
      values (v_a, v_c, v_class, 85) returning id into v_invite;

    v_stage := 'act';
    -- the caller: the blocked person is nobody, the unblocked one resolves
    perform set_config('request.jwt.claim.sub', v_a::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
    if exists (select 1 from public.find_profile_by_username('p281b' || v_tag)) then
      raise exception '281: find_profile_by_username resolved a person the caller blocked';
    end if;
    if (select user_id from public.find_profile_by_username('P281C' || v_tag)) is distinct from v_c then
      raise exception '281: find_profile_by_username no longer resolves an unblocked person';
    end if;
    -- the partner's projection: their invite, by its id
    select count(*) into v_n from public.my_sent_partner_learning_invites() s where s.id = v_invite;
    if v_n <> 1 then raise exception '281: the partner does not see their sent invite (% rows)', v_n; end if;

    -- the blocked person, the other way round
    perform set_config('request.jwt.claim.sub', v_b::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
    if exists (select 1 from public.find_profile_by_username('p281a' || v_tag)) then
      raise exception '281: find_profile_by_username resolved a person who blocked the caller';
    end if;

    -- the learner still reads their invite; the projection shows them nothing they did not send
    perform set_config('request.jwt.claim.sub', v_c::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_c, 'role', 'authenticated')::text, true);
    if not exists (select 1 from public.my_partner_learning_invites() m where m.id = v_invite) then
      raise exception '281: the learner no longer sees the invite addressed to them';
    end if;
    if exists (select 1 from public.my_sent_partner_learning_invites()) then
      raise exception '281: the projection shows a learner invites they did not send';
    end if;

    -- no session at all: unchanged
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);
    if (select user_id from public.find_profile_by_username('p281b' || v_tag)) is distinct from v_b then
      raise exception '281: with no session, find_profile_by_username changed';
    end if;

    raise exception 'blocks-281-probe-rollback';
  exception when others then
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);
    if sqlerrm like 'blocks-281-probe-rollback%' then
      raise notice '281: four doors answer a block as nobody; a blocked username resolves nobody; the partner reads invites without learner_id - rolled back';
    elsif sqlerrm like 'blocks-281-probe-skip%' then
      raise notice '281: behaviour probe SKIPPED - %', sqlerrm;
    elsif v_stage = 'arrange' then
      raise notice '281: behaviour probe SKIPPED - could not arrange (%)', sqlerrm;
    elsif sqlerrm like '281:%' then
      raise;
    else
      raise exception '281: the probe failed at %: % (%)', v_stage, sqlerrm, sqlstate;
    end if;
  end;
end $proof$;
