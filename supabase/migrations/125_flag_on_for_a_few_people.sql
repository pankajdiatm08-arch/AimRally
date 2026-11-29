-- ═══════════════════════════════════════════════════════════════════════
--  125 — TURN A FLAG ON FOR ONLY A FEW NAMED PEOPLE
-- ═══════════════════════════════════════════════════════════════════════
--  An admin could already name people and exclude them: master ON, then
--  `admin_set_flag_user_overrides(..., 'set_off')` and those users lose the
--  feature. That half works and is unchanged.
--
--  ⚠️  THE OTHER HALF SILENTLY DID NOTHING.
--
--      Master OFF plus a list of people to turn it ON for resolved to OFF
--      for everybody, because the first branch of the resolver is
--
--          when not f.enabled then false
--
--      which returns before the override is ever read. The admin saved the
--      list, got a 200, saw an audit row and saw the rows in
--      `feature_flag_user_overrides` — and not one user's experience
--      changed. Exactly the shape of the 039 bug, in the layer below it.
--
--  ─────────────────────────────────────────────────────────────────────
--  WHY NOT SIMPLY LET AN OVERRIDE BEAT MASTER-OFF
--  ─────────────────────────────────────────────────────────────────────
--  Because that branch is the kill switch, and it is the only one. A
--  payment bug at 2am is answered by turning `enablePayments` off; if a
--  list of 40 people could survive that, those 40 keep getting charged.
--  Rule 7 is fail closed on flags and payments, so the emergency stop has
--  to keep beating everything.
--
--  One boolean was carrying two different questions. Split them:
--
--      rollout = 'none'    nobody, not even the list. The emergency stop.
--      rollout = 'listed'  ONLY the people on the list.
--      rollout = 'all'     everybody, minus anyone listed as excluded.
--
--  ─────────────────────────────────────────────────────────────────────
--  WHY `enabled` STAYS, AND WHY IT IS FALSE FOR 'listed'
--  ─────────────────────────────────────────────────────────────────────
--  Six functions gate on `feature_flags.enabled` directly rather than
--  through a resolver. If 'listed' left `enabled = true`, every one of
--  those gates would open FOR EVERYONE while the UI showed the feature to
--  five people — a server-side hole hidden behind a client-side list.
--
--  So `enabled` keeps exactly one meaning — "on for everyone" — and a
--  trigger derives it. Anything still reading it raw therefore fails
--  CLOSED under 'listed', which is the safe direction. The five
--  user-facing gates are re-declared below to ask the resolver instead, so
--  a listed user is genuinely let through rather than shown a feature the
--  database then refuses.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.feature_flags
  add column if not exists rollout text not null default 'all';

-- Backfill BEFORE the constraint: every existing flag keeps its behaviour
-- exactly. Nothing becomes 'listed' until somebody chooses it.
update public.feature_flags
   set rollout = case when enabled then 'all' else 'none' end;

alter table public.feature_flags
  drop constraint if exists feature_flags_rollout_check;
alter table public.feature_flags
  add constraint feature_flags_rollout_check
  check (rollout in ('none','listed','all'));

comment on column public.feature_flags.rollout is
  'none = nobody (kill switch, beats the user list). listed = only users with an ON override. all = everyone minus users with an OFF override.';
comment on column public.feature_flags.enabled is
  'DERIVED from rollout, never set directly: true only when rollout = ''all''. Means "on for everyone". Kept because older gates read it, and it must fail closed for them under ''listed''.';

/**
 * `enabled` is derived, in both directions.
 *
 * Writing `enabled` alone still works — an old caller, or `admin_set_flag`
 * before it learned about rollout — and is translated into the equivalent
 * rollout. Writing `rollout` is authoritative. This is what makes the two
 * columns incapable of disagreeing, which is the failure mode that would
 * reintroduce the hole this migration exists to close.
 */
create or replace function public.sync_flag_rollout()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.rollout is distinct from old.rollout then
    -- rollout was chosen explicitly; it wins.
    new.enabled := (new.rollout = 'all');
  elsif tg_op = 'UPDATE' and new.enabled is distinct from old.enabled then
    -- Only `enabled` moved: an old-style caller. Translate it, but do NOT
    -- clobber 'listed' into 'none' when somebody merely re-saved false —
    -- a listed flag already has enabled = false.
    new.rollout := case when new.enabled then 'all'
                        when new.rollout = 'listed' then 'listed'
                        else 'none' end;
    new.enabled := (new.rollout = 'all');
  else
    new.enabled := (new.rollout = 'all');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_sync_flag_rollout on public.feature_flags;
