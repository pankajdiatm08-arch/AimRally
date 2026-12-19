"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Eye, EyeOff } from "lucide-react";
import { getApp, getApps, initializeApp } from "firebase/app";
import { getAuth, RecaptchaVerifier, signInWithPhoneNumber, signOut, type ConfirmationResult } from "firebase/auth";
import { brand } from "@/config/brand";
import { MIN_PASSWORD_LENGTH, sendMagicLink, signUpWithPassword } from "@/lib/auth/browser";
import { firebaseClientConfig } from "@/lib/otp/firebaseClient";
import { normalisePhone } from "@/lib/otp/provider";
import OtpCodeInput from "@/components/auth/OtpCodeInput";
import FormError from "@/components/common/FormError";

/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  SIGN UP — the screen this product did not have.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * There were five ways to sign IN and none to sign UP. Accounts appeared as a
 * side effect: Supabase creates a user for an unknown magic-link email or a
 * first Google sign-in, and phone sign-in used to create one for any
 * unrecognised number. So nothing ever asked a new person who they are, which
 * is why `profiles.username` — read by eight features — was collected by
 * nothing and was null on every account ever made.
 *
 * ⚠️  THE ORDER IS DELIBERATE, AND IT IS LINKEDIN'S: WHO YOU ARE, THEN PROVE
 *     THE NUMBER, THEN THE PROFILE.
 *
 *     Name and username are asked FIRST, before the code is sent. That is
 *     not cosmetic sequencing:
 *
 *     · The username can be checked and refused while it costs nothing. Ask
 *       after the code and a taken handle burns the one-time code too — the
 *       person is punished twice for one recoverable mistake.
 *     · A form that asks for everything up front and then verifies reads as
 *       one deliberate act. Verify-then-ask reads as a bait and switch.
 *     · It leaves the last step with exactly one input, which is the step
 *       most likely to be done on a phone, one-handed, with an SMS arriving.
 *
 *     The learning profile deliberately does NOT live here. That is
 *     `/join/learner`, and it comes after the account exists — the same split
 *     LinkedIn uses between "create account" and "build your profile".
 */
