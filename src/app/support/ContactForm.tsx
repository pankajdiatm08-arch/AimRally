"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { SupportCategory, SupportFaq } from "@/lib/db";
import SheetSelect from "@/components/ui/SheetSelect";

import { useTerms } from "@/components/terminology/TerminologyProvider";

const SENSITIVE_PATTERN =
  /(?:\botp\b|one[- ]?time code|password|passcode|cvv|card\s*(?:number|no)|upi\s*pin|access[_ -]?token|api[_ -]?key|secret[_ -]?key|private[_ -]?key|bearer\s+[a-z0-9._~-]+)/i;

/**
 * Browser-side inbox notification via FormSubmit (called directly from the
 * browser, not through our server, because FormSubmit rejects server IPs).
 * Requires `https://formsubmit.co` in the CSP connect-src.
 */
async function notifyInboxFromBrowser(p: {
  category: string;
  subject: string;
  message: string;
  name?: string;
  email?: string;
}): Promise<boolean> {
  if (SENSITIVE_PATTERN.test(`${p.subject}\n${p.message}`)) {
    return false;
  }

  try {
    const endpoint = new URL("https://formsubmit.co");
    endpoint.pathname = "/ajax/8a5b9dd245babcde7df16aa20cda7cd9";

    const replyEmail = p.email?.trim() || "noreply@aimrally.com";
    const res = await fetch(endpoint.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        name: p.name?.trim() || "AimRally user",
        email: replyEmail,
        category: p.category,
        subject: p.subject,
        message: p.message,
        _subject: `[AimRally support] ${p.subject}`,
        _template: "table",
        _captcha: "false",
        ...(p.email?.trim() ? { _replyto: p.email.trim() } : {}),
      }),
    });

    if (!res.ok) return false;
    const json = (await res.json().catch(() => ({}))) as { success?: unknown };
    return json.success === true || json.success === "true";
  } catch {
    return false;
  }
}

/**
 * Contact support, with the FAQ in the way on purpose.
 *
 * ⚠️  MATCHING ANSWERS ARE SHOWN AS YOU TYPE, ABOVE THE SEND BUTTON. Not to
 *     deflect — the send button stays enabled throughout — but because a
 *     person who gets their answer in four seconds is better served than one
 *     who waits a day for the same sentence.
 *
 *     Deterministic keyword matching, not a model. A support assistant that
 *     invents an answer about somebody's refund is worse than no assistant,
 *     and this one can only ever return text an admin wrote.
 */
