"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHO CAN FIND THIS CLASS
 * ═══════════════════════════════════════════════════════════════════════
 *  The partner-facing half of migration 148. Three choices, and the copy has
 *  to be honest about which of them is a real boundary — because two of them
 *  are not.
 *
 *  ⚠️  "UNLISTED" MUST NOT BE DESCRIBED AS PRIVATE.
 *
 *      It keeps the class out of every browse, search, feed and sitemap, and
 *      anyone holding the link can still open it. Row-level security cannot
 *      tell a shared link apart from a crawler — a select is a select — so
 *      the honesty has to live in the label. A teacher who reads "private"
 *      and forwards the link into a public group has been misled by us, not
 *      by the feature.
 *
 *      `roster` is the one with a guarantee, enforced in the database, and
 *      the copy says so in those terms rather than in ours.
 *
 *  ⚠️  NARROWING DISAPPEARS ONCE SEATS ARE SOLD, and the reason is shown
 *      rather than the option being silently greyed out. A control that
 *      stops working without saying why reads as a bug.
 */
import { useState } from "react";
import type { SessionVisibility } from "@/lib/db";
import { terms } from "@/config/terminology";

const CHOICES: { value: SessionVisibility; label: string; detail: string }[] = [
  {
    value: "public",
    label: "Anyone can find it",
    detail: "Listed in discovery, search and recommendations. How every class works by default.",
  },
  {
    value: "unlisted",
    label: "Only people with the link",
    detail: "Kept out of discovery, search and search engines — but anyone you send the link to can open it, and so can anyone they forward it to.",
  },
  {
    value: "roster",
    label: "Only my group",
    detail: "Your cohort members and anyone already holding a seat. Nobody else can open it even with the link.",
  },
];

export default function VisibilityControl({
  sessionId,
  current,
  seatsSold,
}: {
  sessionId: string;
  current: SessionVisibility;
  /** Confirmed seats. Narrowing is refused past the first one. */
  seatsSold: number;
}) {
  const [value, setValue] = useState<SessionVisibility>(current);
  const [saved, setSaved] = useState<SessionVisibility>(current);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const rank: Record<SessionVisibility, number> = { public: 0, unlisted: 1, roster: 2 };
  const narrowing = rank[value] > rank[saved];
  const blocked = narrowing && seatsSold > 0;

  async function save() {
    setBusy(true); setMessage(""); setError("");
    try {
      const res = await fetch(`/api/sessions/${sessionId}/visibility`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ visibility: value }),
      });
      const json = await res.json();
      if (json.ok) {
        setSaved(value);
        setMessage(
          value === "public" ? "Anyone can find this class now."
          : value === "unlisted" ? "Removed from discovery. The link still works for anyone who has it."
          : `Only your ${terms.learnersLower} in this group can open it now.`
        );
      } else {
        setError(json.error?.message ?? "Could not change that.");
      }
    } catch {
      setError("Could not reach the server. Nothing has changed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card mt-6 p-5">
      <p className="eyebrow">Who can find this</p>
      <h2 className="mt-1 font-bold">Visibility</h2>

      <div className="mt-3 space-y-2">
        {CHOICES.map((choice) => (
          <label
            key={choice.value}
            className="flex cursor-pointer gap-3 rounded-xl border border-border p-3 has-[:checked]:border-foreground/40 has-[:checked]:bg-secondary"
          >
            <input
              type="radio"
              name="visibility"
              className="mt-1"
              value={choice.value}
              checked={value === choice.value}
              onChange={() => setValue(choice.value)}
            />
            <span>
              <span className="block text-sm font-bold">{choice.label}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{choice.detail}</span>
            </span>
          </label>
        ))}
      </div>

      {blocked && (
        /* Explained, not greyed out. See the note at the top of this file. */
        <p className="notice-warning mt-3 text-xs">
          {seatsSold} {seatsSold === 1 ? "person has" : "people have"} already taken a seat in this
          class while it was more open than that. They chose a class they could see, so restricting it
          now needs an admin, who will record why. Ask through support and it can be done for you.
        </p>
      )}

      <div className="mt-4 flex items-center gap-3">
        <button
          type="button"
          className="btn-primary text-sm"
          disabled={busy || blocked || value === saved}
          onClick={() => void save()}
        >
          {busy ? "Saving…" : value === saved ? "Saved" : "Save"}
        </button>
        {message && <p className="text-xs font-medium text-success">{message}</p>}
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>
    </section>
  );
}
