import Link from "next/link";
import { myScopes, requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import PendingTopicCard from "./PendingTopicCard";
import BlockedTopicCard from "./BlockedTopicCard";

export const metadata = { title: "Topic moderation" };
export const dynamic = "force-dynamic";

/**
 * I1 — the admin side of the "three blocks in thirty days" consequence
 * (032's `topic_creator_state` / `topic_creation_requires_review`).
 *
 * ⚠️  THERE IS NO "APPROVE" BUTTON. A topic is usable the moment somebody
 *     types it — that is 032's whole point, "usable immediately, reviewed
 *     after" — so a topic that is fine needs nothing from an admin at all.
 *     The only decision that changes anything is BLOCK, and that is the
 *     only action offered for a topic still awaiting a look.
 */
export default async function AdminTopics() {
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
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">You need the safety scope</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Blocking a topic is a moderation act. Ask a platform admin — this is
          refused rather than shown empty.
        </p>
        <Link href="/admin/queue" className="btn-ghost mt-5 inline-flex">The main queue</Link>
      </div>
    );
  }

  const [pending, blocked] = await Promise.all([
    store().topics.pendingReview(),
    store().topics.blockedTopics(),
  ]);

  return (
    <div className="py-4">
      <p className="eyebrow">Admin · safety</p>
      <h1 className="mt-2 text-2xl font-bold">Topic moderation</h1>
      <p className="mb-6 mt-1 text-sm text-muted-foreground">
        Topics stay usable the moment somebody types them. Three blocks
        against the same person in thirty days holds their next topics here
        for a look, and tells them why — it is not a ban.
      </p>

      <p className="mb-6 flex flex-wrap gap-3">
        <Link href="/admin/queue" className="btn-ghost text-sm">← The main queue</Link>
        <Link href="/admin/topics/merge" className="btn-ghost text-sm">
          Merge a near-duplicate topic →
        </Link>
      </p>

      <section>
        <h2 className="eyebrow mb-3">Awaiting a look</h2>
        <p className="mb-3 text-xs text-muted-foreground">
          Already active and usable — these need nothing from you unless one
          should not be here. Block it if so; otherwise there is nothing to
          click.
        </p>
        {pending.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing waiting.</p>
        ) : (
          <div className="space-y-4">
            {pending.map((t) => (
              <PendingTopicCard key={t.slug} topic={t} />
            ))}
          </div>
        )}
      </section>

      <section className="mt-8">
        <h2 className="eyebrow mb-3">Currently blocked</h2>
        {blocked.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing blocked.</p>
        ) : (
          <div className="space-y-4">
            {blocked.map((t) => (
              <BlockedTopicCard key={t.slug} topic={t} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
