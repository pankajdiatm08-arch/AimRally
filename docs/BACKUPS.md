# Database backups

> **Measured, 3 Oct 2026:** `npm run backup:db -- --env qa` against the QA
> project (Postgres 17.6, Sydney) — **230 tables, 2,050 rows** (1,807 data
> rows + 225 ledger rows + 18 `auth.users`), 112 tables non-empty, 730 KB,
> **87.7 s** from the owner's machine. Two runs 20 minutes apart produced
> byte-identical files. The restore has been proved on PGlite
> (`npm run verify:backup-restore`, 15 checks), **not yet against a Supabase
> project** — see [What is still unverified](#what-is-still-unverified).

## Which plan, which backup

| Supabase plan | What Supabase gives you | What you do |
|---|---|---|
| **Free** (today) | **No automatic backups at all.** | Run `npm run backup:db` **daily** for prod (and QA if you care about it). Scheduled by the cron workflow. |
| **Pro** | Daily backups, kept for a few days (7 at the time of writing). | Keep the daily `backup:db` anyway — see below. |
| **Pro + PITR add-on** | Point-in-time recovery to any second in the retention window. Paid add-on; needs a minimum compute size. | PITR for "undo the last hour"; `backup:db` for the independent copy. |

Check Supabase's pricing page before relying on the numbers above; they
change, and this file will not notice.

**Why keep `backup:db` even on Pro.** Supabase's backups live inside the
same vendor account as the thing they protect, restore only into Supabase,
and are lost with the project or the organisation. The NDJSON folder is
plain data that restores into any Postgres that has the migrations, which is
the same portability rule as the code seams in `CLAUDE.md`.

## Taking a backup

```powershell
npm run backup:db -- --env prod     # reads SUPABASE_DB_URL_PROD
npm run backup:db -- --env qa       # reads SUPABASE_DB_URL_QA
npm run backup:db -- --env prod --url-env SOME_VAR   # a different URL source
```

`--env` is **required**, even with `--url`. The folder name carries the
environment, and that is what stops a production backup being restored into
QA (the restore refuses that pairing outright).

The URL is read from the environment first, then `.env.local`. It is never
printed. `--url` works but leaves the password in shell history.

Output: `backups/<env>-<UTC timestamp>/`

| File | Contents |
|---|---|
| `public.<table>.ndjson` | One row per line, written by Postgres as `row_to_json`. Every base table in `public`, in primary-key order. |
| `auth.users.ndjson` | **Only** `id, email, phone, created_at`, and only if the role can read `auth.users` — the manifest says which. `profiles.id` references these, so a restore cannot satisfy its own foreign keys without them. |
| `manifest.json` | Row count and sha256 per file, every `public` sequence, the latest applied migration, source host (never the password), timings. **Written last** — a folder without it is an interrupted run and is not restorable. |

Guarantees:

- **Read-only.** One `repeatable read, read only` transaction: the script
  cannot write to the database it protects, and every table is read as of the
  same instant, so an order and its payment cannot straddle a commit.
- **Refuses a filtered dump.** If row-level security would hide rows from the
  connecting role, the backup stops instead of silently missing them. Connect
  as `postgres` (the table owner).
- **Bounded memory.** A table larger than 1,000 rows is streamed through a
  server-side cursor.
- **No precision loss.** Rows are never parsed in JavaScript, in either
  direction; a bigint, a numeric or a timestamp with microseconds goes
  Postgres → file → Postgres as text.
- **An interrupted run leaves nothing behind.** It writes to `<folder>.partial`
  and deletes that on failure — it is personal data and it is not restorable.

### What a backup does NOT contain

- **Storage objects** — the files in the `verification-documents`,
  `note-attachments` and `media` buckets. The database holds their *paths*
  only. Back the buckets up separately; until that exists, a restore brings
  back rows pointing at files that may not be there.
- **The rest of `auth`**: identities (OAuth links), sessions, MFA factors,
  password hashes. Restored users exist with id/email/phone and must sign in
  again; whether GoTrue accepts them as-is is unverified.
- Roles, grants, policies, functions — those come from the migrations.
- Project settings: auth providers, SMTP, redirect URLs, API keys, env vars.

## Scheduling (free tier)

Scheduled by the cron workflow, which is maintained separately from this
file. What that job needs, so it can be checked against this list:

- Node 22 and `npm ci` (the `pg` driver is a devDependency).
- `SUPABASE_DB_URL_PROD` as a secret. **Use the session pooler URL**
  (`aws-0-<region>.pooler.supabase.com:5432`, user `postgres.<ref>`), not the
  direct `db.<ref>.supabase.co` host: the direct host is IPv6-only, and
  hosted CI runners generally have no IPv6 route.
- One login attempt per run. A refused password is reported and never
  retried — every failed login counts toward a Supabase IP ban.
- **Encrypt before the output leaves the runner.** The folder holds names,
  emails and phone numbers. A plain CI artifact is readable by every
  collaborator on the repository.

## Retention

Proposed, pending a decision against the DPDP obligations in
`docs/compliance.md` (retention limits, deletion rights):

- **7 daily** backups, plus **4 weekly** (Sunday's) — nothing older than
  ~35 days.
- Delete on schedule, everywhere a copy went. A backup kept forever is a
  copy of every account somebody later asked us to erase.
- **After any restore, re-apply every account deletion completed after the
  backup's timestamp** (`public.deletion_requests`). Otherwise the restore
  resurrects people who asked to be removed.

Locally, `backups/` is gitignored and excluded from `npm run
package:release`. Files are created owner-only (`0600`) on Linux/macOS;
Windows ignores that, so keep the folder out of anything that syncs to a
cloud drive unless that drive is the encrypted store you chose on purpose.

## Restoring

```powershell
# Always rehearse first: the whole load, every check, then ROLLBACK.
npm run restore:db -- --from backups/prod-<stamp> --url-env SCRATCH_DB_URL --dry-run
npm run restore:db -- --from backups/prod-<stamp> --url-env SCRATCH_DB_URL
```

The target **must already have the migrations applied** — the restore moves
data, never schema. It then:

1. **Checks every file's sha256** against the manifest before touching the
   target.
2. **Checks the target's migration ledger.** Older than the backup → refused
   (apply the remaining migrations first). Same → exact replacement. Newer →
   tables a migration seeds (flags, verticals, refund policies…) are
   *upserted*, so seed rows added by the newer migrations survive.
3. **Checks the target is empty.** A freshly migrated database is not
   literally empty — about 30 tables hold migration seeds — so those are
   expected and replaced. Rows in **any other** table, or in `auth.users`,
   mean a database in use: refused. `--force` replaces those tables'
   contents. `auth.users` is never deleted from; existing ids are kept.
4. **Loads everything in ONE transaction, with triggers off**
   (`set local session_replication_role = replica`). Every row already passed
   every trigger once, when it was first written; firing them again would
   duplicate side effects (a second profile per user from
   `on_auth_user_created`, an audit row per restored row, doubled counters)
   and re-judge history by today's clock (a class scheduled last month is not
   "in the future"). This is the same switch Supabase's own restore guide
   uses, and it ends with the transaction.
5. **Verifies every foreign key in `public` by hand**, because triggers-off
   also suspends FK enforcement. One dangling reference aborts the whole
   restore. CHECK, NOT NULL and UNIQUE stay enforced throughout.
6. Sets every sequence, so the app's first insert does not collide.
7. Commits — or, with `--dry-run`, rolls back.

Other refusals: a production backup into `--env qa` (production personal
data never goes to a lower environment), and `--env prod` without
`--confirm-prod`.

## Verifying a backup — the restore drill

An untested backup is a hope, not a backup. Preflight blocks production until
`BACKUP_RESTORE_VERIFIED=true`, and that should only be set after this:

1. **Offline, any time:** `npm run verify:backup-restore`. Backs up the PGlite
   demo database with the shipped code, restores it into a second freshly
   migrated PGlite, and compares every table row for row, every sequence and
   `auth.users`; also proves the tamper, non-empty, dangling-FK, newer-target
   and older-target refusals. It shrinks the fetch and batch sizes (50 / 40)
   so the cursor and multi-batch paths run on a small dataset, and checks the
   cursor path writes the same bytes as the single-query path. About a
   minute, no network.
2. **For real, monthly and after any change to the scripts:**
   1. Create a scratch Supabase project. (The free tier allows two active
      projects per organisation, and QA and prod already use both — pause
      one, or use a separate organisation.)
   2. Put its direct URL in `.env.local` as `SCRATCH_DB_URL`.
   3. Apply the migrations to it. `migrate:pg` reads only
      `SUPABASE_DB_URL_QA`, so override that for one command — its output
      will say "QA"; it is the scratch project:
      ```powershell
      $env:SUPABASE_DB_URL_QA = "<scratch URL>"; npm run migrate:pg; Remove-Item Env:SUPABASE_DB_URL_QA
      ```
   4. `npm run restore:db -- --from backups/<env>-<stamp> --url-env SCRATCH_DB_URL --dry-run`,
      then the same without `--dry-run`.
   5. Spot-check: row counts against the manifest, a known order and its
      payment, a mentor's verification. Try signing in as a restored user and
      record whether it worked.
   6. **Delete the scratch project** — it now holds real personal data.
   7. Record the date, the backup used, the duration and the outcome in
      `docs/RUNBOOK.md` §9, and only then set `BACKUP_RESTORE_VERIFIED=true`.

## What is still unverified

- **Restore into a real Supabase project.** Proved on PGlite (a superuser
  over a shim of Supabase's `auth` schema). On Supabase it still has to be
  shown that the `postgres` role may `set session_replication_role` (Supabase's
  own restore guide does this, but it has not been run here) and may insert
  into `auth.users`.
- **Whether GoTrue accepts restored users** carrying only id/email/phone
  (no identities, no `aud`/`role`, no confirmation timestamps).
- **Storage buckets** — not backed up by anything yet.
- **Large tables on Supabase.** The cursor path (tables over 1,000 rows) and
  multi-batch restore are proved on PGlite by shrinking the sizes; against
  Supabase they have not run at the shipped sizes, because QA's largest table
  is `audit_log` at 559 rows.
