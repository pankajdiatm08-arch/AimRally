import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import CredentialReviewActions from "./CredentialReviewActions";
import LinkReviewActions from "./LinkReviewActions";

export const metadata = { title: "Learner credential review" };
export const dynamic = "force-dynamic";

export default async function LearnerCredentialAdminPage() {
  const guard = await requireScope("verification");
  if (!guard.ok) return <div className="card p-6"><h1 className="font-bold">Access required</h1><p className="mt-2 text-sm text-muted-foreground">{guard.message}</p></div>;
  const [items, links] = await Promise.all([
    store().learnerCredentials.adminList("pending", 100),
    store().learnerCredentials.adminListLinks("pending", 100),
  ]);
  return <div className="py-4"><p className="eyebrow">Verification operations</p><h1 className="mt-2 text-3xl font-bold">Learner evidence awaiting review</h1><p className="mt-2 max-w-3xl text-sm text-muted-foreground">A URL is evidence, not verification. A human review of a DigiLocker reference is also not the same as provider/API verification. Every decision requires an audit note.</p>
    <section className="mt-7"><h2 className="text-xl font-bold">Credentials</h2>{items.length === 0 ? <div className="card mt-4 p-6 text-sm text-muted-foreground">No credential is waiting for review.</div> : <div className="mt-4 space-y-4">{items.map((item) => <article key={item.id} className="card p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{item.kind.replaceAll("_", " ")} · {item.evidenceSource.replaceAll("_", " ")}</p><h3 className="mt-1 font-bold">{item.title}</h3><p className="text-sm text-muted-foreground">{item.issuerName} · {item.learnerName || item.learnerUsername || item.learnerId}</p></div><span className="rounded-full border border-urgent/30 bg-urgent/10 px-3 py-1 text-xs font-medium text-urgent">Pending</span></div>{item.resultSummary && <p className="mt-3 text-sm">{item.resultSummary}</p>}{item.evidenceUrl && <a href={item.evidenceUrl} target="_blank" rel="noreferrer" className="mt-3 inline-flex text-sm font-semibold text-primary underline">Open external evidence</a>}{item.documentUri && <p className="mt-3 break-all rounded-xl bg-muted p-3 text-xs"><strong>DigiLocker document reference:</strong> {item.documentUri}</p>}<CredentialReviewActions id={item.id} evidenceSource={item.evidenceSource} /></article>)}</div>}</section>
    <section className="mt-10"><h2 className="text-xl font-bold">Professional and institution links</h2>{links.length === 0 ? <div className="card mt-4 p-6 text-sm text-muted-foreground">No link is waiting for review.</div> : <div className="mt-4 space-y-4">{links.map((link) => <article key={link.id} className="card p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{link.kind.replaceAll("_", " ")}</p><h3 className="mt-1 font-bold">{link.label}</h3><p className="text-sm text-muted-foreground">{link.learnerName || link.learnerUsername || link.learnerId}</p><a href={link.url} target="_blank" rel="noreferrer" className="mt-2 inline-flex break-all text-sm font-semibold text-primary underline">{link.host}</a></div><span className="rounded-full border border-urgent/30 bg-urgent/10 px-3 py-1 text-xs font-medium text-urgent">Pending</span></div><LinkReviewActions id={link.id} /></article>)}</div>}</section>
  </div>;
}
