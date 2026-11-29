import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BadgeCheck, GraduationCap, Presentation, ShieldCheck, UserRound } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { LOCAL_DB } from "@/lib/db";
import { APP_ENV, IS_PRODUCTION } from "@/lib/config/env";
import { isEnabled } from "@/lib/config/flags";
import { brand } from "@/config/brand";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: `Stakeholder demo — ${brand.name}`,
  description: `Launch the isolated ${brand.name} stakeholder demonstration using synthetic data.`,
  robots: { index: false, follow: false, nocache: true },
};

export default async function DemoLauncherPage() {
  const stakeholder = await isEnabled("enableStakeholderDemo");

  /**
   * ⚠️  TWO DIFFERENT DEMOS LIVE UNDER THIS PATH, AND ONLY ONE USED TO.
   *
   *     This page was the stakeholder-showcase launcher and nothing else,
   *     so with `enableStakeholderDemo` off — its default — /demo answered
   *     404. Then the seeded personas were put at /demo/personas, which
   *     made the parent of a working page a dead end: somebody told "the
   *     personas are on the demo page" types /demo and is told it does not
   *     exist.
   *
   *     So /demo is now the hub. It renders whichever demos this
   *     environment actually has, and only 404s when it has none.
   */
  // `LOCAL_DB`: gating on the CSV mock made the whole page 404 under
  // `dev:pglite`, not merely hide the persona panel below.
  if (!stakeholder && !(!IS_PRODUCTION && LOCAL_DB)) notFound();

  const terms = await getRuntimeTerms();
  const demoBaseUrl = (process.env.NEXT_PUBLIC_DEMO_BASE_URL ?? "").trim();
  const configured = /^https?:\/\//i.test(demoBaseUrl);

  const local = !IS_PRODUCTION && LOCAL_DB;

  return (
    <div className="mx-auto max-w-3xl py-10">
      {/* 9 Oct colour pass: the hub opens on a brand band; each demo this
          environment has is a brand panel under it. The page's one h1 is the
          showcase title when the showcase exists, as before. */}
      <PageHeader
        tone="brand"
        icon={Presentation}
        eyebrow={stakeholder ? "Stakeholder showcase" : `${APP_ENV} environment`}
        title={stakeholder ? `Explore ${brand.name} with synthetic personas` : "Demo"}
        description={stakeholder
          ? `It runs on a separate deployment with synthetic data, and never touches real ${terms.learnerLower}, payment or credential records.`
          : "Seeded accounts with synthetic data, for walking through the product."}
      />

      {/* The seeded identities, offered FIRST when this environment has
          them: it is the thing somebody arriving at /demo in a lower
          environment is almost always looking for. */}
      {/*
        `LOCAL_DB`, not `MOCK_DB`: the seeded identities exist on `pglite`
        too — that is where the demo dataset is loaded into real Postgres —
        and gating on the CSV mock silently hid this whole panel on the
        driver most likely to be used for a demo.
      */}
      {local && (
        <SectionPanel
          tone="brand"
          icon={UserRound}
          title="Sign in as a demo identity"
          description={<>A learner, a verified {terms.partnerLower}, staff and a brand-new account. Each lands somewhere different.</>}
        >
          <Link href="/demo/personas" className="btn-primary inline-flex">
            Choose an identity
          </Link>
        </SectionPanel>
      )}

      {stakeholder && (
      /* 9 Oct: the showcase on a brand panel. The three role tiles are solid
         white objects on it, each with a filled icon chip. */
      <SectionPanel tone="brand" icon={Presentation} title="What the showcase covers">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-primary/15 bg-card p-4 text-foreground shadow-[var(--shadow-1)]"><span className="grid h-10 w-10 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden><GraduationCap className="h-5 w-5" /></span><p className="mt-3 font-bold">{terms.learner}</p><p className="mt-1 text-sm text-muted-foreground">Discovery, pools, classes, assessments and credentials.</p></div>
          <div className="rounded-2xl border border-primary/15 bg-card p-4 text-foreground shadow-[var(--shadow-1)]"><span className="grid h-10 w-10 place-items-center rounded-xl bg-success text-success-foreground" aria-hidden><BadgeCheck className="h-5 w-5" /></span><p className="mt-3 font-bold">{terms.partner}</p><p className="mt-1 text-sm text-muted-foreground">Publishing, delivery, demand, reviews and earnings.</p></div>
          <div className="rounded-2xl border border-primary/15 bg-card p-4 text-foreground shadow-[var(--shadow-1)]"><span className="grid h-10 w-10 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden><ShieldCheck className="h-5 w-5" /></span><p className="mt-3 font-bold">Operations</p><p className="mt-1 text-sm text-muted-foreground">Release controls, trust queues and audit trails.</p></div>
        </div>
        {configured ? (
          <form action="/api/demo/launch" method="post" className="mt-5">
            <button className="btn-primary" type="submit">Open secure demo</button>
            <p className="mt-2 text-sm text-foreground">Access is short-lived and expires on its own.</p>
          </form>
        ) : (
          /* Operator-facing on purpose: only staff reach this, and the fix
             is exactly these two settings. */
          <p role="alert" className="notice-warning mt-5 p-4">
            Demo deployment is not configured. Set <code>NEXT_PUBLIC_DEMO_BASE_URL</code> and <code>STAKEHOLDER_DEMO_SIGNING_SECRET</code> in the production environment.
          </p>
        )}
      </SectionPanel>
      )}
    </div>
  );
}
