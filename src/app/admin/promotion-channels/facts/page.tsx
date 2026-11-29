import Link from "next/link";
import BackLink from "@/components/common/BackLink";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { PROMOTE_INSIGHTS_FLAG } from "@/lib/promote/insights/vocabulary";
import PlaceFactsConsole from "./PlaceFactsConsole";

export const dynamic = "force-dynamic";
export const metadata = { title: "Place facts" };

/**
 * 246 — what staff have checked about each approved place: whether its
 * posting rules allow links, its member count, when it was last active, and
 * the topics it is about. Organisers see these as the reasons behind each
 * place's fit score.
 *
 * ⚠️  `requireScope("platform")`, and NOT GATED ON THE FLAG — 228's rule for
 *     its own console: places are checked before organisers are switched on.
 */
export default async function AdminPlaceFactsPage() {
  const guard = await requireScope("platform");
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Platform access required</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {guard.status === 401
            ? "Sign in with a staff account to see this page."
            : "This page is for platform staff with the platform scope."}
        </p>
        <Link href={guard.status === 401 ? "/login" : "/"} className="btn-secondary mt-5 inline-flex">
          {guard.status === 401 ? "Sign in" : "Back to the app"}
        </Link>
      </div>
    );
  }

  const data = store();
  const [facts, verticals, flags] = await Promise.all([
    data.promote.adminPlaceFacts(),
    data.config.listVerticals(true),
    data.config.listFlags().catch(() => []),
  ]);
  const flag = flags.find((f) => f.key === PROMOTE_INSIGHTS_FLAG);
  const flagLine = !flag
    ? "The Promote insights switch was not found."
    : flag.rollout === "none"
      ? "Organisers cannot see insights yet: the switch is off for everyone."
      : flag.rollout === "listed"
        ? "Insights are on only for the people named on the flag."
        : "Insights are on. Organisers also need Promote itself switched on.";

  return (
    <div className="space-y-6 py-6">
      <BackLink href="/admin/promotion-channels" label="Back to promotion channels" />
      <div>
        <p className="eyebrow">Discovery</p>
        <h1 className="mt-1 text-2xl font-bold">Place facts</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          What you have checked about each approved place. Organisers see these as the reasons behind
          each place&apos;s fit score: its topics, whether its rules allow links, how many members it
          has and when it was last active. Every save needs a reason and is recorded in the audit log.
        </p>
        <p className="mt-2 max-w-2xl rounded-xl border border-border bg-muted/40 p-3 text-sm" data-testid="place-facts-flag">
          {flagLine}{" "}
          <Link href="/admin/flags" className="font-semibold underline">Feature flags</Link>
        </p>
      </div>

      <PlaceFactsConsole
        places={facts.places}
        concepts={facts.concepts}
        verticals={verticals.map((v) => ({ key: v.key, label: v.label }))}
      />
    </div>
  );
}
