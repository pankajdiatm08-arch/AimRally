"use client";

import { useState } from "react";
import { MIN_PASSWORD_LENGTH, updatePassword } from "@/lib/auth/browser";
import FormError from "@/components/common/FormError";

/**
 * Where the reset link lands, after /auth/callback has exchanged it for a
 * session. That session is the only proof of identity here — which is why
 * this page is reachable only with one, and why the link is short-lived.
 */
export default function NewPasswordForm({ enabled }: { enabled: boolean }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  // Checked before the round trip so a typo costs nothing. `updatePassword`
  // enforces the length again — the client is not the guard.
  const mismatch = confirm.length > 0 && password !== confirm;
  const tooShort = password.length > 0 && password.length < MIN_PASSWORD_LENGTH;
  const ready = password.length >= MIN_PASSWORD_LENGTH && password === confirm;

  async function submit() {
    setBusy(true);
    setErr("");
    try {
      const message = await updatePassword(password, enabled);
      if (message) { setErr(message); return; }
      setPassword("");
      setConfirm("");
      // Hard navigation: every server component rendered before the
      // password changed is cached against the old state.
      window.location.href = "/discover";
    } catch {
      setErr("Could not update your password. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card p-6">
      <label className="label" htmlFor="new-password">New password</label>
      <input
        id="new-password" type="password" className="input"
        // `new-password` here, unlike the sign-in field: this IS the place
        // a password manager should offer to generate one.
        autoComplete="new-password"
        value={password} onChange={(e) => setPassword(e.target.value)}
        aria-describedby="password-hint"
      />
      <p id="password-hint" className="mt-1 text-sm text-muted-foreground">
        At least {MIN_PASSWORD_LENGTH} characters. A short phrase beats a
        mangled word.
      </p>

      <label className="label mt-3" htmlFor="confirm-password">Confirm it</label>
      <input
        id="confirm-password" type="password" className="input"
        autoComplete="new-password"
        value={confirm} onChange={(e) => setConfirm(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && ready) void submit(); }}
      />

      {/* Stated as it is typed, not held back until submit. */}
      {tooShort && (
        <p className="mt-2 text-sm font-medium text-urgent">
          {MIN_PASSWORD_LENGTH - password.length} more character
          {MIN_PASSWORD_LENGTH - password.length === 1 ? "" : "s"} needed.
        </p>
      )}
      {mismatch && <p className="mt-2 text-sm font-medium text-urgent">These two do not match.</p>}

      <button className="btn-primary mt-4 w-full" onClick={() => void submit()} disabled={busy || !ready}>
        {busy ? "Saving…" : "Set my password"}
      </button>
      {err && <FormError className="mt-3">{err}</FormError>}
    </div>
  );
}
