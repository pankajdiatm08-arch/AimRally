"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { getApp, getApps, initializeApp } from "firebase/app";
import { getAuth, RecaptchaVerifier, signInWithPhoneNumber, signOut, type ConfirmationResult } from "firebase/auth";
import OtpCodeInput from "@/components/auth/OtpCodeInput";
import FormError from "@/components/common/FormError";
import { firebaseClientConfig } from "@/lib/otp/firebaseClient";
import { normalisePhone } from "@/lib/otp/provider";

export default function PhoneVerifyForm({
  initialPhone, dryRun, next, firebaseEnabled, firebaseConfigured,
}: {
  initialPhone: string;
  dryRun: boolean;
  next?: string;
  firebaseEnabled: boolean;
  firebaseConfigured: boolean;
}) {
  const router = useRouter();
  const [phone, setPhone] = useState(initialPhone);
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [provider, setProvider] = useState<"firebase" | "legacy" | null>(null);
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);

  async function sendLegacy() {
    const res = await fetch("/api/auth/otp/send", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone }),
    });
    const json = await res.json();
    if (!json.ok) throw new Error(json.error.message);
    setProvider("legacy"); setSent(true); setRemaining(json.data.sendsRemaining); setPhone(json.data.phone);
  }

  async function sendFirebase() {
    const config = firebaseClientConfig();
    if (!config) throw new Error("Firebase phone verification is not configured.");
    const normalized = normalisePhone(phone);
    if (!normalized) throw new Error("Enter a valid mobile number, for example 9876543210.");
    const app = getApps().length ? getApp() : initializeApp(config);
    const auth = getAuth(app);
    const verifier = new RecaptchaVerifier(auth, "firebase-recaptcha", { size: "invisible" });
    const result = await signInWithPhoneNumber(auth, normalized, verifier);
    setConfirmation(result); setProvider("firebase"); setSent(true); setPhone(normalized);
  }

  async function send() {
    setBusy(true); setError(null);
    try {
      if (firebaseEnabled && firebaseConfigured) {
        try { await sendFirebase(); return; } catch { /* fall through to the existing provider */ }
      }
      await sendLegacy();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send the code. Try again shortly.");
    } finally { setBusy(false); }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      if (provider === "firebase" && confirmation) {
        const result = await confirmation.confirm(code);
        const idToken = await result.user.getIdToken();
        const res = await fetch("/api/auth/firebase-phone/verify", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone, idToken }),
        });
        const json = await res.json();
        await signOut(getAuth());
        if (!json.ok) { setError(json.error.message); return; }
        router.push(next ?? "/settings/phone"); router.refresh(); return;
      }
      const res = await fetch("/api/auth/otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, code }),
      });
      const json = await res.json();
      if (!json.ok) { setError(json.error.message); return; }
      router.push(next ?? "/settings/phone");
      router.refresh();
    } finally { setBusy(false); }
  }

  return (
    <div className="card space-y-4 p-6">
      <div>
        <label className="label" htmlFor="phone">Mobile number</label>
        {/* Placeholder is `00000 00000`, which cannot be allocated — see the
            note in `login/phone/PhoneSignInForm` for why a plausible number
            does not belong in a placeholder. */}
        <input id="phone" className="input" value={phone} inputMode="tel" disabled={sent}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="+91 00000 00000" />
        <p className="mt-1 text-sm text-muted-foreground">
          Indian numbers can be typed without the country code.
        </p>
      </div>

      {!sent ? (
        <button type="button" className="btn-primary w-full" disabled={busy || phone.trim().length < 6}
          onClick={() => void send()}>
          {busy ? "Sending…" : "Send code"}
        </button>
      ) : (
        <form onSubmit={verify} className="space-y-4">
          {dryRun && (
            <p className="notice-warning">
              {/* Shown only in test mode. The why (DLT template registration
                  takes 1–3 weeks) belongs here in the source, not on screen. */}
              <strong>Test mode.</strong> No SMS was sent. The code is in the
              server log.
            </p>
          )}

          <div>
            <label className="label" htmlFor="code">6-digit code</label>
            <OtpCodeInput id="code" className="input min-h-14 text-center font-mono text-xl font-semibold tracking-[0.4em]" value={code} onChange={setCode} />
            {remaining !== null && (
              <p className="mt-1 text-sm text-muted-foreground">
                {remaining} more {remaining === 1 ? "send" : "sends"} allowed this hour.
              </p>
            )}
          </div>

          <button type="submit" className="btn-primary w-full" disabled={busy || code.length !== 6}>
            {busy ? "Checking…" : "Verify"}
          </button>
          <button type="button" className="btn-ghost w-full" disabled={busy}
            onClick={() => { setSent(false); setCode(""); setError(null); }}>
            Change number
          </button>
        </form>
      )}

      {error && <FormError>{error}</FormError>}
      <div id="firebase-recaptcha" aria-hidden="true" />
    </div>
  );
}
