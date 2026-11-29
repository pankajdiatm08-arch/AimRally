# Verification & completeness audit — 1 Oct 2026

Read-only audit. Harvested the owner's **own** messages for 29 Sep, 30 Sep and
1 Oct from the session transcript, built the ask list from those words, then
verified each against the tree and ran the static/unit gates.

**Method note.** The two in-repo transcript tools (`find-in-transcript.mjs`,
`messages-on-date.mjs`) both filter `type === "assistant"` and so cannot return
the owner's words at all. A streaming extractor in the session scratchpad
(`type === "user"`, dropping `isSidechain`, `isMeta`, `<system-reminder>`,
`<pasted_content>`, `<ide_selection>` and task notifications) pulled **59 owner
messages / 206 KB** out of the 214 MB file. The 214 MB file was never opened
directly.

Bash is unusable in this environment (`error launching git: The file or
directory is corrupted and unreadable`). Everything below is PowerShell output.

---

## 1. The honest headline

**28 distinct asks. 15 LANDED · 6 PARTIAL · 4 MISSING · 1 REFUTED · 2 COULD NOT VERIFY.**

The four MISSING items are all **evidence-production**, not product code:

| # | Missing | One-line proof |
|---|---|---|
| 15 | Screenshots of every page and journey, pass or fail | `screenshots/` holds **4 files**, all `desktop/coverage/1280-*`, all 09:58–09:59 today |
| 16 | A journeys folder that is not empty | **`journeys/` does not exist**; nor `journey-shots/`, nor `test-results/` |
| 21 | The 1 Oct 10:30 discovery pack | `src/components/discovery/cardBits.tsx` and `src/lib/dates.ts` **do not exist**; `PoolNeedLine`, `CardBadges`, `buildDiscoverBadges`, `safeDateInputValue` have **zero references** anywhere in `src/` |
| 26 | `docs/STATUS.md` re-sync | `docs:verify` fails 5 of 13 (figures in §3) |

**And one claim circulated as fixed that is not:** `npm run verify:flag-parity`
exits **1**, with 22 audience divergences. Detail in §3.

Two **stale `tests/REGRESSION.md` rows** describe a world migration 218 already
changed — see §4. Two **real code defects** found incidentally — see §5.

---

## 2. The ask table

Source for every ask is an owner message on 29 Sep – 1 Oct IST. Verdicts cite a
path + line, a migration, or command output.

