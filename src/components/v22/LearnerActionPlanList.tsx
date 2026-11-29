"use client";

import { useState } from "react";
import Link from "next/link";
import type { LearnerActionItem } from "@/lib/db";

export default function LearnerActionPlanList({ initialItems, editable }: { initialItems: LearnerActionItem[]; editable: boolean }) {
  const [items, setItems] = useState(initialItems);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function toggle(item: LearnerActionItem) {
    if (!editable) return;
    setBusy(item.id);
    setError("");
    try {
      const res = await fetch(`/api/sessions/${item.sessionId}/action-plan`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId: item.id, completed: !item.completedAt }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not update this action.");
      const completedAt = json.data.completed ? new Date().toISOString() : null;
      setItems((current) => current.map((row) => row.id === item.id ? { ...row, completedAt } : row));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  if (items.length === 0) return null;
  const done = items.filter((item) => item.completedAt).length;
  return (
    <section className="mt-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Action plan</p>
          <h2 className="mt-1 text-lg font-bold">Carry the session into practice</h2>
          <p className="mt-1 text-sm text-muted-foreground">{done} of {items.length} complete. Assigned steps stay attached to the class that created them.</p>
        </div>
        {!editable && <span className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">Updates paused</span>}
      </div>
      <ul className="mt-3 space-y-3">
        {items.map((item) => (
          <li key={item.id} className="card p-4">
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                className="mt-1"
                checked={Boolean(item.completedAt)}
                disabled={!editable || busy === item.id}
                onChange={() => void toggle(item)}
              />
              <span className="min-w-0 flex-1 text-sm">
                <strong className={item.completedAt ? "line-through opacity-70" : ""}>{item.title}</strong>
                {item.note && <span className="mt-1 block text-muted-foreground">{item.note}</span>}
                {/* Spaced items, not a "·" run (9 Oct capture review). */}
                <span className="mt-2 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                  <span>From {item.assignedByName}</span>
                  {item.dueAt ? <span>Due {new Date(item.dueAt).toLocaleString("en-IN")}</span> : null}
                  <Link href={`/sessions/${item.sessionId}`} className="underline hover:text-primary">{item.sessionTitle}</Link>
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
    </section>
  );
}
