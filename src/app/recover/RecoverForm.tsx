"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import OtpCodeInput from "@/components/auth/OtpCodeInput";
import FormError from "@/components/common/FormError";

/**
 * Account recovery by phone.
 *
 * ⚠️  THE FIRST STEP ALWAYS SAYS THE SAME THING. Whether the number is on
 *     an account, whether the rate limit was hit, whether the SMS failed —
 *     the answer is identical, because a different response for a known
 *     number turns this into a phone-number-to-account oracle, which is
 *     worth more to an attacker than the recovery itself.
 *
 *     So this component moves to step two REGARDLESS of what the server
 *     says. Somebody with a wrong number types a code that never arrives
 *     and is told the code is wrong — which is mildly annoying, and much
 *     better than confirming whose number it is.
 *
 * ⚠️  THE SECOND STEP IS DIFFERENT: once a correct code proves the caller
 *     owns the number, naming the failure is safe and useful, so
 *     OTP_INCORRECT and OTP_EXPIRED are shown as themselves.
 */
export default function RecoverForm() {
  const router = useRouter();
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");

  async function begin() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/auth/recover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phone.trim() }),
      });
      const json = await res.json();

      // Only a disabled feature is worth surfacing here. Everything else
      // is deliberately indistinguishable.
      if (!json.ok && json.error?.code === "FEATURE_DISABLED") {
        setErr(json.error.message);
        return;
      }
      setStep("code");
    } catch {
      setErr("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  async function complete() {
    setBusy(true);
    setErr("");
    setNote("");
    try {
      const res = await fetch("/api/auth/recover", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phone.trim(), code: code.trim() }),
      });
      const json = await res.json();

      if (!json.ok) {
        setErr(json.error?.message ?? "That did not work.");
        return;
      }

      if (json.data.signedIn) {
        router.push(json.data.redirectTo ?? "/discover");
        router.refresh();
        return;
      }

      // Half-built against Supabase, and it says so rather than spinning.
      setNote(
        json.data.message ??
        "Your identity is confirmed, but signing you in needs an admin to finish it."
      );
    } catch {
      setErr("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  if (note) {
    return (
      <div className="notice-warning p-5">
        <p className="font-bold">Identity confirmed</p>
        <p className="mt-1">{note}</p>
      </div>
    );
  }

  return (
    <div className="card p-5">
      {step === "phone" ? (
        <>
          <label className="label" htmlFor="phone">Your mobile number</label>
          <input
            id="phone"
            className="input"
            inputMode="tel"
            placeholder="+91 00000 00000"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
          <p className="mt-1 text-sm text-muted-foreground">
            The number verified on your account.
          </p>
          <button
            className="btn-primary mt-4 w-full"
            onClick={() => void begin()}
            disabled={busy || phone.trim().length < 8}
          >
            {busy ? "Sending…" : "Send me a code"}
          </button>
        </>
      ) : (
        <>
          {/* Says "if" on purpose. Confirming the number exists is the leak
              this whole flow is shaped around avoiding. */}
          <p className="text-sm">
            If that number is on an account, a code is on its way. Enter it
            below.
          </p>

          <label className="label mt-4" htmlFor="code">Six-digit code</label>
          {/* 9 Oct: large, centred digits (20px), the same field as phone sign-in. */}
          <OtpCodeInput id="code" value={code} onChange={setCode} className="input min-h-14 text-center font-mono text-xl font-semibold tracking-[0.4em]" />

          <button
            className="btn-primary mt-4 w-full"
            onClick={() => void complete()}
            disabled={busy || code.length !== 6}
          >
            {busy ? "Checking…" : "Sign me in"}
          </button>

          <button
            className="btn-ghost mt-2 w-full text-sm"
            onClick={() => { setStep("phone"); setCode(""); setErr(""); }}
          >
            Use a different number
          </button>
        </>
      )}

      {err && <FormError className="mt-3">{err}</FormError>}
    </div>
  );
}
