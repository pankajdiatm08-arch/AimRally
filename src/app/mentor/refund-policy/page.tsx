import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays, Layers, Lock, RotateCcw, ShieldCheck } from "lucide-react";
import SessionTime from "@/components/common/SessionTime";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { selectableTiers } from "@/lib/payments/refundPolicy";
import TierPicker from "./TierPicker";

export const metadata = { title: "Refund terms" };
export const dynamic = "force-dynamic";

/**
 * Phase C, Journey 2 — the refund tier selector.
 *
 * Terms are per SESSION, not per mentor, so this lists sessions rather
 * than offering one account-wide switch. That is not a UI preference: the
 * tier is frozen onto each order at checkout, so two sessions sold a week
 * apart can legitimately carry different terms, and a single global
 * control would imply a retroactive power that does not exist.
 */
export default async function RefundPolicyPage() {
  const runtimeTerms = await getRuntimeTerms();
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">{runtimeTerms.partner} access needed</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Refund terms are set by whoever runs the class.
        </p>
        <Link href="/join/mentor" className="btn-primary mt-5 inline-flex">Become a {runtimeTerms.partner}</Link>
      </div>
    );
  }

  const data = store();
  const { enabled, tiers, defaultTier } = await selectableTiers(guard.identity.userId);

  // ⚠️  THE WHOLE PAGE GOES, not just the picker. This page exists to SET
  //     refund terms; with nothing to set it was a description of three
  //     tiers a mentor cannot choose, headed "Tiers are switched off". The
  //     nav does not link here when it is off, so a typed URL or a stale
  //     bookmark gets the same answer as any other absent page.
  //
  //     What a learner is told is not affected — that lives on checkout
  //     and withdrawal, where a refund actually gets decided.
  if (!enabled) notFound();
  const sessions = await data.sessions.listForMentor(guard.identity.userId);

  const upcoming = sessions.filter(
    (s) => s.status === "scheduled" || s.status === "confirmed"
  );

  // ⚠️  "Has anyone paid yet" is deliberately NOT computed here. There is
  //     no per-session paid count that is cheap and correct, and an
  //     approximation would either hide a control that works or offer one
  //     that fails. The server raises POLICY_FROZEN and the picker surfaces
  //     it — the authority stays in one place.
  const rows = await Promise.all(
    upcoming.map(async (s) => ({
      session: s,
      policy: await data.refundPolicies.forSession(s.id),
    }))
  );

  return (
    <div className="mx-auto max-w-2xl py-6">
      {/* Money terms: the calm band (colour pass, 9 Oct). No track
          decoration anywhere on this page — colour by meaning only. */}
      <PageHeader
        tone="calm"
        icon={RotateCcw}
        eyebrow={runtimeTerms.partner}
        title="Refund terms"
        description={`What a ${runtimeTerms.learnerLower} gets back if they pull out. You set it per class, and they see it before paying.`}
      />

      {/* The floor, first and unmissable. Every tier below is a variation
          on how the REST is handled — none of them touches this.
          A guarantee (a promise that holds), not an amount, so the leaf
          panel with its solid shield chip: never carried by colour alone. */}
      {/* No children, so the bottom padding is trimmed by the heading row's
          own margin: pb-1 + mb-4 = the panel's p-5 (and sm: pb-2 + mb-4 = p-6). */}
      <SectionPanel
        tone="success"
        icon={ShieldCheck}
        title={`If the class does not happen, the ${runtimeTerms.learnerLower} gets 100% back.`}
        description="No tier or setting can change this."
        className="pb-1 sm:pb-2"
      />

      <SectionPanel tone="brand" icon={Layers} title="The three tiers">
        <ul className="space-y-2">
          {tiers.map((t) => (
            <li key={t.tier} className="card p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold">{t.label}</span>
                {/* The default as a solid chip; "Locked" as the brand tint
                    with a lock, the way settings marks a locked row. */}
                {t.tier === defaultTier && (
                  <span className="chip-brand-solid">Default</span>
                )}
                {!t.allowed && (
                  <span className="chip-brand">
                    <Lock aria-hidden className="h-3 w-3" />
                    Locked
                  </span>
                )}
              </div>
              <p className="mt-1 text-sm text-muted-foreground">{t.description}</p>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-foreground">
          Stricter terms unlock as you build a track record.
        </p>
      </SectionPanel>

      <SectionPanel tone="brand" icon={CalendarDays} title="Your upcoming classes">
        {rows.length === 0 ? (
          // Empty: what the list is for, one example, then the one next step.
          <div className="card p-5">
            <p className="text-content text-foreground">
              Each class you publish appears here, so you can choose its refund
              terms before anyone pays. For example, a paid answer-writing class
              next week.
            </p>
            <Link href="/mentor/sessions/new" className="btn-primary mt-4 inline-flex">Create a class</Link>
          </div>
        ) : (
          <ul className="space-y-3">
            {rows.map(({ session, policy }) => (
              <li key={session.id} className="card p-5">
                <h3 className="card-title">
                  <Link href={`/sessions/${session.id}`} className="hover:text-primary hover:underline focus-visible:underline">
                    {session.title}
                  </Link>
                </h3>
                <div className="mt-1">
                  <SessionTime utc={session.scheduledAt} canonicalTz={session.timezone} />
                </div>

                <div className="mt-3">
                  {/* `frozen` was `!enabled`, which is now unreachable —
                      the page 404s in that case. It stays as a prop because
                      an ALREADY-SOLD session's terms are frozen for a
                      different and permanent reason: the tier was written
                      onto the order at checkout. */}
                  <TierPicker
                    sessionId={session.id}
                    current={policy?.tier ?? null}
                    frozen={false}
                    options={tiers.map((t) => ({
                      tier: t.tier,
                      label: t.label,
                      allowed: t.allowed,
                    }))}
                  />
                  <p className="mt-2 text-sm text-muted-foreground">
                    Locks once someone pays, because they agreed to these terms.
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionPanel>
    </div>
  );
}
