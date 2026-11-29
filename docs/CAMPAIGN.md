# The campaign — one command, one verdict

```bash
npm run campaign
```

Runs every suite this repository has, in dependency order, and prints one
summary table, one verdict line, and a machine-readable `campaign-results.json`.

Implemented by `scripts/run-campaign.mjs`. It orchestrates existing runners; it
does not reimplement any of them.

---

## Why it is shaped the way it is

The recurring defect in this project is **a check that cannot fail being
reported as evidence** — a `VALIDATE CONSTRAINT` that no-ops, a sweep missing
the one SQLSTATE its target family raises, `session.enrolled === true` asserted
on a field that does not exist, a filtered screenshot run that captured **zero**
shots and still printed "every page fits its viewport".

Every one of those is green. So a runner that adds up exit codes is not a safety
net, it is a louder way to be wrong. Four rules follow.

**1. Three states, never two.**

| State | Meaning |
|---|---|
| `PASS` | the step ran, did measurable work, and that work was good |
| `FAIL` | the step ran and something was wrong — **including exiting 0 having done nothing** |
| `SKIPPED` | the step did not run, and the reason is printed |

`SKIPPED` never contributes to a green total and never disappears from the
verdict line. "12 passed" and "12 passed, 3 skipped" are different claims.

**2. Zero units of work is a failure.** Each step declares what it produces —
tests, scenarios, journeys, probes, screenshots, assertions — and the count is
**parsed out of the child's own report**, not inferred from its exit code. Zero
fails. So does a count that cannot be found at all: an output format that
changed is a measuring apparatus that stopped measuring, and the runner fails
closed on that (rule 7) rather than printing a tick.

Steps with no countable unit — `typecheck` either compiles or it does not —
print `-` in the COUNTS column, and the legend under the table says `-` is not
zero.

**2b. And the aggregate obeys its own rule.** A campaign in which **no step
passed** exits non-zero and says `THE CAMPAIGN PROVED NOTHING`. `--only
typoed-name` used to select nothing, file all 28 steps as skipped, and exit 0
reporting "no failures" — the zero-screenshot sweep again, one level up.

**3. A step that cannot fail is filed `SKIPPED`, not `PASS`.**
`probe:razorpay-route` prints HTTP responses and never sets an exit code. It is
a useful diagnostic and it is not evidence, so it runs, its output is shown, and
it is recorded as skipped with that as the reason.

**4. Output streams.** A run that reports nothing until it finishes reports
nothing when it hangs — and this run takes over an hour. Child output is echoed
live, and a step silent for a minute gets a heartbeat, so "still working" is
distinguishable from "wedged".

---

## What runs, in order

### 1. Static — no server

`verify:framework` · `typecheck` · `lint` · `verify:migrations` ·
`verify:replay` · `verify:redefinitions` · `verify:flag-parity` ·
`docs:verify` · `a11y:scan` · `verify:contracts` · `verify:copy`

### 2. Unit

`test:unit` — vitest. Work unit: tests.

### 3. Real Postgres, no server

`test:db` — cucumber against PGlite. Work unit: scenarios.

### 4. Flag matrices — every flag, on and off

The owner asked specifically for the on/off combinations. Seven suites cover
this and they split by whether they need a server:

| Step | What it is | Runs |
|---|---|---|
| `flags:coverage` | **new here** — does the matrix actually cover the flags that exist? | static |
| `test:v21-flags` | JS model of the V21 on/off behaviour | static |
| `test:v22-flags` | JS model of the V22 off/on/off behaviour | static |
| `verify:flag-pages` | every flag-reading page declares `force-dynamic` | static |
| `verify:flag-chain-impact` | measures parent/child suppression | static, **assertionless → SKIPPED** |
| `probe:flags` | real flag toggled in real Postgres, re-read over HTTP, per persona | inside `probes` |
| `probe:flag-hierarchy` | ancestor suppression, over HTTP | inside `probes` |
| `probe:flag-ui` | the flag console, over HTTP | inside `probes` |

> **The model tests are not the matrix.** `test:v21/v22` assert a JavaScript
> model of the on/off behaviour against itself — their own headers say so. They
> prove the model self-consistent and nothing about the app. `probe:flags` is
> the one that toggles a real flag in a real database and re-reads the
> **resolved** value over HTTP. Both are worth running; only the second is
> evidence about the product.

