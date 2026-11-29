import Link from "next/link";
import { notFound } from "next/navigation";
import { Headphones, PhoneCall, ShieldCheck } from "lucide-react";
import BackLink from "@/components/common/BackLink";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import CallPreferenceToggle from "@/components/calls/CallPreferenceToggle";
import { terms } from "@/config/terminology";
import { requireAuth } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { myCallPreference } from "@/lib/calls/service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Call settings" };

/**
 * A partner's in-app call switch (migration 229).
 *
 * Absent, not disabled, while the feature is off — the same rule dormant
 * verticals follow — so nobody can switch on something that does not exist
 * yet. Turning it OFF stays possible on the class page and through the API
 * even then; only this page disappears.
 */
export default async function CallSettingsPage() {
  if (!(await isEnabled("enableInAppCalls"))) notFound();

  const guard = await requireAuth();
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Sign in required</h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  const preference = await myCallPreference().catch(() => null);

  return (
    <div className="mx-auto max-w-2xl py-4">
      {/* 9 Oct colour pass: settings open on a calm band; the switch sits on
          a brand panel, the privacy promises on a success panel. */}
      <PageHeader
        back={<BackLink href="/progress" label="Back to your progress" />}
        tone="calm"
        icon={PhoneCall}
        eyebrow="Settings"
        title="In-app calls"
        description={<>Voice calls with the {terms.partnerLower} of a class you share, inside the app.</>}
      />

      <SectionPanel tone="brand" icon={Headphones} title="Calls from learners">
        {preference?.isPartner ? (
          /* The toggle draws its own bordered box; a white ground under it
             keeps it a solid object on the tinted panel. */
          <div className="rounded-xl bg-card">
            <CallPreferenceToggle initial={preference.allowLearnerCalls} />
          </div>
        ) : (
          <div className="notice-info bg-card p-5">
            This switch is for {terms.partners}. You can call the {terms.partnerLower} of any class
            where your seat is confirmed, once they allow calls. Look for &ldquo;Call in app&rdquo; on
            the class page.
          </div>
        )}
      </SectionPanel>

      {/* Kept, not cut: these are the privacy promises a person relies on
          before pressing call. One line each instead of one long sentence. */}
      <SectionPanel tone="success" icon={ShieldCheck} title="Private by design">
        <ul className="card space-y-2 p-5 text-sm text-foreground">
          <li>Neither side sees the other&rsquo;s phone number.</li>
          <li>Nothing is recorded.</li>
          <li>A call only reaches someone with the app open. Their phone does not ring.</li>
        </ul>
      </SectionPanel>
    </div>
  );
}
