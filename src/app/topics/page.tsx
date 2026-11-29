import Link from "next/link";
import { CalendarDays, Hash, Hourglass, Tags, Users } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import FollowTopic from "./FollowTopic";

import { terms } from "@/config/terminology";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
export const metadata = { title: "Topics" };
export const dynamic = "force-dynamic";

/**
 * I3 — topics, and what has people waiting.
 *
 * Ordered by unmet demand: topics with followers and NO upcoming sessions
 * first. That ordering is the point of the page for both sides — a learner
 * sees they are not alone in wanting something, and a {terms.partnerLower} reading the
 * same list sees exactly what to publish.
 */
export default async function TopicsPage({
  searchParams,
}: {
  searchParams: Promise<{ topic?: string }>;
}) {
  const runtimeTerms = await getRuntimeTerms();
  const { topic: requestedTopic } = await searchParams;
  const identity = await getIdentity();

  if (!(await isEnabled("enableTopicFollows"))) {
    return (
      <div className="card mx-auto mt-10 max-w-md p-6 text-center">
        <h1 className="text-xl font-bold">Topics are not open yet</h1>
        <Link href="/discover" className="btn-primary mt-5 inline-flex">Browse classes</Link>
      </div>
    );
  }

  const data = store();
  const demand = await data.community.unmetDemand(40);
  const following = identity
    ? new Set(await data.community.myTopicFollows(identity.userId))
    : new Set<string>();

  const waiting = demand.filter((t) => t.upcomingSessions === 0 && t.followers > 0);
  const covered = demand.filter((t) => t.upcomingSessions > 0);
  const quiet = demand.filter((t) => t.upcomingSessions === 0 && t.followers === 0);

  return (
    <div className="mx-auto max-w-3xl py-6">
      {/* 9 Oct: a MARIGOLD band. This page is demand — people gathering
          around a topic before anyone teaches it — which is what the
          forming colour means everywhere else. */}
      <PageHeader
        tone="forming"
        icon={Hourglass}
        eyebrow="Topics"
        title="What people are waiting for"
        description={<>Follow a topic to hear when a class appears. It also shows {runtimeTerms.partnersLower} what to teach.</>}
      />

      <div className="space-y-6">
      {!identity && (
        <p className="notice-info p-4">
          <Link href="/login" className="font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">Sign in</Link> to follow a topic.
          You can look without one.
        </p>
      )}

      {/* G8: arrived from a zero-result search with a specific term. Always
          offered, whether or not it happens to already be in the top 40
          below — `upsert_topic` finds the existing one by its deterministic
          slug either way, so this is never wrong, only sometimes redundant. */}
      {requestedTopic && identity && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-l-4 border-forming-deep/35 border-l-forming bg-forming-tint p-4">
          <p className="text-sm text-foreground">
            Follow <strong>&ldquo;{requestedTopic}&rdquo;</strong> to hear when a class appears.
          </p>
          <FollowTopic label={requestedTopic} initiallyFollowing={false} />
        </div>
      )}
      {requestedTopic && !identity && (
        <p className="notice-info p-4">
          <Link href={`/login?next=${encodeURIComponent(`/topics?topic=${requestedTopic}`)}`} className="font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
            Sign in
          </Link>{" "}
          to follow &ldquo;{requestedTopic}&rdquo;.
        </p>
      )}

      {demand.length === 0 && (
        <SectionPanel tone="forming" icon={Hash} title="No topics yet">
          <div className="card p-5 sm:p-6">
            <p className="text-content text-foreground">
              Anyone can add a topic when they start a group. Nobody has to approve it.
            </p>
            <p className="mt-3 rounded-xl border border-forming-deep/35 bg-forming-tint p-3 text-sm text-foreground">
              <span className="font-semibold">For example:</span> &ldquo;BPSC Mains answer writing&rdquo;, added with a new group, shows up here for others to follow.
            </p>
            <Link href="/campaigns/new" className="btn-accent mt-4 inline-flex">
              Start a group
            </Link>
          </div>
        </SectionPanel>
      )}

      {waiting.length > 0 && (
        <SectionPanel
          tone="forming"
          icon={Users}
          title="People waiting, nothing scheduled"
          description="Nobody teaches these yet. If you can, start here."
        >
          <ul className="space-y-2">
            {waiting.map((t) => (
              /* Demand that is gathering, so the forming edge and wash: the
                 same marigold a pool carries while it fills. */
              <li key={t.slug} className="card flex flex-wrap items-center justify-between gap-3 border-dashed border-forming-deep/45 p-4">
                <div className="min-w-0">
                  <Link href={`/search?q=${encodeURIComponent(t.label)}`} className="rounded font-semibold text-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
                    {t.label}
                  </Link>
                  <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                    <span className="chip-forming">{t.followers} waiting</span>
                    {t.learnersInterested > 0 && <span>{t.learnersInterested} list it as an interest</span>}
                    <span>no classes yet</span>
                  </p>
                </div>
                {identity && <FollowTopic slug={t.slug} initiallyFollowing={following.has(t.slug)} />}
              </li>
            ))}
          </ul>
        </SectionPanel>
      )}

      {covered.length > 0 && (
        <SectionPanel tone="success" icon={CalendarDays} title="Already being taught">
          <ul className="space-y-2">
            {covered.map((t) => (
              <li key={t.slug} className="card flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0">
                  <Link href={`/search?q=${encodeURIComponent(t.label)}`} className="rounded font-semibold text-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
                    {t.label}
                  </Link>
                  <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                    <span className="chip-success">
                      {t.upcomingSessions} upcoming class
                      {t.upcomingSessions === 1 ? "" : "es"}
                    </span>
                    {t.followers > 0 && <span>{t.followers} following</span>}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Link href={`/search?q=${encodeURIComponent(t.label)}`} className="btn-ghost text-sm">
                    See them
                  </Link>
                  {identity && <FollowTopic slug={t.slug} initiallyFollowing={following.has(t.slug)} />}
                </div>
              </li>
            ))}
          </ul>
        </SectionPanel>
      )}

      {quiet.length > 0 && (
        <SectionPanel tone="brand" icon={Tags} title="Everything else">
          <ul className="flex flex-wrap gap-2">
            {quiet.map((t) => (
              <li key={t.slug}>
                <Link
                  href={`/search?q=${encodeURIComponent(t.label)}`}
                  className="inline-flex min-h-[2.25rem] items-center rounded-full border border-primary/25 bg-card px-3 py-1 text-sm text-foreground hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  {t.label}
                </Link>
              </li>
            ))}
          </ul>
        </SectionPanel>
      )}
      </div>
    </div>
  );
}
