import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import Link from "next/link";
import { CalendarPlus, ShieldAlert } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { requireRole } from "@/lib/auth/guards";
import { getConfig } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { selectableTiers } from "@/lib/payments/refundPolicy";
import NewSessionForm from "./NewSessionForm";
import PublishModeTabs from "./PublishModeTabs";

export const metadata = { title: "Publish a class" };
export const dynamic = "force-dynamic";

/**
 * A verified mentor publishes a session — usually free.
 *
 * F29's reasoning: a newly verified mentor has no audience and no ratings,
 * so nobody books them, so they never get ratings. A free session is how
 * that loop is broken, and it costs us nothing to run because there is no
 * payment layer involved at all.
 */
export default async function NewSessionPage() {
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
  const [mentor, config, mine] = await Promise.all([
    data.identity.getMentorProfile(guard.identity.userId),
    getConfig(),
    data.sessions.listForMentor(guard.identity.userId),
  ]);

  // 306: in 'approval' / 'instant' an active partner teaches without a
  // checked title; the database applies the same rule when they publish.
  const joiningMode = await data.partnerOnboarding.mode();
  if (!mentor?.verifiedTitle && joiningMode === "documents") {
    return (
      <div className="mx-auto max-w-2xl py-4">
        <PageHeader tone="brand" icon={CalendarPlus} eyebrow={runtimeTerms.partner} title="Publish a class" />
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

  const activeFree = mine.filter((s) => s.free && s.status === "scheduled").length;

  // ⚠️  Fetched here rather than left as a pointer to a separate page. A
  //     mentor used to publish a paid session having never seen the refund
  //     terms it would sell under — the form said "set your terms under
  //     Refund terms" and moved on. `enableRefundTermsAtCreation` wiring.
  const { enabled: tiersEnabled, tiers, defaultTier } = await selectableTiers(guard.identity.userId);
  const workshopsEnabled = config.flags.enableHandsOnWorkshops === true;
  const webinarsEnabled = config.flags.enableWebinars === true;

  // ⚠️  THE TRACKS THIS PARTNER MAY PUBLISH INTO — the one list the Track
  //     select offers: live tracks the partner holds a LIVE credential in
  //     (`credentials_of` excludes revoked ones, 145/226), plus the open
  //     `general` track any verified partner may use. Migration 260 refuses
  //     anything else in the database; offering it here would only produce a
  //     403 after the partner filled in the whole form. A credential lookup
  //     that fails falls back to every live track — the database still
  //     decides (rule 7: this list is a convenience, the trigger is the gate).
  const credentials = await data.topics.credentialsOf(guard.identity.userId).catch(() => null);
  const verifiedKeys = credentials ? new Set(credentials.map((c) => c.domain)) : null;
  // 306: outside 'documents' mode, every track whose admin switch does not
  // require proof is open too. A failed read falls back to every live track;
  // the database still decides.
  const proofRequiredKeys = joiningMode === "documents"
    ? null
    : await data.partnerOnboarding.tracks()
        .then((ts) => new Set(ts.filter((t) => t.proofRequired).map((t) => t.key)))
        .catch(() => new Set<string>());
  const publishableVerticals = config.verticals
    .filter((v) =>
      verifiedKeys === null || verifiedKeys.has(v.key) || v.key === "general"
      || (proofRequiredKeys !== null && !proofRequiredKeys.has(v.key)))
    .map((v) => ({ key: v.key, label: v.label }));
  const defaultVertical =
    mentor?.domain && publishableVerticals.some((v) => v.key === mentor.domain)
      ? mentor.domain
      : publishableVerticals[0]?.key ?? "";

  return (
    <div className="mx-auto max-w-2xl py-4">
      {/* Indigo band; the one-class / series switch rides in it, because the
          mode is part of what this page is (colour pass, 9 Oct). */}
      <PageHeader
        tone="brand"
        icon={CalendarPlus}
        eyebrow={runtimeTerms.partner}
        title="Publish a class"
        description="A free class is the fastest way to earn your first reviews, and it counts just like a paid one."
      >
        <PublishModeTabs mode="single" />
      </PageHeader>

      {/* The form's numbered white sections sit on one indigo panel. */}
      <SectionPanel tone="brand">
        <NewSessionForm
          verticals={publishableVerticals}
          defaultVertical={defaultVertical}
          activeFreeCount={activeFree}
          tiersEnabled={tiersEnabled}
          tiers={tiers}
          defaultTier={defaultTier}
          workshopsEnabled={workshopsEnabled}
          webinarsEnabled={webinarsEnabled}
          visibilityEnabled={config.flags.enableSessionVisibility === true}
        />
      </SectionPanel>
    </div>
  );
}
