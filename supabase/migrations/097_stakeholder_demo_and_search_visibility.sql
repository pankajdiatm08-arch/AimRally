-- 097 - Stakeholder demo launch control.
-- The demo itself is an isolated MOCK deployment. This production flag only
-- controls whether the public production app may mint a short-lived launch
-- token. No production identity or production row is copied into the demo.

insert into public.feature_flags (
  key, enabled, description, label, category, risk_level, lifecycle,
  learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail, is_connected
) values (
  'enableStakeholderDemo', false,
  'Allow the production site to launch the isolated stakeholder demo using synthetic personas and short-lived signed access.',
  'Stakeholder demo', 'operations', 'medium', 'active',
  false, false, false, true, true
)
on conflict (key) do update set
  description = excluded.description,
  label = excluded.label,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  is_guardrail = excluded.is_guardrail,
  is_connected = true;
