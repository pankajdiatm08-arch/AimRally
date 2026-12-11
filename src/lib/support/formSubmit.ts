/**
 * Server-only notification transport for the support inbox.
 *
 * The FormSubmit endpoint contains the recipient address and must never be
 * exposed to the browser. The support conversation remains the source of
 * truth even when this notification transport is unavailable.
 */
export type SupportInboxNotification = {
  name?: string | null;
  email?: string | null;
  category: string;
  subject: string;
  message: string;
};

const SENSITIVE = /(?:\botp\b|one[- ]?time code|password|passcode|cvv|card\s*(?:number|no)|upi\s*pin|access[_ -]?token|api[_ -]?key|secret[_ -]?key|private[_ -]?key|bearer\s+[a-z0-9._~-]+)/i;

export function hasSensitiveSupportData(input: Pick<SupportInboxNotification, "subject" | "message">): boolean {
  return SENSITIVE.test(`${input.subject}\n${input.message}`);
}

function configuredEndpoint(): URL | null {
  const raw = process.env.FORMSUBMIT_ENDPOINT?.trim();
  if (!raw) return null;

  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:" || (host !== "formsubmit.co" && host !== "www.formsubmit.co")) {
      return null;
    }
    if (url.username || url.password || url.port) return null;
    return url;
  } catch {
    return null;
  }
}

export async function notifySupportInbox(input: SupportInboxNotification): Promise<boolean> {
  const endpoint = configuredEndpoint();
  if (!endpoint) return false;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://www.aimrally.com").replace(/\/$/, "");

  try {
    const body = new URLSearchParams({
      name: input.name?.trim() || "AimRally user",
      email: input.email?.trim() || "",
      category: input.category,
      subject: input.subject,
      message: input.message,
      _subject: `[AimRally support] ${input.subject}`,
      _template: "table",
      _captcha: "false",
      ...(input.email?.trim() ? { _replyto: input.email.trim() } : {}),
    });

    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Requested-With": "XMLHttpRequest",
        Origin: appUrl,
        Referer: `${appUrl}/support`,
      },
      body,
      redirect: "error",
      cache: "no-store",
      signal: controller.signal,
    });

    const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
    const responseText = await response.text();
    if (!response.ok || !contentType.includes("application/json")) {
      console.error(`[support] inbox notification failed with HTTP ${response.status}`);
      return false;
    }

    try {
      const payload = JSON.parse(responseText) as { success?: unknown };
      return payload.success === true || payload.success === "true";
    } catch {
      console.error("[support] inbox notification returned invalid JSON");
      return false;
    }
  } catch (error) {
    console.error("[support] inbox notification failed", error);
    return false;
  } finally {
    clearTimeout(timeout);
  }
}
