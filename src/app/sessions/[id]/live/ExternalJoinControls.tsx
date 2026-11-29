"use client";

import { useCallback, useEffect, useRef, useState, type Ref } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Clock3 } from "lucide-react";
import { continuationView, promptOnLoad, refreshDuePart, trappedDialogTabTarget } from "./continuation";

const joinedKey = (sessionId: string) => `mp-external-joined-part:${sessionId}`;

function readJoined(sessionId: string): number | null {
  try {
    const v = Number(window.sessionStorage.getItem(joinedKey(sessionId)));
    return Number.isInteger(v) && v >= 1 ? v : null;
  } catch {
    return null;
  }
}

function writeJoined(sessionId: string, part: number) {
  try {
    window.sessionStorage.setItem(joinedKey(sessionId), String(part));
  } catch {
    /* A convenience only: without it the ordinary Join button still works. */
  }
}

/**
 * 302 — the join controls of an external-video class.
 *
 * ⚠️  NO MEETING LINK IS IN THIS PAGE OR ITS DATA. Every button is a POST to
 *     the checked join route, which confirms the seat and the release window
 *     (and the device, when `enableSingleDeviceLiveJoin` is on), then asks the
 *     database which part to send this person to. The link reaches only an
 *     authorised browser, in the 303 — and is then visible in the provider's
 *     own tab, which no external-room handoff can prevent.
 *     The `part` a continuation button sends is a request the database
 *     honours only for the next part, near its start.
 *
 * When the next part opens while the page is open, every enrolled person —
 * learners and the mentor alike — gets an explicit continuation dialog.
 * Dismissing it leaves the same action on the page. A late joiner simply
 * sees the current class action.
 */
export default function ExternalJoinControls({
  sessionId,
  partCount,
  currentPart,
  nextPart,
  nextPartAt,
}: {
  sessionId: string;
  partCount: number;
  currentPart: number;
  nextPart: number | null;
  nextPartAt: string | null;
}) {
  const router = useRouter();
  const [now, setNow] = useState(() => Date.now());
  const [promptPart, setPromptPart] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState(false);
  // The highest part this tab has already joined: never prompt for it again.
  const [handled, setHandled] = useState(0);
  const joinButton = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const refreshedPart = useRef(0);
  const dismissedPart = useRef<number | null>(null);
  const action = `/api/sessions/${sessionId}/external-meeting`;
  const multiPart = partCount > 1;

  useEffect(() => {
    if (!nextPart) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [nextPart]);

  // Came back after the class moved on without this tab.
  useEffect(() => {
    const part = promptOnLoad(currentPart, readJoined(sessionId));
    if (part !== null && dismissedPart.current !== part) {
      setPromptPart(part);
      setDismissed(false);
    }
  }, [currentPart, sessionId]);

  const view = continuationView(now, nextPart, nextPartAt);
  // The local clock gives the screen an immediate accurate label. Refreshing
  // once at each transition then obtains the server's next-part schedule, so
  // a tab left open through Part 2 cannot remain stuck on a Part-2 label at
  // the Part-3 boundary.
  const livePart = view.kind === "due" ? view.part : currentPart;
  useEffect(() => {
    const duePart = refreshDuePart(view, refreshedPart.current);
    if (duePart === null) return;
    refreshedPart.current = duePart;
    router.refresh();
  }, [router, view]);
  useEffect(() => {
    if (view.kind === "due" && view.part > handled && promptPart !== view.part) {
      setPromptPart(view.part);
      setDismissed(false);
    }
  }, [view.kind, view.kind === "due" ? view.part : null, promptPart, handled]); // eslint-disable-line react-hooks/exhaustive-deps

  const dialogOpen = promptPart !== null && !dismissed;
  const dismissPrompt = useCallback(() => {
    if (promptPart !== null) dismissedPart.current = promptPart;
    setDismissed(true);
  }, [promptPart]);
  useEffect(() => {
    if (!dialogOpen) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    joinButton.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        dismissPrompt();
        return;
      }
      if (e.key !== "Tab") return;
      const focusable = Array.from(
        dialog.current?.querySelectorAll<HTMLElement>("button:not([disabled]), [href], [tabindex]:not([tabindex='-1'])") ?? [],
      );
      const current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const target = trappedDialogTabTarget(focusable, current, e.shiftKey);
      if (target) {
        e.preventDefault();
        target.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      // This dialog can appear while a learner is typing in chat. Returning
      // focus to that control prevents the time-based prompt from stealing
      // their next keystroke after they choose "Not now".
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [dialogOpen, dismissPrompt]);

  function joined(part: number) {
    writeJoined(sessionId, part);
    // ⚠️  NOT IN THIS EVENT. A state change here re-renders synchronously and
    //     removes the dialog's <form> before the browser submits it, so the
    //     click would open nothing (found by the browser probe). Close the
    //     dialog once the submission has left.
    window.setTimeout(() => {
      setHandled((h) => Math.max(h, part));
      if (promptPart !== null && part >= promptPart) {
        dismissedPart.current = null;
        setPromptPart(null);
        setDismissed(false);
      }
      // Picks up the next part's start, so a third meeting is armed too.
      router.refresh();
    }, 800);
  }

  const continuationForm = (part: number, label: string, ref?: Ref<HTMLButtonElement>) => (
    <form action={action} method="post" target="_blank" onSubmit={() => joined(part)}>
      <input type="hidden" name="part" value={part} />
      <button ref={ref} type="submit" className="btn-primary inline-flex items-center gap-2">
        {label} <ArrowRight className="h-4 w-4" aria-hidden />
      </button>
    </form>
  );

  return (
    <div className="flex flex-col items-start gap-2 sm:items-end" data-external-join>
      {multiPart && (
        <span className="chip-brand" data-external-part>Part {livePart} of {partCount}</span>
      )}

      {/* The ordinary action: whatever part is live now (a late joiner lands in it). */}
      <form action={action} method="post" target="_blank" onSubmit={() => joined(livePart)}>
        <button type="submit" className="btn-primary">
          {livePart > 1 ? "Continue class" : "Join class"}
        </button>
      </form>

      {view.kind === "countdown" && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground" data-external-countdown>
          <Clock3 className="h-3.5 w-3.5" aria-hidden />
          Part {view.part} opens in {view.minutesLeft} min
        </p>
      )}

      {promptPart !== null && dismissed && (
        <div className="notice-warning w-full text-sm" role="status" data-external-continuation-banner>
          <p className="font-semibold">Part {promptPart} is ready.</p>
          <div className="mt-2">{continuationForm(promptPart, "Continue class")}</div>
        </div>
      )}

      {dialogOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center" data-external-continuation-dialog>
          <div
            ref={dialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="external-continuation-title"
            aria-describedby="external-continuation-body"
            className="card w-full max-w-md p-5 shadow-xl"
          >
            <h2 id="external-continuation-title" className="text-lg font-bold">
              Continue this class
            </h2>
            <p id="external-continuation-body" className="mt-2 text-sm text-muted-foreground">
              Part {promptPart} is ready.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              {continuationForm(promptPart!, "Continue class", joinButton)}
              <button type="button" className="btn-ghost" onClick={dismissPrompt}>
                Not now
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
