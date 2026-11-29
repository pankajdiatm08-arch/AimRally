import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DataStore, LeadSourceRow } from "@/lib/db";
import type { LeadConnector, LeadConnectorKind, RawSignal } from "./types";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  PARTIAL FAILURE — WHAT A RUN IS ALLOWED TO CALL A SUCCESS
 * ═══════════════════════════════════════════════════════════════════════
 *  `tests/REGRESSION.md` carried a "to write" row against this rule from
 *  the day LeadOps shipped, for a good reason: while the fan-out happened
 *  inside `POST /api/sales/runs` there was no seam to drive it from. A
 *  test would have had to mock a request handler and twelve HTTP clients.
 *
 *  Now that the work is on the cron rail (218) the seam is
 *  `executeRun(store, claimedRun, workerLabel)` — a function taking a
 *  claimed run and a store — so the rule is testable directly, which is
 *  what this file does.
 *
 *  THE RULE, IN THREE PARTS:
 *
 *   1. One failing source must not abandon the other eleven. Nine
 *      platforms and one rate-limited API should produce nine platforms'
 *      worth of leads and a NAMED failure, not nothing.
 *   2. A run is `failed` only when EVERY requested source failed.
 *      "Partial" reported as success is how a quietly-broken connector
 *      survives for months; "partial" reported as failure is how somebody
 *      switches off a pipeline that is mostly working.
 *   3. The denominator is what the run ASKED for, not what resolved. A run
 *      whose every source was deleted or switched off has no configs at
 *      all, and calling that a success is the worst of the three answers.
 *
 *  ⚠️  THE CONNECTOR REGISTRY IS MOCKED, AND THE STORE IS A STUB. That is
 *      deliberate rather than lazy: the rule under test is arithmetic over
 *      outcomes, and the real connectors are HTTP clients pointed at
 *      YouTube and Reddit. The DATABASE half of 218 — the queue, the
 *      claim, the audit label — is asserted against real Postgres in
 *      `src/lib/db/pglite/salesRunQueue.test.ts`, because that half cannot
 *      be proved here and this half cannot be proved there.
 * ═══════════════════════════════════════════════════════════════════════
 */

const { registry } = vi.hoisted(() => ({
  registry: new Map<string, LeadConnector | null>(),
}));

vi.mock("./registry", () => ({
  pullConnector: (kind: LeadConnectorKind) => registry.get(kind) ?? null,
  isInbound: () => false,
  INBOUND_CONNECTORS: [],
}));

const { executeRun, sweepQueuedRuns } = await import("./service");

/* ── fixtures ─────────────────────────────────────────────────────────── */

function sourceRow(id: string, connector: LeadConnectorKind, enabled = true): LeadSourceRow {
  return {
    id,
    platform: connector === "reddit_search" ? "reddit" : "youtube",
    connector,
    authMode: "public_api",
    label: `source ${id}`,
    personaHint: "learner",
    enabled,
    authorisationNote: "Unit-test fixture. Never reaches a real API.",
    retentionDays: 30,
    config: {},
    cursorToken: null,
    lastRunAt: null,
    lastSuccessAt: null,
    lastError: null,
    lastStatus: null,
    lastFailureKind: null,
    signalCount: 0,
  };
}

function signal(externalId: string): RawSignal {
  return {
    externalId,
    platform: "youtube",
    accountId: `account-${externalId}`,
    observedAt: new Date().toISOString(),
    text: "Looking for a mentor for BPSC prelims.",
  };
}

/** A connector that returns signals, or throws the way a 429 does. */
function connector(
  kind: LeadConnectorKind,
  behaviour: { signals?: RawSignal[]; throws?: string; throwsError?: Error; nextCursor?: string },
): LeadConnector {
  return {
    kind,
    platform: kind === "reddit_search" ? "reddit" : "youtube",
    async pull() {
      if (behaviour.throwsError) throw behaviour.throwsError;
      if (behaviour.throws) throw new Error(behaviour.throws);
      return {
        signals: behaviour.signals ?? [],
        nextCursor: behaviour.nextCursor ?? null,
      };
    },
  };
}

type FinishCall = {
  runId: string;
  status: string;
  inserted: number;
  skipped: number;
  merged: number;
  error?: string | null;
  cursors?: Record<string, string>;
  actorLabel: string | null;
  sourceResults?: Array<{
    sourceId: string;
    label: string;
    status: string;
    found: number;
    inserted: number;
    known: number;
    refused: number;
    error?: string;
    kind?: string;
    action?: string;
  }>;
};

