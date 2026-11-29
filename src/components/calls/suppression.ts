/**
 * Routes calls stay out of entirely (the owner's list): checkout and paying,
 * search and discover, and the live and immersive rooms.
 *
 * Its own module, free of React, so a test can import the rule without
 * loading the whole call host — that import alone timed out under the full
 * unit suite (7 Oct 2026). `InAppCallHost` re-exports it.
 */
const SUPPRESSED: readonly RegExp[] = [
  /\/checkout(\/|$)/,
  /^\/pay(\/|$)/,
  /^\/search(\/|$)/,
  /^\/discover(\/|$)/,
  /^\/sessions\/[^/]+\/live(\/|$)/,
  /^\/sessions\/[^/]+\/immersive(\/|$)/,
];

export function callsSuppressedOn(pathname: string | null): boolean {
  return pathname !== null && SUPPRESSED.some((re) => re.test(pathname));
}
