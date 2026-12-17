"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { LogIn } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import JoinReasons from "@/components/auth/JoinReasons";
import SectionPanel from "@/components/layout/SectionPanel";
import { sendMagicLink, signInWithGoogle, signInWithMicrosoft, signInWithPassword } from "@/lib/auth/browser";

import { useTerms } from "@/components/terminology/TerminologyProvider";
/** Google's own four-colour mark. Static SVG — no icon package, no network call. */
function GoogleMark() {
  return (
    <svg aria-hidden width="18" height="18" viewBox="0 0 18 18">
      <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62Z"/>
      <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.81.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.97v2.33A9 9 0 0 0 9 18Z"/>
      <path fill="#FBBC05" d="M3.97 10.72A5.4 5.4 0 0 1 3.68 9c0-.6.1-1.18.29-1.72V4.95H.97A9 9 0 0 0 0 9c0 1.45.35 2.83.97 4.05l3-2.33Z"/>
      <path fill="#EA4335" d="M9 3.58c1.32 0 2.51.45 3.44 1.35l2.59-2.59C13.46.89 11.43 0 9 0A9 9 0 0 0 .97 4.95l3 2.33C4.68 5.16 6.66 3.58 9 3.58Z"/>
    </svg>
  );
}


/** Microsoft four-square mark. Static SVG; no network dependency. */
function MicrosoftMark() {
  return (
    <svg aria-hidden width="18" height="18" viewBox="0 0 18 18">
      <path fill="#F25022" d="M0 0h8.5v8.5H0z" />
      <path fill="#7FBA00" d="M9.5 0H18v8.5H9.5z" />
      <path fill="#00A4EF" d="M0 9.5h8.5V18H0z" />
      <path fill="#FFB900" d="M9.5 9.5H18V18H9.5z" />
    </svg>
  );
}

/**
 * ⚠️  `mockMode` IS GONE, AND ITS ABSENCE IS THE POINT.
 *
 *     It existed for one thing: a mock-mode notice explaining that email and
 *     social "need a configured project", pointing at a demo identity. That
 *     notice was removed — it narrated our setup to somebody trying to sign
 *     in, and it sent a real person into lower-environment tooling.
 *
 *     Keeping the prop afterwards would have left a switch that says "this
 *     screen behaves differently in development". It does not, and it should
 *     not: the whole reason the notice went is so this is the SAME screen in
 *     every environment. The individual methods are still flag-gated, which
 *     is a product decision rather than an environment one.
 */
