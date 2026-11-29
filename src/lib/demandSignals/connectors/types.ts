/**
 * 235 — the interface an official-API connector implements.
 *
 * A connector reads posts through an API the ORGANISER holds credentials for
 * (their own YouTube Data API key, a Telegram bot in their own channel …).
 * The credentials arrive with the request, are used for that one call and
 * are never stored, logged or returned — there is no column, no file and no
 * log line that could hold one. Nothing here scrapes: a connector that
 * cannot use an official, authorised API does not exist.
 *
 * Only the fake provider (`fake.ts`) is registered in this repository, and
 * only on local drivers or when `DEMAND_SIGNALS_FAKE_CONNECTOR=1`: no live
 * third-party call is made by this module.
 */

export type ConnectorPost = {
  url: string | null;
  platform?: string | null;
  text: string;
  postedAt?: string | null;
};

export type ConnectorPage = { posts: ConnectorPost[]; nextCursor: string | null };

export type ConnectorFetch = {
  credentials: Readonly<Record<string, string>>;
  /** One source the organiser named: a channel, a video, a group the API can read. */
  source: string;
  query: string;
  cursor: string | null;
};

export interface DemandConnector {
  key: string;
  label: string;
  /** Names of the credential fields to ask for. Shown in the form; never stored. */
  credentialFields: readonly string[];
  fetchPage(args: ConnectorFetch): Promise<ConnectorPage>;
}

export type ConnectorErrorKind = "auth" | "rate_limited" | "unavailable";

/** A refusal from the provider, with an action a person can take. */
export class ConnectorError extends Error {
  constructor(
    readonly kind: ConnectorErrorKind,
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "ConnectorError";
  }
}
