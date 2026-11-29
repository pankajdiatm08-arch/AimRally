/**
 * 235 — the in-repo FAKE provider. No network: it serves canned public posts
 * so the connector path (credentials in, posts out, isolation, retries,
 * honest run status) can be tested end to end.
 *
 *   credentials.token = "invalid"     → every source fails with an auth error
 *   source starting "down"            → that source is unavailable
 *   source starting "limited"         → its first page is rate-limited twice, then served
 *   any other source                  → two pages of posts
 */
import { ConnectorError, type ConnectorPage, type DemandConnector } from "./types";
import { FAKE_POSTS } from "./fakePosts";

const attempts = new Map<string, number>();

export const fakeConnector: DemandConnector = {
  key: "fake",
  label: "Test source (no network)",
  credentialFields: ["token"],
  async fetchPage({ credentials, source, cursor }): Promise<ConnectorPage> {
    if (!credentials.token || credentials.token === "invalid") {
      throw new ConnectorError("auth", "The test source refused the token. Check it and try again.");
    }
    if (source.startsWith("down")) {
      throw new ConnectorError("unavailable", `The source "${source}" is not answering right now.`);
    }
    if (source.startsWith("limited") && !cursor) {
      const key = `${source}:${cursor ?? ""}`;
      const n = (attempts.get(key) ?? 0) + 1;
      attempts.set(key, n);
      if (n <= 2) throw new ConnectorError("rate_limited", "Too many requests to the test source.", 10);
    }
    const page = cursor ? Number(cursor) : 0;
    const posts = FAKE_POSTS.slice(page * 2, page * 2 + 2).map((p, i) => ({
      ...p,
      url: p.url ? `${p.url}${source.replace(/[^a-z0-9]/gi, "").slice(0, 6).toLowerCase()}${page}${i}/` : null,
    }));
    const next = (page + 1) * 2 < FAKE_POSTS.length ? String(page + 1) : null;
    return { posts, nextCursor: next };
  },
};

/** For tests: forget how many times a rate-limited source was asked. */
export function resetFakeConnector(): void {
  attempts.clear();
}