type Harness = {
  store: DataStore;
  finished: FinishCall[];
  ingested: string[];
};

/**
 * A store that answers only what `executeRun` asks of it.
 *
 * Cast through `unknown` rather than typed as a full `DataStore`: that
 * interface has ~60 repositories and a stub of all of them would be noise
 * hiding the four methods that matter here. The cast is narrow and local.
 */
function harness(options: {
  sources: LeadSourceRow[];
  /**
   * Which ingest CALL should throw, 1-based.
   *
   * ⚠️  NOT MATCHED ON THE SIGNAL KEY, AND THAT WAS A REAL MISTAKE HERE
   *     FIRST TIME. `signalKey()` is a sha256 of the platform and the
   *     external id, so a stub keyed on a substring of the external id
   *     never fires and the test passes for the wrong reason — it asserted
   *     "2 inserted" against an ingest that never refused anything.
   */
  ingestThrowsOnCall?: number;
  /** A second call to refuse, for the "every signal refused" case. */
  ingestThrowsOnCall2?: number;
  /** Accepted but already held — `inserted: false`, nothing refused. */
  ingestAlreadyKnown?: boolean;
  claim?: Array<{
    runId: string;
    sourceIds: string[];
    targetPersona: string;
    attempts: number;
    requestedByLabel: string | null;
  }>;
  finishThrows?: boolean;
}): Harness {
  const finished: FinishCall[] = [];
  const ingested: string[] = [];
  let ingestCalls = 0;

  const leadops = {
    async sources() {
      return { sources: options.sources, runs: [] };
    },
    async ingestSignal(input: { signalKey: string }) {
      ingestCalls += 1;
      if (
        options.ingestThrowsOnCall === ingestCalls ||
        options.ingestThrowsOnCall2 === ingestCalls
      ) {
        throw new Error("signal refused");
      }
      ingested.push(input.signalKey);
      return {
        leadId: `lead-${ingested.length}`,
        inserted: !options.ingestAlreadyKnown,
        mergedAcrossPlatforms: false,
      };
    },
    async detail() {
      return {
        lead: { score: 0, suppressed: false },
        activities: [{ observedAt: new Date().toISOString() }],
      };
    },
    async applyScore() {
      /* the score is asserted by scoring.test.ts; here it must merely not throw */
    },
    async finishRun(call: FinishCall) {
      if (options.finishThrows) throw new Error("could not settle the run");
      finished.push(call);
    },
    async claimRuns() {
      return { lockToken: "token", runs: options.claim ?? [] };
    },
  };

  return { store: { leadops } as unknown as DataStore, finished, ingested };
}

beforeEach(() => {
  registry.clear();
});

