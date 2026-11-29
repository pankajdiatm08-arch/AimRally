import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_ENV } from "@/lib/config/env";
import {
  buildSentryEnvelope,
  flushErrorReports,
  newCorrelationId,
  parseDsn,
  reportError,
  type RedactedReport,
} from "./errors";

describe("correlation ids", () => {
  it("is short enough to read aloud and long enough not to collide", () => {
    const id = newCorrelationId();
    expect(id).toHaveLength(12);
    expect(id).toMatch(/^[0-9a-v]+$/);
  });

  it("does not repeat", () => {
    const ids = new Set(Array.from({ length: 500 }, newCorrelationId));
    expect(ids.size).toBe(500);
  });
});

describe("reportError", () => {
  let logged: unknown[][] = [];

  beforeEach(() => {
    logged = [];
    vi.spyOn(console, "error").mockImplementation((...args) => {
      logged.push(args);
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const payload = () => JSON.stringify(logged.at(-1));

  it("never throws, whatever it is handed", () => {
    const ctx = { correlationId: "abc", where: "test" };
    expect(() => reportError(new Error("boom"), ctx)).not.toThrow();
    expect(() => reportError("a string", ctx)).not.toThrow();
    expect(() => reportError(null, ctx)).not.toThrow();
    expect(() => reportError({ weird: true }, ctx)).not.toThrow();
  });

  it("redacts an email in the message", () => {
    reportError(new Error("failed for ravi@example.com"), {
      correlationId: "c1",
      where: "test",
    });
    expect(payload()).not.toContain("ravi@example.com");
    expect(payload()).toContain("[email redacted]");
  });

  it("redacts a phone number in the message", () => {
    reportError(new Error("no OTP for +91 98765 43210"), {
      correlationId: "c2",
      where: "test",
    });
    expect(payload()).not.toContain("98765");
    expect(payload()).toContain("[phone redacted]");
  });

  it("redacts PII in extra fields too", () => {
    // The easy place to leak: nobody reviews what goes into an error's
    // context object the way they review a response body.
    reportError(new Error("boom"), {
      correlationId: "c3",
      where: "test",
      extra: { note: "contact anita@example.com" },
    });
    expect(payload()).not.toContain("anita@example.com");
  });

  it("keeps an opaque UUID — that is the whole point of using them", () => {
    const uuid = "00000000-0000-0000-0000-000000000001";
    reportError(new Error("boom"), { correlationId: "c4", where: "test", userId: uuid });
    expect(payload()).toContain(uuid);
  });

  it("drops a userId that is not a UUID", () => {
    reportError(new Error("boom"), {
      correlationId: "c5",
      where: "test",
      userId: "ravi@example.com",
    });
    expect(payload()).not.toContain("ravi@example.com");
  });

  it("carries the correlation id and the location", () => {
    reportError(new Error("boom"), { correlationId: "findme", where: "POST /api/x" });
    expect(payload()).toContain("findme");
    expect(payload()).toContain("POST /api/x");
  });
});

describe("parseDsn", () => {
  it("parses a sentry.io DSN into key, project and envelope URL", () => {
    expect(parseDsn("https://e12d836b15bb49d7bbf99e64295d995b@o447951.ingest.sentry.io/5428557")).toEqual({
      publicKey: "e12d836b15bb49d7bbf99e64295d995b",
      projectId: "5428557",
      envelopeUrl: "https://o447951.ingest.sentry.io/api/5428557/envelope/",
    });
  });

  it("keeps a port and a path prefix (self-hosted behind a sub-path)", () => {
    expect(parseDsn("https://abc123@sentry.example.com:8443/sentry/7")?.envelopeUrl)
      .toBe("https://sentry.example.com:8443/sentry/api/7/envelope/");
  });

  it("ignores the deprecated secret rather than carrying it anywhere", () => {
    const parsed = parseDsn("https://pub123:topsecret@sentry.example.com/1");
    expect(parsed?.publicKey).toBe("pub123");
    expect(JSON.stringify(parsed)).not.toContain("topsecret");
  });

  it.each([
    ["not a url", "not a dsn"],
    ["plain http — a report does not travel in clear text", "http://abc@sentry.example.com/1"],
    ["no public key", "https://sentry.example.com/1"],
    ["no project id", "https://abc@sentry.example.com/"],
    ["non-numeric project id", "https://abc@sentry.example.com/my-project"],
  ])("refuses an invalid DSN: %s", (_why, dsn) => {
    expect(parseDsn(dsn)).toBeNull();
  });

  it.each([[undefined], [null], [""], ["   "]])("treats a missing DSN (%j) as no sink", (dsn) => {
    expect(parseDsn(dsn)).toBeNull();
  });
});

describe("buildSentryEnvelope", () => {
  const report: RedactedReport = {
    correlationId: "corr-1",
    where: "GET /sessions/[id]",
    name: "TypeError",
    // Non-ASCII on purpose: the item length is BYTES, and a string length
    // would corrupt the envelope.
    message: "café — ₹99 failed",
    stack: [
      "TypeError: café — ₹99 failed",
      "    at loadSession (/app/.next/server/app/sessions/page.js:10:5)",
      "    at async render (/app/node_modules/next/dist/server/render.js:200:12)",
      "    at /app/.next/server/chunks/abc.js:1:2",
    ].join("\n"),
    userId: "00000000-0000-0000-0000-000000000001",
    extra: { routeType: "render" },
  };
  const opts = {
    eventId: "9ec79c33ec9942ab8353589fcb2e04dc",
    now: new Date("2026-10-03T10:00:00.000Z"),
    environment: "qa",
    release: "abc1234",
  };

  const parse = () => {
    const raw = buildSentryEnvelope(report, opts);
    const [header, item, body, rest] = raw.split("\n");
    return { raw, header: JSON.parse(header!), item: JSON.parse(item!), body: body!, event: JSON.parse(body!), rest };
  };

  it("is three newline-terminated JSON lines: envelope header, item header, event", () => {
    const { raw, rest } = parse();
    expect(raw.endsWith("\n")).toBe(true);
    expect(rest).toBe("");
  });

  it("puts event_id and sent_at in the envelope header and no DSN", () => {
    const { header } = parse();
    expect(header).toEqual({ event_id: opts.eventId, sent_at: "2026-10-03T10:00:00.000Z" });
  });

  it("declares the item as an event with its length in BYTES", () => {
    const { item, body } = parse();
    expect(item.type).toBe("event");
    expect(item.length).toBe(new TextEncoder().encode(body).length);
    expect(item.length).toBeGreaterThan(body.length);
  });

  it("carries environment, release, the correlation id as a tag, and the user id", () => {
    const { event } = parse();
    expect(event.event_id).toBe(opts.eventId);
    expect(event.event_id).toMatch(/^[0-9a-f]{32}$/);
    expect(event.platform).toBe("node");
    expect(event.level).toBe("error");
    expect(event.environment).toBe("qa");
    expect(event.release).toBe("abc1234");
    expect(event.tags.correlation_id).toBe("corr-1");
    expect(event.transaction).toBe("GET /sessions/[id]");
    expect(event.user).toEqual({ id: report.userId });
    expect(event.extra).toEqual({ routeType: "render" });
  });

  it("orders frames oldest first, with the throwing frame last", () => {
    const { event } = parse();
    const [exception] = event.exception.values;
    expect(exception.type).toBe("TypeError");
    expect(exception.value).toBe(report.message);
    const frames = exception.stacktrace.frames;
    expect(frames).toHaveLength(3);
    expect(frames.at(-1)).toMatchObject({ function: "loadSession", lineno: 10, colno: 5, in_app: true });
    expect(frames[1]).toMatchObject({ function: "async render", in_app: false });
  });

  it("omits release when there is none", () => {
    const raw = buildSentryEnvelope(report, { ...opts, release: undefined });
    expect(JSON.parse(raw.split("\n")[2]!)).not.toHaveProperty("release");
  });
});

describe("delivery to Sentry", () => {
  const DSN = "https://e12d836b15bb49d7bbf99e64295d995b@o447951.ingest.sentry.io/5428557";
  const ENVELOPE_URL = "https://o447951.ingest.sentry.io/api/5428557/envelope/";
  let logged: unknown[][] = [];
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    logged = [];
    vi.spyOn(console, "error").mockImplementation((...args) => {
      logged.push(args);
    });
    vi.stubEnv("SENTRY_DSN", DSN);
    vi.stubEnv("SENTRY_ENVIRONMENT", "");
    vi.stubEnv("SENTRY_RELEASE", "");
    fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const sent = () => {
    const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
    const body = String(init.body);
    return { url, init, body, event: JSON.parse(body.split("\n")[2]!) };
  };

  it("does nothing without a DSN, and the console line is still written", async () => {
    vi.stubEnv("SENTRY_DSN", "");
    reportError(new Error("boom"), { correlationId: "nodsn", where: "test" });
    await flushErrorReports();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.stringify(logged)).toContain("nodsn");
  });

  it("does nothing with a DSN it cannot parse", async () => {
    vi.stubEnv("SENTRY_DSN", "http://abc@sentry.example.com/1");
    reportError(new Error("boom"), { correlationId: "baddsn", where: "test" });
    await flushErrorReports();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.stringify(logged)).toContain("baddsn");
  });

  it("POSTs one envelope with X-Sentry-Auth, and writes no console line on success", async () => {
    reportError(new Error("boom"), { correlationId: "ok1", where: "POST /api/x" });
    await flushErrorReports();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const { url, init, event } = sent();
    expect(url).toBe(ENVELOPE_URL);
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers["X-Sentry-Auth"]).toMatch(/^Sentry sentry_version=7, /);
    expect(headers["X-Sentry-Auth"]).toContain("sentry_key=e12d836b15bb49d7bbf99e64295d995b");
    expect(headers["Content-Type"]).toBe("application/x-sentry-envelope");
    expect(event.tags.correlation_id).toBe("ok1");
    expect(logged).toHaveLength(0);
  });

  it("tags SENTRY_ENVIRONMENT and SENTRY_RELEASE when set, APP_ENV otherwise", async () => {
    reportError(new Error("boom"), { correlationId: "env1", where: "test" });
    await flushErrorReports();
    expect(sent().event.environment).toBe(APP_ENV);

    vi.stubEnv("SENTRY_ENVIRONMENT", "qa");
    vi.stubEnv("SENTRY_RELEASE", "deadbeef");
    reportError(new Error("boom"), { correlationId: "env2", where: "test" });
    await flushErrorReports();
    expect(sent().event.environment).toBe("qa");
    expect(sent().event.release).toBe("deadbeef");
  });

  it("never sends PII — message, stack, extra and a non-UUID user id are all redacted", async () => {
    const err = new Error("no OTP for ravi@example.com");
    err.stack = "Error: no OTP for ravi@example.com\n    at send (+91 98765 43210)\n    at x (/app/a.js:1:2)";
    reportError(err, {
      correlationId: "pii1",
      where: "test",
      userId: "anita@example.com",
      extra: { note: "call 9876543210", contact: "anita@example.com" },
    });
    await flushErrorReports();
    const { body } = sent();
    expect(body).not.toContain("ravi@example.com");
    expect(body).not.toContain("anita@example.com");
    expect(body).not.toContain("98765");
    expect(body).not.toContain("9876543210");
    expect(body).toContain("[email redacted]");
    expect(body).toContain("[phone redacted]");
  });

  it("swallows a network failure into one console line, never a throw", async () => {
    fetchMock.mockImplementation(async () => {
      throw new TypeError("fetch failed");
    });
    expect(() => reportError(new Error("boom"), { correlationId: "net1", where: "test" })).not.toThrow();
    await flushErrorReports();
    expect(logged).toHaveLength(1);
    expect(String(logged[0]![0])).toContain("[error net1]");
    expect(String(logged[0]![0])).toContain("not delivered to Sentry: network error");
  });

  it("logs a report Sentry refused rather than dropping it", async () => {
    fetchMock.mockImplementation(async () => new Response("bad", { status: 400 }));
    reportError(new Error("boom"), { correlationId: "rej1", where: "test" });
    await flushErrorReports();
    // Mutation-checked: removing the `!res.ok` fallback fails here.
    expect(logged).toHaveLength(1);
    expect(String(logged[0]![0])).toContain("Sentry answered 400");
  });

  it("abandons a delivery that hangs, after the timeout", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    );
    reportError(new Error("boom"), { correlationId: "slow1", where: "test" });
    expect(logged).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2_000);
    await flushErrorReports();
    expect(String(logged[0]![0])).toContain("not delivered to Sentry: timed out");
  });

  it("honours a 429 until Retry-After has passed", async () => {
    // A fixed date in the past, so the back-off this leaves in module state
    // is already over in real time and cannot leak into another test.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2020-01-01T00:00:00Z"));
    fetchMock.mockImplementationOnce(
      async () => new Response(null, { status: 429, headers: { "Retry-After": "120" } }),
    );
    reportError(new Error("boom"), { correlationId: "rl1", where: "test" });
    await flushErrorReports();
    reportError(new Error("boom"), { correlationId: "rl2", where: "test" });
    await flushErrorReports();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logged)).toContain("rl2");

    vi.setSystemTime(new Date("2020-01-01T00:02:01Z"));
    reportError(new Error("boom"), { correlationId: "rl3", where: "test" });
    await flushErrorReports();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
