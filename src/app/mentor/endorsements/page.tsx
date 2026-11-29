import { notFound } from "next/navigation";
import Link from "next/link";
import { Award, BadgeCheck, Inbox } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import { requireRole } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import type { LearnerCredentialEndorsementRequest } from "@/lib/db";
import Avatar from "@/components/media/Avatar";
import { avatarUrlsFor } from "@/lib/media/service";
import EndorsementActions from "./EndorsementActions";

export const metadata = { title: "Course endorsement requests" };
export const dynamic = "force-dynamic";

/*
 * The state as a chip by meaning, in sentence case (it was tracked-out
 * capitals): waiting on this partner is the one that asks for action.
 */
const STATUS_CHIP: Record<LearnerCredentialEndorsementRequest["status"], { label: string; className: string }> = {
  pending: { label: "Pending", className: "chip-urgent" },
  accepted: { label: "Accepted", className: "chip-success" },
  declined: { label: "Declined", className: "chip" },
  revoked: { label: "Revoked", className: "chip" },
};

export default async function EndorsementsPage() {
  const runtimeTerms = await getRuntimeTerms();
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) {
    return (
      <div className="card p-6">
        {guard.message}{" "}
        <Link href="/login" className="font-semibold text-primary underline underline-offset-4">Sign in</Link>
      </div>
    );
  }
  if (!(await isEnabled("enableCredentialEndorsements"))) notFound();
  const requests = await store().learnerCredentials.endorsementRequests();
  // A photograph only when one is approved and photos are on; the lettermark
  // otherwise, which is the normal case. Cosmetic, so a failure is no photo.
  const photos = await avatarUrlsFor([...new Set(requests.map((r) => r.learnerId))])
    .catch(() => new Map<string, string>());

  return (
    <div className="py-4">
      <PageHeader
        tone="brand"
        icon={Award}
        eyebrow={<>{runtimeTerms.partner} trust</>}
        title="Course endorsement requests"
        description="Confirm only courses you taught or supervised. You vouch for the course and its length, nothing else."
      />

      {requests.length === 0 ? (
        /* The empty state on a forming panel: what it is for, one example,
           one next step. */
        <SectionPanel
          tone="forming"
          icon={Inbox}
          title="No endorsement requests yet"
          description="A learner who adds a course you taught to their profile can ask you to confirm it."
        >
          <div className="card p-5 text-sm">
            <p className="text-foreground">
              <span className="font-semibold">For example:</span> someone who finished your three-month polity course asks you to confirm they took it with you.
            </p>
            <Link href="/mentor" className="btn-ghost mt-4 inline-flex">Back to your dashboard</Link>
          </div>
        </SectionPanel>
      ) : (
        <SectionPanel tone="brand" icon={BadgeCheck} title="Requests for you">
          <div className="space-y-4">
          {requests.map((request) => {
            const status = STATUS_CHIP[request.status] ?? { label: request.status, className: "chip" };
            const learnerName = request.learnerName || "a learner";
            return (
              <article key={request.id} className="card p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <Avatar
                      name={request.learnerName || "Learner"}
                      userId={request.learnerId}
                      size="md"
                      imageUrl={photos.get(request.learnerId) ?? null}
                    />
                    <div className="min-w-0">
                      <span className={status.className}>{status.label}</span>
                      <h2 className="mt-1 font-bold">{request.title}</h2>
                      <p className="flex flex-wrap gap-x-3 text-sm text-muted-foreground"><span>Claimed by {learnerName}</span><span>Issued by {request.issuerName}</span></p>
                    </div>
                  </div>
                  {request.durationMonths && <span className="chip">{request.durationMonths} months</span>}
                </div>
                {request.requestNote && <p className="mt-3 rounded-xl border-l-4 border-l-primary bg-accent p-3 text-sm text-foreground">{request.requestNote}</p>}
                {request.status === "pending" && <EndorsementActions id={request.id} />}
              </article>
            );
          })}
          </div>
        </SectionPanel>
      )}
    </div>
  );
}
