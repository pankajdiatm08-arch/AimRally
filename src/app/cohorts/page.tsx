import { notFound } from "next/navigation";
import Link from "next/link";
import { getIdentity } from "@/lib/auth/guards";
import { Building2, GraduationCap, MailOpen, Users } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { getConfig, isEnabled } from "@/lib/config/flags";
import { verticalLabel } from "@/lib/config/verticalLabel";
import DomainArtwork, { domainStyle, inferDomainFamily } from "@/components/discovery/DomainArtwork";
import { store } from "@/lib/db";
import NewInstitution from "./NewInstitution";

export const metadata = { title: "Cohorts" };
export const dynamic = "force-dynamic";

const KIND_COPY: Record<string, string> = {
  college: "College",
  coaching_centre: "Coaching centre",
  school: "School",
  other: "Institution",
};

/**
 * Cohorts and institutions (migration 037, app layer).
 *
 * ⚠️  A COHORT HOLDS NO MONEY AND CANNOT ENROL ANYBODY INTO A PAID SESSION,
 *     and this page says so out loud. A registrar looking at a roster of
 *     forty names will otherwise reasonably assume "add to cohort" is how
 *     you sign a batch up for a class — and then discover otherwise at the
 *     worst moment. Stating the boundary is cheaper than the support ticket.
 */
