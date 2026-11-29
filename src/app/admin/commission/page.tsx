import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import CommissionRulesConsole from "./CommissionRulesConsole";

export const dynamic = "force-dynamic";
export const metadata = { title: "Commission rules" };

export default async function CommissionRulesPage() {
  const guard = await requireScope("finance");
  if (!guard.ok) {
    return <div className="card mx-auto max-w-xl p-6"><h1 className="text-xl font-bold">Finance access required</h1><p className="mt-2 text-sm text-muted-foreground">This surface changes how paid orders are split, so it requires the finance scope.</p></div>;
  }
  const [rules, verticals] = await Promise.all([
    store().finance.platformFeeRules(),
    store().config.listVerticals(true),
  ]);
  return <CommissionRulesConsole initialRules={rules} verticals={verticals.map((v) => ({ key: v.key, label: v.label }))} />;
}
