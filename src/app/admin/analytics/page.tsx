import Link from "next/link";
import { requireScope } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import { formatIndiaCalendarDay } from "@/lib/format/financialYear";
import RetentionControl from "./RetentionControl";

export const metadata = { title: "Product insights" };
export const dynamic = "force-dynamic";


export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>;
}) {
  const runtimeTerms=await getRuntimeTerms();
  const labels:Record<string,string>={invite_sent:"Invites sent",invite_accepted:"Invites accepted",pool_floor_reached:`${runtimeTerms.campaigns} reaching minimum`,mentor_accepted:`${runtimeTerms.partners} accepting`,session_confirmed:`${runtimeTerms.sessions} confirmed`,session_attended:`${runtimeTerms.sessions} attended`,session_reviewed:`${runtimeTerms.sessions} reviewed`};
  const guard = await requireScope("platform");
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Platform scope required</h1>
        <p className="mt-2 text-sm text-muted-foreground">Product analytics contains aggregate operational data.</p>
      </div>
    );
  }

  if (!(await isEnabled("enableNativeAnalytics"))) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">First-party analytics is switched off</h1>
        <Link href="/admin/flags" className="btn-primary mt-5 inline-flex">Open feature flags</Link>
      </div>
    );
  }

  const query = await searchParams;
  const requested = Number(query.days ?? 30);
  const days = [7, 30, 90].includes(requested) ? requested : 30;
  const overview = await store().analytics.overview(days);
  const maxDaily = Math.max(1, ...overview.daily.map((d) => d.count));

  return (
    <div className="mx-auto max-w-5xl py-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="eyebrow">First-party analytics</p>
          <h1 className="mt-2 text-3xl font-bold">Product insights</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Aggregate events stored inside the platform. Payloads are allowlisted and use opaque IDs—never email, phone, names or message contents.
          </p>
        </div>
        <div className="flex gap-2" aria-label="Reporting period">
          {[7, 30, 90].map((value) => (
            <Link
              key={value}
              href={`/admin/analytics?days=${value}`}
              aria-current={days === value ? "page" : undefined}
              className={days === value ? "btn-primary text-sm" : "btn-ghost text-sm"}
            >
              {value} days
            </Link>
          ))}
        </div>
      </div>

      <dl className="mt-7 grid gap-4 sm:grid-cols-3">
        <Stat label="Events" value={overview.total.toLocaleString("en-IN")} />
        <Stat label="Known actors" value={overview.uniqueActors.toLocaleString("en-IN")} />
        <Stat label="Window" value={`${overview.days} days`} />
      </dl>

      <div className="mt-7 grid gap-6 lg:grid-cols-[1fr_1.2fr]">
        <section className="card p-5">
          <h2 className="font-bold">Funnel events</h2>
          {overview.byEvent.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">No product events in this period yet.</p>
          ) : (
            <ol className="mt-4 space-y-3">
              {overview.byEvent.map((row) => (
                <li key={row.eventName} className="flex items-center justify-between gap-4 text-sm">
                  <span>{labels[row.eventName] ?? row.eventName.replaceAll("_", " ")}</span>
                  <strong>{row.count.toLocaleString("en-IN")}</strong>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="card p-5">
          <h2 className="font-bold">Daily activity</h2>
          {overview.daily.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">No activity to chart yet.</p>
          ) : (
            <ol className="mt-4 space-y-3">
              {overview.daily.map((row) => (
                <li key={row.day} className="grid grid-cols-[6rem_1fr_3rem] items-center gap-3 text-xs">
                  <span>{formatIndiaCalendarDay(row.day)}</span>
                  <span className="h-2 overflow-hidden rounded-full bg-foreground/10" aria-hidden>
                    <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(3, (row.count / maxDaily) * 100)}%` }} />
                  </span>
                  <strong className="text-right">{row.count}</strong>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <RetentionControl initialDays={overview.retentionDays} />
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="card p-5">
      <dt className="eyebrow">{label}</dt>
      <dd className="mt-2 text-2xl font-bold">{value}</dd>
    </div>
  );
}
