"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, Link2, Video } from "lucide-react";
// Types only: a value import from the repository would pull the database
// layer into this client bundle.
import type { ExternalMeetingProvider, ExternalMeetingStatus } from "@/lib/db/repositories/externalDelivery";
import { parseExternalMeetingJoinUrl } from "@/lib/sessions/externalMeetingUrl";
import { continuationSchedule } from "../live/continuation";

const MAX_CONTINUATIONS = 5;

const NOT_CONFIGURED: ExternalMeetingStatus = {
  configured: false, provider: null, host: null, version: null, timeLimitMinutes: null, opened: false,
  partCount: 1, currentPart: 1, nextPart: null, nextPartAt: null,
};

const providerLabel: Record<ExternalMeetingProvider, string> = {
  google_meet: "Google Meet",
  zoom: "Zoom",
};

/**
 * One place to attach a class-video room created in the mentor's own Zoom or
 * Google Meet account. The protected class gateway remains responsible for
 * giving eligible people access to that room.
 */
export default function ExternalMeetingPanel({
  sessionId,
  initial,
  sessionDurationMinutes,
}: {
  sessionId: string;
  initial: ExternalMeetingStatus;
  sessionDurationMinutes: number;
}) {
  const router = useRouter();
  const [status, setStatus] = useState(initial);
  const [provider, setProvider] = useState<ExternalMeetingProvider>(initial.provider ?? "google_meet");
  const [joinUrl, setJoinUrl] = useState("");
  const [timeLimitMinutes, setTimeLimitMinutes] = useState(String(initial.timeLimitMinutes ?? sessionDurationMinutes));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // 302: the links are never sent back, so the editor always starts empty.
  const [continuations, setContinuations] = useState<string[]>([""]);
  const [partsNote, setPartsNote] = useState("");

  const locked = status.opened;
  const savedContinuations = Math.max(0, status.partCount - 1);
  const filledContinuations = continuations.map((u) => u.trim()).filter(Boolean);
  const schedule = continuationSchedule(status.timeLimitMinutes, Math.max(filledContinuations.length, savedContinuations, 1));
  const parsedMeetingLink = parseExternalMeetingJoinUrl(provider, joinUrl);
  const zoomPasscodeWarning = provider === "zoom" && joinUrl.trim() && parsedMeetingLink && !parsedMeetingLink.hasEmbeddedZoomPasscode;

  async function saveParts(joinUrls: string[]) {
    if (!status.provider || joinUrls.some((url) => !parseExternalMeetingJoinUrl(status.provider!, url))) {
      setError("Paste complete class invitation links, not provider home or create pages.");
      return;
    }
    setBusy(true);
    setError("");
    setPartsNote("");
    try {
      const res = await fetch(`/api/sessions/${sessionId}/external-meeting/parts`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ joinUrls }),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error?.message ?? "Could not save the continuation meetings.");
        return;
      }
      setStatus(json.data as ExternalMeetingStatus);
      setContinuations([""]);
      setPartsNote(joinUrls.length === 0 ? "Continuation meetings removed." : `${joinUrls.length} continuation meeting${joinUrls.length === 1 ? "" : "s"} saved.`);
      router.refresh();
    } catch {
      setError("Could not reach the server. Nothing was saved.");
    } finally {
      setBusy(false);
    }
  }

  async function saveManual() {
    const parsedTimeLimit = Number(timeLimitMinutes);
    if (!joinUrl.trim()) {
      setError("Paste the Zoom or Google Meet link first.");
      return;
    }
    if (!Number.isInteger(parsedTimeLimit) || parsedTimeLimit < 5 || parsedTimeLimit > 720) {
      setError("Enter a whole video limit between 5 minutes and 12 hours.");
      return;
    }
    if (!parsedMeetingLink) {
      setError("Paste the complete class invitation link, not a meeting ID or provider create page.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/sessions/${sessionId}/external-meeting`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, joinUrl: joinUrl.trim(), timeLimitMinutes: parsedTimeLimit }),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error?.message ?? "Could not save the class video link.");
        return;
      }
      setStatus(json.data as ExternalMeetingStatus);
      setJoinUrl("");
      router.refresh();
    } catch {
      setError("Could not reach the server. Your link was not saved.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm("Remove this class video setup? Learners will no longer have an external video room to join.")) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/sessions/${sessionId}/external-meeting`, { method: "DELETE" });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error?.message ?? "Could not remove the class video setup.");
        return;
      }
      setStatus(NOT_CONFIGURED);
      router.refresh();
    } catch {
      setError("Could not reach the server. Nothing was removed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card p-5" data-external-meeting-panel>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="section-panel-icon" aria-hidden><Video className="h-4 w-4" /></span>
            <h2 className="font-bold">Class video</h2>
          </div>
          <p className="mt-2 max-w-xl text-sm text-foreground/80">
            Add the meeting link for this class. Learners join from their live class page.
          </p>
        </div>
        {status.configured && (
          <span className={locked ? "chip-success" : "chip-brand"}>
            {locked ? "Class video is live" : "Ready"}
          </span>
        )}
      </div>

      {status.configured && (
        <div className="mt-4 rounded-xl border border-primary/20 bg-primary/5 p-4 text-sm">
          <p className="font-semibold">Video link saved</p>
          <p className="mt-1 text-foreground/80">
            {status.provider ? providerLabel[status.provider] : "External video"}
            {status.host ? ` · ${status.host}` : ""}
          </p>
          {status.timeLimitMinutes && (
            <p className="mt-2 text-sm text-foreground/80">
              Reminder: five minutes before the {status.timeLimitMinutes}-minute limit.
            </p>
          )}
          {savedContinuations > 0 && (
            <p className="mt-2 text-sm text-foreground/80" data-external-parts-saved>
              {continuationSchedule(status.timeLimitMinutes, savedContinuations)
                .map((minute, i) => `Part ${i + 2} starts at ${minute} min`).join(" · ")}.
            </p>
          )}
        </div>
      )}

      {status.configured && !locked && (
        <div className="mt-5 border-t border-border pt-5" data-external-parts-editor>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold">Add a continuation</h3>
              <p className="mt-1 text-sm text-foreground/80">
                Add the next meeting for a class longer than {status.timeLimitMinutes ?? "the selected"} minutes.
              </p>
            </div>
            {schedule[0] !== undefined && (
              <span className="chip text-sm">Part 2 starts at {schedule[0]} min</span>
            )}
          </div>
          {status.timeLimitMinutes !== null && status.timeLimitMinutes < 10 ? (
            <p className="mt-1 text-sm text-foreground/80">
              Use a video limit of at least 10 minutes to add a continuation.
            </p>
          ) : (
            <>
              {savedContinuations > 0 && (
                <p className="mt-3 rounded-lg border border-border bg-muted/55 p-3 text-sm leading-relaxed text-foreground/80">
                  Save all continuation links together. This replaces the current list.
                </p>
              )}
              <div className="mt-3 space-y-3">
                {continuations.map((value, i) => (
                  <label key={i} className="block text-sm font-semibold">
                    Part {i + 2} link
                    {schedule[i] !== undefined && (
                      <span className="ml-2 text-sm font-normal text-foreground/75">starts at {schedule[i]} min</span>
                    )}
                    <input
                      type="url"
                      value={value}
                      onChange={(event) => setContinuations((list) => list.map((v, j) => (j === i ? event.target.value : v)))}
                      placeholder={status.provider === "zoom" ? "Paste the next Zoom link" : "Paste the next Google Meet link"}
                      autoComplete="off"
                      className="mt-1.5 min-h-11 w-full rounded-xl border border-input bg-card px-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                  </label>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => void saveParts(filledContinuations)}
                  disabled={busy || filledContinuations.length === 0}
                >
                  {busy ? "Saving…" : "Save continuation links"}
                </button>
                {continuations.length < MAX_CONTINUATIONS && (
                  <button type="button" className="btn-ghost" onClick={() => setContinuations((list) => [...list, ""])} disabled={busy}>
                    Add part
                  </button>
                )}
                {savedContinuations > 0 && (
                  <button type="button" className="btn-ghost text-destructive hover:bg-destructive/10" onClick={() => void saveParts([])} disabled={busy}>
                    Remove continuations
                  </button>
                )}
              </div>
              {partsNote && <p role="status" className="mt-2 text-xs text-success">{partsNote}</p>}
            </>
          )}
        </div>
      )}

      {locked ? (
        <p className="mt-5 rounded-xl border border-urgent/30 bg-urgent/10 p-4 text-sm text-foreground">
          The video link cannot be changed after class starts. Use the provider controls if something goes wrong.
        </p>
      ) : (
        <div className="mt-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-foreground/80">
              <p>Create a meeting, then paste the full invitation link.</p>
              {/* A copied link can reach Zoom/Meet directly; the provider's
                  admission control is the lock until video is in-product. */}
              <p className="mt-1" data-external-admission-hint>
                For paid classes, use a new meeting for each class and keep the waiting room on. Admit people one at a time from your class list, then lock the meeting.
              </p>
            </div>
            <div className="flex flex-wrap gap-2 text-sm">
              <a href="https://meet.google.com/new" target="_blank" rel="noopener noreferrer" className="btn-ghost inline-flex items-center gap-2">
                Create Google Meet <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              </a>
              <a href="https://zoom.us/meeting/schedule" target="_blank" rel="noopener noreferrer" className="btn-ghost inline-flex items-center gap-2">
                Create Zoom meeting <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              </a>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-semibold">
                Video provider
                <select
                  value={provider}
                  onChange={(event) => setProvider(event.target.value as ExternalMeetingProvider)}
                  className="mt-1.5 block min-h-11 w-full rounded-xl border border-input bg-card px-3 text-foreground"
                >
                  <option value="google_meet">Google Meet</option>
                  <option value="zoom">Zoom</option>
                </select>
            </label>
            <label className="block text-sm font-semibold">
                Meeting length (minutes)
                <span className="mt-1 block text-sm font-normal text-foreground/75">
                  A reminder appears five minutes before this limit.
                </span>
                <input
                  type="number"
                  min={5}
                  max={720}
                  step={1}
                  inputMode="numeric"
                  value={timeLimitMinutes}
                  onChange={(event) => setTimeLimitMinutes(event.target.value)}
                  className="mt-1.5 min-h-11 w-full rounded-xl border border-input bg-card px-3 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                />
            </label>
          </div>
          <label className="block text-sm font-semibold">
            Meeting link
            <span className="mt-1 block text-sm font-normal text-foreground/75">
              Paste the full invitation link, not a meeting ID or create page.
            </span>
            <span className="relative mt-1.5 block">
              <Link2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <input
                type="url"
                value={joinUrl}
                onChange={(event) => setJoinUrl(event.target.value)}
                placeholder={provider === "google_meet" ? "Paste your Google Meet link" : "Paste your Zoom link"}
                autoComplete="off"
                data-external-primary-link
                className="min-h-11 w-full rounded-xl border border-input bg-card py-2 pl-10 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
            </span>
            {zoomPasscodeWarning && (
              <span className="mt-2 block text-sm font-normal text-amber-800">
                This link has no embedded passcode. If this room needs one, paste the full invitation link.
              </span>
            )}
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn-primary" onClick={() => void saveManual()} disabled={busy || !joinUrl.trim()}>
              {busy ? "Saving…" : status.configured ? "Replace video link" : "Save video link"}
            </button>
            {status.configured && (
              <button type="button" className="btn-ghost text-destructive hover:bg-destructive/10" onClick={() => void remove()} disabled={busy}>
                Remove video link
              </button>
            )}
          </div>
        </div>
      )}

      {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
    </section>
  );
}
