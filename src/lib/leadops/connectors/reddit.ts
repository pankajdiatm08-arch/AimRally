/**
 * Reddit search, through the authorised OAuth API.
 *
 * Authorised because: a registered application with a bearer token reads
 * public posts through Reddit's documented API, identifying itself in the
 * user-agent as Reddit's terms require, within its rate limits.
 *
 * ⚠️  THE ONLY CONTACT ROUTE TAKEN IS THE USER PROFILE URL, basis
 *     `public_profile`. `selftext` is stored as evidence of intent, not
 *     mined for an email address.
 */
import { arr, at, isoFromUnixSeconds, num, str } from "../external";
import type { LeadConnector, LeadSourceConfig, RawSignal } from "../types";
import { kindForStatus, SourcePullError } from "../sourceHealth";
import { brand } from "@/config/brand";

export class RedditSearchConnector implements LeadConnector {
  readonly kind = "reddit_search" as const;
  readonly platform = "reddit" as const;

  async pull(source: LeadSourceConfig, cursor: string | null) {
    const token = process.env.REDDIT_BEARER_TOKEN ?? "";
    if (!token) throw new SourcePullError("REDDIT_BEARER_TOKEN is not configured", "credential");

    const query = str(source.config.query);
    if (!query) throw new SourcePullError("This source has no query configured", "configuration");
    const subreddit = str(source.config.subreddit);

    const endpoint = subreddit
      ? `https://oauth.reddit.com/r/${encodeURIComponent(subreddit)}/search`
      : "https://oauth.reddit.com/search";

    const url = new URL(endpoint);
    url.searchParams.set("q", query);
    url.searchParams.set("limit", "100");
    url.searchParams.set("sort", "new");
    url.searchParams.set("restrict_sr", subreddit ? "1" : "0");
    if (cursor) url.searchParams.set("after", cursor);

    const res = await fetch(url, {
      headers: {
        authorization: `Bearer ${token}`,
        // Reddit's terms require an identifying user-agent. An anonymous
        // one is how an integration gets blocked and deserves to be.
        "user-agent": `${brand.name.replace(/\s+/g, "")}LeadOps/1.0 (authorised integration)`,
      },
    });
    if (!res.ok) throw new SourcePullError(`Reddit API returned ${res.status}`, kindForStatus(res.status));

    const body: unknown = await res.json();
    const now = new Date().toISOString();
    const signals: RawSignal[] = [];

    for (const child of arr(at(body, "data", "children"))) {
      const post = at(child, "data");
      const id = str(at(post, "name")) ?? str(at(post, "id"));
      const author = str(at(post, "author"));
      if (!id || !author) continue;
      // `[deleted]` is not a person and cannot be contacted.
      if (author === "[deleted]" || author === "AutoModerator") continue;

      const text = [str(at(post, "title")), str(at(post, "selftext"))]
        .filter(Boolean)
        .join("\n");
      if (!text) continue;

      const profileUrl = `https://www.reddit.com/user/${encodeURIComponent(author)}/`;
      const permalink = str(at(post, "permalink"));

      signals.push({
        externalId: id,
        platform: this.platform,
        accountId: author,
        displayName: author,
        handle: author,
        profileUrl,
        observedAt: isoFromUnixSeconds(at(post, "created_utc"), now),
        text,
        ...(permalink ? { url: `https://www.reddit.com${permalink}` } : {}),
        contacts: [{ kind: "profile", value: profileUrl, consentBasis: "public_profile" }],
        metadata: {
          subreddit: str(at(post, "subreddit")) ?? "",
          score: num(at(post, "score")) ?? 0,
          numComments: num(at(post, "num_comments")) ?? 0,
        },
      });
    }

    return { signals, nextCursor: str(at(body, "data", "after")) ?? null };
  }
}
