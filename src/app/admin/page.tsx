import Link from "next/link";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { terms as fallbackTerms, termsFromRecord } from "@/config/terminology";
import { adminConsoleGroups } from "@/lib/admin/consoles";
import { adminManagedTaxonomyEnabled } from "@/lib/admin/learningCatalog";
import { adminConsoleNavigatorEnabled } from "@/lib/admin/consoleNavigatorFeature";
import { getConfig } from "@/lib/config/flags";
import AdminConsoleDirectory from "@/components/admin/AdminConsoleDirectory";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin" };

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE ADMIN INDEX — 24 CONSOLES THAT HAD NO FRONT DOOR
 * ═══════════════════════════════════════════════════════════════════════
 *  `/admin` did not exist. There are 24 pages under it and no index and no
 *  layout, so every console was reachable only through the header dropdown
 *  or by typing the URL. `AdminNav`'s own header records the earlier state:
 *  "a working page and zero links in the header… an admin signed in
 *  normally and had no way to discover a single one of these screens."
 *  The dropdown fixed discovery; it did not give the section a home, and a
 *  twenty-item dropdown is a poor place to browse.
 *
 *  ⚠️  EVERY CONSOLE IS SHOWN TO EVERY ADMIN, ON PURPOSE.
 *
 *      This page checks the ADMIN ROLE and nothing finer. Each destination
 *      enforces its own scope server-side and explains a missing one —
 *      `/admin/payouts` says "you need the finance scope" rather than
 *      404ing. Hiding a console from someone without the scope would make
 *      the section's shape depend on who is looking, and "I can't find the
 *      payouts screen" is a worse conversation than "I can see it and it
 *      told me I need finance".
 *
 *  ⚠️  TOKENS, NOT PALETTE CLASSES. A proposed version of this screen used
 *      `bg-amber-400`, `border-emerald-500`, `text-slate-900` and friends
 *      throughout. This project is 94% token-based by measurement, and
 *      hardcoded classes are precisely the 136 that would not move with a
 *      theme change and do not respond to the dark theme. `.surface-section`
 *      and `.card-interactive` already carry the density and hover
 *      behaviour agreed everywhere else.
 */
export default async function AdminIndexPage() {
  const guard = await requireRole(["admin"]);
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Staff access required</h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href="/" className="btn-primary mt-5 inline-flex">Back to the app</Link>
      </div>
    );
  }

  /**
   * Runtime terminology, so the labels here match the rest of the product.
   * Falls back to the compile-time defaults rather than failing the page:
   * an unreadable terminology row must not cost an admin their navigation.
   */
  let activeTerms = fallbackTerms;
  try {
    activeTerms = termsFromRecord(await store().config.runtimeTerminology());
  } catch {
    /* defaults, deliberately */
  }

  // A console for a feature that ships off appears once that flag is on —
  // see `AdminConsole.flag`. An unreadable config hides those, never others.
  const [resolvedFlags, taxonomyConsoleEnabled, consoleNavigatorEnabled] = await Promise.all([
    getConfig().then((c) => c.flags, () => ({})),
    adminManagedTaxonomyEnabled(),
    adminConsoleNavigatorEnabled(),
  ]);
  const consoleFlags = {
    ...resolvedFlags,
    // The catalog is a global control-plane capability. A listed rollout or
    // user override cannot expose it because the write RPC intentionally
    // refuses anything except its global rollout.
    enableAdminManagedTaxonomy: taxonomyConsoleEnabled,
  };
  const groups = adminConsoleGroups(activeTerms, consoleFlags);
  const total = groups.reduce((n, g) => n + g.consoles.length, 0);

  return (
    <div className="mx-auto max-w-5xl py-6">
      <p className="eyebrow">Staff</p>
      <h1 className="mt-2 text-3xl font-bold leading-tight">Admin consoles</h1>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
        {total} staff screens. Each one checks its own scope and will tell you if you are
        missing it — nothing here is hidden based on who you are.
      </p>
      <Link href="/admin/campaign-controls" className="btn-ghost mt-4 inline-flex text-sm">
        Campaign controls
      </Link>

      <AdminConsoleDirectory
        groups={groups}
        enabled={consoleNavigatorEnabled}
        userId={guard.identity.userId}
      />
    </div>
  );
}