export default function ContactForm({
  faqs,
  signedIn,
  fallbackEnabled,
  initial = null,
}: {
  faqs: SupportFaq[];
  signedIn: boolean;
  fallbackEnabled: boolean;
  /** 259: a change request arrives pre-filled, with the entity in `context`. */
  initial?: { category: SupportCategory; subject: string; message: string; context?: Record<string, unknown> } | null;
}) {
  const terms = useTerms();
  const categories: { value: SupportCategory; label: string }[] = [
    { value: "general", label: "Something else" },
    { value: "account", label: "My account or signing in" },
    { value: "payments", label: "A payment or refund" },
    { value: "class", label: `A ${terms.sessionLower} I joined` },
    { value: "mentor", label: `A ${terms.partner}` },
    { value: "safety", label: "Safety or someone's behaviour" },
    { value: "technical", label: "Something is broken" },
    // ⚠️  V17 FIX: "institution" was added to this dropdown with no matching
    //     entry in SupportCategory or the database CHECK constraint
    //     (035_support_center.sql) — submitting it would fail at the
    //     database, not just typecheck. Removed rather than adding an
    //     unrequested migration for a category nobody asked for; an
    //     institution/cohort question fits "general" until one is.
  ];
  const router = useRouter();
  const [category, setCategory] = useState<SupportCategory>(initial?.category ?? "general");
  const [subject, setSubject] = useState(initial?.subject ?? "");
  const [message, setMessage] = useState(initial?.message ?? "");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [sent, setSent] = useState(false);
  const [nativeFailed, setNativeFailed] = useState(false);
  const [fallbackBusy, setFallbackBusy] = useState(false);

  /** Keyword overlap against what they have typed so far. */
  const suggestions = useMemo(() => {
    const words = `${subject} ${message}`
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 3);

    if (words.length === 0) return [];

    return faqs
      .map((f) => {
        const haystack = `${f.question} ${f.answer} ${f.keywords.join(" ")}`.toLowerCase();
        const score =
          words.filter((w) => haystack.includes(w)).length +
          (f.category === category ? 1 : 0);
        return { faq: f, score };
      })
      .filter((s) => s.score > 1)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map((s) => s.faq);
  }, [faqs, subject, message, category]);

  async function send() {
    setBusy(true);
    setErr("");
    setNativeFailed(false);
    try {
      const res = await fetch("/api/support", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category,
          subject: subject.trim(),
          message: message.trim(),
          // Which class or pool a change request is about, so staff never
          // have to ask (259). Absent on an ordinary message.
          ...(initial?.context ? { context: initial.context } : {}),
          ...(signedIn ? {} : { name: name.trim() || undefined, email: email.trim() }),
        }),
      });
      const json = await res.json();
      if (json.ok) {
        if (fallbackEnabled) {
          void notifyInboxFromBrowser({
            name: name.trim() || undefined,
            email: signedIn ? undefined : email.trim(),
            category,
            subject: subject.trim(),
            message: message.trim(),
          });
        }
        setSent(true);
        router.refresh();
      } else {
        setErr(json.error?.message ?? "Could not send that. Nothing was lost — try again.");
        setNativeFailed(true);
      }
    } catch {
      setErr("Could not reach the server. Nothing was sent.");
      setNativeFailed(true);
    } finally {
      setBusy(false);
    }
  }

  async function sendFallback() {
    if (!fallbackEnabled || signedIn || !ready) return;
    setFallbackBusy(true);
    setErr("");
    try {
      if (SENSITIVE_PATTERN.test(`${subject}\n${message}`)) {
        setErr(
          "Your message mentions something sensitive (like a password, OTP or card detail). Please describe the problem without it and try again."
        );
        return;
      }
      const accepted = await notifyInboxFromBrowser({
        category,
        subject: subject.trim(),
        message: message.trim(),
        name: name.trim() || undefined,
        email: email.trim(),
      });
      if (accepted) {
        setSent(true);
      } else {
        setErr("The email could not be sent. Try again in a few minutes.");
      }
    } catch {
      setErr("Email is unavailable right now. Try again in a few minutes.");
    } finally {
      setFallbackBusy(false);
    }
  }

  if (sent) {
    return (
      <div className="notice-success p-5">
        <p className="font-bold">We have it.</p>
        <p className="mt-1">
          {signedIn
            ? "You will get a reply here and by notification. It is in your list below."
            : `We will reply to ${email}. Keep an eye on your spam folder.`}
        </p>
      </div>
    );
  }

  const ready =
    subject.trim().length >= 3 &&
    message.trim().length >= 10 &&
    (signedIn || /.+@.+\..+/.test(email.trim()));

  return (
    /* The heading ("Tell us what happened") and its icon are drawn by the
       brand SectionPanel the page puts this card on (9 Oct). */
    <div className="card p-5">
      <div>
        <label className="label" htmlFor="sup-category">What is it about?</label>
        <SheetSelect
          id="sup-category"
          label="What is it about?"
          value={category}
          onValueChange={(next) => setCategory(next as SupportCategory)}
          groups={[{ options: categories }]}
        />
      </div>

      <div className="mt-3">
        <label className="label" htmlFor="sup-subject">One line summary</label>
        <input
          id="sup-subject"
          className="input"
          value={subject}
          maxLength={160}
          placeholder="Refund for a class that did not happen"
          onChange={(e) => setSubject(e.target.value)}
        />
      </div>

      <div className="mt-3">
        <label className="label" htmlFor="sup-message">What happened?</label>
        <textarea
          id="sup-message"
          className="input min-h-32"
          value={message}
          maxLength={4000}
          placeholder="Dates, amounts and class names help us answer in one reply rather than three."
          onChange={(e) => setMessage(e.target.value)}
        />
      </div>

      {!signedIn && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="sup-name">Your name (optional)</label>
            <input
              id="sup-name"
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div>
            <label className="label" htmlFor="sup-email">Your email</label>
            <input
              id="sup-email"
              type="email"
              className="input"
              value={email}
              placeholder="you@example.com"
              onChange={(e) => setEmail(e.target.value)}
            />
            <p className="mt-1 text-sm text-muted-foreground">
              We need somewhere to reply. You do not need an account.
            </p>
          </div>
        </div>
      )}

      {/* Above the button, and the button stays enabled. Offering an answer
          is not the same as refusing to take the message. */}
      {suggestions.length > 0 && (
        /* The brand tint, the house "for your information" notice. It was a
           hardcoded sky blue that exists nowhere else in the system. */
        <div className="notice-info mt-4 p-4">
          <p className="text-sm font-bold">
            This might already answer it
          </p>
          <ul className="mt-2 space-y-2">
            {suggestions.map((f) => (
              <li key={f.key} className="text-sm">
                <p className="font-semibold">{f.question}</p>
                <p className="mt-0.5">{f.answer}</p>
                {f.href && (
                  <a href={f.href} className="mt-0.5 inline-block rounded font-semibold underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
                    Take me there
                  </a>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm">
            Still not right? Send it anyway — a person will read it.
          </p>
        </div>
      )}

      <button className="btn-primary mt-4 w-full" onClick={() => void send()} disabled={busy || !ready}>
        {busy ? "Sending…" : "Send to support"}
      </button>

      {nativeFailed && fallbackEnabled && !signedIn && (
        <div className="notice-warning mt-4 p-4">
          <p className="font-bold">Our message form is not working right now</p>
          <p className="mt-1">
            You can send this by email instead. Describe the problem in general terms
            and never include a password, OTP, card detail or access secret.
          </p>
          <button
            type="button"
            className="btn-secondary mt-3"
            disabled={fallbackBusy || !ready}
            onClick={() => void sendFallback()}
          >
            {fallbackBusy ? "Sending by email…" : "Send by email instead"}
          </button>
        </div>
      )}

      {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}
    </div>
  );
}