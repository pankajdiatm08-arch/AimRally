# leadops-data/ — the protected store

These nine CSVs are the LeadOps (sales CRM) tables:

    crm_leads  lead_activities  lead_contacts  lead_identities
    lead_ingestion_runs  lead_interests  lead_outreach  lead_scores
    lead_sources

**They are not fixtures.** They hold real people's names, email addresses
and phone numbers, and the commercial record of who was contacted and what
they said. A learner fixture can be re-seeded; a lead a salesperson spoke to
on Tuesday cannot.

## Why they are not in `mock-data/`

Three tools in `scripts/` destroy that directory by design, and all three are
correct to do so for fixtures:

| Script | What it does to `mock-data/` |
|---|---|
| `mock-reset.mjs --force` | `rmSync` over every `*.csv` |
| `mock-snapshot.mjs restore` | `rmSync` on the **whole directory**, then copies a snapshot back |
| `refresh-seed-clock.mjs` | rewrites every ISO timestamp in every file |

The last one is the subtle one: it would not *lose* a lead, it would
**falsify** it. "When did we last contact them" is the field a salesperson
acts on.

Separation is by **directory**, not by a skip-list inside those scripts. A
skip-list is one forgotten `continue` away from failing, and an `rmSync` on a
parent directory cannot be skip-listed at all.

## The rules

- Nothing under `scripts/` may write, delete, copy or rename anything in
  here. `src/lib/db/leadopsProtection.test.ts` scans for that and fails.
- Tests, journeys and probes are diverted to `.leadops-test-data/` by
  `NODE_ENV=test` or an explicit `LEADOPS_DATA_DIR`. Deletion is only half
  the risk — a test that *writes* here leaves a fabricated lead in the
  console, indistinguishable from a real one.
- Every write appends a line to `<table>.journal.jsonl` **before** the CSV is
  touched, so a crash mid-write leaves the change recorded. The journal is
  append-only; nothing prunes or compacts it. `npm run leadops:checkpoint`
  appends a full snapshot, and `-- --verify` proves each journal can rebuild
  its CSV.
- Moving these files back into `mock-data/` breaks the guard test. That is
  the point.

## Backups

The CSVs and journals are gitignored, because personal data must not enter
git history. That means **git is not your backup** — an ignored file is what
`git clean -xdf` removes. Copy this directory somewhere out of tree.
