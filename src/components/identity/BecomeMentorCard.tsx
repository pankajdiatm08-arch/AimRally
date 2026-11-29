"use client";
/**
 * The lifecycle bridge: a learner who has just cleared their exam becomes
 * a mentor without losing anything. The copy explicitly says so, because
 * fear of losing history is the friction that stops people applying.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { GraduationCap } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import { useIdentity } from "@/contexts/IdentityContext";
import { useTerms } from "@/components/terminology/TerminologyProvider";

/*
 * 9 Oct colour pass: both states are tinted panels with a solid icon chip,
 * so the card carries its own colour wherever it is placed (Discover's side
 * column today). In review is information — indigo, not orange, which is for
 * things that expire or need your action. The invitation is leaf: it speaks
 * to someone who has just EARNED a result.
 */

export default function BecomeMentorCard({ enabled }: { enabled: boolean }) {
  const terms = useTerms();
  const { roles, refresh } = useIdentity();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const mentor = roles.find((r) => r.role === "mentor");
  if (!enabled) return null;
  if (mentor?.status === "active") return null;

  if (mentor?.status === "pending") {
    return (
      <SectionPanel
        tone="brand"
        icon={GraduationCap}
        headingLevel={3}
        title={`${terms.partner} application in review`}
        description="We are reviewing your application. Your learner account is unaffected."
      />
    );
  }

  async function apply() {
    setBusy(true); setErr("");
    try {
      const res = await fetch("/api/roles/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "mentor" }),
      });
      const json = await res.json();
      if (json.ok) { await refresh(); router.push(json.data.nextStep); }
      else setErr(json.error?.message ?? "Could not start the application.");
    } finally { setBusy(false); }
  }

  return (
    <SectionPanel tone="success" icon={GraduationCap} headingLevel={3} title="Just cleared your exam?">
      <p className="text-sm text-foreground">
        Teach {terms.learnersLower} preparing for the same paper, as a {terms.partnerLower}.{" "}
        <strong>Your learner account stays exactly as it is</strong>, with your
        interests and history, and you can switch between both.
      </p>
      {/* `btn-primary`, not a hand-built indigo fill: it now follows the
          brand token, and the disabled state is the shared one. No arrow —
          the words say where it goes (8 Oct). */}
      <button
        onClick={apply}
        disabled={busy}
        className="btn-primary mt-4"
      >
        {busy ? "Starting…" : `Become a ${terms.partner}`}
      </button>
      {err && <p className="mt-2 text-sm text-destructive">{err}</p>}
    </SectionPanel>
  );
}
