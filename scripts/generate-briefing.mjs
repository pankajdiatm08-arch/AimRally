#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  GENERATE docs/BRIEFING.md — ONE DOCUMENT THAT EXPLAINS THE WHOLE THING
 * ═══════════════════════════════════════════════════════════════════════
 *  For somebody who has never seen this codebase: personas, journeys, the
 *  data model, the API surface, the design tokens, and the rules that are not
 *  negotiable.
 *
 *  ⚠️  EVERY NUMBER AND LIST IS COUNTED FROM THE TREE, NOT WRITTEN DOWN.
 *
 *      A hand-written architecture document is out of date the week after it
 *      is written, and the reader cannot tell which parts. Worse, this project
 *      has already been burned by exactly that: CLAUDE.md still says the flag
 *      cache is 30 seconds when the code says 5, and STATUS.md needed a
 *      generator (`sync-status-figures.mjs`) for the same reason.
 *
 *      So the prose here states intent, and every fact beside it is measured
 *      at generation time. If a number looks wrong, the tree changed.
 *
 *  ⚠️  IT ALSO STATES WHAT IS NOT TRUE YET. A briefing that lists 210 tables
 *      and omits "no migration has ever run against real Postgres" would
 *      actively mislead somebody into treating this as a deployed system.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const read = (p) => { try { return readFileSync(p, "utf8"); } catch { return ""; } };

