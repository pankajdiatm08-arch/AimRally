/**
 * YouTube comment threads, through the YouTube Data API v3.
 *
 * Authorised because: an API key reads material the author published
 * publicly, through the interface Google provides for exactly that, under
 * its published quota. No login is bypassed and no page is scraped.
 *
 * ⚠️  THE ONLY CONTACT ROUTE TAKEN IS THE AUTHOR'S CHANNEL URL, basis
 *     `public_profile`. An email or phone number typed into a comment is
 *     NOT collected — the author published it to the thread, not to us,
 *     and harvesting it is the behaviour `contentScan` exists to keep out
 *     of the product.
 *
 * ⚠️  ONE SOURCE IS ONE VIDEO, AND BEFORE THIS IT SILENTLY WAS NOT.
 *
 *     `config.videoIds` accepted a list and the source holds a SINGLE
 *     `cursor_token`. The same `pageToken` was therefore sent for every
 *     video in the list, and `nextCursor` was overwritten on each
 *     iteration — so the token stored at the end of a run belonged to
 *     whichever video happened to be last, and was then replayed against
 *     all of them. A YouTube page token is scoped to the request that
 *     produced it, so the second run either errored or returned the wrong
 *     page for every video after the first. Reported by an external
 *     re-audit; confirmed by reading the loop.
 *
 *     Two fixes were available: a per-video cursor map, or one video per
 *     source. This is the second, and the reason is not just that it is
 *     smaller. A source's state becomes comprehensible — `cursor_token`
 *     means one thing — `lead_sources.last_error` names a video rather
 *     than a bag of them, and a quota failure on one video cannot poison
 *     its siblings, which with a shared cursor it could. The cost is more
 *     rows in the console, which is a cost worth paying for state anybody
 *     can reason about.
 *
 *     Enforced in three places, because a config shape is exactly the
 *     kind of rule that gets worked around: `upsertSourceSchema` refuses
 *     a second id at the boundary (rule 8), a trigger refuses it in
 *     Postgres (migration 220), and this connector refuses to GUESS when
 *     it finds one anyway. A pre-existing multi-id row cannot be
 *     silently truncated to its first id here: dropping configuration on
 *     the operator's behalf is the same defect class as the toggle that
 *     erased `config`.
 */
import { arr, at, isoFromString, num, str } from "../external";
import type { LeadConnector, LeadSourceConfig, RawSignal } from "../types";
import { kindForStatus, SourcePullError } from "../sourceHealth";

/**
 * The one video a source names.
 *
 * Accepts `videoId` (the shape from 220 onwards) and a single-element
 * `videoIds` (what existing rows hold), and REFUSES a list — naming the
 * count, so the message says what to do rather than just that something
 * is wrong.
 */
export function youtubeVideoId(config: Record<string, unknown>): string {
  const single = str(config.videoId);
  const list = arr(config.videoIds).map(String).filter(Boolean);

  if (single && list.length === 0) return single;
  if (single && list.length === 1 && list[0] === single) return single;
  if (single) {
    throw new SourcePullError(
      "This source names both videoId and a different videoIds list. Keep one video id.",
      "configuration",
    );
  }
  if (list.length === 1) return list[0]!;
  if (list.length === 0) throw new SourcePullError("This source has no video id configured", "configuration");

  throw new SourcePullError(
    `This source names ${list.length} videos, and a YouTube source may name only one. ` +
      "A page token belongs to one video, and a source holds one cursor, so the second " +
      "video onwards would be paginated with the wrong token. Split it into one source " +
      "per video.",
    "configuration",
  );
}

export class YouTubeCommentsConnector implements LeadConnector {
  readonly kind = "youtube_comments" as const;
  readonly platform = "youtube" as const;

  async pull(source: LeadSourceConfig, cursor: string | null) {
    const apiKey = process.env.YOUTUBE_API_KEY ?? "";
    if (!apiKey) throw new SourcePullError("YOUTUBE_API_KEY is not configured", "credential");

    const videoId = youtubeVideoId(source.config);

    const signals: RawSignal[] = [];
    const now = new Date().toISOString();

    const url = new URL("https://www.googleapis.com/youtube/v3/commentThreads");
    url.searchParams.set("part", "snippet");
    url.searchParams.set("videoId", videoId);
    url.searchParams.set("maxResults", "100");
    url.searchParams.set("textFormat", "plainText");
    url.searchParams.set("key", apiKey);
    // One video, one cursor, so this token is the one this video produced.
    if (cursor) url.searchParams.set("pageToken", cursor);

    const res = await fetch(url, { headers: { accept: "application/json" } });
    if (!res.ok) {
      // The status, not the body: a quota error body can echo the key.
      // YouTube answers an invalid key with 400, so 400 is a credential
      // problem here; the action text also points at the video id.
      throw new SourcePullError(
        `YouTube Data API returned ${res.status}`,
        res.status === 400 ? "credential" : kindForStatus(res.status),
      );
    }
    const body: unknown = await res.json();
    const nextCursor = str(at(body, "nextPageToken")) ?? null;

    for (const item of arr(at(body, "items"))) {
      const id = str(at(item, "id"));
      const snip = at(item, "snippet", "topLevelComment", "snippet");
      const text = str(at(snip, "textOriginal")) ?? str(at(snip, "textDisplay"));
      const channelId = str(at(snip, "authorChannelId", "value"));
      if (!id || !text || !channelId) continue;

      const channelUrl = str(at(snip, "authorChannelUrl"));

      signals.push({
        externalId: id,
        platform: this.platform,
        accountId: channelId,
        ...(str(at(snip, "authorDisplayName")) ? { displayName: str(at(snip, "authorDisplayName"))! } : {}),
        ...(channelUrl ? { handle: channelUrl.split("/").pop() ?? channelId, profileUrl: channelUrl } : {}),
        observedAt: isoFromString(at(snip, "publishedAt"), now),
        text,
        url: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&lc=${encodeURIComponent(id)}`,
        contacts: channelUrl
          ? [{ kind: "profile", value: channelUrl, consentBasis: "public_profile", sourceUrl: channelUrl }]
          : [],
        metadata: { videoId, likeCount: num(at(snip, "likeCount")) ?? 0 },
      });
    }

    return { signals, nextCursor };
  }
}
