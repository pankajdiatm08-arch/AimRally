"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { RefundTier } from "@/lib/db";
import RefundTierCards, { type TierOption } from "@/components/payments/RefundTierCards";

type Option = { tier: RefundTier; label: string; allowed: boolean; description?: string };

/**
 * Set the refund terms for ONE session.
 *
 * The tier lives on the session, not on the mentor — so this is a control
 * per session rather than a single account-wide setting. That matches how
 * the money actually works: terms are frozen against each order at
 * checkout, so two sessions sold a week apart can legitimately differ.
 *
 * ⚠️  Once anyone has paid, this stops being editable and the server says
 *     `POLICY_FROZEN`. The button is disabled in that case too, but the
 *     server is the one that decides — the disabled attribute is a
 *     courtesy, not the enforcement.
 */
export default function TierPicker({
  sessionId,
  options,
  current,
  frozen,
}: {
  sessionId: string;
  options: Option[];
  current: RefundTier | null;
  frozen: boolean;
}) {
  const router = useRouter();
  const [choice, setChoice] = useState<RefundTier | "">(current ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  async function save(next: RefundTier) {
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const res = await fetch("/api/refund-policies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, tier: next }),
      });
      const json = await res.json();
      if (json.ok) {
        setMsg("Saved.");
        router.refresh();
      } else {
        setChoice(current ?? "");
        setErr(json.error?.message ?? "Could not save. The terms are unchanged.");
      }
    } catch {
      setChoice(current ?? "");
      setErr("Could not reach the server. The terms are unchanged.");
    } finally {
      setBusy(false);
    }
  }

  if (frozen) {
    return (
      <p className="text-sm text-muted-foreground">
        Sold under <strong className="capitalize">{current ?? "flexible"}</strong> terms.
        Locked — someone has already paid under them.
      </p>
    );
  }

  const cardOptions: TierOption[] = options.map((o) => ({
    tier: o.tier,
    label: o.label,
    allowed: o.allowed,
    description: o.description ?? (o.allowed ? "" : "Not available to you yet"),
  }));

  return (
    <div>
      <span className="label">Refund terms</span>
      <RefundTierCards
        options={cardOptions}
        value={choice || null}
        disabled={busy}
        onChange={(next) => {
          setChoice(next);
          void save(next);
        }}
      />

      {msg && <p role="status" className="mt-2 text-sm text-success">{msg}</p>}
      {err && <p role="alert" className="mt-2 text-sm text-destructive">{err}</p>}
    </div>
  );
}