> **The three HTTP matrices are not duplicated as their own steps.** They are
> `probe:*` scripts, and `run-all-probes.mjs` discovers those **dynamically**
> from `package.json`, so the sweep already runs all three. Lifting them out
> would mean either running the most expensive probe in the repo twice, or
> passing the sweep `--skip flag` — which would displace `--skip razorpay` and
> let the sweep reach `api.razorpay.com` ungated, because `run-all-probes`
> takes exactly **one** skip pattern. So the sweep keeps them and the `probes`
> step parses its per-probe `PASS`/`FAIL` lines back out, giving each one its
> own row in the summary and in `campaign-results.json`. Visibility without
> duplication. If the sweep's own `N/M` total and the number of per-probe lines
> disagree, the step **fails** rather than picking a favourite.

#### Are new flags picked up dynamically?

**Yes, and `flags:coverage` asserts it rather than assuming it.**
`probe-persona-flag-matrix.mjs` builds its flag list at runtime from
`map-flag-surfaces.mjs --json`, which is itself derived by reading `src/app`
for `isEnabled("…")` calls. There is no hardcoded list anywhere in the chain, so
a flag added on another branch enters the matrix as soon as a surface reads it.

But dynamic is not complete, and the gap is silent — which is why the step
exists and prints the real fraction:

| Category | Meaning for the matrix |
|---|---|
| **probeable** | has a statically-addressable surface → **this is what `probe:flags` exercises** |
| **dynamic-only** | read only behind a `[id]` route → the matrix filters it out, silently |
| **unreferenced** | declared in `mock-data/feature_flags.csv` but read by no page or route → zero coverage |

Measured 30 Sep 2026: **181 declared, 98 referenced, 62 probeable, 36
dynamic-only, 83 unreferenced.** So "every flag, on and off" is really *62 of
181*. The step names every flag in the last two categories, records all three
lists in `campaign-results.json` so runs can be diffed, and carries the
fraction as a note on the summary table. It does **not** fail on uncovered
flags: most of the 181 are uncovered today, that is a pre-existing condition
rather than a regression, and a campaign that is red from its first run gets
ignored by its second.

### 5. Server-dependent

`seed:refresh` runs **first**, then the runner starts
`node scripts/dev-pglite.mjs -p 3000` itself and polls `/api/health` until it
answers `status: "up"`.

> **The seed is refreshed before the server boots, not after.** `shoot` refuses
> on a drifted demo seed, and pglite loads the CSVs **at boot**. Refreshing
> underneath a running server changes the files and nothing else — the server
> keeps serving the dataset it read at startup, so the shots are stale and the
> drift check passes anyway. Order matters more than the individual steps.

> **The health check asserts `driver === "pglite"`.** A server that is up on the
> mock proves nothing: the mock reimplements the RPCs in TypeScript and enforces
> no RLS at all, so everything downstream would pass and nothing would be
> demonstrated. This is the single most valuable assertion in the file.

#### Then `warmup`, before anything timed

A previous run had the monkey **time out at 45s against a 17.7s cold Turbopack
compile**. That step was not measuring the app, it was measuring the compiler —
and the cost fell entirely on whichever step happened to touch a route first.

So once the server reports healthy, the runner GETs **every non-dynamic page
under `src/app`** (91 routes as of 30 Sep 2026, derived by walking the tree —
not a hand-kept list) plus `/api/health` and `/api/config`, discards each body,
and logs what it is doing and why. Sequential, deliberately: parallel cold
compiles contend for the same single-threaded bundler and make the wall clock
worse.

`warmup` is **arrangement, not evidence**. A non-200 still compiled the route,
which is the whole point, so nothing here can fail the campaign — a route that
answers 404 or 500 is the next step's finding to report. It is bounded by
`--warmup-budget` (default 600s) and says so loudly if the budget runs out with
routes still cold. `npm run campaign --  --no-warmup` turns it off.

Inspect the list without booting anything: `node scripts/run-campaign.mjs --list`.

Then, against that server:

| Step | Runner | Work unit |
|---|---|---|
| `journeys` | `scripts/journey-ui.mjs` | journeys (passed + failed + blocked) |
| `monkey` | `scripts/monkey.mjs` | actions |
| `probes` | `scripts/run-all-probes.mjs` | probes |
| `seed:recheck` | in-process | — (arrangement) |
| `shoot` | `scripts/shoot-screens.mjs` | screenshots |

