#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  CRON TICK — one scheduler client for every host
 * ═══════════════════════════════════════════════════════════════════════
 *  POSTs to the `/api/cron/*` routes with `Authorization: Bearer
 *  $CRON_SECRET`. Whatever does the scheduling — GitHub Actions
 *  (`.github/workflows/cron.yml`), a Render or Railway cron service, a VPS
 *  crontab or systemd timer — runs THIS, so the contract with the app lives
 *  in one place instead of once per host.
 *
 *  Zero dependencies on purpose. It runs from a sparse GitHub checkout and
 *  from inside the production image (the Dockerfile copies it in), and
 *  neither has `node_modules`.
 *
 *  Environment
 *    CRON_BASE_URL    required  origin of the deployment, e.g. https://qa.example.in
 *    CRON_SECRET      required  the same value the app has as CRON_SECRET
 *    CRON_ROUTES      optional  comma list; default
 *                     "campaign-sweep,sales-runs,demand-signals-retention"
 *    CRON_TIMEOUT_MS  optional  per request; default 120000 (allows a sleeping
 *                               free-tier service to wake)
 *    CRON_RETRIES     optional  retries on a network error or 502/503/504;
 *                               default 1, max 3
 *
 *  Flags
 *    --dry-run        validate the configuration and print the plan; no network
 *    --routes=a,b     overrides CRON_ROUTES
 *
 *  Exit codes: 0 every route answered ok · 1 a route failed · 2 bad configuration
 *
 *  ⚠️  `integration-dispatch` IS NOT IN THE DEFAULT SET, DELIBERATELY.
 *      `campaign-sweep` already dispatches institution webhooks when
 *      `enableLmsConnectors` is on. Ticking both is safe — events are claimed
 *      with a lock token, so nothing is delivered twice — but it is two
 *      requests doing one job. Add it to CRON_ROUTES only if you want the
 *      outbox drained on a faster cadence than the sweep.
 *
 *  ⚠️  THE SECRET IS NEVER PRINTED. The script's own messages never contain
 *      it, and everything that came back over the network — response bodies,
 *      error causes, redirect targets — passes through `redact()`, so a
 *      server or proxy that echoes the Authorization header cannot leak it
 *      into a CI log.
 *
 *  ⚠️  REDIRECTS ARE NOT FOLLOWED. A 3xx is reported as a failure, because
 *      following it would replay the bearer token to wherever the redirect
 *      points. The usual causes: `http://` where the host forces HTTPS, a
 *      wrong base URL, or `STAKEHOLDER_DEMO_MODE=true` (the middleware sends
 *      every path, `/api/cron/*` included, to `/demo-access`).
 * ═══════════════════════════════════════════════════════════════════════
 */

// `demand-signals-retention` deliberately stays a separate route. It is a
// privacy-retention backstop, so a failure must be reported independently
// instead of being swallowed by the best-effort housekeeping in a wider sweep.
const KNOWN_ROUTES = ["campaign-sweep", "sales-runs", "demand-signals-retention", "integration-dispatch", "live-room-expiry"];
const DEFAULT_ROUTES = ["campaign-sweep", "sales-runs", "demand-signals-retention", "live-room-expiry"];
const DEFAULT_TIMEOUT_MS = 120_000;
const RETRY_STATUSES = new Set([502, 503, 504]);
const RETRY_DELAY_MS = 5_000;
const BODY_PREVIEW_CHARS = 1_500;

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const routesFlag = args.find((a) => a.startsWith("--routes="))?.slice("--routes=".length);

const rawSecret = process.env.CRON_SECRET ?? "";
const secret = rawSecret.trim();

/**
 * Strip the secret out of UNTRUSTED text: response bodies, error causes,
 * redirect targets — anything that came back over the network.
 *
 * ⚠️  NOT APPLIED TO WHOLE LINES. This script never interpolates the secret
 *     into its own messages, and redacting those too is actively harmful
 *     with a short secret: a secret of "short" turned the fixed warning
 *     "shorter than 32 characters" into "***er than 32 characters", which
 *     tells the reader exactly what the secret is.
 */
