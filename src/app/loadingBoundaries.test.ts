/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A LOADING BOUNDARY ABOVE A notFound() TURNS IT INTO A SOFT 404
 * ═══════════════════════════════════════════════════════════════════════
 *  `loading.tsx` makes Next wrap that segment's whole subtree in a Suspense
 *  boundary. The boundary FLUSHES THE RESPONSE so the fallback can paint —
 *  which commits HTTP 200 before the page body runs. Any `notFound()`
 *  underneath then cannot set the status.
 *
 *  With a root `loading.tsx` this app answered **200** for every single
 *  `notFound()` — including `/mentors/[id]`, which is public and indexable —
 *  and the not-found content was not even in the server HTML; it resolved
 *  client-side. Verified in a production build, in both directions:
 *
 *      root loading.tsx present  → 6 of 6 notFound() routes answered 200
 *      root loading.tsx removed  → 6 of 6 answered 404, real pages still 200
 *
 *  The rule that follows is mechanical, so it is a test rather than a note:
 *  a segment may have a `loading.tsx` only if NOTHING beneath it calls
 *  `notFound()`. That is why the root one is gone and /discover, /search and
 *  /progress have their own.
 *
 *  ⚠️  If this test fails you have not broken a convention — you have
 *      silently made some part of the site return 200 for pages that do not
 *      exist. Move the loading.tsx down, or drop it.
 */
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "fs";
import { join, relative } from "path";

const APP = join(process.cwd(), "src", "app");

function walkDirs(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) { out.push(p); walkDirs(p, out); }
  }
  return out;
}

/**
 * ⚠️  COMMENTS MUST COME OUT FIRST. Without this the check flagged
 *     discover/loading.tsx against ITSELF, because the comment explaining
 *     this very rule contains the words it searches for. A checker that
 *     reports its own documentation gets switched off.
 */
const stripComments = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");

function subtreeCallsNotFound(dir: string): string | null {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) {
      const hit = subtreeCallsNotFound(p);
      if (hit) return hit;
    } else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) {
      if (/\bnotFound\(\)/.test(stripComments(readFileSync(p, "utf8")))) {
        return relative(APP, p).replace(/\\/g, "/");
      }
    }
  }
  return null;
}

describe("loading boundaries never sit above a notFound()", () => {
  it("there is no root loading.tsx", () => {
    // The whole app is beneath the root, and ~30 pages under it call
    // notFound(), so a root boundary breaks every one of them at once.
    expect(existsSync(join(APP, "loading.tsx"))).toBe(false);
  });

  it("every loading.tsx has a notFound()-free subtree", () => {
    const offenders: string[] = [];
    for (const dir of walkDirs(APP)) {
      if (!existsSync(join(dir, "loading.tsx"))) continue;
      const culprit = subtreeCallsNotFound(dir);
      if (culprit) {
        offenders.push(
          `${relative(APP, dir).replace(/\\/g, "/")}/loading.tsx would soft-404 ${culprit}`
        );
      }
    }
    expect(offenders).toEqual([]);
  });

  it("the segments that do have one are still there, so the fix did not just delete the loading UX", () => {
    // Guards against "fixing" the soft 404 by removing every spinner: the
    // busy browse pages keep theirs, because nothing under them 404s.
    for (const seg of ["discover", "search", "progress"]) {
      expect(existsSync(join(APP, seg, "loading.tsx"))).toBe(true);
    }
  });
});
