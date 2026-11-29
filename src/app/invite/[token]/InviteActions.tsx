"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export default function InviteActions({ token }: { token: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function act(action: "accept" | "decline") {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/invites/${token}/${action}`, { method: "POST" });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error.message);
        return;
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4">
      <div className="flex flex-wrap gap-3">
        <button type="button" className="btn-primary" disabled={busy}
          onClick={() => void act("accept")}>
          Join the learning pool
        </button>
        <button type="button" className="btn-ghost" disabled={busy}
          onClick={() => void act("decline")}>
          Not for me
        </button>
      </div>
      {error && (
        <p role="alert" className="notice-error mt-3 font-semibold">
          {error}
        </p>
      )}
    </div>
  );
}
