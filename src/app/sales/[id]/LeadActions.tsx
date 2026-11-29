"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Ban, NotebookPen, PhoneCall } from "lucide-react";
import { OUTREACH_CHANNELS, OUTREACH_OUTCOMES } from "@/lib/leadops/types";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  LOG WHAT HAPPENED, OR RECORD THAT THEY SAID STOP
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  THE OUTREACH FORM IS HIDDEN FOR A SUPPRESSED LEAD, AND THAT IS
 *      THE WEAKEST OF THE FOUR GUARDS.
 *
 *      Hiding a control is a courtesy. The rule is enforced by a
 *      BEFORE INSERT trigger in 215 that refuses the row, by the RPC,
 *      and by a CHECK pinning the stage. If this component were deleted
 *      tomorrow the person would still be protected, which is the test
 *      of whether a rule is real.
 *
 *  ⚠️  A RECORDING URL DISABLES THE BUTTON UNTIL A CONSENT TIMESTAMP IS
 *      PRESENT. Same rule as the trigger, said early so the form can
 *      point at the field rather than the server answering 422 about a
 *      constraint name.
 */
export default function LeadActions({
  leadId,
  suppressed,
}: {
  leadId: string;
  suppressed: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [channel, setChannel] = useState<string>("call");
  const [outcome, setOutcome] = useState<string>("connected");
  const [notes, setNotes] = useState("");
  const [recordingUrl, setRecordingUrl] = useState("");
  const [consentAt, setConsentAt] = useState("");

  const [suppressReason, setSuppressReason] = useState("");
  const [suppressSource, setSuppressSource] = useState("said_so_on_a_call");

  const recordingNeedsConsent = recordingUrl.trim() !== "" && consentAt.trim() === "";

  async function post(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/sales/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "That could not be recorded.");
      router.refresh();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reach the server.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    // 9 Oct: SectionPanel's classes by hand (the heading id is kept), the
    // form on a white card; the opt-out on its own urgent-edged card.
    <section className="section-panel section-panel-brand" aria-labelledby="lead-actions" data-section-tone="brand">
      <div className="mb-4 flex min-w-0 items-center gap-3">
        <span className="section-panel-icon" aria-hidden>
          <NotebookPen className="h-5 w-5" />
        </span>
        <h2 id="lead-actions" className="section-panel-title">
          Record what happened
        </h2>
      </div>

      <div className="card space-y-5 p-5">
      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}

      {suppressed ? (
        <p className="text-sm text-muted-foreground">
          Outbound contact is closed for this person. Only an inbound message
          from them could lift this; ask an engineer to log one.
        </p>
      ) : (
        <>
          <div className="space-y-3">
            <div>
              <label className="label" htmlFor="outreach-channel">
                Channel
              </label>
              <select
                id="outreach-channel"
                className="input"
                value={channel}
                onChange={(e) => setChannel(e.target.value)}
              >
                {OUTREACH_CHANNELS.map((c) => (
                  <option key={c} value={c}>
                    {c.replace(/_/g, " ")}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="label" htmlFor="outreach-outcome">
                How did it go?
              </label>
              <select
                id="outreach-outcome"
                className="input"
                value={outcome}
                onChange={(e) => setOutcome(e.target.value)}
              >
                {OUTREACH_OUTCOMES.map((o) => (
                  <option key={o} value={o}>
                    {o.replace(/_/g, " ")}
                  </option>
                ))}
              </select>
              {outcome === "do_not_contact" && (
                <p className="mt-1 text-xs text-muted-foreground">
                  This closes the record permanently and zeroes the score.
                  It also reaches any other lead sharing an email or phone
                  with this one.
                </p>
              )}
            </div>

            <div>
              <label className="label" htmlFor="outreach-notes">
                Notes
              </label>
              <textarea
                id="outreach-notes"
                className="input min-h-[5rem]"
                value={notes}
                maxLength={4000}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="What was said, in your words."
              />
            </div>

            <details className="rounded-xl border border-border p-3">
              <summary className="cursor-pointer text-sm font-medium">
                Attach a call recording
              </summary>
              <p className="mt-2 text-xs text-muted-foreground">
                Only if consent was captured at the start of the call. A
                recording without that time cannot be stored.
              </p>
              <div className="mt-2 space-y-2">
                <div>
                  <label className="label" htmlFor="recording-url">
                    Recording URL
                  </label>
                  <input
                    id="recording-url"
                    className="input"
                    value={recordingUrl}
                    onChange={(e) => setRecordingUrl(e.target.value)}
                  />
                </div>
                <div>
                  <label className="label" htmlFor="recording-consent">
                    Consent captured at
                  </label>
                  <input
                    id="recording-consent"
                    type="datetime-local"
                    className="input"
                    value={consentAt}
                    onChange={(e) => setConsentAt(e.target.value)}
                    aria-describedby={recordingNeedsConsent ? "recording-consent-error" : undefined}
                  />
                  {recordingNeedsConsent && (
                    <p
                      id="recording-consent-error"
                      className="mt-1 text-xs font-medium text-destructive"
                    >
                      A recording needs the moment consent was captured.
                    </p>
                  )}
                </div>
              </div>
            </details>

            <button
              type="button"
              className="btn-primary w-full"
              disabled={busy || recordingNeedsConsent}
              onClick={async () => {
                const ok = await post({
                  action: "outreach",
                  leadId,
                  channel,
                  direction: "outbound",
                  outcome,
                  notes: notes.trim() || null,
                  recordingUrl: recordingUrl.trim() || null,
                  recordingConsentAt: consentAt
                    ? new Date(consentAt).toISOString()
                    : null,
                });
                if (ok) {
                  setNotes("");
                  setRecordingUrl("");
                  setConsentAt("");
                }
              }}
            >
              <PhoneCall className="mr-1.5 h-4 w-4" aria-hidden />
              Log this contact
            </button>
          </div>

          {/* ── The opt-out, on its own ─────────────────────────────── */}
          <div className="rounded-xl border border-l-4 border-urgent/30 border-l-urgent p-4">
            <h3 className="text-sm font-semibold">They asked us to stop</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              Irreversible from this console. Record what they actually
              said — it is the only evidence of why this record closed.
            </p>
            <div className="mt-2 space-y-2">
              <div>
                <label className="label" htmlFor="suppress-source">
                  How did they tell us?
                </label>
                <select
                  id="suppress-source"
                  className="input"
                  value={suppressSource}
                  onChange={(e) => setSuppressSource(e.target.value)}
                >
                  <option value="said_so_on_a_call">On a call</option>
                  <option value="replied_stop">Replied stop</option>
                  <option value="wrote_to_us">Wrote to us</option>
                  <option value="staff_judgement">Our own judgement</option>
                </select>
              </div>
              <div>
                <label className="label" htmlFor="suppress-reason">
                  What they said
                </label>
                <textarea
                  id="suppress-reason"
                  className="input min-h-[4rem]"
                  value={suppressReason}
                  maxLength={2000}
                  onChange={(e) => setSuppressReason(e.target.value)}
                />
              </div>
              <button
                type="button"
                className="btn-danger w-full"
                disabled={busy || suppressReason.trim().length < 10}
                onClick={() =>
                  post({
                    action: "suppress",
                    leadId,
                    reason: suppressReason.trim(),
                    source: suppressSource,
                  })
                }
              >
                <Ban className="mr-1.5 h-4 w-4" aria-hidden />
                Do not contact again
              </button>
              {suppressReason.trim().length > 0 && suppressReason.trim().length < 10 && (
                <p className="text-xs text-muted-foreground">
                  A few more words — this is the record of why.
                </p>
              )}
            </div>
          </div>
        </>
      )}
      </div>
    </section>
  );
}