export default function SignupForm({
  campaignReturnPath = null, passwordEnabled = false, firebaseEnabled = false, firebaseConfigured = false,
}: {
  /** A server-vetted pool request to resume after account creation. */
  campaignReturnPath?: string | null;
  passwordEnabled?: boolean;
  firebaseEnabled?: boolean;
  firebaseConfigured?: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();

  const [step, setStep] = useState<"details" | "code">("details");
  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [method, setMethod] = useState<"phone" | "email" | "password">("phone");
  const [password, setPassword] = useState("");
  const [passwordConfirmation, setPasswordConfirmation] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showPasswordConfirmation, setShowPasswordConfirmation] = useState(false);
  const [firebaseConfirmation, setFirebaseConfirmation] = useState<ConfirmationResult | null>(null);
  const [emailSent, setEmailSent] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  /** Distinct from `err`: "you already have an account" needs a link, not a retry. */
  const [hasAccount, setHasAccount] = useState(false);
  /**
   * `dryRun` used to drive a notice saying the code was in the server log.
   * The code itself is shown now, and `devCode` is only ever present when
   * nothing was sent — so the flag has no remaining reader.
   */
  const [devCode, setDevCode] = useState<string | null>(null);

  /**
   * ⚠️  A SECOND SEND SILENTLY KILLS THE CODE ALREADY ON SCREEN, AND
   *     `busy` CANNOT STOP IT ON ITS OWN.
   *
   *     `setBusy(true)` does not disable the button until React re-renders,
   *     so two presses inside that window both reach `/send`. The RPC
   *     inserts a second challenge, `complete_phone_signin` reads the
   *     NEWEST one, and the code the screen is still showing — the first
   *     one — is now wrong. The product then says "That code is not
   *     correct" about a code it printed itself moments earlier.
   *
   *     Reproduced over HTTP: two sends, complete with the first code, 422
   *     OTP_INCORRECT every time. It is not dev-only either — in production
   *     the same double-send invalidates the SMS the person is reading.
   *
   *     A ref, not state, because the guard has to hold WITHIN a tick.
   */
  const inFlight = useRef(false);

  /**
   * Where a new account lands. `/join/learner` is the profile step — it
   * requires a session, which is precisely what the previous call just
   * created.
   */
  /**
   * ⚠️  ASK WHY THEY CAME. THE PAGE READ `?next=` AND NEVER OFFERED A CHOICE.
   *
   *     The home page carries the learner/partner choice here as `?next=`,
   *     but anyone arriving at `/signup` directly — or from phone sign-in's
   *     "no account yet" panel — was silently put on the learner path. Someone
   *     who came to TEACH had no way to say so and landed on a learning-focus
   *     questionnaire.
   *
   *     It sets the DESTINATION only. The account is still created as a
   *     learner, because that is the identity model: `handle_new_user` grants
   *     an active learner membership and becoming a partner ADDS a role after
   *     verification — it never replaces the learner. The copy says so rather
   *     than implying a choice of account type that does not exist.
   */
  const intentFromUrl: "learn" | "teach" | null = campaignReturnPath
    ? "learn"
    : params.get("next")?.startsWith("/join/mentor")
      ? "teach"
      : params.get("next")?.startsWith("/join/learner") ? "learn" : null;
  const [intent, setIntent] = useState<"learn" | "teach" | null>(intentFromUrl);
  const next = campaignReturnPath ?? (intent === "teach" ? "/join/mentor" : intent === "learn" ? "/join/learner" : null);
  const loginHref = campaignReturnPath ? `/login?next=${encodeURIComponent(campaignReturnPath)}` : "/login";
  const phoneLoginHref = campaignReturnPath ? `/login/phone?next=${encodeURIComponent(campaignReturnPath)}` : "/login/phone";

  /** `patchMeSchema`'s regex, and the column's CHECK constraint. */
  const USERNAME = /^[A-Za-z0-9][A-Za-z0-9._-]{2,39}$/;
  const nameOk = fullName.trim().length >= 2;
  const usernameOk = USERNAME.test(username.trim());
  /**
   * One value drives both the visible hint and the input's ARIA state, so a
   * screen reader is never told the field is fine while the page says it
   * is not. Empty is not "invalid" — nobody has typed anything to be wrong.
   */
  const usernameInvalid = username.trim().length > 0 && !usernameOk;
  const phoneOk = phone.trim().length >= 8;
  const emailOk = /^\S+@\S+\.\S+$/.test(email.trim());
  const passwordOk = password.length >= MIN_PASSWORD_LENGTH && password === passwordConfirmation;
  /** Same pattern as `usernameInvalid`: empty fields are not "wrong" yet. */
  const passwordTooShort = password.length > 0 && password.length < MIN_PASSWORD_LENGTH;
  const passwordMismatch = passwordConfirmation.length > 0 && password !== passwordConfirmation;

  async function sendCode() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setErr("");
    setHasAccount(false);
    try {
      if (method === "password") {
        const result = await signUpWithPassword(email.trim(), password, passwordEnabled, next ?? "/join/learner");
        if (result.error) setErr(result.error);
        else if (result.needsEmailConfirmation) setEmailSent(true);
        else window.location.href = next ?? "/join/learner";
        return;
      }
      if (method === "email") {
        const message = await sendMagicLink(email.trim(), next ?? "/join/learner");
        if (message) setErr(message);
        else setEmailSent(true);
        return;
      }
      const normalizedPhone = normalisePhone(phone);
      if (!normalizedPhone) {
        setErr("Enter a valid Indian mobile number, for example 9876543210.");
        return;
      }
      setPhone(normalizedPhone);
      if (firebaseEnabled && firebaseConfigured) {
        try {
          const config = firebaseClientConfig();
          if (!config) throw new Error("Firebase phone verification is not configured.");
          const app = getApps().length ? getApp() : initializeApp(config);
          const auth = getAuth(app);
          const verifier = new RecaptchaVerifier(auth, "firebase-signup-recaptcha", { size: "invisible" });
          const result = await signInWithPhoneNumber(auth, normalizedPhone, verifier);
          setFirebaseConfirmation(result);
          setStep("code");
          return;
        } catch {
          setFirebaseConfirmation(null);
          // Keep the existing provider as a safe fallback.
        }
      }
      const res = await fetch("/api/auth/phone-signup/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: normalizedPhone }),
      });
      const json = await res.json();
      if (!json.ok) {
        // Already registered is a signpost to the other door, not a failure.
        if (json.error?.code === "PHONE_ALREADY_USED") {
          setHasAccount(true);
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

  async function createAccount() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setErr("");
    try {
      if (firebaseConfirmation) {
        const config = firebaseClientConfig();
        if (!config) throw new Error("Firebase phone verification is not configured.");
        const app = getApps().length ? getApp() : initializeApp(config);
        const auth = getAuth(app);
        const result = await firebaseConfirmation.confirm(code.trim());
        const idToken = await result.user.getIdToken();
        const res = await fetch("/api/auth/firebase-phone/signup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            phone: phone.trim(), idToken, fullName: fullName.trim(), username: username.trim(), next,
          }),
        });
        const json = await res.json();
        await signOut(auth);
        if (!json.ok) {
          if (json.error?.code === "CONFLICT") {
            setStep("details");
            setErr(`"${username.trim()}" was taken while you were signing up. Choose another username.`);
            return;
          }
          setErr(json.error?.message ?? "That code did not work.");
          return;
        }
        router.push(json.data.redirectTo ?? next);
        router.refresh();
        return;
      }
      const res = await fetch("/api/auth/phone-signup/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: phone.trim(),
          code: code.trim(),
          fullName: fullName.trim(),
          username: username.trim(),
          next,
        }),
      });
      const json = await res.json();
      if (!json.ok) {
        /**
         * A username taken between the two steps is the one refusal that
         * should send them BACK rather than leaving them on a dead step —
         * the code is spent, but the fix is a different handle.
         */
        if (json.error?.code === "CONFLICT") {
          setStep("details");
          setErr(`"${username.trim()}" was taken while you were signing up. Choose another username.`);
          return;
        }
        setErr(json.error?.message ?? "That code did not work.");
        return;
      }
      router.push(json.data.redirectTo ?? next);
      router.refresh();
    } catch (e) {
  const fbCode = (e as { code?: string })?.code;
  if (fbCode === "auth/invalid-verification-code") {
    setErr("That code is not correct. Check it and try again.");
  } else if (fbCode === "auth/code-expired") {
    setErr("That code has expired. Go back and request a new one.");
  } else {
    setErr("Could not reach the server.");
  }
} finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="card p-5 sm:p-6">
      {step === "details" ? (
        <>
          {/* The page promises "two steps", so each step says which it is. */}
          <p className="eyebrow">Step 1 of 2</p>
          <h2 className="mt-1 text-lg font-bold">Who you are</h2>
          {campaignReturnPath ? (
            <div className="notice-info mt-4 text-sm">
              After your account is ready, we will take you back to your learning request.
            </div>
          ) : (
          <fieldset className="mt-4">
            <legend className="label">What brings you here? <span className="text-destructive">*</span></legend>
            <div className="mt-1 grid grid-cols-2 gap-2">
              {([
                { value: "learn" as const, label: "I want to learn" },
                { value: "teach" as const, label: "I want to teach" },
              ]).map((o) => (
                <button
                  key={o.value}
                  type="button"
                  aria-pressed={intent === o.value}
                  onClick={() => setIntent(o.value)}
                  // `min-h-[2.75rem]`: 44px, the touch-target floor. Padding
                  // alone left these at ~36px on the first tap of sign-up.
                  className={`min-h-[2.75rem] rounded-xl border px-3 py-2 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 ${
                    intent === o.value
                      ? "border-primary bg-accent text-accent-foreground"
                      : "border-input bg-card text-foreground hover:border-primary"
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
            {/*
              Honest about what this does and does not do. Everyone's account
              begins as a learner; teaching is a role added after verification.
              Implying you are creating a different KIND of account would be a
              promise the identity model does not keep.
            */}
            <p className="mt-1.5 text-sm text-muted-foreground">
              {intent === "teach"
                ? "Once your account exists, we take you to set up teaching. You can still learn here too."
                : intent === "learn"
                  ? "You can offer to teach later without making a second account."
                  : "Choose one to continue. You can add the other role later without making a second account."}
            </p>
          </fieldset>
          )}

          <div className="mt-4">
            <label className="label" htmlFor="signup-name">Your name</label>
            <input
              id="signup-name"
              name="name"
              className="input"
              autoComplete="name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="The name people will see"
            />
          </div>

          <div className="mt-4">
            <label className="label" htmlFor="signup-username">Choose a username</label>
            {/*
              The rule is announced with the field, not only painted under
              it: the error hint is read first when present, then the
              always-on description.

              ⚠️  AUTOFILL: THIS IS A NEW HANDLE, NOT A LOGIN.

                  `autoComplete="username"` and `name="username"` tell Chrome
                  and password managers this is the account's login field, so
                  they drop a saved email address into it — which fails the
                  username rule and silently disables the submit button.
                  `off` plus a non-credential `name` stops that. The email
                  field below is what a password manager should treat as the
                  login.
            */}
            <input
              id="signup-username"
              name="handle"
              className={`input ${usernameInvalid ? "border-destructive focus-visible:ring-destructive/40" : ""}`}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="3 to 40 characters"
              aria-invalid={usernameInvalid || undefined}
              aria-describedby={
                usernameInvalid
                  ? "signup-username-error signup-username-hint"
                  : "signup-username-hint"
              }
            />
            {/*
              Says what it is FOR. A handle nobody can explain is a field
              nobody fills in — and this one has real consequences: every
              person-picker in the product resolves by username.
            */}
            <p id="signup-username-hint" className="mt-1 text-sm text-muted-foreground">
              How others add you to a batch or an institution. Letters,
              numbers, dot, dash or underscore.
            </p>
            {usernameInvalid && (
              <p id="signup-username-error" className="mt-1 text-sm font-medium text-destructive">
                3 to 40 characters, starting with a letter or a number (no @ or spaces).
              </p>
            )}
          </div>

          <fieldset className="mt-4">
            <legend className="label">How should we confirm you?</legend>
            <div className="mt-1 grid grid-cols-2 gap-2">
              {([
                { value: "phone" as const, label: "Mobile number" },
                { value: "email" as const, label: "Email link" },
                ...(passwordEnabled ? [{ value: "password" as const, label: "Email + password" }] : []),
              ]).map((o) => (
                <button key={o.value} type="button" aria-pressed={method === o.value}
                  onClick={() => { setMethod(o.value); setEmailSent(false); setErr(""); }}
                  className={`min-h-[2.75rem] rounded-xl border px-3 py-2 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 ${method === o.value ? "border-primary bg-accent text-accent-foreground" : "border-input bg-card text-foreground hover:border-primary"}`}>
                  {o.label}
                </button>
              ))}
            </div>
          </fieldset>

          {method === "phone" ? (
            <div className="mt-4">
              <label className="label" htmlFor="signup-phone">Your mobile number</label>
              <input id="signup-phone" name="tel" className="input" inputMode="tel" autoComplete="tel"
                placeholder="+91 00000 00000" value={phone}
                onChange={(e) => { setPhone(e.target.value); setHasAccount(false); }} />
              <p className="mt-1 text-sm text-muted-foreground">We send a 6-digit code to confirm it. You will sign in with it later.</p>
            </div>
          ) : (
            <div className="mt-4">
              <label className="label" htmlFor="signup-email">Your email address</label>
              <input id="signup-email" name="email" className="input" type="email" autoComplete="email"
                placeholder="you@example.com" value={email}
                onChange={(e) => { setEmail(e.target.value); setEmailSent(false); }} />
              <p className="mt-1 text-sm text-muted-foreground">{method === "password" ? "Use this email to sign in with your password later." : "We email you a secure sign-in link. You can use it to return to AimRally later."}</p>
            </div>
          )}

          {method === "password" && (
            <div className="mt-4 space-y-4">
              <div>
                <label className="label" htmlFor="signup-password">Password</label>
                <div className="relative mt-1">
                  <input
                    id="signup-password"
                    name="new-password"
                    className={`input pr-11 ${passwordTooShort ? "border-destructive focus-visible:ring-destructive/40" : ""}`}
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
                    aria-invalid={passwordTooShort || undefined}
                    aria-describedby={passwordTooShort ? "signup-password-error" : undefined}
                  />
                  <button type="button" className="absolute inset-y-0 right-0 grid w-11 place-items-center text-muted-foreground hover:text-foreground" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((value) => !value)}>
                    {showPassword ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
                  </button>
                </div>
                {passwordTooShort && (
                  <p id="signup-password-error" className="mt-1 text-sm font-medium text-destructive">
                    Password must be at least {MIN_PASSWORD_LENGTH} characters.
                  </p>
                )}
              </div>
              <div>
                <label className="label" htmlFor="signup-password-confirm">Confirm password</label>
                <div className="relative mt-1">
                  <input
                    id="signup-password-confirm"
                    name="confirm-password"
                    className={`input pr-11 ${passwordMismatch ? "border-destructive focus-visible:ring-destructive/40" : ""}`}
                    type={showPasswordConfirmation ? "text" : "password"}
                    autoComplete="new-password"
                    value={passwordConfirmation}
                    onChange={(e) => setPasswordConfirmation(e.target.value)}
                    aria-invalid={passwordMismatch || undefined}
                    aria-describedby={passwordMismatch ? "signup-password-confirm-error" : undefined}
                  />
                  <button type="button" className="absolute inset-y-0 right-0 grid w-11 place-items-center text-muted-foreground hover:text-foreground" aria-label={showPasswordConfirmation ? "Hide password confirmation" : "Show password confirmation"} onClick={() => setShowPasswordConfirmation((value) => !value)}>
                    {showPasswordConfirmation ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
                  </button>
                </div>
                {passwordMismatch && (
                  <p id="signup-password-confirm-error" className="mt-1 text-sm font-medium text-destructive">
                    Passwords do not match.
                  </p>
                )}
              </div>
            </div>
          )}

          {emailSent ? (
            <p role="status" className="notice-info mt-5">Check your email for a secure sign-in link. After you open it, choose your setup path.</p>
          ) : (
            <button className="btn-primary mt-5 w-full" onClick={() => void sendCode()}
              disabled={busy || !intent || !nameOk || !usernameOk || (method === "phone" ? !phoneOk : !emailOk || (method === "password" && !passwordOk))}>
              {busy ? "Sending…" : method === "phone" ? "Send me a code" : method === "password" ? "Create account" : "Email me a sign-in link"}
            </button>
          )}

          {hasAccount && (
            <div role="alert" className="notice-info mt-4 p-4">
              <p className="font-semibold">That number already has an account.</p>
              <p className="mt-1">
                Sign in instead — we will send a code to the same number.
              </p>
              <Link href={phoneLoginHref} className="btn-primary mt-3 inline-flex">
                Sign in with this number
              </Link>
            </div>
          )}
        </>
      ) : (
        <>
          <p className="eyebrow">Step 2 of 2</p>
          <h2 className="mt-1 text-lg font-bold">Confirm your number</h2>
          <p className="mt-2 text-sm">
            A 6-digit code was sent to {phone.trim()}.
          </p>
          {/*
            ⚠️  THIS APOLOGISED WHERE IT COULD HAVE HELPED.

                It read "no SMS provider is configured here, so the code was
                written to the server log instead" — telling somebody testing
                in a browser that the one thing they needed was somewhere they
                could not see. The server already knows the code when it sent
                nothing, so it hands it back and the form shows it.

                `devCode` is absent whenever a message really went out, so
                this cannot leak a live code: see `SendResult` in
                `phoneSignIn.ts` for the production guard.
          */}
          {devCode && (
            <p className="mt-3 rounded-xl border border-l-4 border-primary/25 border-l-primary bg-accent px-3 py-2 text-sm text-accent-foreground">
              Test code{" "}
              <strong className="font-mono text-base tracking-[.3em]">{devCode}</strong>
            </p>
          )}

          <label className="label mt-4" htmlFor="signup-code">Code</label>
          {/* Large, centred mono digits — the same field /login/phone uses. */}
          <OtpCodeInput id="signup-code" value={code} onChange={setCode} className="input min-h-14 text-center font-mono text-xl font-semibold tracking-[0.4em]" />

          <button
            className="btn-primary mt-4 w-full"
            onClick={() => void createAccount()}
            disabled={busy || code.length !== 6}
          >
            {busy ? "Creating your account…" : `Create my ${brand.name} account`}
          </button>
          <button
            className="btn-ghost mt-2 w-full"
            // `setDevCode(null)` matters: going back and sending again issues a
            // NEW challenge, and leaving the old code on screen is exactly how
            // somebody ends up typing a code the server has already replaced.
            onClick={() => { setStep("details"); setCode(""); setErr(""); setDevCode(null); }}
          >
            Change my details
          </button>
        </>
      )}

      {err && <FormError className="mt-3">{err}</FormError>}

      <p className="mt-5 border-t border-border pt-4 text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link href={loginHref} className="rounded font-semibold text-primary underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
          Sign in
        </Link>
      </p>
    </div>
  );
}
