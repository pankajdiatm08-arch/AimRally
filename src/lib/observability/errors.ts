/**
 * ═══════════════════════════════════════════════════════════════════════
 *  ERROR REPORTING — the seam, and a correlation id
 * ═══════════════════════════════════════════════════════════════════════
 *  A seventh portability seam, built the same way as the other six: the
 *  vendor appears in exactly one file, and everything else calls
 *  `reportError`. Swapping Sentry for anything else is a change here and
 *  nowhere else.
 *
 *  ⚠️  NO VENDOR SDK IS INSTALLED, AND THAT IS STILL DELIBERATE.
 *
 *      `@sentry/nextjs` pulls in an instrumentation hook, a webpack
 *      plugin and a build step. What this seam needs from Sentry is one
 *      HTTP POST per error, so `deliver()` speaks Sentry's plain envelope
 *      protocol over `fetch` instead: no dependency, no build plugin, and
 *      the payload that leaves is the one this file built and redacted —
 *      not whatever an SDK's integrations decide to attach (request
 *      headers, cookies, breadcrumbs of console output).
 *
 *  What this does:
 *
 *    · A **correlation id** per request, so a learner saying "it broke at
 *      about half two" becomes one grep instead of an afternoon.
 *    · Structured, greppable output rather than a bare stack trace.
 *    · **PII stripped before anything leaves**, reusing the analytics
 *      allowlist — an error report is the easiest place in a codebase to
 *      leak an email address, because nobody reviews what goes into one.
 *    · The environment tag, so QA noise never lands in the production
 *      project.
 *    · With `SENTRY_DSN` set, the redacted report goes to Sentry,
 *      fire-and-forget. Without it — or when Sentry cannot be reached —
 *      the same report is one structured console line, so an error is
 *      never silently dropped.
 */
import { APP_ENV } from "@/lib/config/env";

export type ErrorContext = {
  /** Ties a user-visible failure to a server log line. Never a user id. */
  correlationId: string;
  /** Route or job that failed, e.g. `POST /api/payments/checkout`. */
  where: string;
  /** Opaque UUIDs only. Checked before send. */
  userId?: string;
  extra?: Record<string, string | number | boolean | null | undefined>;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const PHONE_RE = /(\+?\d[\d\s-]{7,})/;

/**
 * A short, unguessable, sortable-enough id.
 *
 * Not a UUID: this is read aloud in support conversations and typed into
 * a log search by a human. Twelve base-32 characters is short enough to
 * dictate and wide enough that collisions in a day's traffic are not a
 * practical concern.
 */
export function newCorrelationId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(32).padStart(2, "0")).join("").slice(0, 12);
}

/**
 * Redact anything that looks personal.
 *
 * Deliberately aggressive and deliberately dumb: a false positive costs a
 * slightly less useful error report, a false negative puts a learner's
 * phone number in a third-party system. Those are not symmetric.
 */
function redact(value: unknown): string {
  const s = String(value);
  if (UUID_RE.test(s)) return s;               // opaque id — safe and useful
  if (EMAIL_RE.test(s)) return "[email redacted]";
  if (PHONE_RE.test(s)) return "[phone redacted]";
  return s.length > 500 ? `${s.slice(0, 500)}…` : s;
}

/**
 * The report after redaction. Everything that leaves this file — console
 * line or Sentry envelope — is built from one of these and from nothing
 * else, so there is exactly one place where PII can be let through.
 */
export type RedactedReport = {
  correlationId: string;
  where: string;
  name: string;
  message: string;
  stack: string | undefined;
  /** Present only when it passed the UUID check. */
  userId: string | undefined;
  extra: Record<string, string>;
};

