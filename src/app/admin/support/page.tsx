import Link from "next/link";
import { myScopes, requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const metadata = { title: "Support queue" };
export const dynamic = "force-dynamic";

/** Hours before an unanswered conversation is late. */
const SLA_HOURS: Record<string, number> = {
  urgent: 2,
  high: 8,
  normal: 24,
  low: 72,
};

const ageHours = (iso: string) => (Date.now() - new Date(iso).getTime()) / 3_600_000;

/**
 * The support queue.
 *
 * ⚠️  WAITING-ON-SUPPORT FIRST, THEN OLDEST FIRST — the same ordering as the
 *     admin queue, and for the same reason: newest-first means the oldest
 *     complaint is never reached, and the person who has waited longest is
 *     the one most likely to give up on us entirely.
 */
export default async function AdminSupportPage() {
  const guard = await requireRole(["admin"]);
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        {/* The headline has to follow the status. Hardcoding "Admin access
            needed" told a signed-OUT visitor they lacked a role, directly
            above a body reading "Sign in required." — two different diagnoses
            of the same visit, on the same screen. */}
        <h1 className="text-xl font-bold">
          {guard.status === 401 ? "Sign in required" : "Admin access needed"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  const scopes = await myScopes();
  // Support threads span every category — payments, safety, mentor
  // conduct, technical — so migration 035's RLS and RPCs (`close_conversation`
  // et al.) gate the table on `platform` alone rather than trying to map each
  // category to a different scope. This must match that exactly: an external
  // review caught `safety` accepted here but refused by the database, which
  // let a safety-scoped admin see this page render as authorized and then
  // hit an empty queue (RLS silently drops rows it will not show) or a raw
  // FORBIDDEN from a reply/close call the UI never expected to fail.
  const canRead = scopes.includes("platform");

  if (!canRead) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">You need the platform scope</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Support conversations contain payment details and safety reports. Ask a
          platform admin — this is refused rather than shown empty.
        </p>
        <Link href="/admin/queue" className="btn-ghost mt-5 inline-flex">The main queue</Link>
      </div>
    );
  }

  const conversations = await store().support.queue(undefined, 200).catch(() => []);

  const rank = (s: string) =>
    s === "waiting_on_support" ? 0 : s === "open" ? 1 : s === "waiting_on_user" ? 2 : 3;

  const sorted = [...conversations].sort(
    (a, b) =>
      rank(a.status) - rank(b.status) ||
      new Date(a.lastMessageAt).getTime() - new Date(b.lastMessageAt).getTime()
  );

  const needsUs = sorted.filter((c) => c.status === "waiting_on_support" || c.status === "open");
  const overdue = needsUs.filter((c) => ageHours(c.lastMessageAt) > (SLA_HOURS[c.priority] ?? 24));

  return (
    <div className="mx-auto max-w-4xl py-6">
      <p className="eyebrow">Admin</p>
      <h1 className="mt-2 text-3xl font-bold leading-tight">Support queue</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Needing a reply first, then oldest first. {needsUs.length} waiting
        {overdue.length > 0 && (
          <>
            {" · "}
            <strong className="text-destructive">{overdue.length} past its target</strong>
          </>
        )}
        .
      </p>

      {sorted.length === 0 ? (
        <div className="card mt-6 p-6">
          <p className="font-bold">Nothing in the queue</p>
          <p className="mt-1 text-sm text-muted-foreground">
            An empty support queue on a new deployment is expected, not a bug.
          </p>
        </div>
      ) : (
        <ul className="mt-6 space-y-2">
          {sorted.map((c) => {
            const hours = ageHours(c.lastMessageAt);
            const late =
              (c.status === "waiting_on_support" || c.status === "open") &&
              hours > (SLA_HOURS[c.priority] ?? 24);

            return (
              <li
                key={c.id}
                className={`card p-4 ${late ? "border border-destructive/30 bg-destructive/10" : ""}`}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <Link href={`/support/${c.id}`} className="font-semibold hover:text-primary">
                    {c.subject}
                  </Link>
                  <span className="text-xs font-medium">
                    {late && <span className="text-destructive">LATE · </span>}
                    {c.status.replace(/_/g, " ")}
                  </span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {c.category.replace(/_/g, " ")} · {c.priority} ·{" "}
                  {Math.floor(hours)}h since the last message
                  {c.userId === null && " · guest"}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
