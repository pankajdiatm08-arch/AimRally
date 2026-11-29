-- ═══════════════════════════════════════════════════════════════════════
--  131 — EMAIL AND PASSWORD SIGN-IN
-- ═══════════════════════════════════════════════════════════════════════
--
--  A deliberate product decision, recorded here because it reverses copy
--  that has shipped since sprint 1 ("MentorPool never asks you to create a
--  password") and appears to sit against a non-negotiable rule.
--
-- ═══════════════════════════════════════════════════════════════════════
--  ⚠️  RULE 9 SAYS "NEVER STORE BANK ACCOUNT NUMBERS, PAN, OR PASSWORDS"
--      — AND THIS DOES NOT STORE ONE.
-- ═══════════════════════════════════════════════════════════════════════
--
--  The password travels from the browser to Supabase Auth over TLS and is
--  salted and hashed inside `auth.users`, which is the provider's schema.
--  MentorPool's own tables hold no plaintext, no hash, and no reset token.
--  There is no column added by this migration and no column could be.
--
--  That is the same boundary rule 9 already draws for payout details:
--  they "live at the gateway; we keep an opaque reference". Here we do not
--  even keep the reference — `profiles.id` references `auth.users(id)` and
--  always has.
--
--  What DOES change, and is the reason this is flag-gated rather than just
--  switched on:
--
--    · A password is a credential a user can reuse from another breached
--      site, which a magic link cannot be. Enabling this imports that risk
--      class into the product for the first time.
--    · Reset-by-email becomes an account-recovery path, so the reset flow
--      is as security-sensitive as sign-in itself.
--    · The sign-in page's own promise has to change. `enableEmailPasswordLogin`
--      is what the copy reads, so the promise and the reality cannot drift.
--
--  ⚠️  OFF BY DEFAULT. Passwordless stays the default way in. Turn this on
--      deliberately, per environment, and the copy follows automatically.
--
--  Minimum length is enforced in `src/lib/auth/browser.ts`
--  (MIN_PASSWORD_LENGTH = 10) as well as at the provider, because
--  Supabase's own floor is 6 — too low to state as a promise to anybody.
-- ═══════════════════════════════════════════════════════════════════════

insert into public.feature_flags
  (key, enabled, description, label, category, risk_level, lifecycle,
   is_guardrail, is_connected, rollout)
values
  ('enableEmailPasswordLogin', false,
   'Allow signing in and registering with an email and a password, alongside the passwordless methods. The password is held and hashed by the auth provider — MentorPool stores no plaintext, no hash and no reset token. OFF by default: a password is a reusable credential that a sign-in link is not, so it is switched on deliberately.',
   'Email and password sign-in', 'identity', 'high', 'beta', false, true, 'none')
on conflict (key) do nothing;
