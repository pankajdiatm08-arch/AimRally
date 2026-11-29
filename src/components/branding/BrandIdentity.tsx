"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE ONE PLACE THE PRODUCT'S MARK IS RENDERED
 * ═══════════════════════════════════════════════════════════════════════
 *  The configured logo when there is one, the lettermark when there is
 *  not, the wordmark beside it, and the compact form for a narrow screen.
 *  Header and footer both come through here, so "what does our identity
 *  look like" has one answer instead of three that drift.
 *
 *  ⚠️  THE LETTERMARK IS THE NORMAL CASE, NOT A FALLBACK OF SHAME.
 *
 *      Most installations will never set a logo, and that is a finished
 *      configuration rather than an incomplete one. So there is
 *      deliberately NO "complete your branding" prompt, no warning
 *      badge, no dashed placeholder and no empty frame reserving space
 *      for an image nobody uploaded. This is the same posture CLAUDE.md
 *      fixes for photographs — "no surface may nag, score or
 *      'complete'-prompt towards uploading one" — and for the same
 *      reason: a product that looks broken until you feed it an asset is
 *      a product that looks broken.
 *
 *  ⚠️  EVERY VALUE HERE IS THE RUNTIME BRAND, VIA `useBrand()`.
 *
 *      Not `@/config/brand`. The compiled brand is the FALLBACK inside
 *      `resolveBrand`, which is where it belongs; a component that
 *      imports it directly cannot follow a rename made in the branding
 *      console, and that is exactly how the header came to say the new
 *      name while the footer said the old one.
 * ═══════════════════════════════════════════════════════════════════════
 */
import Link from "next/link";
import { useState } from "react";
import { useBrand } from "./BrandingProvider";

/**
 * `md` is the header, `lg` the footer's brand block, `sm` the compact
 * mobile footer bar. The numbers are the ones those three surfaces already
 * used, so adopting this component changed no pixel.
 */
type Scale = "sm" | "md" | "lg";

const TILE: Record<Scale, string> = {
  sm: "h-6 w-6 rounded-lg text-[10px]",
  md: "h-8 w-8 rounded-xl",
  lg: "h-9 w-9 rounded-xl",
};

/**
 * Flat `bg-primary` at every size — decided in the 3 Oct 2026 design pass.
 *
 * The header tile was the last gradient in the product (`from-primary
 * to-violet-700`) after the hero gradient was removed as "the loudest tell"
 * of a generated look, and it disagreed with the footer's flat tile, so the
 * same mark looked like two marks. The header keeps its soft shadow, which
 * is what lifts it off the chrome; the colour is now the brand colour.
 */
const TILE_FILL: Record<Scale, string> = {
  sm: "bg-primary",
  md: "bg-primary shadow-[var(--shadow-2)]",
  lg: "bg-primary",
};

/** The wordmark's line: exactly the tile's height, so a second line is wholly clipped. */
const LINE: Record<Scale, string> = {
  sm: "h-6 leading-6",
  md: "h-8 leading-8",
  lg: "h-9 leading-9",
};

type Props = {
  scale?: Scale;
  /** Wrap in a link home. `false` for a surface that is already a link. */
  link?: boolean;
  /** Extra classes on the outer element — layout only, never colour. */
  className?: string;
  /** Classes on the wordmark, for the weight each surface already used. */
  nameClassName?: string;
};

export default function BrandIdentity({
  scale = "md",
  link = true,
  className = "",
  nameClassName = "font-bold",
}: Props) {
  const brand = useBrand();
  /**
   * ⚠️  THE ONLY FAILURE THE SERVER CANNOT SEE.
   *
   *     `brandLogoUrl` catches a signing failure, but a path can sign
   *     perfectly and still 404 — the object was deleted, or the bucket
   *     does not exist yet. Without this, that renders a broken-image
   *     glyph where the product's identity should be, on every page. The
   *     lettermark is already the correct thing to show, so show it.
   */
  const [logoBroken, setLogoBroken] = useState(false);
  const showLogo = Boolean(brand.logoUrl) && !logoBroken;

  const inner = (
    <>
      {showLogo ? (
        /*
         * A plain <img>, not next/image, and deliberately:
         *   · the src is a SHORT-LIVED SIGNED URL, so the optimiser would
         *     cache a URL that expires in five minutes;
         *   · its host is whatever storage the installation uses, which
         *     would need `remotePatterns` configured per deployment —
         *     a rebrand would then need a redeploy, defeating the point.
         *
         * `alt=""` because the wordmark beside it already carries the name
         * and the link carries an aria-label. Alt text here would make a
         * screen reader announce the product's name three times.
         */
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={brand.logoUrl ?? ""}
          alt=""
          onError={() => setLogoBroken(true)}
          className={`${TILE[scale]} shrink-0 object-contain`}
        />
      ) : (
        <span
          aria-hidden="true"
          className={`grid shrink-0 place-items-center font-bold text-white ${TILE[scale]} ${TILE_FILL[scale]}`}
        >
          {brand.mark}
        </span>
      )}

      {/*
        ⚠️  TWO SPANS, ONE VISIBLE — AND `shortName` IS WHAT IT IS FOR.

            `brand.shortName` is documented as "used where space is tight
            — the installed app icon and the mobile header", and until now
            nothing but the PWA manifest used it. At 360px this header
            already pushed `document.scrollWidth` 32px past the viewport
            on the admin console, which `truncate` solved by cutting the
            name mid-word; a short name solves it by being short.

            `shortName` DEFAULTS TO `name`, so by default both spans hold
            identical text and nothing about the rendering changes. The
            hidden one is `display:none`, so it is out of the
            accessibility tree and nothing is announced twice.
      */}
      {/*
        ⚠️  THE NAME IS SHOWN WHOLE OR NOT AT ALL — NEVER "Aim…".

            `truncate` cut it mid-word whenever the action row was busy: an
            admin or multi-role header at 360–400px read "Aim…", which looks
            accidental (7 Oct visual review). A `max-[339px]` breakpoint only
            moved the problem, because how much room is left depends on how
            many controls THIS account has, and the name is runtime-editable.

            So no breakpoint and no measuring script: the name sits after a
            zero-width spacer in a one-line, clipped, wrapping row. If it fits
            beside the spacer it is on line one and visible; if it does not,
            it wraps to line two, which is clipped — and the mark stands
            alone, which is a deliberate state. The accessible name is
            unaffected: the link carries `aria-label="<name> home"`.
      */}
      <span className={`flex min-w-0 flex-wrap content-start items-center overflow-hidden sm:hidden ${LINE[scale]}`}>
        <span aria-hidden="true" className="h-full w-0" />
        <span className={`whitespace-nowrap ${nameClassName}`}>{brand.shortName}</span>
      </span>
      <span className={`hidden min-w-0 flex-wrap content-start items-center overflow-hidden sm:flex ${LINE[scale]}`}>
        <span aria-hidden="true" className="h-full w-0" />
        <span className={`whitespace-nowrap ${nameClassName}`}>{brand.name}</span>
      </span>
    </>
  );

  if (!link) {
    return <span className={`flex min-w-0 items-center gap-2 ${className}`}>{inner}</span>;
  }

  return (
    <Link
      href="/"
      aria-label={`${brand.name} home`}
      className={`flex min-w-0 items-center gap-2 ${className}`}
    >
      {inner}
    </Link>
  );
}
