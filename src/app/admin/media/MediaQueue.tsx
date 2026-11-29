"use client";

import { useRouter } from "next/navigation";
import SessionTime from "@/components/common/SessionTime";
import { useState } from "react";
import type { MediaAssetForReview } from "@/lib/db/types";

/**
 * One decision per card, with the image large enough to actually judge.
 *
 * ⚠️  REJECTION REQUIRES A REASON AND THE REASON IS SHOWN TO THE PERSON.
 *
 *     The button is disabled until something is typed, and the label says
 *     where it goes. A reviewer who does not know the reason is published
 *     writes "no" — and a person told "no" with no reason uploads the same
 *     image again, so both of them waste the round.
 *
 * ⚠️  THE URL IS SIGNED AND SHORT-LIVED (5 minutes).
 *
 *     A queue left open on a desk after lunch will show broken images. That
 *     is the correct failure: the alternative is a long-lived link to a
 *     private object that outlives the session it was issued for. Reloading
 *     re-signs them.
 */
type Reviewable = MediaAssetForReview & { url: string | null };

export default function MediaQueue({ assets }: { assets: Reviewable[] }) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [err, setErr] = useState("");

  async function decide(assetId: string, decision: "approved" | "rejected") {
    setBusyId(assetId); setErr("");
    try {
      const res = await fetch("/api/admin/media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assetId, decision, reason: reasons[assetId] }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "That decision could not be recorded.");
      router.refresh();
    } catch (reason) {
      setErr(reason instanceof Error ? reason.message : "Could not reach the server.");
    } finally {
      setBusyId(null);
    }
  }

  if (assets.length === 0) {
    return (
      <div className="card p-8 text-center">
        <p className="font-semibold">Nothing waiting.</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Every photograph uploaded so far has been dealt with.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {err && <p role="alert" className="text-sm text-destructive">{err}</p>}

      {assets.map((asset) => {
        const reason = reasons[asset.id] ?? "";
        const busy = busyId === asset.id;
        return (
          <div key={asset.id} className="card grid gap-4 p-5 md:grid-cols-[200px_1fr]">
            <div className="flex items-start">
              {asset.url ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={asset.url}
                  alt={`Photograph uploaded by ${asset.ownerName}`}
                  width={200}
                  height={200}
                  className="h-[200px] w-[200px] rounded-xl border border-border object-cover"
                />
              ) : (
                <div className="grid h-[200px] w-[200px] place-items-center rounded-xl border border-dashed border-border p-3 text-center text-xs text-muted-foreground">
                  This image could not be loaded. Reload the page to re-sign
                  the link; if it still fails, reject it rather than approving
                  something you have not seen.
                </div>
              )}
            </div>

            <div className="space-y-3">
              <div>
                <p className="font-bold">{asset.ownerName}</p>
                <p className="text-sm text-muted-foreground">
                  {asset.ownerUsername ? `@${asset.ownerUsername}` : "no username"}
                  {" · "}
                  {Math.round(asset.fileSize / 1024)} KB
                  {" · "}
                  {asset.contentType.replace("image/", "").toUpperCase()}
                  {" · uploaded "}
                  <SessionTime utc={asset.createdAt} />
                </p>
              </div>

              <div>
                <label className="label" htmlFor={`reason-${asset.id}`}>
                  Reason, if you refuse it — this is shown to them
                </label>
                <input
                  id={`reason-${asset.id}`}
                  className="input"
                  maxLength={500}
                  value={reason}
                  disabled={busy}
                  placeholder="Example: this is a picture of a celebrity, not of you."
                  onChange={(e) => setReasons((r) => ({ ...r, [asset.id]: e.target.value }))}
                />
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  className="btn-primary"
                  disabled={busy || !asset.url}
                  onClick={() => void decide(asset.id, "approved")}
                >
                  {busy ? "Working…" : "Approve"}
                </button>
                <button
                  className="btn-secondary"
                  disabled={busy || reason.trim().length < 3}
                  onClick={() => void decide(asset.id, "rejected")}
                >
                  Refuse
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
