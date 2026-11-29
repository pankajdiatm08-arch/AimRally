import Link from "next/link";
import { requireScope } from "@/lib/auth/guards";
import MergeConsole from "./MergeConsole";

export const metadata = { title: "Merge topics" };
export const dynamic = "force-dynamic";

/**
 * I2 — the admin side of topic merging.
 *
 * Server-gated on `safety`, matching /admin/flags: the page never renders
 * the console shell (search boxes, preview, the merge button) for a caller
 * who cannot use it, rather than rendering it and letting the API's 403
 * catch up a moment later.
 *
 * `merge_topics` itself enforces the same scope independently — this is
 * the early, legible refusal, not the control.
 */
export default async function AdminMergeTopics() {
  const guard = await requireScope("safety");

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

  return <MergeConsole />;
}
