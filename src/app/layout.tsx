import "./globals.css";
import type { Metadata } from "next";
import Link from "next/link";
// `brand` is no longer imported here: every reference now goes through
// `resolveBrand(config.branding)`, which falls back to these same compiled
// values when nothing is overridden. Importing both invites using the wrong
// one — which is precisely how the header updated on a rename while the tab
// title did not.
import { getIdentity } from "@/lib/auth/guards";
import { adminManagedTaxonomyEnabled } from "@/lib/admin/learningCatalog";
import { IDLE_DEFAULTS, idleEnforceable } from "@/lib/auth/idle";
import { needsProfileSetup, PROFILE_SETUP_PATH } from "@/lib/auth/profileSetup";
import { getConfig } from "@/lib/config/flags";
import { APP_ENV, IS_PRODUCTION } from "@/lib/config/env";
import { IdentityProvider } from "@/contexts/IdentityContext";
import { toClientUser } from "@/contexts/clientIdentity";
import NotificationBell from "@/components/notifications/NotificationBell";
import SignedInMark from "@/components/identity/SignedInMark";
import AdminNav from "@/components/identity/AdminNav";
import IdleTimeoutWatcher from "@/components/identity/IdleTimeoutWatcher";
import RoleSwitcher from "@/components/identity/RoleSwitcher";
import SignOutButton from "@/components/identity/SignOutButton";
import SignOutMenuItem from "@/components/identity/SignOutMenuItem";
import MobileMenu from "@/components/layout/MobileMenu";
import HeaderMenuSlot from "@/components/navigation/HeaderMenuSlot";
import ReferralInviteBanner from "@/components/referrals/ReferralInviteBanner";
import DesktopExploreMenu, { type ExploreLink } from "@/components/layout/DesktopExploreMenu";
import SiteFooter from "@/components/layout/SiteFooter";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { store, DB_CONFIGURED } from "@/lib/db";
import { TerminologyProvider } from "@/components/terminology/TerminologyProvider";
import BrandIdentity from "@/components/branding/BrandIdentity";
import { BrandingProvider } from "@/components/branding/BrandingProvider";
import { brandLogoUrl } from "@/lib/branding/logo";
import { resolveBrand, themeStyleCss } from "@/lib/branding/runtime";
import OfflineBootstrap from "@/components/platform/OfflineBootstrap";
import PreHydrationInputReplay from "@/components/platform/PreHydrationInputReplay";
import { PRE_HYDRATION_INPUT_SCRIPT } from "@/lib/hydration/preHydrationInput";
import InAppCallHost from "@/components/calls/InAppCallHost";
import MobileBottomNav from "@/components/navigation/MobileBottomNav";
import { showMobileBottomNav } from "@/components/navigation/bottomNav";
import { organizationJsonLd, safeJsonLd, siteUrl, websiteJsonLd } from "@/lib/seo/site";

/**
 * ⚠️  A FUNCTION, NOT `export const metadata`, BECAUSE A STATIC EXPORT CANNOT
 *     SEE A RUNTIME RENAME.
 *
 *     With runtime branding (177) an admin changes the product name and the
 *     header updates — but a `const` is evaluated once at module load, so the
 *     BROWSER TAB, the `og:site_name` and the Twitter card would all keep
 *     saying the old name. Half a rename is arguably worse than none: the page
 *     says one thing and the tab says another, and shared links carry the
 *     wrong brand.
 *
 *     `generateMetadata` runs per request, so it reads the same resolved brand
 *     the body does. It calls `getConfig()`, which is already resolved and
 *     cached for this request — no extra query.
 *
 *     Falls back to the compiled brand on any failure: `resolveBrand({})`
 *     returns the built-in values, so a store outage renders correct metadata
 *     rather than an empty title.
 */
