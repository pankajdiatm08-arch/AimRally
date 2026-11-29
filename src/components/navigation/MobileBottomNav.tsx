"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  MOBILE BOTTOM NAVIGATION — FOUR QUICK LINKS FOR LEARNERS ON PHONES (232)
 * ═══════════════════════════════════════════════════════════════════════
 *  Home, Discover, Search and Your learning, in a bar fixed to the bottom
 *  of the screen below `sm`. The header and its menu are unchanged: this
 *  adds a thumb-reach shortcut to four places that are already there.
 *
 *  Mounted by the root layout ONLY when `showMobileBottomNav` says so — the
 *  flag is on, somebody is signed in, and their active role is learner.
 *  With the flag off it is not rendered at all, so no page changes.
 *
 *  ⚠️  THE SPACER IS WHAT KEEPS CONTENT OUT FROM UNDER THE BAR. It is
 *      exactly the bar's height (64px row + 1px border + the iOS safe
 *      area), it is the LAST thing in the page's flow (the layout mounts
 *      this after the footer), and it hides at `sm` with the bar. So the
 *      footer and everything above it can always be scrolled clear of the
 *      bar, and no padding on any existing wrapper had to change.
 *
 *  ⚠️  `z-30`, BELOW EVERYTHING THAT FLOATS ON PURPOSE. The sticky header
 *      is z-40; dialogs, dropdown menus, the notification panel and the
 *      offline toast are z-50; the idle-timeout dialog is z-60/61; the
 *      in-app call host is z-[70]. A navigation shortcut must never cover a
 *      call's hang-up button, a dialog or a toast. The search box's
 *      suggestion list is also z-30, and only open while its input has
 *      focus — which is exactly when this bar is hidden.
 *
 *  ⚠️  HIDDEN WHILE A PERSON TYPES. On a phone the on-screen keyboard
 *      shrinks the visual viewport, and a bar fixed to the bottom rides up
 *      on top of it — over the very field being typed into. `focusout`
 *      reads `relatedTarget` (where focus is GOING), so moving from one
 *      field to the next does not flash the bar back in between. The spacer
 *      stays, so hiding the bar shifts nothing.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, Compass, House, MoreHorizontal, Search, type LucideIcon } from "lucide-react";
import SignOutButton from "@/components/identity/SignOutButton";
import {
  MOBILE_BOTTOM_NAV_LINKS, bottomNavSuppressedOn, isBottomNavLinkActive, isTextEntryTarget, type BottomNavKey,
} from "./bottomNav";

const ICONS: Record<BottomNavKey, LucideIcon> = {
  home: House,
  discover: Compass,
  search: Search,
  learning: BookOpen,
};

/**
 * ⚠️  THE FIFTH TAB, "MORE" (253, owner's decision 9 Oct 2026): every link the
 *     header's hamburger carried that is not one of the four, plus Sign out,
 *     in a bottom sheet — so a learner on a phone has ONE navigation system.
 *     The layout stops drawing the header hamburger below 640px for them.
 *     A labelled modal dialog: Escape and the backdrop close it, a link
 *     closes it, focus goes to the first link and back to the tab after.
 */
