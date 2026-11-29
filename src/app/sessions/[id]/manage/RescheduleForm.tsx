"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarClock } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import SessionTime from "@/components/common/SessionTime";

const CAP = 2;

/**
 * F1 — reschedule.
 *
 * ⚠️  THE REMAINING COUNT IS SHOWN BEFORE THE FORM, not after a refusal. A
 *     mentor who moves a session twice and is then told on the third
 *     attempt that the cap is two has been ambushed by a rule they could
 *     have planned around.
 *
 * ⚠️  EVERY PARTICIPANT'S RESPONSE RESETS TO PENDING. Moving the date
 *     invalidates the agreement — a time somebody accepted is not a time
 *     they have accepted. That is stated plainly, because a mentor who does
 *     not know it will not understand why their headcount dropped.
 */
export default function RescheduleForm({
  sessionId,
  used,
  currentStartsAt,
  timezone,
  learnerCount,
}: {
  sessionId: string;
  used: number;
  currentStartsAt: string;
  timezone: string;
  learnerCount: number;
}) {
  const router = useRouter();
  const [when, setWhen] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [result, setResult] = useState<{ noticeHours: number; late: boolean } | null>(null);

  const remaining = Math.max(CAP - used, 0);
  const exhausted = remaining === 0;

  // Notice matters to the mentor's record, so it is computed and shown live
  // rather than discovered afterwards.
  const noticeHours = when
    ? Math.max(
        Math.floor((new Date(when).getTime() - Date.now()) / 3_600_000),
        0
      )
    : null;

  async function submit() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/sessions/${sessionId}/reschedule`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newStartsAt: new Date(when).toISOString(), reason: reason.trim() }),
      });
      const json = await res.json();
      if (json.ok) {
        setResult({ noticeHours: json.data.noticeHours, late: json.data.late });
        router.refresh();
      } else {
        setErr(json.error?.message ?? "Could not move the class. Nothing has changed.");
      }
    } catch {
      setErr("Could not reach the server. Nothing has changed.");
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    return (
      <div className="rounded-xl border border-success/30 bg-success/10 p-5 text-success">
        <p className="font-bold">Moved.</p>
        <p className="mt-1 text-sm">
          {learnerCount > 0
            ? `All ${learnerCount} learner(s) have been told and asked to confirm the new time again.`
            : "Nobody had joined yet, so there was nobody to tell."}
          {result.late && " This counted as short notice and is recorded on your profile."}
        </p>
      </div>
    );
  }

  return (
    // 9 Oct: the form's white card on a brand panel (a change of plan, not
    // an alarm; the cancel panel below is the urgent one).
    <SectionPanel tone="brand" icon={CalendarClock} title="Move this class">
    <div className="card p-5">
      {/* Before the form, not after a refusal. The instant through
          `<SessionTime>`, which names the class's zone and the viewer's. */}
      <p className="text-sm text-muted-foreground">
        Currently <SessionTime utc={currentStartsAt} canonicalTz={timezone} />.
      </p>
      <p className="mt-2 text-sm">
        {exhausted ? (
          <strong className="text-destructive">
            You have used both moves. Cancel it instead — moving a class a third
            time is worse for the people who have already rearranged twice.
          </strong>
        ) : (
          <>
            <span className="chip-brand-solid">
              {remaining} move{remaining === 1 ? "" : "s"} left
            </span>{" "}
            <span className="text-muted-foreground">of {CAP}.</span>
          </>
        )}
      </p>

      {!exhausted && (
        <>
          <div className="mt-4">
            <label className="label" htmlFor="when">New date and time</label>
            <input
              id="when"
              type="datetime-local"
              className="input"
              value={when}
              onChange={(e) => setWhen(e.target.value)}
            />
            <p className="mt-1 text-sm text-muted-foreground">
              Entered in your own timezone. Learners see it in theirs.
            </p>
          </div>

          {noticeHours !== null && (
            <p
              className={`mt-3 rounded-lg border p-3 text-sm ${
                noticeHours < 24
                  ? "border-urgent/30 bg-urgent/10 text-urgent"
                  : "border-success/30 bg-success/10 text-success"
              }`}
            >
              {noticeHours < 24 ? (
                <>
                  <strong>{noticeHours} hours&apos; notice.</strong> Under 24 hours counts
                  as short notice and is recorded on your profile — learners can see
                  how often it happens.
                </>
              ) : (
                <>{noticeHours} hours&apos; notice. Comfortably outside the short-notice window.</>
              )}
            </p>
          )}

          <div className="mt-3">
            {/* `reschedule-reason`: CancelForm renders on the same page and
                also used `reason`. See the note there. */}
            <label className="label" htmlFor="reschedule-reason">Why? (learners see this)</label>
            <input
              id="reschedule-reason"
              className="input"
              value={reason}
              placeholder="Clashes with an exam duty"
              onChange={(e) => setReason(e.target.value)}
            />
          </div>

          {learnerCount > 0 && (
            <p className="mt-3 rounded-lg border border-primary/25 bg-accent p-3 text-sm text-accent-foreground">
              <strong>
                All {learnerCount} learner{learnerCount === 1 ? "" : "s"} will be asked to
                confirm again.
              </strong>{" "}
              Anyone who cannot make the new date can withdraw for a full refund.
            </p>
          )}

          <button
            className="btn-primary mt-4"
            onClick={() => void submit()}
            disabled={busy || !when || reason.trim().length < 3}
          >
            {busy ? "Moving…" : "Move the class"}
          </button>
        </>
      )}

      {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}
    </div>
    </SectionPanel>
  );
}
