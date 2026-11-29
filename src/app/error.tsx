"use client";
import Link from "next/link";
import { useEffect } from "react";
import { brand } from "@/config/brand";

/**
 * The route-level error boundary the app did not have.
 *
 * ⚠️  WITHOUT THIS, ONE THROWING COMPONENT TOOK THE WHOLE PAGE TO NEXT'S BARE
 *     DEFAULT — AND THIS PRODUCT HAS ALREADY SHIPPED THAT EXACT FAILURE.
 *
 *     Migration 117's `recommend_learning_feed_explore` threw for every
 *     signed-in learner on `/search`. HTTP stayed **200** the whole time,
 *     because the throw happened during the server render and surfaced as a
 *     client page error — so a status monitor saw nothing and the learner saw
 *     an unstyled stack-trace page with no way back. Migration 065 did the
 *     same to every visitor of `/sessions/<id>`.
 *
 *     A boundary does not stop those bugs. It stops them from looking like
 *     the site is gone, and it keeps the header, the navigation and a route
 *     out of the dead end.
 *
 * ⚠️  IT SHOWS NO STACK, NO DIGEST-AS-EXPLANATION, NO "TRY AGAIN LATER".
 *
 *     The digest IS rendered, small and labelled, because it is the only
 *     thing that lets support tie a report to a server log line — and a
 *     learner who can quote it gets helped faster. Everything else about the
 *     error is ours, not theirs: a message like "column x does not exist"
 *     reports our internals to a customer and reads as though they broke
 *     something.
 */
export default function RouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    /**
     * Logged from the client on purpose: a server-render throw is already in
     * the server log, but an error thrown during hydration or in an event
     * handler is not, and that is the half nobody was seeing.
     *
     * No PII: the message and digest only. `console.error` is what the
     * journey harness listens for, so a regression surfaces as a console
     * error in the suite rather than silently.
     */
    console.error("[route-error]", error.digest ?? "(no digest)", error.message);
  }, [error]);

  return (
    <main id="main-content" className="mx-auto flex max-w-lg flex-col items-center px-4 py-20 text-center">
      <p className="eyebrow">{brand.name}</p>
      {/*
        ⚠️  THIS COPY MUST NOT MAKE A FINANCIAL CLAIM, AND IT USED TO.

            It read "if you were part-way through a payment, no money has
            moved." That is a statement this boundary cannot possibly verify
            and which is FALSE in the exact case that matters most.

            A payment is a server mutation followed by a render. The mutation
            can succeed and the render can then throw — a bad projection, an
            ambiguous column, any of the five plpgsql defects this project
            has already shipped. The learner is then told no money moved
            while the aggregator is holding their ₹1,299.

            Reassuring copy that is wrong about money is worse than no
            reassurance: it stops somebody checking, and they find out from
            their bank instead. So the honest shape is "your action may
            already have counted — here is where to look."
      */}
      {/*
        ⚠️  EVERY SENTENCE HERE IS LOAD-BEARING. TWO EARLIER DRAFTS BOTH
            OVERCLAIMED, IN DIFFERENT DIRECTIONS.

            v1: "if you were part-way through a payment, no money has moved."
                Unprovable, and false in the case that matters — a mutation
                commits and the render then throws.

            v2: "so you never pay twice for the same thing."
                Still an absolute. Checking `/orders` greatly REDUCES the
                risk of a duplicate attempt; it cannot logically guarantee
                one can never happen. Promising "never" about money is the
                same error as v1 wearing a different hat.

            v2 also said "This is a fault on our side, not something you
            did." A route boundary is also reached by a dropped connection, a
            browser extension, or a provider outage — so that sentence is
            generous and sometimes simply untrue. Apologising for something
            that was not ours to cause is not honesty, it is noise.

            What is left states only what is certainly true: the render
            failed, the action may have counted, and here is where to look.
      */}
      <h1 className="mt-3 text-3xl font-bold tracking-tight">
        Something went wrong displaying this page
      </h1>
      <p className="mt-3 text-sm text-muted-foreground">
        We couldn&apos;t finish displaying this page. Your last action may
        already have been recorded.
      </p>
      <p className="mt-3 text-sm text-muted-foreground">
        If this happened during a payment or refund, check{" "}
        <Link href="/orders" className="underline">Your payments</Link>{" "}
        before trying again, to avoid an unnecessary duplicate attempt.
      </p>

      <div className="mt-8 flex flex-wrap justify-center gap-3">
        {/*
          `reset()` re-renders the segment. Worth offering first: a transient
          failure — a dropped database connection, a flag read that timed out
          — clears on a retry, and that is the common case.
        */}
        <button type="button" onClick={reset} className="btn-primary">
          Try again
        </button>
        <Link href="/" className="btn-ghost">Go to the home page</Link>
      </div>

      {error.digest && (
        <p className="mt-10 text-xs text-muted-foreground">
          If you tell{" "}
          <Link href="/support" className="underline">support</Link>{" "}
          about this, quote <code className="font-mono">{error.digest}</code> —
          it points them straight at what happened.
        </p>
      )}
    </main>
  );
}
