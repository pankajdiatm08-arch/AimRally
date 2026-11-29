"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import SheetSelect from "@/components/ui/SheetSelect";

/**
 * Create a cohort.
 *
 * ⚠️  THE TRACK LIST COMES FROM THE SERVER'S ENABLED VERTICALS. A dormant
 *     vertical is absent from the payload rather than disabled in the
 *     dropdown, so it cannot be selected here and the database refuses it
 *     anyway (`VERTICAL_DORMANT`). Two independent guards, in the right
 *     order: the UI cannot express it and the row cannot hold it.
 */
export default function NewCohort({
  institutionId,
  verticals,
}: {
  institutionId: string;
  verticals: { key: string; label: string }[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [verticalKey, setVerticalKey] = useState(verticals[0]?.key ?? "");
  const [description, setDescription] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function submit() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/cohorts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          institutionId,
          name: name.trim(),
          verticalKey,
          description: description.trim() || undefined,
          startsOn: startsOn || undefined,
        }),
      });
      const json = await res.json();
      if (json.ok) {
        setOpen(false);
        setName("");
        setDescription("");
        setStartsOn("");
        router.refresh();
      } else {
        setErr(json.error?.message ?? "Could not create it.");
      }
    } catch {
      setErr("Could not reach the server. Nothing was created.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div className="mt-4">
        <button className="btn-ghost text-sm" onClick={() => setOpen(true)}>
          Create a cohort
        </button>
      </div>
    );
  }

  const ready = name.trim().length >= 2 && verticalKey !== "";

  return (
    <div className="card mt-4 p-5">
      <h3 className="font-semibold">Create a cohort</h3>

      <label className="label mt-4" htmlFor="coh-name">Name</label>
      <input
        id="coh-name"
        className="input"
        value={name}
        maxLength={160}
        placeholder="2026 BPSC batch"
        onChange={(e) => setName(e.target.value)}
      />

      <label className="label mt-4" htmlFor="coh-vertical">Track</label>
      {/* A bottom sheet on a phone, the native select from 640px up (SheetSelect). */}
      <SheetSelect
        id="coh-vertical"
        label="Track"
        value={verticalKey}
        onValueChange={setVerticalKey}
        groups={[{ options: verticals.map((v) => ({ value: v.key, label: v.label })) }]}
      />
      <p className="mt-1 text-sm text-muted-foreground">
        Classes attached to this cohort have to be in the same track.
      </p>

      <label className="label mt-4" htmlFor="coh-desc">What it is (optional)</label>
      <textarea
        id="coh-desc"
        className="input min-h-20"
        value={description}
        maxLength={2000}
        onChange={(e) => setDescription(e.target.value)}
      />

      <label className="label mt-4" htmlFor="coh-starts">Starts on (optional)</label>
      <input
        id="coh-starts"
        type="date"
        className="input"
        value={startsOn}
        onChange={(e) => setStartsOn(e.target.value)}
      />

      <div className="mt-4 flex flex-wrap gap-2">
        <button className="btn-primary" onClick={() => void submit()} disabled={busy || !ready}>
          {busy ? "Creating…" : "Create it"}
        </button>
        <button className="btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
      </div>

      {err && <p role="alert" className="notice-error mt-3">{err}</p>}
    </div>
  );
}
