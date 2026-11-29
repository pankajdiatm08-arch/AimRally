"use client";
/**
 * The one field a six-digit code is typed, pasted or auto-filled into.
 *
 * ⚠️  FOUR FORMS HAD FOUR COPIES OF THIS, and all four cut a paste to six
 *     characters, so copying the whole SMS — which is what most people do
 *     when the copy-code chip does not appear — filled the field with
 *     nothing. One component, so the next fix lands everywhere at once.
 *
 * It listens for WebOTP for exactly as long as it is mounted, i.e. while the
 * code step is on screen. On Android Chrome that shows a one-tap "use this
 * code?" sheet when our SMS arrives; everywhere else `OTPCredential` is
 * absent and nothing happens. It FILLS the field and stops — the person
 * still presses Continue, so a code is never submitted behind their back.
 */
import { useEffect, useRef } from "react";
import { extractOtp, OTP_LENGTH } from "@/lib/otp/code";

/** Not in TypeScript's DOM lib yet. */
type WebOtpRequest = CredentialRequestOptions & { otp: { transport: string[] } };

type Props = {
  id: string;
  value: string;
  onChange: (code: string) => void;
  className?: string;
};

export default function OtpCodeInput({ id, value, onChange, className = "input" }: Props) {
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (typeof window === "undefined" || !("OTPCredential" in window)) return;
    const ac = new AbortController();
    const request: WebOtpRequest = { otp: { transport: ["sms"] }, signal: ac.signal };
    navigator.credentials
      .get(request)
      .then((cred) => {
        const raw = cred && "code" in cred && typeof cred.code === "string" ? cred.code : "";
        const code = extractOtp(raw);
        if (code) onChangeRef.current(code);
      })
      // Aborted on unmount, declined, or timed out: typing and pasting still work.
      .catch(() => undefined);
    return () => ac.abort();
  }, []);

  return (
    <input
      id={id}
      className={className}
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={OTP_LENGTH}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, OTP_LENGTH))}
      onPaste={(e) => {
        const code = extractOtp(e.clipboardData.getData("text"));
        if (code) {
          e.preventDefault();
          onChange(code);
        }
      }}
    />
  );
}
