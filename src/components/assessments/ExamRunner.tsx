"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  SITTING THE EXAM
 * ═══════════════════════════════════════════════════════════════════════
 *  Everything enforced here is enforced again on the server (120): the
 *  deadline, which questions are on this paper, and what a saved answer is.
 *  This screen is the humane half — knowing how long is left, being able to
 *  go back, and not losing work.
 *
 *  ⚠️  THE CLOCK IS THE SERVER'S. It counts down to `deadlineAt`, which the
 *      server set when the attempt started. A client timer that begins at
 *      "duration minutes" restarts on every refresh, which is a free
 *      extension. Local time is used only to render the remainder.
 *
 *  ⚠️  EVERY ANSWER SAVES IMMEDIATELY. Changing an answer is a request, not
 *      a local edit flushed at the end — that is what makes a dropped
 *      connection survivable and what makes "go back and change it" real.
 *
 *  ⚠️  THE DETERRENTS ARE DETERRENTS, AND THE UI SAYS SO. Copy, paste and
 *      the context menu are blocked and counted; leaving the tab or
 *      fullscreen is counted. A browser cannot close another application,
 *      cannot see a second device and cannot stop a phone camera, so none of
 *      this is presented to the candidate as surveillance that works — it is
 *      presented as what it is, and it never touches their score.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Camera, CheckCircle2, Clock3, Flag, Maximize2 } from "lucide-react";
import type { AssessmentAttemptPayload } from "@/lib/db";

type Answers = Record<string, string[]>;
type SignalKind =
  | "tab_hidden" | "window_blur" | "fullscreen_exit"
  | "copy_blocked" | "paste_blocked" | "context_menu_blocked" | "camera_lost";

const pad = (n: number) => String(n).padStart(2, "0");

/** mm:ss, or h:mm:ss once it is worth showing hours. */
function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** Ascending, so `find` returns the tightest bucket the clock has entered. */
const ANNOUNCE_AT_MS = [10_000, 30_000, 60_000, 300_000, 600_000];

/**
 * What a screen reader should hear, which is NOT what the clock displays.
 *
 * ⚠️  THE VISIBLE TIMER MUST NEVER BE A LIVE REGION. It changes every second,
 *     so announcing it means interrupting the candidate once a second — and
 *     the previous version did exactly that, at `assertive`, for the whole
 *     final minute, under a comment saying it was polite and occasional. A
 *     sighted candidate glances at a clock; a blind one was talked over
 *     sixty times during the minute that matters most, unable to hear their
 *     own screen reader read the question they were answering.
 *
 * Returns a bucket label, so the string changes only when a threshold is
 * crossed — five announcements across a whole exam rather than one a second.
 * "Less than", not the exact figure: at 6m40s the bucket is ten minutes, and
 * "10 minutes remaining" would be a lie in the candidate's favour.
 */
export function timeAnnouncement(ms: number | null): string {
  if (ms === null) return "";
  const bucket = ANNOUNCE_AT_MS.find((threshold) => ms <= threshold);
  if (bucket === undefined) return "";
  if (bucket >= 60_000) {
    const minutes = bucket / 60_000;
    return `Less than ${minutes} minute${minutes === 1 ? "" : "s"} remaining`;
  }
  return `Less than ${bucket / 1000} seconds remaining`;
}

