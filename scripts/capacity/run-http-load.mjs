#!/usr/bin/env node
/**
 * Dependency-free QA load driver.
 *
 * Measures the named build/topology; it does not make a generic "millions"
 * claim. Mutating scenarios are QA-only unless an explicit break-glass value
 * is supplied. Expected business rejections (for example SESSION_FULL in a
 * hot-seat run) are reported separately from system failures.
 */
import { createHmac } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";

const E = (key, fallback = "") => process.env[key]?.trim() || fallback;
const n = (key, fallback) => {
  const value = Number(E(key, String(fallback)));
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${key} must be a positive number`);
  return value;
};
const ratio = (key, fallback) => {
  const value = Number(E(key, String(fallback)));
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error(`${key} must be between 0 and 1`);
  return value;
};
const parseStatuses = (raw) => new Set(raw.split(",").map((v) => Number(v.trim())).filter(Number.isFinite));
const parseCodes = (raw) => new Set(raw.split(",").map((v) => v.trim()).filter(Boolean));

const baseUrl = E("CAPACITY_BASE_URL", E("E2E_BASE_URL", "http://localhost:3000")).replace(/\/$/, "");
const scenario = E("CAPACITY_SCENARIO", "public").toLowerCase();
const target = E("CAPACITY_TARGET", "qa").toLowerCase();
const requests = Math.floor(n("CAPACITY_REQUESTS", 200));
const concurrency = Math.min(requests, Math.floor(n("CAPACITY_CONCURRENCY", 20)));
const timeoutMs = n("CAPACITY_TIMEOUT_MS", 15_000);
const maxUnexpectedErrorRate = ratio("CAPACITY_MAX_ERROR_RATE", 0.01);
const maxP95Ms = n("CAPACITY_MAX_P95_MS", 2500);
const expectedHost = E("CAPACITY_EXPECT_HOST").toLowerCase();
const resultFile = E("CAPACITY_RESULT_FILE");

const defaults = {
  public: { statuses: "200", rejectionCodes: "" },
  enrol: { statuses: "201,409", rejectionCodes: "SESSION_FULL" },
  checkout: { statuses: "201", rejectionCodes: "" },
  refund: { statuses: "201,409,422", rejectionCodes: "CONFLICT,VALIDATION_FAILED" },
  live: { statuses: "200", rejectionCodes: "" },
  webhook: { statuses: "200", rejectionCodes: "" },
  recording: { statuses: "201", rejectionCodes: "" },
};
if (!(scenario in defaults)) {
  throw new Error(`Unknown CAPACITY_SCENARIO=${scenario}. Use ${Object.keys(defaults).join(", ")}.`);
}
const acceptedStatuses = parseStatuses(E("CAPACITY_ACCEPT_STATUS", defaults[scenario].statuses));
const expectedRejectionCodes = parseCodes(E("CAPACITY_EXPECT_REJECTION_CODES", defaults[scenario].rejectionCodes));

const parsedBase = new URL(baseUrl);
const hostname = parsedBase.hostname.toLowerCase();
if (expectedHost && hostname !== expectedHost) {
  throw new Error(`CAPACITY_EXPECT_HOST=${expectedHost} but CAPACITY_BASE_URL resolves to ${hostname}. Refusing to run.`);
}
const looksProd = target === "production" || target === "prod" || E("NEXT_PUBLIC_APP_ENV").toLowerCase() === "production";
if (looksProd && E("CAPACITY_ALLOW_PRODUCTION") !== "I_UNDERSTAND") {
  throw new Error("Refusing production load. Use QA/staging. CAPACITY_ALLOW_PRODUCTION=I_UNDERSTAND is required for an intentional production exercise.");
}
if (!["qa", "staging", "development", "production", "prod"].includes(target)) {
  throw new Error(`CAPACITY_TARGET=${target} is not recognised; use qa, staging, development or production.`);
}
if (hostname === "localhost" && target === "qa") {
  console.warn("[capacity] QA target points at localhost; useful for smoke, not a capacity certificate.");
}

const cookie = E("CAPACITY_AUTH_COOKIE");
const sessionId = E("CAPACITY_SESSION_ID");
const orderId = E("CAPACITY_ORDER_ID");
const actorsFile = E("CAPACITY_ACTORS_FILE");
const webhookSecret = E("CAPACITY_WEBHOOK_SECRET", E("RAZORPAY_WEBHOOK_SECRET"));
const webhookBodyFile = E("CAPACITY_WEBHOOK_BODY_FILE");
const publicPaths = E("CAPACITY_PUBLIC_PATHS", "/,/discover,/search?q=interview").split(",").map((s) => s.trim()).filter(Boolean);

let actorCookies = [];
if (actorsFile) {
  const parsed = JSON.parse(await readFile(actorsFile, "utf8"));
  if (!Array.isArray(parsed) || parsed.some((v) => typeof v !== "string" || !v.trim())) {
    throw new Error("CAPACITY_ACTORS_FILE must contain a JSON array of Cookie header strings.");
  }
  actorCookies = parsed;
}
let webhookBody = "";
if (webhookBodyFile) webhookBody = await readFile(webhookBodyFile, "utf8");

function required(name, value) {
  if (!value) throw new Error(`${name} is required for CAPACITY_SCENARIO=${scenario}`);
}
function scenarioRequest(index) {
  const headers = { "user-agent": "AimRally-QA-Capacity/1.0", accept: "application/json,text/html;q=0.9" };
  let path = "/";
  let method = "GET";
  let body;

  if (scenario === "public") {
    path = publicPaths[index % publicPaths.length];
  } else if (scenario === "enrol") {
    required("CAPACITY_SESSION_ID", sessionId);
    if (actorCookies.length === 0) throw new Error("CAPACITY_ACTORS_FILE is required for enrol so distinct learners contend for one session.");
    path = `/api/sessions/${encodeURIComponent(sessionId)}/enrol`;
    method = "POST";
    headers.cookie = actorCookies[index % actorCookies.length];
  } else if (scenario === "checkout") {
    required("CAPACITY_SESSION_ID", sessionId); required("CAPACITY_AUTH_COOKIE", cookie);
    path = "/api/payments/checkout"; method = "POST"; headers.cookie = cookie; headers["content-type"] = "application/json";
    body = JSON.stringify({ sessionId });
  } else if (scenario === "refund") {
    required("CAPACITY_ORDER_ID", orderId); required("CAPACITY_AUTH_COOKIE", cookie);
    const amount = Number(E("CAPACITY_REFUND_PAISE", "1"));
    path = "/api/payments/refund"; method = "POST"; headers.cookie = cookie; headers["content-type"] = "application/json";
    body = JSON.stringify({ orderId, amountPaise: amount, reason: E("CAPACITY_REFUND_REASON", "QA concurrency certification") });
  } else if (scenario === "live") {
    required("CAPACITY_SESSION_ID", sessionId); required("CAPACITY_AUTH_COOKIE", cookie);
    path = `/api/sessions/${encodeURIComponent(sessionId)}/live`; headers.cookie = cookie;
  } else if (scenario === "recording") {
    required("CAPACITY_SESSION_ID", sessionId); required("CAPACITY_AUTH_COOKIE", cookie);
    path = `/api/sessions/${encodeURIComponent(sessionId)}/recording/uploads`;
    method = "POST"; headers.cookie = cookie; headers["content-type"] = "application/json";
    body = JSON.stringify({
      purpose: "recording",
      fileName: `capacity-${index}.mp4`,
      contentType: "video/mp4",
      sizeBytes: Number(E("CAPACITY_RECORDING_SIZE_BYTES", "1048576")),
    });
  } else if (scenario === "webhook") {
    required("CAPACITY_WEBHOOK_BODY_FILE", webhookBodyFile); required("CAPACITY_WEBHOOK_SECRET or RAZORPAY_WEBHOOK_SECRET", webhookSecret);
    path = "/api/payments/webhook"; method = "POST"; headers["content-type"] = "application/json";
    headers["x-razorpay-signature"] = createHmac("sha256", webhookSecret).update(webhookBody).digest("hex");
    body = webhookBody;
  }
  return { url: new URL(path, `${baseUrl}/`).toString(), method, headers, body };
}

function responseCode(text) {
  if (!text) return null;
  try {
    const payload = JSON.parse(text);
    const code = payload?.error?.code;
    return typeof code === "string" ? code : null;
  } catch {
    return null;
  }
}

const durations = [];
const statuses = new Map();
const errorCodes = new Map();
const failures = [];
let cursor = 0;
let completed = 0;
let successful = 0;
let expectedRejected = 0;

async function one(index) {
  const spec = scenarioRequest(index);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = performance.now();
  try {
    const response = await fetch(spec.url, { method: spec.method, headers: spec.headers, body: spec.body, redirect: "manual", signal: controller.signal });
    const duration = performance.now() - started;
    durations.push(duration);
    statuses.set(response.status, (statuses.get(response.status) ?? 0) + 1);
    completed++;
    const text = await response.text().catch(() => "");
    const code = responseCode(text);
    if (code) errorCodes.set(code, (errorCodes.get(code) ?? 0) + 1);

    const is2xx = response.status >= 200 && response.status < 300;
    const acceptedStatus = acceptedStatuses.has(response.status);
    const expectedRejection = !is2xx && acceptedStatus && code && expectedRejectionCodes.has(code);
    if (is2xx && acceptedStatus) {
      successful++;
    } else if (expectedRejection) {
      expectedRejected++;
    } else {
      failures.push({ index, status: response.status, code, sample: text.slice(0, 300) });
    }
  } catch (error) {
    durations.push(performance.now() - started);
    completed++;
    failures.push({ index, status: 0, code: null, sample: error instanceof Error ? error.message : String(error) });
  } finally {
    clearTimeout(timer);
  }
}

async function worker() {
  for (;;) {
    const index = cursor++;
    if (index >= requests) return;
    await one(index);
  }
}

const wallStart = performance.now();
await Promise.all(Array.from({ length: concurrency }, () => worker()));
const wallMs = performance.now() - wallStart;
const sorted = durations.toSorted((a, b) => a - b);
const pct = (p) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)] : 0;
const unexpectedErrorRate = completed ? failures.length / completed : 1;
const result = {
  scenario, target, baseUrl, requests, concurrency, completed, successful, expectedRejected,
  wallMs: Math.round(wallMs),
  requestsPerSecond: Number((completed / Math.max(0.001, wallMs / 1000)).toFixed(2)),
  latencyMs: { p50: Math.round(pct(.50)), p95: Math.round(pct(.95)), p99: Math.round(pct(.99)), max: Math.round(sorted.at(-1) ?? 0) },
  unexpectedErrorRate: Number(unexpectedErrorRate.toFixed(5)),
  statuses: Object.fromEntries([...statuses.entries()].sort((a, b) => a[0] - b[0])),
  errorCodes: Object.fromEntries([...errorCodes.entries()].sort((a, b) => a[0].localeCompare(b[0]))),
  failureSamples: failures.slice(0, 10),
  thresholds: {
    maxUnexpectedErrorRate,
    maxP95Ms,
    acceptedStatuses: [...acceptedStatuses],
    expectedRejectionCodes: [...expectedRejectionCodes],
  },
};
const output = `${JSON.stringify(result, null, 2)}\n`;
process.stdout.write(output);
if (resultFile) await writeFile(resultFile, output, "utf8");

if (completed !== requests || unexpectedErrorRate > maxUnexpectedErrorRate || result.latencyMs.p95 > maxP95Ms) process.exit(1);