export default function MobileBottomNav({ more = [] }: { more?: { href: string; label: string }[] }) {
  const pathname = usePathname();
  const [typing, setTyping] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreTab = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (!moreOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    sheet.current?.querySelector<HTMLElement>("a,button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMoreOpen(false);
        requestAnimationFrame(() => moreTab.current?.focus());
        return;
      }
      if (e.key !== "Tab") return;
      const focusable = Array.from(
        sheet.current?.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), [tabindex]:not([tabindex='-1'])") ?? [],
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (!sheet.current?.contains(document.activeElement)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => { document.body.style.overflow = previous; document.removeEventListener("keydown", onKey, true); };
  }, [moreOpen]);
  // A navigation closes the sheet (the link was followed).
  useEffect(() => { setMoreOpen(false); }, [pathname]);

  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => setTyping(isTextEntryTarget(event.target));
    const onFocusOut = (event: FocusEvent) => setTyping(isTextEntryTarget(event.relatedTarget));
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    // A field focused before this mounted (a fast tap during hydration)
    // fired its `focusin` before anything was listening.
    setTyping(isTextEntryTarget(document.activeElement));
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  // Live/immersive class, checkout, pay link, exam: screens to finish, not
  // leave — see `bottomNavSuppressedOn`. After the hooks, so their order holds.
  if (bottomNavSuppressedOn(pathname)) return null;

  return (
    <>
      <div
        aria-hidden
        data-testid="mobile-bottom-nav-spacer"
        className="h-[calc(4rem+1px+env(safe-area-inset-bottom))] print:hidden sm:hidden"
      />
      <nav
        aria-label="Quick links"
        data-testid="mobile-bottom-nav"
        hidden={typing}
        // White, with the top border (9 Oct spec) — on the lavender canvas a
        // translucent canvas-coloured bar blended into the page behind it.
        className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_-8px_rgb(28_39_99/0.18)] print:hidden sm:hidden"
      >
        <ul className={`mx-auto grid h-16 max-w-lg gap-1 px-1 py-1 ${more.length > 0 ? "grid-cols-5" : "grid-cols-4"}`}>
          {MOBILE_BOTTOM_NAV_LINKS.map((link) => {
            const Icon = ICONS[link.key];
            const active = isBottomNavLinkActive(pathname, link.href);
            return (
              <li key={link.href} className="flex min-w-0">
                {/*
                  44px is the floor (globals.css `.btn`); the row gives each
                  link 56px. 11px labels below 360px wide so "Your learning"
                  stays on one line on a 320px phone, 12px from there up.
                */}
                <Link
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  className={
                    "flex min-h-[2.75rem] w-full flex-col items-center justify-center gap-1 whitespace-nowrap rounded-lg px-0.5 " +
                    "text-[0.6875rem] font-semibold leading-4 transition-colors active:bg-muted " +
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 min-[360px]:text-xs " +
                    (active ? "text-primary" : "text-muted-foreground")
                  }
                >
                  <Icon className="h-5 w-5 shrink-0" aria-hidden />
                  <span>{link.label}</span>
                </Link>
              </li>
            );
          })}
          {more.length > 0 && (
            <li className="flex min-w-0">
              <button
                ref={moreTab}
                type="button"
                aria-haspopup="dialog"
                aria-expanded={moreOpen}
                onClick={() => setMoreOpen(true)}
                className={
                  "flex min-h-[2.75rem] w-full flex-col items-center justify-center gap-1 whitespace-nowrap rounded-lg px-0.5 " +
                  "text-[0.6875rem] font-semibold leading-4 transition-colors active:bg-muted " +
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 min-[360px]:text-xs " +
                  (moreOpen ? "text-primary" : "text-muted-foreground")
                }
              >
                <MoreHorizontal className="h-5 w-5 shrink-0" aria-hidden />
                <span>More</span>
              </button>
            </li>
          )}
        </ul>
      </nav>

      {moreOpen && (
        <div className="fixed inset-0 z-50 sm:hidden">
          <div className="absolute inset-0 bg-foreground/40" aria-hidden role="presentation" onClick={() => { setMoreOpen(false); moreTab.current?.focus(); }} />
          <div
            ref={sheet}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            data-testid="mobile-bottom-nav-more"
            className="absolute inset-x-0 bottom-0 max-h-[80vh] overflow-y-auto rounded-t-3xl bg-card px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-3 shadow-[var(--shadow-3)]"
          >
            <div aria-hidden className="mx-auto mb-3 h-1 w-10 rounded-full bg-border" />
            <div className="flex items-center justify-between gap-3">
              <p id={titleId} className="text-lg font-bold">More</p>
              <button type="button" className="btn-ghost btn-sm" onClick={() => { setMoreOpen(false); moreTab.current?.focus(); }}>Close</button>
            </div>
            <ul className="mt-2">
              {more.map((l) => (
                <li key={l.href}>
                  <Link
                    href={l.href}
                    onClick={() => setMoreOpen(false)}
                    aria-current={isBottomNavLinkActive(pathname, l.href) ? "page" : undefined}
                    className="flex min-h-12 items-center border-b border-border text-base font-medium hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                  >
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
            <SignOutButton className="mt-3 flex min-h-12 w-full items-center text-base font-semibold text-destructive" />
          </div>
        </div>
      )}
    </>
  );
}
