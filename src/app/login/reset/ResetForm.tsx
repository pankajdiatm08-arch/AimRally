"use client";

import { useState } from "react";
import Link from "next/link";
import { sendPasswordReset } from "@/lib/auth/browser";
import FormError from "@/components/common/FormError";

export default function ResetForm({ enabled }: { enabled: boolean }) {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function submit() {
    setBusy(true);
    setErr("");
    try {
      const message = await sendPasswordReset(email, enabled);
      if (message) setErr(message);
      else setSent(true);
    } catch {
      setErr("Could not send the email. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  /**
   * ⚠️  THE SAME ANSWER WHETHER OR NOT THE ACCOUNT EXISTS.
   *
   *     "No account with that email" would make this form an
   *     account-existence oracle: anybody could test whether a person is
   *     on the platform, which for a platform where mentors are named public
   *     figures is a real privacy leak. `sendPasswordReset` never reports
   *     a miss, and this copy is careful to say "if" rather than implying
   *     one was definitely sent.
   */
  if (sent) {
    return (
      <div className="card border-l-4 border-l-success p-6">
        <p className="text-base font-semibold text-success">Check your email</p>
        <p className="mt-2 text-sm text-foreground">
          If an account uses <strong>{email}</strong>, a link to set a new
          password is on its way. It expires shortly, so use it soon.
        </p>
        <p className="mt-4 text-sm text-muted-foreground">
          Nothing arrived? It may be a different address — or you may not
          have set a password, in which case{" "}
          <Link href="/login" className="font-semibold text-primary underline">a sign-in link</Link> will
          get you in.
        </p>
      </div>
    );
  }

  return (
    <div className="card p-6">
      <label className="label" htmlFor="reset-email">Email</label>
      <input
        id="reset-email" type="email" className="input" placeholder="you@example.com"
        autoComplete="email" value={email}
        onChange={(e) => setEmail(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && email) void submit(); }}
      />
      <button className="btn-primary mt-4 w-full" onClick={() => void submit()} disabled={busy || !email}>
        {busy ? "Sending…" : "Send a reset link"}
      </button>
      {err && <FormError className="mt-3">{err}</FormError>}
      <p className="mt-4 text-center text-sm">
        <Link href="/login" className="font-semibold text-primary underline">Back to sign in</Link>
      </p>
    </div>
  );
}
