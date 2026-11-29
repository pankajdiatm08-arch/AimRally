"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

import { terms } from "@/config/terminology";
import SheetSelect from "@/components/ui/SheetSelect";
/**
 * Invite somebody by username.
 *
 * ⚠️  BY USERNAME, NOT BY EMAIL, and that is a privacy decision rather than
 *     a convenience one. Accepting an email address would let anybody probe
 *     whether a given address has an account here — "invited" versus "no
 *     such person" is an oracle. A username is already the handle a person
 *     chose to be findable by (034).
 */
export default function InviteMember({ cohortId }: { cohortId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [memberRole, setMemberRole] = useState("learner");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [sent, setSent] = useState("");

  async function invite() {
    setBusy(true);
    setErr("");
    setSent("");
    try {
      const res = await fetch(`/api/cohorts/${cohortId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: username.trim(), memberRole }),
      });
      const json = await res.json();
      if (json.ok) {
        setSent(
          json.data?.changed === false
            ? `${username.trim()} is already on this cohort.`
            : `Invited ${username.trim()}. They are not on the roster until they accept.`
        );
        setUsername("");
        router.refresh();
      } else {
        setErr(json.error?.message ?? "Could not invite them.");
      }
    } catch {
      setErr("Could not reach the server. Nobody was invited.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div>
        <button className="btn-ghost text-sm" onClick={() => setOpen(true)}>
          Invite somebody
        </button>
      </div>
    );
  }

  return (
    <div className="card p-5">
      <h3 className="font-semibold">Invite somebody to this cohort</h3>

      <label className="label mt-4" htmlFor="inv-username">Their username</label>
      <input
        id="inv-username"
        className="input"
        value={username}
        maxLength={40}
        placeholder="ravi"
        onChange={(e) => setUsername(e.target.value)}
      />
      <p className="mt-1 text-xs text-muted-foreground">
        The handle they chose, not their email address.
      </p>

      <label className="label mt-4" htmlFor="inv-role">Joining as</label>
      {/* A bottom sheet on a phone, the native select from 640px up (SheetSelect). */}
      <SheetSelect
        id="inv-role"
        label="Joining as"
        value={memberRole}
        onValueChange={setMemberRole}
        groups={[{ options: [
          { value: "learner", label: "A learner" },
          { value: "mentor", label: `A ${terms.partner}` },
        ] }]}
      />
      <p className="mt-1 text-xs text-muted-foreground">
        A {terms.partnerLower} on the cohort can have their classes attached to it.
      </p>

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          className="btn-primary"
          onClick={() => void invite()}
          disabled={busy || username.trim().length < 3}
        >
          {busy ? "Inviting…" : "Send the invitation"}
        </button>
        <button className="btn-ghost" onClick={() => setOpen(false)}>Done</button>
      </div>

      {sent && <p className="mt-3 text-sm text-success">{sent}</p>}
      {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}
    </div>
  );
}
