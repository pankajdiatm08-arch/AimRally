"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { brand } from "@/config/brand";
import BrandIdentity from "@/components/branding/BrandIdentity";
import { useBrand } from "@/components/branding/BrandingProvider";
import { useTerms } from "@/components/terminology/TerminologyProvider";

type Props = {
  advisoryEnabled: boolean;
  vocationalEnabled: boolean;
  trustEnabled: boolean;
  circlesEnabled: boolean;
  credentialsEnabled: boolean;
  /** `enableCohorts`: Cohorts and Institutions are linked only while they are open (spec A12). */
  cohortsEnabled: boolean;
  degraded: boolean;
  /**
   * ⚠️  SO THE FOOTER STOPS OFFERING "SIGN IN" TO SOMEBODY SIGNED IN.
   *
   *     The link was unconditional, so a signed-in learner got a "Sign in"
   *     link in the footer of every page — mildly wrong on its own, and it
   *     also broke the one Gherkin step that used "no Sign in link" as its
   *     proof that a page had rendered as authenticated. That step now looks
   *     for the signed-in marker instead, because absence of a link is a
   *     weak proxy either way; this is the product half of the same bug.
   *
   *     Optional and defaulting to false, so a caller that has not been
   *     updated behaves exactly as before rather than hiding the link from
   *     an anonymous visitor who needs it.
   */
  signedIn?: boolean;
};

type FooterLink = readonly [label: string, href: string];
const footerLink = (label: string, href: string): FooterLink => [label, href];

/**
 * 284. Terms, refund policy and contact are linked from EVERY footer
 * variant — the full one and the compact phone bar. A payment partner's
 * onboarding review and a consumer both look for them in the footer, and
 * the compact bar is the only footer a signed-in phone user ever sees.
 * One list, so the two variants cannot drift (the `/trust` 404 noted below
 * came from two renderings of one link disagreeing).
 *   [compact label, href, full label]
 */
export const LEGAL_LINKS: ReadonlyArray<readonly [compact: string, href: string, full: string]> = [
  ["Terms", "/terms", "Terms of use"],
  ["Refunds", "/refund-policy", "Refund policy"],
  ["Contact", "/contact", "Contact us"],
];

