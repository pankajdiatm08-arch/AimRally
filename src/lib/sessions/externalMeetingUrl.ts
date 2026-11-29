/**
 * The browser/API counterpart to `external_delivery_host()` in the database.
 *
 * A trusted provider hostname alone is not a class destination: provider home,
 * create, and schedule pages are all safe domains but would strand a learner
 * after they press Join. Keep this intentionally narrow. It rejects known
 * non-join pages without inventing provider-specific meeting-ID rules that
 * would reject legitimate regional, webinar, or personal-room links.
 */
export type ExternalMeetingProvider = "google_meet" | "zoom";

export type ParsedExternalMeetingUrl = {
  provider: ExternalMeetingProvider;
  url: URL;
  normalized: string;
  host: string;
  /** A signal for the mentor editor only, never an admission guarantee. */
  hasEmbeddedZoomPasscode: boolean;
};

function isProvider(value: unknown): value is ExternalMeetingProvider {
  return value === "google_meet" || value === "zoom";
}

function isJoinPath(provider: ExternalMeetingProvider, pathname: string): boolean {
  const path = (pathname.replace(/\/+$/, "") || "/").toLowerCase();
  if (path === "/") return false;

  if (provider === "google_meet") {
    // Direct meeting codes and Workspace lookup links are both legitimate.
    return path !== "/new" && path !== "/landing" && !path.startsWith("/new/") && !path.startsWith("/landing/");
  }

  // These are Zoom's generic landing/create routes, not a particular room.
  return ![
    "/join",
    "/start",
    "/meeting",
    "/meeting/schedule",
  ].includes(path) && !path.startsWith("/meeting/schedule/");
}

/**
 * Parses a manual provider invitation only when it is a complete HTTPS join
 * destination for the selected provider. It deliberately does not require a
 * Zoom `pwd` query: a room can legitimately have no passcode, and providers
 * can use other join mechanisms. The mentor UI can still flag its absence.
 */
export function parseExternalMeetingJoinUrl(
  providerValue: unknown,
  value: unknown,
): ParsedExternalMeetingUrl | null {
  if (!isProvider(providerValue)) return null;
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw || raw.length > 2_000 || !raw.startsWith("https://")) return null;
  // Match the database's protection against browser parser differences.
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f]/.test(raw) || raw.includes("\\")) return null;

  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    const hostAllowed = providerValue === "google_meet"
      ? host === "meet.google.com"
      : host === "zoom.us" || host.endsWith(".zoom.us");
    if (
      url.protocol !== "https:"
      || url.username !== ""
      || url.password !== ""
      || url.port !== ""
      || !hostAllowed
      || !isJoinPath(providerValue, url.pathname)
    ) return null;

    return {
      provider: providerValue,
      url,
      normalized: url.toString(),
      host,
      hasEmbeddedZoomPasscode: providerValue === "zoom" && Boolean(url.searchParams.get("pwd")),
    };
  } catch {
    return null;
  }
}
