/**
 * 235 — one connector run across several sources, each on its own.
 *
 *   · ISOLATED. A source that fails is recorded as failed, with a sentence a
 *     person can act on; the others carry on (owner's #46, #121).
 *   · BOUNDED RETRIES. A rate limit is retried at most twice, waiting what
 *     the provider asked (or 500 ms, then 1 s) — never hammering (#45).
 *   · NO RETRY ON A BAD CREDENTIAL. An auth failure is reported at once with
 *     "check the key" (#122); retrying it would only repeat the refusal.
 *   · HONEST TOTALS. Each source reports what it fetched; the run's status
 *     (succeeded / partial / failed) is computed from them in Postgres.
 *   · THE CREDENTIALS ARE NEVER IN WHAT THIS RETURNS — not in the results,
 *     not in an error message.
 */
import { ConnectorError, type ConnectorPost, type DemandConnector } from "./types";
import type { SourceResult } from "../types";

export type RunInput = {
  connector: DemandConnector;
  credentials: Readonly<Record<string, string>>;
  sources: readonly string[];
  query: string;
  maxPosts: number;
  /** Injected so tests do not wait. */
  sleep?: (ms: number) => Promise<void>;
  maxPagesPerSource?: number;
};

export type RunOutput = {
  posts: Array<ConnectorPost & { source: string }>;
  sourceResults: SourceResult[];
};

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function sentence(e: unknown, source: string): string {
  if (e instanceof ConnectorError) {
    if (e.kind === "auth") return "The credentials were refused. Check the key or token and try again.";
    if (e.kind === "rate_limited") return `The platform is limiting requests for "${source}". Try again later.`;
    return e.message.slice(0, 200);
  }
  return `"${source}" could not be read.`;
}

export async function runConnector(input: RunInput): Promise<RunOutput> {
  const sleep = input.sleep ?? defaultSleep;
  const maxPages = input.maxPagesPerSource ?? 5;
  const posts: RunOutput["posts"] = [];
  const sourceResults: SourceResult[] = [];

  for (const source of input.sources) {
    let cursor: string | null = null;
    let fetched = 0;
    let error: string | null = null;
    let pages = 0;
    try {
      do {
        let attempt = 0;
        for (;;) {
          try {
            const page = await input.connector.fetchPage({ credentials: input.credentials, source, query: input.query, cursor });
            for (const post of page.posts) {
              if (posts.length >= input.maxPosts) break;
              posts.push({ ...post, source });
              fetched += 1;
            }
            cursor = page.nextCursor;
            break;
          } catch (e) {
            if (e instanceof ConnectorError && e.kind === "rate_limited" && attempt < 2) {
              await sleep(e.retryAfterMs ?? (attempt === 0 ? 500 : 1000));
              attempt += 1;
              continue;
            }
            throw e;
          }
        }
        pages += 1;
      } while (cursor && pages < maxPages && posts.length < input.maxPosts);
    } catch (e) {
      error = sentence(e, source);
    }
    sourceResults.push({ source, ok: error === null, fetched, cursor, error });
  }
  return { posts, sourceResults };
}