function redact(text) {
  const s = String(text);
  return secret ? s.split(secret).join("***") : s;
}

const log = (line) => console.log(`[cron-tick] ${line}`);
const warn = (line) => console.warn(`[cron-tick] WARN ${line}`);
const error = (line) => console.error(`[cron-tick] ERROR ${line}`);

function configError(message) {
  error(message);
  process.exitCode = 2;
}

function parseConfig() {
  const problems = [];

  const baseRaw = (process.env.CRON_BASE_URL ?? "").trim();
  let base = null;
  if (!baseRaw) {
    problems.push("CRON_BASE_URL is not set (the deployment's origin, e.g. https://qa.example.in).");
  } else {
    try {
      base = new URL(baseRaw);
    } catch {
      problems.push("CRON_BASE_URL is not a valid URL.");
    }
  }
  if (base) {
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
    if (base.protocol !== "https:" && !(base.protocol === "http:" && local)) {
      problems.push(
        `CRON_BASE_URL must be https:// (got ${redact(`${base.protocol}//${base.host}`)}). ` +
        "The bearer token must not cross the network in plaintext; plain http is allowed only for localhost."
      );
    }
    if (base.username || base.password) {
      problems.push("CRON_BASE_URL must not carry credentials.");
    }
    // Not echoed: a query string is exactly where a token ends up by mistake.
    if (base.pathname !== "/" || base.search || base.hash) {
      warn("CRON_BASE_URL has a path, query or fragment; only its origin is used.");
    }
  }

  if (!secret) {
    problems.push("CRON_SECRET is not set. The routes fail closed without it, so there is nothing to call.");
  } else {
    if (secret !== rawSecret) warn("CRON_SECRET had leading/trailing whitespace; it was trimmed before use.");
    if (secret.length < 32) warn("CRON_SECRET is shorter than 32 characters; `npm run preflight` treats that as not set.");
  }

  const routeList = (routesFlag ?? process.env.CRON_ROUTES ?? "")
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean);
  const routes = routeList.length ? [...new Set(routeList)] : DEFAULT_ROUTES;
  const unknown = routes.filter((r) => !KNOWN_ROUTES.includes(r));
  if (unknown.length) {
    problems.push(`Unknown route(s): ${unknown.join(", ")}. Known: ${KNOWN_ROUTES.join(", ")}.`);
  }

  const timeoutRaw = (process.env.CRON_TIMEOUT_MS ?? "").trim();
  const timeoutMs = timeoutRaw ? Number(timeoutRaw) : DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 900_000) {
    problems.push("CRON_TIMEOUT_MS must be an integer between 1000 and 900000.");
  }

  const retriesRaw = (process.env.CRON_RETRIES ?? "").trim();
  const retries = retriesRaw ? Number(retriesRaw) : 1;
  if (!Number.isInteger(retries) || retries < 0 || retries > 3) {
    problems.push("CRON_RETRIES must be an integer between 0 and 3.");
  }

  return { problems, origin: base?.origin ?? null, routes, timeoutMs, retries };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One request. Never throws: returns a verdict the caller can print. */
