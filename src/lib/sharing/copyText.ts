/**
 * ═══════════════════════════════════════════════════════════════════════
 *  COPYING A LINK EITHER WORKS OR SAYS IT DIDN'T. IT NEVER LIES.
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  TWELVE CALL SITES CALLED `navigator.clipboard.writeText(url)` AND NOT
 *      ONE HANDLED A REJECTION. Found by `scripts/monkey.mjs`, which clicked
 *      "Copy install link" and got an uncaught `pageerror`:
 *
 *          Failed to execute 'writeText' on 'Clipboard':
 *          Write permission denied.
 *
 *      Two distinct failures were hiding behind that, and the second is the
 *      worse one:
 *
 *      1. A REJECTION IS UNHANDLED, so the button does nothing at all — no
 *         "Copied", no error, no clue. `QuietShareButton` is this shape.
 *
 *      2. `InstallHubClient` wrote `navigator.clipboard?.writeText(…)` and
 *         then `setCopied(true)` unconditionally. The `?.` guards the
 *         *undefined* case and then CLAIMS THE COPY SUCCEEDED ANYWAY. The
 *         learner reads "Copied", pastes, and gets whatever was on the
 *         clipboard before. Silently wrong beats loudly broken only if you
 *         are the one shipping it.
 *
 *  ⚠️  THIS IS NOT A HYPOTHETICAL BROWSER. `navigator.clipboard` is
 *      UNDEFINED on any non-secure origin — which is exactly how this
 *      product gets opened on a phone pointed at a dev box over http://,
 *      and how a school lab on plain http would see it. iOS Safari also
 *      rejects a write that is not inside a direct user gesture, and any
 *      browser rejects one while the document is unfocused.
 *
 *  So: try the modern API, fall back to the old `execCommand` path that
 *  works without a secure context, and RETURN WHETHER IT WORKED. Callers
 *  show "Copied" only on `true`. Never throws — a share button must not be
 *  able to take a page down (rule 7: fail open on cosmetics, but fail
 *  *honestly*).
 */

/** Returns true only if the text is actually on the clipboard now. */
export async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Permission denied, document unfocused, or a non-gesture write on
      // iOS. Fall through — `execCommand` still succeeds in some of these.
    }
  }

  if (typeof document === "undefined") return false;

  /*
   * The deprecated path, kept deliberately: it is the ONLY one that works
   * on a non-secure origin, which is the case we actually hit.
   */
  try {
    const area = document.createElement("textarea");
    area.value = text;
    // Off-screen rather than `display:none` — a hidden element cannot be
    // selected, and an unselected one copies nothing.
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

/**
 * The whole share action: the native sheet where the device has one, a
 * clipboard copy otherwise.
 *
 * Returns what the caller must tell the learner:
 *   "shared"    the OS sheet handled it — say nothing, the OS already did
 *   "copied"    the link is on the clipboard
 *   "cancelled" they dismissed the sheet — this is not a failure
 *   "failed"    nothing happened, and the caller must say so
 */
export type ShareOutcome = "shared" | "copied" | "cancelled" | "failed";

export async function shareOrCopy(
  url: string,
  payload?: { title?: string; text?: string }
): Promise<ShareOutcome> {
  if (typeof navigator !== "undefined" && navigator.share) {
    try {
      await navigator.share({ ...payload, url });
      return "shared";
    } catch (error) {
      // Dismissing the sheet is a decision, not a fault: falling back to a
      // silent copy would put a link on the clipboard they just declined
      // to share.
      if (error instanceof DOMException && error.name === "AbortError") {
        return "cancelled";
      }
    }
  }
  return (await copyText(url)) ? "copied" : "failed";
}
