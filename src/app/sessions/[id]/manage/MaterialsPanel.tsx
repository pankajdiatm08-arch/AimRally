"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { Milestone, SessionMaterial } from "@/lib/db";
import OfflineMaterialButton from "@/components/platform/OfflineMaterialButton";
import SessionTime from "@/components/common/SessionTime";
import SheetSelect from "@/components/ui/SheetSelect";
import FileInput from "@/components/ui/FileInput";
import { MATERIAL_STATE_LABEL, materialDueBy, materialState, type MaterialState } from "@/lib/sessions/materialState";

/** Colour by meaning: only an OVERDUE promise warns (9 Oct review). */
const STATE_CHIP: Record<MaterialState, string> = {
  added: "border-success/30 bg-success/10 text-success",
  delivered: "border-success/30 bg-success/10 text-success",
  before_class: "border-border bg-muted text-foreground",
  coming: "border-border bg-muted text-foreground",
  overdue: "border-urgent/40 bg-card text-urgent",
  outstanding: "border-border bg-muted text-foreground",
};

/**
 * F3 — materials against declared milestones.
 *
 * ⚠️  A PROMISE WITH NO FILE IS VISIBLE TO BOTH SIDES, AND WARNS ONLY WHEN
 *     IT IS LATE. The visibility is the point — "you said you would send
 *     written feedback and there is no file" is the basis of a dispute weeks
 *     later — but a warning before anything is due made a partner look as if
 *     they were failing to deliver parts nobody had taught yet.
 *
 * ⚠️  TIMED BY ITS OWN PART WHEN IT HAS ONE (258, 9 Oct). A promise linked
 *     to a part (`chapterId`) is due after THAT part ends; only an unlinked
 *     promise is timed by the whole class. Timing a Part 1 promise by the end
 *     of a 12-week class would keep it "coming" for three months.
 */