create trigger trg_sync_flag_rollout
before insert or update on public.feature_flags
for each row execute function public.sync_flag_rollout();

-- ─────────────────────────────────────────────────────────────────────
--  THE RESOLVERS
-- ─────────────────────────────────────────────────────────────────────
-- Both gain ONE branch. Order is load-bearing and unchanged otherwise:
-- kill switch, then the named person, then the audience, then the master.
-- The new branch sits AFTER the override so a listed user is let through,
-- and BEFORE the audience so nobody else is.

create or replace function public.feature_flags_for_current_user(p_role text default null)
returns table (key text, enabled boolean, source text)
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
begin
  if v_uid is not null then
    if p_role in ('learner','mentor','admin') and exists (
      select 1 from public.role_memberships
      where user_id = v_uid and role = p_role and status = 'active'
    ) then
      v_role := p_role;
    else
      select p.active_role into v_role from public.profiles p
      where p.id = v_uid and exists (
        select 1 from public.role_memberships r
        where r.user_id = p.id and r.role = p.active_role and r.status = 'active'
      );
      if v_role is null then
        select r.role into v_role from public.role_memberships r
        where r.user_id = v_uid and r.status = 'active'
        order by case r.role when 'learner' then 1 when 'mentor' then 2 else 3 end
        limit 1;
      end if;
    end if;
  end if;

  return query
  select f.key,
    case
      -- ⚠️  KILL SWITCH FIRST, ALWAYS. This branch can only answer "off",
      --     and no list survives it.
      when f.rollout = 'none' then false
      when o.user_id is not null then o.enabled
      -- Named people only. Anonymous callers have no identity to match, so
      -- they land here and are refused.
      when f.rollout = 'listed' then false
      when v_uid is null then coalesce(f.anonymous_enabled, f.enabled)
      when v_role = 'learner' then coalesce(f.learner_enabled, f.enabled)
      when v_role = 'mentor' then coalesce(f.mentor_enabled, f.enabled)
      else f.enabled
    end,
    case
      when f.rollout = 'none' then 'master_off'
      when o.user_id is not null then 'user_override'
      when f.rollout = 'listed' then 'not_on_list'
      when v_uid is null then
        case when f.anonymous_enabled is null then 'master' else 'anonymous' end
      when v_role = 'learner' then
        case when f.learner_enabled is null then 'master' else 'learner' end
      when v_role = 'mentor' then
        case when f.mentor_enabled is null then 'master' else 'mentor' end
      else 'master'
    end
  from public.feature_flags f
  left join public.feature_flag_user_overrides o
    on o.flag_key = f.key and o.user_id = v_uid
  order by f.key;
end;
$$;

create or replace function public.feature_flag_for_user(
  p_key text,
  p_user_id uuid,
  p_role text default null
) returns table(enabled boolean, source text)
language plpgsql stable security definer set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
  v_jwt_role text := coalesce(auth.jwt()->>'role', '');
  v_role text;
  v_flag public.feature_flags%rowtype;
  v_override boolean;
  v_has_override boolean := false;
begin
  if p_user_id is null then raise exception 'VALIDATION_FAILED'; end if;
  if v_caller is distinct from p_user_id
     and v_jwt_role <> 'service_role'
     and not public.has_scope('platform') then
    raise exception 'FORBIDDEN';
  end if;

  select * into v_flag from public.feature_flags where key = p_key;
  if v_flag.key is null then raise exception 'UNKNOWN_FLAG'; end if;

  if p_role in ('learner','mentor','admin') and exists (
    select 1 from public.role_memberships
     where user_id = p_user_id and role = p_role and status = 'active'
  ) then
    v_role := p_role;
  else
    select p.active_role into v_role
      from public.profiles p
     where p.id = p_user_id
       and exists (
         select 1 from public.role_memberships r
          where r.user_id = p.id and r.role = p.active_role and r.status = 'active'
       );

    if v_role is null then
      select r.role into v_role
        from public.role_memberships r
       where r.user_id = p_user_id and r.status = 'active'
       order by case r.role when 'learner' then 1 when 'mentor' then 2 else 3 end
       limit 1;
    end if;
  end if;

  select o.enabled, true into v_override, v_has_override
    from public.feature_flag_user_overrides o
   where o.flag_key = p_key and o.user_id = p_user_id;

  if v_flag.rollout = 'none' then
    return query select false, 'master_off'::text;
  elsif v_has_override then
    return query select v_override, 'user_override'::text;
  elsif v_flag.rollout = 'listed' then
    return query select false, 'not_on_list'::text;
  elsif v_role = 'learner' then
    return query select coalesce(v_flag.learner_enabled, v_flag.enabled), 'learner'::text;
  elsif v_role = 'mentor' then
    return query select coalesce(v_flag.mentor_enabled, v_flag.enabled), 'mentor'::text;
  else
    return query select v_flag.enabled, 'master'::text;
  end if;
