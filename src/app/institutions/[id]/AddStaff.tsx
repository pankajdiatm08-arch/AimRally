"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import SheetSelect from "@/components/ui/SheetSelect";

/**
 * Grant another person administration of this institution.
 *
 * ⚠️  THIS IS NOT A PLATFORM ADMIN AND THE COPY SAYS SO. `admin` in this
 *     product means internal staff, gated on an internal flag, an
 *     allowlisted email domain and a different granter. Somebody adding
 *     their colleague here must not come away believing they have handed
 *     over anything wider than this institution.
 */
export default function AddStaff({ institutionId }: { institutionId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [adminRole, setAdminRole] = useState("staff");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");

  async function submit() {
    setBusy(true);
    setErr("");
    setDone("");
    try {
      const res = await fetch(`/api/institutions/${institutionId}/admins`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: username.trim(), adminRole }),
      });
      const json = await res.json();
      if (json.ok) {
        setDone(`${username.trim()} can now administer this institution.`);
        setUsername("");
        router.refresh();
      } else {
        setErr(json.error?.message ?? "Could not add them.");
      }
    } catch {
      setErr("Could not reach the server. Nothing changed.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div className="mt-4">
        <button className="btn-ghost text-sm" onClick={() => setOpen(true)}>
          Add a staff member
        </button>
      </div>
    );
  }

  return (
    <div className="card mt-4 p-5">
      <h3 className="font-semibold">Add a staff member</h3>

      <label className="label mt-4" htmlFor="staff-username">Their username</label>
      <input
        id="staff-username"
        className="input"
        value={username}
        maxLength={40}
        placeholder="ganesh"
        onChange={(e) => setUsername(e.target.value)}
      />

      <label className="label mt-4" htmlFor="staff-role">What they can do</label>
      {/* A bottom sheet on a phone, the native select from 640px up (SheetSelect). */}
      <SheetSelect
        id="staff-role"
        label="What they can do"
        value={adminRole}
        onValueChange={setAdminRole}
        groups={[{ options: [
          { value: "staff", label: "Staff — run cohorts and invite students" },
          { value: "owner", label: "Owner — that, and add more staff" },
        ] }]}
      />

      <p className="mt-3 text-sm text-muted-foreground">
        This covers <strong>this institution only</strong>. It gives them no
        admin rights anywhere else on the site.
      </p>

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          className="btn-primary"
          onClick={() => void submit()}
          disabled={busy || username.trim().length < 3}
        >
          {busy ? "Adding…" : "Add them"}
        </button>
        <button className="btn-ghost" onClick={() => setOpen(false)}>Done</button>
      </div>

      {done && <p className="notice-success mt-3">{done}</p>}
      {err && <p role="alert" className="notice-error mt-3">{err}</p>}
    </div>
  );
}
