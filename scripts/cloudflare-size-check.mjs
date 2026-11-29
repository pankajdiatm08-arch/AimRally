#!/usr/bin/env node
/**
 * Measures the compressed Cloudflare Worker upload and enforces the selected
 * plan's hard script-size ceiling. The authoritative path is Wrangler's own
 * deploy --dry-run output because OpenNext may emit chunks and metadata that
 * are not represented by gzip(.open-next/worker.js) alone.
 */
import { createGzip } from "node:zlib";
import { pipeline } from "node:stream/promises";
import { createReadStream, createWriteStream, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { argumentValue, bool, loadBudgetEnv, run } from "./budget-env.mjs";

const args = process.argv.slice(2);
const envFile = argumentValue(args, "env-file", ".env.budget.cloudflare.local");
const config = argumentValue(args, "config", "wrangler.jsonc");
const allowFallback = args.includes("--allow-fallback");
const { env } = loadBudgetEnv(envFile);
const plan = String(env.CLOUDFLARE_WORKERS_PLAN ?? "paid").trim().toLowerCase();
const limitBytes = plan === "free" ? 3 * 1024 * 1024 : 10 * 1024 * 1024;
const workerPath = join(process.cwd(), ".open-next", "worker.js");
const reportDir = join(process.cwd(), ".budget-release");
mkdirSync(reportDir, { recursive: true });

if (!existsSync(workerPath)) {
  console.error("✗ .open-next/worker.js is missing. Run the OpenNext build first.");
  process.exit(1);
}
if (!existsSync(config)) {
  console.error(`✗ Wrangler configuration is missing: ${config}`);
  process.exit(1);
}

function toBytes(value, unit) {
  const multiplier = unit.toLowerCase() === "mib" ? 1024 * 1024 : unit.toLowerCase() === "kib" ? 1024 : 1;
  return Number(value) * multiplier;
}

function parseWranglerSize(output) {
  const candidates = [
    /gzip:\s*([\d.]+)\s*(KiB|MiB|B)/i,
    /compressed:\s*([\d.]+)\s*(KiB|MiB|B)/i,
    /Total Upload:\s*[\d.]+\s*(?:KiB|MiB|B)\s*\/\s*gzip:\s*([\d.]+)\s*(KiB|MiB|B)/i,
  ];
  for (const pattern of candidates) {
    const match = output.match(pattern);
    if (match) return toBytes(match[1], match[2]);
  }
  return null;
}

let measuredBytes = null;
let method = "wrangler-dry-run";
let wranglerOutput = "";
const dryRunOut = join(tmpdir(), `mentorpool-wrangler-dry-${process.pid}-${Date.now()}`);
try {
  mkdirSync(dryRunOut, { recursive: true });
  wranglerOutput = run(
    "npx",
    ["--yes", "wrangler@4.86.0", "deploy", "--dry-run", "--config", config, "--outdir", dryRunOut],
    { env: { ...env, CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN ?? "", CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID ?? "" }, capture: true },
  );
  measuredBytes = parseWranglerSize(wranglerOutput);
  if (measuredBytes === null) throw new Error("Wrangler completed but its compressed upload size could not be parsed.");
} catch (error) {
  if (!allowFallback) {
    console.error(`✗ Authoritative Wrangler size measurement failed: ${error instanceof Error ? error.message : String(error)}`);
    console.error("  Re-run with working npm access. --allow-fallback is informational only and is not accepted for production deployment.");
    process.exit(1);
  }
  method = "single-entry-gzip-fallback";
  const gzipPath = join(dryRunOut, "worker.js.gz");
  await pipeline(createReadStream(workerPath), createGzip({ level: 9 }), createWriteStream(gzipPath));
  measuredBytes = statSync(gzipPath).size;
  console.warn("! Wrangler measurement was unavailable. The fallback only gzips .open-next/worker.js and may undercount chunks or metadata.");
} finally {
  rmSync(dryRunOut, { recursive: true, force: true });
}

const passed = measuredBytes <= limitBytes;
const report = {
  generatedAt: new Date().toISOString(),
  plan,
  method,
  measuredBytes,
  measuredMiB: Number((measuredBytes / 1024 / 1024).toFixed(3)),
  limitBytes,
  limitMiB: limitBytes / 1024 / 1024,
  passed,
  authoritative: method === "wrangler-dry-run",
};
writeFileSync(join(reportDir, "cloudflare-size.json"), JSON.stringify(report, null, 2));
if (wranglerOutput) writeFileSync(join(reportDir, "wrangler-size-output.txt"), wranglerOutput);

console.log(`\nCloudflare Worker compressed upload: ${(measuredBytes / 1024 / 1024).toFixed(3)} MiB`);
console.log(`Selected plan limit: ${limitBytes / 1024 / 1024} MiB (${plan})`);
console.log(`Measurement: ${method}`);
if (!passed) {
  console.error("✗ The Worker exceeds the selected plan's script-size limit.");
  process.exit(1);
}
if (plan === "free" && !bool(env.CLOUDFLARE_FREE_RISK_ACCEPTED, false)) {
  console.error("✗ The file fits, but CLOUDFLARE_FREE_RISK_ACCEPTED is not true.");
  process.exit(1);
}
console.log("✓ Worker-size contract passed. CPU, request and runtime compatibility still require preview and production telemetry.\n");
