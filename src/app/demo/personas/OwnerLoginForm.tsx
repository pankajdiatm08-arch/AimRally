"use client";

import { useState } from "react";

/**
 * The owner login in front of the persona picker.
 *
 * ⚠️  IT IS NOT THE PRODUCT'S SIGN-IN AND MUST NOT LOOK LIKE IT. The real
 *     `/login` uses a magic link and OTP; a username-and-password box was
 *     deliberately kept off that screen (see `PersonaPicker`'s header for
 *     why). This one lives on a page that says plainly what it is.
 *
 * The username field is `autoComplete="username"` and the password
 * `current-password` so a password manager can fill them — the alternative is
 * retyping a long credential on every session, which is how people end up
 * choosing a short one.
 */
export default function OwnerLoginForm() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/demo/owner-signin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const json = await res.json().catch(() => ({}));
      if (json.ok) {
        // A reload rather than client-side state: the page decides what to
        // render from the cookie, server-side, so the cookie has to be in
        // play before the picker can appear.
        window.location.reload();
        return;
      }
      setErr(json.error?.message ?? "Could not sign in.");
    } catch {
      setErr("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="card mt-6 space-y-4 p-6">
      <div>
        <label className="label" htmlFor="owner-username">Username</label>
        <input
          id="owner-username"
          className="input"
          autoComplete="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
        />
      </div>
      <div>
        <label className="label" htmlFor="owner-password">Password</label>
        <input
          id="owner-password"
          type="password"
          className="input"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
      </div>
      <button className="btn-primary w-full" disabled={busy || !username || !password}>
        {busy ? "Checking…" : "Sign in"}
      </button>
      {err && (
        <p role="alert" className="text-sm font-semibold text-destructive">{err}</p>
      )}
    </form>
  );
}
