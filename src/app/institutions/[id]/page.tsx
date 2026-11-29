import { notFound } from "next/navigation";
import Link from "next/link";
import { Building2, CheckCircle2, Plug, UserPlus, Users } from "lucide-react";
import { domainStyle, inferDomainFamily } from "@/components/discovery/DomainArtwork";
import SectionPanel from "@/components/layout/SectionPanel";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import AddStaff from "./AddStaff";
import RefundTermsPanel from "./RefundTermsPanel";
import NewCohort from "./NewCohort";

export const metadata = { title: "Institution" };
export const dynamic = "force-dynamic";

const KIND_COPY: Record<string, string> = {
  college: "College",
  coaching_centre: "Coaching centre",
  school: "School",
  other: "Institution",
};

/**
 * Manage one institution — its cohorts and its staff.
 *
 * ⚠️  ONLY AN OWNER SEES THE STAFF CONTROL. `staff` can run cohorts and
 *     cannot recruit more staff; if both could, the two roles would be the
 *     same thing and the distinction would be decorative. The control is
 *     ABSENT for staff rather than shown-and-refused, because there is
 *     nothing for them to do about it — unlike a missing admin scope, which
 *     names itself so somebody can go and ask.
 */
export default async function InstitutionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Sign in required</h1>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  if (!(await isEnabled("enableCohorts"))) notFound();

  const connectorsEnabled = await isEnabled("enableLmsConnectors");
  const data = store();
  const institutions = await data.cohorts.myInstitutions().catch(() => []);
  const institution = institutions.find((i) => i.institutionId === id);

  if (!institution) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Not found</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          You do not administer an institution with that id.
        </p>
        <Link href="/cohorts" className="btn-primary mt-5 inline-flex">Your cohorts</Link>
      </div>
    );
  }

  const cohorts = (await data.cohorts.myCohorts().catch(() => []))
    .filter((c) => c.institutionId === id);

  const verticals = await data.config.listVerticals().catch(() => []);

  return (
    <div className="mx-auto max-w-3xl py-6">
      {/* One header card, as the class and pool pages open: what it is, its
          name, then the facts — where, your role, and whether platform staff
          have verified it, each as its own item rather than a "·" run. */}
      <header className="card overflow-hidden p-0">
        {/* An institution spans tracks, so there is no track rule to draw;
            the brand indigo stands in for it, the same 6px bar. Not
            `domain-rule`: that hook means "a track" to probe:visual-liveness. */}
        <div className="h-1.5 w-full bg-primary" aria-hidden="true" />
        <div className="p-5 sm:p-6">
          <div className="flex items-start gap-4">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-accent text-accent-foreground" aria-hidden>
              <Building2 className="h-6 w-6" />
            </span>
            <div className="min-w-0">
              <p className="eyebrow">{KIND_COPY[institution.kind ?? "other"]}</p>
              <h1 className="mt-1 break-words text-3xl font-bold leading-tight">{institution.name}</h1>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {institution.city && <span className="mr-1">{institution.city}</span>}
            <span className="chip-brand">Your role: {institution.adminRole}</span>
            {institution.verified && (
              <span className="chip-success">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                Verified
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Pending, so dashed (as a forming pool is), on the brand's
          information tint: this is how it works, not a warning. */}
      {!institution.verified && (
        <div className="mt-4 rounded-2xl border border-dashed border-primary/40 bg-accent p-4 text-accent-foreground">
          <p className="text-sm font-bold">Not verified yet</p>
          <p className="mt-1 text-sm">
            Everything here works for your own members. Until our team verifies
            the organisation, it is not listed publicly.
          </p>
        </div>
      )}

      {/* 9 Oct colour pass: the entity header above stays a card; each
          section below is a tinted SectionPanel with white cards on it. */}
      <SectionPanel tone="brand" icon={Users} title="Cohorts" className="mt-8">
        {cohorts.length === 0 ? (
          // Empty: a solid chip, what a cohort is, one example; the next step
          // is "Create a cohort" just below.
          <div className="card flex items-start gap-4 p-5">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden>
              <Users className="h-5 w-5" />
            </span>
            <p className="text-sm text-foreground">
              No cohorts yet. A cohort is one group of students in one track,
              for example a 2026 BPSC batch.
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {cohorts.map((c) => {
              // The track's readable label (a raw key is a database value),
              // falling back to the old upper-cased key for a dormant track.
              const vertical = verticals.find((v) => v.key === c.verticalKey);
              const track = vertical?.label ?? c.verticalKey?.replace(/_/g, " ").toUpperCase() ?? "";
              // Tinted by its track, as class cards are, so a centre's
              // batches are told apart at a glance.
              const family = inferDomainFamily({ key: c.verticalKey, label: track, category: vertical?.category });
              return (
                <li key={c.cohortId}>
                  <Link
                    href={`/cohorts/${c.cohortId}`}
                    data-domain={family}
                    style={domainStyle(family, c.verticalKey)}
                    className="card-interactive p-4"
                  >
                    {track && <p className="eyebrow">{track}</p>}
                    <p className="mt-1 font-bold">{c.name}</p>
                    <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                      <span>{c.memberCount} {c.memberCount === 1 ? "member" : "members"}</span>
                      <span>{c.sessionCount} {c.sessionCount === 1 ? "class" : "classes"}</span>
                    </p>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}

        <NewCohort
          institutionId={id}
          verticals={verticals.map((v) => ({ key: v.key, label: v.label }))}
        />
      </SectionPanel>

      {connectorsEnabled && (
        <SectionPanel
          tone="brand"
          icon={Plug}
          title="External systems"
          description="Send attendance and certificates to your own LMS. If it is down, classes still run."
        >
          <Link href={`/institutions/${id}/integrations`} className="btn-ghost inline-flex text-sm">
            Manage connectors
          </Link>
        </SectionPanel>
      )}

      {institution.adminRole === "owner" && (
        <SectionPanel
          tone="brand"
          icon={UserPlus}
          title="Staff"
          description="Staff can create cohorts and invite students. Only an owner can add more staff."
        >
          <AddStaff institutionId={id} />
        </SectionPanel>
      )}

      {/* 157/158, reachable from 165. Staff of the institution see it; the
          panel itself decides which controls an owner-only action gets. */}
      <RefundTermsPanel institutionId={id} isOwner={institution.adminRole === "owner"} />

      <p className="mt-8">
        <Link href="/cohorts" className="btn-ghost text-sm">Your cohorts</Link>
      </p>
    </div>
  );
}
