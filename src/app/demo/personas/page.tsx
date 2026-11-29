import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { MOCK_DB, PGLITE_DB } from "@/lib/db";
import { APP_ENV, IS_PRODUCTION } from "@/lib/config/env";
import { brand } from "@/config/brand";
import { KeyRound, LockKeyhole, UserRound } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import {
  DEMO_OWNER_COOKIE,
  demoOwnerConfigured,
  verifyDemoOwnerToken,
} from "@/lib/demo/owner";
import OwnerLoginForm from "./OwnerLoginForm";
import PersonaPicker from "./PersonaPicker";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: `Demo identities — ${brand.name}`,
  robots: { index: false, follow: false, nocache: true },
};

/**
 * The seeded personas, moved off /login.
 *
 * ⚠️  THREE GATES, IN ORDER OF HOW HARD THEY ARE TO GET WRONG.
 *
 *     1. `IS_PRODUCTION` — belt. Derived from the alias table, so `prod`,
 *        `live` and `production` all count; comparing to the literal string
 *        is the historical bug that let a production deploy boot on the mock
 *        in the first place.
 *
 *     2. A LOCAL DRIVER — braces. `/api/dev/mock-signin` is itself gated on
 *        this and 404s otherwise, so without it the buttons could not work
 *        anyway. Gating the PAGE too means a reader is told plainly rather
 *        than meeting seven buttons that all fail.
 *
 *        ⚠️  `MOCK_DB || PGLITE_DB`, not `MOCK_DB` alone. This page used to
 *            404 on `pglite` — the one driver where the database is REAL —
 *            so the personas were unreachable in exactly the configuration
 *            worth demonstrating.
 *
 *     3. THE OWNER CREDENTIAL — the lock. Requested by the product owner:
 *        "only I can access Anita, Ravi or admin pages." Until now this page
 *        handed out a one-click session as any persona, including staff
 *        admin, to anyone who could reach the URL.
 *
 *        The gate is HERE rather than on `/api/dev/mock-signin`, and that
 *        route's own header records why with the number that decided it: 64
 *        callers, none with a browser cookie. Gating the page is what was
 *        asked for; gating the route as well would have broken 40 journeys
 *        and both cucumber suites.
 *
 *     If the credential is not configured, the page says which command to
 *     run rather than silently locking its owner out.
 */
export default async function DemoPersonasPage() {
  if (IS_PRODUCTION || !(MOCK_DB || PGLITE_DB)) notFound();

  const configured = demoOwnerConfigured();
  const signedIn =
    configured && verifyDemoOwnerToken((await cookies()).get(DEMO_OWNER_COOKIE)?.value);

  return (
    <div className="mx-auto max-w-lg py-10">
      {/* One expression, not `{APP_ENV} environment` — React SSR inserts a
          `<!-- -->` marker between adjacent expressions, so the rendered
          text was "qa<!-- --> environment". Harmless to a reader, but it
          breaks any check that greps for the phrase. */}
      {/* 9 Oct colour pass: a brand band, and each state on its own panel.
          Restyle only — the three gates above and the owner form are
          untouched. ⚠️ The signed-out copy must never name a persona or say
          "Staff admin" (capitalised): `probe-demo-owner` greps for both. */}
      <PageHeader
        tone="brand"
        icon={signedIn ? UserRound : LockKeyhole}
        eyebrow={`${APP_ENV} environment`}
        title={signedIn ? "Sign in as a demo identity" : "Team access"}
        description={!configured
          ? undefined
          : !signedIn
            ? "This page can sign you in as any seeded account, including staff admin, so it checks who you are first."
            : "Seeded accounts with synthetic data. Each one opens a different part of the product."}
      />

      {!configured ? (
        <SectionPanel tone="urgent" icon={KeyRound} title="No owner credential is set.">
          <div className="card p-6 text-sm">
            <p className="text-foreground">
              The persona picker stays closed until one exists. Set it with:
            </p>
            <pre className="mt-3 overflow-x-auto rounded-lg bg-muted p-3 text-xs">
              npx tsx scripts/set-lower-env-login.ts &lt;username&gt; &lt;password&gt;
            </pre>
            <p className="mt-2 text-muted-foreground">
              Then restart the dev server. The password itself is never stored —
              only a scrypt hash of it.
            </p>
          </div>
        </SectionPanel>
      ) : !signedIn ? (
        /* `[&>form]:mt-0` cancels the form's own top margin from out here,
           so the gate's form file stays exactly as it is. */
        <SectionPanel tone="brand" className="[&>form]:mt-0">
          <OwnerLoginForm />
        </SectionPanel>
      ) : (
        <SectionPanel tone="brand">
          <PersonaPicker
            passwordLoginConfigured={configured}
          />
        </SectionPanel>
      )}

      <p className="mt-8 text-sm text-muted-foreground">
        Looking for the ordinary way in?{" "}
        <Link href="/login" className="font-semibold text-primary underline">Sign in normally</Link>.
      </p>
    </div>
  );
}
