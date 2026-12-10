"use client";
import { terms } from "@/config/terminology";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { ChatMessage, ChatSettings, PulseSignal, PulseSummary } from "@/lib/db";
import type { JoinTicket } from "@/lib/live";
import { Gauge, MessageSquare, MonitorCog, Radio } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import SheetSelect from "@/components/ui/SheetSelect";
import VideoRoomLauncher from "./VideoRoomLauncher";
import SessionContinuityPanel from "@/components/v22/SessionContinuityPanel";

const PULSE_OPTIONS: { signal: PulseSignal; label: string; hint: string }[] = [
  { signal: "following", label: "Following", hint: "All good" },
  { signal: "too_fast", label: "Too fast", hint: "Slow down" },
  { signal: "too_slow", label: "Too slow", hint: "Speed up" },
  { signal: "lost", label: "Lost", hint: "I've fallen behind" },
  { signal: "repeat_that", label: "Repeat that", hint: "Say it again" },
  { signal: "louder", label: "Louder", hint: "Can't hear" },
];

const SIGNAL_LABEL: Record<string, string> = {
  following: "following",
  too_fast: "say too fast",
  too_slow: "say too slow",
  lost: "are lost",
  louder: "can't hear",
  repeat_that: "want that repeated",
};

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE LIVE ROOM
 * ═══════════════════════════════════════════════════════════════════════
 *  Polling, not websockets. Deliberate: Supabase Realtime is barred from
 *  business logic by the portability seams, and a 3-second poll on a room
 *  of twenty is a rounding error against the video itself. Websockets can
 *  come later behind the same props.
 *
 *  ⚠️  THE HEARTBEAT IS WHAT EARNS ATTENDANCE, and therefore the
 *      certificate and the recording. It is separate from the chat poll so
 *      a chat failure cannot silently stop somebody's presence being
 *      recorded — they would sit through the whole session and be marked
 *      absent.
 */
