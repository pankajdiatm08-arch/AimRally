"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Hourglass, Users } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";

/**
 * F31 — join the waitlist when a session is full.
 *
 * The copy states the two things people actually want to know and that a
 * bare "join waitlist" button does not answer: their position is by order
 * of joining, and an offer is time-limited before it passes down. Someone
 * who misses a 12-hour window without having been told about it
 * experiences a bug, not a policy.
 */
export default function WaitlistButton({
  sessionId,
  alreadyOn,
}: {
  sessionId: string;
  alreadyOn: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function join() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/sessions/${sessionId}/waitlist`, { method: "POST" });
      const json = await res.json();
      if (json.ok) router.refresh();
      else setErr(json.error?.message ?? "Could not join the waitlist.");
    } catch {
      setErr("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  /* 9 Oct colour pass: seats are a group forming, so both states sit on a
     marigold "forming" panel with its solid chip. Self-contained — the class
     page should place it as is, not inside another panel. */
  if (alreadyOn) {
    return (
      <SectionPanel
        tone="forming"
        icon={Hourglass}
        title="You are on the waitlist."
        className="mt-6"
      >
        <p className="card p-4 text-sm text-foreground">
          If a seat frees up, it is offered to you first. The offer holds for
          12 hours, then passes to the next person, so watch for the
          notification.
        </p>
      </SectionPanel>
    );
  }

  return (
    <SectionPanel
      tone="forming"
      icon={Users}
      title="This class is full"
      description="Join the waitlist for the next seat that frees up, in the order people joined. An offer holds for 12 hours."
      className="mt-6"
    >
      <button className="btn-primary" onClick={() => void join()} disabled={busy}>
        {busy ? "Joining…" : "Join the waitlist"}
      </button>
      {err && <p role="alert" className="notice-error mt-3">{err}</p>}
    </SectionPanel>
  );
}
