"use client";
/**
 * The mentor's own view of the parts a class is broken into (029 + 119).
 *
 * Until this existed nothing in the product wrote `session_chapters` at all,
 * so per-part pricing was reachable only through demo data.
 *
 * ⚠️  EDITABLE AT ANY TIME, INCLUDING MID-CLASS. Deciding at the halfway mark
 *     to split what remains is exactly what this is for. A quote a learner
 *     already took is unaffected — 029 snapshots the amount — and that is
 *     said on screen, because a mentor changing a price needs to know who it
 *     does and does not reach.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Layers, Trash2 } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import type { SessionChapter } from "@/lib/db";

const rupees = (paise: number): string =>
  paise === 0 ? "Free" : `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export default function MilestonePanel({
  sessionId, initial, enabled, autoSplitEnabled, autoSplitMinParts, autoSplitMaxParts,
  sessionPricePaise, sessionDurationMinutes,
}: {
  sessionId: string;
  initial: SessionChapter[];
  /** Authoring only — an existing timetable still shows when this is off. */
  enabled: boolean;
  /** The bulk "split evenly" shortcut — independent of `enabled` above. */
  autoSplitEnabled: boolean;
  /** Admin-configured bounds (`milestone_auto_split_settings`), not hardcoded. */
  autoSplitMinParts: number;
  autoSplitMaxParts: number;
  sessionPricePaise: number;
  sessionDurationMinutes: number;
}) {
  const router = useRouter();
  const [milestones, setMilestones] = useState(initial);
  const [title, setTitle] = useState("");
  const [rupeesIn, setRupeesIn] = useState("");
  const [minutes, setMinutes] = useState("30");
  const [splitParts, setSplitParts] = useState(String(autoSplitMinParts));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const totalPaise = milestones.reduce((sum, m) => sum + m.pricePaise, 0);
  const totalMinutes = milestones.reduce((sum, m) => sum + m.durationMinutes, 0);

  async function autoSplit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/sessions/${sessionId}/milestones/auto-split`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parts: Number(splitParts) }),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error?.message ?? "Could not split into parts.");
        return;
      }
      setMilestones((prev) => [...prev, ...json.data.milestones]);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // Rupees in the field, integer paise on the wire (rule 1). Math.round,
      // not a cast: "199.99" must not become 19998.999999 paise.
      const pricePaise = Math.round(Number(rupeesIn || "0") * 100);
      const res = await fetch(`/api/sessions/${sessionId}/milestones`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, pricePaise, durationMinutes: Number(minutes) }),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error?.message ?? "Could not save that part.");
        return;
      }
      setMilestones((prev) => [...prev, json.data.milestone]);
      setTitle("");
      setRupeesIn("");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  /**
   * ⚠️  DO NOT ADD A "MARK DELIVERED" CONTROL HERE. WRONG ENTITY.
   *
   *     This panel renders `session_chapters` (migration 029) — the pricing
   *     and duration plan. Delivery lives on `session_deliverables`
   *     (migration 018), a different table, and `mark_milestone_complete`
   *     takes a DELIVERABLE id.
   *
   *     `manage/page.tsx` holds both and calls them both "milestones": line
   *     70 fetches deliverables (which carry `completedAt`), line 88 fetches
   *     the chapter plan that arrives here. A first attempt at closing the
   *     milestone→payout gap wired a chapter id into the deliverable
   *     parameter — which would have answered `NOT_FOUND: no such
   *     deliverable`, or, with an id collision, acted on an unrelated row.
   *     `SessionChapter` having no `completedAt` field is what caught it.
   *
   *     The control belongs beside the deliverables list. See `DeliverableList`.
   */
  async function remove(id: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/sessions/${sessionId}/milestones`, {
        method: "DELETE", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error?.message ?? "Could not remove that part.");
        return;
      }
      setMilestones((prev) => prev.filter((m) => m.id !== id));
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  /**
   * ⚠️  NOT SHOWN AT ALL FOR A CLASS THAT CANNOT HAVE PARTS. Hiding only the
   *     buttons left a "Milestones" card telling a mentor to split a class
   *     they are not allowed to split — an invitation with no door, which is
   *     worse than silence. Same rule as the campaign accept form: a control
   *     that cannot succeed is not offered.
   *
   *     An existing timetable is the exception and still renders read-only.
   *     A class already sold in parts must not lose its own schedule because
   *     an operator switched the authoring flag off afterwards.
   */
  if (!enabled && milestones.length === 0) return null;

  return (
    // 9 Oct: a brand panel, the totals as its actions and the parts on a
    // white card.
    <SectionPanel
      tone="brand"
      icon={Layers}
      // "Parts", the word learners see (spec A2). The page had two panels
      // both titled "Milestones": this one, and the delivery marks above it.
      title="Parts"
      /* Read-only: the parts exist, authoring does not. Saying so beats a
         panel whose controls have silently vanished. */
      description={enabled
        ? "Split the class into priced parts so a learner can take only what they need. Change it any time; a price already quoted does not move."
        : "The parts of this class and their prices, as they were set."}
      actions={milestones.length > 0 ? (
        /* The totals as spaced chips, not a "·" run. */
        <p className="flex flex-wrap gap-1.5">
          <span className="chip-brand-solid">{milestones.length} parts</span>
          <span className="chip bg-card">{totalMinutes} minutes</span>
          <span className="chip bg-card tabular-nums">{rupees(totalPaise)} in total</span>
        </p>
      ) : undefined}
    >
    <div className="card p-5">
      <ul className="space-y-2">
        {milestones.length === 0 && (
          <li className="rounded-xl border border-border bg-muted p-3 text-sm text-muted-foreground">
            No parts yet. Learners pay the whole-class price until you add some.
          </li>
        )}
        {milestones.map((m, i) => (
          <li key={m.id} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
            <div className="flex min-w-0 items-center gap-3">
              {/* The part's number as a filled indigo step, the pool checklist's idiom. */}
              <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                {i + 1}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold">
                  <span className="sr-only">{i + 1}. </span>{m.title}
                </p>
                <p className="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
                  <span>{m.durationMinutes} minutes</span>
                  <span className="font-semibold tabular-nums text-foreground">{rupees(m.pricePaise)}</span>
                </p>
              </div>
            </div>
            {enabled && (
              <button
                type="button"
                onClick={() => void remove(m.id)}
                disabled={busy}
                aria-label={`Remove ${m.title}`}
                className="btn-ghost inline-flex shrink-0 items-center gap-1 text-xs"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden />
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>

      {enabled ? (
        <>
          {autoSplitEnabled && (
            <form onSubmit={autoSplit} className="mt-4 flex flex-wrap items-end gap-2 rounded-xl border border-border bg-muted p-3">
              <div>
                <label className="label" htmlFor="ms-split-parts">Split evenly into</label>
                <input id="ms-split-parts" className="input w-20" type="number" inputMode="numeric"
                  min={autoSplitMinParts} max={autoSplitMaxParts} value={splitParts} onChange={(e) => setSplitParts(e.target.value)} />
              </div>
              <p className="pb-2 text-sm text-muted-foreground">
                new parts, dividing {rupees(sessionPricePaise)} and {sessionDurationMinutes} minutes
                evenly. You can rename or reprice any of them after.
              </p>
              <button type="submit" className="btn-ghost ml-auto" disabled={busy}>
                {busy ? "Splitting…" : "Auto-split"}
              </button>
            </form>
          )}

          <form onSubmit={add} className="mt-4 grid gap-2 sm:grid-cols-[1fr_7rem_7rem_auto]">
            <div>
              <label className="label" htmlFor="ms-title">Part</label>
              <input id="ms-title" className="input" value={title} required minLength={3} maxLength={160}
                onChange={(e) => setTitle(e.target.value)} placeholder="Polity" />
            </div>
            <div>
              <label className="label" htmlFor="ms-price">Price (₹)</label>
              <input id="ms-price" className="input" value={rupeesIn} inputMode="decimal"
                onChange={(e) => setRupeesIn(e.target.value)} placeholder="300" />
            </div>
            <div>
              <label className="label" htmlFor="ms-minutes">Minutes</label>
              <input id="ms-minutes" className="input" value={minutes} inputMode="numeric" required
                onChange={(e) => setMinutes(e.target.value)} />
            </div>
            <div className="flex items-end">
              <button type="submit" className="btn-primary w-full sm:w-auto" disabled={busy || title.trim().length < 3}>
                {busy ? "Saving…" : "Add part"}
              </button>
            </div>
          </form>
        </>
      ) : (
        <p className="mt-4 rounded-xl border border-border bg-muted p-3 text-sm text-muted-foreground">
          The parts listed above are final for this class.
        </p>
      )}

      {error && (
        <p role="alert" className="mt-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm font-semibold text-destructive">
          {error}
        </p>
      )}
    </div>
    </SectionPanel>
  );
}