export default function LiveRoom({
  sessionId,
  isMentor,
  joinUrl,
  inProduct,
  linkSecurity,
  initialChat,
  initialSettings,
  initialPulse,
  chatEnabled,
  pulseEnabled,
  reconnectEnabled,
  screenShareAvailable,
  scratchpadEnabled,
  actionPlansEnabled,
  externalVideoProvider = null,
}: {
  sessionId: string;
  isMentor: boolean;
  joinUrl: string | null;
  inProduct: boolean;
  linkSecurity: JoinTicket["security"];
  initialChat: ChatMessage[];
  initialSettings: ChatSettings | null;
  initialPulse: PulseSummary;
  chatEnabled: boolean;
  pulseEnabled: boolean;
  reconnectEnabled: boolean;
  screenShareAvailable: boolean;
  scratchpadEnabled: boolean;
  actionPlansEnabled: boolean;
  /** A private, gated Zoom/Meet handoff is shown above this workspace. */
  externalVideoProvider?: string | null;
}) {
  const router = useRouter();
  const [messages, setMessages] = useState(initialChat);
  const [settings, setSettings] = useState(initialSettings);
  const [pulse, setPulse] = useState(initialPulse);
  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [myPulse, setMyPulse] = useState<PulseSignal | null>(null);
  const [err, setErr] = useState("");
  const [ending, setEnding] = useState(false);
  const [presentSeconds, setPresentSeconds] = useState<number | null>(null);
  const feedRef = useRef<HTMLOListElement>(null);

  // ── Heartbeat. Every 30s, independent of everything else. ────────────
  useEffect(() => {
    // A background platform tab cannot prove the learner watched a Zoom or
    // Meet call. External-class attendance is deliberately mentor-reviewed.
    if (externalVideoProvider) {
      setPresentSeconds(null);
      return;
    }

    let alive = true;

    const beat = async () => {
      try {
        const res = await fetch(`/api/sessions/${sessionId}/live`, { method: "PATCH" });
        const json = await res.json();
        if (!alive) return;
        if (json.ok) {
          setPresentSeconds(json.data.secondsPresent);
          return;
        }
        // The mentor closed the room from another tab/device — this
        // learner's client never heard about it otherwise, since chat/pulse
        // polling has no reason to notice a room state change on its own.
        // Route them into the same post-class flow `endSession()` sends the
        // mentor to, so the rating prompt is not something they have to go
        // looking for.
        if (!isMentor && String(json.error?.message ?? "").includes("ROOM_NOT_OPEN")) {
          router.push(`/sessions/${sessionId}?justFinished=1`);
        }
      } catch {
        // Silent: a missed beat costs at most one interval of credited
        // time, and an error banner over a live lecture is worse.
      }
    };

    void beat();
    const timer = setInterval(beat, 30_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [externalVideoProvider, sessionId, isMentor, router]);

  // ── Chat + pulse poll ────────────────────────────────────────────────
  const refresh = useCallback(async () => {
    try {
      if (chatEnabled) {
        const res = await fetch(`/api/sessions/${sessionId}/chat`);
        const json = await res.json();
        if (json.ok) {
          setMessages(json.data.messages);
          setSettings(json.data.settings);
        }
      }
      if (pulseEnabled) {
        const res = await fetch(`/api/sessions/${sessionId}/pulse`);
        const json = await res.json();
        if (json.ok) setPulse({ total: json.data.total, signals: json.data.signals });
      }
    } catch {
      // Same reasoning as the heartbeat.
    }
  }, [sessionId, chatEnabled, pulseEnabled]);

  useEffect(() => {
    const timer = setInterval(refresh, 3000);
    return () => clearInterval(timer);
  }, [refresh]);

  // Only autoscroll when already near the bottom — yanking the view away
  // from somebody reading back is the classic live-chat annoyance.
  useEffect(() => {
    const el = feedRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    if (nearBottom) el.scrollTop = el.scrollHeight;
  }, [messages]);

  async function send() {
    const body = draft.trim();
    if (!body) return;
    setErr("");

    try {
      const res = await fetch(`/api/sessions/${sessionId}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body, replyTo }),
      });
      const json = await res.json();
      if (json.ok) {
        setDraft("");
        setReplyTo(null);
        await refresh();
      } else {
        // Each chat refusal has its own code and its own sentence. A
        // message that just vanishes reads as a broken product and gets
        // asked about out loud in the same room.
        setErr(json.error?.message ?? "Could not send that.");
      }
    } catch {
      setErr("Could not reach the server. Your message was not sent.");
    }
  }

  async function sendPulse(signal: PulseSignal) {
    setMyPulse(signal);
    try {
      await fetch(`/api/sessions/${sessionId}/pulse`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signal }),
      });
      await refresh();
    } catch {
      setMyPulse(null);
    }
  }

  async function patchSettings(patch: Partial<ChatSettings>) {
    try {
      const res = await fetch(`/api/sessions/${sessionId}/chat`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const json = await res.json();
      if (json.ok) setSettings(json.data.settings);
      else setErr(json.error?.message ?? "Could not change that.");
    } catch {
      setErr("Could not reach the server.");
    }
  }

  async function hide(messageId: string) {
    const reason = window.prompt("Why are you removing this? (kept for review)");
    if (!reason || reason.trim().length < 3) return;

    try {
      await fetch(`/api/sessions/${sessionId}/chat`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId, reason: reason.trim() }),
      });
      await refresh();
    } catch {
      setErr("Could not reach the server.");
    }
  }

  async function endSession() {
    if (ending || !window.confirm("End the class, close the room for everyone, and mark it delivered?")) return;
    setEnding(true);
    setErr("");

    try {
      const res = await fetch(`/api/sessions/${sessionId}/live`, { method: "DELETE" });
      const json = await res.json();
      if (!json.ok) {
        setErr(json.error?.message ?? "Could not close the room. Please try again.");
        return;
      }

      if (json.data?.requiresManualAttendanceReview === true) {
        router.push(`/sessions/${sessionId}#attendance`);
        return;
      }

      // Closing a native room and finishing the class are one action in this
      // UI. Leaving status=live here made the dashboard advertise Live now
      // after the mentor had already closed the room.
      const completed = await fetch(`/api/sessions/${sessionId}/complete`, { method: "POST" });
      const completion = await completed.json();
      if (!completion.ok) {
        setErr(`The room is closed, but the class is not finished yet: ${completion.error?.message ?? "try Mark class complete on the class details page."}`);
        return;
      }
      router.push(`/sessions/${sessionId}`);
      router.refresh();
    } catch {
      setErr("Could not reach the server. Check the class before trying again.");
    } finally {
      setEnding(false);
    }
  }

  const canPost = settings ? settings.enabled && settings.postingEnabled : true;
  const canReply = settings ? settings.repliesEnabled || isMentor : true;

  return (
    <div className={externalVideoProvider ? "grid gap-6" : "grid gap-6 lg:grid-cols-[1fr_22rem]"}>
      {/* ── Stage ──────────────────────────────────────────────────── */}
      <div>
        {inProduct && !externalVideoProvider ? (
          /* 9 Oct: the brand panel tint (the accent tint was all but the
             canvas) with a solid icon chip — the room is the place this page
             is about, so it reads as a place, at full ink strength. */
          <div className="section-panel section-panel-brand flex min-h-64 flex-col items-center justify-center p-8 text-center text-foreground">
            <span className="section-panel-icon" aria-hidden>
              <Radio className="h-5 w-5" />
            </span>
            <p className="mt-3 font-bold">You are in the room</p>
            {/* Said plainly rather than hidden. Somebody expecting video who
                sees a blank box assumes it is broken. */}
            {/* One message, no contradiction (outside review, 9 Oct): it said
                "no video" beside "Use audio-first" and a "Louder" button. With
                no video of its own the room offers neither; a call link the
                partner set is shown above the room by the page. */}
            <p className="mt-2 max-w-md text-sm">
              This room is for chat and pace signals. It has no video of its own: your {terms.partnerLower} teaches here in the chat, or on the call link shown above if they set one.
            </p>
            {presentSeconds !== null && (
              <p className="mt-4 text-sm">
                You have been here {Math.floor(presentSeconds / 60)} min. Attendance
                counts time in the room, not opening the page.
              </p>
            )}
          </div>
        ) : !inProduct && joinUrl ? (
          <VideoRoomLauncher
            sessionId={sessionId}
            initialUrl={joinUrl}
            initialSecurity={linkSecurity}
            reconnectEnabled={reconnectEnabled}
            screenShareAvailable={screenShareAvailable}
          />
        ) : null}

        {/* ── Pulse ────────────────────────────────────────────────── */}
        {pulseEnabled && !isMentor && (
          <SectionPanel
            tone="brand"
            icon={Gauge}
            title="How is the pace?"
            description={<>Your {terms.partnerLower} sees the totals, never who sent what.</>}
            className="mt-5"
          >
            {/* 9 Oct: 44px targets, and the chosen signal is filled indigo
                (the selected state), not a 10% wash with indigo text. */}
            <div className="flex flex-wrap gap-2">
              {/* "Louder" only where there is sound to turn up. */}
              {PULSE_OPTIONS.filter((o) => !(inProduct && !externalVideoProvider && o.signal === "louder")).map((o) => (
                <button
                  key={o.signal}
                  type="button"
                  onClick={() => void sendPulse(o.signal)}
                  aria-pressed={myPulse === o.signal}
                  title={o.hint}
                  className={`min-h-11 rounded-xl border px-3 py-2 text-sm transition-colors ${
                    myPulse === o.signal
                      ? "border-primary bg-primary font-bold text-primary-foreground"
                      : "border-input bg-card font-medium text-foreground hover:border-primary/60 hover:bg-accent"
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </SectionPanel>
        )}

        <SessionContinuityPanel
          sessionId={sessionId}
          isMentor={isMentor}
          scratchpadEnabled={scratchpadEnabled}
          actionPlansEnabled={actionPlansEnabled}
        />

        {/* ── Mentor console ───────────────────────────────────────── */}
        {isMentor && (
          /* 9 Oct colour pass: the console on a brand panel, its controls in
             one white card on it. Nothing here overlays the room above. */
          <SectionPanel tone="brand" icon={MonitorCog} title={`${terms.partner} console`} className="mt-5">
          <div className="card p-5">
            {pulseEnabled && (
              <div>
                <p className="text-sm font-semibold">The room right now</p>
                {pulse.total === 0 ? (
                  <p className="mt-1 text-sm text-muted-foreground">
                    No signals yet. Silence is not the same as everyone
                    following, so it is worth asking.
                  </p>
                ) : (
                  <ul className="mt-1 space-y-1 text-sm">
                    {pulse.signals.map((s) => (
                      <li key={s.signal}>
                        <strong>{s.count}</strong> of {pulse.total}{" "}
                        {SIGNAL_LABEL[s.signal] ?? s.signal}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {chatEnabled && settings && (
              <div className="mt-4 space-y-2 border-t border-border pt-4 first:mt-0 first:border-t-0 first:pt-0">
                <p className="text-sm font-semibold">Chat</p>
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="h-5 w-5 shrink-0 accent-brand"
                    checked={settings.enabled}
                    onChange={(e) => void patchSettings({ enabled: e.target.checked })}
                  />
                  Chat on
                </label>
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="h-5 w-5 shrink-0 accent-brand"
                    checked={settings.postingEnabled}
                    disabled={!settings.enabled}
                    onChange={(e) => void patchSettings({ postingEnabled: e.target.checked })}
                  />
                  Allow new messages{" "}
                  <span className="text-sm text-muted-foreground">(off: read-only, earlier messages stay)</span>
                </label>
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="h-5 w-5 shrink-0 accent-brand"
                    checked={settings.repliesEnabled}
                    disabled={!settings.enabled}
                    onChange={(e) => void patchSettings({ repliesEnabled: e.target.checked })}
                  />
                  Allow learners to reply to each other
                </label>
                {/* The label beside the control, not around it: a SheetSelect
                    is two controls (the select, and its phone trigger), and a
                    wrapping label would name only the first — the one hidden
                    on a phone. The htmlFor/id pair names the select. */}
                <div className="flex items-center gap-2 text-sm">
                  <label htmlFor="chat-cooldown">Slow mode</label>
                  <SheetSelect
                    id="chat-cooldown"
                    label="Slow mode"
                    className="w-auto py-1"
                    value={String(settings.cooldownSeconds)}
                    onValueChange={(next) => void patchSettings({ cooldownSeconds: Number(next) })}
                    groups={[{ options: [{ value: "0", label: "off" }, { value: "5", label: "5s" }, { value: "10", label: "10s" }, { value: "30", label: "30s" }] }]}
                  />
                </div>
              </div>
            )}

            <button className="btn-danger mt-5" disabled={ending} onClick={() => void endSession()}>
              {ending ? "Ending class…" : externalVideoProvider ? "Close room and review attendance" : "End class and mark delivered"}
            </button>
            {err && <p role="alert" className="notice-error mt-3">{err}</p>}
            <p className="mt-1 text-sm text-muted-foreground">
              {externalVideoProvider
                ? "External video attendance is reviewed manually after class; save that review before completing the class."
                : "Marks everyone who was present for at least half the class as attended. That is what earns their certificate."}
            </p>
          </div>
          </SectionPanel>
        )}
      </div>

      {/* ── Chat ───────────────────────────────────────────────────── */}
      {chatEnabled && (
        /* The chat stays a white reading surface; its heading row carries
           the brand chip and a solid indigo edge, so it is not a grey box. */
        <aside className="card flex max-h-[38rem] flex-col border-t-4 border-t-primary">
          <div className="flex items-center gap-2 border-b border-border p-3">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground" aria-hidden>
              <MessageSquare className="h-4 w-4" />
            </span>
            <h2 className="text-sm font-bold">Chat</h2>
          </div>

          <ol ref={feedRef} className="flex-1 space-y-3 overflow-y-auto p-3" aria-live="polite">
            {messages.length === 0 && (
              <li className="text-sm text-muted-foreground">Nothing said yet.</li>
            )}
            {messages.map((m) => (
              <li key={m.id} className="text-sm">
                <div className="flex items-baseline gap-2">
                  <span className={`font-semibold ${m.isMentor ? "text-primary" : ""}`}>
                    {m.authorName ?? "Someone"}
                    {m.isMentor ? ` (${terms.partnerLower})` : ""}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {new Date(m.createdAt).toLocaleTimeString("en-IN", {
                      hour: "2-digit", minute: "2-digit",
                    })}
                  </span>
                </div>

                {m.replyTo && (
                  <p className="text-sm text-muted-foreground">replying to an earlier message</p>
                )}

                {/* A hidden message shows the gap, never the text. One that
                    vanishes entirely gets asked about again. */}
                <p className={`mt-0.5 break-words ${m.hidden ? "italic text-muted-foreground" : ""}`}>
                  {m.body}
                </p>

                {isMentor && !m.hidden && !m.isMentor && (
                  <div className="mt-1 flex gap-4 text-sm">
                    <button className="font-semibold text-destructive underline" onClick={() => void hide(m.id)}>Remove</button>
                    {canReply && (
                      <button className="font-semibold text-primary underline" onClick={() => setReplyTo(m.id)}>Reply</button>
                    )}
                  </div>
                )}

                {!isMentor && canReply && !m.hidden && (
                  <button className="mt-1 text-sm font-semibold text-primary underline" onClick={() => setReplyTo(m.id)}>
                    Reply
                  </button>
                )}
              </li>
            ))}
          </ol>

          <div className="border-t border-border p-3">
            {replyTo && (
              <p className="mb-1 text-sm text-muted-foreground">
                Replying —{" "}
                <button className="font-semibold text-primary underline" onClick={() => setReplyTo(null)}>cancel</button>
              </p>
            )}

            {/* Flag-off EXPLAINS rather than vanishing. A missing box is
                indistinguishable from a bug. */}
            {!canPost ? (
              <p className="text-sm text-muted-foreground">
                {settings && !settings.enabled
                  ? `The ${terms.partnerLower} has turned chat off.`
                  : "Chat is read-only right now. You can still read what has been said."}
              </p>
            ) : (
              <div className="flex gap-2">
                <label className="sr-only" htmlFor="chat-draft">Your message</label>
                <input
                  id="chat-draft"
                  className="input"
                  value={draft}
                  maxLength={2000}
                  placeholder="Ask something…"
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void send();
                    }
                  }}
                />
                <button className="btn-primary px-3" onClick={() => void send()} disabled={!draft.trim()}>
                  Send
                </button>
              </div>
            )}

            {settings && settings.cooldownSeconds > 0 && canPost && (
              <p className="mt-1 text-sm text-muted-foreground">
                Slow mode: one message every {settings.cooldownSeconds}s.
              </p>
            )}

            {/* Explains rather than vanishing. A Reply button that silently
                is not there reads as a broken layout — and the learner
                assumes it is their browser. */}
            {settings && !settings.repliesEnabled && !isMentor && canPost && (
              <p className="mt-1 text-sm text-muted-foreground">
                Replies are off for this class — post your own message instead.
              </p>
            )}

            {err && <p role="alert" className="notice-error mt-2">{err}</p>}
          </div>
        </aside>
      )}
    </div>
  );
}
