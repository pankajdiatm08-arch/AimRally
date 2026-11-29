import { NextResponse } from "next/server";
import { fail } from "@/lib/api/response";
import { MOCK_DB, PGLITE_DB } from "@/lib/db";
import { BOOT_COOKIE, BOOT_ID } from "@/lib/db/bootId";
import { MOCK_UID_COOKIE } from "@/lib/db/mock/client";
import {
  ADMIN_ID, DUAL_ROLE_ID, LEARNER2_ID, LEARNER3_ID, LEARNER_ID, MENTOR2_ID,
  MENTOR3_ID, NEW_USER_ID, mockStore,
  COLLEGE_OWNER_ID, COORDINATOR_ID, MENTOR4_ID, LEARNER4_ID,
  RAHUL_ID, GITA_ID, RAJ_ID, ISHANI_ID, ALEX_ID,
  KIRAN_ID, SNEHA_ID, VIKAS_ID, ROHAN_ID, POOJA_ID, AMAN_ID,
  KAVYA_ID, NISHA_ID, IMRAN_ID, DEVIKA_ID, FARHAN_ID,
} from "@/lib/db/mock/store";

/**
 * Dev-only "sign in" for offline mock mode. Sets a plain cookie naming a
 * seeded profile id — nothing here is a real session, a real JWT, or
 * anything that would work against a real Supabase project. Guarded on
 * MOCK_DB, which is itself hard-gated off in production (see client.ts).
 */
const IDENTITIES: Record<string, string> = {
  learner: LEARNER_ID,     // Ravi — learner only
  dual: DUAL_ROLE_ID,      // Anita — learner + verified mentor
  admin: ADMIN_ID,         // Staff admin
  learner2: LEARNER2_ID,   // Priya — second learner, in pools
  mentor2: MENTOR2_ID,     // Vikram — verification pending, serving govt
  learner3: LEARNER3_ID,   // Sunil — waitlisted, unverified phone, has a block
  // ⚠️  The persona that was missing for eight sprints. Registered two
  //     minutes ago, holds nothing: no interests, no sessions, no orders,
  //     no verified phone. Sign in as this to see what a real first user
  //     sees — every other identity here is richly populated, which is
  //     exactly why nobody had.
  newbie: NEW_USER_ID,     // Meera — just registered, empty account
  // ⚠️  The second VERIFIED mentor, in Anita's own track. Co-teaching needs
  //     two of them and there was only ever one, so every invitation the UI
  //     could make was refused `NOT_VERIFIED_IN_DOMAIN` and F45 looked
  //     broken. Sign in as this to accept or decline a co-teaching offer.
  mentor3: MENTOR3_ID,     // Sanjay — verified BPSC, KYC cleared
  // ⚠️  THE COLLEGE SIDE, WHICH HAD NO PERSONA AT ALL. Patna Prep Centre is
  //     owned by `dual`, so every institution screen was only ever seen
  //     through a mentor's account — and with one batch, "a coordinator runs
  //     their own batch" and "runs everything" look identical. Durgapur has
  //     two batches, a verified institution, and a coordinator who is not
  //     the owner.
  college: COLLEGE_OWNER_ID,   // Ritwik — registrar, institution OWNER, runs every batch
  coordinator: COORDINATOR_ID, // Farida — staff, runs the placement batch ONLY
  // ⚠️  The first non-exam partner in the dataset. Career advisory is a
  //     workplace product and every seeded partner was an exam qualifier, so
  //     it could only ever be seen offered by somebody who could not deliver
  //     it — which is very likely why nobody noticed it was being offered to
  //     exam coaches. Sign in as Neha to see it work.
  mentor4: MENTOR4_ID,         // Neha — verified in fde (tech)
  learner4: LEARNER4_ID,       // Arjun — final-year student, on both Durgapur batches
  // ⚠️  THE FIVE ORDINARY-USER PERSONAS. Every identity above is named for
  //     the EDGE CASE it carries, which is right for a fixture and wrong for
  //     a walkthrough. These five are unremarkable on purpose and between
  //     them hold each of the five role shapes the product has. They also
  //     have verified phones, so `/login/phone` accepts them and the dry-run
  //     OTP is printed to the dev console — the only sign-in that works
  //     offline. See the note in `src/lib/db/mock/ids.ts`.
  rahul: RAHUL_ID,             // learner only
  gita: GITA_ID,               // verified partner (CTET)
  raj: RAJ_ID,                 // learner AND verified partner (SSC)
  ishani: ISHANI_ID,           // owner, Kolkata Coaching Centre
  alex: ALEX_ID,               // verified partner in tech — career advisory
  // ⚠️  ELEVEN DIVERSE PERSONAS, FOR SEARCH AND DISCOVER (owner, 11 Oct).
  //     The first three teach in tracks that SHIP DORMANT (270, and gym from
  //     003): signed in as them or as the three who seek them, the classes
  //     are absent until an admin switches the track on. Keys are usernames.
  kiran: KIRAN_ID,             // verified career coach — career_coaching (dormant)
  sneha: SNEHA_ID,             // verified personality development trainer (dormant)
  vikas: VIKAS_ID,             // verified gym / fitness trainer (dormant)
  rohan: ROHAN_ID,             // final-year student seeking career coaching; started a pool
  pooja: POOJA_ID,             // seeking interview confidence / personality development
  aman: AMAN_ID,               // seeking gym / fitness training
  kavya: KAVYA_ID,             // Hindi-medium BPSC aspirant, Patna
  nisha: NISHA_ID,             // Class 12, CUET and BHU entrance
  imran: IMRAN_ID,             // SSC aspirant on a tight budget
  devika: DEVIKA_ID,           // Bank PO aspirant working in Dubai
  farhan: FARHAN_ID,           // wants SDET / test automation
};

