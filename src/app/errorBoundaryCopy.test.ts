/**
 * The error boundaries must never make a claim about money they cannot prove.
 *
 * ⚠️  THIS IS A CONTENT TEST, AND IT IS THE RIGHT SHAPE FOR THIS DEFECT.
 *
 *     Both boundaries shipped reassurance that read well and was unprovable:
 *     `error.tsx` said "if you were part-way through a payment, no money has
 *     moved", and `global-error.tsx` said "No payment or change you made has
 *     been lost."
 *
 *     Neither can know. A payment is a server mutation FOLLOWED BY a render;
 *     the mutation can commit and the render can then throw — which is
 *     precisely what migrations 117 and 065 did, on pages that were HTTP 200
 *     the whole time. In that case the learner is told no money moved while
 *     the aggregator is holding it.
 *
 *     Wrong reassurance is worse than none: it stops somebody checking, and
 *     they learn the truth from their bank statement instead. A reviewer
 *     caught this and was right to treat it as the highest-priority item —
 *     trust copy must never out-run what the system can verify.
 *
 *     Asserted by reading the source rather than by rendering, deliberately:
 *     `global-error.tsx` replaces `<html>` and cannot be mounted in jsdom the
 *     way an ordinary component can, and the property under test is the
 *     WORDS. A grep-shaped test is the honest instrument for a grep-shaped
 *     rule.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const files = {
  "error.tsx": readFileSync(join(root, "src/app/error.tsx"), "utf8"),
  "global-error.tsx": readFileSync(join(root, "src/app/global-error.tsx"), "utf8"),
};

/**
 * Phrases that assert a financial outcome. Each is a claim the boundary has
 * no way to check — it has already lost the render it would need to check it.
 *
 * Matched only in RENDERED copy, not in comments: the comments above these
 * components quote the old wording to explain why it was wrong, and a test
 * that cannot tell the difference would forbid documenting the mistake.
 */
const FORBIDDEN = [
  // ── v1: outright claims that no money moved ──────────────────────────────
  /no money has moved/i,
  /no money was taken/i,
  /nothing has been charged/i,
  /nothing was charged/i,
  /no payment .{0,30}has been lost/i,
  /your payment (?:is|was) safe/i,
  /you have not been charged/i,
  /you won'?t be charged/i,
  /you will not be charged/i,
  /payment did ?n'?o?t go through/i,

  /**
   * ── v2: absolutes about the FUTURE, which is the subtler version ─────────
   *
   * "so you never pay twice" and "safe to retry" read as caution rather than
   * as claims, and they are claims: this boundary cannot guarantee the
   * outcome of an action it never saw. Checking `/orders` reduces the risk of
   * a duplicate attempt; nothing here can make it impossible.
   */
  /never pay twice/i,
  /won'?t pay twice/i,
  /safe to retry/i,
  /safe to try again/i,
  /no duplicate/i,
];

/**
 * Strip comments, then COLLAPSE WHITESPACE.
 *
 * ⚠️  THE COLLAPSE IS NOT TIDINESS — WITHOUT IT THIS TEST HAS THE HOLE IT
 *     EXISTS TO CLOSE.
 *
 *     Found by the meta-test below failing: the sentence "no money has
 *     moved" is wrapped across two lines in a comment, so `/no money has
 *     moved/` did not match it. The same is true of RENDERED copy — JSX
 *     prose wraps constantly, and Prettier will happily break a forbidden
 *     phrase across a newline.
 *
 *     So without this, somebody could reintroduce the exact claim and the
 *     test would pass, purely because of where the line happened to break.
 */
function renderable(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/^\s*\/\/.*$/gm, " ")
    .replace(/\s+/g, " ");
}

/** Same collapse, comments kept — for asserting on what the comments say. */
const flat = (src: string) => src.replace(/\s+/g, " ");

describe("error boundaries never claim what they cannot verify", () => {
  for (const [name, src] of Object.entries(files)) {
    const body = renderable(src);

    it(`${name} makes no unprovable financial claim`, () => {
      const hits = FORBIDDEN.filter((re) => re.test(body)).map((re) => re.source);
      expect(hits, `${name} asserts a payment outcome it cannot check`).toEqual([]);
    });

    it(`${name} tells the learner their action may already have counted`, () => {
      // The honest replacement. Without this the test above could be
      // satisfied by deleting the reassurance entirely and saying nothing,
      // which leaves somebody mid-payment with no guidance at all.
      expect(body).toMatch(/may already have been recorded/i);
    });

    it(`${name} points at where to check before retrying`, () => {
      expect(body).toMatch(/your payments/i);
      expect(body).toMatch(/\/orders/);
    });

    it(`${name} does not apologise for faults it cannot attribute`, () => {
      /**
       * "This is a fault on our side, not something you did" was in an
       * earlier draft. A route boundary is also reached by a dropped
       * connection, a browser extension or a provider outage — so the
       * sentence is sometimes simply false, and accepting blame we cannot
       * establish is not candour.
       */
      expect(body).not.toMatch(/fault on our side/i);
      expect(body).not.toMatch(/not something you did/i);
    });
  }

  it("the comments explaining the old wording are still allowed to quote it", () => {
    // Guards the test itself: if `renderable()` stopped stripping comments,
    // the suite would fail on files that are correct, and the obvious "fix"
    // would be to delete the explanation of why the copy changed.
    expect(flat(files["error.tsx"])).toMatch(/no money has moved/i);
    expect(renderable(files["error.tsx"])).not.toMatch(/no money has moved/i);
  });
});