export default function SiteFooter(props: Props) {
  const terms=useTerms();
  /**
   * ⚠️  THE RUNTIME BRAND, NOT THE COMPILED ONE — THIS WAS THE SPLIT.
   *
   *     The header has read `activeBrand` since 177; this footer still
   *     imported `@/config/brand`. So an operator who renamed the product
   *     in the branding console got the new name in the header and the OLD
   *     name in the footer of the same page, twice (brand block and
   *     copyright line), plus the old slogan and description.
   *
   *     `brand.disclaimer` below stays compiled, and that is not an
   *     oversight: `disclaimer` has no `BRANDING_KEYS` entry, so there is
   *     no runtime value to read. Giving it one means a migration against
   *     177's CHECK constraint. The NAME in front of it does follow the
   *     rename, which is the part that matters — the disclaimer has to name
   *     who is disclaiming, and that subject is now the live brand.
   */
  const b = useBrand();
  const columns: Array<{ title: string; links: FooterLink[] }> = [
    {
      title: "Learn",
      links: [
        footerLink("Discover", "/discover"),
        footerLink("Search", "/search"),
        footerLink(terms.campaigns, "/campaigns/new"),
        ...(props.advisoryEnabled ? [footerLink(`Ask an ${terms.advisor}`, "/advisory")] : []),
        ...(props.vocationalEnabled ? [footerLink("Practical skills", "/vocational")] : []),
      ],
    },
    {
      title: "Build trust",
      links: [
        ...(props.credentialsEnabled
          ? [footerLink("Credential wallet", "/credentials"), footerLink("Verify a certificate", "/certificates")]
          : []),
        ...(props.trustEnabled ? [footerLink("Trust centre", "/trust")] : []),
        footerLink("Learning progress", "/progress"),
      ],
    },
    {
      title: "Community",
      links: [
        ...(props.circlesEnabled ? [footerLink("Learning circles", "/circles")] : []),
        ...(props.cohortsEnabled ? [footerLink("Cohorts", "/cohorts"), footerLink("Institutions", "/institutions")] : []),
        footerLink(`Become a ${terms.partner}`, "/join/mentor"),
      ],
    },
    {
      title: "Help and policies",
      links: [
        footerLink("Support", "/support"),
        // `/privacy`, not `/settings/privacy`. The settings page starts with
    // `getIdentity()`, so this link answered "what will you do with my
    // data?" with a sign-in wall — at the exact moment somebody is deciding
    // whether to hand over a phone number. The public page links onward to
    // the controls for people who do have an account.
    footerLink("Privacy and data rights", "/privacy"),
        // 284: the legal pages, on every footer variant — see LEGAL_LINKS.
        ...LEGAL_LINKS.map(([, href, label]) => footerLink(label, href)),
        ...(props.signedIn ? [] : [footerLink("Sign in", "/login")]),
      ],
    },
  ];

  /**
   * ⚠️  A SIGNED-IN PERSON ON A PHONE GETS A COMPACT FOOTER.
   *
   *     The full marketing footer — logo, slogan, description, disclaimer
   *     and four link columns — rendered on every authenticated route. On
   *     Notifications, the live room and an invoice it was routinely
   *     TALLER THAN THE TASK, which is both a real usability problem and
   *     the single biggest reason those screenshots read as long and
   *     empty. Reported from a screenshot audit.
   *
   *     Marketing copy earns its space on a page where somebody is
   *     deciding whether to trust the product. It does not earn it above
   *     the fold of a page they are already using.
   *
   *     `sm:` rather than a JS breakpoint: the full footer stays in the
   *     markup and is revealed by CSS, so a desktop viewport is unchanged
   *     and nothing depends on a hydration-time width measurement — which
   *     is what caused the mismatch this same file records above.
   */
  /*
   * Sign-in, sign-up and recovery get it too (review, 13 Oct): a visitor
   * there is signed out, but is mid-task, not deciding whether to trust the
   * product, and the full marketing footer was taller than the form.
   */
  const pathname = usePathname() ?? "";
  const authFlow = /^\/(login|signup|recover)(\/|$)/.test(pathname);
  const compact = props.signedIn === true || authFlow;

  return (
    <footer className={`border-t border-border bg-card ${compact ? "mt-10 sm:mt-20" : "mt-20"}`}>
      {compact && (
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-5 text-xs text-muted-foreground sm:hidden">
          <BrandIdentity scale="sm" className="text-foreground" nameClassName="font-bold" />
          {/*
            The three a signed-in person actually reaches for. Everything
            else is in the menu, which is where they already look.

            ⚠️  `trustEnabled` HERE TOO. The full footer gates its Trust
                link on line 52; this compact bar linked `/trust`
                unconditionally, and `/trust/page.tsx` calls `notFound()`
                when `enableTrustCentre` is off. So with the flag off, the
                MOBILE footer — the only one a signed-in person on a phone
                sees — offered a 404.

                `verify:flag-links` passed throughout: it checks that a
                gated route has a guard somewhere, not that every
                navigation variant applies it. A second rendering of the
                same link is exactly what that check cannot see.
          */}
          {/* 44 px tall and 14 px text: the UI review measured these at 16 px
              high and 12 px, packed together — the hardest targets on the page. */}
          <span className="flex flex-wrap gap-x-2 text-sm">
            <Link href="/support" className="inline-flex min-h-11 items-center px-2 underline-offset-2 hover:underline">Help</Link>
            {props.trustEnabled && (
              <Link href="/trust" className="inline-flex min-h-11 items-center px-2 underline-offset-2 hover:underline">Trust</Link>
            )}
            <Link href="/privacy" className="inline-flex min-h-11 items-center px-2 underline-offset-2 hover:underline">Privacy</Link>
            {LEGAL_LINKS.map(([label, href]) => (
              <Link key={href} href={href} className="inline-flex min-h-11 items-center px-2 underline-offset-2 hover:underline">{label}</Link>
            ))}
          </span>
        </div>
      )}

      <div
        className={`mx-auto grid max-w-6xl gap-10 px-5 py-12 lg:grid-cols-[1.1fr_2fr] ${
          compact ? "hidden sm:grid" : ""
        }`}
      >
        <div>
          <BrandIdentity scale="lg" className="text-foreground" nameClassName="font-bold" />
          {/*
            Guarded so an EMPTY slogan is a supported setting rather than an
            empty bold paragraph holding margin. "No slogan" is a live brand
            decision; this makes it reachable from config
            (`NEXT_PUBLIC_BRAND_SLOGAN=""`, or blank in the branding
            console) without a code change.
          */}
          {b.slogan && <p className="mt-3 text-sm font-bold text-foreground">{b.slogan}</p>}
          <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">{b.description}</p>
          {/*
        ⚠️  THE BRAND NAME IS PREFIXED HERE, NOT STORED IN THE STRING.

            `brand.disclaimer` starts "does not guarantee selection..." with
            no subject, deliberately — brand.ts keeps it generic so a rename
            cannot weaken the outcome boundary. But this was rendering the
            bare string, so the footer of every page read

                "does not guarantee selection, employment, rank or earnings."

            — a lowercase sentence fragment promising nothing about anyone,
            directly under the logo. A consumer-protection disclaimer that
            does not name who is disclaiming is not a disclaimer.

            Found in a screenshot. It is not detectable by reading either
            file alone: brand.ts looks correct and so does this line.
      */}
      {/*
        ⚠️  ONE INTERPOLATION, NOT TWO ADJACENT ONES.

            `{brand.name} {brand.disclaimer}` renders as two separate text
            nodes, and it produced a hydration mismatch on every page that
            renders the footer — React reported the server sending
            "does not guarantee…" where the client expected "LearnRelay".
            A single template string is one text node, so there is nothing
            for the two renders to disagree about.
      */}
      <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
        {`${b.name} ${brand.disclaimer}`}
      </p>
          {props.degraded && <p className="mt-3 text-xs font-medium text-destructive">Configuration is degraded; optional features are disabled.</p>}
        </div>
        {/* Two columns on a phone: one stacked list was a long scroll at the end of every page. */}
        <nav aria-label="Footer" className="grid grid-cols-2 gap-x-6 gap-y-8 lg:grid-cols-4">
          {columns.map((column) => (
            <div key={column.title}>
              {/* Sentence case, 14px semibold: tracked-out 12px capitals
                  ("LEARN", "BUILD TRUST") is the template tell retired from
                  every chip and eyebrow (8 Oct, design-system brief). */}
              <h2 className="text-sm font-semibold text-foreground">{column.title}</h2>
              {/* A full-height tap row on a phone; the denser list from `sm:` up, where a pointer is precise. */}
              <ul className="mt-2 text-sm text-muted-foreground sm:mt-3 sm:space-y-2">
                {column.links.map(([label, href]) => (
                  <li key={`${href}:${label}`}>
                    <Link href={href} className="inline-flex min-h-11 items-center hover:text-primary hover:underline sm:min-h-0">{label}</Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
      {/* The compact bar above already carries the brand on mobile; two
          more lines of small print under it is the padding this fix is
          removing. Unchanged from `sm:` upwards. */}
      <div className={`border-t border-border bg-muted ${compact ? "hidden sm:block" : ""}`}>
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-5 py-4 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <span>© {new Date().getUTCFullYear()} {b.name}. All rights reserved.</span>
          {/*
            Was: "Learning proof always shows how it was verified." — which
            assumes the reader knows what "learning proof" is. Nobody
            arriving at the footer does. Say the thing it was gesturing at.
          */}
          {/* <span>Every verified title shows the evidence behind it.</span> */}
        </div>
      </div>
    </footer>
  );
}
