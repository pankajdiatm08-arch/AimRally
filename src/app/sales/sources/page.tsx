import { notFound } from "next/navigation";
import { Plug, Scale } from "lucide-react";
import BackLink from "@/components/common/BackLink";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { serviceStore } from "@/lib/db";
import { salesGate } from "@/lib/leadops/gate";
import SalesLogin from "../SalesLogin";
import SourceList from "./SourceList";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Lead sources",
  robots: { index: false, follow: false },
};

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHERE LEADS MAY COME FROM, AND THE SWITCH THAT STOPS THEM
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  `enabled` IS THE ONLY RUNTIME KILL SWITCH THIS MODULE HAS, AND IT
 *      IS PER SOURCE ON PURPOSE.
 *
 *      LeadOps has no feature flag and no admin scope: the sales
 *      credential decides who may reach any of this. What a credential
 *      cannot do is stop a misconfigured connector calling somebody
 *      else's API in a loop at 3am, and that is damage done at source
 *      granularity — so the switch lives here.
 *
 *  ⚠️  THE LIST OF POSSIBLE SOURCES IS CLOSED. `platform` and
 *      `connector` are CHECK-constrained in migration 215. Adding one
 *      means writing a migration, which means somebody reviews it. That
 *      is the mechanism behind "authorised API, approved export or
 *      signed webhook only" — not a note in a README.
 */
export default async function LeadSourcesPage() {
  const gate = await salesGate();
  if (!gate.ok && gate.reason === "unconfigured") notFound();
  if (!gate.ok) return <SalesLogin />;

  const { sources, runs } = await serviceStore().leadops.sources();

  return (
    <div className="py-6">
      {/* 9 Oct: the brand band (the space-y wrapper went: the band brings
          its own spacing below, and the back link sits above it). */}
      <PageHeader
        back={<BackLink href="/sales" label="Back to leads" />}
        tone="brand"
        icon={Plug}
        eyebrow="Sales"
        title="Lead sources"
        description="Each source is one authorised way of reading one platform. A new one starts off until somebody turns it on and says why."
      />

      <SectionPanel tone="brand" icon={Scale} title="What can be a source">
        <div className="card space-y-2 p-4 text-sm">
          <p>
            An API we are authorised to call, an export whose subjects
            consented to it being passed on, or a webhook we can verify the
            signature of.
          </p>
          <p className="text-muted-foreground">
            <strong className="text-foreground">What cannot.</strong> Pages
            behind another site&rsquo;s login — LinkedIn and Naukri profile pages
            included — and exported group chats. Adding a platform takes a
            reviewed change, not a setting.
          </p>
        </div>
      </SectionPanel>

      <div className="mt-6">
        <SourceList sources={sources} runs={runs} />
      </div>
    </div>
  );
}
