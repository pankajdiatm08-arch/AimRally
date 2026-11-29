"use client";
import { useState } from "react";

/**
 * Posts straight to `/api/admin/test-lab/login` — no client-side hashing.
 * The route hashes the supplied password itself and compares it to
 * `TEST_LOGIN_PASSWORD_SCRYPT`; sending plaintext over the wire is fine here
 * the same way any password field is, over the same TLS the real sign-in
 * uses, and it means the hash algorithm lives in exactly one place.
 */
export default function TestLoginForm() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function signIn() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/admin/test-lab/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const json = await res.json();
      if (json.ok) {
        window.location.href = json.data.redirectTo ?? "/admin/test-lab";
      } else {
        setErr(json.error?.message ?? "Could not sign in.");
      }
    } catch {
      setErr("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card mt-6 space-y-3 p-5">
      <div>
        <label className="label" htmlFor="tl-login-username">Username</label>
        <input
          id="tl-login-username"
          className="input"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoComplete="username"
        />
      </div>
      <div>
        <label className="label" htmlFor="tl-login-password">Password</label>
        <input
          id="tl-login-password"
          type="password"
          className="input"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          onKeyDown={(e) => { if (e.key === "Enter" && username && password) void signIn(); }}
        />
      </div>
      <button
        className="btn-primary w-full"
        disabled={busy || !username || !password}
        onClick={() => void signIn()}
      >
        {busy ? "Signing in…" : "Sign in"}
      </button>
      {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
    </div>
  );
}
