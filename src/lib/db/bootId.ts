import { randomUUID } from "node:crypto";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  ONE ID PER SERVER PROCESS, SO A PERSONA SESSION CANNOT OUTLIVE IT
 * ═══════════════════════════════════════════════════════════════════════
 *  Reported by the product owner: "when I did `npm run dev:pglite`, self
 *  admin was already logged in."
 *
 *  Correct observation, and it was a hole in the gate added the same day.
 *  `/api/dev/mock-signin` sets `mock_uid` with a 30-day `maxAge`, so:
 *
 *    · restarting the server did not sign anybody out, and
 *    · more importantly, the new owner login protects OBTAINING a persona
 *      cookie but not USING one. Anybody holding a cookie from before the
 *      gate existed stayed signed in as staff admin indefinitely, having
 *      never passed the credential.
 *
 *  ⚠️  ON `pglite` THE STALE COOKIE IS ALSO FACTUALLY WRONG, NOT JUST
 *      UNTIDY. That database lives in the server process and starts empty
 *      every boot, so a cookie minted against a previous boot names a row in
 *      a database that no longer exists. Honouring it is the bug; refusing
 *      it is the correct reading.
 *
 *  ⚠️  DELIBERATELY NOT A SECURITY BOUNDARY, AND NOT PRESENTED AS ONE. It
 *      is a dev-tool session scope. The real guarantees are elsewhere and
 *      unchanged: production refuses to boot on a local driver, every role
 *      guard re-validates against `role_memberships`, and admin still needs
 *      `granted_by` from a different internal admin, enforced by trigger.
 *
 *  ⚠️  WHY A SECOND COOKIE RATHER THAN CHANGING `mock_uid`'S FORMAT: 64
 *      places construct or consume that cookie (see the note in
 *      `mock-signin/route.ts`). Changing its shape would have meant editing
 *      all of them, each an opportunity to break a green suite. A separate
 *      cookie is additive: anything that sets `mock_uid` through the route
 *      gets the boot cookie for free, and the readers fail closed without it.
 * ═══════════════════════════════════════════════════════════════════════
 */

export const BOOT_COOKIE = "mock_boot";

/**
 * Held on `globalThis` for the same reason `pglite/instance.ts` does it: Next
 * hot-reload re-evaluates modules, and a module-level `const` would mint a new
 * id on every code change — signing you out mid-edit, which is worse than the
 * problem being fixed.
 */
const holder = globalThis as unknown as { __mpBootId?: string };
holder.__mpBootId ??= randomUUID();

export const BOOT_ID: string = holder.__mpBootId;
