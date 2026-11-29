"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  HOW PEOPLE JOIN THIS BATCH
 * ═══════════════════════════════════════════════════════════════════════
 *  Until 156 there was exactly one way onto a roster: invite one person, by
 *  username, and wait for them to accept. Correct and private — and
 *  unusable for a college admitting sixty students in a lecture hall.
 *
 *  ⚠️  THE ROLE BELONGS TO THE DOOR, NOT THE PERSON. A college runs two
 *      side by side: students on an open code, teachers on approval-only.
 *      Without that, a student code would be a way to become a cohort
 *      MENTOR — and a cohort mentor is somebody whose classes can be
 *      attached to the roster.
 *
 *  ⚠️  THE CAP AND EXPIRY ARE NOT THE INSTITUTION'S CONVENIENCE. Once a
 *      cohort gates roster-only classes, WE enforce that boundary — so a
 *      forwarded link defeating it is our problem too. The form defaults to
 *      a cap for that reason, and says so.
 */
import { useCallback, useEffect, useState } from "react";
import { DoorOpen } from "lucide-react";
import { copyText } from "@/lib/sharing/copyText";
import SectionPanel from "@/components/layout/SectionPanel";
import SheetSelect from "@/components/ui/SheetSelect";

type Policy = {
  policyId: string;
  method: "open_code" | "approval" | "phone_roster" | "email_allowlist" | "email_domain";
  memberRole: "learner" | "mentor";
  code: string | null;
  maxUses: number | null;
  uses: number;
  expiresAt: string | null;
  active: boolean;
};

type JoinEvent = {
  userId: string;
  fullName: string | null;
  method: string;
  memberRole: string;
  outcome: "joined" | "pending_approval" | "refused";
  reason: string | null;
  createdAt: string | null;
};

const METHOD_COPY: Record<string, string> = {
  open_code: "Anyone with the code can join",
  approval: "Requests wait for someone here to approve them",
};

