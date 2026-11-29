-- 135 — BOTH-SIDED, FEATURE-GATED SCREEN SHARING
--
-- Screen sharing is a media permission, not merely a button. RealtimeKit
-- presets decide whether a participant may publish a screen. The app resolves
-- this flag with the same global/audience/per-user precedence as other live
-- controls and selects a screen-share or no-share participant preset.
-- Webinar audience members remain receive-only regardless of this flag.

insert into public.feature_flags (
  key, enabled, rollout, description, label, category, risk_level, lifecycle,
  learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail, is_connected
) values (
  'enableLiveScreenShare', false, 'none',
  'Allow interactive learners and Learning Partners to publish a screen in supported live rooms. Enforced with provider participant presets; webinar audience members remain receive-only.',
  'Live screen sharing', 'delivery', 'medium', 'beta',
  null, null, false, true, true
)
on conflict (key) do update set
  description = excluded.description,
  label = excluded.label,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  anonymous_enabled = excluded.anonymous_enabled,
  is_guardrail = excluded.is_guardrail,
  is_connected = excluded.is_connected;
