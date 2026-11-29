import Link from "next/link";
import { notFound } from "next/navigation";
import { KeyRound } from "lucide-react";
import BackLink from "@/components/common/BackLink";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import JoinCohortForm from "./JoinCohortForm";

export const metadata = { title: "Join a group" };
export const dynamic = "force-dynamic";

/**
 * Where a join code is redeemed (156).
 *
 * ⚠️  THE CODE SURVIVES THE SIGN-IN. Somebody arriving from a WhatsApp
 *     message is usually signed out, and losing the code at the login
 *     redirect would mean going back to the message to find it again — on a
 *     phone, mid-lecture. `next` carries the whole URL, code included, so
 *     they land back here with it already filled in.
 */
export default async function JoinCohortPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string }>;
}) {
  if (!(await isEnabled("enableCohorts"))) notFound();

  const { code } = await searchParams;
  const supplied = (code ?? "").trim().toUpperCase();
  const identity = await getIdentity();

  if (!identity) {
    const next = `/join/cohort${supplied ? `?code=${encodeURIComponent(supplied)}` : ""}`;
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Sign in to join</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          A group roster shows your name to the other people on it, so it needs an account.
          {supplied && " Your code is kept — you will come straight back here."}
        </p>
        <Link href={`/login?next=${encodeURIComponent(next)}`} className="btn-primary mt-5 inline-flex">
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg py-8">
      {/* A join flow, so the indigo band (colour pass, 9 Oct). The promise
          that joining books nothing and charges nothing stays in the band. */}
      <PageHeader
        back={<BackLink href="/cohorts" label="Back to your groups" />}
        tone="brand"
        icon={KeyRound}
        eyebrow="Your college or coaching centre"
        title="Join a group"
        description="Enter your code to see the group's classes. Joining never books a class or charges you."
      />

      {/* The code card sits on an indigo panel, not the grey canvas. */}
      <SectionPanel tone="brand">
        <JoinCohortForm initialCode={supplied} />
      </SectionPanel>
    </div>
  );
}
