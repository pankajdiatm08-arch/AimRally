"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  STAFF SETTING VISIBILITY ON SOMEBODY ELSE'S CLASS, SERIES OR POOL
 * ═══════════════════════════════════════════════════════════════════════
 *  `/api/admin/visibility` existed with nothing calling it. An API with no
 *  screen is not a shipped feature — it is a thing only somebody holding a
 *  terminal can do, which for a support request means it may as well not
 *  exist.
 *
 *  This is the route people take when they cannot do it themselves:
 *
 *    · narrowing a class that already has paid seats, which the partner's
 *      own control refuses on purpose
 *    · hiding a pool somebody has complained about — a learner cannot set a
 *      pool's visibility at all, because a pool is discoverable BY DESIGN
 *      and that visibility is what attracts a partner
 *    · a whole series at once, whose sittings follow the definition
 *
 *  ⚠️  THE REASON IS THE POINT, NOT PAPERWORK. This overrides somebody's
 *      decision about their own class, and the reason is what they are told
 *      when they ask why. Ten characters minimum, checked here and again in
 *      the function — "spam" is not an account of anything.
 *
 *  ⚠️  NOT GATED BY `enableSessionVisibility`. That flag governs whether
 *      PARTNERS get the choice. Staff acting on a complaint must not be
 *      blocked because somebody switched the partner-facing control off —
 *      that is exactly when they most need to act.
 */
import { useState } from "react";

type EntityType = "session" | "series" | "campaign";
type Visibility = "public" | "unlisted" | "roster";

const NOUN: Record<EntityType, string> = {
  session: "class",
  series: "series",
  campaign: "pool",
};

const CHOICES: { value: Visibility; label: string; detail: string }[] = [
  { value: "public", label: "Anyone can find it", detail: "Listed in discovery, search and recommendations." },
  { value: "unlisted", label: "Only people with the link", detail: "Out of every listing and out of search engines — but the link still opens it for anyone who has it." },
  { value: "roster", label: "Only its group", detail: "Cohort members and anyone already holding a seat. Nobody else can open it at all." },
];

const MIN_REASON = 10;

export default function AdminVisibilityControl({
  entityType,
  entityId,
  current,
  seatsSold = 0,
}: {
  entityType: EntityType;
  entityId: string;
  current: Visibility;
  /** Only meaningful for a class. Shown so staff know what they are overriding. */
  seatsSold?: number;
}) {
  const [value, setValue] = useState<Visibility>(current);
  const [saved, setSaved] = useState<Visibility>(current);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const rank: Record<Visibility, number> = { public: 0, unlisted: 1, roster: 2 };
  const narrowing = rank[value] > rank[saved];
  const reasonShort = reason.trim().length < MIN_REASON;

  async function save() {
    setBusy(true); setMessage(""); setError("");
    try {
      const res = await fetch("/api/admin/visibility", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entityType, entityId, visibility: value, reason: reason.trim() }),
      });
      const json = await res.json();
      if (json.ok) {
        setSaved(value);
        setReason("");
        setMessage(`Applied to ${json.data?.appliedTo ?? `this ${NOUN[entityType]}`}.`);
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
    <section className="card border-primary/40 p-5">
      <p className="eyebrow">Staff control</p>
      <h2 className="mt-1 font-bold">Who can find this {NOUN[entityType]}</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Changing this overrides what the {entityType === "campaign" ? "group" : "partner"} chose.
        They can be told the reason you give.
      </p>

      <div className="mt-4 space-y-2">
        {CHOICES.map((choice) => (
          <label
            key={choice.value}
            className="flex cursor-pointer gap-3 rounded-xl border border-border p-3 has-[:checked]:border-foreground/40 has-[:checked]:bg-secondary"
          >
            <input
              type="radio" name={`admin-visibility-${entityId}`} className="mt-1"
              value={choice.value} checked={value === choice.value}
              onChange={() => setValue(choice.value)}
            />
            <span>
              <span className="block text-sm font-bold">{choice.label}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{choice.detail}</span>
            </span>
          </label>
        ))}
      </div>

      {narrowing && seatsSold > 0 && (
        /* Said out loud because it is the whole reason staff are doing this
           rather than the partner: those people chose a class they could see. */
        <p className="notice-warning mt-3 text-xs">
          {seatsSold} {seatsSold === 1 ? "person holds" : "people hold"} a paid seat in this class
          and chose it while it was more open than that. Restricting it now is allowed for staff,
          and your reason is what they are told.
        </p>
      )}

      {entityType === "series" && (
        <p className="notice-warning mt-3 text-xs">
          This applies to the series and every one of its sittings, including ones already
          scheduled.
        </p>
      )}

      <div className="mt-4">
        <label className="label" htmlFor={`visibility-reason-${entityId}`}>
          Why (recorded, and shown to them if they ask)
        </label>
        <input
          id={`visibility-reason-${entityId}`}
          className="input"
          value={reason}
          maxLength={500}
          placeholder="Example: college asked for the batch to be private"
          onChange={(e) => setReason(e.target.value)}
        />
        {reason.length > 0 && reasonShort && (
          <p className="mt-1 text-xs text-muted-foreground">
            At least {MIN_REASON} characters — enough to make sense to whoever reads it later.
          </p>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn-primary text-sm"
          disabled={busy || reasonShort || value === saved}
          onClick={() => void save()}
        >
          {busy ? "Applying…" : "Apply"}
        </button>
        {message && <p className="text-xs font-medium text-success">{message}</p>}
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>
    </section>
  );
}