function redactReport(error: unknown, context: ErrorContext): RedactedReport {
  const err = error instanceof Error ? error : new Error(String(error));
  return {
    correlationId: context.correlationId,
    where: context.where,
    name: err.name,
    message: redact(err.message),
    // ⚠️  THE STACK IS REDACTED LINE BY LINE, not passed through.
    //     `err.stack` begins with "Error: <message>" — so redacting only
    //     `message` above leaks the very same email one field to the
    //     right. Caught by the test, not by review.
    stack: err.stack
      ?.split("\n")
      .slice(0, 12)
      .map((line) => redact(line))
      .join("\n"),
    userId: context.userId && UUID_RE.test(context.userId) ? context.userId : undefined,
    extra: context.extra
      ? Object.fromEntries(Object.entries(context.extra).map(([k, v]) => [k, redact(v)]))
      : {},
  };
}

/** The console shape is unchanged from before delivery existed, so log searches keep working. */
function consoleShape(report: RedactedReport): Record<string, unknown> {
  return {
    level: "error",
    environment: APP_ENV,
    correlationId: report.correlationId,
    where: report.where,
    name: report.name,
    message: report.message,
    stack: report.stack,
    ...(report.userId ? { userId: report.userId } : {}),
    ...report.extra,
  };
}

// ── Sentry over plain HTTP ──────────────────────────────────────────────
//
// Followed, 3 Oct 2026:
//   · DSN parsing and X-Sentry-Auth:
//       https://develop.sentry.dev/sdk/foundations/transport/authentication/
//   · Envelope framing and the /api/<project>/envelope/ endpoint:
//       https://develop.sentry.dev/sdk/data-model/envelopes/
//   · Event attributes (event_id, timestamp, platform, tags < 200 chars):
//       https://develop.sentry.dev/sdk/data-model/event-payloads/
//   · Stack frame order (oldest first, crashing frame last):
//       https://develop.sentry.dev/sdk/data-model/event-payloads/stacktrace/
//   · "MUST honor 429 ... SHOULD drop events if Sentry is unavailable":
//       https://develop.sentry.dev/sdk/foundations/transport/
//
// ⚠️  UNVERIFIED AGAINST A LIVE SENTRY PROJECT. No DSN existed when this
//     was written, so the envelope shape is asserted by unit tests against
//     the documentation, not by an event arriving in a Sentry inbox. The
//     first deploy with a DSN should throw one deliberate error and look
//     for it — preflight cannot prove that.

/** One delivery may take this long before it is abandoned. Never on the request's path. */
const DELIVERY_TIMEOUT_MS = 2_000;
/** Used when a 429 carries no usable Retry-After. */
const DEFAULT_BACKOFF_MS = 60_000;
const CLIENT = "mentorpool-envelope/1.0";

export type ParsedDsn = {
  publicKey: string;
  projectId: string;
  /** `{PROTOCOL}://{HOST}{PATH}/api/{PROJECT_ID}/envelope/` */
  envelopeUrl: string;
};

/**
 * `{PROTOCOL}://{PUBLIC_KEY}[:{SECRET_KEY}]@{HOST}{PATH}/{PROJECT_ID}`.
 *
 * Returns null — and so turns delivery into a no-op — for anything that
 * does not parse cleanly. A DSN that half-parses would POST error reports
 * to a guessed URL, which is worse than not sending them.
 *
 * ⚠️  HTTPS ONLY. A redacted report is still a description of what broke
 *     and for which route; it does not travel in clear text.
 *
 * The deprecated secret key is ignored on purpose: Sentry no longer
 * requires it, and a secret that is never sent cannot leak from here.
 */
export function parseDsn(raw: string | undefined | null): ParsedDsn | null {
  if (!raw || !raw.trim()) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const publicKey = decodeURIComponent(url.username);
  if (!/^[0-9a-zA-Z]+$/.test(publicKey)) return null;
  const segments = url.pathname.split("/").filter(Boolean);
  const projectId = segments.pop();
  if (!projectId || !/^\d+$/.test(projectId)) return null;
  // Anything between the host and the project id is a path prefix
  // (self-hosted Sentry behind a sub-path), and it stays in the URL.
  const prefix = segments.length > 0 ? `/${segments.join("/")}` : "";
  return {
    publicKey,
    projectId,
    envelopeUrl: `https://${url.host}${prefix}/api/${projectId}/envelope/`,
  };
}

type SentryFrame = {
  filename: string;
  function?: string;
  lineno?: number;
  colno?: number;
  in_app: boolean;
};

