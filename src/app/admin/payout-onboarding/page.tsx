import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import PayoutOnboardingActions from "./PayoutOnboardingActions";

export const metadata = { title: "Payout onboarding" };
export const dynamic = "force-dynamic";

export default async function AdminPayoutOnboardingPage() {
  const guard = await requireScope("finance");
  if (!guard.ok) return <div className="card p-6"><h1 className="font-bold">Access required</h1><p className="mt-2 text-sm text-muted-foreground">{guard.message}</p></div>;
  const requests = await store().payments.adminListPayoutOnboarding(null, 100);
  const active = requests.filter((item) => item.status === "requested" || item.status === "awaiting_provider");
  return <div className="py-4"><p className="eyebrow">Finance operations</p><h1 className="mt-2 text-3xl font-bold">Razorpay payout onboarding</h1><p className="mt-2 max-w-3xl text-sm text-muted-foreground">Complete KYC and bank setup only in Razorpay. Enter here only the opaque linked-account reference beginning <code>acc_</code>, provider verdict and an audit note. Never copy PAN, IFSC or bank account numbers into the platform.</p>
    {active.length === 0 ? <div className="card mt-6 p-6 text-sm text-muted-foreground">No active onboarding requests.</div> : <div className="mt-6 space-y-4">{active.map((item) => <article key={item.id} className="card p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{item.provider} · {item.status.replaceAll("_", " ")}</p><h2 className="mt-1 font-bold">{item.mentorName || item.mentorUsername || item.mentorId}</h2><p className="mt-1 text-sm text-muted-foreground">Requested {new Date(item.requestedAt).toLocaleString("en-IN")}</p></div><span className="rounded-full border border-urgent/30 bg-urgent/10 px-3 py-1 text-xs font-medium text-urgent">{item.status.replaceAll("_", " ")}</span></div>{item.mentorNote && <p className="mt-3 rounded-xl bg-muted p-3 text-sm">{item.mentorNote}</p>}<PayoutOnboardingActions id={item.id} /></article>)}</div>}
  </div>;
}
