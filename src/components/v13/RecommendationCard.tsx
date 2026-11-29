"use client";
import Link from "next/link";
import { useState } from "react";
import type { LearningRecommendation } from "@/lib/db";
import { useTerms } from "@/components/terminology/TerminologyProvider";
import SpacedItems from "@/components/ui/SpacedItems";

/**
 * One automatic suggestion. "Not for me" asks WHY (239, 245): "Wrong
 * subject" holds the subject down, "Too expensive" keeps the subject and
 * prefers cheaper classes in it, "I already know this" steps back that level
 * and offers the next one, "Wrong time" learns the slot to avoid, "Not now"
 * only hides this one. Every choice is a dismissal; the reason and the
 * position it was shown at travel with it.
 */
type Reason = "wrong_subject" | "too_expensive" | "already_know" | "wrong_time" | "not_now";
/** The entity kind as a word; the partner's name comes from runtime terminology. */
const KIND_LABEL: Record<string, string> = {
  session: "Class", campaign: "Learning pool", series: "Series", note: "Note",
};
const REASONS: { value: Reason; label: string }[] = [
  { value: "wrong_subject", label: "Wrong subject" },
  { value: "too_expensive", label: "Too expensive" },
  { value: "already_know", label: "I already know this" },
  { value: "wrong_time", label: "Wrong time" },
  { value: "not_now", label: "Not now" },
];

export default function RecommendationCard({ item, feedbackEnabled, position }: { item: LearningRecommendation; feedbackEnabled: boolean; position?: number }) {
  const terms = useTerms();
  const [hidden, setHidden] = useState(false);
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);

  async function feedback(action: "open" | "dismiss", reason?: Reason) {
    if (!feedbackEnabled) return;
    const detail = position ? { position, surface: "for_you" as const } : {};
    await fetch("/api/recommendations/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: item.kind, entityId: item.entityId, action, ...(reason ? { reason } : {}), ...detail }),
    }).catch(() => undefined);
  }

  if (hidden) return null;
  return (
    <article className="card p-5 hover:border-primary/40" data-recommendation-card={item.entityId}>
      {/* A word, in sentence case on a chip — not the raw key in capitals. */}
      <p><span className="chip-brand">{String(item.kind) === "mentor" ? terms.partner : KIND_LABEL[String(item.kind)] ?? String(item.kind).replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())}</span></p>
      <h3 className="mt-1 font-bold">
        <Link href={item.href} onClick={() => void feedback("open")}>{item.title}</Link>
      </h3>
      <p className="mt-1 text-sm text-muted-foreground">{item.subtitle}</p>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground"><strong>Why:</strong> <SpacedItems items={item.rankReasons} /></p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Link href={item.href} onClick={() => void feedback("open")} className="text-sm font-bold text-primary">Explore</Link>
        {feedbackEnabled && !asking && (
          <button type="button" className="text-xs font-medium text-muted-foreground hover:text-foreground" onClick={() => setAsking(true)}>
            Not for me
          </button>
        )}
        {feedbackEnabled && asking && (
          <div role="group" aria-label={`Why is ${item.title} not for you?`} className="flex flex-wrap items-center gap-2">
            {REASONS.map((r) => (
              <button
                key={r.value}
                type="button"
                disabled={saving}
                data-dismiss-reason={r.value}
                className="rounded-full border border-border px-3 py-1 text-xs font-medium text-foreground hover:border-primary/60"
                onClick={async () => {
                  setSaving(true);
                  await feedback("dismiss", r.value);
                  setHidden(true);
                }}
              >
                {r.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </article>
  );
}
