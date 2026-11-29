-- ═══════════════════════════════════════════════════════════════════════════
--  178 — `enableRuntimeBranding` shipped ON. It was meant to ship OFF.
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠️  `insert … (enabled, rollout) values (false, 'all')` DOES NOT PRODUCE A
--     DISABLED FLAG. THE TRIGGER REWRITES IT TO `enabled = true`.
--
--     `sync_flag_rollout` (125) ends with, on every branch including INSERT:
--
--         new.enabled := (new.rollout = 'all');
--
--     So `enabled` is not an input at all — it is DERIVED from `rollout`, and
--     the `false` written in 177 was discarded before the row was stored.
--     Measured on a live server rather than reasoned about: `/api/config`
--     answered `enableRuntimeBranding = true` for an anonymous visitor,
--     against a migration whose own comment said the flag was off.
--
--     Nothing was exposed by this — `runtime_branding` seeds empty, so an
--     enabled flag over zero rows still renders the compiled brand, which is
--     why no page looked wrong and why a reader would have believed the
--     comment. That is precisely the problem: this is the "the console shows
--     one thing and the resolver does another" family that 164 and 125 both
--     belong to, and the whole reason `rollout` was introduced.
--
-- ⚠️  THE KILL SWITCH IS `rollout = 'none'`, NOT `enabled = false`.
--
--     Stated in CLAUDE.md and still easy to get wrong when writing an insert,
--     because `enabled` is a column you can name and set. Anything that wants
--     a flag off must say `rollout = 'none'`; the trigger then derives
--     `enabled = false` from it. Setting `enabled` alone is at best a no-op
--     and at worst reads as deliberate.
--
--     `enableInternationalPayments` was inserted with `rollout = 'none'` in
--     the same statement and is therefore correctly off — checked, not
--     assumed. It stays off: it is a guardrail over an unbuilt feature.
-- ═══════════════════════════════════════════════════════════════════════════

update public.feature_flags
   set rollout = 'none'
 where key = 'enableRuntimeBranding'
   and rollout <> 'none';

/**
 * Belt and braces: the audiences are explicit rather than inherited.
 *
 * `null` means "inherit the master", which is correct for most flags. Here it
 * means an operator who switches the master on gets it for everyone at once,
 * including anonymous visitors on the landing page. Making each audience an
 * explicit `false` means turning branding on is a deliberate two-step —
 * master, then audience — for a change that alters every page in the product.
 */
update public.feature_flags
   set learner_enabled = false, mentor_enabled = false, anonymous_enabled = false
 where key = 'enableRuntimeBranding';

/**
 * ⚠️  SECOND THING 177 GOT WRONG: `enableInternationalPayments` CLAIMS A
 *     RUNTIME CONSUMER IT DOES NOT HAVE.
 *
 *     `is_connected = true` is an assertion that code somewhere reads the
 *     flag — `scripts/verify-feature-flags.mjs` checks exactly that and
 *     refused the build: "marked connected but no application or database
 *     runtime consumer reads it". Correct. International payments is not
 *     built; currency is hardcoded INR in `razorpayClient.ts` and
 *     `razorpay.ts`, and this flag is a guardrail over an empty space.
 *
 *     A flag that claims to be wired and is not is worse than an obviously
 *     unwired one: somebody switching it on in the console would reasonably
 *     expect something to happen. It flips to `true` in the same change that
 *     gives it a reader.
 *
 *     (This paragraph is added to 178 rather than to a 179 because 178's whole
 *     purpose is correcting 177's flag metadata, and 178 has never been
 *     applied to any persistent database — pglite is in-process and rebuilt
 *     from scratch on every run, and nothing has ever run against a connected
 *     Supabase project. Forward-only exists so a migration cannot diverge from
 *     what already ran somewhere; here there is nowhere.)
 */
update public.feature_flags
   set is_connected = false
 where key = 'enableInternationalPayments';

/**
 * A regression guard, so this cannot come back quietly.
 *
 * Any future flag inserted or updated to `rollout = 'all'` while its
 * `enabled` reads false is now impossible by construction — the trigger keeps
 * them in step. What was NOT impossible is a migration author believing
 * otherwise, so the constraint states the invariant where an author will hit
 * it: write the pair inconsistently and the migration fails loudly instead of
 * applying and lying.
 */
alter table public.feature_flags
  drop constraint if exists feature_flags_enabled_matches_rollout;

alter table public.feature_flags
  add constraint feature_flags_enabled_matches_rollout
  check (enabled = (rollout = 'all'));

comment on constraint feature_flags_enabled_matches_rollout on public.feature_flags is
  '`enabled` is derived from `rollout` by sync_flag_rollout (125). This makes a '
  'hand-written inconsistent pair fail at write time instead of applying and '
  'silently disagreeing with its own migration comment (178).';
