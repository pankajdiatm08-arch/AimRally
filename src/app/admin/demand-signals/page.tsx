import Link from "next/link";
import BackLink from "@/components/common/BackLink";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { DEMAND_SIGNALS_FLAG } from "@/lib/demandSignals/vocabulary";
import DemandSignalsConsole from "./DemandSignalsConsole";

export const dynamic = "force-dynamic";
export const metadata = { title: "Demand signals" };

/**
 * 235 — staff: posts asking for a pool, imports, and the vocabulary the
 * matcher reads. `requireScope("platform")`; Postgres checks the same scope
 * in every function. The vocabulary works with the flag off (it is built
 * before organisers are switched on); the signal lists say plainly when the
 * feature is off.
 */
export default async function AdminDemandSignalsPage() {
  const guard = await requireScope("platform");
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Platform access required</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {guard.status === 401 ? "Sign in with a staff account to see this page." : "This page is for platform staff with the platform scope."}
        </p>
        <Link href={guard.status === 401 ? "/login" : "/"} className="btn-secondary mt-5 inline-flex">
          {guard.status === 401 ? "Sign in" : "Back to the app"}
        </Link>
      </div>
    );
  }

  const data = store();
  const [flags, vocabulary, list] = await Promise.all([
    data.config.listFlags().catch(() => []),
    data.demandSignals.vocabularyAdminList().catch(() => null),
    data.demandSignals.adminList().catch(() => null),
  ]);
  const flag = flags.find((f) => f.key === DEMAND_SIGNALS_FLAG);
  const flagLine = !flag
    ? "The demand-signals switch was not found."
    : flag.rollout === "none"
      ? "Organisers cannot see this yet: demand signals are switched off for everyone. The vocabulary below can still be built."
      : flag.rollout === "listed"
        ? "Demand signals are on only for the people named on the flag."
        : "Demand signals are on.";

  return (
    <div className="space-y-6 py-6">
      <BackLink href="/admin" label="Back to admin" />
      <div>
        <p className="eyebrow">Discovery</p>
        <h1 className="mt-1 text-2xl font-bold">Demand signals</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Public posts by potential learners, in any language, matched to pools. Nothing is scraped and nobody is contacted;
          no poster&apos;s name, handle, number or email is stored. Signals are deleted after 90 days.
        </p>
        <p className="mt-2 max-w-2xl rounded-xl border border-border bg-muted/40 p-3 text-sm" data-testid="demand-admin-flag">
          {flagLine} <Link href="/admin/flags" className="font-semibold underline">Feature flags</Link>
        </p>
      </div>
      <DemandSignalsConsole initialVocabulary={vocabulary} initialList={list} />
    </div>
  );
}