async function attempt(url, timeoutMs) {
  const started = Date.now();
  try {
    const res = await fetch(url, {
      method: "POST",
      redirect: "manual",
      headers: {
        Authorization: `Bearer ${secret}`,
        Accept: "application/json",
        "User-Agent": "cron-tick/1 (+scripts/cron-tick.mjs)",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const ms = Date.now() - started;
    const text = await res.text().catch(() => "");
    return { kind: "response", status: res.status, location: res.headers.get("location"), text, ms };
  } catch (e) {
    const ms = Date.now() - started;
    const timedOut = e?.name === "TimeoutError" || e?.name === "AbortError";
    const cause = e?.cause?.code ?? e?.cause?.message ?? e?.message ?? String(e);
    return { kind: timedOut ? "timeout" : "network", ms, cause };
  }
}

/** Untrusted body text, flattened, truncated and redacted. */
function preview(text) {
  const flat = redact(text).replace(/\s+/g, " ").trim();
  return flat.length > BODY_PREVIEW_CHARS ? `${flat.slice(0, BODY_PREVIEW_CHARS)}… (${flat.length} chars)` : flat;
}

/** Judge one route's outcome. Returns true when it succeeded. */
function report(route, url, r) {
  const label = `POST ${url}`;

  if (r.kind === "timeout") {
    error(`${label} timed out after ${r.ms} ms. The sweep may still be running server-side; the next tick will pick up anything it did not finish.`);
    return false;
  }
  if (r.kind === "network") {
    error(`${label} failed before a response (${redact(r.cause)}) after ${r.ms} ms.`);
    return false;
  }

  let body = null;
  try { body = JSON.parse(r.text); } catch { /* not JSON — judged below */ }

  if (r.status >= 300 && r.status < 400) {
    let where = "(no Location header)";
    if (r.location) {
      try { where = new URL(r.location, url).pathname; } catch { where = "(unparseable Location)"; }
    }
    error(`${label} -> ${r.status} redirect to ${redact(where)}. Not followed. Check the base URL scheme, and whether STAKEHOLDER_DEMO_MODE is on.`);
    return false;
  }

  if (r.status === 403) {
    const msg = body?.error?.message ?? "forbidden";
    error(`${label} -> 403 (${redact(msg)}). CRON_SECRET here does not match the app's, or the app has none set.`);
    return false;
  }

  if (r.status < 200 || r.status >= 300) {
    const detail = body?.error
      ? redact(`${body.error.code ?? "ERROR"}: ${body.error.message ?? ""}`)
      : preview(r.text);
    error(`${label} -> ${r.status} in ${r.ms} ms. ${detail}`);
    return false;
  }

  // A 2xx that is not our JSON envelope is a host page (a sleep screen, a
  // login wall, a CDN error rendered as 200) — not the sweep answering.
  if (!body || body.ok !== true) {
    error(`${label} -> ${r.status} but the body is not an { ok: true } envelope: ${preview(r.text) || "(empty)"}`);
    return false;
  }

  log(`${label} -> ${r.status} in ${r.ms} ms`);
  log(`  ${route}: ${preview(JSON.stringify(body.data ?? null))}`);
  return true;
}

async function main() {
  const config = parseConfig();
  if (config.problems.length) {
    for (const p of config.problems) error(p);
    configError(`${config.problems.length} configuration problem(s); nothing was called.`);
    return;
  }

  const { origin, routes, timeoutMs, retries } = config;
  const plan = routes.map((route) => ({ route, url: new URL(`/api/cron/${route}`, origin).toString() }));

  if (dryRun) {
    log(`dry run — no request will be sent`);
    log(`origin ${origin}, timeout ${timeoutMs} ms, retries ${retries}, secret set`);
    for (const { url } of plan) log(`would POST ${url}`);
    return;
  }

  let failed = 0;
  // Sequential, in the order given: `campaign-sweep` carries the refund and
  // payout batches, and nothing here should compete with it for a small
  // instance's CPU or a serverless function's time budget. A failure does
  // not stop the next route — one broken rail must not starve the others.
  for (const { route, url } of plan) {
    let r = await attempt(url, timeoutMs);
    for (let i = 0; i < retries; i++) {
      const transient = r.kind === "network" || (r.kind === "response" && RETRY_STATUSES.has(r.status));
      if (!transient) break;
      warn(`${route}: ${r.kind === "network" ? redact(r.cause) : r.status}; retrying in ${RETRY_DELAY_MS / 1000}s (${i + 1}/${retries}). Safe: every sweep is idempotent.`);
      await sleep(RETRY_DELAY_MS);
      r = await attempt(url, timeoutMs);
    }
    if (!report(route, url, r)) failed += 1;
  }

  if (failed) {
    error(`${failed} of ${plan.length} route(s) failed.`);
    process.exitCode = 1;
  } else {
    log(`${plan.length} route(s) ok.`);
  }
}

main().catch((e) => {
  error(`unexpected: ${redact(e?.stack ?? e)}`);
  process.exitCode = 1;
});
