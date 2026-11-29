/**
 * Cucumber profiles.
 *
 * CommonJS on purpose: package.json has no "type": "module", so .cjs is
 * unambiguous, and `requireModule: tsx/cjs` lets the step definitions be
 * TypeScript without a build step or a NODE_OPTIONS incantation that
 * behaves differently on Windows.
 *
 * `strict: true` is non-negotiable — an undefined or pending step must fail
 * the run, never be quietly skipped.
 *
 * Which means specified-but-not-yet-automated scenarios need an explicit
 * exclusion rather than a silent one.
 *
 * ⚠️  THE TAG IS `@spec`, NOT `@pending` — RENAMED DELIBERATELY (Sprint 8).
 *
 *     "Pending" framed 261 scenarios as a backlog, and a backlog invites
 *     someone to plan a sprint around clearing it. They are a
 *     SPECIFICATION: unexecuted, they still tell the next reader what every
 *     rule is meant to do, and that is most of their value. Nobody should
 *     be writing step definitions for all 261.
 *
 *     What IS worth automating is one end-to-end paid pooled session
 *     against real Postgres — see docs/sprint8-spec.md Part 0.
 *
 * `npm run test:spec` lists what the specification covers, so the scope
 * stays visible instead of merely absent. `npm run test:spec:list` writes
 * the same set as `reports/spec-scenarios.tsv` — file, line, priority, and
 * whether each test case's steps already have definitions (and in which
 * world) — read from source, so it loads no world and never fails a build.
 *
 * The forged-cookie scenario is selected by name rather than by tag: it is
 * tagged `@p1 @security`, and so are several scenarios that are not
 * implemented yet, so no tag expression can isolate it.
 */
/**
 * ⚠️  SET BEFORE ANY PROFILE LOADS, BECAUSE THIS FILE IS THE ONLY THING
 *     EVERY PROFILE SHARES. `tests/support/` is not loaded by the `db`
 *     profile (see the long note below), so the variable cannot live there.
 *
 *     Cucumber sets neither `NODE_ENV=test` nor `MOCK_DATA_DIR`, so without
 *     this a step that writes a LeadOps row writes it into `leadops-data/` —
 *     real leads, not re-seedable. See `src/lib/db/dataDirs.ts`.
 *
 *     This covers work done IN THIS PROCESS (the PGlite world, any step
 *     touching the store directly). A browser profile drives a server it did
 *     not start, and only that server's environment decides where its writes
 *     land — start it with LEADOPS_DATA_DIR set.
 */
process.env.LEADOPS_DATA_DIR = process.env.LEADOPS_DATA_DIR || ".leadops-test-data";

const common = {
  requireModule: ["tsx/cjs"],
  require: ["tests/support/**/*.ts", "tests/steps/**/*.ts"],
  paths: ["tests/features/**/*.feature"],
  strict: true,
  format: [
    "summary",
    "progress-bar",
    "html:test-results/cucumber-report.html",
    "json:test-results/cucumber-report.json",
  ],
  formatOptions: { snippetInterface: "async-await" },
  worldParameters: {},
};

/**
 * `not @db`: a @spec scenario that was automated on the database world keeps
 * its @p1/@smoke tags, and its steps exist only in tests/db-support/ — the
 * browser world would fail it as undefined under `strict`. (First case:
 * waitlist.feature "Full session offers the waitlist", @p1 @smoke @db.)
 */
const RUNNABLE = "@p1 and @smoke and not @spec and not @db";

