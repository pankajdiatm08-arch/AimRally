"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import OtpCodeInput from "@/components/auth/OtpCodeInput";
import FormError from "@/components/common/FormError";

export default function PhoneVerifyForm({
  initialPhone, dryRun, next,
}: {
  initialPhone: string;
  dryRun: boolean;
  next?: string;
}) {
  const router = useRouter();
  const [phone, setPhone] = useState(initialPhone);
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/auth/otp/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone }),
      });
      const json = await res.json();
      if (!json.ok) { setError(json.error.message); return; }
      setSent(true);
      setRemaining(json.data.sendsRemaining);
      setPhone(json.data.phone);   // show the normalised E.164 form
    } finally { setBusy(false); }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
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
    </div>
  );
}
