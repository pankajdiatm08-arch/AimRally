/**
 * Is this account usable, or did it arrive with a session and nothing else?
 *
 * ⚠️  THE HOLE THIS CLOSES: `handle_new_user()` (005) CREATES A PROFILE WITH
 *     NO USERNAME, AND NOTHING AFTERWARDS REQUIRES ONE.
 *
 *     Verified rather than assumed — `handle_new_user` does not mention
 *     `username` at all. So a magic-link or OAuth sign-in ends with a real
 *     session over a profile whose `username` is `null`, and the product has
 *     no way to refer to that person: every person-picker resolves by
 *     username, an invitation cannot name them, and `/learners/[username]`
 *     has no address for them. They can browse, pay and join, and nobody can
 *     invite them — the one thing the moat depends on.
 *
 *     CLAUDE.md records the same defect from the other end: four seeded
 *     personas sat behind 52 green journeys with `username = null`, because
 *     no journey ever RESOLVED a person.
 *
 * ⚠️  WHY THIS IS NOT NEXT.JS MIDDLEWARE, WHICH IS THE OBVIOUS SUGGESTION.
 *
 *     An external review proposed a `middleware.ts` that queries `profiles`
 *     on every matched request. Four reasons that is the wrong seam here, in
 *     rising order of severity:
 *
 *     1. Middleware runs on the EDGE RUNTIME WITH NO DATABASE. `src/middleware.ts`
 *        says so in its own comments, and it is why the idle-timeout check
 *        there verifies a signed cookie instead of reading a flag.
 *     2. Importing the Supabase SDK into `middleware.ts` BREAKS THE PORTABILITY
 *        SEAM that ESLint enforces — the vendor is allowed in four directories
 *        and that is not one of them.
 *     3. The proposal read `profiles.profile_completed` and
 *        `profiles.onboarding_step`. NEITHER COLUMN EXISTS in any of the 178
 *        migrations, so it would have thrown on the first request.
 *     4. It called `supabase.auth.getSession()`, which does not verify the
 *        JWT — a routing decision on an unverified cookie. And under the
 *        `mock` and `pglite` drivers there is no `sb-` cookie at all, so the
 *        gate would have been silently INERT in every local test. That is the
 *        shape of defect this repo has shipped five times.
 *
 *     The root layout already reads the profile (one query, for the header),
 *     so checking it there costs nothing and runs with a real database.
 */
import type { Profile } from "@/lib/db";

export type ProfileGap = "username";

/**
 * What is missing before this account can be referred to by another person.
 *
 * Deliberately just the username. A full name is worth having and is asked
 * for, but its absence costs nobody else anything — a nameless account is
 * merely impersonal, whereas an account with no username cannot be invited,
 * cannot be found and has no profile URL. Widening this list turns a real
 * blocker into a nag, and a nag gets dismissed.
 */
export function profileGaps(profile: Profile | null): ProfileGap[] {
  if (!profile) return [];
  const username = (profile.username ?? "").trim();
  return username === "" ? ["username"] : [];
}

/** True when the account cannot yet be referred to by anybody else. */
export function needsProfileSetup(profile: Profile | null): boolean {
  return profileGaps(profile).length > 0;
}

/** Where to send somebody to fix it. The screen that already edits a username. */
export const PROFILE_SETUP_PATH = "/settings/profile";
