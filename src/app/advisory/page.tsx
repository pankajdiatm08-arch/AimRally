import { notFound } from "next/navigation";
import BackLink from "@/components/common/BackLink";
import Link from "next/link";
import { Compass, MessagesSquare, Users } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { listAdvisory } from "@/lib/advisory/service";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import AdvisoryCard from "./AdvisoryCard";

// Flags are read below and toggle at runtime, so this route must never be
// statically rendered — a baked-in flag value would ignore the admin console.
export const dynamic = "force-dynamic";

export const metadata = { title: "Advisory requests" };

export default async function AdvisoryPage() {
  const runtimeTerms = await getRuntimeTerms();
  const identity = await getIdentity();
  if (!identity) return <div className="card mx-auto max-w-2xl p-6"><h1 className="text-2xl font-bold">Sign in required</h1><Link href="/login" className="btn-primary mt-4 inline-flex">Sign in</Link></div>;
  if (!(await isEnabled("enableCareerAdvisory"))) notFound();
  const requests = await listAdvisory();
  const openForPartner = requests.filter((request) => request.status === "open" && request.learnerId !== identity.userId);
  const mine = requests.filter((request) => request.learnerId === identity.userId || request.acceptedBy === identity.userId || request.preferredPartnerId === identity.userId);

  return (
    <div className="space-y-6 py-4">
      <PageHeader
        back={<BackLink href="/progress" label="Back to your progress" />}
        tone="brand"
        icon={Compass}
        eyebrow="Private, outcome-focused guidance"
        title="Advisory"
        description={<>Get one-to-one guidance before a new role or a big decision. Nobody is asked to share confidential work.</>}
        actions={<Link href="/advisory/new" className="btn-inverse">New request</Link>}
      />
      {openForPartner.length > 0 && (
        <SectionPanel tone="forming" icon={Users} title="Requests you can help with" description="Learners waiting for someone with your experience.">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{openForPartner.map((request) => <AdvisoryCard key={request.id} request={request} />)}</div>
        </SectionPanel>
      )}
      <SectionPanel tone="brand" icon={MessagesSquare} title="Your requests and engagements">{mine.length > 0 ? <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{mine.map((request) => <AdvisoryCard key={request.id} request={request} />)}</div> : (
        /* The empty state says what advisory is FOR, benefit first, gives one
           concrete question somebody might bring, and offers one next step:
           the same "New request" the header carries. */
        <div className="card p-6 sm:p-7">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden>
              <Compass className="h-6 w-6" />
            </span>
            <div className="min-w-0">
              <p className="text-sm text-muted-foreground">No advisory requests yet.</p>
              <h3 className="mt-1 text-lg font-bold">Get one-to-one guidance before a big decision</h3>
              <p className="mt-1 max-w-2xl text-sm leading-relaxed text-foreground">
                Talk privately with an eligible {runtimeTerms.partnerLower} who has already made the move you are weighing, and come away with clearer next steps. Nobody is asked to share confidential work.
              </p>
              <p className="mt-3 max-w-2xl rounded-xl border border-primary/25 bg-accent p-3 text-sm text-accent-foreground">
                <span className="font-semibold">For example:</span> &ldquo;I am choosing between two exam tracks. Which one fits the job I want?&rdquo;
              </p>
              <Link href="/advisory/new" className="btn-primary mt-4 inline-flex">New request</Link>
            </div>
          </div>
        </div>
      )}</SectionPanel>
    </div>
  );
}
