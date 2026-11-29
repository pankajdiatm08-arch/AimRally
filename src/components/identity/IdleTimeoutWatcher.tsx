"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  IDLE TIMEOUT — THE PART THE PERSON SEES
 * ═══════════════════════════════════════════════════════════════════════
 *  After the configured idle period this raises a warning with a countdown.
 *  Answer it and nothing is lost — no reload, no navigation, the half-typed
 *  question stays in the box. Ignore it and the session ends.
 *
 *  ⚠️  THIS IS NOT THE ENFORCEMENT. See src/lib/auth/idle.ts: the deadline
 *      lives in a signed cookie the server checks on every request, so
 *      closing this dialog in devtools buys nothing. What this buys is that
 *      a logout is never a surprise.
 *
 *  ⚠️  MOVING THE MOUSE DOES NOT DISMISS THE WARNING.
 *
 *      Before it appears, any real interaction resets the clock. Once it is
 *      up, only the button will do — a bumped desk or a cat on the keyboard
 *      is not evidence that anybody is reading the screen, and on a shared
 *      library terminal that distinction is the entire point of the
 *      feature. The dialog is therefore not dismissible by Escape, by
 *      clicking away, or by a close X: the two buttons are the only exits.
 *
 *  ⚠️  THE COUNTDOWN IS NOT AN `aria-live` REGION.
 *
 *      A politely-announced value that changes every second reads the
 *      remaining time over and over and drowns out everything else, which
 *      makes the feature worse for exactly the people who most need to be
 *      told what is happening. The visible timer is plain text; a separate
 *      screen-reader region announces at coarse milestones instead.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useIdentity } from "@/contexts/IdentityContext";
import { clearOfflineMaterials } from "@/lib/offline/encryptedStore";

/** Interaction that counts as "a human is here". */
const ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart"] as const;

/** Milestones the screen reader is told about, in seconds remaining. */
const ANNOUNCE_AT = [60, 30, 10];

