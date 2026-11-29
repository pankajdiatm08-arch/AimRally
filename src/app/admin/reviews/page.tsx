import Link from "next/link";
import { myScopes, requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import ReviewReportCard from "./ReviewReportCard";

export const metadata = { title: "Reported reviews" };
export const dynamic = "force-dynamic";

/**
 * G1/F32 — reported reviews awaiting a safety decision.
 *
 * ⚠️  THE REPORTER IS NEVER NAMED, not even here. `reviewReportQueue` never
 *     maps `reporter_id` into what it returns — the same protection the
 *     safety-report queue already gives, and for the same reason:
 *     retaliation is the risk the whole flow exists to prevent.
 */
export default async function AdminReviews() {
  const guard = await requireRole(["admin"]);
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

  const scopes = await myScopes();
  if (!scopes.includes("safety")) {
    // Named rather than shown empty: "you are not permitted" and "there is
    // nothing to do" are different messages.
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">You need the safety scope</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Hiding a review is a moderation act. Ask a platform admin — this is
          refused rather than shown empty.
        </p>
        <Link href="/admin/queue" className="btn-ghost mt-5 inline-flex">The main queue</Link>
      </div>
    );
  }

  const reports = await store().community.reviewReportQueue();

  return (
    <div className="py-4">
      <p className="eyebrow">Admin · safety</p>
      <h1 className="mt-2 text-2xl font-bold">Reported reviews</h1>
      <p className="mb-6 mt-1 text-sm text-muted-foreground">
        {reports.length === 0
          ? "Nothing waiting."
          : `${reports.length} review${reports.length === 1 ? "" : "s"} reported.`}{" "}
        Who reported a review is never shown here, even to you.
      </p>

      <p className="mb-6">
        <Link href="/admin/queue" className="btn-ghost text-sm">← The main queue</Link>
      </p>

      {reports.length === 0 ? (
        <div className="card p-6">
          <p className="text-sm">Nothing reported right now.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {reports.map((r) => (
            <ReviewReportCard key={r.id} report={r} />
          ))}
        </div>
      )}
    </div>
  );
}
