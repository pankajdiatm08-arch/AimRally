-- 316 — optional Firebase Phone Auth provider
-- Supabase remains the identity/database system. This flag only selects the
-- browser phone-verification provider; the existing MSG91/test path remains
-- the fallback. Off by default until Firebase configuration is verified.
insert into public.feature_flags (
  key, enabled, description, label, category, risk_level, lifecycle,
  learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail, is_connected
) values (
  'enableFirebasePhoneVerification', false,
  'Use Firebase Phone Auth for signed-in phone verification when configured; fall back to the existing OTP provider when unavailable.',
  'Firebase phone verification', 'trust', 'high', 'beta',
  true, true, false, true, true
)
on conflict (key) do update set
  description = excluded.description,
  label = excluded.label,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  is_guardrail = excluded.is_guardrail,
  is_connected = excluded.is_connected;