const FRAME_RE = /^\s*at\s+(?:(.+?)\s+\()?(.+?):(\d+):(\d+)\)?\s*$/;

/**
 * V8 frames out of the REDACTED stack. A line the redactor replaced does not
 * match and is simply absent, which is the intended trade.
 */
function framesFrom(stack: string | undefined): SentryFrame[] {
  if (!stack) return [];
  const frames: SentryFrame[] = [];
  for (const line of stack.split("\n")) {
    const m = FRAME_RE.exec(line);
    const file = m?.[2];
    if (!m || !file) continue;
    frames.push({
      filename: file,
      ...(m[1] ? { function: m[1] } : {}),
      lineno: Number(m[3]),
      colno: Number(m[4]),
      in_app: !file.includes("node_modules") && !file.startsWith("node:") && !file.startsWith("internal/"),
    });
  }
  // V8 prints the throwing frame first; Sentry wants it last.
  return frames.reverse();
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

/**
 * The host-provided commit, in the same order `/api/health` reads it, with
 * an explicit `SENTRY_RELEASE` winning. Mirrors src/app/api/health/route.ts —
 * if a host is added there, add it here.
 */
function releaseId(): string | undefined {
  // First NON-EMPTY value, not first defined: an env file that declares
  // `SENTRY_RELEASE=` must not hide the commit the host supplies.
  return [
    process.env.SENTRY_RELEASE,
    process.env.RENDER_GIT_COMMIT,
    process.env.VERCEL_GIT_COMMIT_SHA,
    process.env.RAILWAY_GIT_COMMIT_SHA,
    process.env.GIT_COMMIT,
    process.env.SOURCE_VERSION,
  ].map((v) => v?.trim()).find((v) => v) || undefined;
}

export type EnvelopeOptions = {
  eventId: string;
  now: Date;
  environment: string;
  release: string | undefined;
};

/**
 * One envelope, one event item. Exported so the shape is asserted by a test
 * rather than trusted.
 *
 * Built from `RedactedReport` ONLY. Note what is absent: no request
 * headers, no cookies, no URL with a query string, no IP address, no
 * `dsn` in the envelope header (authentication rides in X-Sentry-Auth).
 */
export function buildSentryEnvelope(report: RedactedReport, opts: EnvelopeOptions): string {
  const frames = framesFrom(report.stack);
  const event = {
    event_id: opts.eventId,
    timestamp: opts.now.toISOString(),
    // `node`, not `javascript`: for javascript events Sentry infers the
    // sender's IP address by default. Here the sender is our server, but
    // there is no reason to invite the inference at all.
    platform: "node",
    level: "error",
    logger: "reportError",
    environment: opts.environment,
    ...(opts.release ? { release: opts.release } : {}),
    transaction: clip(report.where, 200),
    // Tag values must be under 200 characters, so clip at 199.
    tags: {
      correlation_id: clip(report.correlationId, 199),
      where: clip(report.where, 199),
    },
    ...(report.userId ? { user: { id: report.userId } } : {}),
    extra: {
      ...report.extra,
      // Only when no frame parsed, so the redacted text is not lost.
      ...(frames.length === 0 && report.stack ? { stack: report.stack } : {}),
    },
    exception: {
      values: [
        {
          type: report.name,
          value: report.message,
          ...(frames.length > 0 ? { stacktrace: { frames } } : {}),
        },
      ],
    },
    sdk: { name: "mentorpool.envelope", version: "1.0.0" },
  };
  const payload = JSON.stringify(event);
  const header = { event_id: opts.eventId, sent_at: opts.now.toISOString() };
  const item = {
    type: "event",
    content_type: "application/json",
    // Byte length, not string length: a redacted message can still carry
    // non-ASCII text, and a wrong length corrupts the envelope.
    length: new TextEncoder().encode(payload).length,
  };
  return `${JSON.stringify(header)}\n${JSON.stringify(item)}\n${payload}\n`;
}

/** Retry-After is seconds (or an HTTP date); anything unusable falls back to a minute. */
function backoffMs(retryAfter: string | null): number {
  if (!retryAfter) return DEFAULT_BACKOFF_MS;
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const at = Date.parse(retryAfter);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : DEFAULT_BACKOFF_MS;
}

/**
 * ⚠️  THE UNPATCHED fetch, WHEN NEXT HAS PATCHED IT.
 *
 *     Next wraps the global `fetch` to make caching and static/dynamic
 *     decisions for the render that issued it. An error report is not part
 *     of any render: it must never be cached, never flip a page to dynamic,
 *     and never be handed one of the never-settling promises the wrapper
 *     returns during a prerender. `_nextOriginalFetch` is where Next keeps
 *     the original (patch-fetch.js, 15.5); if a future version drops it,
 *     this falls back to the patched one, which still works for a POST.
 */
function rawFetch(): typeof fetch {
  const patched = globalThis.fetch as typeof fetch & { _nextOriginalFetch?: typeof fetch };
  return patched._nextOriginalFetch ?? patched;
}

let blockedUntil = 0;
const inFlight = new Set<Promise<void>>();

function fallback(report: RedactedReport, reason: string): void {
  console.error(
    `[error ${report.correlationId}] ${report.where} (not delivered to Sentry: ${reason})`,
    consoleShape(report),
  );
}

/**
 * The vendor boundary. The ONLY function that talks to Sentry.
 *
 * Returns whether a delivery was DISPATCHED, so `reportError` can log the
 * report itself when it was not. A dispatched delivery that later fails
 * logs the same report on its own — either way the error exists somewhere.
 *
 * Fire-and-forget: nothing here is awaited by the caller, a delivery is
 * abandoned after DELIVERY_TIMEOUT_MS, and a failure is one console line.
 */
function deliver(report: RedactedReport): boolean {
  try {
    const dsn = parseDsn(process.env.SENTRY_DSN);
    if (!dsn) return false;
    // Sentry asked us to back off; honour it rather than add to the pile.
    if (Date.now() < blockedUntil) return false;

    const now = new Date();
    const body = buildSentryEnvelope(report, {
      eventId: crypto.randomUUID().replace(/-/g, ""),
      now,
      environment: process.env.SENTRY_ENVIRONMENT?.trim() || APP_ENV,
      release: releaseId(),
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DELIVERY_TIMEOUT_MS);
    // Never let a pending report keep a script or a cron process alive.
    (timer as { unref?: () => void }).unref?.();

    const sending: Promise<void> = rawFetch()(dsn.envelopeUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-sentry-envelope",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_client=${CLIENT}, sentry_key=${dsn.publicKey}`,
      },
      body,
      signal: controller.signal,
    })
      .then((res) => {
        // Release the connection; the body is never needed.
        void res.body?.cancel().catch(() => {});
        if (res.status === 429) blockedUntil = Date.now() + backoffMs(res.headers.get("retry-after"));
        if (!res.ok) fallback(report, `Sentry answered ${res.status}`);
      })
      .catch((e: unknown) => {
        fallback(report, e instanceof Error && e.name === "AbortError" ? "timed out" : "network error");
      })
      .finally(() => {
        clearTimeout(timer);
        inFlight.delete(sending);
      });
    inFlight.add(sending);
    return true;
  } catch {
    // A synchronous failure building or dispatching: the caller logs.
    return false;
  }
}

/**
 * Wait for every delivery already dispatched. For scripts and tests that
 * are about to exit — never call this on a request path.
 */
export async function flushErrorReports(): Promise<void> {
  await Promise.allSettled([...inFlight]);
}

/**
 * Report a failure. Never throws — an error reporter that can fail is a
 * second outage on top of the first.
 */
export function reportError(error: unknown, context: ErrorContext): void {
  try {
    const report = redactReport(error, context);
    if (!deliver(report)) {
      // One line, structured, with the correlation id first so it is
      // greppable from a support ticket.
      console.error(`[error ${context.correlationId}] ${context.where}`, consoleShape(report));
    }
  } catch {
    // Swallowed on purpose. Reporting must never be the thing that breaks.
  }
}
