/**
 * ═══════════════════════════════════════════════════════════════════════
 *  FLAGS A LOCAL DEMO NEEDS ON, AND WHY EACH ONE IS SAFE HERE
 * ═══════════════════════════════════════════════════════════════════════
 *  Reported by the product owner: "where is the option to sign in with a
 *  phone? It used to be there."
 *
 *  Nothing was removed. `/login` renders the phone method only when
 *  `enablePhoneOtpLogin` resolves on, and migration 084 seeds it FALSE with
 *  a stated reason:
 *
 *      "Code generation and verification stay in MentorPool; telecom
 *       delivery still requires an approved SMS provider."
 *
 *  That reason is about PRODUCTION. Locally `OTP_DRY_RUN=true` prints the
 *  code to the dev console instead of sending it, so there is no undelivered
 *  message and no cost — and phone is the ONLY sign-in that works offline,
 *  because email magic links and password both go through Supabase GoTrue,
 *  which does not exist on `mock` or `pglite`. Leaving it off means a local
 *  environment where nobody can sign in as an ordinary user at all.
 *
 *  ⚠️  THIS IS NOT A MIGRATION, AND MUST NOT BECOME ONE. A migration would
 *      turn the flag on in QA and production too, where the SMS provider is
 *      genuinely not approved and every code would silently fail to arrive.
 *      The override is applied by the pglite seed only, after the migrations,
 *      so the shipped default stays false and prod is untouched.
 *
 *  ⚠️  AUDIENCES ARE SET TOO, NOT JUST THE MASTER. `/api/config` combines
 *      `enabled` with `learner_enabled` / `mentor_enabled` /
 *      `anonymous_enabled`, and a null audience inherits — but an explicit
 *      `false` does not. Setting only the master is the mistake that made
 *      `enableCohorts: true` a no-op for learners; see the note in
 *      `scripts/journey-ui.mjs`.
 *
 *  Keep this list SHORT and keep the justification with each entry. It is a
 *  list of places where local behaviour deliberately differs from shipped
 *  behaviour, which is exactly the kind of thing that rots silently.
 * ═══════════════════════════════════════════════════════════════════════
 */
export const LOCAL_DEMO_FLAGS: { key: string; why: string }[] = [
  {
    key: "enablePhoneOtpLogin",
    why: "the only sign-in that works with no GoTrue; OTP_DRY_RUN prints the code",
  },
];
