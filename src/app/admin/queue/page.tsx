import Link from "next/link";
import { loadQueue, waitedFor } from "@/lib/admin/queue";
import { requireAdmin } from "@/lib/auth/guards";

export const metadata = { title: "Admin queue" };
export const dynamic = "force-dynamic";

const SCOPE_LABEL: Record<string, string> = {
  verification: "Verification",
  finance: "Finance",
  safety: "Safety",
  platform: "Platform",
};

/**
 * F40 — one queue replacing four screens.
 *
 * ⚠️  IT IS SCOPE-AWARE, AND THAT IS THE POINT.
 *
 *     A verification-only admin sees the verification queue and not the
 *     finance one. Where work is hidden, the page SAYS SO and names the
 *     missing scope — that is the entire reason `SCOPE_REQUIRED` exists
 *     as a code distinct from `FORBIDDEN`. Silently showing an empty
 *     queue would read as "there is nothing to do", which is a different
 *     and much worse message than "this is not yours to do".
 *
 * Sorted oldest first. The oldest item is nearly always the one hurting
 * someone, and any other ordering buries it under this morning's arrivals.
 */
export default async function AdminQueue() {
  const guard = await requireAdmin();
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">
          {guard.status === 401 ? "Sign in required" : "Admin access needed"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  const { scopes, items, hidden } = await loadQueue();
  const overdue = items.filter((i) => i.overdue).length;

  return (
    <div className="mx-auto max-w-3xl py-6">
      <p className="eyebrow">Admin</p>
      <h1 className="mt-2 text-3xl font-bold leading-tight">Queue</h1>
      <p className="mb-4 mt-1 text-sm text-muted-foreground">
        Everything waiting on a human, oldest first.
        {overdue > 0 && (
          <> <strong className="text-destructive">{overdue} past its window.</strong></>
        )}
      </p>

      {/* Support sits in its own queue rather than mixed in here: these items
          are decisions, those are conversations, and the working rhythm for
          the two is different. */}
      <p className="mb-6 flex flex-wrap gap-2">
        <Link href="/admin/support" className="btn-ghost text-sm">
          Support conversations →
        </Link>
        {/* Routine finance work. It is NOT in the queue above, deliberately:
            that queue is exceptions, and releasing a delivered milestone is
            ordinary. It still needs somewhere to be done from, or mentors
            wait on money nobody is tracking. */}
        <Link href="/admin/payouts" className="btn-ghost text-sm">
          Release payouts →
        </Link>
      </p>

      <p className="mb-4 text-xs text-muted-foreground">
        Your scopes:{" "}
        {scopes.length === 0
          ? "none"
          : scopes.map((s) => SCOPE_LABEL[s] ?? s).join(" · ")}
      </p>

      {/* Work that exists and is not yours. Named, not hidden. */}
      {hidden.length > 0 && (
        <div className="card mb-4 border-dashed p-4">
          <p className="text-sm">
            {hidden.map((h) => (
              <span key={h.scope} className="mr-3">
                <strong>{h.count}</strong> {SCOPE_LABEL[h.scope] ?? h.scope} item
                {h.count === 1 ? "" : "s"} hidden
              </span>
            ))}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            You do not have the{" "}
            {hidden.map((h) => SCOPE_LABEL[h.scope] ?? h.scope).join(" or ")} scope.
            A platform admin can grant it.
          </p>
        </div>
      )}

      {items.length === 0 ? (
        <div className="card p-6">
          <p className="text-sm">
            Nothing waiting{hidden.length > 0 ? " that you can action" : ""}.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => (
            <li key={`${item.kind}:${item.id}`}>
              <Link
                href={item.href}
                className={`card block p-4 transition hover:border-primary ${
                  item.overdue ? "border-destructive/30 bg-destructive/10" : ""
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="eyebrow">{SCOPE_LABEL[item.scope] ?? item.scope}</p>
                    <p className="mt-1 break-words font-bold leading-snug">
                      {item.title}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">{item.subtitle}</p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-bold ${
                      item.overdue
                        ? "border-destructive/40 bg-card text-destructive"
                        : "border-border text-muted-foreground"
                    }`}
                  >
                    waiting {waitedFor(item.waitingSince)}
                  </span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
