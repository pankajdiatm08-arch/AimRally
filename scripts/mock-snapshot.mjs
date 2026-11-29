#!/usr/bin/env node
/**
 * Snapshot or restore the whole mock dataset.
 *
 * ⚠️  BECAUSE I ALREADY DAMAGED THIS DATA ONCE. An earlier drive left a
 *     fixture renamed and its seeded description wiped, and it only came to
 *     light by diffing against a backup zip. Per-row restore logic is easy
 *     to get wrong — it needs the full prior state, and `null` means "clear
 *     this", not "leave it".
 *
 *     A whole-directory copy cannot get that wrong. Phase 3 approves and
 *     rejects verifications, which grants roles and cannot be undone by an
 *     opposite API call, so it runs inside a snapshot.
 *
 *     Binary copy, so encodings survive: em-dashes in titles have been
 *     mangled twice already by shell round-trips.
 *
 * ⚠️  `restore` IS THE MOST DANGEROUS COMMAND IN THIS REPO, AND ITS NAME
 *     HIDES THAT. It `rmSync`s the WHOLE `mock-data/` directory and copies
 *     a snapshot back over it, so anything written since `save` is gone —
 *     silently, under a verb that sounds like recovery.
 *
 *     That is why the nine LeadOps tables are NOT in `mock-data/`. An
 *     `rmSync` on a parent directory cannot be skip-listed; the only
 *     defence is for the data to be somewhere else. `leadops-data/` is
 *     out of scope for both modes below, and the boundary is printed on
 *     every run so a future author does not "tidy up" by moving it back.
 *
 * Usage:
 *   node scripts/mock-snapshot.mjs save
 *   node scripts/mock-snapshot.mjs restore
 */
import { cpSync, existsSync, rmSync, readdirSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";

const MODE = process.argv[2];
const DATA = join(process.cwd(), "mock-data");
const SNAP = join(process.cwd(), ".mock-snapshot");
const LEADOPS = join(process.cwd(), process.env.LEADOPS_DATA_DIR ?? "leadops-data");

const outOfScope =
  `not touched: ${LEADOPS} — real leads, not re-seedable, deliberately ` +
  "outside mock-data/ so neither save nor restore can reach them";

// A refusal, not a notice: if the two overlap, `restore` deletes the leads.
const rel = relative(DATA, LEADOPS);
if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))) {
  console.error(
    `refusing to run: the LeadOps store (${LEADOPS}) is inside ${DATA}.\n` +
    "`restore` rmSyncs that directory, which would destroy real leads."
  );
  process.exit(1);
}

if (MODE === "save") {
  if (existsSync(SNAP)) rmSync(SNAP, { recursive: true, force: true });
  cpSync(DATA, SNAP, { recursive: true });
  console.log(`saved ${readdirSync(SNAP).length} files → .mock-snapshot`);
  console.log(outOfScope);
} else if (MODE === "restore") {
  if (!existsSync(SNAP)) {
    console.error("no snapshot to restore — run `save` first");
    process.exit(1);
  }
  rmSync(DATA, { recursive: true, force: true });
  cpSync(SNAP, DATA, { recursive: true });
  console.log(`restored ${readdirSync(DATA).length} files from .mock-snapshot`);
  console.log(outOfScope);
} else {
  console.error("usage: mock-snapshot.mjs save|restore");
  process.exit(1);
}