> **`seed:recheck` exists because `shoot` would otherwise probably refuse to
> run at all — and it is the last and most expensive step in the campaign.**
>
> `shoot-screens.mjs` aborts before launching a browser if the demo seed has
> drifted more than **0.15 days, about three and a half hours**. That is not a
> lot: `seed:refresh` runs before the server boots, and then the journeys, the
> monkey and ~45 probes all run before `shoot` is reached. On the measured
> timings that sequence can comfortably exceed 3.6h.
>
> Refreshing the seed alone is not enough — pglite reads the CSVs **at boot**,
> so the running server would keep serving the stale dataset while shoot's
> drift check, which reads the *file*, passed. That combination is worse than
> the failure, because it is green. So `seed:recheck` re-measures the drift and,
> if it has gone stale, refreshes the seed, **restarts the server** and re-warms
> the routes. When the seed is still fresh it does nothing and says so.
>
> The 0.15 threshold is mirrored from `refresh-seed-clock.mjs` and
> `shoot-screens.mjs`. Those two drifted apart once already, and the result was
> a sweep that refused to run while the fix it recommended did nothing.

The server is killed **as a process tree** at the end (`taskkill /t` on Windows),
and the runner re-checks the port afterwards and says so if something outlived
the kill.

Blocked journeys and skipped device profiles are surfaced as notes on an
otherwise-passing step. They are not failures — the underlying runner makes that
judgement and its exit code stands — but the number is lifted into the table so
it cannot go quiet the way "63 passed / 0 failed" once did over a product nobody
could buy anything on.

### 6. External, credential-gated

`probe:razorpay-live` and `probe:razorpay-route` reach `api.razorpay.com` with
test keys. They **skip loudly, naming the missing variable**, when
`RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` are absent from both the environment
and `.env.local`.

> `run-all-probes.mjs` excludes `probe:razorpay-live` from its sweep but **not**
> `probe:razorpay-route`, so a plain `npm run probes:all` silently reaches the
> real gateway. The campaign passes `--skip razorpay` to the sweep so every
> external call happens in exactly one labelled, gated place.

---

## Flags

| Flag | Effect |
|---|---|
| `--only <pat>[,<pat>]` | run only steps whose id contains one of the patterns |
| `--skip <pat>[,<pat>]` | exclude steps whose id contains one of the patterns |
| `--port <n>` | server port, default 3000 |
| `--no-server` | skip the server block entirely |
| `--no-razorpay` | skip the external block |
| `--no-warmup` | skip the route warmup (the timed steps then pay the compile) |
| `--warmup-budget <s>` | cap on the warmup, default 600 |
| `--probe-timeout <s>` | per-probe cap handed to the sweep, default 600 |
| `--server-timeout <s>` | how long to wait for `/api/health`, default 420 |
| `--quiet` | do not echo child output |
| `--log` | also write `campaign-log.txt` |
| `--out <file>` | results file, default `campaign-results.json` |
| `--list` | print the steps and the warmup targets, then exit |

Re-running one part:

```bash
node scripts/run-campaign.mjs --only monkey                  # one step, server and all
node scripts/run-campaign.mjs --only typecheck,lint          # two static steps
node scripts/run-campaign.mjs --skip shoot,journeys          # everything but the slow two
node scripts/run-campaign.mjs --no-server --no-razorpay      # static + unit + db + flags
```

`--only` never strips the arrangement out from under a step that needs it:
`--only monkey` still runs `seed:refresh`, starts the server and warms the
routes. The arrangement is decided by whether any **server-group** step is
selected, not by the filter — a literal reading of the filter would leave the
one step you asked for skipped "because the server is not up".

`--probe-timeout` defaults to 600s rather than the sweep's own 360s, because
`probe:input-validation`, `probe:live-room`, `probe:money-recovery` and
`probe:page-height` have each honestly exceeded 360s. A timeout that fires on a
working probe is a false red, which is worse than a slow run.

If the requested port is already held the runner moves to the next free one and
**says so loudly**, because a handful of probes hardcode `:3000` instead of
reading the environment and would then measure the other server.

---

## `campaign-results.json`

Written every run, so a later run can diff against it.