/**
 * ⚠️  THE DATABASE PROFILE LOADS ONLY ITS OWN SUPPORT, AND THAT IS THE POINT.
 *
 *     These scenarios assert on Postgres's own behaviour through PGlite: no
 *     network, no project, no keys. Inheriting `common` would drag in the
 *     browser world and its lifecycle for a suite that never opens a browser.
 *
 *     `strict: true` still applies. An undefined step here must fail, because
 *     a skipped access-control assertion is indistinguishable from a passing
 *     one in a summary.
 *
 * ⚠️  ITS WORLD LIVES IN `tests/db-support/`, NOT `tests/support/`, AND THE
 *     SEPARATION IS LOAD-BEARING IN BOTH DIRECTIONS.
 *
 *     `common.require` globs `tests/support/**`, so while `pgliteWorld.ts`
 *     sat there it was loaded into the BROWSER profiles too — and its
 *     `Before` hook ran against `MentorPoolWorld`, which has no `ids`:
 *
 *         TypeError: Cannot read properties of undefined (reading 'clear')
 *             at MentorPoolWorld.<anonymous> (pgliteWorld.ts:208)
 *
 *     Every smoke scenario failed in that hook before its first step. It
 *     had been invisible only because `env.ts` used to throw earlier still,
 *     so the run never got this far — fixing one blocker exposed the next.
 *     A glob cannot express "everything except this file", so the file moved.
 *
 *     ⚠️  AND ITS STEPS MOVED TOO, because moving the world alone did not
 *         work: `tests/steps/pgliteRls.steps.ts` was still matched by
 *         `tests/steps/**` and IMPORTED the world, so
 *         `setWorldConstructor(PgliteWorld)` and its BeforeAll ran in the
 *         browser profiles as an import side effect — the smoke run even
 *         printed "[pglite] real Postgres booted" before failing with
 *         `this.attachContext is not a function` on a PgliteWorld.
 *
 *         Both halves of this suite therefore live in `tests/db-support/`.
 *         A `setWorldConstructor` at module scope means the file that holds
 *         it can never sit in a glob shared with another world.
 *         (They are now `dbWorld.ts` and `rls.steps.ts`; `pgliteWorld.ts`
 *         was renamed when the QA target below was added.)
 *
 * ⚠️  ONE SUITE, TWO TARGETS. The same step definitions run against:
 *
 *       DB_TARGET=pglite  (default)  `npm run test:db`     — profile `db`
 *           in-process Postgres, every migration applied at boot, no
 *           network. Cannot see grants: it re-grants EXECUTE on everything.
 *       DB_TARGET=qa                 `npm run test:db:qa`  — profile `db-qa`
 *           the real Supabase QA project via SUPABASE_DB_URL_QA (.env.local).
 *           Refused unless public.environment_marker = 'qa' and the URL is
 *           not production's project. EVERY SCENARIO IS ONE TRANSACTION,
 *           ROLLED BACK — nothing is ever committed to QA. People are the
 *           seeded personas, by their mock-data ids.
 *
 *     The target is chosen by `worldParameters.dbTarget` here or by the
 *     DB_TARGET environment variable; if both are set they must agree, or
 *     the run refuses (tests/db-support/dbWorld.ts). `DB_TARGET=qa` with
 *     the plain `db` profile works too — the tags below follow it.
 *
 *     `@pglite-only` marks a scenario that cannot run on QA, with its reason
 *     on the line above it in the feature file. Both QA routes exclude it,
 *     and a Before hook fails it if a hand-written --tags lets it through.
 *
 *     See tests/db-support/README.md.
 */
const DB_TARGET = (process.env.DB_TARGET || "").trim().toLowerCase();
const DB_TAGS = "@db";
const DB_QA_TAGS = "@db and not @pglite-only";

/**
 * ⚠️  A FEATURE PATH ON THE COMMAND LINE MUST NARROW THE RUN, AND CUCUMBER
 *     DOES NOT DO THAT BY ITSELF: it CONCATENATES a profile's `paths` with
 *     the CLI's, so `--profile db tests/features/waitlist.feature` ran every
 *     @db scenario in the folder (measured: the 12 RLS ones, none of the
 *     file named). So when the command line names a `.feature` (optionally
 *     `:LINE`), the db profiles contribute no paths of their own.
 */
const CLI_NAMES_FEATURES = process.argv.slice(2).some((a) => /\.feature(:\d+)*$/i.test(a));

const database = {
  requireModule: ["tsx/cjs"],
  require: ["tests/db-support/**/*.ts"],
  paths: CLI_NAMES_FEATURES ? [] : ["tests/features/**/*.feature"],
  tags: DB_TARGET === "qa" ? DB_QA_TAGS : DB_TAGS,
  strict: true,
  format: ["summary", "progress-bar"],
  formatOptions: { snippetInterface: "async-await" },
  // Absent unless DB_TARGET names one, so the environment alone decides.
  worldParameters: DB_TARGET ? { dbTarget: DB_TARGET } : {},
};

const databaseQa = {
  ...database,
  tags: DB_QA_TAGS,
  worldParameters: { dbTarget: "qa" },
};

module.exports = {
  default: { ...common, tags: RUNNABLE },
  smoke: { ...common, tags: RUNNABLE },
  db: database,
  "db-qa": databaseQa,

  // Security regression: proves the active_role cookie is not an authority.
  forged: { ...common, name: ["A forged role cookie grants nothing"] },

  // Retry once in CI: these tests cross a network to Supabase, and a single
  // retry separates flake from failure without hiding a real regression.
  ci: { ...common, tags: RUNNABLE, retry: 1, parallel: 2 },

  // Reports the size of the written specification. Deliberately does NOT
  // inherit `common`: it loads no support files, because tests/support/
  // demands real Supabase credentials and this profile only needs to read
  // the feature files. Dry run, so it never fails a build.
  //
  // `pending` is kept as an alias so an existing script or muscle memory
  // does not break on the rename.
  spec: {
    requireModule: ["tsx/cjs"],
    paths: ["tests/features/**/*.feature"],
    tags: "@spec",
    dryRun: true,
    strict: false,
    format: ["summary"],
  },
  pending: {
    requireModule: ["tsx/cjs"],
    paths: ["tests/features/**/*.feature"],
    tags: "@spec",
    dryRun: true,
    strict: false,
    format: ["summary"],
  },
};