end;
$$;

/**
 * The gate a security-definer function should use.
 *
 * Handles the case `feature_flag_for_user` deliberately refuses: no signed-in
 * user at all. An anonymous caller cannot be on a list, so 'listed' refuses
 * them; otherwise the anonymous audience decides. Returns false rather than
 * raising for an unknown flag — a gate that throws on a typo turns a
 * misconfiguration into a 500 instead of a closed door.
 */
create or replace function public.flag_on_for_me(p_key text)
returns boolean
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_result boolean;
begin
  if v_uid is null then
    select case
             when f.rollout = 'none' then false
             when f.rollout = 'listed' then false
             else coalesce(f.anonymous_enabled, f.enabled)
           end
      into v_result
      from public.feature_flags f where f.key = p_key;
    return coalesce(v_result, false);
  end if;

  select ffu.enabled into v_result
    from public.feature_flag_for_user(p_key, v_uid, null) ffu;
  return coalesce(v_result, false);
exception when others then
  -- Fail closed, loudly enough to find: an unknown flag or a revoked grant
  -- must not become an open gate.
  return false;
end;
$$;

revoke all on function public.flag_on_for_me(text) from public;
grant execute on function public.flag_on_for_me(text) to authenticated, anon, service_role;

-- ─────────────────────────────────────────────────────────────────────
--  THE FIVE USER-FACING GATES THAT READ `enabled` RAW
-- ─────────────────────────────────────────────────────────────────────
-- Re-declared with only the gate line changed, so a person on the list is
-- actually let through instead of being shown a feature the database then
-- refuses. Everything else in each body is byte-for-byte as it was.
--
-- `purge_old_notifications()` is deliberately NOT among them: it is a
-- whole-table sweep with no user to be on a list, so it stays on the
-- master switch and needs no change.

create or replace function public.request_mentor_role()
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  if not public.flag_on_for_me('enableMentorRoleSelfRequest') then
    raise exception 'FEATURE_DISABLED';
  end if;

  if exists (
    select 1 from public.role_memberships
    where user_id = v_uid and role = 'mentor' and status in ('active','pending')
  ) then
    raise exception 'ROLE_ALREADY_REQUESTED';
  end if;

  insert into public.role_memberships (user_id, role, status)
  values (v_uid, 'mentor', 'pending')
  on conflict (user_id, role) do update set status = 'pending', updated_at = now();

  insert into public.mentor_profiles (user_id)
  values (v_uid) on conflict (user_id) do nothing;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id)
  values (v_uid, 'learner', 'role.requested', 'role_membership',
          v_uid::text || ':mentor');

  return json_build_object('role', 'mentor', 'status', 'pending');
end;
$$;