export default async function CohortsPage() {
  /**
   * ⚠️  THE FLAG IS CHECKED BEFORE THE SESSION, AND THE ORDER IS THE POINT.
   *
   *     It used to be the other way round: an anonymous visitor got a
   *     friendly "Sign in required — cohorts are private to the people on
   *     them" page, and the flag was only consulted afterwards. Measured
   *     against real Postgres with the flag as seeded (`learnerEnabled`,
   *     `mentorEnabled` and `anonymousEnabled` all false):
   *
   *         anonymous -> 200  "Sign in required"
   *         learner   -> 404
   *         dual      -> 404
   *
   *     No data leaked — the early return renders nothing but an invitation.
   *     But it ADVERTISED a switched-off feature to exactly the people who
   *     cannot use it, and the reward for accepting the invitation was a 404.
   *
   *     That inverts this project's own rule: a dormant thing is ABSENT, not
   *     hidden, and certainly not offered. Checking the flag first makes the
   *     answer the same for everyone — the feature is off, so the page does
   *     not exist — which is also what "fail closed" (rule 7) means when the
   *     subject is a door rather than a payment.
   */
  if (!(await isEnabled("enableCohorts"))) notFound();

  const identity = await getIdentity();

  if (!identity) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Sign in required</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Cohorts are private to the people on them.
        </p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  const data = store();
  const [cohorts, institutions, config] = await Promise.all([
    data.cohorts.myCohorts().catch(() => []),
    data.cohorts.myInstitutions().catch(() => []),
    getConfig(),
  ]);

  const invited = cohorts.filter((c) => c.memberStatus === "invited");
  const mine = cohorts.filter((c) => c.memberStatus !== "invited");

  return (
    <div className="mx-auto max-w-3xl py-6">
      <PageHeader
        tone="brand"
        icon={GraduationCap}
        eyebrow="Groups"
        title="Cohorts"
        description="A college or coaching centre running its own students as a group."
      />

      {/* Unanswered invitations first: the only rows needing an action. An
          invitation is a group forming, so the marigold panel. */}
      {invited.length > 0 && (
        <SectionPanel
          tone="forming"
          icon={MailOpen}
          title={invited.length === 1 ? "An invitation" : `${invited.length} invitations`}
          description="Joining lets its staff show you their classes. It never signs you up for anything or charges you."
        >
          <ul className="space-y-3">
            {invited.map((c) => (
              <li key={c.cohortId} className="card p-4 ring-2 ring-primary/35">
                {/* Words as well as the ring: colour is never the only signal. */}
                <span className="chip-urgent">Waiting for your answer</span>
                <p className="mt-2 break-words font-bold leading-snug">{c.name}</p>
                <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
                  <span>{KIND_COPY[c.institutionKind ?? "other"]}</span>
                  <span>{c.institutionName}</span>
                  <span>as a {c.memberRole}</span>
                </p>
                <Link href={`/cohorts/${c.cohortId}`} className="btn-primary mt-3 inline-flex text-sm">
                  Read it and decide
                </Link>
              </li>
            ))}
          </ul>
        </SectionPanel>
      )}

      <SectionPanel tone="brand" icon={Users} title="Your cohorts">
        {mine.length === 0 ? (
          <div className="card flex gap-4 p-6">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden>
              <Users className="h-5 w-5" />
            </span>
            <p className="text-content text-foreground">
              You are not on a cohort yet. Ask your college or coaching centre
              to invite you, or register your institution below and run one yourself.
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {mine.map((c) => {
              // A cohort on a track carries the track's colour, as a class
              // card does: the thin rule and the domain wash.
              const track = c.verticalKey ? verticalLabel(config.verticals, c.verticalKey) : null;
              const family = track
                ? inferDomainFamily({
                    key: c.verticalKey,
                    label: track,
                    category: config.verticals.find((v) => v.key === c.verticalKey)?.category ?? null,
                  })
                : null;
              return (
                <li key={c.cohortId}>
                  <Link
                    href={`/cohorts/${c.cohortId}`}
                    data-domain={family ?? undefined}
                    style={family ? domainStyle(family, c.verticalKey) : undefined}
                    className="card-interactive overflow-hidden p-0"
                  >
                    {track && <DomainArtwork verticalKey={c.verticalKey} verticalLabel={track} rule />}
                    <div className="p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="flex flex-wrap gap-x-3 eyebrow">
                            <span>{KIND_COPY[c.institutionKind ?? "other"]}</span>
                            {track && <span>{track}</span>}
                          </p>
                          <p className="mt-1 break-words font-bold leading-snug">{c.name}</p>
                          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
                            <span>{c.institutionName}</span>
                            <span>
                              {c.memberCount}{" "}
                              {c.memberCount === 1 ? "member" : "members"}
                            </span>
                            <span>
                              {c.sessionCount}{" "}
                              {c.sessionCount === 1 ? "class" : "classes"}
                            </span>
                          </p>
                        </div>
                        {c.isAdmin && (
                          <span className="chip-brand shrink-0">
                            you administer this
                          </span>
                        )}
                      </div>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </SectionPanel>

      <SectionPanel tone="brand" icon={Building2} title="Institutions you administer">
        {institutions.length > 0 && (
          <ul className="space-y-3">
            {institutions.map((i) => (
              <li key={i.institutionId} className="card p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden>
                      <Building2 className="h-5 w-5" />
                    </span>
                    <div className="min-w-0">
                      <p className="break-words font-bold">{i.name}</p>
                      <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
                        <span>{KIND_COPY[i.kind ?? "other"]}</span>
                        {i.city && <span>{i.city}</span>}
                        <span>
                          {i.cohortCount}{" "}
                          {i.cohortCount === 1 ? "cohort" : "cohorts"}
                        </span>
                        <span>you are {i.adminRole}</span>
                      </p>
                    </div>
                  </div>
                  {/* Unverified is stated, not hidden. It is the honest
                      position and it explains the absence from listings. */}
                  <span
                    className={`shrink-0 ${
                      i.verified
                        ? "chip-success"
                        : "chip"
                    }`}
                  >
                    {i.verified ? "verified" : "not verified yet"}
                  </span>
                </div>
                <Link
                  href={`/institutions/${i.institutionId}`}
                  className="btn-ghost mt-3 inline-flex text-sm"
                >
                  Manage cohorts and staff
                </Link>
              </li>
            ))}
          </ul>
        )}

        <NewInstitution hasAny={institutions.length > 0} />
      </SectionPanel>
    </div>
  );
}