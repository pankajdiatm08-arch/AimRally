import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

/**
 * A section that CARRIES COLOUR (9 Oct 2026 — see PageHeader). White cards
 * sit ON a tinted panel, so the page is never white boxes on white.
 *
 * Tones, by meaning:
 *   brand    indigo tint — the default for a page's working sections
 *   forming  marigold tint — something gathering: seats, invites, demand
 *   success  leaf tint — done, verified, confirmed, money returned to you
 *   urgent   orange tint — needs your action
 *   plain    a white card — for a section that must stay neutral (a form)
 *
 * The heading row has a SOLID icon chip in the tone's strong colour.
 */
export type SectionTone = "brand" | "forming" | "success" | "urgent" | "plain";

/* Literal class names — a template literal is invisible to Tailwind's
   content scan and silently drops the rule (see PageHeader). */
const TONE_CLASS: Record<SectionTone, string> = {
  brand: "section-panel-brand",
  forming: "section-panel-forming",
  success: "section-panel-success",
  urgent: "section-panel-urgent",
  plain: "section-panel-plain",
};

export default function SectionPanel({
  title,
  description,
  icon: Icon,
  tone = "brand",
  actions,
  children,
  className = "",
  id,
  headingLevel = 2,
}: {
  title?: ReactNode;
  description?: ReactNode;
  icon?: LucideIcon;
  tone?: SectionTone;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  id?: string;
  headingLevel?: 2 | 3;
}) {
  const H = headingLevel === 3 ? "h3" : "h2";
  return (
    <section className={`section-panel ${TONE_CLASS[tone]} ${className}`} aria-labelledby={id && title ? `${id}-title` : undefined} id={id} data-section-tone={tone}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            {Icon && (
              <span className="section-panel-icon" aria-hidden>
                <Icon className="h-5 w-5" />
              </span>
            )}
            <div className="min-w-0">
              {title && <H id={id ? `${id}-title` : undefined} className="section-panel-title">{title}</H>}
              {description && <div className="mt-0.5 text-sm text-foreground">{description}</div>}
            </div>
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}
