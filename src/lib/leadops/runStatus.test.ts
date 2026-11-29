import { describe, expect, it } from "vitest";
import { isSettledRunStatus, settledRunLabel, settleRunStatus } from "./runStatus";
import { classifySourceFailure, kindForStatus, sourceFailureAction, SourcePullError } from "./sourceHealth";
import { declaredLanguages, languageFit } from "./service";

/**
 * 243 — the run-status rule and the source-failure kinds, as pure functions.
 * The owner's acceptance cases S3 #123 (partial is partial), #122 (a
 * credential failure says what to do) and #98 (language fit).
 */
describe("settleRunStatus", () => {
  it("is success only when every source worked", () => {
    expect(settleRunStatus({ requested: 3, failedSources: 0, attempted: 10, refused: 0 })).toBe("success");
  });

  it("is partial — not success, not failed — when some sources failed (S3 #123)", () => {
    expect(settleRunStatus({ requested: 3, failedSources: 1, attempted: 10, refused: 0 })).toBe("partial");
    expect(settleRunStatus({ requested: 2, failedSources: 1, attempted: 0, refused: 0 })).toBe("partial");
  });

  it("is failed when every source failed, or every signal was refused", () => {
    expect(settleRunStatus({ requested: 2, failedSources: 2, attempted: 0, refused: 0 })).toBe("failed");
    expect(settleRunStatus({ requested: 1, failedSources: 0, attempted: 4, refused: 4 })).toBe("failed");
  });

  it("keeps a re-run that learned nothing new a success", () => {
    expect(settleRunStatus({ requested: 1, failedSources: 0, attempted: 0, refused: 0 })).toBe("success");
  });

  it("treats partial as settled, and labels it with the count", () => {
    expect(isSettledRunStatus("partial")).toBe(true);
    expect(isSettledRunStatus("queued")).toBe(false);
    expect(settledRunLabel("partial", 1, 3)).toBe("Partly successful: 1 of 3 sources failed");
  });
});

describe("source failure kinds (S3 #122)", () => {
  it("reads a connector's own kind, and an HTTP status otherwise", () => {
    expect(classifySourceFailure(new SourcePullError("YOUTUBE_API_KEY is not configured", "credential"))).toBe("credential");
    expect(classifySourceFailure(new Error("Reddit API returned 401"))).toBe("credential");
    expect(classifySourceFailure(new Error("429 Too Many Requests"))).toBe("rate_limit");
    expect(classifySourceFailure(new Error("YouTube Data API returned 503"))).toBe("unavailable");
    expect(classifySourceFailure(new Error("something odd"))).toBe("other");
    expect(kindForStatus(403)).toBe("access");
  });

  it("says where to fix a credential, by setting name, never a value", () => {
    const action = sourceFailureAction("youtube_comments", "credential");
    expect(action).toMatch(/YOUTUBE_API_KEY/);
    expect(action).toMatch(/server environment/);
    expect(sourceFailureAction("reddit_search", "credential")).toMatch(/REDDIT_BEARER_TOKEN/);
    expect(sourceFailureAction("unknown_connector", "credential")).toMatch(/credential/);
  });
});

describe("language fit (S3 #98)", () => {
  it("counts only when the source declares the languages its classes are taught in", () => {
    expect(declaredLanguages({ config: {} })).toEqual([]);
    expect(declaredLanguages({ config: { languages: ["hi", " en "] } })).toEqual(["hi", "en"]);
    expect(languageFit("hi", [])).toBeNull();
  });

  it("is 1 for a match, 0 for a mismatch, and null when the language is unknown", () => {
    expect(languageFit("hi", ["hi", "en"])).toBe(1);
    // Romanised Hindi counts as Hindi.
    expect(languageFit("hi-Latn", ["hi"])).toBe(1);
    expect(languageFit("ta", ["hi", "en"])).toBe(0);
    expect(languageFit("und", ["hi"])).toBeNull();
    expect(languageFit(null, ["hi"])).toBeNull();
  });
});
