import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import Link from "next/link";
import { ShieldCheck, UserPlus, Users } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { requireAuth } from "@/lib/auth/guards";
import { getConfig } from "@/lib/config/flags";
import { authReturnHref } from "@/lib/auth/campaignRequestReturn";
import NewCampaignForm from "./NewCampaignForm";

export const metadata = { title: "Start a learning pool" };
export const dynamic = "force-dynamic";

/**
 * Campaign creation had no UI at all until now — the whole invite mechanic
 * was reachable only by API, which meant it could never be user-tested.
 */
export default async function NewCampaign({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [runtimeTerms, guard, config, sp] = await Promise.all([
    getRuntimeTerms(),
    requireAuth(),
    getConfig(),
    searchParams,
  ]);
  const one = (key: string) => (Array.isArray(sp[key]) ? sp[key][0] : sp[key]) ?? "";
  // Keep a hand-carried request within the same bound as the form/API. This
  // also prevents a manually crafted, oversized `title` from becoming a huge
  // nested `next` value in the sign-in link.
  const defaultTitle = one("title").slice(0, 160);
  const defaultVerticalKey = one("vertical");
  const poolSignalId = one("poolSignalId") || null;
  const returnParams = new URLSearchParams();
  if (defaultTitle) returnParams.set("title", defaultTitle);
  if (defaultVerticalKey) returnParams.set("vertical", defaultVerticalKey);
  if (poolSignalId) returnParams.set("poolSignalId", poolSignalId);
  const campaignReturnPath = `/campaigns/new${returnParams.size > 0 ? `?${returnParams}` : ""}`;
  const campaignReturnAnchor = `${campaignReturnPath}#request-form`;
  const preserveRequestThroughAuth = config.flags.enableCampaignRequestAuthReturn === true;

  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Sign in required</h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        {preserveRequestThroughAuth && (
          <p className="mt-3 text-sm text-muted-foreground">
            Sign in, and we will bring you back to this learning request.
          </p>
        )}
        <Link
          href={preserveRequestThroughAuth ? authReturnHref("/login", campaignReturnAnchor) : "/login"}
          className="btn-primary mt-5 inline-flex"
        >
          {preserveRequestThroughAuth ? "Sign in to continue" : "Sign in"}
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl py-4">
      {/* Marigold band: starting a pool IS the group-forming moment, so the
          page opens in the colour that means forming (colour pass, 9 Oct). */}
      <PageHeader
        tone="forming"
        icon={UserPlus}
        eyebrow={runtimeTerms.learner}
        title={<>Start a {runtimeTerms.poolLower}</>}
        // One short line (copy pass, 9 Oct): when partners can review it is
        // step 3 of the panel below, so it is no longer said twice.
        description="Want a topic nobody teaches yet? Gather peers who want it too."
      >
        {/* The money promise on its own line, where it is read rather than
            skimmed past at the end of a paragraph (7 Oct UI review). In the
            band now, at full ink, so it is the second thing anyone reads. */}
        <p className="flex items-start gap-2 text-sm font-semibold">
          <ShieldCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Nothing is charged unless a {runtimeTerms.partnerLower} takes it on.
          </span>
        </p>
      </PageHeader>

      {/* How a pool forms, in the colour that MEANS forming
          (COLOUR_DECISIONS #23): the marigold tint as the wash, marigold only
          as the number fills with ink on them, every word at full ink. Each
          step is what the product already does: the originator is the first
          committed learner (`createCampaign`), and partners review once the
          minimum have joined. */}
      <SectionPanel tone="forming" icon={Users} title={<>How a {runtimeTerms.poolLower} forms</>}>
        <ol className="space-y-3 text-foreground">
          {[
            "You start it, and you take the first seat.",
            "Share it, so peers who want the same thing can join.",
            `Once the minimum have joined, ${runtimeTerms.partnersLower} can review it and take it on.`,
          ].map((step, i) => (
            <li key={step} className="flex items-start gap-3 text-sm">
              <span aria-hidden className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-forming-deep/60 bg-forming text-xs font-bold text-forming-foreground">
                {i + 1}
              </span>
              <span className="pt-1">{step}</span>
            </li>
          ))}
        </ol>
      </SectionPanel>

      {/* The form's numbered white sections sit on one indigo panel, so the
          page is never white boxes on the grey canvas. */}
      <SectionPanel id="request-form" className="scroll-mt-24" tone="brand">
        <NewCampaignForm
          verticals={config.verticals.map((v) => ({ key: v.key, label: v.label }))}
          defaultTitle={defaultTitle}
          defaultVerticalKey={defaultVerticalKey}
          poolSignalId={poolSignalId}
        />
      </SectionPanel>
    </div>
  );
}
