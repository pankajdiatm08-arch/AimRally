"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHO RUNS THIS BATCH
 * ═══════════════════════════════════════════════════════════════════════
 *  The screen for migration 154. Until then `can_admin_cohort` meant "any
 *  admin of the owning institution", so a college with twenty batches and
 *  twenty coordinators gave all twenty the run of all twenty — including
 *  removing learners from batches they had nothing to do with, and (after
 *  153) renaming or archiving them.
 *
 *  ⚠️  OWNERS ARE NOT LISTED, AND THE COPY SAYS WHY. They administer every
 *      batch without an assignment, so an empty list does not mean "nobody
 *      can run this" — it means "only the owners can". Left unexplained,
 *      an owner would read the empty state as a fault and start assigning
 *      themselves.
 *
 *  ⚠️  ONLY OWNERS SEE THE CONTROLS. An assigned coordinator reads the list
 *      — useful, they can see who else is on their batch — but the form is
 *      absent for them, because the server refuses it. Rendering a form that
 *      can only fail is worse than not rendering it.
 */
import { useCallback, useEffect, useState } from "react";
import { UserCheck } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";

type Admin = { userId: string; fullName: string | null; assignedAt: string | null };

export default function CohortAdmins({
  cohortId,
  isOwner,
}: {
  cohortId: string;
  /** Only an owner may assign or remove. Everyone else reads. */
  isOwner: boolean;
}) {
  const [admins, setAdmins] = useState<Admin[] | null>(null);
  const [userId, setUserId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  // useCallback rather than an eslint-disable: the rule is right that a
  // plain function is a new value every render, and silencing it would leave
  // the next person to wonder whether the omission was deliberate.
  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/cohorts/${cohortId}/admins`);
      const json = await res.json();
      setAdmins(json.ok ? json.data.admins : []);
    } catch {
      // An empty list rather than a spinner forever. The panel's own copy
      // explains that empty means "owners only".
      setAdmins([]);
    }
  }, [cohortId]);

  useEffect(() => { void load(); }, [load]);

  async function mutate(method: "POST" | "DELETE", id: string) {
    setBusy(true); setError(""); setMessage("");
    try {
      const res = await fetch(`/api/cohorts/${cohortId}/admins`, {
        method,
        headers: { "Content-Type": "application/json" },
        // Removal is by the listed admin's id; adding is by the username the
        // owner typed (an id still works, for anything that already sends one).
        body: JSON.stringify(
          method === "POST" && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
            ? { username: id.replace(/^@/, "") }
            : { userId: id },
        ),
      });
      const json = await res.json();
      if (json.ok) {
        setUserId("");
        setMessage(method === "POST" ? "They can now run this batch." : "Removed from this batch.");
        await load();
      } else {
        setError(json.error?.message ?? "Could not do that.");
      }
    } catch {
      setError("Could not reach the server. Nothing has changed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <SectionPanel
      tone="brand"
      icon={UserCheck}
      title="Who runs this batch"
      description="Staff listed here manage its roster, classes and details. Institution owners run every batch and are not listed."
    >
    <div className="card p-5">
      {admins === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : admins.length === 0 ? (
        <p className="text-sm text-foreground">
          Nobody is assigned, so only the institution&rsquo;s owners can run it.
        </p>
      ) : (
        <ul className="space-y-2">
          {admins.map((a) => (
            <li key={a.userId} className="flex items-center justify-between gap-3 rounded-xl border border-border p-3">
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{a.fullName ?? "Staff member"}</span>
                {a.assignedAt && (
                  <span className="block text-xs text-muted-foreground">
                    since {new Date(a.assignedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}
                  </span>
                )}
              </span>
              {isOwner && (
                <button
                  type="button" className="btn-ghost text-sm" disabled={busy}
                  onClick={() => void mutate("DELETE", a.userId)}
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {isOwner && (
        <div className="mt-4 border-t border-border pt-4">
          <label className="label" htmlFor="cohort-admin-user">Add someone who already works here</label>
          <div className="mt-1 flex flex-wrap gap-2">
            <input
              id="cohort-admin-user"
              className="input flex-1"
              value={userId}
              placeholder="Their username, e.g. farida"
              autoComplete="off"
              onChange={(e) => setUserId(e.target.value)}
            />
            <button
              type="button" className="btn-primary text-sm"
              disabled={busy || userId.trim().replace(/^@/, "").length < 3}
              onClick={() => void mutate("POST", userId.trim())}
            >
              {busy ? "Adding…" : "Add"}
            </button>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            They must already be staff at this institution — add them there first.
          </p>
        </div>
      )}

      {message && <p className="mt-3 text-xs font-medium text-success">{message}</p>}
      {error && <p role="alert" className="mt-3 text-xs text-destructive">{error}</p>}
    </div>
    </SectionPanel>
  );
}
