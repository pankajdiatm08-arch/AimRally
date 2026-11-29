"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  EDITING A COHORT
 * ═══════════════════════════════════════════════════════════════════════
 *  A cohort could be created, filled, and have classes attached and
 *  detached — but never renamed or closed. `cohorts` has carried `name`,
 *  `description`, dates and a draft/active/archived `status` since 037 and
 *  nothing ever wrote to them after the insert.
 *
 *  ⚠️  CLOSED, NOT DELETED, AND THE COPY SAYS WHICH. A cohort holds a roster
 *      and an attendance history somebody may later need to prove. The
 *      archive option says what it keeps, because an administrator reaching
 *      for "close" is usually half-expecting "delete" and needs to know it
 *      is not that.
 *
 *  ⚠️  THE TRACK IS NOT EDITABLE AND ITS ABSENCE IS EXPLAINED. Silently
 *      omitting the one field somebody came to change reads as a bug; a
 *      sentence saying a new track means a new cohort does not.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import SheetSelect from "@/components/ui/SheetSelect";

type Status = "draft" | "active" | "archived";

const STATUS_COPY: Record<Status, string> = {
  draft: "Being set up — members can be added, but it is not running yet.",
  active: "Running now.",
  archived: "Finished. Kept in full, with its roster and class history, and out of the way.",
};

export default function EditCohort({
  cohortId,
  current,
  verticalLabel = null,
}: {
  cohortId: string;
  /** The track's display name, resolved on the server; the key is a database identifier. */
  verticalLabel?: string | null;
  current: {
    name: string;
    description: string | null;
    startsOn: string | null;
    endsOn: string | null;
    status: Status;
    verticalKey: string | null;
  };
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(current.name);
  const [description, setDescription] = useState(current.description ?? "");
  const [startsOn, setStartsOn] = useState(current.startsOn ?? "");
  const [endsOn, setEndsOn] = useState(current.endsOn ?? "");
  const [status, setStatus] = useState<Status>(current.status);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  // Checked here only to avoid a round trip that would fail; the function
  // refuses it too.
  const datesBackwards = Boolean(startsOn && endsOn && endsOn < startsOn);

  async function save() {
    setBusy(true); setError(""); setSaved(false);
    try {
      const res = await fetch(`/api/cohorts/${cohortId}/details`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          // Empty string CLEARS the description; the server distinguishes it
          // from "leave alone", so a description typed by mistake can go.
          description: description.trim(),
          startsOn: startsOn || null,
          endsOn: endsOn || null,
          status,
        }),
      });
      const json = await res.json();
      if (json.ok) {
        setSaved(true);
        setOpen(false);
        router.refresh();
      } else {
        setError(json.error?.message ?? "Could not save that.");
      }
    } catch {
      setError("Could not reach the server. Nothing has changed.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div className="flex items-center gap-3">
        <button type="button" className="btn-ghost text-sm" onClick={() => setOpen(true)}>
          Edit this cohort
        </button>
        {saved && <span className="text-xs font-medium text-success">Saved.</span>}
      </div>
    );
  }

  return (
    <SectionPanel tone="brand" icon={Pencil} title="Edit this cohort" description="Rename it, change its dates, or mark it as finished.">
    <div className="card p-5">
      <div className="space-y-4">
        <div>
          <label className="label" htmlFor="cohort-name">Name</label>
          <input
            id="cohort-name" className="input" value={name} maxLength={120}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        <div>
          <label className="label" htmlFor="cohort-description">Description</label>
          <textarea
            id="cohort-description" className="input min-h-20" value={description} maxLength={2000}
            onChange={(e) => setDescription(e.target.value)}
          />
          <p className="mt-1 text-xs text-muted-foreground">Leave it empty to remove it.</p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="cohort-starts">Starts</label>
            <input
              id="cohort-starts" type="date" className="input" value={startsOn}
              onChange={(e) => setStartsOn(e.target.value)}
            />
          </div>
          <div>
            <label className="label" htmlFor="cohort-ends">Ends</label>
            <input
              id="cohort-ends" type="date" className="input" value={endsOn}
              onChange={(e) => setEndsOn(e.target.value)}
            />
          </div>
        </div>
        {datesBackwards && (
          <p role="alert" className="text-xs text-destructive">
            The end date is before the start date.
          </p>
        )}

        <div>
          <label className="label" htmlFor="cohort-status">Status</label>
          {/* A bottom sheet on a phone, the native select from 640px up (SheetSelect). */}
          <SheetSelect
            id="cohort-status" label="Status" value={status}
            onValueChange={(next) => setStatus(next as Status)}
            groups={[{ options: [
              { value: "draft", label: "Being set up" },
              { value: "active", label: "Running" },
              { value: "archived", label: "Finished" },
            ] }]}
          />
          <p className="mt-1 text-xs text-muted-foreground">{STATUS_COPY[status]}</p>
        </div>

        {current.verticalKey && (
          /* Explained rather than silently missing — see the note at the top. */
          <p className="text-xs text-muted-foreground">
            This cohort studies{" "}
            <span className="font-semibold text-foreground">{verticalLabel ?? current.verticalKey.replace(/_/g, " ").toUpperCase()}</span>. For a
            different subject, set up a new cohort.
          </p>
        )}
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          type="button" className="btn-primary text-sm"
          disabled={busy || datesBackwards || name.trim().length < 2}
          onClick={() => void save()}
        >
          {busy ? "Saving…" : "Save changes"}
        </button>
        <button type="button" className="btn-ghost text-sm" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </button>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>
    </div>
    </SectionPanel>
  );
}
