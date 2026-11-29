-- 300 — ADMIN CONSOLE QUICK NAVIGATION
--
-- The staff directory itself is a convenience layer only: search, local
-- favourites and recently opened console paths. It never grants access or
-- changes any destination's own role/scope checks. A global root flag is
-- intentional: an admin can have learner or mentor as their active browser
-- role, but the staff console must not change under that role switch.

insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableAdminConsoleNavigator',
  'Admin console quick navigation',
  'Give staff an optional searchable admin directory with device-local favourites and recent tools. It never changes what a console authorizes, stores only routes in the browser, and can be removed with one global switch.',
  'operations', 'low', 'beta',
  'none', false, false, false,
  false, true, null
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  is_guardrail = excluded.is_guardrail,
  is_connected = excluded.is_connected,
  parent_key = excluded.parent_key;

-- New code must begin as an invisible, fail-closed change. The migration
-- intentionally does not overwrite an operator's rollout choice on rerun.
do $$
declare
  f public.feature_flags%rowtype;
begin
  select * into f from public.feature_flags where key = 'enableAdminConsoleNavigator';
  if not found then
    raise exception '300: enableAdminConsoleNavigator was not created';
  end if;
  if f.rollout <> 'none' or f.enabled is not false then
    raise exception '300: enableAdminConsoleNavigator must ship off (rollout=%, enabled=%)', f.rollout, f.enabled;
  end if;
  if f.learner_enabled is not false
     or f.mentor_enabled is not false
     or f.anonymous_enabled is not false
     or f.category <> 'operations'
     or f.risk_level <> 'low'
     or f.lifecycle <> 'beta'
     or f.is_guardrail is not false
     or f.is_connected is not true
     or f.parent_key is not null then
    raise exception '300: enableAdminConsoleNavigator metadata is not as declared';
  end if;
end $$;
