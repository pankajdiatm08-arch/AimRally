"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { BookOpen, GraduationCap, X } from "lucide-react";
import { useTerms } from "@/components/terminology/TerminologyProvider";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  "HERE TO LEARN, OR HERE TO TEACH?" — ASKED ONCE, AT THE TOP
 * ═══════════════════════════════════════════════════════════════════════
 *  Requested by the product owner: a first-time person should see both
 *  options immediately rather than hunting for them.
 *
 *  ⚠️  THE MECHANISM WAS ALREADY BUILT. THIS IS ONLY THE PROMPT.
 *
 *      `BecomeMentorCard` + `POST /api/roles/request` have existed and been
 *      switched on (`enableMentorRoleSelfRequest`, rollout `all`) the whole
 *      time: a learner asks, a PENDING membership is created, verification
 *      activates it, and the learner account is untouched. What was missing
 *      was any moment that ASKED. A new account landed on /discover and had
 *      to notice a card among the shelves.
 *
 *      So this deliberately adds no second path to becoming a partner. The
 *      teach side links to `/join/mentor` — the same destination every
 *      mentor page's "Apply as a {partner}" CTA uses — because that form
 *      collects the credential verification needs. A one-click role request
 *      from here would be a second way to do one thing, which is how the two
 *      drift apart.
 *
 *  ⚠️  IT MUST NEVER BE A WALL. Someone who signed in to browse can dismiss
 *      it and carry on; "Find classes" is itself a dismissal rather than a
 *      navigation, because the classes are already on the page below. A
 *      first-run prompt that blocks the product is worse than no prompt.
 *
 *  Dismissal is `localStorage`, not a cookie or a column: it is a nudge, and
 *  the cost of it reappearing on another device is one click. A server round
 *  trip and a migration to remember a dismissed banner is not worth it.
 */
const DISMISS_KEY = "mp.firstRunRoleChoice.dismissed";

export default function FirstRunRoleChoice() {
  const terms = useTerms();
  /**
   * `null` until the effect runs. Rendering optimistically and then hiding
   * would flash the prompt at somebody who dismissed it weeks ago —
   * `localStorage` is not readable during the server render.
   */
  const [show, setShow] = useState<boolean | null>(null);

  useEffect(() => {
    try {
      setShow(window.localStorage.getItem(DISMISS_KEY) !== "1");
    } catch {
      // Private mode, or storage disabled. Showing it is the safer default:
      // the prompt is useful and dismissible either way.
      setShow(true);
    }
  }, []);

  function dismiss() {
    try {
      window.localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Nothing to do — it simply reappears next visit.
    }
    setShow(false);
  }

  if (show !== true) return null;

  return (
    <section
      className="surface-section relative mb-6"
      aria-labelledby="first-run-heading"
    >
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss this welcome prompt"
        className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>

      <p className="eyebrow">Welcome</p>
      <h2 id="first-run-heading" className="mt-1 pr-10 text-xl font-bold">
        What brings you here?
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        You can do both, and you can change your mind later — becoming a{" "}
        {terms.partnerLower} never affects your {terms.learnerLower} account or history.
      </p>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {/*
          "Find classes" DISMISSES rather than navigates: the classes are
          already rendered below this card. Sending them to another page to
          see what they can already see would be a pointless round trip.
        */}
        <button
          type="button"
          onClick={dismiss}
          className="card-interactive flex items-start gap-3 p-4 text-left"
        >
          <BookOpen className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
          <span>
            <span className="block font-bold">I want to learn</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">
              Browse the {terms.classesLower} and {terms.poolsLower} below, or start your own.
            </span>
          </span>
        </button>

        <Link
          href="/join/mentor"
          onClick={dismiss}
          className="card-interactive flex items-start gap-3 p-4 text-left"
        >
          <GraduationCap className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
          <span>
            <span className="block font-bold">I want to teach</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">
              Apply as a {terms.partner}. Your profile shows what our team has checked.
            </span>
          </span>
        </Link>
      </div>
    </section>
  );
}
