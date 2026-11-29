#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  QA ONLY — REPOINT order_refund_policy ROWS WHOSE POLICY DOES NOT EXIST
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  node scripts/qa-repair-dangling-refund-policy.mjs            (dry run)
 *  node scripts/qa-repair-dangling-refund-policy.mjs --apply
 *
 *  Found by `scripts/drill-restore-qa-backup.mjs` (9 Oct 2026): a real QA
 *  backup could not be restored, because one `order_refund_policy` row points
 *  at `…b002`, a FIXTURE id from mock-data that QA never had — QA's refund
 *  policies were seeded by migration with generated uuids, and the CSV
 *  loader ran with foreign keys suspended (`load-csv-into-supabase.mjs`
 *  documents the collision; its later `--upsert` fix never repaired the row
 *  already on QA). Postgres cannot see such a row; a restore can, and
 *  correctly refuses it.
 *
 *  The repair maps each dangling fixture id to its TIER through
 *  `mock-data/refund_policies.csv`, and the tier to QA's own policy of that
 *  tier (lowest version). Rows whose policy exists are never touched. One
 *  transaction, refuses anything but the QA database, writes one
 *  `audit_log` row per repaired order (CLAUDE.md rule 6), idempotent.
 */
import pg from "pg";
import { readFileSync } from "node:fs";
import { connectPg, envLocal } from "./lib/db-backup.mjs";

const APPLY = process.argv.includes("--apply");
const env = { ...envLocal(), ...process.env };
const url = env.SUPABASE_DB_URL_QA;
if (!url) { console.error("\n✗ SUPABASE_DB_URL_QA is not set (.env.local)\n"); process.exit(2); }

// fixture id → tier, from the CSV the bad id came from.
const csv = readFileSync("mock-data/refund_policies.csv", "utf8").split(/\r?\n/);
const header = csv[0].split(",");
const idCol = header.indexOf("id"), tierCol = header.indexOf("tier");
const fixtureTier = new Map(csv.slice(1).filter(Boolean).map((l) => { const c = l.split(","); return [c[idCol], c[tierCol]]; }));

const { client } = await connectPg(pg, url, "qa-repair-dangling-refund-policy");
try {
  const { rows: [marker] } = await client.query("select environment from public.environment_marker limit 1");
  if (marker?.environment !== "qa") { console.error("\n✗ This database does not carry environment_marker = 'qa'. Refusing.\n"); process.exit(2); }

  await client.query("begin");
  const { rows: dangling } = await client.query(
    `select o.order_id, o.policy_id from public.order_refund_policy o
      where not exists (select 1 from public.refund_policies p where p.id = o.policy_id)`,
  );
  console.log(`\n  ${dangling.length} order_refund_policy row(s) point at a policy that does not exist`);
  let repaired = 0;
  for (const row of dangling) {
    const tier = fixtureTier.get(row.policy_id);
    if (!tier) { console.log(`  · ${row.order_id}: ${row.policy_id} is not a known fixture id — left alone`); continue; }
    const { rows: [target] } = await client.query(
      "select id, version from public.refund_policies where tier = $1 order by version asc limit 1", [tier],
    );
    if (!target) { console.log(`  · ${row.order_id}: QA has no '${tier}' policy — left alone`); continue; }
    console.log(`  · ${row.order_id}: ${row.policy_id} (fixture '${tier}') → ${target.id} (QA '${tier}' v${target.version})`);
    if (!APPLY) continue;
    await client.query("update public.order_refund_policy set policy_id = $1 where order_id = $2 and policy_id = $3", [target.id, row.order_id, row.policy_id]);
    await client.query(
      `insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
       values (null, 'maintenance', 'qa_repair_dangling_refund_policy', 'order_refund_policy', $1, $2, $3::jsonb)`,
      [row.order_id, "QA seed repair: fixture refund-policy id never existed on QA (found by the restore drill)",
        JSON.stringify({ from: row.policy_id, to: target.id, tier })],
    );
    repaired += 1;
  }
  if (APPLY) { await client.query("commit"); console.log(`\n  ✓ repaired ${repaired} row(s), ${repaired} audit row(s) written\n`); }
  else { await client.query("rollback"); console.log(`\n  dry run — nothing written. Re-run with --apply.\n`); }
} catch (e) {
  await client.query("rollback").catch(() => {});
  console.error(`\n✗ ${String(e.message).slice(0, 300)}\n`);
  process.exit(1);
} finally {
  await client.end();
}
