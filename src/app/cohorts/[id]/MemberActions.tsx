"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Leave a cohort, or remove somebody from it.
 *
 * ⚠️  BUILT BECAUSE `DELETE /api/cohorts/[id]` HAD NO CALLER. The endpoint
 *     worked, the RPC worked, and there was no way to reach either — the
 *     same class of gap that left sign-out, account recovery and `/progress`
 *     unreachable for whole sprints. A route with no control is not shipped.
 *
 *     Removal keeps the row as `removed` rather than deleting it, so the copy
 *     says "they lose access" rather than implying the record is erased.
 */
export default function MemberActions({
  cohortId,
  isAdmin,
  members,
  selfUserId,
}: {
  cohortId: string;
  isAdmin: boolean;
  members: { userId: string; fullName: string | null; memberRole: string }[];
  selfUserId: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [confirming, setConfirming] = useState("");

  async function remove(userId: string) {
    setBusy(userId);
    setErr("");
    try {
      const res = await fetch(
        `/api/cohorts/${cohortId}?userId=${encodeURIComponent(userId)}`,
        { method: "DELETE" }
      );
      const json = await res.json();
      if (json.ok) {
        setConfirming("");
        // Leaving means this page is no longer yours to read.
        if (userId === selfUserId) window.location.assign("/cohorts");
        else router.refresh();
      } else {
        setErr(json.error?.message ?? "Could not do that.");
      }
    } catch {
      setErr("Could not reach the server. Nothing changed.");
    } finally {
      setBusy("");
    }
  }

  const others = members.filter((m) => m.userId !== selfUserId);
  const onRoster = members.some((m) => m.userId === selfUserId);

  return (
    <div className="mt-5 border-t border-primary/20 pt-4">
      {isAdmin && others.length > 0 && (
        <div className="mb-4">
          <p className="label text-foreground">Remove somebody</p>
          <p className="mt-1 text-xs text-foreground">
            They lose access to this cohort and its classes. The record that
            they were here is kept.
          </p>
          <ul className="mt-2 divide-y divide-border rounded-xl border border-border bg-card">
            {others.map((m) => (
              <li key={m.userId} className="flex flex-wrap items-baseline justify-between gap-2 p-3">
                <span className="text-sm">{m.fullName}</span>
                {confirming === m.userId ? (
                  <span className="flex gap-2">
                    <button
                      className="btn-primary text-xs"
                      onClick={() => void remove(m.userId)}
                      disabled={busy !== ""}
                    >
                      {busy === m.userId ? "Removing…" : "Yes, remove"}
                    </button>
                    <button className="btn-ghost text-xs" onClick={() => setConfirming("")}>
                      Keep them
                    </button>
                  </span>
                ) : (
                  <button className="btn-ghost text-xs" onClick={() => setConfirming(m.userId)}>
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {onRoster && (
        <div>
          {confirming === selfUserId ? (
            <>
              <p className="text-sm">
                You will stop seeing this cohort and the classes on it. Any
                class you have already paid for is unaffected — a seat is
                yours, not the cohort&apos;s.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  className="btn-primary text-sm"
                  onClick={() => void remove(selfUserId)}
                  disabled={busy !== ""}
                >
                  {busy === selfUserId ? "Leaving…" : "Yes, leave"}
                </button>
                <button className="btn-ghost text-sm" onClick={() => setConfirming("")}>
                  Stay
                </button>
              </div>
            </>
          ) : (
            <button className="btn-ghost text-sm" onClick={() => setConfirming(selfUserId)}>
              Leave this cohort
            </button>
          )}
        </div>
      )}

      {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}
    </div>
  );
}
