"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { LockKeyhole } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";

/**
 * The only door into /sales.
 *
 * ⚠️  ONE MESSAGE FOR BOTH FIELDS. Saying which half was wrong turns
 *     this into a username oracle, and `TEST_LOGIN_USERNAME` now holds
 *     more than one name.
 */
export default function SalesLogin() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/sales/signin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not sign in.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    // 9 Oct: sign-in opens on the calm band; the form's white card sits on
    // a brand panel.
    <div className="mx-auto mt-10 max-w-sm">
    <PageHeader
      tone="calm"
      icon={LockKeyhole}
      title="Sales sign-in"
      description={<>This area holds real people&rsquo;s contact details. Sign in with your own name.</>}
    />
    <SectionPanel tone="brand">
    <form onSubmit={submit} className="card space-y-4 p-6">

      <div>
        <label className="label" htmlFor="sales-username">
          Username
        </label>
        <input
          id="sales-username"
          className="input"
          autoComplete="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
        />
      </div>

      <div>
        <label className="label" htmlFor="sales-password">
          Password
        </label>
        <input
          id="sales-password"
          type="password"
          className="input"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
      </div>

      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}

      <button type="submit" className="btn-primary w-full" disabled={busy}>
        {busy ? "Checking…" : "Sign in"}
      </button>
    </form>
    </SectionPanel>
    </div>
  );
}