export default function MaterialsPanel({
  sessionId,
  milestones,
  materials,
  outstandingIds,
  isMentor,
  offlineEnabled = false,
  offlineOwnerId = null,
  startsAt = null,
  endsAt = null,
  timezone = null,
  nowIso = null,
  parts = [],
}: {
  sessionId: string;
  milestones: Milestone[];
  materials: SessionMaterial[];
  outstandingIds: string[];
  isMentor: boolean;
  offlineEnabled?: boolean;
  offlineOwnerId?: string | null;
  /** The class's start and end (all parts), so a missing file warns only once it is overdue. */
  startsAt?: string | null;
  endsAt?: string | null;
  timezone?: string | null;
  /** The server's clock, so the first client render matches the HTML. */
  nowIso?: string | null;
  /** Each part's window (`session_chapter_plan`), for promises linked to a part. */
  parts?: { id: string; startsAt: string; endsAt: string }[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [title, setTitle] = useState("");
  const [against, setAgainst] = useState("");
  const [file, setFile] = useState<File | null>(null);

  const outstanding = new Set(outstandingIds);
  // The server's instant for the first render (no hydration mismatch); the
  // browser's clock is only used when the caller passed none.
  const [now] = useState(() => (nowIso ? Date.parse(nowIso) : Date.now()));
  const partById = new Map(parts.map((p) => [p.id, p]));
  // The promise's own part when it is linked to one, else the whole class.
  const windowOf = (m: Milestone) => {
    const part = m.chapterId ? partById.get(m.chapterId) : undefined;
    return part ? { startsAt: part.startsAt, endsAt: part.endsAt, perPart: true } : { startsAt, endsAt, perPart: false };
  };
  const forMilestone = (id: string) => materials.filter((m) => m.deliverableId === id);
  const general = materials.filter((m) => m.deliverableId === null);

  async function upload() {
    if (!file) return;
    setBusy(true);
    setErr("");

    try {
      // Two steps on purpose: bytes go through the storage seam, and only a
      // PATH reaches the database (rule 9).
      const body = new FormData();
      body.set("file", file);
      body.set("sessionId", sessionId);

      const up = await fetch("/api/sessions/materials/upload", { method: "POST", body });
      const upJson = await up.json();
      if (!upJson.ok) {
        setErr(upJson.error?.message ?? "Could not upload that file.");
        return;
      }

      const res = await fetch(`/api/sessions/${sessionId}/materials`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim() || file.name,
          storagePath: upJson.data.storagePath,
          deliverableId: against || null,
          contentType: file.type || null,
          sizeBytes: file.size,
        }),
      });
      const json = await res.json();
      if (json.ok) {
        setTitle("");
        setAgainst("");
        setFile(null);
        router.refresh();
      } else {
        setErr(json.error?.message ?? "Could not attach that.");
      }
    } catch {
      setErr("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  async function download(materialId: string) {
    try {
      const res = await fetch(`/api/sessions/${sessionId}/materials?materialId=${materialId}`);
      const json = await res.json();
      // Fetched on demand and never rendered into the page source: a signed
      // URL in HTML outlives its own expiry in caches and history.
      if (json.ok && json.data.url) window.open(json.data.url, "_blank", "noopener");
      else setErr(json.error?.message ?? "That file is not available to you.");
    } catch {
      setErr("Could not reach the server.");
    }
  }

  return (
    <section className="card p-5">
      <h2 className="font-bold">Materials</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        What was promised for each part, and the files once they are shared.
      </p>

      {milestones.length === 0 && general.length === 0 && (
        <p className="mt-3 text-sm text-muted-foreground">
          Nothing was promised for this class, and nothing has been shared yet.
        </p>
      )}

      {milestones.length > 0 && (
        <ul className="mt-4 space-y-3">
          {milestones.map((m) => {
            const files = forMilestone(m.id);
            const isOutstanding = outstanding.has(m.id);
            const win = windowOf(m);
            const state = materialState({ hasFiles: !isOutstanding, delivered: Boolean(m.completedAt), startsAt: win.startsAt, endsAt: win.endsAt, now });
            const dueBy = materialDueBy(win.endsAt);
            const late = state === "overdue";

            return (
              <li
                key={m.id}
                data-material-state={state}
                className={`rounded-lg border p-4 ${late ? "border-urgent/30 bg-urgent/10" : "border-border bg-card"}`}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-semibold">{m.label}</p>
                  {/* Sentence case in a chip, coloured by meaning — only late warns. */}
                  <span className={`chip ${STATE_CHIP[state]}`}>
                    {state === "added"
                      ? `${MATERIAL_STATE_LABEL.added}, ${files.length} file${files.length === 1 ? "" : "s"}`
                      : state === "before_class" && win.perPart
                        ? "After this part runs"
                        : MATERIAL_STATE_LABEL[state]}
                  </span>
                </div>

                {state === "coming" && dueBy && timezone && (
                  <p className="mt-1 text-sm text-muted-foreground">
                    Due by <SessionTime utc={dueBy} canonicalTz={timezone} />
                  </p>
                )}

                {/* Delivered with nothing attached is NOT a problem — a file is
                    never required (owner, 9 Oct). Said plainly, never warned. */}
                {state === "delivered" && (
                  <p className="mt-1 text-sm text-muted-foreground">Delivered in class. No file was shared for this one.</p>
                )}

                {files.length > 0 && (
                  <ul className="mt-2 space-y-1 text-sm">
                    {files.map((f) => (
                      <li key={f.id}>
                        <button className="font-semibold text-primary underline underline-offset-4 hover:no-underline" onClick={() => void download(f.id)}>
                          {f.title}
                        </button>
                        {f.sizeBytes && (
                          <span className="text-xs text-muted-foreground">
                            {" "}({Math.ceil(f.sizeBytes / 1024)} KB)
                          </span>
                        )}
                        {offlineEnabled && offlineOwnerId && !isMentor && (
                          <OfflineMaterialButton ownerId={offlineOwnerId} sessionId={sessionId} materialId={f.id} title={f.title} contentType={f.contentType} />
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {general.length > 0 && (
        <div className="mt-4">
          <h3 className="text-sm font-bold">Other files</h3>
          <ul className="mt-1 space-y-1 text-sm">
            {general.map((f) => (
              <li key={f.id}>
                <button className="font-semibold text-primary underline underline-offset-4 hover:no-underline" onClick={() => void download(f.id)}>
                  {f.title}
                </button>
                {offlineEnabled && offlineOwnerId && !isMentor && (
                  <OfflineMaterialButton ownerId={offlineOwnerId} sessionId={sessionId} materialId={f.id} title={f.title} contentType={f.contentType} />
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {isMentor && (
        <div className="mt-5 border-t border-border pt-4">
          <h3 className="font-semibold">Add a file</h3>

          <div className="mt-2">
            <label className="label" htmlFor="mat-file">File</label>
            <FileInput id="mat-file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </div>

          <div className="mt-2">
            <label className="label" htmlFor="mat-title">Title (optional)</label>
            <input
              id="mat-title"
              className="input"
              value={title}
              placeholder="Marked answer — question 3"
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          {milestones.length > 0 && (
            <div className="mt-2">
              <label className="label" htmlFor="mat-against">For which part?</label>
              <SheetSelect
                id="mat-against"
                label="For which part?"
                value={against}
                onValueChange={setAgainst}
                groups={[{ options: [{ value: "", label: "Not tied to one" }, ...milestones.map((m) => ({ value: m.id, label: m.label }))] }]}
              />
              <p className="mt-1 text-sm text-muted-foreground">
                A file attached to a part shows as that part&rsquo;s material.
              </p>
            </div>
          )}

          <button className="btn-primary mt-3" onClick={() => void upload()} disabled={busy || !file}>
            {busy ? "Uploading…" : "Attach"}
          </button>
        </div>
      )}

      {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}
    </section>
  );
}
