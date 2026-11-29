import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { Ban, ClipboardList, MessageSquareQuote, PhoneCall, ScrollText, type LucideIcon } from "lucide-react";
import BackLink from "@/components/common/BackLink";
import SectionPanel from "@/components/layout/SectionPanel";
import SessionTime from "@/components/common/SessionTime";
import Avatar from "@/components/media/Avatar";
import { serviceStore } from "@/lib/db";
import { salesGate } from "@/lib/leadops/gate";
import ScoreBreakdown from "../ScoreBreakdown";
import SalesLogin from "../SalesLogin";
import LeadActions from "./LeadActions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Lead", robots: { index: false, follow: false } };

const BASIS_LABEL: Record<string, string> = {
  public_profile: "published publicly by them",
  they_messaged_us: "they messaged us first",
  authorised_export: "an authorised export",
  they_told_us: "they told us directly",
};

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  ONE PERSON, EVERYTHING WE HOLD
 * ═══════════════════════════════════════════════════════════════════════
 *  This is the only screen that shows a contact VALUE, and every one is
 *  shown beside the basis on which we hold it. That pairing is not
 *  decoration: a staffer about to dial a number needs to know whether
 *  the person gave it to us or whether it came out of an export, because
 *  those are different conversations and, under DPDP, different
 *  obligations.
 */
