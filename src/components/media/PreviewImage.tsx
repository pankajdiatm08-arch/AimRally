/**
 * A content image with the four things content images here have never had:
 * a reserved box, lazy loading, responsive sources, and alt text that cannot
 * be forgotten.
 *
 * ⚠️  `alt` IS REQUIRED BY THE TYPE, AND `alt=""` IS A SEPARATE, DELIBERATE
 *     CHOICE.
 *
 *     An optional alt prop is an alt prop nobody passes. So the type demands
 *     one, and the way to say "this image carries no information" is to pass
 *     `decorative` — which sets `alt=""` AND `aria-hidden`, the correct
 *     encoding for a picture a screen reader should skip. Making the
 *     decorative case explicit means the silent case is the loud one.
 *
 * ⚠️  THE ASPECT RATIO IS THE POINT, NOT THE LAZY LOADING.
 *
 *     The measured CLS on three pages was 0.245 against a 0.1 threshold —
 *     two and a half times over — and layout shift is what an unreserved
 *     image box causes. (That measurement is not currently trustworthy on
 *     this machine; see the header of `scripts/measure-cwv.mjs`. The
 *     structural point stands regardless: a box with no reserved height
 *     moves everything below it when the image arrives.)
 *
 *     `aspect-ratio` on the WRAPPER, not the image, so the space is held
 *     from first paint — before the image has been requested, let alone
 *     decoded.
 *
 * ⚠️  IT FALLS BACK TO THE GENERATED ARTWORK, WHICH IS NOT A LOADING STATE.
 *
 *     `DomainArtwork` already draws a per-track mark from CSS. When there is
 *     no photograph — the normal case today, and the permanent case for many
 *     classes — that mark IS the image. It is not a skeleton, it does not
 *     shimmer, and it never gets replaced by a spinner. A product with no
 *     photographs should look deliberate, not unfinished.
 */
import type { ReactNode } from "react";

type Ratio = "16/9" | "4/3" | "1/1" | "3/2";

export default function PreviewImage({
  src,
  alt,
  decorative = false,
  ratio = "16/9",
  sizes = "(max-width: 768px) 100vw, 33vw",
  srcSet,
  fallback,
  className = "",
  priority = false,
}: {
  /** Resolved URL. `null` renders the fallback — never a broken image. */
  src: string | null;
  /** What the image conveys. Required; pass `decorative` to opt out. */
  alt: string;
  /** True when the image adds nothing a screen reader needs. */
  decorative?: boolean;
  ratio?: Ratio;
  sizes?: string;
  srcSet?: string;
  /** Drawn when there is no image. Typically `<DomainArtwork>`. */
  fallback?: ReactNode;
  className?: string;
  /**
   * Above the fold. Disables lazy loading and hints the fetch priority.
   *
   * ⚠️  USE IT ON AT MOST ONE IMAGE PER SCREEN. Marking everything priority
   *     is the same as marking nothing: the browser's own heuristics are
   *     better than a page full of equal claims, and the LCP candidate is
   *     the only image that benefits.
   */
  priority?: boolean;
}) {
  return (
    <div
      className={`relative overflow-hidden rounded-xl bg-muted ${className}`}
      // The reserved box. Held before the request is even made.
      style={{ aspectRatio: ratio }}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          srcSet={srcSet}
          sizes={srcSet ? sizes : undefined}
          alt={decorative ? "" : alt}
          aria-hidden={decorative || undefined}
          loading={priority ? "eager" : "lazy"}
          fetchPriority={priority ? "high" : "auto"}
          decoding="async"
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : (
        <div className="absolute inset-0" aria-hidden={decorative || undefined}>
          {fallback}
          {/*
            When the artwork stands in for a described image, the description
            still needs to reach a screen reader — the visual mark conveys the
            track, and a blind learner should get the same fact.
          */}
          {!decorative && <span className="sr-only">{alt}</span>}
        </div>
      )}
    </div>
  );
}
