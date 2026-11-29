"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { BlockedTopicInfo } from "@/lib/db";

export default function BlockedTopicCard({ topic }: { topic: BlockedTopicInfo }) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function unblock() {
    if (reason.trim().length < 3) {
      setError("A reason is required.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/topics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: topic.slug, action: "unblock", reason: reason.trim() }),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error.message);
        return;
      }
      setDone(true);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="card border border-success/30 bg-success/10 p-4 text-sm font-semibold text-success">
        Unblocked: {topic.label}
      </div>
    );
  }

  return (
    <article className="card p-5">
      <h3 className="font-semibold">{topic.label}</h3>
      <p className="mt-0.5 text-xs text-muted-foreground">
        {topic.blockedReason ?? "No reason on file"}
        {topic.blockedAt && ` · blocked ${new Date(topic.blockedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}`}
      </p>

      <div className="mt-3 flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1">
          <label className="label" htmlFor={`unblock-reason-${topic.slug}`}>Reason to unblock</label>
          <input
            id={`unblock-reason-${topic.slug}`}
            className="input text-sm"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
            placeholder="e.g. blocked in error"
          />
        </div>
        <button type="button" className="btn-ghost text-sm" disabled={busy} onClick={() => void unblock()}>
          Unblock
        </button>
      </div>
      {error && <p role="alert" className="mt-2 text-xs font-medium text-destructive">{error}</p>}
    </article>
  );
}
