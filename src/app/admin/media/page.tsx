import Link from "next/link";
import BackLink from "@/components/common/BackLink";
import { requireScope } from "@/lib/auth/guards";
import { pendingMediaForReview } from "@/lib/media/service";
import MediaQueue from "./MediaQueue";

export const dynamic = "force-dynamic";
export const metadata = { title: "Photograph review" };

/**
 * The media review queue.
 *
 * ⚠️  NOT GATED ON `enableProfilePhotos`, DELIBERATELY.
 *
 *     Switching uploads off does not un-upload what is already pending.
 *     Gating the queue on the same flag would mean that turning photographs
 *     off — the thing an operator does when something has gone wrong — also
 *     removes the screen for dealing with what went wrong.
 *
 *     Same shape as the withdraw route: the flag closes the door on new
 *     material, never on handling material already inside.
 */
export default async function AdminMediaPage() {
  const guard = await requireScope("safety");
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Safety access required</h1>
        {/* Same fix and same reason as `/admin/faq-review`: "Back to admin" led a
            refused learner to a second refusal, and "Requires one of: admin." is
            guard vocabulary. The heading stays — `journey-ui.mjs` asserts it. */}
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

  const assets = await pendingMediaForReview();

  return (
    <div className="space-y-6 py-6">
      <BackLink href="/admin" label="Back to admin" />
      <div>
        <p className="eyebrow">Safety</p>
        <h1 className="mt-1 text-2xl font-bold">Photographs waiting for review</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Nothing here is visible to anyone but you until you approve it.
          Oldest first — the person who has waited longest is at the top.
        </p>
        {/*
          Said on the screen, not only in a migration comment. The person
          making these decisions is the one who most needs to know that
          approving is not vouching: it means the image is acceptable, not
          that it is who they claim to be.
        */}
        <p className="mt-3 max-w-2xl rounded-xl border border-border bg-muted/40 p-3 text-sm">
          <strong>Approving is not verifying.</strong> This is a judgement
          about an image — whether it is acceptable to show. It is not a
          statement that the person is who they say they are, and it creates
          no badge. Identity is proved separately, with documents, under{" "}
          <Link href="/admin/verifications" className="underline">verifications</Link>.
        </p>
      </div>

      <MediaQueue assets={assets} />
    </div>
  );
}
