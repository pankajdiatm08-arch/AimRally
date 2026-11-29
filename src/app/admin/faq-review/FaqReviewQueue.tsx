"use client";

import { useState } from "react";
import Link from "next/link";
import { terms } from "@/config/terminology";
import type { FaqEntryForReview } from "@/lib/db/types";
import { faqAuthorLabel } from "@/lib/faq/rules";

export default function FaqReviewQueue({ initial }: { initial: FaqEntryForReview[] }) {
  const [entries, setEntries] = useState(initial);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function decide(entryId: string, decision: "publish" | "hide") {
    setBusy(entryId);
    setError(null);
    try {
      const res = await fetch("/api/admin/faq-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entryId,
          decision,
          ...(decision === "hide" ? { reason: (reasons[entryId] ?? "").trim() } : {}),
        }),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error?.message ?? "Could not record that decision.");
        return;
      }
      if (json.data?.entries) setEntries(json.data.entries as FaqEntryForReview[]);
    } catch {
      setError("Could not reach the server. Nothing was recorded — try again.");
    } finally {
      setBusy(null);
    }
  }

  if (entries.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border p-6 text-sm text-muted-foreground">
        Nothing waiting. Answers arrive here when they mention a guaranteed outcome or trip
        the off-platform contact scan.
      </p>
    );
  }

  return (
    <>
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm font-semibold text-destructive"
        >
          {error}
        </p>
      )}
      <ul className="space-y-4">
        {entries.map((entry) => {
          const href = entry.campaignId
            ? `/campaigns/${entry.campaignId}`
            : `/sessions/${entry.sessionId}`;
          const reason = (reasons[entry.id] ?? "").trim();
          return (
            <li key={entry.id} className="card p-5">
              <p className="eyebrow">
                {entry.campaignId ? "Pool" : "Class"} ·{" "}
                {faqAuthorLabel(entry.authorRole, terms.partner)}
              </p>
              <Link href={href} className="mt-1 inline-block font-bold underline hover:text-primary">
                {entry.parentTitle ?? "Open it"}
              </Link>

              <h3 className="mt-3 font-bold leading-snug">{entry.question}</h3>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
                {entry.answer}
              </p>

              {entry.reviewReason && (
                <p className="mt-3 rounded-xl border border-border bg-muted/40 p-3 text-xs">
                  <strong>Why it is here:</strong> {entry.reviewReason}
                </p>
              )}

              <div className="mt-4 grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-end">
                <div>
                  <label className="label" htmlFor={`reason-${entry.id}`}>
                    Reason (required to withhold)
                  </label>
                  <input
                    id={`reason-${entry.id}`}
                    className="input"
                    maxLength={300}
                    value={reasons[entry.id] ?? ""}
                    onChange={(e) =>
                      setReasons((r) => ({ ...r, [entry.id]: e.target.value }))
                    }
                    placeholder="Promises a result nobody can promise."
                  />
                </div>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={busy === entry.id}
                  onClick={() => void decide(entry.id, "publish")}
                >
                  Publish
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy === entry.id || reason.length < 3}
                  onClick={() => void decide(entry.id, "hide")}
                >
                  Withhold
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
