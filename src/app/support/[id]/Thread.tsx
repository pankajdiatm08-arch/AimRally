"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { SupportMessage, SupportStatus } from "@/lib/db";

const SENDER_LABEL: Record<SupportMessage["senderKind"], string> = {
  user: "You",
  admin: "Support",
  bot: "Automated answer",
  system: "System",
};

/* Whole class strings in a lookup, never built from the kind (Tailwind
   cannot see a template literal). Admin and system keep the green they had. */
const SENDER_SURFACE: Record<SupportMessage["senderKind"], string> = {
  user: "border-border bg-card",
  bot: "border-primary/25 border-l-4 border-l-primary bg-accent text-accent-foreground",
  admin: "border-success/30 border-l-4 border-l-success bg-card",
  system: "border-success/30 border-l-4 border-l-success bg-card",
};

/**
 * Only rendered for `email_delivery_status !== "not_applicable"` — i.e. a
 * staff reply that was meant to reach a guest by email. An ordinary
 * signed-in learner's thread never touches an email provider, so it never
 * shows any of this.
 */
function EmailDeliveryNote({
  message,
  canRetry,
  retrying,
  onRetry,
}: {
  message: SupportMessage;
  canRetry: boolean;
  retrying: boolean;
  onRetry: () => void;
}) {
  if (message.emailDeliveryStatus === "not_applicable") return null;

  if (message.emailDeliveryStatus === "delivered") {
    return <p className="mt-2 text-xs text-success">Delivery confirmed by the email provider.</p>;
  }
  if (message.emailDeliveryStatus === "accepted") {
    return (
      <p className="mt-2 text-xs text-success">
        Accepted by the email provider
        {message.emailDeliveryAttemptCount > 1 ? ` after ${message.emailDeliveryAttemptCount} attempts` : ""}.
      </p>
    );
  }
  if (message.emailDeliveryStatus === "failed" || message.emailDeliveryStatus === "bounced") {
    const retryAt = message.emailDeliveryNextRetryAt
      ? Date.parse(message.emailDeliveryNextRetryAt)
      : 0;
    const waiting = Number.isFinite(retryAt) && retryAt > Date.now();
    return (
      <div className="mt-2 text-xs text-destructive">
        <p>
          Email {message.emailDeliveryStatus === "bounced" ? "bounced" : "failed"}
          {message.emailDeliveryError ? `: ${message.emailDeliveryError}` : ""}. The guest may not have seen this reply.
        </p>
        {canRetry && (
          <button
            type="button"
            className="btn-ghost mt-2 text-xs"
            disabled={retrying || waiting}
            onClick={onRetry}
          >
            {retrying ? "Retrying…" : waiting ? "Retry available shortly" : "Retry email"}
          </button>
        )}
      </div>
    );
  }
  const attemptedAt = message.emailDeliveryAttemptedAt
    ? Date.parse(message.emailDeliveryAttemptedAt)
    : 0;
  const stale = Number.isFinite(attemptedAt) && attemptedAt > 0 &&
    attemptedAt + 15 * 60 * 1000 <= Date.now();
  return (
    <div className="mt-2 text-xs text-urgent">
      <p>{stale ? "Email status has been pending unusually long." : "Email send is pending."}</p>
      {canRetry && stale && (
        <button
          type="button"
          className="btn-ghost mt-2 text-xs"
          disabled={retrying}
          onClick={onRetry}
        >
          {retrying ? "Checking and retrying…" : "Safely retry pending email"}
        </button>
      )}
    </div>
  );
}

/**
 * A support thread.
 *
 * ⚠️  A BOT MESSAGE IS LABELLED AS ONE. Somebody deciding whether their
 *     refund question was actually understood needs to know whether a human
 *     read it — presenting a keyword match as "Support" would be a small
 *     lie with real consequences on a money question.
 */