export async function generateMetadata(): Promise<Metadata> {
  const { branding } = await getConfig();
  const active = resolveBrand(branding);

  return {
  metadataBase: siteUrl(),
  title: { default: `${active.name} — ${active.tagline}`, template: `%s | ${active.name}` },
  description: active.description,
  applicationName: active.name,
  manifest: "/manifest.webmanifest",
  /**
   * ⚠️  FOUND BY DRIVING A REAL BROWSER, NOT BY ANY TEST.
   *
   *     Nothing declared an icon: no `favicon.ico`, no `app/icon.*` file,
   *     and no `icons` here. Browsers request `/favicon.ico` on their own
   *     regardless, so EVERY page load logged a 404 in the console and the
   *     tab showed a blank page icon.
   *
   *     Invisible to the whole suite — 915 unit tests, every contract
   *     verifier and `next build` all pass, because none of them opens a
   *     browser and none of them makes the request the browser makes by
   *     itself.
   *
   *     `/icon.svg` already exists in `public/` and the PWA manifest
   *     already points at it, so this reuses that one asset rather than
   *     adding another. `apple` is listed too: iOS ignores the manifest
   *     for the home-screen icon and reads apple-touch-icon instead.
   *
   *     ⚠️  DECLARING THE SVG WAS NOT ENOUGH, AND THE 404s CAME BACK. The
   *         entry above stopped the blank tab icon but not the requests:
   *         browsers still ask for `/favicon.ico` unprompted, and iOS
   *         Safari refuses an SVG for apple-touch-icon and probes
   *         `/apple-touch-icon-precomposed.png` then
   *         `/apple-touch-icon.png` by name. That was FOUR 404s per page
   *         load, and they were the last console errors in the journey
   *         suite — the noise a real error would have hidden behind.
   *
   *         `npm run icons` renders all three from the same SVG, so there
   *         is still one source of truth for the mark. `sizes: "any"` on
   *         the .ico is what tells a browser to prefer the SVG for
   *         everything else rather than rasterising 32px into a large slot.
   */
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "any" },
    ],
    shortcut: ["/favicon.ico"],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    type: "website",
    siteName: active.name,
    title: `${active.name} — ${active.tagline}`,
    description: active.description,
    url: "/",
  },
  twitter: { card: "summary_large_image", title: `${active.name} — ${active.tagline}`, description: active.description },
  robots: { index: true, follow: true },
  };
}

