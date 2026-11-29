import Link from "next/link";
import { notFound } from "next/navigation";
import { Ticket } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SessionTime from "@/components/common/SessionTime";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { avatarUrlsFor } from "@/lib/media/service";
import SeatPicker, { type Candidate } from "./SeatPicker";

export const metadata = { title: "Buy seats" };
export const dynamic = "force-dynamic";

/**
 * F4 — the multi-seat picker.
 *
 * Candidates come from the pool this session grew out of, because that is
 * who the payer actually knows. Offering a search over every learner on the
 * platform would let somebody buy a seat for a stranger, which is a
 * harassment vector rather than a feature.
 */
export default async function SeatsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const identity = await getIdentity();

  if (!identity) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Sign in required</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          We need to know who paid, so a refund can go back to the right person.
        </p>
        <Link href={`/login?next=/sessions/${id}/seats`} className="btn-primary mt-5 inline-flex">
          Sign in
        </Link>
      </div>
    );
  }

  if (!(await isEnabled("enableThirdPartyPayment"))) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Buying for others is not open yet</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          You can still take your own seat.
        </p>
        <Link href={`/sessions/${id}/checkout`} className="btn-primary mt-5 inline-flex">
          Take a seat
        </Link>
      </div>
    );
  }

  const data = store();
  const session = await data.sessions.summary(id);
  if (!session) notFound();

  if (session.free || session.pricePaise === 0) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">This class is free</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          There is nothing to buy — everyone can just join.
        </p>
        <Link href={`/sessions/${id}`} className="btn-primary mt-5 inline-flex">
          Back to the class
        </Link>
      </div>
    );
  }

  /**
   * Who the payer may buy for: the pool's members, plus themselves.
   *
   * `seatFunding` tells us who is already covered — shown as disabled rather
   * than hidden, so the payer can see that their friend is already sorted
   * instead of wondering why they are missing.
   */
  const candidates: Candidate[] = [];

  if (session.campaignId) {
    const members = await data.campaigns.members(session.campaignId).catch(() => []);
    for (const m of members) {
      const [profile, funding] = await Promise.all([
        data.sessions.profileOf(m.userId),
        data.learners.seatFunding(id, m.userId).catch(() => ({ paid: false })),
      ]);
      candidates.push({
        userId: m.userId,
        name:
          m.userId === identity.userId
            ? `${profile?.fullName ?? "You"} (you)`
            : profile?.fullName ?? "A learner",
        alreadyPaid: funding.paid === true,
      });
    }
  }

  // A session created directly has no pool, so the only person to pay for is
  // the caller.
  if (candidates.length === 0) {
    const [profile, funding] = await Promise.all([
      data.sessions.profileOf(identity.userId),
      data.learners.seatFunding(id, identity.userId).catch(() => ({ paid: false })),
    ]);
    candidates.push({
      userId: identity.userId,
      name: `${profile?.fullName ?? "You"} (you)`,
      alreadyPaid: funding.paid === true,
    });
  }

  // Faces for the people being paid for. A photograph only when approved and
  // photos are on; otherwise the lettermark. Cosmetic, so a failure is none.
  const photos = await avatarUrlsFor(candidates.map((c) => c.userId))
    .catch(() => new Map<string, string>());

  return (
    <div className="mx-auto max-w-lg py-6">
      {/* 9 Oct: the marigold band — buying seats for your group is a group
          forming. The time sits on a white strip so its "your time" line
          keeps its contrast (muted ink on marigold would not). */}
      <PageHeader
        tone="forming"
        icon={Ticket}
        eyebrow="Buy seats"
        title={session.title}
      >
        <div className="inline-flex rounded-xl bg-card px-3 py-2 text-sm text-foreground">
          <SessionTime utc={session.scheduledAt} canonicalTz={session.timezone} />
        </div>
      </PageHeader>

      <SeatPicker
        sessionId={id}
        candidates={candidates.map((c) => ({ ...c, imageUrl: photos.get(c.userId) ?? null }))}
        seatPricePaise={session.pricePaise}
        seatsLeft={session.seatsLeft}
      />

      <p className="mt-4 text-xs text-muted-foreground">
        Only people in this group are listed. Nobody can buy a seat for a
        stranger.
      </p>
    </div>
  );
}