export default function Thread({
  conversationId,
  messages,
  status,
  canClose,
  canManageEmail,
}: {
  conversationId: string;
  messages: SupportMessage[];
  status: SupportStatus;
  canClose: boolean;
  canManageEmail: boolean;
}) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [closing, setClosing] = useState(false);
  const [reason, setReason] = useState("");
  const [retryingMessageId, setRetryingMessageId] = useState<string | null>(null);

  const closed = status === "closed";

  async function send() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/support/${conversationId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: body.trim() }),
      });
      const json = await res.json();
      if (json.ok) {
        setBody("");
        router.refresh();
      } else {
        setErr(json.error?.message ?? "Could not send that.");
      }
    } catch {
      setErr("Could not reach the server. Your message was not sent.");
    } finally {
      setBusy(false);
    }
  }

  async function close() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/support/${conversationId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const json = await res.json();
      if (json.ok) {
        setClosing(false);
        router.refresh();
      } else {
        setErr(json.error?.message ?? "Could not close it.");
      }
    } catch {
      setErr("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  async function retryEmail(messageId: string) {
    setRetryingMessageId(messageId);
    setErr("");
    try {
      const response = await fetch(`/api/support/${conversationId}/email/retry`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId }),
      });
      const json = await response.json();
      if (!json.ok) setErr(json.error?.message ?? "Could not retry that email.");
      router.refresh();
    } catch {
      setErr("Could not reach the email service.");
    } finally {
      setRetryingMessageId(null);
    }
  }

  return (
    <>
      <ol className="space-y-3">
        {/*
          Who wrote it, by surface as well as by the label: your own message
          is plain white, support's reply a white card with a solid leaf edge,
          and an automated answer the brand "for your information" tint with
          an indigo edge. 9 Oct: the edges are solid because these sit on the
          brand panel, where an alpha tint went muddy.
        */}
        {messages.map((m) => (
          <li
            key={m.id}
            className={`rounded-xl border p-4 ${SENDER_SURFACE[m.senderKind]}`}
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-sm font-bold">{SENDER_LABEL[m.senderKind]}</span>
              <span className="text-xs text-muted-foreground">
                {new Date(m.createdAt).toLocaleString("en-IN", {
                  dateStyle: "medium", timeStyle: "short",
                })}
              </span>
            </div>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm">{m.body}</p>
            {m.senderKind === "bot" && (
              <p className="mt-2 text-sm text-accent-foreground">
                Matched from our help pages, not written by a person. If it does
                not answer your question, reply and somebody will read it.
              </p>
            )}
            <EmailDeliveryNote
              message={m}
              canRetry={canManageEmail}
              retrying={retryingMessageId === m.id}
              onRetry={() => void retryEmail(m.id)}
            />
          </li>
        ))}
      </ol>

      {closed ? (
        <p className="mt-5 rounded-xl border border-border bg-card p-4 text-sm text-foreground">
          This conversation is closed. If it comes up again, start a new one —
          we keep this thread either way.
        </p>
      ) : (
        <div className="card mt-5 p-5">
          <label className="label" htmlFor="reply">Your reply</label>
          <textarea
            id="reply"
            className="input min-h-24"
            value={body}
            maxLength={4000}
            onChange={(e) => setBody(e.target.value)}
          />
          <div className="mt-3 flex flex-wrap gap-2">
            <button className="btn-primary" onClick={() => void send()} disabled={busy || !body.trim()}>
              {busy ? "Sending…" : "Send"}
            </button>
            {canClose && !closing && (
              <button className="btn-ghost" onClick={() => setClosing(true)}>
                Close this
              </button>
            )}
          </div>

          {closing && (
            <div className="mt-4 border-t border-border pt-4">
              <label className="label" htmlFor="close-reason">Why are you closing it?</label>
              <input
                id="close-reason"
                className="input"
                value={reason}
                placeholder="Refund landed, nothing further needed"
                onChange={(e) => setReason(e.target.value)}
              />
              <p className="mt-1 text-sm text-muted-foreground">
                Kept on the record, so say what actually fixed it.
              </p>
              <div className="mt-3 flex gap-2">
                <button
                  className="btn-primary text-sm"
                  onClick={() => void close()}
                  disabled={busy || reason.trim().length < 5}
                >
                  Close it
                </button>
                <button className="btn-ghost text-sm" onClick={() => setClosing(false)}>
                  Keep it open
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}
    </>
  );
}
