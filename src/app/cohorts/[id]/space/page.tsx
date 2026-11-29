import Link from "next/link";
import { getIdentity } from "@/lib/auth/guards";
import { getConfig, isEnabled } from "@/lib/config/flags";
import { verticalLabel } from "@/lib/config/verticalLabel";
import DomainArtwork from "@/components/discovery/DomainArtwork";
import { store } from "@/lib/db";
import CohortSpace from "./CohortSpace";
import CohortLeaderboard from "./CohortLeaderboard";

export const metadata = { title: "Cohort space" };
export const dynamic = "force-dynamic";

export default async function CohortSpacePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const identity = await getIdentity();
  if (!identity) {
    return <div className="card mx-auto mt-10 max-w-md p-6 text-center"><h1 className="text-xl font-bold">Sign in required</h1><Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link></div>;
  }
  if (!(await isEnabled("enableCohorts")) || !(await isEnabled("enableCohortSpaces"))) {
    return <div className="card mx-auto mt-10 max-w-md p-6 text-center"><h1 className="text-xl font-bold">Cohort collaboration is not available</h1><Link href={`/cohorts/${id}`} className="btn-primary mt-5 inline-flex">Back to cohort</Link></div>;
  }

  const data = store();
  const cohort = (await data.cohorts.myCohorts().catch(() => [])).find((item) => item.cohortId === id);
  if (!cohort || cohort.memberStatus === "invited") {
    return <div className="card mx-auto mt-10 max-w-md p-6 text-center"><h1 className="text-xl font-bold">Cohort space unavailable</h1><p className="mt-2 text-sm text-muted-foreground">Accept the cohort invitation before viewing member discussions.</p><Link href={`/cohorts/${id}`} className="btn-primary mt-5 inline-flex">Back to cohort</Link></div>;
  }

  const [posts, notes, codePadsEnabled, leaderboardEnabled] = await Promise.all([
    data.cohortSpaces.posts(id),
    data.cohortSpaces.notes(id),
    isEnabled("enableCohortCodePads"),
    isEnabled("enableCohortLeaderboard"),
  ]);
  const leaderboard = leaderboardEnabled
    ? await data.cohortSpaces.leaderboard(id)
    : [];
  const canAnnounce = cohort.isAdmin || (cohort.memberRole === "mentor" && cohort.memberStatus === "active");
  const canOptIntoLeaderboard = cohort.memberRole === "learner" && cohort.memberStatus === "active";
  const initiallyOptedIn = leaderboard.some((entry) => entry.isCurrentUser);

  // The cohort's track, as the thin rule on its header card. Cosmetic.
  const config = await getConfig();
  const trackLabel = cohort.verticalKey ? verticalLabel(config.verticals, cohort.verticalKey) : null;

  return (
    <div className="mx-auto max-w-4xl py-6">
      {/* The cohort's own header card stays (an entity page). 9 Oct: the
          leaderboard sits on a leaf panel and the posts on indigo ones. */}
      <header className="card overflow-hidden p-0">
        {trackLabel && (
          <DomainArtwork
            verticalKey={cohort.verticalKey}
            verticalLabel={trackLabel}
            category={config.verticals.find((v) => v.key === cohort.verticalKey)?.category ?? null}
            rule
          />
        )}
        <div className="flex flex-wrap items-start justify-between gap-4 p-5 sm:p-6">
          <div className="min-w-0">
            <p className="eyebrow flex flex-wrap gap-x-3">
              <span>Private cohort collaboration</span>
              {trackLabel && <span>{trackLabel}</span>}
            </p>
            <h1 className="mt-2 break-words text-3xl font-bold leading-tight">{cohort.name}</h1>
            <p className="mt-2 max-w-2xl text-content text-muted-foreground">Discuss, share resources and keep notes together. Nothing here changes enrolment, payments or attendance.</p>
          </div>
          <Link href={`/cohorts/${id}`} className="btn-ghost text-sm">Cohort overview</Link>
        </div>
      </header>
      <div className="mt-6 space-y-6">
        {leaderboardEnabled && (
          <CohortLeaderboard
            cohortId={id}
            initialEntries={leaderboard}
            canOptIn={canOptIntoLeaderboard}
            initiallyOptedIn={initiallyOptedIn}
          />
        )}
        <CohortSpace
          cohortId={id}
          initialPosts={posts}
          initialNotes={notes}
          canAnnounce={canAnnounce}
          canModerate={cohort.isAdmin}
          codePadsEnabled={codePadsEnabled}
        />
      </div>
    </div>
  );
}
