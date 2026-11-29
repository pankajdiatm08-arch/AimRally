import Link from "next/link";
import { requireAdmin } from "@/lib/auth/guards";
import { listReviewQueue } from "@/lib/verification/service";
import ReviewCard from "./ReviewCard";

export const metadata = { title: "Verification queue" };
export const dynamic = "force-dynamic";   // signed document URLs are short-lived

export default async function AdminVerifications() {
  const guard = await requireAdmin();

  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">
          {guard.status === 401 ? "Sign in required" : "Admin access needed"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  const submissions = await listReviewQueue("pending");

  return (
    <div className="py-4">
      <p className="eyebrow">Admin</p>
      <h1 className="mt-2 text-2xl font-bold">Verification queue</h1>
      <p className="mb-6 mt-1 text-sm text-muted-foreground">
        {submissions.length === 0
          ? "Nothing waiting."
          : `${submissions.length} submission${submissions.length === 1 ? "" : "s"} awaiting review.`}
        {" "}Approving <strong>adds</strong> the mentor role — it never touches
        the applicant&rsquo;s learner account, interests or history.
      </p>

      <div className="space-y-4">
        {submissions.map((s) => (
          <ReviewCard
            key={s.id}
            submission={{
              id: s.id,
              claimedTitle: s.claimedTitle,
              exam: s.exam,
              stage: s.stage,
              verticalKey: s.verticalKey,
              serviceStatus: s.serviceStatus,
              createdAt: s.createdAt,
              applicantName: s.applicant?.fullName ?? null,
              applicantEmail: s.applicant?.email ?? null,
              identityFlags: s.identityFlags,
              requiresConductAcknowledgement: s.requiresConductAcknowledgement,
              documentLinks: s.documentLinks,
            }}
          />
        ))}
      </div>
    </div>
  );
}
