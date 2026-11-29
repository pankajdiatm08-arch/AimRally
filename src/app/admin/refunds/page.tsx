import BackLink from "@/components/common/BackLink";
import { requireScope } from "@/lib/auth/guards";
import { getConfig } from "@/lib/config/flags";
import RefundMatrix from "./RefundMatrix";

export const metadata = { title: "Refund controls" };
export const dynamic = "force-dynamic";

/**
 * Staff refund controls (158/159).
 *
 * ⚠️  `finance`, NOT merely `admin`. Deciding who may move money is not the
 *     same job as clearing the verification queue, and the scope exists so a
 *     reviewer cannot do both by default.
 */
export default async function AdminRefundsPage() {
  const guard = await requireScope("finance");
  if (!guard.ok) {
    return (
      <div className="card mx-auto max-w-md p-6 text-center">
        <h1 className="text-xl font-bold">Finance access needed</h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
      </div>
    );
  }

  const config = await getConfig();

  return (
    <div className="mx-auto max-w-4xl py-6">
      <BackLink href="/admin/flags" label="Back to feature flags" />
      <p className="eyebrow mt-2">Money</p>
      <h1 className="mt-2 text-3xl font-bold leading-tight">Refund controls</h1>
      <p className="mt-3 max-w-2xl text-sm text-muted-foreground">
        Who may refund, who may set refund terms, and how a refund pays out — for everybody, or
        for one partner, one institution, or a group of either.
      </p>

      <div className="mt-6">
        <RefundMatrix metaOn={config.flags.enableRefunds === true} />
      </div>
    </div>
  );
}
