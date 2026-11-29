/**
 * ═══════════════════════════════════════════════════════════════════════
 *  ONE-TIME CODES: GETTING ONE FROM AN SMS INTO THE FIELD
 * ═══════════════════════════════════════════════════════════════════════
 *  Pure, so the server (which writes the SMS) and the browser (which reads
 *  it back) share one definition of what a code looks like.
 *
 *  Three ways a code reaches the field, and this file serves two of them:
 *
 *    · iOS / macOS Safari — `autocomplete="one-time-code"` offers the code
 *      from Messages above the keyboard. Works on any SMS that contains a
 *      code; the origin line below additionally limits the suggestion to
 *      OUR domain, so a phishing page cannot be handed it.
 *    · Android Chrome (browser and installed app) — the WebOTP API reads
 *      the SMS after a one-tap consent sheet, but ONLY if the message ends
 *      with `@<host> #<code>`. Without that line it never fires.
 *    · Anyone, anywhere — copy and paste. People copy the whole message as
 *      often as the code, and a 6-character field cuts a paste to its first
 *      six characters, so "Your code is 123456" arrived as nothing.
 *      `extractOtp` finds the code in whatever was pasted.
 * ═══════════════════════════════════════════════════════════════════════
 */

export const OTP_LENGTH = 6;

/**
 * The code inside arbitrary text: a run of exactly six digits (not six
 * digits out of a phone number), else the digits of something like
 * "123 456". Null when there is no unambiguous code.
 */
export function extractOtp(text: string): string | null {
  const exact = /(?<!\d)\d{6}(?!\d)/.exec(text ?? "");
  if (exact) return exact[0];
  const digits = (text ?? "").replace(/\D/g, "");
  return digits.length === OTP_LENGTH ? digits : null;
}

/**
 * `@aimrally.in #123456` — the origin-bound line WebOTP and Safari match on.
 *
 * Null for a missing or unparseable URL, for localhost and for a bare IP:
 * none of those can be the origin a real phone is on, and a wrong line is
 * worse than none — the browser silently ignores a mismatched origin.
 */
export function originBoundLine(code: string, appUrl: string | undefined): string | null {
  if (!appUrl) return null;
  let host: string;
  try {
    host = new URL(appUrl).hostname;
  } catch {
    return null;
  }
  if (!host || host === "localhost" || /^[\d.]+$/.test(host) || host.includes(":")) return null;
  return `@${host} #${code}`;
}

/**
 * The message with the origin line appended. It must be the LAST line —
 * that is where the format looks for it.
 *
 * ⚠️  DLT: an Indian transactional SMS must match its registered template
 *     character for character. When the template is registered with the
 *     operator, register it WITH this trailing line (`@{#var#} #{#var#}` or
 *     the host written literally), or every send is rejected.
 */
export function withOriginBoundCode(
  message: string,
  code: string,
  appUrl: string | undefined = process.env.NEXT_PUBLIC_APP_URL,
): string {
  const line = originBoundLine(code, appUrl);
  return line ? `${message}\n\n${line}` : message;
}
