import { describe, expect, it } from "vitest";
import { youtubeVideoId } from "./connectors/youtube";
import { upsertSourceSchema } from "./validation";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  ONE YOUTUBE SOURCE IS ONE VIDEO
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  THE DEFECT: ONE PAGE TOKEN SHARED ACROSS SEVERAL VIDEO IDS.
 *
 *      `config.videoIds` accepted a list and `lead_sources` holds a
 *      SINGLE `cursor_token`. The connector sent the same `pageToken` for
 *      every video in the list and overwrote `nextCursor` on each
 *      iteration, so the token stored at the end of a run belonged to
 *      whichever video was last and was then replayed against all of
 *      them. A YouTube page token is scoped to the request that produced
 *      it, so pagination was silently wrong for every video after the
 *      first. Reported by an external re-audit; confirmed by reading the
 *      loop before changing it.
 *
 *  ⚠️  REFUSED, NEVER TRUNCATED. The tempting fix is "take the first id
 *      and carry on", and it is the same defect class as the toggle that
 *      erased `config`: software deciding on an operator's behalf which
 *      part of their configuration to discard. A named refusal that says
 *      what to do is the honest answer.
 *
 *  Three layers, because a config shape is exactly the kind of rule that
 *  gets worked around: this file covers the boundary schema and the
 *  connector's reader. The database trigger is asserted against real
 *  Postgres in `src/lib/db/pglite/salesRunQueue.test.ts` and in migration
 *  220's own probe.
 * ═══════════════════════════════════════════════════════════════════════
 */

describe("youtubeVideoId", () => {
  it("accepts the new single-id shape", () => {
    expect(youtubeVideoId({ videoId: "VID_A" })).toBe("VID_A");
  });

  it("accepts a legacy single-element list, because existing rows hold one", () => {
    expect(youtubeVideoId({ videoIds: ["VID_A"] })).toBe("VID_A");
  });

  it("accepts the two shapes agreeing with each other", () => {
    expect(youtubeVideoId({ videoId: "VID_A", videoIds: ["VID_A"] })).toBe("VID_A");
  });

  /**
   * ⚠️  THE ONE THAT MATTERS. Before this, three ids meant three requests
   *     sharing one page token.
   */
  it("REFUSES a list, naming the count and what to do about it", () => {
    expect(() => youtubeVideoId({ videoIds: ["A", "B", "C"] })).toThrow(/names 3 videos/);
    expect(() => youtubeVideoId({ videoIds: ["A", "B", "C"] })).toThrow(/one source per video/);
  });

  it("refuses a source with no video id at all", () => {
    expect(() => youtubeVideoId({})).toThrow(/no video id/);
    expect(() => youtubeVideoId({ videoIds: [] })).toThrow(/no video id/);
  });

  it("refuses contradictory shapes rather than guessing which wins", () => {
    expect(() => youtubeVideoId({ videoId: "VID_A", videoIds: ["VID_B"] })).toThrow(/Keep one/);
  });

  it("ignores blank entries in a legacy list", () => {
    expect(youtubeVideoId({ videoIds: ["", "VID_A"] })).toBe("VID_A");
  });
});

describe("upsertSourceSchema — the YouTube rule at the boundary (rule 8)", () => {
  const base = {
    platform: "youtube" as const,
    connector: "youtube_comments" as const,
    authMode: "public_api" as const,
    label: "BPSC strategy video",
    authorisationNote: "Public comments on our own channel, read through the YouTube Data API.",
    reason: "configuring one video",
  };

  it("accepts exactly one video id", () => {
    expect(upsertSourceSchema.safeParse({ ...base, config: { videoId: "VID_A" } }).success).toBe(
      true,
    );
    expect(upsertSourceSchema.safeParse({ ...base, config: { videoIds: ["VID_A"] } }).success).toBe(
      true,
    );
  });

  it("refuses two, on the `config` field, with a message a form can show", () => {
    const parsed = upsertSourceSchema.safeParse({
      ...base,
      config: { videoIds: ["VID_A", "VID_B"] },
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    const issue = parsed.error.issues.find((i) => i.path[0] === "config");
    expect(issue?.message).toMatch(/only one video/);
    expect(issue?.message).toMatch(/one source per video/);
  });

  it("refuses a YouTube source with no video id", () => {
    expect(upsertSourceSchema.safeParse({ ...base, config: {} }).success).toBe(false);
  });

  /**
   * The rule is scoped to the connector that has the cursor problem. A
   * refinement that refused every multi-valued config would break Reddit,
   * which legitimately searches several subreddits in one request and has
   * no per-subreddit cursor.
   */
  it("does not leak onto another connector", () => {
    const parsed = upsertSourceSchema.safeParse({
      ...base,
      platform: "reddit",
      connector: "reddit_search",
      authMode: "oauth",
      config: { subreddits: ["r/one", "r/two"], query: "bpsc mentor" },
    });
    expect(parsed.success).toBe(true);
  });
});
