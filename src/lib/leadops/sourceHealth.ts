/**
 * Why a source failed, as a KIND a person can act on (243 · owner case
 * S3 #122: "invalid credential → source marked failed with actionable
 * error").
 *
 * ⚠️  NEVER A CREDENTIAL. Connectors report an HTTP status or a missing
 *     setting by its NAME, never a key or a response body (a quota error
 *     body can echo the key), and the action text names WHERE to fix
 *     something, never what the value is.
 */
export const SOURCE_FAILURE_KINDS = [
  "credential",
  "access",
  "rate_limit",
  "configuration",
  "unavailable",
  "refused",
  "other",
] as const;
export type SourceFailureKind = (typeof SOURCE_FAILURE_KINDS)[number];

export class SourcePullError extends Error {
  readonly kind: SourceFailureKind;
  constructor(message: string, kind: SourceFailureKind) {
    super(message);
    this.name = "SourcePullError";
    this.kind = kind;
  }
}

/** The kind an HTTP failure status means. */
export function kindForStatus(status: number): SourceFailureKind {
  if (status === 401) return "credential";
  if (status === 403) return "access";
  if (status === 429) return "rate_limit";
  if (status >= 500) return "unavailable";
  return "other";
}

/**
 * A connector's throw, classified. A `SourcePullError` carries its own
 * kind; anything else is read from the HTTP status in its message, and is
 * `other` when there is none.
 */
export function classifySourceFailure(e: unknown): SourceFailureKind {
  if (e instanceof SourcePullError) return e.kind;
  const message = e instanceof Error ? e.message : String(e ?? "");
  const status = Number(message.match(/\b([1-5]\d\d)\b/)?.[1] ?? Number.NaN);
  return Number.isFinite(status) ? kindForStatus(status) : "other";
}

/** The setting each pulling connector reads its credential from — a name, not a value. */
const CREDENTIAL_SETTING: Record<string, { what: string; setting: string }> = {
  youtube_comments: { what: "YouTube Data API key", setting: "YOUTUBE_API_KEY" },
  reddit_search: { what: "Reddit bearer token", setting: "REDDIT_BEARER_TOKEN" },
};

/** What a person should do next, in one sentence. */
export function sourceFailureAction(connector: string, kind: SourceFailureKind | string | null): string {
  const cred = CREDENTIAL_SETTING[connector];
  switch (kind) {
    case "credential":
      return cred
        ? `Add a valid ${cred.what} as ${cred.setting} in the server environment, then run this source again.`
        : "Check this source's credential in the server environment, then run it again.";
    case "access":
      return "The platform refused access. Check that the key or app has permission for this source, then run it again.";
    case "rate_limit":
      return "The platform is rate-limiting us. Wait before running this source again; nothing needs changing.";
    case "configuration":
      return "This source is missing or has a wrong setting, such as its video id or query. Edit the source, then run it again.";
    case "unavailable":
      return "The platform did not answer properly. Run this source again later; nothing needs changing.";
    case "refused":
      return "Every signal this source returned was refused. Read the run's error to see why, then fix the source.";
    default:
      return "Read the run's error for the details, then run this source again.";
  }
}

/** A short label for a kind, for a chip. */
export function sourceFailureLabel(kind: SourceFailureKind | string | null): string {
  switch (kind) {
    case "credential":
      return "Credential problem";
    case "access":
      return "Access refused";
    case "rate_limit":
      return "Rate-limited";
    case "configuration":
      return "Setting missing";
    case "unavailable":
      return "Platform unavailable";
    case "refused":
      return "Every signal refused";
    default:
      return "Failed";
  }
}
