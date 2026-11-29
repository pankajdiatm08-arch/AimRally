"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarCheck2, CircleAlert } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import type { SessionReconfirmation } from "@/lib/db";

/**
 * ⚠️  THE DOOR FOR THE RECONFIRMATION LADDER (migration 128 Part B).
 *
 *     The sweep can open rungs and mark a class at risk all day; without
 *     a control here the mentor has no way to answer, which would make
 *     the whole mechanism a machine for generating false alarms. Four
 *     times in this codebase a database capability has shipped with no
 *     reachable path — this is deliberately not the fifth.
 *
 * Renders NOTHING when there is no outstanding rung. A mentor whose class
 * is not yet inside the 24-hour window has nothing to answer, and a card
 * asking them to confirm something not yet due trains them to ignore it.
 */
export default function ReconfirmPanel({
  sessionId,
  rungs,
}: {
  sessionId: string;
  rungs: SessionReconfirmation[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const outstanding = rungs.filter((r) => !r.confirmedAt);
  const atRisk = outstanding.some((r) => r.atRiskAt);

  if (outstanding.length === 0) {
    // Confirmed, and worth saying so — silence here reads as "did my click
    // register?" the evening before a class somebody paid for.
    if (rungs.length > 0) {
      // Done, so the success panel with its solid leaf icon chip (9 Oct).
      return (
        <SectionPanel
          tone="success"
          icon={CalendarCheck2}
          title="You have confirmed this class"
          description="Nothing else is needed. Turn up and start the room."
        />
      );
    }
    return null;
  }

  async function confirm() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/sessions/${sessionId}/reconfirm`, { method: "POST" });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not confirm.");
      router.refresh();
    } catch (reason) {
      setErr(reason instanceof Error ? reason.message : "Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    // At risk is the urgent panel; a routine check is brand (9 Oct).
    <SectionPanel
      tone={atRisk ? "urgent" : "brand"}
      icon={atRisk ? CircleAlert : CalendarCheck2}
      title="Are you running this class?"
      /* Full-strength ink on the tint (text on a tint never fades). States
         the consequence without threatening: the mentor is one click from
         fine, and the useful information is that people are waiting. */
      description={atRisk
        ? "Learners have paid for this and we have not heard from you. Confirm now, or cancel so they can replan in time."
        : "A quick check before it starts, so we know the room will open."}
    >
      <button
        type="button"
        onClick={confirm}
        disabled={busy}
        className="btn-primary"
      >
        {busy ? "Confirming…" : "Yes, I am running it"}
      </button>

      {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}
    </SectionPanel>
  );
}
