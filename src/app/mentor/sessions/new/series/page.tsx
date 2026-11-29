import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import Link from "next/link";
import { CalendarClock, Repeat, ShieldAlert } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { requireRole } from "@/lib/auth/guards";
import { isEnabled, getConfig } from "@/lib/config/flags";
import { store } from "@/lib/db";
import PublishModeTabs from "../PublishModeTabs";
import NewSeriesForm from "./NewSeriesForm";

export const metadata = { title: "Publish a series" };
export const dynamic = "force-dynamic";

/**
 * I4 — a verified mentor publishes N independently-scheduled classes from
 * one definition. Sibling to `/mentor/sessions/new` rather than a mode
 * inside it: the field sets barely overlap (a cadence and an occurrence
 * count replace a single date; there is no refund-tier step, because
 * `create_series` takes none) and the single-class path must not risk
 * regressing to gain a toggle.
 */
export default async function NewSeriesPage() {
  const runtimeTerms = await getRuntimeTerms();
  const guard = await requireRole(["mentor"]);

  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">
          {guard.status === 401 ? "Sign in required" : `${runtimeTerms.partner} access needed`}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href={guard.status === 401 ? "/login" : "/join/mentor"} className="btn-primary mt-5 inline-flex">
          {guard.status === 401 ? "Sign in" : `Apply as a ${runtimeTerms.partner}`}
        </Link>
      </div>
    );
  }

  const data = store();
  const [mentor, config, myCredentials, seriesOn] = await Promise.all([
    data.identity.getMentorProfile(guard.identity.userId),
    getConfig(),
    data.topics.credentialsOf(guard.identity.userId),
    isEnabled("enableSeries"),
  ]);

  const joiningMode = await data.partnerOnboarding.mode();
  if (!mentor?.verifiedTitle && joiningMode === "documents") {
    return (
      <div className="mx-auto max-w-2xl py-4">
        <PageHeader tone="brand" icon={Repeat} eyebrow={runtimeTerms.partner} title="Publish a series" />
        {/* Needs their action, so the urgent panel with its solid chip. */}
        <SectionPanel
          tone="urgent"
          icon={ShieldAlert}
          title="Verification first"
          description={`Free or paid, every class puts you in front of ${runtimeTerms.learnersLower}, so you need to be verified first.`}
        >
          <Link href="/mentor/verify" className="btn-primary inline-flex">Get verified</Link>
        </SectionPanel>
      </div>
    );
  }

  // Fails closed (rule 7): `enableSeries` is off by default, and a form
  // that looks live for a switched-off feature is worse than none at all.
  if (!seriesOn) {
    return (
      <div className="mx-auto max-w-2xl py-4">
        <PageHeader
          tone="brand"
          icon={Repeat}
          eyebrow={runtimeTerms.partner}
          title="Publish a series"
          description="Several classes from one setup. Each can be joined, paid for or cancelled on its own."
        >
          <PublishModeTabs mode="series" />
        </PageHeader>
        {/* A feature that is off, said plainly ("not open yet", never
            "switched on") with the one next step, on an indigo panel with its
            solid chip (was the pale info tint). */}
        <SectionPanel tone="brand" icon={CalendarClock} title="Recurring series are not open yet.">
          <Link href="/mentor/sessions/new" className="btn-primary inline-flex">Publish one class instead</Link>
        </SectionPanel>
      </div>
    );
  }

  // Only domains this mentor could actually publish into — `create_series`
  // calls `assert_can_publish_in` per domain, unlike ordinary single-class
  // creation, and a credential in a now-dormant vertical is not a real
  // option even though the row still exists.
  const enabledKeys = new Set(config.verticals.map((v) => v.key));
  const publishable = myCredentials
    .map((c) => c.domain)
    .filter((domain) => enabledKeys.has(domain));
  // 306: outside 'documents' mode, tracks that do not require proof are open
  // too (`assert_can_publish_in` applies the same rule per domain).
  const proofRequiredKeys = joiningMode === "documents"
    ? null
    : await data.partnerOnboarding.tracks()
        .then((ts) => new Set(ts.filter((t) => t.proofRequired).map((t) => t.key)))
        .catch(() => new Set<string>());
  const verticals = config.verticals.filter((v) =>
    publishable.includes(v.key) || (proofRequiredKeys !== null && !proofRequiredKeys.has(v.key)));

  return (
    <div className="mx-auto max-w-2xl py-4">
      <PageHeader
        tone="brand"
        icon={Repeat}
        eyebrow={runtimeTerms.partner}
        title="Publish a series"
        description="Several classes from one setup. Each can be joined, paid for or cancelled on its own."
      >
        <PublishModeTabs mode="series" />
      </PageHeader>

      {verticals.length === 0 ? (
        // Needs their action: the urgent panel, its solid chip, the words at
        // full ink and the one next step as a button (was urgent text and an
        // inline link on an alpha tint).
        <SectionPanel
          tone="urgent"
          icon={ShieldAlert}
          title="You need a verified credential in a current track to publish a series."
        >
          <Link href="/mentor/verify" className="btn-primary inline-flex">Add a credential</Link>
        </SectionPanel>
      ) : (
        // The form's numbered white sections sit on one indigo panel.
        <SectionPanel tone="brand">
          <NewSeriesForm
            verticals={verticals.map((v) => ({ key: v.key, label: v.label }))}
            defaultVertical={publishable[0] ?? ""}
          />
        </SectionPanel>
      )}
    </div>
  );
}
