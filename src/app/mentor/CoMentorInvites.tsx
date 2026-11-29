"use client";
import { useTerms } from "@/components/terminology/TerminologyProvider";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Handshake } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import type { CoMentorInvite } from "@/lib/db";

const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)}%`;

/**
 * Co-teaching invitations addressed to this Learning Partner.
 *
 * ⚠️  RENDERED ONLY WHEN SOMETHING IS UNANSWERED, because an unanswered
 *     invitation is holding up somebody else's money (036) — the lead cannot
 *     be paid for that class until this person clicks. That makes it urgent
 *     in a way an ordinary notification is not, so it sits at the top of the
 *     dashboard rather than in a list of things to get round to.
 */
export default function CoMentorInvites({ invites }: { invites: CoMentorInvite[] }) {
  const terms = useTerms();
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  const pending = invites.filter((i) => i.acceptedAt == null && i.declinedAt == null);
  if (pending.length === 0) return null;

  async function respond(sessionId: string, accept: boolean) {
    setBusy(sessionId);
    setErr("");
    try {
      const res = await fetch("/api/co-mentor-invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, accept }),
      });
      const json = await res.json();
      if (json.ok) router.refresh();
      else setErr(json.error?.message ?? "Could not record that.");
    } catch {
      setErr("Could not reach the server. Nothing changed.");
    } finally {
      setBusy("");
    }
  }

  return (
    // 9 Oct: the urgent panel with white rows on it. Somebody else's money
    // waits on this answer, which is what "needs your action" means.
    <SectionPanel
      tone="urgent"
      icon={Handshake}
      title={pending.length === 1
        ? "You have been asked to co-teach a class"
        : `You have been asked to co-teach ${pending.length} classes`}
      description={<>The lead {terms.partnerLower} cannot be paid until you answer, so a quick no helps more than silence.</>}
    >
      <ul className="space-y-3">
        {pending.map((i) => (
          <li key={i.sessionId} className="card p-4">
            <p className="font-bold">{i.title}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {i.leadName} is offering you <strong>{pct(i.shareBps)}</strong> of
              every learner&apos;s payment.
              {i.verticalKey ? ` Track: ${i.verticalKey.toUpperCase()}.` : ""}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                className="btn-primary text-sm"
                onClick={() => void respond(i.sessionId, true)}
                disabled={busy === i.sessionId}
              >
                {busy === i.sessionId ? "Saving…" : "Accept"}
              </button>
              <button
                className="btn-ghost text-sm"
                onClick={() => void respond(i.sessionId, false)}
                disabled={busy === i.sessionId}
              >
                Decline
              </button>
            </div>
          </li>
        ))}
      </ul>

      {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}
    </SectionPanel>
  );
}
