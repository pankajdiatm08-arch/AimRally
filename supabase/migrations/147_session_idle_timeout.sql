-- ═══════════════════════════════════════════════════════════════════════
--  147 — IDLE SESSION TIMEOUT
-- ═══════════════════════════════════════════════════════════════════════
--  A signed-in session that is left alone for 20 minutes raises a warning
--  with a 5-minute countdown. Click "I'm still here" and you carry on
--  exactly where you were; ignore it and you are signed out.
--
--  Both durations are runtime settings, not constants: an operator dealing
--  with a shared-device complaint should be able to cut the window to five
--  minutes this afternoon, without a deploy. `enableIdleSessionTimeout`
--  gates the whole behaviour, and because flags carry per-audience columns
--  it can be strict for admins and lenient for learners — an admin console
--  left open on a desk is a different risk from a learner's own phone.
--
--  ⚠️  THE CLIENT TIMER IS THE COURTESY, NOT THE CONTROL.
--
--      A countdown in JavaScript is trivially bypassed: close the modal in
--      devtools, or never load the page at all and drive the API directly.
--      The enforcement is a signed activity cookie the server checks on
--      every request (src/lib/auth/idle.ts) — the modal exists so that a
--      logout is never a surprise, not to implement the logout.
--
--  ⚠️  WHY A GRACE PERIOD AT ALL, RATHER THAN A FLAT 25 MINUTES.
--
--      Because "you are about to be signed out" has to be actionable. A
--      silent logout at 25 minutes and a warning at 20 with 5 minutes to
--      answer are the same total, and only one of them lets somebody
--      mid-sentence in a class keep what they were typing.
--
--  Forward-only. Nothing here drops or rewrites an existing object.
-- ═══════════════════════════════════════════════════════════════════════

create table public.session_timeout_settings (
  id            int primary key default 1 check (id = 1),
  -- Minutes of no interaction before the warning appears.
  idle_minutes  int not null default 20 check (idle_minutes between 1 and 1440),
  -- How long the warning stays answerable before the session ends.
  grace_minutes int not null default 5 check (grace_minutes between 1 and 60),
  updated_by    uuid references public.profiles(id),
  updated_at    timestamptz not null default now()
);

alter table public.session_timeout_settings enable row level security;

-- Readable by anyone: the client needs the two numbers to run its own
-- countdown, and neither is a secret. Knowing the window is 20 minutes
-- helps nobody attack it — the enforcement is server-side either way.
create policy session_timeout_settings_read
  on public.session_timeout_settings for select using (true);

-- No insert/update/delete policy at all, so the singleton is writable only
-- through the security-definer function below. Default deny, then grant.
insert into public.session_timeout_settings (id) values (1) on conflict (id) do nothing;

create or replace function public.admin_set_session_timeout(
  p_idle_minutes int, p_grace_minutes int, p_reason text
) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (
    select 1 from public.admin_profiles where user_id = v_uid and 'platform' = any(scopes)
  ) then raise exception 'SCOPE_REQUIRED'; end if;

  -- Re-checked here even though the column constraints would catch it: a
  -- check-constraint violation surfaces as a driver error with a constraint
  -- name in it, and the API maps a raised code to a sentence a person can
  -- read.
  if p_idle_minutes < 1 or p_idle_minutes > 1440 then raise exception 'VALIDATION_FAILED'; end if;
  if p_grace_minutes < 1 or p_grace_minutes > 60 then raise exception 'VALIDATION_FAILED'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'REASON_REQUIRED'; end if;

  update public.session_timeout_settings
     set idle_minutes = p_idle_minutes,
         grace_minutes = p_grace_minutes,
         updated_by = v_uid,
         updated_at = now()
   where id = 1;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', 'session_timeout_settings.updated', 'session_timeout_settings', '1', p_reason,
          jsonb_build_object('idleMinutes', p_idle_minutes, 'graceMinutes', p_grace_minutes));
end;
$$;

revoke all on function public.admin_set_session_timeout(int, int, text) from public;
grant execute on function public.admin_set_session_timeout(int, int, text) to authenticated;

-- ── The flag ───────────────────────────────────────────────────────────
--  OFF on arrival. Signing people out is the most disruptive thing a
--  release can do to a user who did nothing wrong, so it goes live
--  deliberately rather than by shipping.
insert into public.feature_flags(
  key, enabled, label, description, category, risk_level, lifecycle,
  learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail, is_connected
) values (
  'enableIdleSessionTimeout', false, 'Idle session timeout',
  'Warn a signed-in user after a period of no interaction and sign them out if they do not respond. Durations are set in Release controls; the countdown is enforced server-side by a signed activity cookie, not by the browser.',
  -- `trust`, not `safety`: feature_flags_category_check (034) allows only
  -- learning/delivery/money/trust/growth/support/operations/experimental, and
  -- 'safety' would have failed this insert the first time it ran on real
  -- Postgres — where no migration in this project has run yet.
  'trust', 'high', 'beta',
  null, null, false, true, true
) on conflict (key) do nothing;