export async function POST(req: Request) {
  /**
   * ⚠️  ALSO AVAILABLE ON `pglite`, BECAUSE IDENTITY IS THE SAME COOKIE.
   *
   *     `DB_DRIVER=pglite` runs the app against real Postgres in-process,
   *     and its bridge reads the very same `mock_uid` cookie this route
   *     sets — there is no GoTrue locally either way. Gating on `MOCK_DB`
   *     alone made every persona unreachable on the one driver where the
   *     database is real, so UI + API + real Postgres could not be driven
   *     end to end at all.
   *
   *     Both drivers are refused in production by `src/lib/db/client.ts`,
   *     so this widens the door by exactly one local driver and no further.
   */
  if (!MOCK_DB && !PGLITE_DB) {
    return fail("NOT_FOUND", "Persona sign-in is only available on a local driver.", 404);
  }

  /**
   * ⚠️  THE OWNER GATE IS ON THE PAGE, NOT ON THIS ROUTE, AND THAT IS A
   *      DELIBERATE TRADE — READ IT BEFORE "TIGHTENING" IT.
   *
   *      `/demo/personas` now requires the lower-environment credential
   *      before it will show the picker, so only the owner SEES or uses the
   *      buttons. Requiring the same proof here as well was written and then
   *      REVERTED, because the cost was measured rather than guessed:
   *
   *        · 64 places call this route directly — `journey-ui.mjs` (40
   *          journeys), `tests/support/session.ts` (both cucumber suites),
   *          `shoot-screens.mjs`, `monkey.mjs`, `probe-persona-flag-matrix`
   *          and ~55 other probes. None of them has a browser cookie.
   *        · Every one would have needed a secret header threaded through
   *          it, and every one is a chance to break a suite that is
   *          currently green. They would have failed as
   *          "blocked: persona sign-in 401" — far from the cause.
   *
   *      What still stands in front of this route: it 404s unless a LOCAL
   *      driver is active, and `src/lib/db/client.ts` refuses to boot
   *      production on either local driver. So the residual exposure is
   *      "someone who can already reach your dev server and knows this
   *      endpoint", which is unchanged from before and is not what the
   *      page gate was asked to solve.
   *
   *      If that residual matters later, the fix is ONE shared sign-in helper
   *      the 64 callers go through — not 64 edits.
   */

  const body = await req.json().catch(() => ({}));
  const as = typeof body.as === "string" ? body.as : "";
  const userId = IDENTITIES[as];
  if (!userId) {
    return fail(
      "VALIDATION_FAILED",
      `"as" must be one of: ${Object.keys(IDENTITIES).join(", ")}`,
      422,
      "as"
    );
  }

  const profile = mockStore.rows("profiles").find((p) => p.id === userId);
  const roles = mockStore.rows("role_memberships").filter((r) => r.user_id === userId);

  // Land on the home for the role they actually hold, not always /discover.
  // Signing in as an admin and arriving at the learner feed makes every
  // identity look identical, which is exactly what it did.
  const active = roles.filter((r) => r.status === "active").map((r) => String(r.role));
  const preferred = String(profile?.active_role ?? "");
  const role = active.includes(preferred)
    ? preferred
    : active.includes("admin") ? "admin"
    : active.includes("mentor") ? "mentor"
    : "learner";

  const HOME: Record<string, string> = {
    learner: "/discover",
    mentor: "/mentor",
    admin: "/admin/verifications",
  };

  const res = NextResponse.json({
    ok: true,
    data: {
      userId,
      email: profile?.email ?? null,
      roles: roles.map((r) => ({ role: r.role, status: r.status })),
      activeRole: role,
      redirectTo: HOME[role] ?? "/discover",
    },
  });
  res.cookies.set({
    name: MOCK_UID_COOKIE,
    value: userId,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  /**
   * ⚠️  PAIRED WITH `mock_uid`, AND BOTH READERS REQUIRE IT.
   *
   *     Without this the 30-day `maxAge` above outlived the server: a
   *     restart left the previous persona signed in (reported as "I ran
   *     dev:pglite and self admin was already logged in"), and a cookie
   *     minted before `/demo/personas` was gated kept working forever —
   *     the gate protected obtaining a persona, not using one.
   *
   *     A session cookie (no `maxAge`), so it dies with the browser too.
   *     `src/lib/db/bootId.ts` explains why this is additive rather than a
   *     change to `mock_uid`'s format: 64 callers touch that one.
   */
  res.cookies.set({
    name: BOOT_COOKIE,
    value: BOOT_ID,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
  });
  return res;
}

export async function DELETE() {
  if (!MOCK_DB) return fail("NOT_FOUND", "Mock sign-in is only available in offline mock mode.", 404);
  const res = NextResponse.json({ ok: true, data: { signedOut: true } });
  res.cookies.set({ name: MOCK_UID_COOKIE, value: "", path: "/", maxAge: 0 });
  return res;
}
