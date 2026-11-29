"use client";

import { useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import Avatar from "@/components/media/Avatar";
import SectionPanel from "@/components/layout/SectionPanel";
import FileInput from "@/components/ui/FileInput";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A PROFILE PHOTOGRAPH — OPTIONAL, REVIEWED, AND NOT A TRUST SIGNAL
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  THE LETTERMARK IS NOT A PLACEHOLDER AND THIS SCREEN MUST NOT IMPLY
 *      IT IS.
 *
 *      No "complete your profile", no percentage, no nudge. A person who
 *      never uploads a photograph has a finished profile — many will, for
 *      reasons ranging from preference to safety, and a product that keeps
 *      asking is one that has decided their answer is wrong. So the
 *      supporting copy states outright that the mark is a real choice, and
 *      the primary action on this card is the upload only when there is
 *      nothing yet to manage.
 *
 *  ⚠️  A PHOTOGRAPH NEVER PRODUCES A BADGE.
 *
 *      `verified` is not passed to `<Avatar>` here, and the card says so in
 *      words. Verification is a document review; this is a moderation
 *      verdict about a FILE. If a photograph ever came to read as proof of
 *      identity, an impersonator would need only a photograph — which is
 *      why the two systems share no column and no screen.
 *
 *  ⚠️  PENDING SHOWS THE LETTERMARK, NOT THE UPLOAD.
 *
 *      Previewing your own unreviewed image locally would be friendlier and
 *      would teach the wrong thing: people would conclude it is live, and
 *      the one who uploaded something they should not have would believe it
 *      was published. What is shown here is what others see.
 */
type Latest = {
  id: string;
  moderationStatus: "pending" | "approved" | "rejected" | "withdrawn";
  rejectionReason: string | null;
  createdAt: string;
};

export default function PhotoEditor() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [enabled, setEnabled] = useState(false);
  const [name, setName] = useState("You");
  const [userId, setUserId] = useState("");
  const [current, setCurrent] = useState<string | null>(null);
  const [latest, setLatest] = useState<Latest | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  async function load() {
    const json = await fetch("/api/media/avatar").then((r) => r.json()).catch(() => null);
    if (json?.ok) {
      setEnabled(json.data.enabled === true);
      setName(json.data.name ?? "You");
      setUserId(json.data.userId ?? "");
      setCurrent(json.data.current ?? null);
      setLatest(json.data.latest ?? null);
    }
    setLoaded(true);
  }

  useEffect(() => { void load(); }, []);

  async function upload(file: File) {
    setBusy(true); setMsg(""); setErr("");
    try {
      const body = new FormData();
      body.append("file", file);
      const json = await fetch("/api/media/avatar", { method: "POST", body }).then((r) => r.json());
      if (!json.ok) throw new Error(json.error?.message ?? "That image could not be uploaded.");
      setMsg("Uploaded. It appears once someone has reviewed it.");
      await load();
    } catch (reason) {
      setErr(reason instanceof Error ? reason.message : "Could not reach the server.");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function withdraw(id: string) {
    setBusy(true); setMsg(""); setErr("");
    try {
      const json = await fetch(`/api/media/${id}`, { method: "DELETE" }).then((r) => r.json());
      if (!json.ok) throw new Error(json.error?.message ?? "Could not remove that photograph.");
      setMsg("Removed. Your mark is back.");
      await load();
    } catch (reason) {
      setErr(reason instanceof Error ? reason.message : "Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  // Absent, not disabled, when photographs are switched off — a greyed-out
  // upload button is a support conversation about a feature that does not
  // exist yet.
  if (!loaded || !enabled) return null;

  const pending = latest?.moderationStatus === "pending";
  const rejected = latest?.moderationStatus === "rejected";

  /*
   * 9 Oct colour pass: the heading and the "optional" line move onto a brand
   * panel, the controls stay in a white card on it. "Your photograph",
   * "Optional", "not a gap" and "does not verify who you are" are read by the
   * `photograph-is-optional-and-not-a-badge` journey — keep them word for word.
   */
  return (
    <SectionPanel
      tone="brand"
      icon={Camera}
      title="Your photograph"
      description="Optional. Your mark is a real choice, not a gap, and plenty of people keep it."
    >
    <div className="card space-y-4 p-5 sm:p-6">
      <div className="flex items-center gap-4">
        <Avatar name={name} userId={userId} size="xl" imageUrl={current} />
        <div className="text-sm">
          {current ? (
            <p className="font-semibold">This is what others see.</p>
          ) : (
            <p className="font-semibold">Your mark. Same colour everywhere, every time.</p>
          )}
          {pending && (
            <p className="mt-1 text-muted-foreground">
              Waiting for review. Until then, people see your mark.
            </p>
          )}
        </div>
      </div>

      {rejected && latest && (
        /*
          A refusal is stated plainly, with the reviewer's own sentence.
          Hiding it would mean the person re-uploads the same image and is
          refused again, learning nothing from either round.
        */
        <div role="status" className="rounded-xl border border-l-4 border-destructive/30 border-l-destructive bg-destructive/10 p-4 text-sm text-foreground">
          <p className="font-semibold text-destructive">That photograph was not accepted.</p>
          <p className="mt-1">{latest.rejectionReason}</p>
          <p className="mt-1">You can upload a different one.</p>
        </div>
      )}

      <div>
        <label className="label" htmlFor="avatar-file">
          {current ? "Replace it" : "Upload a photograph"}
        </label>
        {/* `#avatar-file` and its `accept` are read by the
            `photograph-is-optional-and-not-a-badge` journey — keep both. */}
        <FileInput
          ref={fileRef}
          id="avatar-file"
          buttonLabel="Choose a photograph"
          accept="image/jpeg,image/png,image/webp"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void upload(file);
          }}
        />
        <p className="mt-2 text-sm text-muted-foreground">
          JPEG, PNG or WebP, up to 5 MB. Someone reviews it before anyone sees
          it. A photograph does not verify who you are; that is a separate
          document check.
        </p>
      </div>

      {(current || pending) && latest && (
        <button
          className="btn-secondary"
          disabled={busy}
          onClick={() => void withdraw(latest.id)}
        >
          {busy ? "Working…" : current ? "Remove my photograph" : "Cancel this upload"}
        </button>
      )}

      <div aria-live="polite" className="min-h-5">
        {msg && <p className="text-sm text-success">{msg}</p>}
        {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
      </div>
    </div>
    </SectionPanel>
  );
}
