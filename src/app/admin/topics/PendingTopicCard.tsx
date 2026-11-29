"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { PendingTopic } from "@/lib/db";

export default function PendingTopicCard({ topic }: { topic: PendingTopic }) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function block() {
    if (reason.trim().length < 3) {
      setError("A reason is required — it is recorded in the audit log.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/topics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: topic.slug, action: "block", reason: reason.trim() }),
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
      <div className="card border border-destructive/30 bg-destructive/10 p-5 text-sm font-semibold text-destructive">
        Blocked: {topic.label}
      </div>
    );
  }

  return (
    <article className="card p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">{topic.label}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {topic.createdByName ?? "Somebody"} · /{topic.slug} · currently under topic review
          </p>
        </div>
        <p className="text-xs text-muted-foreground">{new Date(topic.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}</p>
      </header>

      <div className="mt-4">
        <label className="label" htmlFor={`reason-${topic.slug}`}>
          Reason to block (required, recorded in the audit log)
        </label>
        <textarea
          id={`reason-${topic.slug}`}
          className="input min-h-16"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
          placeholder="e.g. spam, not a real topic"
        />
      </div>

      {error && (
        <p role="alert" className="mt-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm font-semibold text-destructive">
          {error}
        </p>
      )}

      <div className="mt-4">
        <button type="button" className="btn-ghost" disabled={busy} onClick={() => void block()}>
          Block this topic
        </button>
      </div>
    </article>
  );
}
