import Link from "next/link";
import BackLink from "@/components/common/BackLink";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import FaqReviewQueue from "./FaqReviewQueue";

export const dynamic = "force-dynamic";
export const metadata = { title: "FAQ review" };

/**
 * Answers waiting for a person.
 *
 * ⚠️  `requireScope("safety")`, NOT `requireAdmin()`. 023 drew this line
 *     so the person clearing the verification queue is not automatically
 *     the person reading everything strangers have written.
 *
 * ⚠️  NOT GATED ON `enablePoolFaq`, AND THAT MATCHES `/admin/media`.
 *     Switching the feature off does not un-write what is already
 *     pending. Gating the queue on the same flag would mean that turning
 *     the feature off — the thing you do when something has gone wrong —
 *     also removes the screen for dealing with what went wrong.
 */
export default async function AdminFaqReviewPage() {
  const guard = await requireScope("safety");
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Safety access required</h1>
        {/*
          ⚠️  THE BUTTON USED TO SAY "Back to admin" TO EVERYBODY, AND THE
              MESSAGE USED TO READ "Requires one of: admin."

              This screen is shown to whoever the guard refuses, and almost
              all of them are not staff — a learner who followed a stale link,
              say. For them "Back to admin" went to `/admin`, which refuses
              them too ("Staff access required"), so the one button on the
              page led in a circle. And "Requires one of: admin." is the
              guard's internal vocabulary: it is also wrong here, since the
              page needs the `safety` SCOPE, not merely the admin role.

              401 and 403 are different situations and the guard already says
              which: signed out gets a way to sign in, signed in without the
              scope gets a way back to the app. The heading is unchanged on
              purpose — `journey-ui.mjs` asserts it.
        */}
        <p className="mt-2 text-sm text-muted-foreground">
          {guard.status === 401
            ? "Sign in with a staff account to see this page."
            : "This page is for platform staff with safety access."}
        </p>
        <Link href={guard.status === 401 ? "/login" : "/"} className="btn-secondary mt-5 inline-flex">
          {guard.status === 401 ? "Sign in" : "Back to the app"}
        </Link>
      </div>
    );
  }

  const entries = await store().faq.pendingReview(50);

  return (
    <div className="space-y-6 py-6">
      <BackLink href="/admin" label="Back to admin" />
      <div>
        <p className="eyebrow">Safety</p>
        <h1 className="mt-1 text-2xl font-bold">Answers waiting to be read</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Nothing here is visible to anyone but its author and you. Oldest first.
        </p>
        {/*
          Said on the screen, not only in the migration. The two reasons an
          answer lands here are very different judgements, and a reviewer
          who does not know which one they are making will make the wrong one.
        */}
        <div className="mt-3 max-w-2xl space-y-2 rounded-xl border border-border bg-muted/40 p-3 text-sm">
          <p>
            <strong>A guaranteed outcome is not automatically a refusal.</strong> The check
            that sent it here cannot tell a claim from its denial, so
            {" "}<em>&ldquo;I cannot guarantee selection&rdquo;</em> lands here too. That one
            publishes. What does not is a promise of a result nobody can promise.
          </p>
          <p>
            <strong>An off-platform contact finding usually is.</strong> Arranging sessions
            outside the platform leaves both sides without the payment protection and the
            record that make this work.
          </p>
        </div>
      </div>

      <FaqReviewQueue initial={entries} />
    </div>
  );
}
