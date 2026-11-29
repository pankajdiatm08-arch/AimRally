"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Star, Ticket } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";

import { terms } from "@/config/terminology";
import type { ClassState } from "@/lib/sessions/classState";

export default function SessionActions({
  sessionId, status, classState, free, enrolled, isMentor, signedIn, full, canRate, alreadyRated,
  startsInFuture = true, justFinished = false, paymentsOpen = false,
}: {
  sessionId: string;
  /**
   * `enablePayments`, read by the page. Defaults CLOSED: a caller that does
   * not say gets no pay button rather than a door to a refusal.
   */
  paymentsOpen?: boolean;
  status: string;
  /**
   * ⚠️  THE DERIVED STATE. Use this, not `status`, for anything a learner
   *     reads. `status` is what the mentor and the sweeps last wrote and
   *     is routinely one of `scheduled`, `confirmed` or `live` for the
   *     same situation — which is how the "Your seat is booked" banner,
   *     gated on `status === "scheduled"`, never appeared on a `confirmed`
   *     class the learner was actually enrolled in.
   */
  classState: ClassState;
  free: boolean;
  enrolled: boolean;
  isMentor: boolean;
  signedIn: boolean;
  full: boolean;
  canRate: boolean;
  alreadyRated: boolean;
  /** Ordinary sign-up only applies before the session's own start time —
   *  once it has passed, `LateJoinPanel` on the page owns that decision. */
  startsInFuture?: boolean;
  /** Arrived here straight from the live room the moment it ended — the
   *  rating prompt gets top billing instead of being something to notice
   *  further down the page. */
  justFinished?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stars, setStars] = useState(5);
  const [hoverStar, setHoverStar] = useState<number | null>(null);
  const [review, setReview] = useState("");
  const ratingCardRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (justFinished && canRate) {
      ratingCardRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [justFinished, canRate]);

  async function join() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/sessions/${sessionId}/enrol`, { method: "POST" });
      const json = await res.json();
      if (!json.ok) { setError(json.error.message); return; }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function submitRating(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/sessions/${sessionId}/rating`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stars, review: review.trim() || undefined }),
      });
      const json = await res.json();
      if (!json.ok) { setError(json.error.message); return; }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  if (isMentor) return null;

  return (
    <div className="mt-6 space-y-4">
      {justFinished && (
        <p className="text-sm font-bold text-primary">Your class just ended.</p>
      )}

      {/* 9 Oct colour pass: taking a seat is a pool forming — marigold
          panel, solid chip — rather than a white box on the grey canvas. */}
      {!signedIn && (
        <SectionPanel tone="forming" icon={Ticket} title="Sign in to take a seat.">
          <a href="/login" className="btn-primary inline-flex">Sign in</a>
        </SectionPanel>
      )}

      {/*
        ⚠️  `confirmed` IS HERE BECAUSE A CLASS STOPS SELLING WHEN IT BECOMES
            VIABLE OTHERWISE.

            This read `status === "scheduled"` alone. A class becomes
            `confirmed` the moment it reaches its learner floor — so the buy
            action disappeared at exactly the point the class was certain to
            run and was the easiest thing to sell. The service and the
            database both accept `scheduled` and `confirmed`; only this
            condition disagreed.
      */}
      {signedIn && !enrolled && (status === "scheduled" || status === "confirmed") && startsInFuture && (
        <div>
          {/*
            A paid seat goes to checkout, never straight to enrol. The refund
            terms have to be shown and agreed before the money decision, so
            joining and paying cannot be the same click.

            ⚠️  THE SEAT IS TAKEN BY `create_payment_order` (181), IN THE SAME
                TRANSACTION AS THE ORDER — not by this link, and not by a
                separate `/enrol` call before it.

                This link used to say "Reserve a seat" and reserve nothing:
                the paid journey had no step that created the
                `session_participants` row, so `POST /api/payments/checkout`
                answered `403 NOT_A_PARTICIPANT` for every genuine
                first-time buyer. Wiring an `/enrol` call in here would fix
                this button and leave the hole open for every other caller,
                and would split reserving and paying into two transactions —
                so a failed order would leave a held seat nobody is paying
                for, with no sweep to reclaim it.

                The label now describes what the click actually does.
          */}
          {free ? (
            <button type="button" className="btn-primary" disabled={busy || full} onClick={() => void join()}>
              {busy ? "Joining…" : full ? "Full" : "Take a free seat"}
            </button>
          ) : full ? (
            <button type="button" className="btn-primary" disabled>Full</button>
          ) : !paymentsOpen ? (
            /* Not a button to a refusal: say it here, in the checkout's words. */
            <div className="notice-info p-4">
              <p className="font-semibold">Paid seats are not open yet.</p>
              <p className="mt-1">Nothing can be charged for this class right now. Free classes are open as usual.</p>
              <a href="/discover" className="btn-ghost mt-3 inline-flex">Find a free class</a>
            </div>
          ) : (
            <a href={`/sessions/${sessionId}/checkout`} className="btn-primary inline-flex">
              See price and pay
            </a>
          )}
          {/* Money and seat terms at 14 px, not 12: they decide whether somebody pays. */}
          {(free || paymentsOpen) && (
            <p className="mt-2 text-sm text-muted-foreground">
              {free
                ? "Nothing to pay. Your seat is held as soon as you join."
                : "You will see the price and the refund terms before you pay. Your seat is held when you pay."}
            </p>
          )}
        </div>
      )}

      {/*
        The "You're booked" banner has MOVED to the top of the class page,
        above the stat cards — see the note there. It is not duplicated
        here: two confirmations of the same fact is worse than one in the
        wrong place, because the second one makes a reader wonder what is
        different about it.

        Free and paid still say the same thing, because the learner's
        situation IS the same: they hold a seat. Only the money line
        differs, and that moved with it.
      */}

      {/* Under way, and they are in it. "You will be reminded before it
          starts" is false here, but saying nothing at all is what left an
          enrolled learner inferring their own status from a seat count. */}
      {signedIn && enrolled && classState === "in_progress" && (
        <p className="notice-success p-4 font-semibold">
          You&rsquo;re in this class. It has already started.
        </p>
      )}

      {alreadyRated && (
        <p className="notice-success flex items-center gap-2 p-4 font-semibold">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
          Thanks — your review is recorded.
        </p>
      )}

      {justFinished && !canRate && !alreadyRated && (
        <p className="notice-info p-4">
          Class ended. You can revisit this page any time.
        </p>
      )}

      {/* The rating sits on a brand panel; the form stays the white card
          on it, still ringed when somebody arrives straight from the room. */}
      {canRate && (
        <SectionPanel
          tone="brand"
          icon={Star}
          title={justFinished ? "How was your class?" : "How was it?"}
          description={<>Only learners marked present can review, which keeps a {terms.partnerLower}&rsquo;s rating worth reading.</>}
        >
        <form
          ref={ratingCardRef}
          onSubmit={submitRating}
          className={`card p-5 ${justFinished ? "border-primary ring-2 ring-ring/20" : ""}`}
        >
          <fieldset>
            <legend className="label">Rating</legend>
            {/* 9 Oct: 44px targets (p-2 around a 28px star), and the chosen
                stars in brand indigo, the selected-state colour. Amber was a
                raw palette colour, and marigold already means "forming". */}
            <div className="-ml-2 flex" onMouseLeave={() => setHoverStar(null)}>
              {[1, 2, 3, 4, 5].map((n) => {
                const filled = (hoverStar ?? stars) >= n;
                return (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setStars(n)}
                    onMouseEnter={() => setHoverStar(n)}
                    className="rounded-lg p-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
                    aria-label={`${n} star${n === 1 ? "" : "s"}`}
                  >
                    <Star
                      className={`h-7 w-7 transition-colors ${filled ? "fill-primary text-primary" : "fill-none text-muted-foreground"}`}
                      strokeWidth={1.5}
                    />
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="mt-4">
            <label className="label" htmlFor="review">Review (optional)</label>
            <textarea id="review" className="input min-h-20" value={review} maxLength={2000}
              onChange={(e) => setReview(e.target.value)} />
          </div>

          <button type="submit" className="btn-primary mt-3" disabled={busy}>
            {busy ? "Saving…" : "Submit review"}
          </button>
        </form>
        </SectionPanel>
      )}

      {error && (
        <p role="alert" className="notice-error font-semibold">
          {error}
        </p>
      )}
    </div>
  );
}