export default function IdleTimeoutWatcher({
  idleMinutes,
  graceMinutes,
}: {
  idleMinutes: number;
  graceMinutes: number;
}) {
  const { user } = useIdentity();
  const [warning, setWarning] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(graceMinutes * 60);
  const [announcement, setAnnouncement] = useState("");
  const [ending, setEnding] = useState(false);

  /**
   * Is this the installed app rather than a browser tab?
   *
   * `null` until measured, so the first render neither counts down nor
   * assumes the exemption. iOS Safari predates `display-mode` for installed
   * web apps and reports `navigator.standalone` instead, so both are read —
   * checking only the standards-track one would time out every iPhone that
   * added the app to its home screen, which is most of them.
   */
  const [installed, setInstalled] = useState<boolean | null>(null);

  const lastActivity = useRef(Date.now());
  const lastPing = useRef(0);
  const continueButton = useRef<HTMLButtonElement>(null);
  const announced = useRef<number[]>([]);

  const idleMs = Math.max(1, idleMinutes) * 60_000;

  /**
   * Tell the server the person is still here.
   *
   * Throttled to once per half-window: renewing on every keystroke would
   * put a request behind every letter somebody types into the chat box, and
   * the deadline is minutes wide so a fresher timestamp buys nothing.
   */
  const ping = useCallback(async () => {
    const now = Date.now();
    if (now - lastPing.current < idleMs / 2) return;
    lastPing.current = now;
    try {
      await fetch("/api/auth/keep-alive", { method: "POST" });
    } catch {
      // Offline, or the server is unreachable. The local clock keeps
      // running and the cookie keeps its existing deadline; nothing here is
      // worth interrupting the person for.
    }
  }, [idleMs]);

  const endSession = useCallback(async () => {
    setEnding(true);
    try {
      // Same reasoning as SignOutButton: saved offline materials must not be
      // readable by whoever sits down next. More pressing here than on a
      // deliberate sign-out, since by definition nobody is watching.
      if (user) await clearOfflineMaterials(user.id).catch(() => undefined);
      await fetch("/api/auth/signout", { method: "POST" });
    } catch {
      /* Sign out locally regardless — see below. */
    }
    // A hard navigation, not a router push: it has to drop every cached
    // server-component render, and `?reason=idle` is what lets the login
    // page explain itself instead of just appearing.
    const next = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.href = `/login?reason=idle&next=${next}`;
  }, [user]);

  const staySignedIn = useCallback(() => {
    lastActivity.current = Date.now();
    lastPing.current = 0;      // force the renewal through the throttle
    announced.current = [];
    setWarning(false);
    setAnnouncement("");
    void ping();
  }, [ping]);

  // ── Before the warning: any interaction resets the clock ──────────────
  useEffect(() => {
    if (installed !== false) return;   // not measured yet, or exempt
    if (warning) return;       // deliberately not listening while it is up
    const onActivity = () => {
      lastActivity.current = Date.now();
      void ping();
    };
    for (const evt of ACTIVITY_EVENTS) {
      window.addEventListener(evt, onActivity, { passive: true });
    }
    return () => {
      for (const evt of ACTIVITY_EVENTS) window.removeEventListener(evt, onActivity);
    };
  }, [installed, warning, ping]);

  /**
   * Decide which kind of surface this is, once, before anything counts.
   *
   * The installed app claims its exemption instead of pinging: that call
   * clears any deadline the first page request already armed, so the app is
   * never signed out while the exemption is in flight.
   */
  useEffect(() => {
    const standalone =
      window.matchMedia?.("(display-mode: standalone)").matches === true
      || window.matchMedia?.("(display-mode: fullscreen)").matches === true
      || window.matchMedia?.("(display-mode: minimal-ui)").matches === true
      // iOS Safari's own flag for a home-screen app, which predates
      // display-mode. Missing it would time out most iPhone installs.
      || (navigator as Navigator & { standalone?: boolean }).standalone === true;

    setInstalled(standalone);
    if (standalone) {
      void fetch("/api/auth/keep-alive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ installed: true }),
      }).catch(() => undefined);
      return;
    }
    // A browser tab: one keep-alive on mount, which replaces the
    // middleware's default-window cookie with the configured one.
    void ping();
  }, [ping]);

  // ── Watch for the idle threshold ──────────────────────────────────────
  useEffect(() => {
    if (installed !== false) return;   // the installed app never counts down
    if (warning) return;
    const timer = setInterval(() => {
      if (Date.now() - lastActivity.current >= idleMs) {
        setSecondsLeft(Math.max(1, graceMinutes) * 60);
        announced.current = [];
        setWarning(true);
      }
    }, 5_000);   // 5s granularity: the window is minutes wide
    return () => clearInterval(timer);
  }, [installed, warning, idleMs, graceMinutes]);

  // ── The countdown ────────────────────────────────────────────────────
  useEffect(() => {
    if (!warning) return;
    continueButton.current?.focus();
    const timer = setInterval(() => {
      setSecondsLeft((s) => {
        const next = s - 1;
        if (next <= 0) {
          clearInterval(timer);
          void endSession();
          return 0;
        }
        const milestone = ANNOUNCE_AT.find((m) => next === m);
        if (milestone && !announced.current.includes(milestone)) {
          announced.current.push(milestone);
          setAnnouncement(`Signing out in ${milestone} seconds unless you choose to stay.`);
        }
        return next;
      });
    }, 1_000);
    return () => clearInterval(timer);
  }, [warning, endSession]);

  // ── Keep focus inside the dialog ──────────────────────────────────────
  useEffect(() => {
    if (!warning) return;
    const onKeyDown = (e: KeyboardEvent) => {
      // Escape deliberately does nothing: dismissing by reflex is not the
      // same as deciding to stay, and this dialog has consequences.
      if (e.key === "Escape") e.preventDefault();
      if (e.key !== "Tab") return;
      const focusable = Array.from(
        document.querySelectorAll<HTMLElement>("#idle-dialog button:not([disabled])")
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [warning]);

  if (!warning) return null;

  const minutes = Math.floor(secondsLeft / 60);
  const seconds = secondsLeft % 60;
  const clock = minutes > 0 ? `${minutes}:${String(seconds).padStart(2, "0")}` : `${seconds}s`;

  return (
    <>
      {/* Not a `Dialog` from ui/dialog.tsx: that primitive always renders a
          close X, and this dialog must not have a third exit. */}
      <div className="fixed inset-0 z-[60] bg-foreground/50" aria-hidden="true" />
      <div
        id="idle-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="idle-title"
        aria-describedby="idle-body"
        className="fixed left-1/2 top-1/2 z-[61] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border bg-card p-6 shadow-2xl"
      >
        <h2 id="idle-title" className="text-lg font-bold">Still there?</h2>
        <p id="idle-body" className="mt-2 text-sm text-muted-foreground">
          You have not used this tab for a while. To keep your account safe on a
          shared device, we will sign you out in{" "}
          <strong className="text-foreground">{clock}</strong>. Nothing you have
          typed will be lost if you stay.
        </p>

        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          <button
            ref={continueButton}
            type="button"
            className="btn-primary flex-1"
            disabled={ending}
            onClick={staySignedIn}
          >
            I&rsquo;m still here
          </button>
          <button
            type="button"
            className="btn-ghost flex-1"
            disabled={ending}
            onClick={() => void endSession()}
          >
            {ending ? "Signing out…" : "Sign out now"}
          </button>
        </div>

        {/* Coarse announcements only — see the note at the top of this file. */}
        <p aria-live="polite" className="sr-only">{announcement}</p>
      </div>
    </>
  );
}