/**
 * Identity and config are resolved ONCE here, server-side, and handed to
 * client components as props. Nothing re-fetches identity on the client.
 */
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const identity = DB_CONFIGURED ? await getIdentity() : null;
  const config = await getConfig();
  const terms = config.terms;

  const profile = identity ? await store().identity.getProfile(identity.userId) : null;

  /**
   * Idle timeout (147). Read only when somebody is signed in AND the flag is
   * on for them, so an anonymous page load costs no extra query. `idleEnforceable`
   * is part of the condition because without `SESSION_ACTIVITY_SECRET` the
   * deadline cannot be signed — showing a countdown that nothing enforces
   * would be worse than showing none.
   */
  const idleTimeoutEnabled =
    Boolean(identity) && config.flags.enableIdleSessionTimeout === true && idleEnforceable();
  const idleTimeout = idleTimeoutEnabled
    ? await store().config.sessionTimeout().catch(() => IDLE_DEFAULTS)
    : IDLE_DEFAULTS;
  const advisoryEnabled = config.flags.enableCareerAdvisory === true;
  const offlineEnabled = config.flags.enableOfflineLearning === true;
  const circlesEnabled = config.flags.enableLearningCircles === true;
  const vocationalEnabled = config.flags.enableVocationalLearning === true;
  const trustEnabled = config.flags.enableTrustCentre === true;
  const passportEnabled = config.flags.enableLearningPassport === true;
  const credentialsEnabled = config.flags.enableLearnerCredentials === true;
  const offlineConsultingEnabled = config.flags.enableOfflineConsulting === true;
  // Only the flags that `adminConsoles` gates on — see `AdminConsole.flag`.
  const adminTaxonomyConsoleEnabled = identity?.activeRoles.includes("admin")
    ? await adminManagedTaxonomyEnabled()
    : false;
  const adminConsoleFlags = {
    enablePromoteChannels: config.flags.enablePromoteChannels === true,
    enableCampaignDemandSignals: config.flags.enableCampaignDemandSignals === true,
    // This is a global control-plane gate. Do not surface it from a listed
    // rollout or per-user override that the database correctly refuses.
    enableAdminManagedTaxonomy: adminTaxonomyConsoleEnabled,
  };
  const assessmentsEnabled = config.flags.enableAssessments === true;
  const partnerLocalEnabled = config.flags.enableNearbyPartnerDiscovery === true;
  const installEnabled = config.flags.enableInstallHub === true;
  const referralsEnabled = config.flags.enableReferrals === true;
  const profileFocusEnabled = config.flags.enableProfileFocusEditing === true;
  const notePublishingEnabled = config.flags.enableNotePublishing === true;
  // Spec A12: a switched-off feature is not linked from anywhere. Every
  // cohort and institution page refuses on this flag, so neither is linked
  // while it is off (the /institutions page itself stays a friendly
  // "not open yet" for a stale link).
  const cohortsEnabled = config.flags.enableCohorts === true;
  // 232. A signed-in LEARNER with the flag on — never a partner, staff or a
  // signed-out visitor. False mounts nothing, so the page is unchanged.
  const mobileBottomNavShown = showMobileBottomNav({
    flagOn: config.flags.enableMobileBottomNav === true,
    signedIn: Boolean(identity),
    activeRole: identity?.activeRole ?? null,
  });

  /**
   * A signed-in person's menu links, built ONCE: the header hamburger uses
   * them where it shows, and the learner bottom bar's "More" tab uses them
   * on phones (minus its own four destinations), so the two cannot drift.
   */
  const memberMenuLinks: { href: string; label: string }[] = identity ? [
    { href: "/discover", label: "Discover" },
    // Discover is supply-led browsing; Search starts from a person's explicit
    // intent. Desktop already treats them as separate primary destinations,
    // so the mobile drawer must not quietly collapse the product's most
    // differentiated path back into a catalogue.
    { href: "/search", label: "Search" },
    ...(advisoryEnabled ? [{ href: "/advisory", label: "Advisory" }] : []),
    ...(offlineConsultingEnabled ? [{ href: "/offline-consulting", label: "Offline consulting" }] : []),
    ...(assessmentsEnabled ? [{ href: identity.activeRole === "mentor" ? "/mentor/assessments" : "/assessments", label: identity.activeRole === "mentor" ? "Assessment studio" : "Tests and results" }] : []),
    ...(identity.activeRole === "mentor" ? [{ href: "/mentor", label: "Partner home" }] : []),
    ...(partnerLocalEnabled && identity.activeRole === "mentor" ? [{ href: "/mentor/local-opportunities", label: "Local demand radar" }] : []),
    ...(vocationalEnabled ? [{ href: "/vocational", label: "Practical skills" }] : []),
    ...(trustEnabled ? [{ href: "/trust", label: "Trust centre" }] : []),
    ...(circlesEnabled ? [{ href: "/circles", label: "Learning circles" }] : []),
    { href: "/progress", label: "Your learning" },
    ...(identity.activeRole === "learner" && profileFocusEnabled ? [{ href: "/settings/profile", label: "Learning profile" }] : []),
    ...(referralsEnabled ? [{ href: "/referrals", label: "Refer someone" }] : []),
    ...(installEnabled ? [{ href: "/install", label: "Install app" }] : []),
    ...(passportEnabled ? [{ href: "/passport", label: "Learning passport" }] : []),
    ...(credentialsEnabled ? [{ href: "/credentials", label: "Credential wallet" }] : []),
    ...(cohortsEnabled ? [{ href: "/cohorts", label: "Cohorts" }, { href: "/institutions", label: "Institutions" }] : []),
    ...(offlineEnabled ? [{ href: "/offline", label: "Offline library" }] : []),
    { href: "/notifications", label: "Notifications" },
    { href: "/settings/notifications", label: "Settings" },
    { href: "/support", label: "Help" },
  ] : [];

  const exploreLinks: ExploreLink[] = [
    ...(vocationalEnabled ? [{ href: "/vocational", label: "Practical skills", description: "Job-readiness learning for field and technical roles.", group: "Learn" as const }] : []),
    ...(offlineConsultingEnabled && identity ? [{ href: "/offline-consulting", label: "Offline consulting", description: `Invite a ${terms.partner} in a city and agree every visible cost before acceptance.`, group: "Learn" as const }] : []),
    ...(assessmentsEnabled && identity ? [{ href: "/assessments", label: "Tests and results", description: "Private daily, weekly or one-off knowledge checks with learner-controlled proof.", group: "Learn" as const }] : []),
    ...(assessmentsEnabled && identity?.activeRole === "mentor" ? [{ href: "/mentor/assessments", label: "Assessment studio", description: "Create objective tests, schedules and learner assignments.", group: "Learn" as const }] : []),
    ...(partnerLocalEnabled && identity?.activeRole === "mentor" ? [{ href: "/mentor/local-opportunities", label: "Local demand radar", description: "Optional coarse-city demand bands without learner identity or GPS.", group: "Community" as const }] : []),
    ...(offlineEnabled && identity ? [{ href: "/offline", label: "Offline library", description: "Encrypted learning materials saved for low-connectivity use.", group: "Learn" as const }] : []),
    ...(trustEnabled ? [{ href: "/trust", label: "Trust centre", description: "How verification, refunds, attendance and privacy work.", group: "Trust and proof" as const }] : []),
    ...(credentialsEnabled && identity ? [{ href: "/credentials", label: "Credential wallet", description: "Publish selected education, exam, work and course evidence.", group: "Trust and proof" as const }] : []),
    ...(passportEnabled && identity ? [{ href: "/passport", label: "Learning passport", description: "Private achievements and next steps.", group: "Trust and proof" as const }] : []),
    ...(circlesEnabled && identity ? [{ href: "/circles", label: "Learning circles", description: "Privacy-first matching around shared learning criteria.", group: "Community" as const }] : []),
    ...(identity && cohortsEnabled ? [{ href: "/cohorts", label: "Cohorts", description: "Structured multi-class learning with a shared group.", group: "Community" as const }] : []),
    ...(notePublishingEnabled ? [{ href: "/notes", label: "Published notes", description: "Learner and mentor notes anyone can read, upvote, comment on and share.", group: "Community" as const }] : []),
    ...(identity?.activeRole === "learner" && profileFocusEnabled ? [{ href: "/settings/profile", label: "Learning profile", description: "Change your current field, level, goal and matching preferences.", group: "Trust and proof" as const }] : []),
    ...(identity && referralsEnabled ? [{ href: "/referrals", label: "Refer someone", description: "Share a first-party referral link; rewards qualify after attendance.", group: "Community" as const }] : []),
    ...(installEnabled ? [{ href: "/install", label: "Install app", description: "Add the PWA now, or use native store links after apps are published.", group: "Learn" as const }] : []),
    ...(cohortsEnabled ? [{ href: "/institutions", label: "Institutions", description: "Managed cohorts and optional LMS integrations.", group: "Institutions" as const }] : []),
  ];

  // `toClientUser` is an allowlist: this object lands in the RSC payload of
  // every HTML response, so no phone and no email (see clientIdentity.ts).
  const initial = {
    user: identity && profile ? toClientUser(identity.userId, profile) : null,
    roles: identity?.memberships ?? [],
    activeRole: identity?.activeRole ?? null,
    canSwitch: identity?.canSwitch ?? false,
  };

  // APP_ENV, not the raw variable. Comparing to the literal "production"
  // means spelling it `prod` shows a "not production data" banner ON
  // production — the same drift already fixed in four other files.
  const env = APP_ENV;

  /**
   * Runtime brand and theme (177). Empty overrides resolve to the compiled
   * defaults, which is the normal case and costs nothing — `config` is already
   * fetched above for flags, so this adds no query.
   */
  const resolvedBrand = resolveBrand(config.branding);
  /**
   * The signed logo URL, resolved here because signing is a server
   * capability and because resolving it once per request means the header,
   * the footer and every future mark surface share one value. Null — no
   * logo configured, or a path that would not sign — is the normal case and
   * renders the lettermark.
   */
  const activeBrand = { ...resolvedBrand, logoUrl: await brandLogoUrl(resolvedBrand.logoPath) };
  const themeCss = themeStyleCss(config.branding);

  /*
   * ⚠️  NO `next/font` HERE, AND THE REASON IS WORTH KEEPING.
   *
   *     A `src/config/fonts.ts` loading Mukta and Anek side by side was
   *     added and reverted on 29 Sep 2026. `npm run build` PASSED with it
   *     — production builds on webpack — and the dev server, which runs
   *     Turbopack, answered **500 on every page**:
   *
   *       Module not found: Can't resolve
   *       '@vercel/turbopack-next/internal/font/google/font'
   *
   *     The screenshot sweep then photographed 357 error pages and
   *     correctly failed the run. Two lessons, both already in CLAUDE.md
   *     in other forms: a green production build says nothing about the
   *     dev renderer, and "it compiled" is not "it runs".
   *
   *     The CSS side survives: `globals.css` reads
   *     `var(--font-brand, ui-sans-serif)`, so whenever a face IS wired
   *     up — self-hosted, or next/font once Turbopack resolves it — only
   *     that variable needs to be set. The typeface remains an open brand
   *     decision either way.
   */
  return (
    // en-IN, not en: Indian English, and the language a browser uses to lay out date fields (dd/mm/yyyy rather than the US mm/dd/yyyy the outside review saw, 9 Oct).
    <html lang="en-IN">
      <body>
        {/* First in the body, so what is typed before hydration is remembered (iPhone, 10 Oct). */}
        <script dangerouslySetInnerHTML={{ __html: PRE_HYDRATION_INPUT_SCRIPT }} />
        <PreHydrationInputReplay />
        {/*
          ⚠️  `dangerouslySetInnerHTML` FOR CSS, AND WHAT MAKES IT SAFE IS THE
              PATTERN, NOT THE ESCAPING.

              There is no way to escape hostile CSS into safety inside a
              `<style>` element — a literal `</style>` in the text ends the
              element regardless of what React does, and the rest lands in the
              document as markup. So the defence has to be that a hostile value
              cannot exist: `themeStyleCss` emits ONLY `--token:H S% L%` pairs
              whose values matched `/^[0-9]{1,3} [0-9]{1,3}% [0-9]{1,3}%$/`,
              after Postgres enforced the same pattern as a CHECK constraint.
              Anything that fails is DROPPED rather than escaped.

              The CSP allows this (`style-src 'self' 'unsafe-inline'`), so the
              regex is the real boundary and not a second line behind one.

              Rendered before the JSON-LD so the tokens are in the document
              ahead of first paint; it comes after `globals.css` in source
              order, which is what lets it win.
        */}
        {themeCss && <style dangerouslySetInnerHTML={{ __html: themeCss }} />}
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(organizationJsonLd()) }} />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(websiteJsonLd()) }} />
        <a href="#main-content" className="sr-only fixed left-3 top-3 z-[100] rounded-lg bg-card px-4 py-2 font-bold text-primary shadow-lg focus:not-sr-only">Skip to main content</a>
        <TerminologyProvider value={terms}>
        <BrandingProvider value={activeBrand}>
        <IdentityProvider initial={initial}>
          {/* Solid `urgent`, not a /10 tint — so `text-amber-950` here was
              the same 3.12:1 failure as the profile banner further down. */}
          {!IS_PRODUCTION && (
            // <div className="bg-urgent/100 px-4 py-1 text-center text-xs font-medium text-urgent-foreground print:hidden">
            //   {env.toUpperCase()} ENVIRONMENT — not production data
            // </div>
          )}

          {!DB_CONFIGURED && (
            <div className="bg-destructive px-4 py-2 text-center text-sm font-semibold text-destructive-foreground print:hidden">
              Database not configured. Copy <code>.env.example</code> to{" "}
              <code>.env.local</code> and add your Supabase keys.
            </div>
          )}

          {/*
            ⚠️  CATCHES THE ACCOUNTS THAT ALREADY EXIST IN THIS STATE.

                `/auth/callback` now gates new magic-link and OAuth sign-ins,
                but that does nothing for anybody who signed in before it
                landed, or who arrived through a route that does not pass
                through it. `profile` is ALREADY read above for the header, so
                this check costs no extra query.

                A banner rather than a forced redirect, deliberately: a hard
                redirect from the ROOT layout runs on every route in the
                product, including `/settings/profile` itself, `/login` and
                every API-adjacent page — one missing exemption and the person
                is in a loop with no way out. The gate that must not fail is at
                the sign-in callback, where the path set is small and known.
                This is the reminder that follows you until it is done.

                Not dismissible. A null username is not cosmetic — nobody can
                invite you, find you, or link to your profile — so "remind me
                later" would be offering to leave the account broken.
          */}
          {identity && needsProfileSetup(profile) && (
            /*
              ⚠️  `text-urgent-foreground`, NOT `text-amber-950`.

                  The hardcoded amber measured **3.12:1** against
                  `--urgent` (25 95% 38%) — below the 4.5:1 AA needs for
                  normal text, and this is 14px semibold, so the large-text
                  exception does not apply. The token pair the rest of the
                  product uses (`.chip-urgent`) was already correct and
                  already defined; this banner simply never used it.
                  White on the same background is **4.80:1**, and in dark
                  mode the near-black foreground is **7.68:1**.

                  A braced JSX comment cannot sit here: this is expression
                  position inside `&& ( … )`, and braces there parse as an
                  object literal. A plain block comment is the form that
                  works.
            */
            <div className="bg-urgent px-4 py-2 text-center text-sm font-semibold text-urgent-foreground print:hidden">
              Choose a username so others can invite you to a {terms.pool}.{" "}
              <Link href={PROFILE_SETUP_PATH} className="underline underline-offset-2">
                Finish your profile
              </Link>
            </div>
          )}

          <header className="app-header">
            {/*
              ⚠️  THE BRAND COMPRESSES; THE PAGE DOES NOT SIDE-SCROLL.

                  Measured, not guessed: at 360px this header pushed
                  `document.scrollWidth` 32px past the viewport on the admin
                  console and 10px past it on the partner dashboard, so the
                  whole page scrolled sideways. The mobile action row holds
                  initials + admin nav + bell + role switcher + hamburger,
                  and the note above it — "both are empty for the common
                  account, so this row is usually just the bell and the
                  hamburger" — is true for a learner and wrong for exactly
                  the two accounts that overflowed.

                  `min-w-0` plus `truncate` lets the wordmark give up space
                  instead, and `shrink-0` on the action row keeps every
                  control tappable. Nothing is hidden: a 44px target that
                  has been pushed off-screen is worse than a shortened name.
            */}
            <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-5">
              {/*
                `activeBrand`, not `brand` — this is the surface an operator
                changes the name on and expects to see it. The compiled `brand`
                is still correct for `metadata` above: that is generated
                per-route by Next and is a separate resolution path.
              */}
              {/*
                ⚠️  ONE COMPONENT, BECAUSE THERE WERE THREE COPIES OF THIS.

                    The header, the footer's brand block and the footer's
                    compact mobile bar each hand-rolled a tile plus a
                    wordmark. `brand.logoPath` is admin-editable, validated
                    and unit-tested, and NONE of the three rendered it — so
                    an operator could configure a real logo and still see
                    the lettermark everywhere. `<BrandIdentity>` owns the
                    logo, the lettermark, the wordmark and the narrow-screen
                    short name in one place.
              */}
              <BrandIdentity scale="md" />

              {/* Desktop: one clear discovery path, one goal search and a grouped Explore menu.
                  This keeps the information architecture scannable as features grow. */}
              {/*
                ⚠️  `lg`, NOT `md` — THE iPAD WAS GETTING THE WORST OF BOTH.

                    At `md` (768px) the full desktop nav switches on, but it
                    does not FIT until about 1024px: four links plus the
                    Explore menu plus avatar, greeting, bell, role switcher,
                    Sign out and Help. On an iPad the result was a header
                    with the wordmark truncated to "Le…", "Your learning"
                    wrapped onto two lines and "Sign out" broken in half.

                    Seen in an iPad screenshot; invisible at 360px and at
                    1280px, which is exactly why testing two widths was not
                    enough and device profiles were.

                    Moving both this and the mobile row to `lg` means a
                    tablet gets the clean hamburger layout it should have
                    had, and nothing changes on a phone or a desktop.
              */}
              <nav aria-label="Primary" className="hidden items-center gap-1 text-sm lg:flex">
                {/*
                  ⚠️  ONE ENTRY, TWO ROUTES STILL LIVE. `/search` IS NOT GONE.

                      Discover and Search were two adjacent nav items doing
                      the same job, and `/discover` already contains a query
                      input (`#q`) plus a primary "Search the whole network"
                      button that goes to `/search`. So the second nav item
                      was a shortcut to a page that was one click away
                      anyway, and it cost a slot in a header that overflowed
                      on a phone.

                      NOTHING WAS DELETED. `/search` keeps its route, its
                      deep-search flag, its `MyPoolRequests` panel and every
                      inbound link: /discover (x2), /for-you, /quick-match,
                      the landing page, not-found, LearnerHome and the
                      footer. This is a nav change, not a page merge — which
                      is why it cannot take functionality with it.

                  ⚠️  AND IT IS NOW BACK. REVERSING A DECISION DELIBERATELY,
                      SO THE REASONING ABOVE IS KEPT RATHER THAN DELETED.

                      Two of the three premises no longer hold:

                        · "it cost a slot in a header that overflowed on a
                          phone" — this row is `hidden lg:flex`. A phone has
                          never rendered it; the hamburger does that job. So
                          the overflow argument was about a different row.
                        · "a shortcut to a page one click away" — Search is
                          no longer a filtered Discover. It resolves PEOPLE,
                          pools, classes, published notes, opted-in peers
                          and wider-network evidence, and since 199 a
                          person's name returns their classes. Discover
                          lists supply; Search answers an intent. Those are
                          different questions.

                      The third premise stands and is why Discover keeps its
                      slot: browsing what exists is a real, separate need.

                      Flagged in an external review ("Search deserves
                      primary nav"), and a second reviewer independently
                      called Search the largest strategic omission in the
                      product's own framing. Two slots, two questions.
                */}
                <Link href="/discover" className="rounded-lg px-2 py-1.5 font-semibold hover:bg-muted hover:text-primary">Discover</Link>
                <Link href="/search" className="rounded-lg px-2 py-1.5 font-semibold hover:bg-muted hover:text-primary">Search</Link>
                {advisoryEnabled && <Link href="/advisory" className="rounded-lg px-2 py-1.5 font-semibold hover:bg-muted hover:text-primary">Advisory</Link>}
                {identity && <Link href="/progress" className="rounded-lg px-2 py-1.5 font-semibold hover:bg-muted hover:text-primary">Your learning</Link>}
                {identity?.activeRole === "mentor" && <Link href="/mentor" className="btn-ghost px-2 py-1.5">Partner home</Link>}
                <DesktopExploreMenu links={exploreLinks} />
                {identity ? (
                  <>
                    {/* Whose account this is. The header answered that for
                        nobody before — which matters on a shared machine,
                        and in a demo with a dozen personas. */}
                    <SignedInMark fullName={profile?.fullName} />
                    <AdminNav consoleFlags={adminConsoleFlags} />
                    <NotificationBell />
                    <RoleSwitcher />
                    {/* The nav links' own padding and hover: it sat 4px from
                        the role switcher's edge with neither, so it read as
                        a caption of that control rather than an action. */}
                    <SignOutButton className="ml-1 rounded-lg px-2 py-1.5 font-semibold hover:bg-muted hover:text-primary" />
                  </>
                ) : (
                  <>
                    {/*
                      ⚠️  ONE DOOR, BECAUSE THERE ONLY EVER WAS ONE.

                          "Join" and "Sign in" were two buttons that both
                          ended at `/login`: `/join/learner` and
                          `/join/mentor` REDIRECT an anonymous visitor to
                          /login and pass `next` so they come back — see the
                          note in LoginForm's `sendMagicLink` call. So the
                          header was offering a choice that the routing then
                          collapsed anyway.

                          It is also safe for a brand-new person, and that
                          is the part worth checking before merging these:
                          first sign-in already creates the profile, an
                          ACTIVE learner membership and a bare
                          `learner_profiles` row — `handle_new_user()` in
                          migration 005, mirrored in `phoneSignIn.ts` for
                          mock mode. `/join/learner` only fills in the
                          details afterwards, and LoginForm still links to
                          it. Nobody can arrive without a role.

                          `/join/learner` also keeps every other inbound
                          link: the landing page (x2), EmptyDiscovery (x2),
                          /referrals, /advisory/new, /quick-match, the
                          referral deep-link route and the mobile menu.

                          ⚠️  AND THE LABEL IS "SIGN IN", NOT "SIGN IN OR
                              JOIN". Asked directly, and the audit answers
                              it: joining is reachable from ~30 places, three
                              of them prominent landing-page calls to action.
                              The header is one door of thirty, so the extra
                              word buys no discoverability — while `/login`
                              is passwordless and CREATES the account if none
                              exists, which means "Sign in" already performs
                              the join. Slack, Notion and Linear all label it
                              this way for the same reason.

                              It is also 15 characters in a row that
                              overflowed by 32px on a phone until it was
                              shortened. "or join" was the widest thing in it
                              earning the least.
                    */}
                    <Link href="/login" className="btn-primary px-3 py-1.5">Sign in</Link>
                  </>
                )}
                {/*
                  ⚠️  HELP IS SET APART ON PURPOSE — IT IS NOT ONE OF THE
                      ACCOUNT CONTROLS NEXT TO IT.

                      It sat flush against "Sign out" with the same gap, so
                      the row read as one undifferentiated strip of five
                      controls and Help looked like another account action.
                      It is the opposite: everything to its left belongs to
                      WHO you are (identity, admin, notifications, role,
                      sign out); Help belongs to the PRODUCT and is the one
                      item an anonymous visitor sees too.

                      A divider plus a wider gap says that without adding a
                      word. `bg-border` uses the border token, so it follows
                      the palette rather than pinning a colour.

                      ⚠️  A SEPARATE RULE, NOT `border-l` ON THE LINK. The link
                          is `rounded-lg` for its hover fill, and a left border
                          on a rounded box draws the curve — it rendered as a
                          "(" before "Help" on every desktop page.
                */}
                <span aria-hidden className="mx-1 h-5 w-px bg-border" />
                <Link
                  href="/support"
                  className="rounded-lg px-2 py-1.5 font-semibold hover:bg-muted hover:text-primary"
                >
                  Help
                </Link>
              </nav>

              {/* Mobile — the same destinations, collapsed. AdminNav and
                  RoleSwitcher stay as their own compact triggers rather than
                  nesting inside the hamburger's menu (nesting one Radix
                  DropdownMenu inside another's content is fragile); both are
                  empty for the common account, so this row is usually just
                  the bell and the hamburger. */}
              {/* Paired with the `lg:flex` above: exactly one of the two
                  rows is ever visible, so the breakpoints must move together
                  or a tablet shows both or neither. */}
              {/*
                ⚠️  `gap-1` BELOW `sm`, AND THIS IS PAYING FOR THE 44px
                    TOUCH TARGETS.

                    Growing the bell and the hamburger from 36px to 44px
                    added 16px to this row, and the screenshot sweep
                    immediately reported `+7px` of page-level side-scroll
                    on iPhone SE (320px) and Galaxy S9 (360px) across four
                    screens. The row already sat close to the edge — the
                    note above records it pushing `scrollWidth` past the
                    viewport once before.

                    Tightening the gaps recovers more than the 7px without
                    shrinking any target back: the space BETWEEN controls
                    is not part of anybody's tap area, so it is the right
                    thing to spend. Restored to `gap-1.5` from `sm` up,
                    where there was never any pressure.
              */}
              <div className="flex shrink-0 items-center gap-1 sm:gap-1.5 lg:hidden">
                {identity && (
                  <>
                    {/* Initials only at this width — the greeting text hides
                        itself below `sm`, because the phone header already
                        carries a bell, a role switcher and a hamburger. */}
                    <SignedInMark fullName={profile?.fullName} />
                    <AdminNav consoleFlags={adminConsoleFlags} />
                    <NotificationBell />
                    <RoleSwitcher />
                  </>
                )}
                {/*
                  253: a learner who has the bottom bar gets ONE navigation on
                  a phone — no header hamburger below 640px (its links live in
                  the bar's "More" tab). From 640px, where the bar is hidden,
                  the hamburger returns. Partners, staff and signed-out
                  visitors keep it everywhere below `lg`. On the screens the
                  bar stands down (live, checkout, pay, exam) the hamburger
                  comes back — see HeaderMenuSlot.
                */}
                <HeaderMenuSlot bottomNavShown={mobileBottomNavShown}>
                <MobileMenu
                  links={
                    identity
                      ? memberMenuLinks
                      : [
                          // The anonymous "Join" entry became
                          // "Sign in" because `/join/learner` redirects an
                          // anonymous visitor to `/login` anyway — the old
                          // label promised a different destination from the
                          // one it reached, and `/login` creates the account
                          // on first use, so signing in IS joining. See the
                          // longer note on the desktop button above.
                          //
                          // ⚠️  SHORT ON PURPOSE (owner, 9 Oct: "keep a short
                          //     hamburger for signed-out visitors"). Visitors
                          //     from an invite need to find a class, trust it
                          //     and sign in; advisory, offline consulting,
                          //     practical skills and install are one tap away
                          //     in the footer, which every page carries.
                          { href: "/discover", label: "Discover" },
                          { href: "/search", label: "Search" },
                          ...(trustEnabled ? [{ href: "/trust", label: "Trust centre" }] : []),
                          { href: "/login", label: "Sign in or join" },
                          { href: "/support", label: "Help" },
                        ]
                  }
                >
                  {identity ? (
                    <SignOutMenuItem />
                  ) : (
                    <DropdownMenuItem asChild>
                      <Link href="/login" className="font-semibold text-primary">Sign in</Link>
                    </DropdownMenuItem>
                  )}
                </MobileMenu>
                </HeaderMenuSlot>
              </div>
            </div>
          </header>

          <main id="main-content" className="app-shell-main">
            {/* 254: "<first name> invited you", signed-out visitors only. The
                banner checks its own two flags and the cookie, and renders
                nothing otherwise — so with 254 off no page changes. */}
            {!identity && <ReferralInviteBanner className="mb-4" />}
            {children}
          </main>
          <OfflineBootstrap enabled={offlineEnabled} ownerId={identity?.userId ?? null} />

          {/*
            Only for somebody who is actually signed in — there is nothing to
            time out otherwise, and an anonymous visitor should never see a
            dialog about their session. The durations come from the database
            (migration 147) and are read here, server-side, so the watcher
            needs no fetch of its own before it can start counting.
          */}
          {identity && idleTimeoutEnabled && (
            <IdleTimeoutWatcher
              idleMinutes={idleTimeout.idleMinutes}
              graceMinutes={idleTimeout.graceMinutes}
            />
          )}
          {identity && config.flags.enableInAppCalls === true && <InAppCallHost />}

          <div className="print:hidden">
            <SiteFooter
              advisoryEnabled={advisoryEnabled}
              vocationalEnabled={vocationalEnabled}
              trustEnabled={trustEnabled}
              circlesEnabled={circlesEnabled}
              credentialsEnabled={credentialsEnabled}
              cohortsEnabled={cohortsEnabled}
              degraded={config.degraded}
              signedIn={Boolean(identity)}
            />
          </div>
          {/*
            AFTER the footer on purpose: the bar brings a spacer of its own
            height, and only as the last thing in the flow does that spacer
            let the footer — and everything above it — scroll clear of a bar
            fixed to the bottom of the screen.
          */}
          {mobileBottomNavShown && (
            <MobileBottomNav
              // Everything the hamburger carried except the bar's own four.
              more={memberMenuLinks.filter((l) => !["/", "/discover", "/search", "/progress"].includes(l.href))}
            />
          )}
        </IdentityProvider>
        </BrandingProvider>
        </TerminologyProvider>
      </body>
    </html>
  );
}