export default function JoinPolicies({ cohortId }: { cohortId: string }) {
  const [policies, setPolicies] = useState<Policy[] | null>(null);
  const [log, setLog] = useState<JoinEvent[]>([]);
  const [method, setMethod] = useState<"open_code" | "approval">("open_code");
  const [memberRole, setMemberRole] = useState<"learner" | "mentor">("learner");
  const [maxUses, setMaxUses] = useState("60");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/cohorts/${cohortId}/join-policies`);
      const json = await res.json();
      if (json.ok) {
        setPolicies(json.data.policies);
        setLog(json.data.joinLog ?? []);
      } else {
        setPolicies([]);
      }
    } catch {
      setPolicies([]);
    }
  }, [cohortId]);

  useEffect(() => { void load(); }, [load]);

  async function create() {
    setBusy(true); setError("");
    try {
      const res = await fetch(`/api/cohorts/${cohortId}/join-policies`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          method,
          memberRole,
          maxUses: maxUses.trim() === "" ? null : Number(maxUses),
        }),
      });
      const json = await res.json();
      if (json.ok) await load();
      else setError(json.error?.message ?? "Could not create that.");
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  async function act(policyId: string, action: "rotate" | "activate" | "deactivate") {
    setBusy(true); setError("");
    try {
      const res = await fetch(`/api/cohorts/${cohortId}/join-policies`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ policyId, action }),
      });
      const json = await res.json();
      if (json.ok) await load();
      else setError(json.error?.message ?? "Could not do that.");
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  async function copyLink(code: string) {
    const url = `${window.location.origin}/join/cohort?code=${encodeURIComponent(code)}`;
    // Caught its rejection but had no fallback, so it did nothing on a
    // non-secure origin. Staying silent on failure is right here — the join
    // code itself is on screen to type.
    if (await copyText(url)) {
      setCopied(code);
      window.setTimeout(() => setCopied(null), 2500);
    }
  }

  return (
    <SectionPanel
      tone="forming"
      icon={DoorOpen}
      title="How people join this batch"
      description="Share one code with a whole class instead of inviting people one by one. Students can use an open code while teachers wait for approval."
    >
    <div className="space-y-4">
      {policies === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : policies.length === 0 ? (
        <div className="card p-4 text-sm text-foreground">
          No codes yet. Everyone joins by named invitation until you add one.
        </div>
      ) : (
        <ul className="space-y-3">
          {policies.map((p) => {
            const exhausted = p.maxUses != null && p.uses >= p.maxUses;
            return (
              <li key={p.policyId} className="card p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-bold">
                      {p.code ? (
                        <span className="font-mono tracking-[0.2em]">{p.code}</span>
                      ) : (
                        "Approval queue"
                      )}
                      <span className="chip-brand">
                        {p.memberRole === "mentor" ? "teachers" : "students"}
                      </span>
                      {!p.active && (
                        <span className="chip">
                          switched off
                        </span>
                      )}
                    </p>
                    {/* Spaced items, not a "·" run (9 Oct capture review). */}
                    <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                      <span>{METHOD_COPY[p.method] ?? p.method}</span>
                      {p.maxUses != null && <span>{p.uses} of {p.maxUses} used</span>}
                      {p.maxUses == null && p.uses > 0 && <span>{p.uses} used</span>}
                      {exhausted && <span>Full</span>}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {p.code && (
                      <button type="button" className="btn-ghost text-xs" disabled={busy}
                        onClick={() => void copyLink(p.code!)}>
                        {copied === p.code ? "Link copied" : "Copy link"}
                      </button>
                    )}
                    {p.code && (
                      <button type="button" className="btn-ghost text-xs" disabled={busy}
                        onClick={() => void act(p.policyId, "rotate")}>
                        New code
                      </button>
                    )}
                    <button type="button" className="btn-ghost text-xs" disabled={busy}
                      onClick={() => void act(p.policyId, p.active ? "deactivate" : "activate")}>
                      {p.active ? "Switch off" : "Switch on"}
                    </button>
                  </div>
                </div>
                {p.code && (
                  /* Said plainly, because it is the thing people get wrong. */
                  <p className="mt-2 text-xs text-muted-foreground">
                    A new code stops the old one at once. Everyone already on the roster stays.
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="card p-4">
        <p className="text-sm font-semibold">Add a way in</p>
        <div className="mt-2 grid gap-3 sm:grid-cols-3">
          {/* Bottom sheets on a phone, native selects from 640px up (SheetSelect). */}
          <div>
            <label className="label" htmlFor="join-method">How</label>
            <SheetSelect id="join-method" label="How" value={method}
              onValueChange={(next) => setMethod(next as typeof method)}
              groups={[{ options: [
                { value: "open_code", label: "Open code" },
                { value: "approval", label: "Approval queue" },
              ] }]} />
          </div>
          <div>
            <label className="label" htmlFor="join-role">Admits</label>
            <SheetSelect id="join-role" label="Admits" value={memberRole}
              onValueChange={(next) => setMemberRole(next as typeof memberRole)}
              groups={[{ options: [
                { value: "learner", label: "Students" },
                { value: "mentor", label: "Teachers" },
              ] }]} />
          </div>
          <div>
            <label className="label" htmlFor="join-cap">Limit</label>
            <input id="join-cap" className="input" type="number" min={1} max={10000}
              value={maxUses} onChange={(e) => setMaxUses(e.target.value)} placeholder="no limit" />
          </div>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {memberRole === "mentor"
            ? "A teacher on this batch can have their classes attached to it. Approval is the safer choice."
            : "Set the limit to about the size of your batch — a code that gets forwarded should run out."}
        </p>
        <button type="button" className="btn-primary mt-3 text-sm" disabled={busy} onClick={() => void create()}>
          {busy ? "Working…" : "Create"}
        </button>
      </div>

      {log.length > 0 && (
        <div className="card p-4">
          <p className="text-sm font-semibold">Who came in, and how</p>
          <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
            {log.slice(0, 8).map((e, i) => (
              <li key={`${e.userId}-${i}`} className="flex flex-wrap gap-x-3">
                <span>
                  <span className="font-semibold text-foreground">{e.fullName ?? "Someone"}</span>{" "}
                  {e.outcome === "joined" ? "joined" : e.outcome === "pending_approval" ? "is waiting for approval" : "was refused"}
                  {e.reason && ` (${e.reason})`}
                </span>
                {e.createdAt && <span>{e.createdAt.slice(0, 10)}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
    </SectionPanel>
  );
}
