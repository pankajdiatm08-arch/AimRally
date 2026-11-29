import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE PAGE HEADER BAND — COLOUR AT THE TOP OF EVERY PAGE (9 Oct 2026)
 * ═══════════════════════════════════════════════════════════════════════
 *  The owner, again and firmly: "why pages, sections, everything look
 *  faded". Measured on the 9 Oct capture: pages were tidy but colour-starved
 *  — grey canvas, white cards, hairline borders, black text. A designer's
 *  answer is not a sprinkle of tints; it is STRUCTURE that carries colour:
 *  every page opens on a solid band, and sections sit on tinted panels.
 *
 *  ⚠️  FLAT SOLID FILLS, NEVER A PASTEL GRADIENT WITH CIRCLES. The removed
 *      detail-page bands (COLOUR_DECISIONS #47) were the generated-UI tell;
 *      a flat indigo band with a white title is the opposite of that.
 *
 *  Tones, by what the page is FOR — never by decoration:
 *    brand    deep indigo, white text — hubs and most pages (13.8:1)
 *    forming  marigold, ink text — pools, invites, demand: a group forming
 *    calm     indigo tint with a solid indigo edge — money, settings,
 *             support, legal: calm, still coloured, never grey
 *    success  leaf, white text — credentials, certificates, progress earned
 *
 *  Text on every tone is a solid colour at AA or better — no opacity.
 */
export type PageTone = "brand" | "forming" | "calm" | "success";

/*
 * ⚠️  LITERAL CLASS NAMES, NEVER `page-head-${tone}` (found on the first
 *     sample capture, 9 Oct). Tailwind keeps a component-layer rule only if
 *     its class appears whole in the source; a template literal hid every
 *     tone's background, so a white title sat on the grey canvas.
 */
const TONE_CLASS: Record<PageTone, string> = {
  brand: "page-head-brand",
  forming: "page-head-forming",
  calm: "page-head-calm",
  success: "page-head-success",
};

export default function PageHeader({
  title,
  eyebrow,
  description,
  actions,
  icon: Icon,
  tone = "brand",
  back,
  children,
  className = "",
}: {
  title: ReactNode;
  eyebrow?: ReactNode;
  description?: ReactNode;
  /** Buttons on the band: use `btn-inverse` / `btn-inverse-ghost` on brand and success. */
  actions?: ReactNode;
  icon?: LucideIcon;
  tone?: PageTone;
  /** A `<BackLink>`, rendered above the band so it never sits on colour. */
  back?: ReactNode;
  /** Anything else that belongs in the band (chips, a stat row). */
  children?: ReactNode;
  className?: string;
}) {
  return (
    <>
      {back && <div className="mb-3">{back}</div>}
      <header className={`page-head ${TONE_CLASS[tone]} ${className}`} data-page-head={tone}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-4">
            {Icon && (
              <span className="page-head-icon" aria-hidden>
                <Icon className="h-6 w-6" />
              </span>
            )}
            <div className="min-w-0">
              {eyebrow && <p className="page-head-eyebrow">{eyebrow}</p>}
              <h1 className="page-head-title">{title}</h1>
              {description && <div className="page-head-text">{description}</div>}
            </div>
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
        {children && <div className="mt-4">{children}</div>}
      </header>
    </>
  );
}