export default function LoginForm({
  callbackError = null,
  signedOutForIdle = false,
  next = "/discover",
  signupHref = "/signup",
  phoneHref = "/login/phone",
  passwordEnabled = false,
  emailEnabled,
  googleEnabled,
  microsoftEnabled,
  phoneEnabled,
}: {
  /** Why an emailed link failed, passed through by /auth/callback. */
  callbackError?: string | null;
  /** `?reason=idle`, set by the middleware when it ends an idle session. */
  signedOutForIdle?: boolean;
  /**
   * Where to land after signing in. Already validated as a relative path
   * by the page, and validated AGAIN by /auth/callback — a `next` that
   * could go absolute is an open redirect wearing a sign-in's credibility.
   */
  next?: string;
  /** Server-built links retain a requested learning outcome only when its flag is on. */
  signupHref?: string;
  phoneHref?: string;
  /** `enableEmailPasswordLogin` (131). Off means the page promises no password. */
  passwordEnabled?: boolean;
  emailEnabled: boolean;
  googleEnabled: boolean;
  microsoftEnabled: boolean;
  phoneEnabled: boolean;
}) {
  const terms=useTerms();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState(callbackError ?? "");
  const [busy, setBusy] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [microsoftBusy, setMicrosoftBusy] = useState(false);

  /**
   * ⚠️  WHAT WAS TYPED BEFORE THE PAGE HYDRATED IS KEPT (10 Oct 2026).
   *
   *     These were controlled inputs (`value={email}`, starting at ""). On a
   *     slow phone a learner types before React takes over the page, and on
   *     hydration the email they typed was RESET to "" while the password
   *     stayed in the box unseen by React — so "Sign in" stayed disabled with
   *     both fields looking filled. Reproduced 3 of 3 on iPhone (WebKit)
   *     against the Supabase QA build. So React does not own these values:
   *     the inputs are uncontrolled, state follows them for the buttons, and
   *     whatever is already in a box when the page mounts is adopted.
   */
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (emailRef.current?.value) setEmail(emailRef.current.value);
    if (passwordRef.current?.value) setPassword(passwordRef.current.value);
  }, []);

  /**
   * Sign in with a password (131).
   *
   * ⚠️  A HARD NAVIGATION, NOT `router.push`. `signInWithPassword` returns
   *     a session and the browser client writes the cookies — but every
   *     server component already rendered for an anonymous visitor is
   *     cached, so a soft push lands you on a signed-in route still
   *     showing the signed-out shell. Same reason `signOutAndReload`
   *     reloads.
   */
  async function withPassword() {
    setPasswordBusy(true);
    setErr("");
    try {
      // The boxes, not state: they are the truth (see the note above).
      const message = await signInWithPassword(
        emailRef.current?.value ?? email,
        passwordRef.current?.value ?? password,
        passwordEnabled,
      );
      if (message) { setErr(message); return; }
      // Cleared before navigating so it never sits in memory longer than
      // the request needed it.
      setPassword("");
      if (passwordRef.current) passwordRef.current.value = "";
      window.location.href = next;
    } catch {
      setErr("Could not sign you in. Try again in a moment.");
    } finally {
      setPasswordBusy(false);
    }
  }

  async function send() {
    setBusy(true);
    setErr("");
    try {
      // A relative path: the callback validates it and refuses anything
      // absolute, so this cannot become an open redirect.
      //
      // ⚠️  `next` MATTERS HERE. /join/mentor and /join/learner now send an
      //     anonymous visitor to /login, and this is what brings them back
      //     to the path they chose. Hardcoding "/discover" dropped that
      //     choice on the floor and landed a would-be mentor on the learner
      //     feed with no idea why.
      const message = await sendMagicLink(emailRef.current?.value ?? email, next);
      if (message) setErr(message);
      else setSent(true);
    } catch {
      setErr("Could not send the sign-in link. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  async function google() {
    setGoogleBusy(true);
    setErr("");
    try {
      // On success this redirects the browser and never returns — the
      // message path only fires when it could not even START (Supabase
      // not configured, or the Google provider not yet enabled).
      const message = await signInWithGoogle(next);
      if (message) setErr(message);
    } catch {
      setErr("Could not reach Google. Try again in a moment.");
    } finally {
      setGoogleBusy(false);
    }
  }

  async function microsoft() {
    setMicrosoftBusy(true);
    setErr("");
    try {
      const message = await signInWithMicrosoft(next);
      if (message) setErr(message);
    } catch {
      setErr("Could not reach Microsoft. Try again in a moment.");
    } finally {
      setMicrosoftBusy(false);
    }
  }

  const oauthEnabled = googleEnabled || microsoftEnabled;
  const methodCount = [emailEnabled, googleEnabled, microsoftEnabled, phoneEnabled].filter(Boolean).length;

  return (
    <div className="mx-auto max-w-4xl py-6 sm:py-10">
      {/*
        ⚠️  A LOGOUT NOBODY EXPLAINS READS AS THE APP LOSING YOUR SESSION.
            Somebody timed out mid-task arrives here with no idea why, and
            the reasonable conclusion is that the product is broken. Said as
            a notice rather than an error, because being signed out for
            inactivity is the feature working, not a failure.
      */}
      {signedOutForIdle && (
        <p role="status" className="notice-warning mb-5 text-sm">
          You were signed out because this tab was idle. Sign in to pick up
          where you left off.
        </p>
      )}

      {/*
        9 Oct colour pass: an indigo band BESIDE the form on a desktop and
        above it on a phone (one grid, so the order is the same for a screen
        reader at every width). The band carries the title, the promise and
        the sign-up door; the methods sit on a brand panel next to it.
      */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_26rem]">
      <PageHeader
        tone="brand"
        icon={LogIn}
        title="Sign in"
        // Ends with its content (no tall empty indigo block, 9 Oct).
        className="mb-0 lg:self-start"
        description={
          <>
            {/* ⚠️  MUST NOT PROMISE WHAT THE PAGE DOES NOT OFFER. In mock mode
                the whole methods card below is hidden — there is no Supabase
                project to email a link through — so "use any method enabled
                for your account" was describing a card that was not there. */}
            {/* ⚠️  THE PROMISE READS THE FLAG. "We never ask you to
                create a password" has shipped since sprint 1 and stops being
                true the moment `enableEmailPasswordLogin` is on. Tying the
                sentence to the flag is what stops the copy and the reality
                drifting apart — the alternative is a page that lies. */}
            {methodCount === 0
              ? "Sign-in is temporarily unavailable."
              // "Enabled" was our release-console vocabulary in a learner's
              // sentence (3 Oct 2026 copy pass). Same meaning, their words.
              : passwordEnabled
                ? "Choose how you’d like to sign in."
                : "No password needed — choose how you’d like to sign in."}
          </>
        }
      >

      {/*
        ⚠️  THIS PAGE IS ALSO THE SIGN-UP PAGE, AND NEVER SAID SO.

            There is no separate "create an account" screen. A magic link to
            an unknown email creates the account — `sendMagicLink` calls
            `signInWithOtp` without `shouldCreateUser: false`, and Supabase
            defaults that to true — and so does a first Google or Microsoft
            sign-in. `signUpWithPassword` exists in `lib/auth/browser.ts` but
            no screen has ever called it.

            So the only page that creates accounts is titled "Sign in" and
            offered a first-time visitor no hint that it would work for them.
            Phone sign-in now sends unrecognised numbers here, which made a
            silent behaviour into a promise that had to be stated.

        ⚠️  IT WAS TRUE AND INVISIBLE, WHICH IS THE SAME AS ABSENT.

            The sentence existed, in muted grey, in a paragraph of other
            muted grey, between a muted subtitle and a card full of buttons —
            the one line a first-time visitor most needs, styled exactly like
            the lines they can safely skip. Reported as "make it more bold or
            visible so the user can see immediately".

            So it becomes a bordered strip with its own action. Deliberately
            NOT `btn-primary`: the primary action on a sign-in page is
            signing in, and two competing primaries would make the page
            slower to read, not faster. Border and weight carry it instead.

            Hidden when no method is enabled, because then it would not be
            true — the same rule the sentence above already follows.

            9 Oct: it now sits IN the indigo band, in white, with the band's
            outlined button — the first thing a newcomer reads after the
            title, and still one rung under the panel's filled primary.
      */}
      {methodCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div className="min-w-0">
            <p className="text-sm font-bold text-white">First time here?</p>
            {/* Steers to /signup, which asks for the username every
                person-picker needs. The old line advertised the email/Google
                route that still creates accounts WITHOUT one (CLAUDE.md:
                "the magic-link and OAuth paths still create accounts with
                username: null"). It stays true that those routes work; it is
                no longer the advice. */}
            <p className="text-sm">
              Create an account to choose the username people find you by.
            </p>
          </div>
          <Link
            href={signupHref}
            className="btn-inverse shrink-0"
          >
            Create an account
          </Link>
        </div>
      )}
      <div className="mt-5 border-t border-white/20 pt-5"><JoinReasons /></div>
      </PageHeader>

      <div className="min-w-0">
      <SectionPanel tone="brand">
      {/* Hoisted above both panels: a failed callback must be visible
          whichever sign-in path this environment offers. */}
      {err && (
        <p role="alert" className="notice-error mb-4">
          {err}
        </p>
      )}

      {/*
        ⚠️  RENDERED IN EVERY ENVIRONMENT. This was `{!mockMode && ...}`,
            so the real sign-in screen — the one every user will actually
            meet — was INVISIBLE during development. Nobody could review
            it, screenshot it or a11y-check it without a live Supabase
            project, and what a developer saw instead was a page of seeded
            persona buttons. That is how a login screen ends up unexamined.

            The methods are still individually flag-gated, and mock mode
            gets an honest note underneath saying they will not complete
            here. Showing a control that cannot succeed is normally the
            thing I avoid — this is the exception, because the whole point
            is to see production's screen, and the note removes the lie.
      */}
      {(
        <div className="card p-5 sm:p-6">
          {googleEnabled && <button
            type="button"
            className="btn-ghost w-full justify-center gap-2"
            onClick={() => void google()}
            disabled={googleBusy || microsoftBusy || busy}
          >
            <GoogleMark />
            {googleBusy ? "Redirecting…" : "Continue with Google"}
          </button>}

          {microsoftEnabled && <button
            type="button"
            className={`btn-ghost w-full justify-center gap-2 ${googleEnabled ? "mt-2" : ""}`}
            onClick={() => void microsoft()}
            disabled={microsoftBusy || googleBusy || busy}
          >
            <MicrosoftMark />
            {microsoftBusy ? "Redirecting…" : "Continue with Microsoft or Outlook"}
          </button>}

          {oauthEnabled && emailEnabled && <div className="my-4 flex items-center gap-3 text-xs font-medium text-muted-foreground">
            <span className="h-px flex-1 bg-border" aria-hidden />
            or with email
            <span className="h-px flex-1 bg-border" aria-hidden />
          </div>}

          {emailEnabled && (sent ? (
            <p className="notice-success font-semibold">
              Check your email for the sign-in link.
            </p>
          ) : (
            <>
              <label className="label" htmlFor="email">Email or username</label>
              <input id="email" type="text" className="input" placeholder="you@example.com or username"
                autoComplete="username"
                ref={emailRef} onChange={(e) => setEmail(e.target.value)} />

              {passwordEnabled && (
                <>
                  <label className="label mt-3" htmlFor="password">Password</label>
                  <input
                    id="password" type="password" className="input"
                    // `current-password`, not `new-password`: this is the
                    // sign-in field, and telling a password manager
                    // otherwise makes it offer to generate a new one on
                    // every visit.
                    autoComplete="current-password"
                    ref={passwordRef} onChange={(e) => setPassword(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && email && password) void withPassword(); }}
                  />
                  <button
                    className="btn-primary mt-4 w-full"
                    onClick={() => void withPassword()}
                    disabled={busy || passwordBusy || !email || !password}
                  >
                    {passwordBusy ? "Signing in…" : "Sign in"}
                  </button>

                  <p className="mt-2 text-center text-sm">
                    <Link href="/login/reset" className="font-semibold text-primary underline">Forgot your password?</Link>
                  </p>

                  <div className="my-4 flex items-center gap-3 text-xs font-medium text-muted-foreground">
                    <span className="h-px flex-1 bg-border" aria-hidden />
                    or without one
                    <span className="h-px flex-1 bg-border" aria-hidden />
                  </div>
                </>
              )}

              {/* Still offered when passwords are on: somebody who has
                  forgotten theirs, or never set one, must not be stuck. */}
              <button
                className={passwordEnabled ? "btn-ghost w-full justify-center" : "btn-primary mt-4 w-full"}
                onClick={send}
                disabled={busy || passwordBusy || !email || !email.includes("@")}
              >
                {busy ? "Sending…" : "Email me a sign-in link"}
              </button>
            </>
          ))}

          {/* ⚠️  STAYS VISIBLE — with no method available this is the only
              thing on the page, and a blank sign-in screen is the worst
              possible dead end. "Disabled by the release console" was the
              part that had to go: somebody who cannot get into their
              account does not need the name of our tooling. */}
          {methodCount === 0 && (
            <div className="notice-warning text-sm">
              {/* The band above already says sign-in is unavailable; this
                  line is only the way through. */}
              <Link href="/support" className="font-semibold underline">Contact support</Link> and we will get you in.
            </div>
          )}

          {/*
            ⚠️  THIS IS A SIGN-IN METHOD, NOT A FOOTNOTE.

                It rendered as 12px grey underlined text below the card's
                buttons — indistinguishable from "Lost access to your email?"
                and lighter than everything it sits under. In an India-first
                product where the notification seam treats WhatsApp/SMS as
                PRIMARY and email as best-effort fallback, the phone route is
                likely the most-used door on this page, and it was the least
                visible thing on it.

                Given the same weight as Google and Microsoft, because it is
                the same kind of thing. It stays a link rather than a button
                because it navigates to `/login/phone` — and that page and
                `POST /api/auth/phone-signin/send` both re-check the flag, so
                the door it opens is really open.
          */}
          {phoneEnabled && (
            <>
              {(emailEnabled || oauthEnabled) && (
                <div className="my-4 flex items-center gap-3 text-xs font-medium text-muted-foreground">
                  <span className="h-px flex-1 bg-border" aria-hidden />
                  or with your phone
                  <span className="h-px flex-1 bg-border" aria-hidden />
                </div>
              )}
              <Link href={phoneHref} className="btn-ghost w-full justify-center gap-2">
                Continue with a phone number
              </Link>
            </>
          )}
        </div>
      )}
      </SectionPanel>

      {/*
        ⚠️  NO TEST-LAB LINK AND NO ENVIRONMENT NOTICE HERE.

            The username-and-password route is lower-environment tooling and
            lives only on /demo/personas, so this screen is the same screen
            in every environment. A sign-in page that grows an extra door in
            dev is a sign-in page nobody has reviewed as users will see it.

            This used to carry a mock-mode notice explaining that email and
            social "need a configured project" and pointing at a demo
            identity. Both halves were wrong to show:

              · it narrated our internal setup to somebody trying to sign in,
                which is the one thing this product's copy rules forbid, and
              · it sent a real person to lower-environment tooling as if that
                were the way to join.

            It existed because offline there was genuinely no working door.
            That is fixed at the source instead: phone sign-in is on in the
            mock seed, so the option above actually completes offline and
            creates an ordinary account. No explanation needed — the thing
            just works.
      */}

      {/**
       * ⚠️  OUTSIDE the `!mockMode` panel, deliberately.
       *
       *     Nested inside it, this link was invisible in mock mode — which
       *     is the only mode anybody develops in, so it could never be
       *     seen or smoke-tested. The recovery page had gone unlinked for
       *     two sprints exactly because it lived behind a condition nobody
       *     exercises.
       *
       *     It is harmless offline (you just click a persona) and essential
       *     on a real deployment, where losing the email is losing the
       *     account.
       */}
      {/*
        The two trailing notes were separate blocks with the same weight and
        the same margin as each other and as the phone link above, so the
        page ended in three interchangeable grey lines. Grouped into one
        footer: the recovery route stays a link because it is an action, the
        role note stays prose because it is not.
      */}
      <div className="mt-5 space-y-2 text-center text-sm text-muted-foreground">
        {emailEnabled && (
          <p>
            <Link href="/recover" className="font-semibold text-primary underline">Lost access to your email?</Link>
          </p>
        )}
        <p>
            New accounts start as a learner. {terms.partners} may need to complete
            the required checks before their sessions go live.
        </p>
      </div>
      </div>
      </div>
    </div>
  );
}