create or replace function public.set_join_window(
  p_session_id uuid,
  p_mode       text,
  p_opens_at   timestamptz default null,
  p_closes_at  timestamptz default null
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_opens   timestamptz;
  v_closes  timestamptz;
  v_id      uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  if not public.flag_on_for_me('enableLateJoinRequests') then
    raise exception 'FEATURE_DISABLED';
  end if;

  if p_mode not in ('auto','manual') then
    raise exception 'VALIDATION_FAILED: mode must be auto or manual';
  end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND: no such session'; end if;
  if v_session.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;

  if p_mode = 'auto' then
    v_opens := now();
    v_closes := v_session.scheduled_at + interval '30 minutes';
    if v_closes <= now() then
      raise exception 'VALIDATION_FAILED: the automatic grace period for this class has already passed - set a manual window instead';
    end if;
  else
    if p_opens_at is null or p_closes_at is null then
      raise exception 'VALIDATION_FAILED: manual mode needs both an open and a close time';
    end if;
    if p_closes_at <= p_opens_at then
      raise exception 'VALIDATION_FAILED: the window must close after it opens';
    end if;
    v_opens := p_opens_at;
    v_closes := p_closes_at;
  end if;

  insert into public.session_join_windows (session_id, mode, opens_at, closes_at, created_by)
  values (p_session_id, p_mode, v_opens, v_closes, v_uid)
  on conflict (session_id) do update
    set mode = excluded.mode, opens_at = excluded.opens_at,
        closes_at = excluded.closes_at, updated_at = now()
  returning id into v_id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (
    v_uid, 'mentor', 'session.join_window_set', 'session', p_session_id::text,
    json_build_object('mode', p_mode, 'opens_at', v_opens, 'closes_at', v_closes)
  );

  return json_build_object('id', v_id, 'mode', p_mode, 'opens_at', v_opens, 'closes_at', v_closes);
end;
$$;

create or replace function public.submit_join_request(p_session_id uuid)
returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_window  public.session_join_windows%rowtype;
  v_id      uuid;
  v_status  text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  if not public.flag_on_for_me('enableLateJoinRequests') then
    raise exception 'FEATURE_DISABLED';
  end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND: no such session'; end if;
  if v_session.mentor_id = v_uid then
    raise exception 'FORBIDDEN: you are the mentor for this session';
  end if;

  if exists (
    select 1 from public.session_participants
     where session_id = p_session_id and user_id = v_uid and seat_status <> 'released'
  ) then
    raise exception 'ALREADY_JOINED';
  end if;

  if exists (
    select 1 from public.session_join_requests
     where session_id = p_session_id and learner_id = v_uid and status = 'pending'
  ) then
    raise exception 'JOIN_REQUEST_ALREADY_PENDING';
  end if;

  select * into v_window from public.session_join_windows where session_id = p_session_id;
  if not found or now() < v_window.opens_at or now() > v_window.closes_at then
    raise exception 'WINDOW_CLOSED';
  end if;

  if v_window.mode = 'auto' then
    perform public.admit_to_session(p_session_id, v_uid);
    v_status := 'auto_admitted';
  else
    v_status := 'pending';
  end if;

  insert into public.session_join_requests (session_id, learner_id, status, decided_at, decided_by)
  values (
    p_session_id, v_uid, v_status,
    case when v_status = 'auto_admitted' then now() else null end,
    case when v_status = 'auto_admitted' then v_uid else null end
  )
  returning id into v_id;

  return json_build_object('id', v_id, 'status', v_status);
end;
$$;

/**
 * ⚠️  NOT `flag_on_for_me` — this one takes the user as an argument.
 *
 *     It is called from the notification service with no session of its
 *     own, so `auth.uid()` is the service, not the person whose bell is
 *     being trimmed. Asking about the caller would decide one user's
 *     retention using another user's list membership.
 */
create or replace function public.enforce_notification_cap(p_user_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_max int;
  v_on  boolean;
begin
  select ffu.enabled into v_on
    from public.feature_flag_for_user('enableNotificationRetention', p_user_id, null) ffu;

  -- Off means keep: the bell grows rather than anything being touched.
  if not coalesce(v_on, false) then return; end if;

  select max_per_user into v_max from public.notification_settings where id = 1;
  v_max := coalesce(v_max, 5);

  update public.notification_log
     set dismissed_at = now()
   where id in (
     select id from public.notification_log
      where user_id = p_user_id
        and dismissed_at is null
      order by created_at desc, id desc
      offset v_max
   );
end;
$$;

create or replace function public.quote_remaining_chapters(p_session_id uuid)
returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_quote   json;
  v_amount  int;
  v_count   int;
  v_ids     uuid[];
  v_id      uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND: no such session'; end if;

  -- ⚠️  THE FLAG GATES JOINING AFTER THE START, NOT SELLING PARTS. Buying the
  --     parts of a multi-part class you actually want is an ordinary purchase
  --     and must not depend on the late-join feature being switched on;
  --     entering a class already under way is what 043's flag governs.
  if now() > v_session.scheduled_at and not public.flag_on_for_me('enableLateJoinRequests') then
    raise exception 'FEATURE_DISABLED';
  end if;
  if v_session.status not in ('scheduled','confirmed','live') then
    raise exception 'SESSION_CLOSED';
  end if;

  -- ⚠️  THE WINDOW IS REQUIRED ONLY ONCE THE CLASS HAS STARTED. Choosing
  --     which parts of a multi-part class you want is an ORDINARY purchase,
  --     not an exception — a learner who only needs Polity and Economy buys
  --     those two before the series begins with nobody's permission. It is
  --     joining AFTER the start that needs the mentor's door open, which is
  --     043's rule and stays 043's rule.
  if now() > v_session.scheduled_at and not exists (
    select 1 from public.session_join_windows w
     where w.session_id = p_session_id
       and now() between w.opens_at and w.closes_at
  ) then
    raise exception 'JOIN_WINDOW_CLOSED';
  end if;

  if not exists (select 1 from public.session_chapters where session_id = p_session_id) then
    -- No chapters to price: the caller falls back to the whole-session price,
    -- which is exactly 043's behaviour and stays correct for a class that is
    -- not broken into parts.
    raise exception 'NO_CHAPTERS';
  end if;

  v_quote  := public.remaining_chapter_quote(p_session_id);
  v_count  := (v_quote->>'chapters')::int;
  v_amount := (v_quote->>'amount_paise')::int;

  if v_count = 0 then raise exception 'NOTHING_REMAINING'; end if;

  select array_agg(chapter_id order by sort_order)
    into v_ids
    from public.session_chapter_plan(p_session_id)
   where ends_at > now();

  insert into public.chapter_join_requests (session_id, learner_id, amount_paise)
  values (p_session_id, v_uid, v_amount)
  on conflict (session_id, learner_id) do update
    set amount_paise = excluded.amount_paise,
        status       = 'quoted',
        order_id     = null,
        expires_at   = now() + interval '48 hours',
        created_at   = now()
  returning id into v_id;

  delete from public.chapter_request_items where request_id = v_id;
  insert into public.chapter_request_items (request_id, chapter_id)
  select v_id, unnest(v_ids);

  return json_build_object(
    'request_id', v_id,
    'amount_paise', v_amount,
    'chapters', v_count,
    'titles', v_quote->'titles'
  );
end;
$$;

-- ─────────────────────────────────────────────────────────────────────
--  IDENTIFYING A PERSON: id, username, email — AND NOW PHONE
-- ─────────────────────────────────────────────────────────────────────
-- Still resolves to a user id and stores ONLY that. Pasting emails or phone
-- numbers into a targeting table would copy personal data into a second
-- place that then drifts when the person changes it (rule 9's reasoning,
-- applied one table over).
--
-- Phone is matched on digits only, so +91 98765 43210, 09876543210 and
-- 9876543210 all find the same person. An admin pasting from a spreadsheet
-- should not have to guess our storage format.

create or replace function public.admin_set_flag_user_overrides(
  p_key text, p_identifiers text[], p_action text, p_reason text
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_identifier text;
  v_digits text;
  v_profile public.profiles%rowtype;
  v_resolved jsonb := '[]'::jsonb;
  v_unresolved jsonb := '[]'::jsonb;
  v_ambiguous jsonb := '[]'::jsonb;
  v_matches int;
  v_enabled boolean := p_action = 'set_on';
begin
  perform public.require_scope('platform');
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'REASON_REQUIRED'; end if;
  if not exists (select 1 from public.feature_flags where key = p_key) then raise exception 'UNKNOWN_FLAG'; end if;
  if p_action not in ('set_on','set_off','clear') then raise exception 'VALIDATION_FAILED: invalid override action'; end if;
  if p_identifiers is null or array_length(p_identifiers,1) is null then raise exception 'VALIDATION_FAILED: identifiers required'; end if;

  foreach v_identifier in array p_identifiers loop
    v_identifier := trim(v_identifier);
    if v_identifier = '' then continue; end if;

    -- Only treat it as a phone number if it is plausibly one. Otherwise a
    -- username of "12345" would start matching phone numbers.
    v_digits := nullif(regexp_replace(v_identifier, '\D', '', 'g'), '');
    if v_digits is null or length(v_digits) < 10 then
      v_digits := null;
    else
      -- Compare on the last 10 digits so a country code is optional.
      v_digits := right(v_digits, 10);
    end if;

    select count(*) into v_matches from public.profiles p
    where p.id::text = v_identifier
       or lower(p.username) = lower(v_identifier)
       or lower(p.email) = lower(v_identifier)
       or (v_digits is not null and p.phone is not null
           and right(regexp_replace(p.phone, '\D', '', 'g'), 10) = v_digits);

    -- ⚠️  Two people, one identifier: REFUSE rather than pick. `limit 1` on
    --     an ambiguous match silently grants or revokes a feature for the
    --     wrong person, and the audit row would name them as if it were
    --     deliberate.
    if v_matches > 1 then
      v_ambiguous := v_ambiguous || to_jsonb(v_identifier);
      continue;
    end if;

    select p.* into v_profile from public.profiles p
    where p.id::text = v_identifier
       or lower(p.username) = lower(v_identifier)
       or lower(p.email) = lower(v_identifier)
       or (v_digits is not null and p.phone is not null
           and right(regexp_replace(p.phone, '\D', '', 'g'), 10) = v_digits)
    order by case when p.id::text = v_identifier then 1
                  when lower(p.username) = lower(v_identifier) then 2
                  when lower(p.email) = lower(v_identifier) then 3
                  else 4 end
    limit 1;

    if not found then
      v_unresolved := v_unresolved || to_jsonb(v_identifier);
      continue;
    end if;

    if p_action = 'clear' then
      delete from public.feature_flag_user_overrides where flag_key = p_key and user_id = v_profile.id;
    else
      insert into public.feature_flag_user_overrides (flag_key,user_id,enabled,reason,updated_by)
      values (p_key,v_profile.id,v_enabled,trim(p_reason),auth.uid())
      on conflict (flag_key,user_id) do update
      set enabled=excluded.enabled, reason=excluded.reason, updated_by=excluded.updated_by, updated_at=now();
    end if;

    insert into public.flag_audit (scope,target_key,old_value,new_value,changed_by,reason)
    values ('flag_user',p_key || ':' || v_profile.id::text,null,
            case when p_action='clear' then null else v_enabled end,auth.uid(),trim(p_reason));
    v_resolved := v_resolved || jsonb_build_object(
      'userId',v_profile.id,'username',v_profile.username,'fullName',v_profile.full_name,'action',p_action
    );
  end loop;

  insert into public.audit_log (actor_id,actor_role,action,entity_type,entity_id,reason,metadata)
  values (auth.uid(),'admin','flag.user_overrides_changed','feature_flag',p_key,trim(p_reason),
          jsonb_build_object('action',p_action,'resolved',v_resolved,'unresolved',v_unresolved,'ambiguous',v_ambiguous));
  return json_build_object('resolved',v_resolved,'unresolved',v_unresolved,'ambiguous',v_ambiguous);
end;
$$;

-- ─────────────────────────────────────────────────────────────────────
--  SETTING THE ROLLOUT
-- ─────────────────────────────────────────────────────────────────────
-- A separate function rather than another argument on `admin_set_flag`,
-- because that one is called from the older console path and from 007, and
-- widening a signature both of them use is how a deploy half-applies.

create or replace function public.admin_set_flag_rollout(
  p_key text, p_rollout text, p_reason text
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_old text;
  v_listed int;
begin
  perform public.require_scope('platform');
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'REASON_REQUIRED'; end if;
  if p_rollout not in ('none','listed','all') then
    raise exception 'VALIDATION_FAILED: rollout must be none, listed or all';
  end if;

  select rollout into v_old from public.feature_flags where key = p_key;
  if v_old is null then raise exception 'UNKNOWN_FLAG'; end if;

  update public.feature_flags
     set rollout = p_rollout, updated_by = auth.uid(), updated_at = now()
   where key = p_key;

  insert into public.flag_audit (scope,target_key,old_value,new_value,changed_by,reason)
  values ('flag_rollout', p_key, null, p_rollout = 'all', auth.uid(), trim(p_reason));

  insert into public.audit_log (actor_id,actor_role,action,entity_type,entity_id,reason,metadata)
  values (auth.uid(),'admin','flag.rollout_changed','feature_flag',p_key,trim(p_reason),
          jsonb_build_object('from',v_old,'to',p_rollout));

  -- Told, not enforced. Choosing "only the people I list" before listing
  -- anyone is a legitimate order of operations — but silently reaching
  -- nobody is not something an admin should have to discover later.
  select count(*) into v_listed from public.feature_flag_user_overrides
   where flag_key = p_key and enabled;

  return json_build_object('key',p_key,'rollout',p_rollout,'listedUsers',v_listed);
end;
$$;

revoke all on function public.admin_set_flag_rollout(text,text,text) from public;
grant execute on function public.admin_set_flag_rollout(text,text,text) to authenticated, service_role;
