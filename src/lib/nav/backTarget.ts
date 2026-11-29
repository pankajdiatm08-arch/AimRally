import { headers } from "next/headers";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHERE "BACK" ACTUALLY IS, WHEN A PAGE HAS MANY WAYS IN
 * ═══════════════════════════════════════════════════════════════════════
 *  Reported by the product owner: "make sure user lands back to previous
 *  page by clicking back to so-and-so page, or if he comes from home page
 *  directly then back to home page."
 *
 *  `BackLink` deliberately takes a DECLARED destination, and its header
 *  explains why `router.back()` is wrong: it sends people to an external
 *  referrer, to a payment redirect, or nowhere at all on a fresh tab, and on
 *  a form it can re-enter a half-submitted state. All of that is still true.
 *
 *  The problem it does not solve is a page with several legitimate parents.
 *  A class page is reachable from Discover, Search, For You, the landing
 *  page, a notification, a campaign and the learner's own progress — and it
 *  said "Back to browsing" to all of them.
 *
 *  ⚠️  THIS READS `Referer`, AND EVERY WAY THAT CAN GO WRONG IS REFUSED
 *      RATHER THAN TRUSTED:
 *
 *        · not same-origin        → an external site (or a search engine, or
 *                                   a gateway redirect) must never become a
 *                                   back button inside our shell
 *        · not a known route      → an allowlist, so a crafted referrer
 *                                   cannot put an arbitrary URL, a
 *                                   `javascript:` scheme or an open redirect
 *                                   behind our own back arrow
 *        · the page itself        → a back link to where you already are is
 *                                   worse than none
 *        · missing entirely       → arriving directly, or a browser that
 *                                   suppresses it, falls back to the
 *                                   declared parent
 *
 *      Only the PATH is ever used. Query strings and fragments are dropped:
 *      they can carry a magic-link token, a `justPaid=1`, or a referral code,
 *      and replaying those on a back navigation is how you resend something
 *      that should happen once.
 *
 *  ⚠️  NEVER USE THIS TO DECIDE ANYTHING BUT A LABEL AND AN HREF. `Referer`
 *      is caller-supplied and trivially forged. It is fine for "which of our
 *      own pages do I offer to return to"; it is not an input to an
 *      authorisation decision, and there is no branch here that reads a role.
 * ═══════════════════════════════════════════════════════════════════════
 */

/**
 * Internal routes worth returning to, longest prefix first so `/discover`
 * cannot shadow a more specific child. The label completes the sentence
 * "Back to …", which is why they are lowercase except where they name a
 * proper part of the interface.
 */
const KNOWN_PARENTS: { prefix: string; label: string }[] = [
  { prefix: "/discover", label: "Discover" },
  { prefix: "/search", label: "Search" },
  { prefix: "/for-you", label: "For you" },
  { prefix: "/quick-match", label: "Quick match" },
  { prefix: "/progress", label: "your learning" },
  { prefix: "/orders", label: "your payments" },
  { prefix: "/campaigns", label: "the group" },
  { prefix: "/mentors", label: "the profile" },
  { prefix: "/sessions", label: "the class" },
  { prefix: "/advisory", label: "Advisory" },
  { prefix: "/notes", label: "notes" },
  { prefix: "/groups", label: "your groups" },
  { prefix: "/passport", label: "your passport" },
  { prefix: "/settings", label: "settings" },
  { prefix: "/support", label: "Help" },
];

export type BackDestination = { href: string; label: string };

/**
 * Resolve the referring page to a back destination, or return the fallback.
 *
 * `fallback` is required and is what a direct arrival gets — pass
 * `{ href: "/", label: "Back to home" }` for a page whose only sensible
 * default is the home page.
 */
export async function backTarget(fallback: BackDestination): Promise<BackDestination> {
  const h = await headers();
  const referer = h.get("referer");
  if (!referer) return fallback;

  let path: string;
  try {
    const url = new URL(referer);
    const host = h.get("host");
    // Same-origin only. `host` is what the request was actually made to, so
    // this holds behind Render's proxy without hard-coding a domain.
    if (!host || url.host !== host) return fallback;
    path = url.pathname;
  } catch {
    // An unparseable Referer is a malformed or hostile one. Ignore it.
    return fallback;
  }

  // `x-pathname` is set by `src/middleware.ts` on every request. Without it
  // a page could offer to return to itself — which happens whenever two
  // pages of the same kind link to each other.
  const current = h.get("x-pathname");
  if (current && (path === current || path === current.replace(/\/$/, ""))) return fallback;

  if (path === "/" || path === "") return { href: "/", label: "Back to home" };

  const match = KNOWN_PARENTS.find(
    (p) => path === p.prefix || path.startsWith(`${p.prefix}/`),
  );
  if (!match) return fallback;

  return { href: path, label: `Back to ${match.label}` };
}
