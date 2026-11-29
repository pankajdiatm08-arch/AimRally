import { defineConfig } from "vitest/config";
import { fileURLToPath } from "url";

/**
 * Unit tests cover pure logic only — channel routing, copy, validation,
 * path building. Anything that needs a database or RLS belongs in the
 * cucumber suite, which runs against real Postgres.
 */
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  /**
   * The automatic JSX runtime, which is what Next compiles the app with.
   *
   * ⚠️  Without this, esbuild emits `React.createElement` and every
   *     component test fails with `ReferenceError: React is not defined` —
   *     the first thing that happened once `.test.tsx` was added to
   *     `include` above. Matching the app's runtime matters beyond the
   *     error: a test compiled differently from the code it covers can pass
   *     on behaviour the product does not have.
   */
  esbuild: { jsx: "automatic" },
  test: {
    environment: "node",
    /**
     * ⚠️  THE DEFAULT 5000ms WAS THE WHOLE "FLAKE", AND IT TOOK TWO
     *     SIGHTINGS TO FIND BECAUSE THE REASON WAS FILTERED OUT.
     *
     *     `auth/browser.test.ts` and `payments/readiness.test.ts` each
     *     failed once in a full run and passed alone in 70ms and 154ms.
     *     Both reported ~8.7s FILE durations, and in both the failing test
     *     was the FIRST in the file — which is where the module-graph
     *     transform and the dynamic Supabase SDK import land. Under
     *     contention (a pglite dev server plus a Playwright sweep plus a
     *     12-way vitest pool) that first window exceeded 5s.
     *
     *     Confirmed by reproducing the signature with `--testTimeout=1`:
     *     `× … > signInWithPassword` / `→ Test timed out in 1ms.` — the
     *     same test name, the same terse shape. I had been grepping for
     *     `FAIL|Tests`, which drops the `→ Test timed out` line, so twice
     *     I recorded "no root cause established" about something the
     *     runner had stated plainly.
     *
     * ⚠️  20s, NOT "BIG ENOUGH TO NEVER FAIL". These are pure-logic tests
     *     that run in milliseconds; 20s is ~130x the slowest of them, so a
     *     genuine hang still fails rather than sitting in CI. Raising this
     *     to a minute would trade one bad signal for a worse one.
     */
    testTimeout: 20_000,
    /**
     * ⚠️  `.tsx` WAS MISSING, AND ONE TEST FILE HAD NEVER RUN.
     *
     *     `Questions.component.test.tsx` — 77 lines asserting the pre-join
     *     question workflow, the sign-in fallback and that an answered
     *     pre-join question shows no asker identity — was invisible to
     *     every `npm run test:unit` since it was written, because the glob
     *     matched `.test.ts` only. `vitest run <that path>` answered "No
     *     test files found", which is how it surfaced.
     *
     *     A test file nobody runs is worse than no test file: it reads as
     *     coverage in the tree and in review, and its subject is free to
     *     regress. Found while adding a fourth case to it.
     */
    // scripts/lib/ui-review: the UI review loop's pure merge/parse logic
    // (docs/UI_REVIEW_LOOP.md). Listed by directory, not scripts/**, so no
    // other script's ad-hoc *.test file is swept in by accident.
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "scripts/lib/ui-review/**/*.test.ts"],
    env: {
      // Never write over mock-data/. Those CSVs are a dataset the developer
      // edits by hand in Excel, and a test run that rewrites them destroys
      // work with no warning.
      MOCK_DATA_DIR: ".vitest-mock-data",
      /**
       * And never write over leadops-data/ either.
       *
       * ⚠️  DELETION IS ONLY HALF THE RISK. A test that WRITES to the
       *     LeadOps store leaves a fabricated lead sitting in the
       *     salesperson's console, indistinguishable from a real one. The
       *     resolver also diverts on `NODE_ENV=test`, so forgetting this
       *     line is not fatal — but an explicit value is what somebody
       *     reading the config sees.
       */
      LEADOPS_DATA_DIR: ".leadops-test-data",
    },
  },
});
