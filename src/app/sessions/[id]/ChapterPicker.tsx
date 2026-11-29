"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { rupees } from "@/lib/format/money";
import { partsDisclosure, reconcileParts } from "@/lib/sessions/partsPricing";
import type { SessionChapter } from "@/lib/db";
import FormError from "@/components/common/FormError";

/**
 * Join for one chapter, and pay for one chapter.
 *
 * ⚠️  THE TOTAL SHOWN HERE IS A PREVIEW, NOT THE PRICE. The server totals
 *     the chapter rows and returns the amount; this component sends chapter
 *     ids and nothing else. Two places computing one price is two places to
 *     disagree, and the one the learner reads would not be the one that
 *     charges them — so the confirmed amount comes back from the quote and
 *     replaces this.
 */
export default function ChapterPicker({
  sessionId,
  chapters,
  wholePricePaise,
  initialSelection,
  quotedAmountPaise,
  disclosePartsTotal,
}: {
  sessionId: string;
  chapters: SessionChapter[];
  wholePricePaise: number;
  initialSelection: string[];
  quotedAmountPaise: number | null;
  /**
   * Whether THIS component states how all the parts add up against the whole
   * price. False when the milestone timeline is on the page — it renders the
   * same sentence from the same helper, and the same fact twice on one screen
   * is two things to keep true.
   */
  disclosePartsTotal: boolean;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set(initialSelection));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [quote, setQuote] = useState<number | null>(quotedAmountPaise);

  const preview = useMemo(
    () =>
      chapters
        .filter((c) => selected.has(c.id))
        .reduce((sum, c) => sum + c.pricePaise, 0),
    [chapters, selected]
  );

  // Worth saying out loud: picking most of the chapters individually can
  // cost more than the whole thing, and a learner who discovers that after
  // paying is right to be annoyed. This one is about the CURRENT SELECTION,
  // which is why it is not `partsPricing` — that answers the class-level
  // question and does not change as boxes are ticked.
  const wholeIsCheaper = selected.size > 0 && preview >= wholePricePaise && wholePricePaise > 0;

  /* The class-level arithmetic, from the one helper both surfaces share. */
  const reconciliation = useMemo(
    () => reconcileParts(wholePricePaise, chapters.map((c) => c.pricePaise)),
    [wholePricePaise, chapters]
  );
  const disclosure = disclosePartsTotal ? partsDisclosure(reconciliation) : null;

  function toggle(id: string) {
    setQuote(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function getQuote() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/sessions/${sessionId}/chapters`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chapterIds: [...selected] }),
      });
      const json = await res.json();
      if (json.ok) {
        setQuote(json.data.amountPaise);
        router.refresh();
      } else {
        setErr(json.error?.message ?? "Could not price that selection.");
      }
    } catch {
      setErr("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card mt-6 p-5">
      <h2 className="font-bold">Take the whole thing, or just what you need</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Each chapter is priced on its own. Pick the ones you want.
      </p>

      <ul className="mt-4 space-y-2">
        {chapters.map((c) => (
          <li key={c.id}>
            <label
              className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${
                selected.has(c.id) ? "border-primary bg-primary/5" : "border-border"
              }`}
            >
              <input
                type="checkbox"
                className="mt-1"
                checked={selected.has(c.id)}
                onChange={() => toggle(c.id)}
              />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-semibold">{c.title}</span>
                  <span className="font-bold">
                    {c.pricePaise === 0 ? "Free" : rupees(c.pricePaise)}
                  </span>
                </span>
                {c.description && (
                  <span className="mt-0.5 block text-sm text-muted-foreground">{c.description}</span>
                )}
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {c.durationMinutes} minutes
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>

      <div className="mt-4 border-t border-border pt-4">
        <div className="flex items-baseline justify-between">
          <span className="text-sm text-muted-foreground">
            {selected.size} chapter{selected.size === 1 ? "" : "s"} selected
          </span>
          <span className="text-lg font-bold">
            {quote !== null ? rupees(quote) : rupees(preview)}
          </span>
        </div>

        {quote === null && selected.size > 0 && (
          <p className="mt-1 text-xs text-muted-foreground">
            Estimate. Confirm to get the exact amount you will be charged.
          </p>
        )}

        {disclosure && (
          <p className="mt-3 rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
            {disclosure}
          </p>
        )}

        {wholeIsCheaper && (
          <p className="mt-3 rounded-lg border border-urgent/30 bg-urgent/10 p-3 text-sm text-urgent">
            These {selected.size} chapter{selected.size === 1 ? "" : "s"} come to{" "}
            <strong>{rupees(preview)}</strong>, and the whole class is{" "}
            <strong>{rupees(wholePricePaise)}</strong>. Taking all of it costs no
            more and you keep the rest.
          </p>
        )}

        {quote !== null && (
          <p className="mt-3 rounded-lg border border-success/30 bg-success/10 p-3 text-sm text-success">
            <strong>{rupees(quote)}</strong> confirmed for {selected.size} chapter
            {selected.size === 1 ? "" : "s"}. This price is held for 48 hours.
          </p>
        )}

        <button
          className="btn-primary mt-4 w-full"
          onClick={() => void getQuote()}
          disabled={busy || selected.size === 0}
        >
          {busy
            ? "Pricing…"
            : quote !== null
              ? "Update my selection"
              : "Confirm these chapters"}
        </button>

        {err && <FormError className="mt-3">{err}</FormError>}
      </div>
    </section>
  );
}
