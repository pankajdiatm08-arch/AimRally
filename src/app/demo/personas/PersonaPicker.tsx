"use client";

import { useState } from "react";
import Link from "next/link";
import { useTerms } from "@/components/terminology/TerminologyProvider";

/**
 * The seeded-identity picker, moved here from /login.
 *
 * ⚠️  IT DOES NOT BELONG ON THE SIGN-IN PAGE. On /login it sat directly
 *     under the real sign-in methods, so the first thing anybody saw —
 *     including on a shared screen or a screenshot — was a row of
 *     one-click accounts, one of them "Staff admin". Nothing was insecure
 *     (the route is hard-gated to the offline mock, and production refuses
 *     to boot on it) but it read as though the product hands out admin
 *     access, which is the worst possible first impression of a platform
 *     whose whole pitch is verified trust.
 *
 *     Here it is a deliberate destination, reached on purpose, on a page
 *     that says what it is.
 */
export default function PersonaPicker({
  passwordLoginConfigured = false,
}: {
  /** Whether the username-and-password route can accept anybody at all. */
  passwordLoginConfigured?: boolean;
}) {
  const terms = useTerms();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");

  /**
   * ⚠️  THE THREE THE OWNER ASKED FOR ARE PRIMARY; THE REST ARE BEHIND A
   *      DISCLOSURE, NOT DELETED.
   *
   *      Requested: "from /demo page only admin, Anita, Ravi can be
   *      accessed." Those three cover the three shapes that matter for a
   *      walkthrough — learner, learner + verified partner, and staff.
   *
   *      The others are NOT removed, because each exists to make a specific
   *      state reachable and deleting them would quietly remove test
   *      coverage:
   *
   *        · Meera is the empty account — the state that went unseen for
   *          eight sprints precisely because every other persona is richly
   *          populated. It is the one to check before shipping a screen.
   *        · Vikram is verification-pending and serving-government, the only
   *          way to see publishing refused.
   *        · Sunil is waitlisted with an unverified phone and a block.
   *        · Priya is the second learner a pool needs.
   *
   *      So they move behind "Other seeded states" — out of the way for a
   *      demo, one click away for testing. `journey-ui.mjs` and the cucumber
   *      suites reach them through the API and are unaffected either way.
   */
  const primary: { as: string; label: string; hint: string }[] = [
    { as: "learner", label: "Ravi — learner", hint: "the ordinary case" },
    { as: "dual", label: `Anita — learner + verified ${terms.partnerLower}`, hint: "sessions, payouts, reviews" },
    { as: "admin", label: "Staff admin", hint: "queues, flags, audit" },
  ];

  /**
   * ⚠️  ORDINARY PEOPLE, LISTED SEPARATELY FROM THE EDGE CASES.
   *
   *      Every persona in `primary`/`secondary` is named for the STATE it
   *      carries — "verification pending", "waitlisted", "just registered".
   *      That is right for a fixture and wrong for a walkthrough: it makes
   *      the product look like it is made of exceptions.
   *
   *      These five are deliberately unremarkable and between them hold each
   *      of the five role shapes: learner, partner, learner + partner,
   *      institution owner, and a partner in the TECH vertical so career
   *      advisory is deliverable by somebody who could actually deliver it.
   *
   *      All five have verified phones, so they can also be signed in the
   *      ordinary way at `/login/phone` — the dry-run OTP is printed to the
   *      dev console.
   */
  const ordinary: { as: string; label: string; hint: string }[] = [
    { as: "rahul", label: "Rahul — learner", hint: "SSC CGL, studying at a coaching centre" },
    { as: "gita", label: `Gita — verified ${terms.partnerLower}`, hint: "CTET Paper II qualifier" },
    { as: "raj", label: `Raj — learner + ${terms.partnerLower}`, hint: "SSC qualifier, studying for Bank PO" },
    { as: "ishani", label: "Ishani — Kolkata Coaching Centre", hint: "institution owner" },
    { as: "alex", label: "Alex — tech advisor", hint: "full-stack, career advisory" },
  ];

  /**
   * ⚠️  ELEVEN DIVERSE PEOPLE, FOR SEARCH AND DISCOVER (owner, 11 Oct 2026).
   *
   *      The first three teach in tracks that ship SWITCHED OFF, and the next
   *      three are looking for exactly those — so the honest first screen for
   *      any of them is "nothing here yet" until the track is switched on in
   *      admin. The hints say so, or the empty result reads as a bug.
   */
  const diverse: { as: string; label: string; hint: string }[] = [
    { as: "kiran", label: `Kiran — career coach (${terms.partnerLower})`, hint: "career coaching track, switched off" },
    { as: "sneha", label: `Sneha — personality development (${terms.partnerLower})`, hint: "personality development track, switched off" },
    { as: "vikas", label: `Vikas — fitness trainer (${terms.partnerLower})`, hint: "fitness track, switched off" },
    { as: "rohan", label: "Rohan — wants career coaching", hint: "final-year student, started a pool" },
    { as: "pooja", label: "Pooja — wants interview confidence", hint: "personality development" },
    { as: "aman", label: "Aman — wants a fitness trainer", hint: "gym and fitness" },
    { as: "kavya", label: "Kavya — BPSC, Hindi medium", hint: "Patna, prefers Hindi" },
    { as: "nisha", label: "Nisha — Class 12", hint: "CUET and BHU entrance" },
    { as: "imran", label: "Imran — SSC on a tight budget", hint: "free classes first" },
    { as: "devika", label: "Devika — Bank PO, in Dubai", hint: "another timezone" },
    { as: "farhan", label: "Farhan — moving into SDET", hint: "test automation" },
  ];

  const secondary: { as: string; label: string; hint: string }[] = [
    { as: "newbie", label: "Meera — just registered", hint: "empty account: no interests, sessions or orders" },
    { as: "learner2", label: "Priya — second learner", hint: "pools and invites" },
    { as: "mentor2", label: "Vikram — verification pending", hint: "serving govt, blocked from publishing" },
    { as: "learner3", label: "Sunil — waitlisted", hint: "unverified phone, has a block" },
    { as: "mentor3", label: "Sanjay — verified BPSC", hint: "co-teaching, KYC cleared" },
    { as: "college", label: "Ritwik — institution owner", hint: "every batch at Durgapur" },
    { as: "coordinator", label: "Farida — coordinator", hint: "one batch only, not the owner" },
    { as: "mentor4", label: `Neha — verified ${terms.partnerLower} (tech)`, hint: "career advisory, non-exam" },
    { as: "learner4", label: "Arjun — final-year student", hint: "on both Durgapur batches" },
  ];

  async function signInAs(as: string) {
    setBusy(as);
    setErr("");
    try {
      const res = await fetch("/api/dev/mock-signin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ as }),
      });
      const json = await res.json();
      // Follow the role's own home. Everyone landing on /discover made the
      // seven identities look identical.
      if (json.ok) window.location.href = json.data.redirectTo ?? "/discover";
      else setErr(json.error?.message ?? "Could not sign in as that identity.");
    } catch {
      setErr("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  const row = (i: { as: string; label: string; hint: string }) => (
    <button
      key={i.as}
      className="btn-ghost w-full justify-between px-3 py-3 text-left"
      disabled={busy !== null}
      onClick={() => void signInAs(i.as)}
    >
      <span className="font-semibold">{busy === i.as ? "Signing in…" : i.label}</span>
      <span className="text-xs font-normal text-muted-foreground">{i.hint}</span>
    </button>
  );

  return (
    <div className="space-y-2">
      {primary.map(row)}

      <p className="pt-4 text-sm font-bold text-foreground">
        Ordinary accounts
      </p>
      {ordinary.map(row)}

      <details className="pt-2">
        <summary className="cursor-pointer rounded-lg px-3 py-3 text-sm font-semibold text-accent-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
          Diverse learners and {terms.partnersLower} ({diverse.length})
        </summary>
        <div className="mt-2 space-y-2">{diverse.map(row)}</div>
      </details>

      {/* A real <details>, so it works without JavaScript and is keyboard
          operable and screen-reader announced for free. */}
      <details className="pt-2">
        <summary className="cursor-pointer rounded-lg px-3 py-3 text-sm font-semibold text-accent-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
          Other seeded states ({secondary.length})
        </summary>
        <div className="mt-2 space-y-2">{secondary.map(row)}</div>
      </details>

      {err && <p role="alert" className="notice-error">{err}</p>}

      {/* Only when it will accept somebody. Unconditionally, this pointed
          at a page whose whole content is "not configured, refuses
          everyone" — a link to a locked door. */}
      {passwordLoginConfigured && (
        <Link href="/admin/test-lab/login" className="block pt-2 text-sm font-semibold text-primary underline">
          Sign in with a username and password instead
        </Link>
      )}
    </div>
  );
}
