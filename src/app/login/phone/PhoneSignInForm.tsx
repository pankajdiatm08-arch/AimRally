"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import OtpCodeInput from "@/components/auth/OtpCodeInput";
import FormError from "@/components/common/FormError";

/**
 * Two steps: send a code, then check it.
 *
 * ⚠️  THIS SIGNS YOU IN. IT DOES NOT SIGN YOU UP.
 *
 *     It used to do both: an unrecognised number was silently turned into a
 *     new account, named from an optional field on this form. That made phone
 *     OTP a signup path which collected a number and nothing else — no
 *     username, often no name — and every person-picker in the product
 *     resolves by username, so those accounts could sign in and yet be
 *     findable by nobody.
 *
 *     `sendPhoneSignin` now refuses an unknown number BEFORE issuing a code,
 *     so no SMS is spent and no half-account is created. The refusal arrives
 *     as `ACCOUNT_NOT_FOUND` and is rendered as a route to sign-up, not as an
 *     error to retry.
 *
 *     A name field is no longer collected here — there is no account being
 *     created for it to name.
 *
 * Unlike account recovery, this does NOT hide whether the number already has
 * an account: it now says so outright. That is a deliberate trade — a
 * mistyped number is corrected immediately instead of waiting for a code that
 * would never arrive — and it does mean an unauthenticated caller can test
 * whether a number is registered. `consumeBoth` rate-limits the route, which
 * bounds the rate of such a walk without preventing it.
 */
export default function PhoneSignInForm({
  next = "/discover",
  signupHref = "/signup",
}: {
  /** Sanitised by the server page; the completion API validates it again. */
  next?: string;
  signupHref?: string;
}) {
  const router = useRouter();
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  /**
   * Distinct from `err`. "This number has no account" is a signpost, not a
   * failure, and it needs a link rather than a retry.
   */
  const [noAccount, setNoAccount] = useState(false);
  /** Only ever set when no SMS was actually sent. See `SendResult`. */
  const [devCode, setDevCode] = useState<string | null>(null);

  /**
   * Same guard as the sign-up form, for the same reason: `setBusy(true)`
   * does not disable the button until React re-renders, so two quick
   * presses both reach `/send`. The second challenge supersedes the first,
   * `complete_phone_signin` reads the newest, and the code the person is
   * looking at — on screen here, in an SMS in production — stops working
   * with the message "That code is not correct".
   */
  const inFlight = useRef(false);

  async function send() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/auth/phone-signin/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phone.trim() }),
      });
      const json = await res.json();
      if (!json.ok) {
        /**
         * ⚠️  AN UNKNOWN NUMBER IS NOT A FAILED SEND. IT NEEDS A DIFFERENT DOOR.
         *
         *     Phone OTP signs you in; it does not create an account. Showing
         *     "could not send the code" to somebody who simply has not signed
         *     up yet invites them to retype a number that was never wrong.
         *     `ACCOUNT_NOT_FOUND` gets a link to sign-up instead of an error.
         */
        if (json.error?.code === "ACCOUNT_NOT_FOUND") {
          setNoAccount(true);
          return;
        }
        setErr(json.error?.message ?? "Could not send the code.");
        return;
      }
      setDevCode(typeof json.data?.devCode === "string" ? json.data.devCode : null);
      setStep("code");
    } catch {
      setErr("Could not reach the server.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function verify() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/auth/phone-signin/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phone.trim(), code: code.trim(), next }),
      });
      const json = await res.json();
      if (!json.ok) {
        setErr(json.error?.message ?? "That code did not work.");
        return;
      }
      router.push(json.data.redirectTo ?? next);
      router.refresh();
    } catch {
      setErr("Could not reach the server.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="card p-5">
      {step === "phone" ? (
        <>
          <label className="label" htmlFor="phone">Your mobile number</label>
          <input
            id="phone" className="input" inputMode="tel"
            /**
             * ⚠️  NOT A PLAUSIBLE NUMBER. This said `98765 43210`, and India
             *     reserves no example range the way the US reserves 555-01xx
             *     — every Indian mobile starts 6-9, so that placeholder is a
             *     VALID number that may well be allocated to a real person.
             *     Printing it as our example invites someone to dial it, and
             *     it was mistaken for a pre-filled value.
             *
             *     `00000 00000` cannot be allocated, and it is already the
             *     convention in `JoinMentorForm` and `RecoverForm` — the two
             *     phone-entry forms were the inconsistent ones.
             */
            placeholder="+91 00000 00000"
            value={phone}
            onChange={(e) => { setPhone(e.target.value); setNoAccount(false); }}
          />
          <button
            className="btn-primary mt-4 w-full"
            onClick={() => void send()}
            disabled={busy || phone.trim().length < 8}
          >
            {busy ? "Sending…" : "Send me a code"}
          </button>
          {/*
            The dead end this replaces: an unrecognised number used to be
            silently signed UP, which is how accounts with no username and no
            name came to exist. Now it stops here and points at the door that
            actually creates one.

            ⚠️  `/signup`, AND NOT `/join/learner`, WHICH WAS THE FIRST GUESS
                AND IS A CIRCLE. `/join/learner` looks like the sign-up page
                and is not — it calls `getIdentity()` and redirects anyone
                without a session back to `/login`. It is profile COMPLETION,
                which happens after the account exists.
          */}
          {noAccount && (
            <div role="alert" className="notice-info mt-4">
              <p className="font-semibold">That number has no account yet.</p>
              <p className="mt-1">
                Creating one takes a minute and uses this same number.
              </p>
              <Link href={signupHref} className="btn-primary mt-3 inline-flex">
                Create an account
              </Link>
            </div>
          )}
        </>
      ) : (
        <>
          <p className="text-sm">A 6-digit code was sent to {phone.trim()}.</p>

          {/*
            Shown only when no SMS actually left the process — see the note on
            `SendResult` in `lib/auth/phoneSignIn.ts`. Testing a sign-in flow
            in a browser is impossible if the code exists only in a terminal.
          */}
          {devCode && (
            <p className="mt-2 rounded-xl border border-l-4 border-primary/25 border-l-primary bg-accent px-3 py-2 text-sm text-accent-foreground">
              Test code{" "}
              <strong className="font-mono text-base tracking-[.3em]">{devCode}</strong>
            </p>
          )}

          <label className="label mt-4" htmlFor="code">Code</label>
          {/* 9 Oct: a large, centred field (20px digits) — the one thing on
              this step a person has to read back against an SMS. */}
          <OtpCodeInput id="code" value={code} onChange={setCode} className="input min-h-14 text-center font-mono text-xl font-semibold tracking-[0.4em]" />

          {/*
            The name field that used to sit here is gone with the signup path.
            It existed to name an account this form was about to create; the
            form no longer creates one, so asking would collect nothing.
          */}
          <button
            className="btn-primary mt-4 w-full"
            onClick={() => void verify()}
            disabled={busy || code.length !== 6}
          >
            {busy ? "Checking…" : "Continue"}
          </button>
          <button
            className="btn-ghost mt-2 w-full text-sm"
            // Clearing `devCode` too: going back and sending again issues a new
            // challenge, and a stale code left on screen is what produces "that
            // code is not correct" for a code the product itself displayed.
            onClick={() => { setStep("phone"); setCode(""); setErr(""); setNoAccount(false); setDevCode(null); }}
          >
            Use a different number
          </button>
        </>
      )}

      {err && <FormError className="mt-3">{err}</FormError>}
    </div>
  );
}