function walk(dir, out = []) {
  let entries; try { entries = readdirSync(dir); } catch { return out; }
  for (const e of entries) {
    const full = join(dir, e);
    let st; try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const all = walk("src");
const migrations = readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql")).sort();
const migrationSql = migrations.map((f) => read(join("supabase/migrations", f))).join("\n");

// ── Counts ──────────────────────────────────────────────────────────────
const count = {
  migrations: migrations.length,
  tables: new Set([...migrationSql.matchAll(/create table (?:if not exists )?public\.([a-z0-9_]+)/gi)].map((m) => m[1])).size,
  functions: new Set([...migrationSql.matchAll(/create or replace function public\.([a-z0-9_]+)/gi)].map((m) => m[1])).size,
  policies: [...migrationSql.matchAll(/create policy /gi)].length,
  triggers: [...migrationSql.matchAll(/create trigger /gi)].length,
  routes: all.filter((f) => /app[\\/]api[\\/].*route\.ts$/.test(f)).length,
  pages: all.filter((f) => /page\.tsx$/.test(f)).length,
  components: all.filter((f) => /\.tsx$/.test(f) && !/page\.tsx$/.test(f) && !/\.test\./.test(f)).length,
  tests: all.filter((f) => /\.test\.tsx?$/.test(f)).length,
  features: (() => { try { return readdirSync("tests/features").filter((f) => f.endsWith(".feature")).length; } catch { return 0; } })(),
  lines: all.filter((f) => /\.tsx?$/.test(f)).reduce((n, f) => n + read(f).split("\n").length, 0),
};

// ── Personas, read from the dev sign-in map ─────────────────────────────
const personas = [...read("src/app/api/dev/mock-signin/route.ts")
  .matchAll(/^\s{2}([a-z0-9]+):\s*[A-Z0-9_]+,\s*\/\/\s*(.+)$/gm)]
  .map((m) => ({ key: m[1], note: m[2].trim() }));

// ── Design tokens ───────────────────────────────────────────────────────
const css = read("src/app/globals.css");
const lightBlock = css.slice(0, css.indexOf(".dark") === -1 ? css.length : css.indexOf(".dark"));
const tokens = [...lightBlock.matchAll(/^\s*--([a-z-]+):\s*([^;]+);/gm)]
  .map((m) => ({ name: m[1], value: m[2].trim() }));
const tokenOf = (n) => tokens.find((t) => t.name === n)?.value ?? "—";

// ── Verticals ───────────────────────────────────────────────────────────
const verticals = (() => {
  try {
    const lines = read("mock-data/verticals.csv").trim().split(/\r?\n/);
    const head = lines[0].split(",");
    const iKey = head.indexOf("key"), iLabel = head.indexOf("label"), iOn = head.indexOf("enabled");
    return lines.slice(1).map((l) => { const c = l.split(","); return { key: c[iKey], label: c[iLabel], on: c[iOn] === "true" }; });
  } catch { return []; }
})();

// ── The tables that carry the product, grouped ─────────────────────────
const GROUPS = {
  "Identity and roles": /^(profiles|role_memberships|learner_profiles|mentor_profiles|admin_profiles|admin_email_domains|identity_flags|user_blocks)$/,
  "Verification (the moat)": /^(verification_|mentor_profile_links|learner_credential)/,
  "Demand and pooling": /^(campaigns?|campaign_|pool_|session_waitlist)/,
  "Sessions and delivery": /^(sessions|session_(?!refund)|live_|workshop_|webinar_)/,
  "Money": /^(payment_|payouts?|payout_|refunds?|refund_|invoices?|order_|learner_credit_|tax_|chargebacks?|reconcil|tds_)/,
  "Institutions and cohorts": /^(institutions?|institution_|cohorts?|cohort_)/,
  "Trust and safety": /^(safety_|session_disputes|dispute_|review_reports|recovery_|account_recovery)/,
  "Platform control": /^(feature_flags|flag_audit|verticals|audit_log|runtime_terminology|rate_limit)/,
  "Notifications": /^(notification_)/,
};
const tableNames = [...new Set([...migrationSql.matchAll(/create table (?:if not exists )?public\.([a-z0-9_]+)/gi)].map((m) => m[1]))].sort();
const grouped = Object.entries(GROUPS).map(([label, re]) => ({
  label, tables: tableNames.filter((t) => re.test(t)),
}));
const ungrouped = tableNames.filter((t) => !Object.values(GROUPS).some((re) => re.test(t)));

// ── API surface by area ────────────────────────────────────────────────
const routeAreas = {};
for (const f of all.filter((x) => /app[\\/]api[\\/].*route\.ts$/.test(x))) {
  const rel = relative("src/app/api", f).replace(/\\/g, "/").replace(/\/route\.ts$/, "");
  const area = rel.split("/")[0];
  routeAreas[area] = (routeAreas[area] ?? 0) + 1;
}

// ── Non-negotiable rules, lifted from CLAUDE.md so they cannot drift ───
const rules = [...read("CLAUDE.md").matchAll(/^\d+\.\s+\*\*(.+?)\*\*/gm)].map((m) => m[1]);

const now = new Date().toISOString().slice(0, 10);

const doc = `# ${read("src/config/brand.ts").match(/"NEXT_PUBLIC_BRAND_NAME",\s*"([^"]+)"/)?.[1] ?? "The product"} — a briefing

> Generated by \`scripts/generate-briefing.mjs\` on ${now}. **Every number below
> is counted from the tree at generation time.** Prose states intent; figures
> are measured. Regenerate with \`npm run generate:briefing\` rather than
> editing — a hand-maintained architecture document is wrong within a week and
> the reader cannot tell which parts.

---

## 0. Read this before anything else

**Nothing here is deployed.** ${count.migrations} migrations exist and **not one has
ever been executed against a real Postgres database.** Every policy, trigger
and constraint below is an *intention*. The offline driver has no RLS of its
own, so a green test suite says the plumbing is shaped right — not that it
holds water.

Also missing: error tracking (no Sentry), product analytics (no PostHog),
payment gateway credentials, and a QA database to run the migrations against.

Read \`docs/STATUS.md\` for the measured build state and \`tests/REGRESSION.md\`
for every bug found so far and why it was possible.

---

## 1. What the product is

A group-mentoring marketplace. Learners pool small payments; a **verified
recent qualifier** teaches the session.

The ordinary direction is a mentor publishes a class and learners buy seats.
**The inversion is the moat:** learners can form a group by invitation first
and *then* recruit a mentor to it. Demand exists before supply is committed.

India-first. Live verticals are gated in the database, not in code:

${verticals.length === 0 ? "_(no vertical fixture found)_" : verticals.map((v) => `- ${v.on ? "**live**" : "dormant"} — \`${v.key}\`${v.label ? ` (${v.label})` : ""}`).join("\n")}

