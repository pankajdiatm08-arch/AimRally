import Link from "next/link";
import { requireAdmin } from "@/lib/auth/guards";
import { listPendingLinks } from "@/lib/mentors/service";
import LinkReviewCard from "./LinkReviewCard";

export const metadata = { title: "Profile link queue" };
export const dynamic = "force-dynamic";

export default async function AdminProfileLinks() {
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

  const links = await listPendingLinks();

  return (
    <div className="py-4">
      <p className="eyebrow">Admin</p>
      <h1 className="mt-2 text-2xl font-bold">Profile link queue</h1>
      <p className="mb-6 mt-1 text-sm text-muted-foreground">
        {links.length === 0
          ? "Nothing waiting."
          : `${links.length} link${links.length === 1 ? "" : "s"} awaiting review.`}{" "}
        The allowlist has already refused shorteners, payment pages and
        messaging links. What is left for a human is whether the destination
        is really this mentor, and whether it leads anywhere it should not.
      </p>

      <div className="space-y-4">
        {links.map((l) => (
          <LinkReviewCard
            key={l.id}
            link={{
              id: l.id,
              platform: l.platform,
              url: l.url,
              hostname: l.hostname,
              createdAt: l.createdAt,
              mentorId: l.userId,
              mentorName: l.mentorName,
              mentorVerifiedTitle: l.mentorVerifiedTitle,
            }}
          />
        ))}
      </div>
    </div>
  );
}
