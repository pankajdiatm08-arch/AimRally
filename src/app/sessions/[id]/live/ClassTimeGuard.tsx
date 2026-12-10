"use client";

import { useEffect, useMemo, useState } from "react";
import { Clock3, TriangleAlert } from "lucide-react";
import { continuationHandoffRemainingMs, continuationPartStartedAtMs } from "./continuation";

function clock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours > 0 ? `${hours}h ${remainder}m` : `${minutes}m`;
}

/**
 * The provider may let a class continue indefinitely; the product should not
 * silently forget the learner-facing duration. This is deliberately based on
 * when the platform room opened, not on a scheduled timestamp that could be
 * hours old if the class started late.
 */
export default function ClassTimeGuard({
  openedAt,
  scheduledEndAt = null,
  timeLimitMinutes,
  visibleToThisViewer,
  currentPart: renderedPart = 1,
  nextPart = null,
  nextPartAt = null,
}: {
  /** The part the server's external-delivery clock selected when the page rendered. */
  currentPart?: number;
  /**
   * The part after it and when it opens (server clock). A page open since
   * before the switch moves to it on time instead of telling the mentor to
   * wrap up a meeting the class has already moved on from.
   */
  nextPart?: number | null;
  nextPartAt?: string | null;
  openedAt: string;
  /** Exact scheduled end plus five-minute grace; native providers receive it too. */
  scheduledEndAt?: string | null;
  /** The earliest provider or lesson-plan cutoff chosen during setup. */
  timeLimitMinutes: number;
  /** Lead mentor or originating pool creator, if they are in this workspace. */
  visibleToThisViewer: boolean;
}) {
  const start = useMemo(() => Date.parse(openedAt), [openedAt]);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!Number.isFinite(start)) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [start]);

  const validStart = Number.isFinite(start);
  const nextAt = nextPartAt ? Date.parse(nextPartAt) : NaN;
  const currentPart = nextPart !== null && Number.isFinite(nextAt) && now >= nextAt ? nextPart : renderedPart;
  const scheduledEndMs = scheduledEndAt ? Date.parse(scheduledEndAt) : NaN;
  const plannedMs = Number.isFinite(scheduledEndMs)
    ? Math.max(1, scheduledEndMs - start)
    : Math.max(1, timeLimitMinutes) * 60_000;
  const partStart = validStart
    ? continuationPartStartedAtMs(start, timeLimitMinutes, currentPart) ?? start
    : start;
  const elapsedMs = validStart ? Math.max(0, now - partStart) : 0;
  const remainingMs = plannedMs - elapsedMs;
  const handoffRemainingMs = validStart
    ? continuationHandoffRemainingMs(now, start, timeLimitMinutes, currentPart)
    : null;
  const handoffReady = handoffRemainingMs !== null;
  const fiveMinuteWarning = !handoffReady && remainingMs <= 5 * 60_000 && remainingMs > 0;
  const overtime = remainingMs <= 0;
  const warningState = handoffReady ? "handoff" : overtime ? "over" : fiveMinuteWarning ? "five" : "none";
  const [announcedState, setAnnouncedState] = useState<"none" | "handoff" | "five" | "over">("none");

  // Do not put the ticking seconds in an assertive live region: a screen
  // reader would be interrupted every second. Announce each threshold once.
  useEffect(() => {
    if (!visibleToThisViewer || !validStart || warningState === "none" || warningState === announcedState) return;
    setAnnouncedState(warningState);
  }, [announcedState, validStart, visibleToThisViewer, warningState]);

  if (!visibleToThisViewer || !validStart) return null;

  return (
    <section
      className={`mb-4 rounded-2xl border p-4 ${
        handoffReady || overtime
          ? "border-urgent/40 bg-urgent/10"
          : fiveMinuteWarning
            ? "border-urgent/35 bg-urgent/10"
            : "border-primary/20 bg-primary/5"
      }`}
      data-class-time-guard
      aria-live="off"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-semibold">
          {handoffReady || fiveMinuteWarning || overtime
            ? <TriangleAlert className="h-4 w-4 text-urgent" aria-hidden />
            : <Clock3 className="h-4 w-4 text-primary" aria-hidden />}
          {handoffReady
            ? `Part ${currentPart} is ready`
            : overtime
            ? "Video limit reached"
            : fiveMinuteWarning
              ? "Five minutes left"
              : "Class timer"}
        </p>
        <span className={handoffReady || overtime || fiveMinuteWarning ? "chip-urgent" : "chip-brand"}>
          {handoffReady ? `${clock(handoffRemainingMs!)} left` : overtime ? `${clock(-remainingMs)} over` : `${clock(remainingMs)} left`}
        </span>
      </div>
      <p className="mt-2 text-sm text-foreground/80">
        {handoffReady
          ? `Move when ready. ${clock(handoffRemainingMs!)} remains in this meeting.`
          : overtime
          ? "The class remains open. End it when you are finished."
          : fiveMinuteWarning
            ? "Decide whether to wrap up or continue."
            : `${timeLimitMinutes}-minute limit.`}
      </p>
      <span className="sr-only" aria-live="assertive">
        {announcedState === "handoff"
          ? `Five minutes remain in the previous meeting. Part ${currentPart} is ready.`
          : announcedState === "five"
          ? "Five minutes remain before the selected video limit."
          : announcedState === "over"
            ? "The selected video limit has been reached."
            : ""}
      </span>
    </section>
  );
}