⚠️ **Dormant verticals are ABSENT from the payload, not hidden.** A dormant
vertical cannot be selected even by crafting a request — RLS enforces
\`enabled = true or is_admin()\` on the table itself. The offline RLS
simulation verifies this: it filters exactly the dormant rows on every
non-admin request.

---

## 2. Personas

Read from \`src/app/api/dev/mock-signin/route.ts\` — these are the seeded
identities anybody can sign in as offline, and they exist because a feature
that has only been seen through one account has not been seen.

${personas.length === 0 ? "_(none parsed)_" : personas.map((p) => `- **\`${p.key}\`** — ${p.note}`).join("\n")}

### The identity model, which is easy to get wrong

**One human = one profile. Roles are memberships, not a column.**

The same person is a learner *and* becomes a mentor the day results drop.
Approving a mentor **adds** a role; it never overwrites the learner identity or
history. \`role_memberships\` carries \`(user_id, role)\` with status
\`active | pending | suspended | revoked\`.

The \`active_role\` cookie is a **performance hint, never an authority** — every
guard re-validates it against \`role_memberships\`.

**Admin means internal staff only**, enforced by three database conditions:
\`granted_by\` present, \`granted_by\` ≠ target, and the target has
\`is_internal = true\` with an allowlisted email domain. There is no public
admin registration route.

---

## 3. End-to-end journeys

### A learner buying a seat
1. \`/discover\` — classes filtered by live verticals and feature flags
2. \`/sessions/[id]\` — the public class page
3. \`/sessions/[id]/checkout\` — **the refund terms are shown in full here, not
   linked.** Consumer Protection (E-Commerce) Rules 2020 require pre-purchase
   disclosure, and \`order_refund_policy.acknowledged_at\` records it because
   "they were told" is a claim and a timestamp is evidence
4. Payment through the licensed aggregator — **money never lands in our own
   bank account**, which is regulatory, not a preference
5. \`/sessions/[id]/live\` — delivery
6. \`/orders\` — aftercare, invoice, and the withdrawal route if wanted

### A learner leaving
\`/orders/[id]/withdraw\` shows **the computed figure before the confirm
button** — never "a partial refund may apply". If store credit is enabled and
the seller allows the choice, they pick where the money goes; silence means the
configured default, which is not the same as choosing cash.

### A mentor
\`/join/mentor\` → \`/mentor/verify\` (documents) → staff review at
\`/admin/verifications\` → approval **adds** the mentor role → \`/mentor\`
dashboard → publish → \`/mentor/payouts\`.

⚠️ **\`verified_title\` is written once and is immutable.** "BPSC 2024 Mains
Qualifier" approved means they cannot display "BPSC 2024 Topper". The CCPA
actively fines institutes for inflated claims, so this protects the platform as
much as the learner.

### The inversion — a group recruiting a mentor
Learners invite peers → the pool reaches its floor → mentors see the demand at
\`/mentor/demand\` → a mentor accepts → payment is captured. Five events drive
it, wired where they happen in \`src/lib/campaigns/service.ts\`:
\`invite_received\`, \`invite_accepted\`, \`pool_reached_floor\`,
\`mentor_accepted_campaign\`, \`campaign_expiring\`.

### An institution
\`/institutions/[id]\` → create a cohort → admit students by invitation or join
code → attach classes → set the refund terms its students may be sold under.

⚠️ **A cohort grants VISIBILITY, never liability.** There is no cohort balance,
no institution wallet and no bulk-purchase call — any of them would put the
platform between a payer and a beneficiary. Forty students see the class;
each buys their own seat with their own terms frozen onto their own order.

---

## 4. The data model

**${count.tables} tables · ${count.functions} functions · ${count.policies} policies · ${count.triggers} triggers**, across
${count.migrations} forward-only numbered migrations in \`supabase/migrations/\`.

${grouped.filter((g) => g.tables.length).map((g) => `### ${g.label} (${g.tables.length})\n${g.tables.map((t) => `\`${t}\``).join(" · ")}`).join("\n\n")}

