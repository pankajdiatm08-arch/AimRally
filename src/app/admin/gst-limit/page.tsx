import Link from "next/link";
import { rupees } from "@/lib/format/money";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const metadata = { title: "GST limit tracker" };
export const dynamic = "force-dynamic";

const LEVEL_COPY = {
  ok: null,
  warning: "You have passed 75% of the threshold. Speak to a chartered accountant about GST registration now.",
  urgent: "You have passed 90% of the threshold. Registration may be needed before you reach it; confirm with a CA.",
  over: "Sales have reached the threshold. Confirm with a CA whether GST registration is now required.",
} as const;

/**
 * 283. Sales this Indian financial year (1 April to 31 March, Asia/Kolkata):
 * captured payments minus refunds, in paise, computed in Postgres
 * (`admin_gst_turnover`), never summed here. Read-only; no tax is computed.
 * The threshold is a finance setting (POST /api/admin/gst-limit, audited).
 */
export default async function GstLimitPage() {
  const guard = await requireScope("finance");
  if (!guard.ok) {
    return (
      <div className="card mx-auto max-w-xl p-6">
        <h1 className="text-xl font-bold">Finance access required</h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
      </div>
    );
  }
  const t = await store().payoutMethods.gstTurnover().catch(() => null);
  const pct = t ? Math.min(t.usedBps, 10_000) / 100 : 0;

  return (
    <div className="mx-auto max-w-2xl py-6">
      <p className="eyebrow">Admin · finance</p>
      <h1 className="mt-2 text-3xl font-bold leading-tight">GST limit tracker</h1>
      <p className="mb-4 mt-1 text-sm text-muted-foreground">
        <Link href="/admin/payouts" className="underline">← Payouts</Link>
      </p>
      {!t ? (
        <p role="alert" className="card p-4 text-sm">The tracker cannot be read right now.</p>
      ) : (
        <section aria-labelledby="gst-heading" className="card p-5">
          <h2 id="gst-heading" className="text-sm font-semibold">Sales this financial year ({t.financialYear}, {t.fromDate} to {t.toDate}, India time)</h2>
          <p className="mt-2 text-2xl font-bold">
            <span className="amount">{rupees(Math.max(t.netPaise, 0))}</span>{" "}
            <span className="text-base font-normal text-muted-foreground">of {rupees(t.thresholdPaise)}</span>
          </p>
          <div className="mt-3 h-3 w-full overflow-hidden rounded-full bg-muted" role="progressbar"
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label="Share of the GST threshold used">
            <div className={`h-full ${t.level === "ok" ? "bg-primary" : "bg-urgent"}`} style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {rupees(t.capturedPaise)} captured, less {rupees(t.refundedPaise)} refunded.
          </p>
          {LEVEL_COPY[t.level] && (
            <p role="note" className="mt-3 rounded-xl border border-urgent/40 bg-urgent/10 p-3 text-sm text-foreground">
              <strong>{Math.floor(pct)}% used.</strong> {LEVEL_COPY[t.level]}
            </p>
          )}
          <p className="mt-4 text-xs text-muted-foreground">
            Below ₹20 lakh of services a year GST registration is usually not needed (₹10 lakh in special-category states); confirm with a CA before you reach it.
          </p>
        </section>
      )}
    </div>
  );
}
