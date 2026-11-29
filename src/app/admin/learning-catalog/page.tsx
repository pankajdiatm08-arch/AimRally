import Link from "next/link";
import { adminManagedTaxonomyEnabled } from "@/lib/admin/learningCatalog";
import { requireScope } from "@/lib/auth/guards";
import LearningCatalogConsole from "./LearningCatalogConsole";

export const dynamic = "force-dynamic";
export const metadata = { title: "Learning catalog" };

/**
 * A feature flag protects the whole management surface rather than just the
 * mutation button. That keeps an unreleased taxonomy editor out of the admin
 * information architecture and avoids a half-configured catalog being
 * mistaken for a live public offering.
 */
export default async function LearningCatalogPage() {
  const guard = await requireScope("platform");
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Admin access needed</h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  if (!(await adminManagedTaxonomyEnabled())) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Learning catalog is not available</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          This control is currently switched off. Existing tracks and release controls are unchanged.
        </p>
        <Link href="/admin/flags" className="btn-primary mt-5 inline-flex">Open release controls</Link>
      </div>
    );
  }

  return <LearningCatalogConsole />;
}
