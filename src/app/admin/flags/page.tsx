import Link from "next/link";
import { requireScope } from "@/lib/auth/guards";
import FlagsConsole from "./FlagsConsole";

export const metadata = { title: "Release controls" };
export const dynamic = "force-dynamic";

/**
 * Server-gated, matching /admin/verifications and /admin/profile-links.
 *
 * This page used to be a client component whose only gate was the 403 it
 * got back from `/api/admin/flags`. The API refused correctly — a learner
 * could never read a flag or toggle one — but the page still rendered the
 * whole admin console shell first, with its heading, tabs and controls,
 * and only flipped to "access required" once the fetch came back.
 *
 * No data leaked, so this was a correctness-of-appearance problem rather
 * than a security one. It is still worth fixing: a non-admin being shown
 * an admin console for half a second, complete with toggles, is
 * indistinguishable from a permissions bug to the person looking at it.
 */
export default async function AdminFlags() {
  const guard = await requireScope("platform");

  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">
          {guard.status === 401 ? "Sign in required" : "Admin access needed"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <p className="mt-2 text-sm text-muted-foreground">
          The admin role is granted to internal staff only, by an existing admin.
        </p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  return <FlagsConsole />;
}