export default function ExamRunner({
  payload, cameraRequired, roomScanRequired,
}: {
  payload: AssessmentAttemptPayload;
  /** `enableProctoringCamera`, resolved server-side for this user. */
  cameraRequired: boolean;
  /** A 360° room pan before starting. Only meaningful with the camera on. */
  roomScanRequired: boolean;
}) {
  const router = useRouter();
  const [answers, setAnswers] = useState<Answers>(payload.savedAnswers ?? {});
  const [marked, setMarked] = useState<Set<string>>(new Set());
  const [current, setCurrent] = useState(0);
  const [saving, setSaving] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const submittedRef = useRef(false);

  const total = payload.questions.length;
  const answeredCount = useMemo(
    () => payload.questions.filter((q) => (answers[q.id] ?? []).length > 0).length,
    [answers, payload.questions]
  );

  // ── Signals. Failure is swallowed on purpose: losing a tab-switch count is
  //    a nuisance, losing an answer because the counter was down is not.
  const signal = useCallback((kind: SignalKind) => {
    void fetch(`/api/assessments/attempts/${payload.attemptId}/signals`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind }),
    }).catch(() => undefined);
  }, [payload.attemptId]);

  const submit = useCallback(async (reason: "candidate" | "expired") => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/assessments/attempts/${payload.attemptId}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        // Answers are already saved one by one; this body is belt and braces
        // and the server MERGES it rather than replacing what was saved.
        body: JSON.stringify({ answers }),
      });
      const json = await res.json();
      if (!json.ok) {
        // An expired attempt is graded by the server sweep on what was saved,
        // so this is not a lost paper — say so rather than showing a raw error.
        setError(reason === "expired"
          ? "Time is up. Your saved answers have been submitted for grading."
          : json.error?.message ?? "Could not submit.");
        submittedRef.current = reason === "expired";
        return;
      }
      router.refresh();
    } catch {
      /**
       * ⚠️  THERE WAS NO `catch` HERE, AND THE GUARD STAYED SET.
       *
       *     A thrown `fetch` — a dropped connection, which is the ordinary
       *     case on a phone at the end of a timed paper — skipped the
       *     `!json.ok` branch entirely, so `submittedRef.current` kept the
       *     `true` set on entry. `finally` re-enabled the button, so the
       *     candidate pressed Submit again and the very first line of this
       *     callback returned immediately: no request, no spinner, no
       *     error. `setError(null)` above had already cleared anything
       *     previously on screen, so the paper simply would not submit and
       *     nothing said why. Silence, on the one screen where silence is
       *     least affordable.
       *
       *     An EXPIRED attempt deliberately keeps the guard, matching the
       *     branch above: the server sweep grades it on what was saved, so
       *     re-posting achieves nothing and inviting a retry would
       *     misdescribe their options.
       */
      setError(reason === "expired"
        ? "Time is up. Your saved answers have been submitted for grading."
        : "Could not reach the server. Your answers are saved — check your connection and press Submit again.");
      submittedRef.current = reason === "expired";
    } finally {
      setSubmitting(false);
    }
  }, [answers, payload.attemptId, router]);

  // ── The countdown, against the SERVER's deadline.
  useEffect(() => {
    if (!payload.deadlineAt) return;
    const deadline = Date.parse(payload.deadlineAt);
    const tick = () => {
      const left = deadline - Date.now();
      setRemaining(left);
      if (left <= 0 && !submittedRef.current) void submit("expired");
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [payload.deadlineAt, submit]);

  // ── Deterrents, and the counting of them.
  useEffect(() => {
    const onVisibility = () => { if (document.hidden) signal("tab_hidden"); };
    const onBlur = () => signal("window_blur");
    const onFullscreen = () => { if (!document.fullscreenElement) signal("fullscreen_exit"); };
    const block = (kind: SignalKind) => (e: Event) => { e.preventDefault(); signal(kind); };

    const onCopy = block("copy_blocked");
    const onPaste = block("paste_blocked");
    const onContext = block("context_menu_blocked");

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onBlur);
    document.addEventListener("fullscreenchange", onFullscreen);
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCopy);
    document.addEventListener("paste", onPaste);
    document.addEventListener("contextmenu", onContext);

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("fullscreenchange", onFullscreen);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCopy);
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("contextmenu", onContext);
    };
  }, [signal]);

  async function save(questionId: string, next: string[]) {
    setSaving(questionId);
    setSaveFailed(null);
    try {
      const res = await fetch(`/api/assessments/attempts/${payload.attemptId}/answers`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questionId, answers: next }),
      });
      const json = await res.json();
      // Saying "not saved" is the point — a silent failure here is a lost
      // answer the candidate believes is safe.
      if (!json.ok) setSaveFailed(questionId);
    } catch {
      setSaveFailed(questionId);
    } finally {
      setSaving(null);
    }
  }

  function choose(questionId: string, option: string, multiple: boolean) {
    setAnswers((prev) => {
      const existing = prev[questionId] ?? [];
      const next = multiple
        ? (existing.includes(option) ? existing.filter((o) => o !== option) : [...existing, option])
        : [option];
      void save(questionId, next);
      return { ...prev, [questionId]: next };
    });
  }

  async function goFullscreen() {
    try { await rootRef.current?.requestFullscreen(); }
    catch { setNotice("This browser would not go fullscreen. You can carry on."); }
  }

  const question = payload.questions[current];
  const lowTime = remaining !== null && remaining < 60_000;

  return (
    <div ref={rootRef} className="bg-background">
      {/* ── The bar that never scrolls away: time, progress, and one action. ── */}
      {/* Solid white, not 95% + blur: on the one screen a candidate must not
          leave, the bar holding the clock should never let the question
          scroll through behind it. */}
      <div className="sticky top-0 z-20 -mx-4 border-b border-border bg-card px-4 py-2 shadow-[var(--shadow-1)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold">{payload.title}</p>
            <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
              <span>{answeredCount} of {total} answered</span>
              {marked.size > 0 && <span>{marked.size} flagged</span>}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {remaining !== null && (
              <p
                // Not a live region at any remaining time — see
                // `timeAnnouncement`. The announcements come from the polite
                // region below, which speaks five times, not sixty.
                className={`amount inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-lg ${
                  // Calm brand tint while there is time; the solid warning
                  // fill only in the last minute, when the digits say so too.
                  lowTime ? "border-transparent bg-urgent text-urgent-foreground" : "border-primary/25 bg-accent text-accent-foreground"
                }`}
              >
                <Clock3 className="h-4 w-4" aria-hidden />
                {formatRemaining(remaining)}
                <span className="sr-only">remaining</span>
              </p>
            )}
            {/*
              Polite, and empty until the first threshold is crossed. Polite
              rather than assertive even at ten seconds: an exam screen is
              otherwise quiet, so a queued announcement lands almost at once,
              whereas assertive cuts off whatever the candidate is currently
              having read to them — which at ten seconds left is the question
              they are trying to finish.
            */}
            <span className="sr-only" role="status" aria-live="polite">
              {timeAnnouncement(remaining)}
            </span>
            <button type="button" onClick={() => void goFullscreen()} className="btn-ghost btn-sm">
              <Maximize2 className="h-4 w-4" aria-hidden />
              <span className="sr-only sm:not-sr-only">Fullscreen</span>
            </button>
          </div>
        </div>
      </div>

      {cameraRequired && (
        <CameraPanel
          roomScanRequired={roomScanRequired}
          onLost={() => signal("camera_lost")}
        />
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_15rem]">
        {/* ── One question at a time: less to read on a phone, and the palette
            is how you move rather than a scroll of forty cards. ── */}
        <div>
          {question && (
            <section className="card p-5">
              <div className="flex items-start justify-between gap-3">
                <p className="eyebrow">
                  Question {current + 1} of {total} ({question.points} point{question.points === 1 ? "" : "s"})
                </p>
                <button
                  type="button"
                  onClick={() => setMarked((prev) => {
                    const next = new Set(prev);
                    if (next.has(question.id)) next.delete(question.id); else next.add(question.id);
                    return next;
                  })}
                  aria-pressed={marked.has(question.id)}
                  className={`chip ${marked.has(question.id) ? "chip-brand" : ""} min-h-[2rem]`}
                >
                  <Flag className="h-3.5 w-3.5" aria-hidden />
                  {marked.has(question.id) ? "Flagged" : "Flag for review"}
                </button>
              </div>

              <h2 className="mt-3 text-lg font-bold leading-relaxed">{question.prompt}</h2>

              <fieldset className="mt-4 space-y-2">
                <legend className="sr-only">
                  Choose {question.kind === "multiple_choice" ? "one or more answers" : "one answer"}
                </legend>
                {question.options.map((option) => {
                  const selected = (answers[question.id] ?? []).includes(option);
                  return (
                    <label
                      key={option}
                      className={`flex min-h-[2.75rem] cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm transition ${
                        selected ? "border-primary bg-accent ring-2 ring-ring/20" : "border-border hover:border-primary/50"
                      }`}
                    >
                      <input
                        type={question.kind === "multiple_choice" ? "checkbox" : "radio"}
                        name={`question-${question.id}`}
                        checked={selected}
                        onChange={() => choose(question.id, option, question.kind === "multiple_choice")}
                        className="mt-0.5"
                      />
                      <span>{option}</span>
                    </label>
                  );
                })}
              </fieldset>

              <div className="mt-3 min-h-5 text-xs" aria-live="polite">
                {saving === question.id && <span className="text-muted-foreground">Saving…</span>}
                {saveFailed === question.id && (
                  <span className="font-semibold text-destructive">
                    Not saved — check your connection. Your earlier answers are safe.
                  </span>
                )}
                {saving !== question.id && saveFailed !== question.id && (answers[question.id] ?? []).length > 0 && (
                  <span className="inline-flex items-center gap-1 font-semibold text-success">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                    Saved
                  </span>
                )}
              </div>

              <div className="mt-4 flex items-center justify-between gap-2">
                <button
                  type="button" className="btn-ghost"
                  disabled={current === 0}
                  onClick={() => setCurrent((i) => Math.max(0, i - 1))}
                >
                  Previous
                </button>
                <button
                  type="button" className="btn-ghost"
                  disabled={current >= total - 1}
                  onClick={() => setCurrent((i) => Math.min(total - 1, i + 1))}
                >
                  Next
                </button>
              </div>
            </section>
          )}
        </div>

        {/* ── The palette. Every question reachable in one tap, with its state
            visible — the thing every real exam interface has and no
            scroll-of-cards can replace. ── */}
        <aside className="card h-max p-4 lg:sticky lg:top-20">
          <h2 className="text-sm font-bold text-foreground">
            Questions
          </h2>
          <ol className="mt-3 grid grid-cols-6 gap-1.5 lg:grid-cols-5">
            {payload.questions.map((q, i) => {
              const done = (answers[q.id] ?? []).length > 0;
              const flagged = marked.has(q.id);
              return (
                <li key={q.id}>
                  <button
                    type="button"
                    onClick={() => setCurrent(i)}
                    aria-current={i === current ? "true" : undefined}
                    aria-label={
                      `Question ${i + 1}: ${done ? "answered" : "not answered"}` +
                      `${flagged ? ", flagged for review" : ""}`
                    }
                    // The current question in clear indigo: a ring on every
                    // state, and the indigo fill itself while it is still
                    // unanswered. Answered is the solid green; unanswered is a
                    // white square with an edge, so the three read apart by
                    // fill and ring, not by hue alone.
                    className={`relative flex h-10 w-full items-center justify-center rounded-lg text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 ${
                      i === current ? "ring-2 ring-primary ring-offset-2 ring-offset-card" : ""
                    } ${
                      done ? "bg-success text-success-foreground"
                           : i === current ? "bg-primary text-primary-foreground"
                           : "border border-input bg-card text-foreground hover:border-primary/50"
                    }`}
                  >
                    {i + 1}
                    {flagged && (
                      <span
                        className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-urgent"
                        aria-hidden
                      />
                    )}
                  </button>
                </li>
              );
            })}
          </ol>

          <dl className="mt-4 space-y-1 text-xs text-foreground">
            <div className="flex items-center gap-2">
              <span className="inline-block h-3 w-3 rounded bg-primary ring-2 ring-primary/40 ring-offset-1 ring-offset-card" aria-hidden />
              <span>Current question</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-block h-3 w-3 rounded bg-success" aria-hidden />
              <span>Answered</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-block h-3 w-3 rounded border border-input bg-card" aria-hidden />
              <span>Not answered</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-block h-2 w-2 rounded-full bg-urgent" aria-hidden />
              <span>Flagged</span>
            </div>
          </dl>

          <button
            type="button"
            onClick={() => setConfirming(true)}
            disabled={submitting}
            className="btn-primary mt-4 w-full"
          >
            Submit
          </button>
          <p className="mt-2 text-xs text-muted-foreground">
            Answers save as you go, so submitting is only the final step.
          </p>
        </aside>
      </div>

      {notice && <p className="mt-3 text-xs text-muted-foreground">{notice}</p>}
      {error && (
        <p role="alert" className="card mt-4 border-destructive/40 p-3 text-sm font-semibold text-destructive">
          {error}
        </p>
      )}

      {/* ── One explicit confirmation, with what is unanswered stated plainly. ── */}
      {confirming && (
        <div
          role="dialog" aria-modal="true" aria-labelledby="confirm-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center"
        >
          <div className="card-raised w-full max-w-sm p-5">
            <h2 id="confirm-title" className="text-lg font-bold">Submit this attempt?</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              {answeredCount === total
                ? "All questions answered."
                : `${total - answeredCount} of ${total} not answered. Unanswered questions score zero.`}
            </p>
            {marked.size > 0 && (
              <p className="mt-1 text-sm font-semibold text-foreground">
                {marked.size} still flagged for review.
              </p>
            )}
            <div className="mt-4 flex gap-2">
              <button type="button" className="btn-ghost flex-1" onClick={() => setConfirming(false)}>
                Keep working
              </button>
              <button
                type="button" className="btn-primary flex-1"
                disabled={submitting}
                onClick={() => { setConfirming(false); void submit("candidate"); }}
              >
                {submitting ? "Submitting…" : "Submit"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The camera, when it is switched on for this candidate.
 *
 * ⚠️  NOTHING IS RECORDED, STORED OR UPLOADED — it is a live self-view and a
 *     `camera_lost` signal, nothing more. A face is personal data under the
 *     DPDP Act and an under-18 candidate needs verifiable parental consent, so
 *     the capability stays deliberately thin until that path exists.
 *
 * ⚠️  THE ROOM SCAN IS A PROMPT, NOT A MEASUREMENT. Asking someone to pan
 *     their camera around the room deters the obvious things; the app cannot
 *     verify that they did it, and claiming otherwise to an institution would
 *     be a lie. It is marked done by the candidate.
 */
function CameraPanel({ roomScanRequired, onLost }: { roomScanRequired: boolean; onLost: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<"idle" | "live" | "denied">("idle");
  const [scanned, setScanned] = useState(!roomScanRequired);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;

    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        if (videoRef.current) videoRef.current.srcObject = stream;
        setState("live");
        stream.getVideoTracks().forEach((track) => {
          track.addEventListener("ended", () => { setState("denied"); onLost(); });
        });
      } catch {
        setState("denied");
        onLost();
      }
    }
    void start();

    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onLost]);

  return (
    <section className="card mt-4 p-4">
      <div className="flex flex-wrap items-start gap-4">
        <div className="relative">
          <video
            ref={videoRef} autoPlay playsInline muted
            className="h-24 w-32 rounded-xl bg-muted object-cover"
            aria-label="Your camera preview"
          />
          {state !== "live" && (
            <div className="absolute inset-0 flex items-center justify-center rounded-xl bg-muted text-xs font-medium text-muted-foreground">
              {state === "denied" ? "Camera off" : "Starting…"}
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-sm font-bold">
            <Camera className="h-4 w-4" aria-hidden />
            Camera on for this test
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            This is a live preview only. Nothing is recorded, stored or uploaded.
          </p>
          {state === "denied" && (
            <p className="mt-2 flex items-start gap-1.5 text-xs font-medium text-urgent">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              The camera is off. Your attempt continues, and this is noted for the
              person who set the test.
            </p>
          )}
          {roomScanRequired && !scanned && state === "live" && (
            <div className="mt-3 rounded-xl border border-primary/25 bg-accent p-3 text-accent-foreground">
              <p className="text-xs font-semibold">Before you start: a quick room scan</p>
              <p className="mt-1 text-xs">
                Slowly turn your camera once around the room, then confirm. We
                cannot check this automatically — it is on your word.
              </p>
              <button type="button" className="btn-ghost btn-sm mt-2" onClick={() => setScanned(true)}>
                <CheckCircle2 className="h-4 w-4" aria-hidden />
                I have done the room scan
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