```jsonc
{
  "startedAt": "…", "finishedAt": "…", "durationMs": 0,
  "host": { "node": "…", "platform": "…", "cwd": "…" },
  "base": "http://127.0.0.1:3000",
  "verdict": {
    "passed": 0, "failed": 0, "skipped": 0,
    "ok": true,          // no failures AND at least one step passed
    "complete": true,    // no failures AND no skips
    "ranNothing": false, // true when zero steps passed — a failure
    "line": "… passed · … failed · … skipped (…)"
  },
  "steps": [
    {
      "id": "test:unit", "group": "unit", "status": "pass",
      "exitCode": 0, "durationMs": 0,
      "counts": { "files": 0, "passed": 0, "total": 0 },
      "work": { "unit": "tests", "value": 0 },
      "reason": null,
      "outputTail": ["…"]   // present on anything that did not cleanly pass
    },
    {
      "id": "flags:coverage", "group": "flags", "status": "pass",
      "counts": { "declared": 181, "referenced": 98, "probeable": 62,
                  "dynamicOnly": 36, "unreferenced": 83 },
      // the three lists in full, so two runs can be diffed to confirm a
      // newly added flag actually entered the matrix
      "detail": { "probeable": ["…"], "dynamicOnly": ["…"], "unreferenced": ["…"] }
    },
    {
      "id": "probes", "group": "server", "status": "pass",
      "counts": { "passed": 44, "total": 45, "failedProbes": 1 },
      // lifted back out of the sweep's own per-probe lines
      "subProbes": [ { "id": "probe:flags", "status": "pass", "durationMs": 0 } ]
    }
  ]
}
```

`ok` and `complete` are deliberately separate. A run with no failures and three
skips is `ok: true, complete: false`, and reporting it as a clean sweep would be
the same class of mistake this file exists to prevent.

The process exits non-zero if anything **failed**, or if **nothing passed**.
Skips alone do not change the exit code — they change the verdict line, which is
where a human reads them.

---

## Known gaps in the campaign itself

- **`a11y:scan` has no work unit.** It reports findings but never says how many
  files it scanned, so "no findings" over zero files is indistinguishable from
  "no findings" over four hundred — the exact filtered-screenshot trap. The step
  is recorded with `work: null` and this note rather than a count it cannot
  honestly produce.
- **`typecheck`, `lint`, `verify:framework` and `verify:flag-parity` are boolean
  checks.** Their exit code is the only evidence available.
- **`verify:flag-chain-impact` cannot fail.** `measure-flag-chain-impact.mjs`
  ends on a `console.log` and never touches `process.exitCode` — it even prints
  `(none parsed — check the regex against 160)` and still exits 0. It measures;
  it does not judge. Filed `SKIPPED` with that as the reason, same as
  `probe:razorpay-route`.
- **`probe:flags` covers 62 of 181 declared flags.** See *Flag matrices* above.
  `flags:coverage` names the other 119 every run; it does not fail on them.
- **`enablePoolFaq` was dynamic-only on 30 Sep 2026.** It is read by a surface
  only behind a dynamic `[id]` route, which the flag matrix could not request.
  1 Oct 2026: `map-flag-surfaces.mjs` now carries a fixture table, so 32 of the
  36 dynamic-only flags resolve to a concrete seeded id; the 4 still blind have
  header-only seed tables and so no real id to use. `flags:coverage` names them.
- **LeadOps has no feature flag, on purpose.** It lives at `/sales` behind its
  own credential (`SALES_LOGIN_*`), outside `/admin`, and an unset credential
  makes the page 404 — a stronger default-off than a flag. An earlier version of
  this file listed `enableLeadOps` as "landing"; it never will, and its absence
  from `feature_flags.csv` is correct, not a gap.
- **`warmup` cannot fail and is not meant to.** It reports unreachable routes
  and moves on. If warming a route reveals a real 500, the step that asserts on
  that route is what should say so.
- **The campaign does not run `test:e2e`** (needs a real Supabase project),
  `probe:concurrency` or `probe:cross-tenant` (both need Supabase — PGlite has no
  `authenticated` role and is single-connection).
- **27 of the 72 `scripts/probe-*.mjs` files are not wired to any npm script**,
  so the sweep cannot see them. The campaign runs what `run-all-probes.mjs`
  enumerates from `package.json`, which is the `probe:*` scripts only.
