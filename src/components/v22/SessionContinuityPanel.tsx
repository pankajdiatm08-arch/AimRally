"use client";

import { useCallback, useEffect, useState } from "react";
import type { SessionActionItem, SessionScratchpad } from "@/lib/db";

export default function SessionContinuityPanel({
  sessionId,
  isMentor,
  scratchpadEnabled,
  actionPlansEnabled,
}: {
  sessionId: string;
  isMentor: boolean;
  scratchpadEnabled: boolean;
  actionPlansEnabled: boolean;
}) {
  const [scratch, setScratch] = useState<SessionScratchpad | null>(null);
  const [draft, setDraft] = useState("");
  const [items, setItems] = useState<SessionActionItem[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      if (scratchpadEnabled) {
        const response = await fetch(`/api/sessions/${sessionId}/scratchpad`);
        const json = await response.json();
        if (json.ok) {
          setScratch(json.data.scratchpad);
          setDraft(json.data.scratchpad.body);
        }
      }
      if (actionPlansEnabled) {
        const response = await fetch(`/api/sessions/${sessionId}/action-plan`);
        const json = await response.json();
        if (json.ok) setItems(json.data.items);
      }
    } catch {
      // The live room stays usable if an optional continuity panel fails.
    }
  }, [sessionId, scratchpadEnabled, actionPlansEnabled]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function saveScratch() {
    if (!scratch) return;
    setBusy("scratch");
    setError("");
    try {
      const response = await fetch(`/api/sessions/${sessionId}/scratchpad`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: draft, expectedVersion: scratch.version }),
      });
      const json = await response.json();
      if (!json.ok) {
        if (json.error?.code === "VERSION_CONFLICT") {
          await refresh();
          throw new Error("Someone saved a newer note first. The latest version is shown; add your change again.");
        }
        throw new Error(json.error?.message ?? "Could not save notes.");
      }
      setScratch(json.data.scratchpad);
      setDraft(json.data.scratchpad.body);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not reach the server.");
    } finally {
      setBusy("");
    }
  }

  async function assign(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Held before the await: `event.currentTarget` is null once the handler
    // yields, so resetting through it after the fetch threw on success.
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    setBusy("task");
    setError("");
    try {
      const due = String(form.get("due") ?? "");
      const response = await fetch(`/api/sessions/${sessionId}/action-plan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          learnerId: null,
          title: String(form.get("title") ?? ""),
          note: String(form.get("note") ?? "") || null,
          dueAt: due ? new Date(due).toISOString() : null,
        }),
      });
      const json = await response.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not assign that action.");
      formEl.reset();
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not reach the server.");
    } finally {
      setBusy("");
    }
  }

  async function toggle(item: SessionActionItem) {
    setBusy(item.id);
    setError("");
    try {
      const response = await fetch(`/api/sessions/${sessionId}/action-plan`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId: item.id, completed: !item.completedAt }),
      });
      const json = await response.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not update the action.");
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not reach the server.");
    } finally {
      setBusy("");
    }
  }

  if (!scratchpadEnabled && !actionPlansEnabled) return null;

  return (
    <section className="card mt-5 p-5">
      <p className="eyebrow">Session workspace</p>
      <h2 className="mt-1 font-bold">Notes and next steps</h2>

      {scratchpadEnabled && scratch && (
        <div className="mt-4">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="session-scratchpad" className="text-sm font-bold">Shared scratchpad</label>
            <span className="text-xs text-muted-foreground">v{scratch.version}</span>
          </div>
          <textarea
            id="session-scratchpad"
            className="input mt-2 min-h-36 font-mono text-sm"
            maxLength={12000}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            readOnly={!scratch.editable}
          />
          <div className="mt-2 flex items-center gap-3">
            {scratch.editable && (
              <button type="button" className="btn-ghost text-sm" disabled={busy === "scratch" || draft === scratch.body} onClick={() => void saveScratch()}>
                {busy === "scratch" ? "Saving..." : "Save shared notes"}
              </button>
            )}
            <span className="text-xs text-muted-foreground">Versioned to prevent silent overwrites.</span>
          </div>
        </div>
      )}

      {actionPlansEnabled && (
        <div className="mt-5 border-t border-border pt-4">
          <h3 className="text-sm font-bold">Action plan</h3>
          {isMentor && (
            <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={assign}>
              <div>
                <label className="label" htmlFor="action-plan-title">Action for enrolled learners</label>
                <input id="action-plan-title" className="input" name="title" required minLength={3} maxLength={220} placeholder="e.g. Solve 20 geometry PYQs" />
              </div>
              <div>
                <label className="label" htmlFor="action-plan-due">Due date and time (optional)</label>
                <input id="action-plan-due" className="input" name="due" type="datetime-local" />
              </div>
              <div className="sm:col-span-2">
                <label className="label" htmlFor="action-plan-note">Expected outcome (optional)</label>
                <textarea id="action-plan-note" className="input" name="note" maxLength={1200} placeholder="Add context, a resource, or what good completion looks like" />
              </div>
              <button className="btn-primary w-fit text-sm" disabled={busy === "task"}>{busy === "task" ? "Assigning..." : "Assign to enabled learners"}</button>
            </form>
          )}

          {items.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">No action items yet.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {items.map((item) => (
                <li key={item.id} className="rounded-xl border border-border p-3">
                  <label className="flex gap-3 text-sm">
                    <input
                      type="checkbox"
                      aria-label={`Mark ${item.title} complete`}
                      checked={Boolean(item.completedAt)}
                      disabled={isMentor || busy === item.id}
                      onChange={() => void toggle(item)}
                    />
                    <span>
                      <strong>{item.title}</strong>
                      {isMentor && <span className="ml-2 text-xs text-muted-foreground">for {item.learnerName}</span>}
                      {item.note && <span className="mt-1 block text-muted-foreground">{item.note}</span>}
                      {item.dueAt && <span className="mt-1 block text-xs text-muted-foreground">Due {new Date(item.dueAt).toLocaleString("en-IN")}</span>}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {error && <p role="alert" className="mt-3 text-xs text-destructive">{error}</p>}
    </section>
  );
}