| # | Ask (owner's words, condensed) | Verdict | Evidence |
|---|---|---|---|
| 1 | Verify the Next 16 revert was done properly | **LANDED** | `npm run verify:framework` exit 0 — it is the package-version consistency gate the external audit saw failing |
| 2 | "hey also change the name now AimRally" | **PARTIAL** | `src/config/brand.ts:46` `env("NEXT_PUBLIC_BRAND_NAME", "AimRally")` ✓. **Three residual literals**, §5 items 1–3 |
| 3 | "AR is fine" (lettermark) | **LANDED** | `public/icon.svg` — real attribute is `aria-label="AimRally"`, glyph `AR` on `#4338ca`. (The `aria-label="MentorPool"` that greps match is **inside the HTML comment**, history prose. Near-miss: I almost filed this.) |
| 4 | Pool FAQ, up to 15 creator-authored Q&A | **LANDED** | `214_pool_and_class_faq.sql:168–180` — `before insert` trigger, `if v_count >= 15 then raise exception 'FAQ_LIMIT_REACHED'`. A trigger, not a comment |
| 5 | "dnt allow to type their phone number or contact number or insta id … code should handle or suppress internally" | **LANDED, both layers** | TS: `src/lib/sessions/contentScan.ts` — `social_handle` kind (:83), `SOCIAL` regex covering `instagram.com│instagr.am│ig.me│fb│snapchat│discord` (:173), `phone_number` via `mobileFromRun` (:397). DB: `216_…:139–166` trigger `trg_faq_no_contact_details`. 216 asserts **both directions in-migration** — 6 strings it must refuse, 2 ordinary strings it must not — and `test:db` applies it clean |
| 6 | The escalated email-address decision | **LANDED** | Refused at both layers: `contentScan.ts:274–275` (`EMAIL`, `EMAIL_SPELLED_OUT`) and `216_…:98` + `:213` test case `ravi.upsc@gmail.com` |
| 7 | "leadops dont need flag" | **LANDED** | Zero `enable*(Lead│Sales│Growth)*` rows in `src/lib/db/mock/store.ts`; zero `flagEnabled│featureFlag│isEnabled(` references across `src/lib/leadops`, `src/app/sales`, `src/app/api/sales`. `217_leadops_leaves_the_admin_scope_model.sql` withdrew the `growth` scope 215 had added |
| 8 | "allow user to select or pass multiple platform and look for personas, hr/student/mentor" | **PARTIAL** | Multi-platform is real: `src/lib/leadops/registry.ts`, connectors for youtube/reddit/inbound, and `218_…:237` `raise exception 'VALIDATION_FAILED: choose at least one source to search'`. **Persona targeting (hr / student / mentor) not verified** — see §6 |
| 9 | LeadOps separate from admin, at `/sales` | **LANDED** | 8 files under `src/app/sales/`, 7 routes under `src/app/api/sales/`; **nothing** under `src/app/admin/` matching `lead│sales│growth` |
| 10 | "salesman username sas saleman12 and password salsesman34@" | **LANDED** | `.env.local` → `SALES_LOGIN_USERNAME=salesman12`, with `SALES_LOGIN_PASSWORD_SCRYPT` set (value not printed) |
| 11 | "leadops data in csv but it should never be overritten or delete by any way testing or your script" | **LANDED — the strongest work in this audit** | Separate store `leadops-data/` (9 CSVs + 9 `.journal.jsonl`), outside `mock-data/`. `src/lib/db/dataDirs.ts:112` **throws** if `LEADOPS_DATA_DIR` resolves inside the mock dataset. `src/lib/db/leadopsProtection.test.ts` asserts the destructive patterns are absent and (`:154–163`) catches the inverse mistake — a lead CSV left in `mock-data/`. `mock-reset.mjs`, `mock-snapshot.mjs`, `refresh-seed-clock.mjs`, `run-all-probes.mjs`, `run-campaign.mjs`, `test-parallel.mjs` each divert or warn |
| 12 | "audit_log.actor_id is NULL for every sales action" | **LANDED** | `218_…:139–146` adds `audit_log.actor_label` (CHECK 1–120 chars, partial index); `src/lib/leadops/gate.ts:35–47` returns `operator` and documents that every write must pass it. Deliberately **not** `actor_id` (uuid FK). **But the REGRESSION row still says otherwise** — §4 |
| 13 | "POST /api/sales/runs … belongs on the cron rail" | **LANDED** | `src/app/api/cron/sales-runs/route.ts` exists; `src/app/api/sales/runs/route.ts:64–73` records that until 218 it ran inline and now "writes ONE row and returns" under the same `CRON_SECRET` discipline. **REGRESSION row still says otherwise** — §4 |
| 14 | "delete the old and then new screenshot" | **PARTIAL** | Directory was cleared (only today's files present), so the delete half happened. The recapture half did not — see 15 |
| 15 | "no i want screenshot pass or fail" / "whatver testing is being done have it in screenshot" | **MISSING** | `screenshots/` = **4 PNGs**, all `desktop/coverage/`: `1280-root`, `1280-admin`, `1280-admin-analytics`, `1280-admin-branding`. No device profiles, no journeys, no pass/fail pairing |
| 16 | A journeys folder that is not empty | **MISSING** | `journeys/` **does not exist** |
| 17 | "test with both on and off comnnations of flags" | **PARTIAL** | The machinery exists and is wired: `test:v21-flags`, `test:v22-flags`, `probe:flags` (`probe-persona-flag-matrix.mjs`), `probe:flag-hierarchy`. **Not run by me** — reserved to the campaign |
| 18 | "whatever new features u are adding today have added admin on off also" | **PARTIAL by owner override** | FAQ has `enablePoolFaq` (214, ships `rollout='none'`) ✓. LeadOps deliberately has none, per ask 7 — the owner overrode this themselves |
| 19 | No Hindi UI copy (standing constraint) | **LANDED** | `verify:contracts` → `verify:copy` exit 0; no Devanagari in UI strings |
| 20 | "why was 'not a dating app' ever shown to a user" | **LANDED & answered** | `verify-v10`'s contract **required the literal**, so `/circles` rendered it. Contract now asserts the four properties and **forbids** the phrase in rendered copy. Row already in `REGRESSION.md` |
| 21 | 1 Oct 10:30 — `cardBits.tsx`, badge max 2, `PoolNeedLine`, `safeDateInputValue` | **MISSING** | Both target files absent; all four symbols have zero references in `src/` |
| 22 | Invite link must use the token, not the campaign id | **LANDED** | `src/lib/campaigns/service.ts:211` — `` `${input.origin}/invite/${token}` ``; `src/app/invite/[token]/page.tsx` exists |
| 23 | FAQ also on `/invite/[token]` | **COULD NOT VERIFY** | §6 |
| 24 | Render `mentor_outline` once a partner has accepted | **COULD NOT VERIFY** | §6 |
| 25 | 1 Oct 08:34 "one has we could not sign in page one has error" | **COULD NOT VERIFY** | §6 |
| 26 | Re-sync `docs/STATUS.md` | **MISSING** | `docs:verify` 5/13 fail; figures in §3 |
| 27 | "spin up ai agent which will check if we have not missed whatever we disucced" | **LANDED** | This register |
| 28 | Supervisor + coordinator agents | **REFUTED, correctly** | Subagents here have no channel to one another, so such an agent would fabricate status. Declined and recorded; a register was written instead |

### Two asks in the brief I was given that the owner never made in this window

Reported so they are not carried forward as debt:

- **"If you encounter more than one bug, stop, fix, and run."** The phrase
  appears in **no owner message** on 29 Sep – 1 Oct. Either it predates the
  window or it was a paraphrase.
- **"FAQ max of 15 … and a refusal to accept phone numbers"** is two asks, both
  real (4 and 5) — but the *15* came via a pasted spec, not typed by the owner.
  Implemented either way.

---

## 3. Suite results

All 18 requested suites were run. **16 pass, 2 fail.** Neither failure is
in-flight noise: both reproduce, and the second was re-run 24 minutes later
against an unchanged file.

| Suite | Exit | Detail |
|---|---|---|
| `typecheck` | **0** | clean |
| `lint` | **0** | "No ESLint warnings or errors" (plus a `next lint` deprecation notice) |
| `lint:gherkin` | **0** | 0 errors |
| `verify:framework` | **0** | |
| `verify:migrations` | **0** | |
| `verify:replay` | **0** | |
| `verify:redefinitions` | **0** | |
| `verify:routes` | **0** | clean |
| `verify:flag-links` | **0** | |
| `verify:rls-model` | **0** | |
| `a11y:scan` | **0** | |
| `map:flags` | **0** | |
| `verify:contracts` | **0** | all 17 sub-contracts; one advisory line to review at `src/app/orders/[id]/tranches/page.tsx:96` ("a dispute holds only its own tranche") |
| `test:unit` | **0** | **145 files / 2209 tests, all pass** (CLAUDE.md still says 1187) |
| `test:bridge` | **0** | 11 files / 101 tests. `STRUCTURAL BUGS 0` on both sweeps. Caveat in §5 item 7 |
| `test:db` | **0** | **12/12 scenarios**; pglite boots `219 migration(s), 228 tables, 300 policies, 120 triggers` |
| `docs:verify` | **1** | expected — figures below |
| `verify:flag-parity` | **1** | **not expected** — below |

### `verify:flag-parity` — exit 1, and the reason the claim went wrong

This was circulated as fixed ("`verify:flag-parity` at 181/181"). It exits 1.
Run twice, 11:00 and 11:24, byte-identical output.

```
  181 flag(s) in migrated Postgres, 181 in the mock CSV     <-- this line PASSES
  audience differs (22) — null INHERITS the master, so these
  resolve differently whenever the master is off:
      enableAccountRecovery.learner/.mentor/.anonymous      mock=null  database=true
      enableMentorFollows.learner/.mentor                   mock=null  database=true
      enable360Sessions.learner/.mentor/.anonymous          mock=false database=null
      enableOfflineConsultingPayments.learner/.mentor       mock=false database=null
      enableRuntimeTerminology.learner/.mentor/.anonymous   mock=null  database=false
      enablePhoneOtpLogin.learner/.mentor                   mock=null  database=true
      enableStandaloneChapterPricing.anonymous              mock=null  database=false
      enableIdleSessionTimeout.learner/.mentor              mock=null  database=true
      enableMentorReconfirmation.learner/.mentor            mock=null  database=true
      enableStandingPoolRequests.learner                    mock=null  database=true
      enableQuickMatch.learner                              mock=null  database=true
  22 divergence(s). 0 of them are the severe direction.
  run with --fix to rewrite the mock CSV from the database
EXITCODE=1
```

**`181/181` and `exit 1` are both true at once.** `181/181` is the flag-*count*
check and it passes; the **audience** comparison below it is what fails. Reading
the reassuring line instead of the exit code is this repository's signature
defect, aimed at itself.

**MISSING, not a regression.** `scripts/verify-flag-parity.ts` was last written
**29 Sep 09:46** — untouched today, so nothing "fixed an hour ago" touched it.
`mock-data/feature_flags.csv` was last written **1 Oct 10:14** and did not move
between my two runs: the alignment covered the count, not the audience columns.
Half-landed, not undone.

Severity is genuinely low — the script itself says `0 of them are the severe
direction`, and every divergence is `null` ⇄ an explicit value. But per
CLAUDE.md `null` inherits the master, which is exactly how
`enableCohorts.learner_enabled` bit before. **The defect to correct is the
claim more than the flags.**

### `docs:verify` — measured figures for the re-sync

5 of 13 failed, as expected. `STATUS.md` is not mine to edit.

| Metric | STATUS.md says | Tree measures |
|---|---|---|
| Migrations | 217 | **219** |
| DB functions | 814 | **823** |
| Triggers | 120 | **121** |
| API route files | 265 | **266** |
| TypeScript files / lines | 971 / 161 809 | **981 / 166 416** |

Already correct: tables 228, RLS policies 327, pages 126, mock CSV tables 227,
coverage summary (60 features), no duplicated paragraphs, all 79 referenced
`npm run` commands exist of 155 defined, all 44 doc/script pointers resolve.

**Migrations 221 and 222 are not in the tree.** Highest-numbered file is
**220**; `219` does not exist in any form (see §5 item 6).

**And the two measuring systems disagree.** `docs:verify` counts **327 policies
/ 121 triggers** from SQL text; pglite reports **300 / 120** from the live
catalog. One of the two is not measuring what its label says. Not necessarily a
bug — but do not quote either number as "the" figure until it is reconciled.

---

## 4. `tests/REGRESSION.md` — rows owed, drafted to paste

The six rows added today (payments guard, two contract-phrasing fixes, journey
harness, three refuted external P0s, rejected colour tokens) are **not**
re-drafted here.

### 4a. Two existing rows are now STALE and will mislead

Migration 218 changed both. Nothing in the file mentions `actor_label` or
`sales-runs` (0 hits each).

- **L1412 "THE RUN IS INLINE AND SHOULD NOT BE"** — marked `to write`. 218
  moved it: `src/app/api/cron/sales-runs/route.ts` exists and
  `api/sales/runs/route.ts` now enqueues one row. The row reads as open.
- **"A SHARED PASSWORD IN FRONT OF REAL PII HAS NO AUDIT TRAIL…"** — marked
  `accepted risk, documented`, and states the cookie username was "considered
  and rejected". 218 reversed that decision and added `actor_label`. As written
  it tells the next reader the log cannot name the operator, which is no longer
  true.

Both need amending rather than appending. Flagging rather than drafting, since
amending someone's reasoning is the author's call.

### 4b. Rows owed, drafted in the file's style

```markdown
| **FIFTEEN IS A TRIGGER, NOT A FORM VALIDATION — AND THE CAP IS PER POOL, NOT PER AUTHOR** | A pool or class may carry fifteen of its own FAQ entries. Enforcing that in the editor would have left `add_faq_entry` — a security-definer RPC reachable over PostgREST — accepting the sixteenth, and the organiser and the accepted Learning Partner both write to the same pool, so a per-author cap would silently allow thirty. `214` counts rows for the pool or class in a `before insert` trigger and raises `FAQ_LIMIT_REACHED`, so the limit holds against the form, the RPC and a direct table write alike. | integration | automated (`npm run test:db`) |
| **A TYPESCRIPT CONTENT SCAN IS NOT ENFORCEMENT WHILE THE RPC IS REACHABLE** | The FAQ contact refusal shipped as `contentScan.ts` only, and `add_faq_entry` is security-definer: anyone with a session could post a phone number straight past it over PostgREST. `216` adds `faq_text_has_contact_details` plus a `before insert or update` trigger, so the refusal exists in Postgres too. What makes it credible is that the migration asserts **both directions in its own DO block** — six strings it must refuse (`ravi.upsc@gmail.com`, `ravi@okaxis`, `@ravi_upsc`, `instagram.com/ravi_upsc`, two more) and two ordinary ones it must NOT (`Senior engineer @Google, ten years in backend`; `Marketing on Instagram for small brands is a separate class`). A contact scanner that refuses ordinary prose gets switched off, so the negative cases are the half that keeps it alive. | integration | automated (216 probe, PGlite) |
| **EMAIL WAS THE HOLE THE NAMED LIST LEFT OPEN** | The owner named "phone number, contact number, insta id". `email me at ravi.upsc@gmail.com` saved cleanly — the same bypass, one character class away, and the one a creator would reach for once the others were refused. Now refused at both layers (`EMAIL` and `EMAIL_SPELLED_OUT` in `contentScan.ts`, and the `@` pattern in `216`), including the spelled-out form, because a rule that catches `a@b.com` and not `a at b dot com` teaches the workaround rather than the norm. Escalated to the owner before widening, since it also changes mentor-bio refusals. | unit + integration | automated |
| **A CREDENTIAL GATE CAN NAME ITS OPERATOR WITHOUT PRETENDING TO BE AUTHENTICATION** | Every LeadOps action wrote `auth.uid()` into `audit_log.actor_id`, and a `/sales` caller has no Supabase session — so a module holding real people's phone numbers logged every action against a NULL actor. `218` adds `audit_log.actor_label`, a separate column carrying the username from the HMAC-signed sales cookie. It is deliberately NOT `actor_id`, which is a uuid FK to `profiles` and asserts something stronger. The honest reading is recorded in the column comment: a name a credential gate verified, not an authenticated identity. `gate.ts` returns `operator` and every write must pass it as `actorLabel` — a parameter with a default, because inbound webhooks have no operator, which means the compiler cannot catch an omission and a reviewer has to. | integration | automated (218 probe, PGlite) |
| **A TWELVE-WAY FAN-OUT INSIDE A REQUEST HANDLER IS A TIMEOUT WAITING FOR PRODUCTION TRAFFIC** | `POST /api/sales/runs` called up to twelve third-party APIs while a browser held the connection. It passed in QA, where the sources are few and fast. `218` moved the work to `POST /api/cron/sales-runs` under the same `CRON_SECRET` discipline `/api/cron/campaign-sweep` uses; the request route now writes one queued row and returns. The refusal is duplicated in `leadops_enqueue_run` so the console and a direct caller get the same answer. | integration | automated (218 probe, PGlite) |
| **A STATIC ICON CANNOT FOLLOW A RUNTIME RENAME, AND THE LETTERMARK BUG HID IN `initials()`** | Renaming to AimRally exposed two things a brand token could not fix. `public/icon.svg` is static, so it cannot track `NEXT_PUBLIC_BRAND_NAME` the way `brand.mark` does — a rename needs the file edited and `npm run icons` re-run, which is now stated in the file. And `initials()` split only on non-letters, so a CamelCase name with no separator fell through to `slice(0, 2)`: "LearnRelay" gave "LE" rather than "LR", and "AimRally" would have given "AI" — the worst possible lettermark for this product. Splitting on a lower-to-upper boundary gives "AR". | unit | automated |
| **CLAUDE.MD FORBIDS A HARDCODED BRAND NAME AND NOTHING CHECKS IT** | The rule "the product name is `brand.name`, never a literal, in UI or in message templates" had no enforcement of any kind — no lint rule, no copy scanner clause, no contract. The rename to AimRally found three survivors, one of them rendered: `WiderNetwork.tsx` told visitors they are "not on LearnRelay" in `<strong>` tags, written as `{`LearnRelay`}` — a template literal inside a JSX expression, which is also the shape that evades a scanner looking for bare text. A settled rule with no check is a preference. | — | **to write** |
```

---

## 5. New candidate cannot-fail checks, and two real defects

### Real defects found incidentally (reported, not fixed)

1. **`src/components/discovery/WiderNetwork.tsx:74` — stale brand name in
   rendered UI.** `These people … are <strong>not on {`LearnRelay`}</strong>.`
   A hardcoded literal in user-facing text, violating the CLAUDE.md rule, and
   it is the *old* name. Worth noting the form: `{`LearnRelay`}` is a template
   literal inside a JSX expression, not plain JSX text — which is precisely
   what a text-scanning checker would miss.
2. **`src/app/api/skill-credentials/[code]/open-badge/route.ts:51`** —
   `resultDescription: "Assessment score recorded by the LearnRelay assessment
   system"`. A brand literal inside an Open Badge payload, i.e. an externally
   published credential artifact.
3. **`src/config/brand.ts:84`** — `supportEmail` default is
   `help@learnrelay.in`. Low severity (env-overridable) but it is the support
   identity.
4. **`scripts/journey-ui.mjs:3556`** —
   `c.ok(/LearnRelay/.test(t), "clearing left the page with no brand name at
   all")`. A journey assertion pinned to the **pre-rename** name while
   `brand.ts` now defaults to `AimRally`. This should now fail. I did not run
   the journey suite (reserved), so this is read from source — but it is a
   concrete prediction: **if a journey fails on brand name, this is why, and it
   is the assertion that is wrong, not the product.**

### Candidate cannot-fail checks

5. **`verify:flag-parity`'s headline outranks its verdict.** Not a vacuous
   check — it works — but `181 flag(s) in migrated Postgres, 181 in the mock
   CSV` prints above a failure and reads as the result. It already caused a
   false "fixed" claim today. *Input that would expose it: none needed — it
   misleads while working correctly.* The fix is presentation: print the
   verdict last, or make the count line say `count ok` rather than a bare
   tally.

6. **`verify:migrations` cannot detect a numbering hole.**
   `scripts/verify-migrations.mjs:17` is
   `readdirSync(DIR).filter(f => f.endsWith(".sql")).sort()` — a lexical sort
   and nothing else. The tree goes **218 → 220 with no 219**, 219 files
   totalling a highest number of 220, and the check exits **0**.
   *Input that would make it fail: there isn't one.* A hole is invisible, and
   the live risk is concrete: forward-only numbered migrations mean a later
   author who creates a `219_*.sql` gets a file that **sorts before 220** and
   applies out of authorship order — the exact hazard the numbering exists to
   prevent. A one-line max-vs-count comparison would catch it.

7. **`test:bridge`'s "STRUCTURAL BUGS 0" covers 602 of 823 functions.** The
   sweep reports `functions swept 101` + `argument-taking functions 501`, and
   in the same output `needed arguments 566 (not swept — would need invented
   values)` and `could not synthesise args 8`. `docs:verify` counts **823**
   functions in the tree. So roughly **221 functions are never called**, and
   the zero is scoped to what was reachable. The headline does not say so.
   *Input that would make it fail: a structural defect in any unswept
   function — which is exactly where 125 hid, filed as a business refusal.*
   The number to print is "0 structural bugs **in the 602 swept of 823**".

8. **No check enforces the brand-literal rule at all.** Searched every
   `scripts/*.mjs` for a clause forbidding a hardcoded product name in UI:
   there is none. `check-user-facing-copy.mjs` scans vocabulary, not brand
   identity. *Input that would make it fail: there is no check to fail.* Live
   proof is item 1 above — the rule is stated in CLAUDE.md, has survived a
   rename, and is violated in rendered copy.

9. **`docs:verify` and the pglite boot disagree, and both are quoted as
   measurements.** 327 vs 300 policies, 121 vs 120 triggers. A check whose
   number cannot be reconciled with the other check's number is not yet
   evidence for either value.

---

## 6. What I could not verify, and why

Required section. These are honest gaps, not omissions.

1. **Whether the four MISSING items are missing or merely not-yet-done by an
   agent still editing.** Four agents were mid-edit throughout. I can prove
   what is on disk; I cannot prove nobody is about to write it. Specifically
   `cardBits.tsx` / `dates.ts` (ask 21) were asked for at 10:30 today and
   absent at 11:30 — one hour is not evidence of abandonment.
2. **Ask 23 (FAQ on `/invite/[token]`) and ask 24 (`mentor_outline` render).**
   Not checked. I ran out of budget before reading
   `src/app/invite/[token]/page.tsx` and the campaign page's accepted-partner
   branch. Both are small, specific reads.
3. **Ask 25 — the 1 Oct 08:34 "could not sign in page / one has error".** The
   owner was pointing at a screenshot I cannot see, and `screenshots/` holds
   only 4 admin/root shots. I could not identify which page was meant, so I
   could not confirm a fix. **This is the one unverified item most likely to be
   a live user-facing bug**, because it is the only ask sourced from the owner
   observing the running product.
4. **Ask 8's persona targeting (hr / student / mentor).** Multi-platform
   selection is proven; I did not confirm the product lets an operator target
   those three persona shapes.
5. **Ask 17 — flags in both on and off permutations.** The harnesses exist;
   I did not run them, by instruction. Existence is not a pass.
6. **Anything requiring a running server or a browser.** By instruction I did
   not run `campaign`, `shoot`, `journeys`, `monkey` or any `probe:*`. So every
   verdict above is static analysis, migration-apply, unit, or pglite — **not
   the layer the user touches.** Per this repo's own lesson (9 green RPC tests
   over a broken sign-in layer), that limit is the important one: items 1–5 of
   §5 are all source-read predictions, and the brand-name journey assertion
   (item 4) in particular needs a run to confirm.
7. **Whether migrations 221 and 222 exist elsewhere.** They are not in
   `supabase/migrations/`. Whether they are staged in another worktree, I
   cannot see.
8. **What any other agent is doing.** No channel exists. Nothing above
   describes another agent's activity; where the tree is half-finished I have
   said so about the tree.
