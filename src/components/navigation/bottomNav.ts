/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE MOBILE BOTTOM NAVIGATION — ITS RULES, KEPT OUT OF REACT (232)
 * ═══════════════════════════════════════════════════════════════════════
 *  Who gets the bar, which link is "here", and what counts as typing.
 *  `MobileBottomNav.tsx` draws it; the root layout decides whether to mount
 *  it at all.
 *
 *  ⚠️  NOT A "use client" MODULE, AND IT MUST NOT BECOME ONE. The root
 *      layout is a server component and CALLS `showMobileBottomNav`. A
 *      function imported from a client module reaches the server as a
 *      client reference, and calling it there throws.
 *
 *  ⚠️  NAMED `bottomNav.ts`, NOT `mobileBottomNav.ts`, ON PURPOSE. Next's
 *      webpack resolver tries `.tsx` before `.ts`, so on a case-insensitive
 *      disk `./mobileBottomNav` would quietly resolve to the COMPONENT file
 *      `MobileBottomNav.tsx` while `tsc` resolved it to this one.
 */
import type { Role } from "@/lib/db/types";

export type BottomNavKey = "home" | "discover" | "search" | "learning";

export type BottomNavLink = { key: BottomNavKey; href: string; label: string };

/**
 * The same destinations and the same words as the header (`layout.tsx`):
 * "Discover", "Search" and "Your learning" are what the desktop nav and the
 * mobile menu already call them. A second name for one place is how people
 * stop trusting navigation.
 */
export const MOBILE_BOTTOM_NAV_LINKS: readonly BottomNavLink[] = [
  { key: "home", href: "/", label: "Home" },
  { key: "discover", href: "/discover", label: "Discover" },
  { key: "search", href: "/search", label: "Search" },
  { key: "learning", href: "/progress", label: "Your learning" },
];

/**
 * Is `href` the section `pathname` is in?
 *
 * `/` only on an exact match — as a prefix it would claim every page in the
 * product. The others match themselves and anything below them, by whole
 * path segment, so `/search` is not "in" a hypothetical `/searches`.
 */
export function isBottomNavLinkActive(pathname: string | null | undefined, href: string): boolean {
  if (!pathname) return false;
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * Mount the bar? Only for a signed-in person whose ACTIVE role is learner,
 * and only when the flag is on for them.
 *
 * The flag's audiences (232) already keep it off for partners and signed-out
 * visitors, and this does not rely on that: staff resolve flags through the
 * `else -> enabled` branch and would read it on, and an audience widened by
 * mistake would reach partners. Every input must say yes.
 */
export function showMobileBottomNav(input: {
  flagOn: boolean;
  signedIn: boolean;
  activeRole: Role | null | undefined;
}): boolean {
  return input.flagOn === true && input.signedIn === true && input.activeRole === "learner";
}

/**
 * Screens where the bar is NOT drawn, even for a learner with the flag on:
 * the ones a person must finish rather than leave. A live or immersive class
 * needs every pixel of a phone and one stray tap on "Discover" walks out of
 * the room; a checkout or a pay-for-someone link is mid-payment; an exam is
 * timed. Apps hide their tab bar in exactly these places.
 *
 * Its own list, not the in-app-calls one (`callsSuppressedOn`), which also
 * covers Search and Discover — two of this bar's own destinations.
 */
const SUPPRESSED: readonly RegExp[] = [
  /^\/sessions\/[^/]+\/(live|immersive|checkout)(\/|$)/,
  /^\/series\/[^/]+\/checkout(\/|$)/,
  /^\/pay\//,
  /^\/exam\//,
  /^\/assessments\/attempts\//,
  /*
   * ⚠️  NOT IN ANOTHER ROLE'S AREA (owner's screenshot, 9 Oct). The bar is a
   *     LEARNER's navigation, mounted on the active-role cookie — so a person
   *     who is both, with "learner" active, opening /mentor/local-opportunities
   *     got Home · Discover · Search · Your learning under a header chip that
   *     says "Partner". These are exactly the areas `areaRoleFor`
   *     (RoleSwitcher.tsx) names as a partner's or staff's; keep them in step.
   *     The header menu returns wherever the bar is suppressed (HeaderMenuSlot).
   */
  /^\/mentor(\/|$)/,
  /^\/admin(\/|$)/,
  /^\/sessions\/[^/]+\/manage(\/|$)/,
];

export function bottomNavSuppressedOn(pathname: string | null | undefined): boolean {
  return Boolean(pathname) && SUPPRESSED.some((re) => re.test(pathname as string));
}

/**
 * Input types that never raise an on-screen keyboard. The bar hides while a
 * person TYPES, so the keyboard cannot push it up over the field; a checkbox
 * or a button taking focus is not typing.
 */
const NON_TEXT_INPUT_TYPES = new Set([
  "checkbox", "radio", "button", "submit", "reset", "image", "file", "range", "color", "hidden",
]);

/**
 * Does focus on `target` mean the person is typing?
 *
 * Duck-typed rather than `instanceof HTMLElement` so it is testable without
 * a DOM, and so a focus event from another realm (an iframe) cannot throw.
 * `isContentEditable` rather than the `[contenteditable]` attribute, because
 * `contenteditable="false"` carries the attribute and is not editable. A
 * read-only field raises no keyboard either.
 */
export function isTextEntryTarget(target: unknown): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as { tagName?: unknown; type?: unknown; isContentEditable?: unknown; readOnly?: unknown };
  if (el.isContentEditable === true) return true;
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (tag !== "INPUT" && tag !== "TEXTAREA") return false;
  if (el.readOnly === true) return false;
  if (tag === "TEXTAREA") return true;
  const type = typeof el.type === "string" && el.type !== "" ? el.type.toLowerCase() : "text";
  return !NON_TEXT_INPUT_TYPES.has(type);
}
