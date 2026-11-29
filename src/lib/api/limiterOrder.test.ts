import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A rejected request must not cost a rate-limit token
 * ═══════════════════════════════════════════════════════════════════════
 *  This guards a bug found by smoke-testing the live route, not by review.
 *  `/api/support` consumed its token BEFORE validating, so five malformed
 *  bodies locked the caller out of the support form for an hour.
 *
 *  ⚠️  THAT IS THE WORST ROUTE IN THE APP TO LOCK SOMEBODY OUT OF. It takes
 *      unauthenticated writes precisely because the person who cannot sign
 *      in is the person who needs support, and a mistyped email address
 *      would have closed their only channel for asking.
 *
 *  Spam protection does not depend on the old order: a spammer sends
 *  well-formed bodies and pays a token every time. A failed parse writes
 *  nothing to the database and enters no queue.
 *
 *  Scanned from source rather than asserted against a list, for the same
 *  reason the other four scanners are: a list of routes kept in a test file
 *  drifts from the routes that exist.
 */
const ROUTES = ["support"] as const;

const read = (route: string) =>
  readFileSync(join(process.cwd(), "src", "app", "api", route, "route.ts"), "utf8");

describe("unauthenticated write routes validate before they consume", () => {
  for (const route of ROUTES) {
    it(`/api/${route} parses the body before spending a token`, () => {
      const src = read(route);

      const parseAt = src.indexOf("safeParse");
      // ⚠️  EITHER FORM COUNTS. `/api/support` was upgraded to the shared
      //     limiter (J1: consumeBoth("support", ..., consume)) — the plain
      //     `consume("` substring this test originally looked for no
      //     longer appears as a call at all, only as consumeBoth's third
      //     argument. The property this test protects (validate before
      //     spending ANY token, local or shared) holds for both forms.
      const consumeIdx = src.indexOf('consume("');
      const consumeBothIdx = src.indexOf('consumeBoth("');
      const consumeAt = consumeBothIdx !== -1 ? consumeBothIdx : consumeIdx;

      expect(parseAt, `${route}: expected a safeParse call`).toBeGreaterThan(-1);
      expect(consumeAt, `${route}: expected a consume() or consumeBoth() call`).toBeGreaterThan(-1);

      expect(
        parseAt,
        `${route}: consume() runs before safeParse, so a typo costs a token and ` +
          `enough typos lock somebody out of the one channel for reporting that ` +
          `they are locked out`
      ).toBeLessThan(consumeAt);
    });

    it(`/api/${route} is still rate limited at all`, () => {
      // The cheap way to satisfy the test above is to delete the limiter.
      // An unauthenticated write path with no limit is a spam queue that a
      // human has to clear by hand.
      expect(read(route)).toMatch(/RATE_LIMITED/);
    });
  }
});