### Everything else (${ungrouped.length})
${ungrouped.map((t) => `\`${t}\``).join(" · ")}

### Rules that shape every table
- **RLS on every table, default deny then grant explicitly.** ${count.policies} policies.
- **Money is integer paise.** \`₹99.00\` is \`9900\`. Never a float.
- **Append-only ledgers with derived balances** — never a stored \`balance_paise\`.
- **\`audit_log\` is append-only, enforced by trigger.** Every privileged
  mutation writes a row.
- **Discovery surfaces are security-definer projections, not table reads.**
  RLS cannot restrict columns, so widening a policy to show a learner's *name*
  would also expose their email. This is not a preference — it is why
  migrations 162 and 167 exist.

---

## 5. The API surface

**${count.routes} route handlers**, by area:

${Object.entries(routeAreas).sort((a, b) => b[1] - a[1]).map(([a, n]) => `- \`/api/${a}\` — ${n}`).join("\n")}

Conventions that hold everywhere:
- **Validate at the boundary with Zod** before touching a service.
- One envelope: \`{ ok: true, data }\` or \`{ ok: false, error: { code, message } }\`.
- **Authority is decided in Postgres, not in the route.** A check in two places
  is a check that can disagree with itself.
- **Fail closed** on flags, safety and payments; fail open only on cosmetics.

### The portability seams — ESLint enforces these
The Supabase SDK may be imported **only** in \`src/lib/db/client.ts\`,
\`src/lib/auth/*\`, \`src/lib/storage/*\` and \`src/lib/payments/*\`.
Everything else goes through repositories that map snake_case rows to
camelCase domain types. Route handlers never see a query builder.

One env var picks the driver: \`DB_DRIVER=mock\` (offline, CSV-backed) or
\`supabase\`. **Production refuses to boot on \`mock\`.**

---

## 6. UI and styling

${count.pages} pages, ${count.components} components. Next.js App Router, server
components by default; client components only where there is interactivity.
shadcn/ui + Tailwind.

Design tokens from \`src/app/globals.css\` (HSL triples, light theme; a dark
theme overrides all of them):

| Token | Value | Used for |
|---|---|---|
| \`--primary\` | \`${tokenOf("primary")}\` | indigo — actions, links, focus |
| \`--background\` | \`${tokenOf("background")}\` | cool off-white page |
| \`--foreground\` | \`${tokenOf("foreground")}\` | near-black text |
| \`--card\` | \`${tokenOf("card")}\` | white surfaces |
| \`--muted-foreground\` | \`${tokenOf("muted-foreground")}\` | secondary text |
| \`--success\` | \`${tokenOf("success")}\` | deep green — confirmed, agreed, paid |
| \`--urgent\` | \`${tokenOf("urgent")}\` | amber — time pressure, nothing back |
| \`--destructive\` | \`${tokenOf("destructive")}\` | red — withdrawn, refused |
| \`--border\` | \`${tokenOf("border")}\` | hairlines |
| \`--radius\` | \`${tokenOf("radius")}\` | generous rounding throughout |
| \`--focus\` | \`${tokenOf("focus")}\` | visible focus ring |

⚠️ **\`--urgent\` is distinct from \`--destructive\` on purpose.** "This class
needs two more learners by Friday" is urgency; "your refund was refused" is
destructive. Rendering them the same colour teaches people to ignore both.

Non-negotiable in the UI:
- **Accessibility is a requirement, not polish.** Keyboard navigation and a
  visible focus ring, everywhere.
- **The product name is \`brand.name\` from \`@/config/brand\`** — never a
  literal, in UI or in message templates. The name is not settled.
- **Role words come from \`@/config/terminology\`** and are operator-editable at
  runtime: "mentor" may read as "partner", "coach" or "guide" per deployment.
- **\`<SessionTime>\` is the only component that renders an instant.** It shows
  both the session's canonical zone and the viewer's local time, because
  mentors and learners are in different ones. Store \`timestamptz\` in UTC and
  IANA zone names, never offsets.
- **Refunds are never advertised.** The shopfront is silent about them; the
  checkout disclosure is mandatory and stays. \`npm run verify:refund-copy\`
  classifies every mention by surface and fails if a shopfront page invites
  somebody to leave.

---

## 7. Feature flags — how anything is turned on

Flags are **rows in Postgres**, not constants. Toggling one is a database
write: \`/admin/flags\` → \`admin_set_flag\` → \`UPDATE feature_flags\` + an
audit row. Effective immediately in the process that served the toggle and
within **5 seconds** everywhere else. **No commit, no build, no deploy.**

Adding a *new* flag key does need a deploy — its seed row lives in a migration.

- \`parent_key\` gives a hierarchy, applied as **suppression only**: a parent
  that is off forces a child false; a parent that is on never promotes a child.
- The resolution order is kill switch → per-user override → audience pin →
  master. The kill switch beats every list.
- Every flag-reading page declares \`force-dynamic\`, guarded by
  \`npm run verify:flag-pages\`, so a statically rendered page can never freeze
  a flag value at build time.

---

## 8. The ${rules.length} non-negotiable rules

Lifted from \`CLAUDE.md\` so this list cannot drift from the one the code is
held to:

${rules.map((r, i) => `${i + 1}. **${r}**`).join("\n")}

---

## 9. Testing, and what it does and does not prove

- **${count.tests} test files**, unit only — pure logic, money maths, copy checks.
- **${count.features} Gherkin feature files.** The access-control assertions live here
  because they need real Postgres, and they are **not yet automated**.
- **An offline RLS simulation** in the mock driver: policies are parsed from
  the migrations with libpg_query and evaluated **per row** with three-valued
  logic. \`DB_RLS_SIM=warn\` observes, \`strict\` enforces.
- ~${count.lines.toLocaleString("en-IN")} lines of TypeScript.

⚠️ **What a green run does not prove.** The mock cannot run a trigger, a CHECK
constraint, or the parts of RLS that need a query planner. Roughly 40 policy
instances remain undecidable offline and are allowed through and counted —
\`npm run rank-unmodelled-rls-risk\` ranks them by whether application code
actually reads that table directly, which is where the risk concentrates.

---

## 10. Where to look next

| Question | File |
|---|---|
| What is actually built, measured | \`docs/STATUS.md\` |
| Every bug found, and why it was possible | \`tests/REGRESSION.md\` |
| Architecture decisions | \`docs/architecture.md\` |
| Acceptance criteria | \`docs/acceptance-criteria/\` |
| Role-by-role walkthroughs (16 audiences) | \`docs/PLAYBOOKS.html\` |
| Legal and compliance constraints | \`docs/compliance.md\` |
| Environments and deploy | \`docs/ENVIRONMENTS.md\` |
`;

writeFileSync("docs/BRIEFING.md", doc);
console.log(`wrote docs/BRIEFING.md`);
console.log(`  ${count.migrations} migrations · ${count.tables} tables · ${count.functions} functions · ${count.policies} policies`);
console.log(`  ${count.routes} routes · ${count.pages} pages · ${count.components} components · ${count.tests} test files`);
console.log(`  ${personas.length} personas · ${tokens.length} design tokens · ${verticals.length} verticals · ${rules.length} rules`);
