"use client";
import { CheckCircle2 } from "lucide-react";
import type { RefundTier } from "@/lib/db";

export type TierOption = {
  tier: RefundTier;
  label: string;
  description: string;
  allowed: boolean;
};

/* The selected tier's surface, on tokens and keeping each tier's colour:
   flexible stays green, standard moves from a hardcoded sky blue to the
   brand tint, strict stays the neutral grey with a firmer edge. The tick and
   `aria-checked` say "selected", so colour is never the only signal.
   9 Oct: the selected edge is now the tier's SOLID colour, with the tick in
   the same colour — the 40% edges read as faded beside the panels. */
const ACCENT: Record<RefundTier, string> = {
  flexible: "border-success bg-success/10",
  standard: "border-primary bg-accent",
  strict: "border-foreground bg-muted",
};

const TICK: Record<RefundTier, string> = {
  flexible: "text-success",
  standard: "text-primary",
  strict: "text-foreground",
};

/* A tier the partner cannot pick yet: dashed and grey, with the reason in
   words below. NOT a half-opacity fade, which made the text unreadable (no
   faded text, 9 Oct). */
const LOCKED = "cursor-not-allowed border-dashed border-input bg-muted";

/**
 * A row of selectable cards for the three refund tiers — flexible, standard,
 * strict — used at session creation, at campaign confirmation, and on the
 * standalone refund-terms screen.
 *
 * ⚠️  ONE COMPONENT, THREE CALL SITES. Refund terms used to live on a screen
 *     nobody was pointed to until after they had already published a paid
 *     session — the creation form just said "set your terms under Refund
 *     terms" and moved on. A learner's very first price quote could be shown
 *     before the mentor had ever visited that page. This makes the choice
 *     part of the moment that needs it, wherever that moment is.
 *
 * Purely controlled: no fetching, no saving. The caller owns the request.
 */
export default function RefundTierCards({
  options,
  value,
  onChange,
  disabled = false,
}: {
  options: TierOption[];
  value: RefundTier | null;
  onChange: (tier: RefundTier) => void;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label="Refund terms" className="grid gap-3 sm:grid-cols-3">
      {options.map((o) => {
        const selected = value === o.tier;
        const locked = !o.allowed;
        return (
          <button
            key={o.tier}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled || locked}
            onClick={() => onChange(o.tier)}
            className={`min-h-11 rounded-xl border-2 p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed ${
              selected ? ACCENT[o.tier] : locked ? LOCKED : "border-border bg-card hover:border-primary"
            }`}
          >
            <span className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold capitalize text-foreground">{o.label}</span>
              {selected && <CheckCircle2 aria-hidden className={`h-4 w-4 shrink-0 ${TICK[o.tier]}`} />}
            </span>
            <span className="mt-1 block text-sm text-muted-foreground">{o.description}</span>
            {locked && (
              <span className="mt-1 block text-xs font-medium text-urgent">
                Unlocks with a track record
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