describe("executeRun — one failing source does not abandon the others", () => {
  it("keeps the working source's leads and NAMES the failing one", async () => {
    registry.set("youtube_comments", connector("youtube_comments", { signals: [signal("a"), signal("b")] }));
    registry.set("reddit_search", connector("reddit_search", { throws: "429 Too Many Requests" }));

    const h = harness({
      sources: [sourceRow("s1", "youtube_comments"), sourceRow("s2", "reddit_search")],
    });

    const outcome = await executeRun(
      h.store,
      { runId: "run-1", sourceIds: ["s1", "s2"], targetPersona: "learner", attempts: 1, requestedByLabel: "asha" },
      "cron:sales-runs",
    );

    expect(outcome.inserted).toBe(2);
    expect(outcome.failures).toHaveLength(1);
    expect(outcome.failures[0]?.sourceId).toBe("s2");
    expect(outcome.failures[0]?.message).toMatch(/429/);

    // PARTIAL, with the failure attached (243 · the owner's case S3 #123).
    // Both halves still matter: a silent success hides a broken connector,
    // and a `failed` here would mean somebody investigates a pipeline that
    // produced two leads. Before 243 this was stored as `success`.
    expect(h.finished).toHaveLength(1);
    expect(h.finished[0]?.status).toBe("partial");
    expect(outcome.status).toBe("partial");
    expect(h.finished[0]?.error).toMatch(/429/);
    expect(h.finished[0]?.inserted).toBe(2);

    // …and each source's own result rides on the run (S3 #48).
    const bySource = new Map(h.finished[0]?.sourceResults?.map((r) => [r.sourceId, r]));
    expect(bySource.get("s1")).toMatchObject({ status: "success", found: 2, inserted: 2, known: 0, refused: 0 });
    expect(bySource.get("s2")).toMatchObject({ status: "failed", kind: "rate_limit" });
    expect(bySource.get("s2")?.error).toMatch(/429/);
    expect(bySource.get("s2")?.action).toMatch(/rate-limiting/);
  });

  it("fails the run only when EVERY requested source failed", async () => {
    registry.set("youtube_comments", connector("youtube_comments", { throws: "no API key" }));
    registry.set("reddit_search", connector("reddit_search", { throws: "403" }));

    const h = harness({
      sources: [sourceRow("s1", "youtube_comments"), sourceRow("s2", "reddit_search")],
    });

    await executeRun(
      h.store,
      { runId: "run-2", sourceIds: ["s1", "s2"], targetPersona: "learner", attempts: 1, requestedByLabel: null },
      "cron:sales-runs",
    );

    expect(h.finished[0]?.status).toBe("failed");
    expect(h.finished[0]?.error).toMatch(/no API key/);
    expect(h.finished[0]?.error).toMatch(/403/);
  });

  it("does not fail the run when one source of three failed", async () => {
    registry.set("youtube_comments", connector("youtube_comments", { throws: "429" }));
    registry.set("reddit_search", connector("reddit_search", { signals: [signal("c")] }));

    const h = harness({
      sources: [
        sourceRow("s1", "youtube_comments"),
        sourceRow("s2", "reddit_search"),
        // An inbound-only source in a pull run: nothing to fetch, and
        // that is not a failure. A Telegram bot is legitimately part of a
        // saved selection.
        sourceRow("s3", "telegram_bot"),
      ],
    });

    await executeRun(
      h.store,
      { runId: "run-3", sourceIds: ["s1", "s2", "s3"], targetPersona: "learner", attempts: 1, requestedByLabel: null },
      "cron:sales-runs",
    );

    // Not failed — and since 243 not "success" either: one source of three
    // failed, so the run is `partial` (the owner's case S3 #123).
    expect(h.finished[0]?.status).toBe("partial");
    expect(h.finished[0]?.inserted).toBe(1);
    const bySource = new Map(h.finished[0]?.sourceResults?.map((r) => [r.sourceId, r]));
    expect(bySource.get("s1")?.status).toBe("failed");
    expect(bySource.get("s2")).toMatchObject({ status: "success", found: 1, inserted: 1 });
    // The inbound-only source is SKIPPED: not a failure, and its health is untouched.
    expect(bySource.get("s3")?.status).toBe("skipped");
  });

  it("records each source's counts on the run (243 · S3 #48)", async () => {
    registry.set("youtube_comments", connector("youtube_comments", { signals: [signal("a"), signal("b"), signal("c")] }));
    registry.set("reddit_search", connector("reddit_search", { signals: [signal("d")] }));

    const h = harness({
      sources: [sourceRow("s1", "youtube_comments"), sourceRow("s2", "reddit_search")],
      ingestThrowsOnCall: 2,
    });

    await executeRun(
      h.store,
      { runId: "run-48", sourceIds: ["s1", "s2"], targetPersona: "learner", attempts: 1, requestedByLabel: null },
      "cron:sales-runs",
    );

    // One refused row is a refusal, not a failed source: still a success.
    expect(h.finished[0]?.status).toBe("success");
    const bySource = new Map(h.finished[0]?.sourceResults?.map((r) => [r.sourceId, r]));
    expect(bySource.get("s1")).toMatchObject({ status: "success", found: 3, inserted: 2, refused: 1 });
    expect(bySource.get("s2")).toMatchObject({ status: "success", found: 1, inserted: 1, refused: 0 });
  });

  it("marks a source that failed on its credential with a kind and an action (243 · S3 #122)", async () => {
    const { SourcePullError } = await import("./sourceHealth");
    registry.set(
      "youtube_comments",
      connector("youtube_comments", { throwsError: new SourcePullError("YOUTUBE_API_KEY is not configured", "credential") }),
    );
    registry.set("reddit_search", connector("reddit_search", { signals: [signal("e")] }));

    const h = harness({
      sources: [sourceRow("s1", "youtube_comments"), sourceRow("s2", "reddit_search")],
    });

    await executeRun(
      h.store,
      { runId: "run-122", sourceIds: ["s1", "s2"], targetPersona: "learner", attempts: 1, requestedByLabel: null },
      "cron:sales-runs",
    );

    expect(h.finished[0]?.status).toBe("partial");
    const failed = h.finished[0]?.sourceResults?.find((r) => r.sourceId === "s1");
    expect(failed).toMatchObject({ status: "failed", kind: "credential", error: "YOUTUBE_API_KEY is not configured" });
    // The action names WHERE to fix it — the setting's name — never a value.
    expect(failed?.action).toMatch(/YOUTUBE_API_KEY/);
    expect(failed?.action).toMatch(/server environment/);
  });

  it("calls a source whose every signal was refused failed, and the run partial", async () => {
    registry.set("youtube_comments", connector("youtube_comments", { signals: [signal("x"), signal("y")] }));
    registry.set("reddit_search", connector("reddit_search", { signals: [signal("z")] }));

    const h = harness({
      sources: [sourceRow("s1", "youtube_comments"), sourceRow("s2", "reddit_search")],
      ingestThrowsOnCall: 1,
      ingestThrowsOnCall2: 2,
    });

    await executeRun(
      h.store,
      { runId: "run-refused", sourceIds: ["s1", "s2"], targetPersona: "learner", attempts: 1, requestedByLabel: null },
      "cron:sales-runs",
    );

    expect(h.finished[0]?.status).toBe("partial");
    const bySource = new Map(h.finished[0]?.sourceResults?.map((r) => [r.sourceId, r]));
    expect(bySource.get("s1")).toMatchObject({ status: "failed", kind: "refused", found: 2, refused: 2 });
    expect(bySource.get("s2")).toMatchObject({ status: "success", inserted: 1 });
  });

  it("treats one malformed signal as a skip, not as the end of the page", async () => {
    registry.set(
      "youtube_comments",
      connector("youtube_comments", { signals: [signal("good-1"), signal("poison"), signal("good-2")] }),
    );

    const h = harness({
      sources: [sourceRow("s1", "youtube_comments")],
      ingestThrowsOnCall: 2,
    });

    const outcome = await executeRun(
      h.store,
      { runId: "run-4", sourceIds: ["s1"], targetPersona: "learner", attempts: 1, requestedByLabel: null },
      "cron:sales-runs",
    );

    expect(outcome.inserted).toBe(2);
    expect(outcome.skipped).toBe(1);
    expect(outcome.refused).toBe(1);
    expect(h.ingested).toHaveLength(2);

    /**
     * ⚠️  AND THE RUN IS A SUCCESS, WHICH IT PREVIOUSLY WAS NOT.
     *
     *     A per-signal refusal used to be recorded as a failure of its
     *     SOURCE, so a single-source run that ingested ninety-nine of a
     *     hundred leads was marked `failed`. Source-level and
     *     signal-level failures are now counted separately. The named
     *     error is still attached either way, so the one bad row is not
     *     hidden by calling the run a success.
     */
    expect(h.finished[0]?.status).toBe("success");
    expect(h.finished[0]?.inserted).toBe(2);
    expect(h.finished[0]?.error).toMatch(/signal refused/);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════
   *  THE INVERSE, AND IT IS THE WORSE ONE
   * ═══════════════════════════════════════════════════════════════════
   *  A source can pull perfectly and have the database refuse every row
   *  it returned. With a second source in the run that did not fail,
   *  "every source failed" is false, so this was reported as `success`
   *  with zero leads — a pipeline that produces nothing and says it
   *  worked. Reported by an external re-audit.
   *
   *  ⚠️  THE FIX NEEDED A SEPARATE REFUSAL COUNT, not a check on
   *      `inserted === 0`. A re-run of a source we have already read
   *      legitimately inserts nothing — every signal is accepted and
   *      already known — and that IS a success. `skipped` cannot tell the
   *      two apart; `refused` can.
   */
  it("fails a run where every signal it attempted was refused", async () => {
    registry.set(
      "youtube_comments",
      connector("youtube_comments", { signals: [signal("a"), signal("b")] }),
    );
    // A second source that pulls nothing and does not fail, which is what
    // made "every source failed" false and hid the problem.
    registry.set("reddit_search", connector("reddit_search", { signals: [] }));

    const h = harness({
      sources: [sourceRow("s1", "youtube_comments"), sourceRow("s2", "reddit_search")],
      ingestThrowsOnCall: 1,
      ingestThrowsOnCall2: 2,
    });

    const outcome = await executeRun(
      h.store,
      { runId: "run-4b", sourceIds: ["s1", "s2"], targetPersona: "learner", attempts: 1, requestedByLabel: null },
      "cron:sales-runs",
    );

    expect(outcome.inserted).toBe(0);
    expect(outcome.refused).toBe(2);
    expect(h.finished[0]?.status).toBe("failed");
  });

  it("still calls a re-run that learned nothing new a SUCCESS", async () => {
    registry.set(
      "youtube_comments",
      connector("youtube_comments", { signals: [signal("a"), signal("b")] }),
    );
    const h = harness({
      sources: [sourceRow("s1", "youtube_comments")],
      // Accepted, already known — `inserted: false`, nothing refused.
      ingestAlreadyKnown: true,
    });

    const outcome = await executeRun(
      h.store,
      { runId: "run-4c", sourceIds: ["s1"], targetPersona: "learner", attempts: 1, requestedByLabel: null },
      "cron:sales-runs",
    );

    expect(outcome.inserted).toBe(0);
    expect(outcome.skipped).toBe(2);
    expect(outcome.refused).toBe(0);
    // Zero inserted is NOT a failure when nothing was refused. This is
    // the assertion that stops the fix above becoming a different bug.
    expect(h.finished[0]?.status).toBe("success");
    expect(h.finished[0]?.error).toBeNull();
  });

  it("advances the cursor only for the sources that returned one", async () => {
    registry.set(
      "youtube_comments",
      connector("youtube_comments", { signals: [signal("a")], nextCursor: "page-2" }),
    );
    registry.set("reddit_search", connector("reddit_search", { signals: [signal("b")] }));

    const h = harness({
      sources: [sourceRow("s1", "youtube_comments"), sourceRow("s2", "reddit_search")],
    });

    await executeRun(
      h.store,
      { runId: "run-5", sourceIds: ["s1", "s2"], targetPersona: "learner", attempts: 1, requestedByLabel: null },
      "cron:sales-runs",
    );

    expect(h.finished[0]?.cursors).toEqual({ s1: "page-2" });
  });
});

/**
 * ⚠️  THE KILL SWITCH HAS TO APPLY TO WORK ALREADY QUEUED, OR IT IS NOT A
 *     KILL SWITCH. The gap between queueing and claiming is exactly when
 *     somebody switches a misbehaving source off, having just watched it
 *     misbehave.
 */
describe("executeRun — the source list is re-read at execution", () => {
  it("refuses a source switched off after the run was queued, and names it", async () => {
    registry.set("youtube_comments", connector("youtube_comments", { signals: [signal("a")] }));

    const h = harness({ sources: [sourceRow("s1", "youtube_comments", false)] });

    const outcome = await executeRun(
      h.store,
      { runId: "run-6", sourceIds: ["s1"], targetPersona: "learner", attempts: 1, requestedByLabel: null },
      "cron:sales-runs",
    );

    expect(outcome.inserted).toBe(0);
    expect(h.ingested).toHaveLength(0);
    expect(outcome.failures[0]?.message).toMatch(/switched off/);
    expect(h.finished[0]?.status).toBe("failed");
  });

  it("names a source that has been deleted rather than pretending the run worked", async () => {
    const h = harness({ sources: [] });

    const outcome = await executeRun(
      h.store,
      { runId: "run-7", sourceIds: ["gone"], targetPersona: "learner", attempts: 1, requestedByLabel: null },
      "cron:sales-runs",
    );

    expect(outcome.failures[0]?.message).toMatch(/no longer exists/);
    expect(h.finished[0]?.status).toBe("failed");
  });

  it("still delivers, as PARTIAL, when only ONE of two sources went away", async () => {
    registry.set("youtube_comments", connector("youtube_comments", { signals: [signal("a")] }));
    const h = harness({ sources: [sourceRow("s1", "youtube_comments")] });

    const outcome = await executeRun(
      h.store,
      { runId: "run-8", sourceIds: ["s1", "gone"], targetPersona: "learner", attempts: 1, requestedByLabel: null },
      "cron:sales-runs",
    );

    // Not failed: one source delivered. Not "success" either (243): the
    // run asked for two and one was gone.
    expect(outcome.inserted).toBe(1);
    expect(h.finished[0]?.status).toBe("partial");
    expect(h.finished[0]?.error).toMatch(/no longer exists/);
    const gone = h.finished[0]?.sourceResults?.find((r) => r.sourceId === "gone");
    expect(gone).toMatchObject({ status: "failed", kind: "configuration" });
  });
});

describe("executeRun — the audit trail names the worker, not the operator", () => {
  it("settles with the worker label, leaving who-asked on the run row", async () => {
    registry.set("youtube_comments", connector("youtube_comments", { signals: [signal("a")] }));
    const h = harness({ sources: [sourceRow("s1", "youtube_comments")] });

    await executeRun(
      h.store,
      { runId: "run-9", sourceIds: ["s1"], targetPersona: "learner", attempts: 1, requestedByLabel: "asha" },
      "cron:sales-runs",
    );

    // Not "asha": she queued it, she did not make the outbound calls.
    // `leadops_finish_run` copies `requested_by_label` off the run into
    // the same audit row's metadata, so both actors are recorded without
    // either being claimed as the other.
    expect(h.finished[0]?.actorLabel).toBe("cron:sales-runs");
  });
});

describe("sweepQueuedRuns", () => {
  it("claims nothing and calls nobody when the queue is empty", async () => {
    const h = harness({ sources: [], claim: [] });
    const swept = await sweepQueuedRuns(h.store, "cron:sales-runs", 5);
    expect(swept.claimed).toBe(0);
    expect(swept.runs).toHaveLength(0);
    expect(h.finished).toHaveLength(0);
  });

  it("executes every claimed run", async () => {
    registry.set("youtube_comments", connector("youtube_comments", { signals: [signal("a")] }));
    const h = harness({
      sources: [sourceRow("s1", "youtube_comments")],
      claim: [
        { runId: "r1", sourceIds: ["s1"], targetPersona: "learner", attempts: 1, requestedByLabel: "asha" },
        { runId: "r2", sourceIds: ["s1"], targetPersona: "mentor", attempts: 1, requestedByLabel: "bala" },
      ],
    });

    const swept = await sweepQueuedRuns(h.store, "cron:sales-runs", 5);
    expect(swept.claimed).toBe(2);
    expect(swept.runs.map((r) => r.runId)).toEqual(["r1", "r2"]);
    expect(h.finished.map((f) => f.runId)).toEqual(["r1", "r2"]);
  });

  /**
   * ⚠️  ONE RUN THROWING MUST NOT ABANDON THE BATCH. `executeRun` absorbs
   *     per-source and per-signal failures, so a throw reaching the sweep
   *     is structural — and a worker that stops at the first structural
   *     problem leaves everything behind it queued until somebody notices.
   */
  it("records a run that threw outright and carries on", async () => {
    registry.set("youtube_comments", connector("youtube_comments", { signals: [signal("a")] }));
    const h = harness({
      sources: [sourceRow("s1", "youtube_comments")],
      claim: [
        { runId: "r1", sourceIds: ["s1"], targetPersona: "learner", attempts: 1, requestedByLabel: null },
        { runId: "r2", sourceIds: ["s1"], targetPersona: "learner", attempts: 1, requestedByLabel: null },
      ],
    });

    // Make the FIRST run throw somewhere `executeRun` does not catch.
    let calls = 0;
    const leadops = h.store.leadops as unknown as { sources: () => Promise<unknown> };
    const realSources = leadops.sources.bind(leadops);
    leadops.sources = async () => {
      calls += 1;
      if (calls === 1) throw new Error("the database went away");
      return realSources();
    };

    const swept = await sweepQueuedRuns(h.store, "cron:sales-runs", 5);

    expect(swept.claimed).toBe(2);
    expect(swept.failed).toEqual([{ runId: "r1", message: "the database went away" }]);
    // r1 settled as failed, r2 ran normally. Neither was left queued.
    expect(h.finished.map((f) => [f.runId, f.status])).toEqual([
      ["r1", "failed"],
      ["r2", "success"],
    ]);
  });

  /**
   * If settling the failure also fails, the run must be LEFT ALONE rather
   * than reported clean: `leadops_claim_runs` re-claims a run stale for
   * fifteen minutes, so leaving it recoverable is the correct answer and
   * swallowing the error is what would actually lose it.
   */
  it("does not pretend to have settled a run it could not settle", async () => {
    const h = harness({
      sources: [],
      finishThrows: true,
      claim: [
        { runId: "r1", sourceIds: ["gone"], targetPersona: "learner", attempts: 1, requestedByLabel: null },
      ],
    });

    const swept = await sweepQueuedRuns(h.store, "cron:sales-runs", 5);
    expect(swept.claimed).toBe(1);
    expect(swept.failed[0]?.runId).toBe("r1");
    expect(h.finished).toHaveLength(0);
  });
});