export default async function LeadDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const gate = await salesGate();
  if (!gate.ok && gate.reason === "unconfigured") notFound();
  if (!gate.ok) return <SalesLogin />;

  const { id } = await params;

  // serviceStore: the LeadOps tables are deny-all under RLS (217), and
  // the gate above is the authorisation. See the note on /sales.
  let detail;
  try {
    detail = await serviceStore().leadops.detail(id);
  } catch {
    notFound();
  }

  const { lead } = detail;
  const name = lead.displayName ?? "Name not published";

  return (
    <div className="space-y-6 py-6">
      <BackLink href="/sales" label="Back to leads" />

      {/*
        One header card for the person: a lettermark (a lead is not an
        account, so never a photograph and never a seal; the id only keeps
        their colour stable), the name, where they were found, the score.
      */}
      <header className="card flex flex-wrap items-start justify-between gap-4 p-5">
        <div className="flex min-w-0 items-center gap-4">
          <Avatar name={lead.displayName ?? "Lead"} userId={lead.id} size="lg" />
          <div className="min-w-0">
            <p className="eyebrow">Sales</p>
            <h1 className="mt-1 text-2xl font-bold">{name}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {lead.identities.map((i) => `${i.platform}${i.handle ? ` · ${i.handle}` : ""}`).join("  ·  ")}
            </p>
          </div>
        </div>
        <div className="text-right">
          <p className="eyebrow">Priority score</p>
          <p className="amount text-3xl">{lead.score}</p>
          <p className="text-xs text-muted-foreground">out of 100 · {lead.band}</p>
        </div>
      </header>

      {lead.suppressed && (
        <SectionPanel
          tone="urgent"
          icon={Ban}
          title="This person asked not to be contacted."
          description={<>{lead.suppressionReason ?? "No reason was recorded."} Nothing outbound can be logged against them.</>}
        />
      )}

      {/*
        9 Oct: the person's header card stays (an entity page); each section
        below is a tinted panel with its content on a white card. Built from
        SectionPanel's own classes by hand so every `aria-labelledby` and
        heading id stays exactly as it was.
      */}
      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-6">
          {/* ── Contact routes ─────────────────────────────────────── */}
          <section className="section-panel section-panel-brand" aria-labelledby="lead-contacts" data-section-tone="brand">
            <PanelHeading icon={PhoneCall} id="lead-contacts">How we may reach them</PanelHeading>
            <div className="card p-4">
            {detail.contacts.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No contact route we are allowed to use. Anything found without
                a stated basis was dropped, not kept.
              </p>
            ) : (
              <ul className="space-y-2">
                {detail.contacts.map((c) => (
                  <li key={`${c.kind}-${c.value}`} className="text-sm">
                    <span className="font-medium">{c.kind}</span>{" "}
                    <span className="break-all">{c.value}</span>
                    {/* Instants through `<SessionTime>` in India time, the
                        convention this page already uses for activity. */}
                    <span className="block text-xs text-muted-foreground">
                      Held because {BASIS_LABEL[c.consentBasis] ?? c.consentBasis}
                      {c.lastUsedAt
                        ? <> · last used <SessionTime utc={c.lastUsedAt} canonicalTz="Asia/Kolkata" /></>
                        : " · never used"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            </div>
          </section>

          {/* ── What they actually did ─────────────────────────────── */}
          <section className="section-panel section-panel-brand" aria-labelledby="lead-activity" data-section-tone="brand">
            <PanelHeading icon={MessageSquareQuote} id="lead-activity" description="What this record is built on. Nothing here was inferred.">
              What they said
            </PanelHeading>
            <ul className="card space-y-3 p-4">
              {detail.activities.map((a) => (
                <li key={a.id} className="border-l-2 border-primary/40 pl-3">
                  <p className="text-xs text-muted-foreground">
                    {a.platform} ·{" "}
                    <SessionTime utc={a.observedAt} canonicalTz="Asia/Kolkata" />
                  </p>
                  <p className="mt-1 text-sm">{a.textExcerpt}</p>
                  {a.sourceUrl && (
                    <a
                      href={a.sourceUrl}
                      rel="noopener noreferrer nofollow"
                      target="_blank"
                      className="mt-1 inline-block text-xs text-primary underline"
                    >
                      Where they said it
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </section>

          {/* ── Outreach history ───────────────────────────────────── */}
          <section className="section-panel section-panel-brand" aria-labelledby="lead-outreach" data-section-tone="brand">
            <PanelHeading icon={ClipboardList} id="lead-outreach">What we did</PanelHeading>
            <div className="card p-4">
            {detail.outreach.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nobody has contacted them yet.
              </p>
            ) : (
              <ul className="space-y-2">
                {detail.outreach.map((o) => (
                  <li key={o.id} className="text-sm">
                    <span className="font-medium">
                      {o.direction === "inbound" ? "They" : "We"} · {o.channel}
                    </span>{" "}
                    — {o.outcome.replace(/_/g, " ")}
                    <span className="block text-xs text-muted-foreground">
                      <SessionTime utc={o.startedAt} canonicalTz="Asia/Kolkata" />
                      {o.hasRecording ? " · recorded, with consent captured" : ""}
                    </span>
                    {o.notes && <p className="mt-0.5 text-sm text-muted-foreground">{o.notes}</p>}
                  </li>
                ))}
              </ul>
            )}
            </div>
          </section>
        </div>

        <div className="space-y-6">
          {/* The score's heading stays sr-only (the breakdown names itself),
              so this panel is the white card on its tint with no heading row. */}
          <section className="section-panel section-panel-brand" aria-labelledby="lead-score" data-section-tone="brand">
            <h2 id="lead-score" className="sr-only">
              Score breakdown
            </h2>
            <div className="card p-4">
              <ScoreBreakdown reasons={lead.reasons} suppressed={lead.suppressed} />
            </div>
          </section>

          <section className="section-panel section-panel-brand" aria-labelledby="lead-provenance" data-section-tone="brand">
            <PanelHeading icon={ScrollText} id="lead-provenance">Provenance</PanelHeading>
            <div className="card p-4">
            <dl className="space-y-2 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">Why we hold this</dt>
                <dd>{lead.retentionBasis.replace(/_/g, " ")}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Until</dt>
                <dd>
                  {lead.retentionUntil
                    ? <SessionTime utc={lead.retentionUntil} canonicalTz="Asia/Kolkata" />
                    : "Not set"}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">First seen</dt>
                <dd><SessionTime utc={lead.firstSeenAt} canonicalTz="Asia/Kolkata" /></dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Last contacted</dt>
                <dd>
                  {lead.lastContactedAt
                    ? <SessionTime utc={lead.lastContactedAt} canonicalTz="Asia/Kolkata" />
                    : "Never"}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Owner</dt>
                <dd>{lead.ownerName ?? "Unassigned"}</dd>
              </div>
            </dl>
            {!lead.hasStrongIdentifier && (
              <p className="mt-3 text-xs text-muted-foreground">
                We hold no email or phone for this person, so if they also
                appear under another account we have no way to tell — and an
                opt-out here would not reach that record.
              </p>
            )}
            </div>
          </section>

          <LeadActions leadId={lead.id} suppressed={lead.suppressed} />
        </div>
      </div>
    </div>
  );
}

/**
 * SectionPanel's heading row, by hand, for a section whose heading id must
 * stay exactly what it was (`SectionPanel` derives `${id}-title`). Same
 * classes, so the solid icon chip and title read as every other panel.
 */
function PanelHeading({
  icon: Icon, id, description, children,
}: { icon: LucideIcon; id: string; description?: string; children: ReactNode }) {
  return (
    <div className="mb-4 flex min-w-0 items-start gap-3">
      <span className="section-panel-icon" aria-hidden>
        <Icon className="h-5 w-5" />
      </span>
      <div className="min-w-0">
        <h2 id={id} className="section-panel-title">{children}</h2>
        {description && <p className="mt-0.5 text-sm text-foreground">{description}</p>}
      </div>
    </div>
  );
}
