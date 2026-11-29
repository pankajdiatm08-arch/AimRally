#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHICH BUILD WAS THIS EVIDENCE TAKEN ON?
 * ═══════════════════════════════════════════════════════════════════════
 *  The 7 Oct external review (F-06) asked that test artefacts name the
 *  exact build they came from. There is no git in this tree, so the build's
 *  identity is a hash over its source:
 *
 *    · a sha256 per file under the source roots, and one over the sorted
 *      list — two trees with the same `treeSha256` are the same code;
 *    · the lockfile's sha256 (the dependency set);
 *    · the migration head and count (the schema);
 *    · the seed flag defaults (mock-data/feature_flags.csv);
 *    · with `--qa`, the QA project's LIVE flags and migration ledger, read
 *      only (a select; nothing is written).
 *
 *  ⚠️  NEVER READS A SECRET INTO THE OUTPUT. `.env*` files are excluded
 *      from the manifest, and `--qa` reads only the connection string, to
 *      connect.
 *
 *  Usage: node scripts/build-fingerprint.mjs [--qa] [--out reports/build-fingerprint-<stamp>.json]
 */
import { createHash } from "node:crypto";
import dns from "node:dns";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 13).replace("T", "-");
const OUT = argOf("out", `reports/build-fingerprint-${stamp}.json`);

const ROOTS = ["src", "supabase/migrations", "scripts", "tests", "mock-data", "docs", "public", "features"];
const FILES = ["package.json", "package-lock.json", "tsconfig.json", "next.config.ts", "next.config.mjs", "eslint.config.mjs",
  "postcss.config.mjs", "vitest.config.ts", "playwright.config.ts", "CLAUDE.md", "README.md", ".env.example"];
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "reports", "screenshots", "backups", "test-results", "playwright-report"]);

const sha = (buf) => createHash("sha256").update(buf).digest("hex");
const files = [];
function walk(dir) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) { if (!SKIP_DIRS.has(name) && !name.startsWith(".next")) walk(p); continue; }
    if (/^\.env(?!\.example$)/.test(name)) continue; // never a secret file
    files.push(p);
  }
}
for (const r of ROOTS) walk(join(ROOT, r));
for (const f of FILES) if (existsSync(join(ROOT, f))) files.push(join(ROOT, f));

const manifest = files
  .map((p) => ({ path: relative(ROOT, p).replace(/\\/g, "/"), sha256: sha(readFileSync(p)) }))
  .sort((a, b) => a.path.localeCompare(b.path));
const treeSha256 = sha(manifest.map((m) => `${m.sha256}  ${m.path}`).join("\n"));

const migrations = readdirSync(join(ROOT, "supabase/migrations")).filter((f) => f.endsWith(".sql")).sort();
const lock = existsSync(join(ROOT, "package-lock.json")) ? sha(readFileSync(join(ROOT, "package-lock.json"))) : null;

// Seed flag defaults — what a fresh database starts with, not runtime state.
function seedFlags() {
  const p = join(ROOT, "mock-data/feature_flags.csv");
  if (!existsSync(p)) return [];
  const lines = readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean);
  const split = (line) => { const out = []; let cur = "", q = false; for (let i = 0; i < line.length; i++) { const ch = line[i]; if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; } else if (ch === '"') q = true; else if (ch === ",") { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out; };
  const head = split(lines[0]);
  const col = (n) => head.indexOf(n);
  return lines.slice(1).map(split).map((r) => ({
    key: r[col("key")], rollout: r[col("rollout")], enabled: r[col("enabled")],
    learner: r[col("learner_enabled")], mentor: r[col("mentor_enabled")], anonymous: r[col("anonymous_enabled")], parent: r[col("parent_key")] || null,
  })).sort((a, b) => a.key.localeCompare(b.key));
}

async function qaSnapshot() {
  const envFile = join(ROOT, ".env.local");
  let url = process.env.SUPABASE_DB_URL_QA ?? "";
  if (!url && existsSync(envFile)) {
    for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
      const m = /^\s*SUPABASE_DB_URL_QA\s*=\s*(.*)$/.exec(line);
      if (m) url = m[1].replace(/^["']|["']$/g, "").replace(/\\\$/g, "$");
    }
  }
  if (!url) return { error: "SUPABASE_DB_URL_QA not set" };
  const { default: pg } = await import("pg");
  const u = new URL(url);
  let host = u.hostname; const ssl = { rejectUnauthorized: false };
  try { const [v6] = await dns.promises.resolve6(u.hostname); if (v6) { host = v6; ssl.servername = u.hostname; } } catch { /* IPv4 host */ }
  const c = new pg.Client({ user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), database: u.pathname.slice(1) || "postgres", port: Number(u.port || 5432), host, ssl, connectionTimeoutMillis: 20_000 });
  try {
    await c.connect();
  } catch (e) {
    return { error: e.code === "28P01" ? "password refused (not retried)" : `${e.code ?? ""} ${e.message}` };
  }
  try {
    const flags = await c.query(`select key, rollout, enabled, learner_enabled, mentor_enabled, anonymous_enabled, parent_key from public.feature_flags order by key`);
    // The project's own ledger (scripts/migrate-pg.mjs), not Supabase's: version = the file name.
    const ledger = await c.query(`select count(*)::int n, max(version) head from public.schema_migrations`).catch(() => ({ rows: [{ n: null, head: null }] }));
    const on = flags.rows.filter((f) => f.enabled).map((f) => f.key);
    return { migrationsRecorded: ledger.rows[0]?.n ?? null, ledgerHead: ledger.rows[0]?.head ?? null, flags: flags.rows.length, enabledFlags: on, rows: flags.rows };
  } finally {
    await c.end();
  }
}

const seed = seedFlags();
const out = {
  generatedAt: new Date().toISOString(),
  node: process.version,
  treeSha256,
  files: manifest.length,
  lockfileSha256: lock,
  migrations: { count: migrations.length, head: migrations[migrations.length - 1] ?? null, sha256: sha(migrations.map((f) => `${f}\n${readFileSync(join(ROOT, "supabase/migrations", f), "utf8")}`).join("\u0000")) },
  seedFlags: { count: seed.length, enabledByDefault: seed.filter((f) => f.enabled === "true").map((f) => f.key), rows: seed },
  qa: args.includes("--qa") ? await qaSnapshot() : "not requested (pass --qa)",
  manifest,
};
writeFileSync(join(ROOT, OUT), JSON.stringify(out, null, 2));
console.log(`tree ${treeSha256.slice(0, 16)}… over ${manifest.length} files · lockfile ${lock?.slice(0, 16)}… · migrations ${out.migrations.count} (head ${out.migrations.head})`);
console.log(`seed flags ${seed.length}, on by default: ${out.seedFlags.enabledByDefault.length}`);
if (typeof out.qa === "object") console.log(out.qa.error ? `QA: ${out.qa.error}` : `QA: ${out.qa.migrationsRecorded} migrations recorded (head ${out.qa.ledgerHead}), ${out.qa.flags} flags, ${out.qa.enabledFlags.length} on`);
console.log(`wrote ${OUT}`);
