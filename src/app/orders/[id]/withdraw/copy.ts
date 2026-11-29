/**
 * What the withdrawal screen and its confirm button say about the same
 * moments. One home, so the server-rendered page and the client button
 * cannot disagree — they did: the page promised "Your seat is released" and
 * a refund figure while a switch made every press come back refused.
 *
 * Three states, never blurred (money copy rules):
 *   · PAUSED     — refused before anything was written. Nothing changed.
 *   · UNCERTAIN  — we do not know whether it went through. Say so, point at
 *                  the place that will know, and do NOT offer the button
 *                  again: a retry invitation is a claim the first one failed.
 *   · a definite refusal for another reason — the button stays.
 */

/** A switch refuses withdrawals right now. Shown INSTEAD of the quote and button. */
export const PAUSED_TITLE = "Withdrawing is not possible from here right now";
export const PAUSED_BODY =
  "Nothing has changed: the seat and the payment are exactly as they were.";
export const PAUSED_NEXT =
  "If you can no longer attend, contact support and tell us which class this is.";

/** The request may or may not have gone through. */
export const UNCERTAIN_BODY =
  "We could not confirm whether your withdrawal went through. " +
  "Check Your payments before doing anything else: if it went through, it shows there.";
