import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import Link from "next/link";
import { BadgeCheck, Smartphone } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { requireAuth } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { OTP_DRY_RUN } from "@/lib/otp/provider";
import { isEnabled } from "@/lib/config/flags";
import { firebaseClientConfig } from "@/lib/otp/firebaseClient";
import PhoneVerifyForm from "./PhoneVerifyForm";

export const metadata = { title: "Verify your phone" };
export const dynamic = "force-dynamic";

/**
 * Phone verification (S2.3).
 *
 * Mentor registration has always required `phone_verified` and nothing
 * anywhere set it — the gate existed and the key did not. This page is the
 * key.
 */
export default async function PhoneSettings({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const runtimeTerms = await getRuntimeTerms();
  const guard = await requireAuth();

  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Sign in required</h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  const profile = await store().identity.getProfile(guard.identity.userId);
  const firebaseEnabled = await isEnabled("enableFirebasePhoneVerification");
  const firebaseConfigured = firebaseClientConfig() !== null;
  const params = await searchParams;
  const next = params.next === "/join/mentor" ? params.next : undefined;

  return (
    <div className="mx-auto max-w-md py-6">
      {/* 9 Oct colour pass: a calm settings band. A verified number sits on a
          success panel (done); an unverified one on a brand panel (to do). */}
      <PageHeader
        tone="calm"
        icon={Smartphone}
        eyebrow="Settings"
        title="Your phone"
        description={<>Class reminders arrive on WhatsApp. You need a verified number to apply as a {runtimeTerms.partnerLower}.</>}
      />

      {profile?.phoneVerified ? (
        <SectionPanel tone="success" icon={BadgeCheck} title="Number verified">
          {/* The landing trust-panel shape: white card, solid green edge,
              and the state as a filled chip that carries the word. */}
          <div className="card border-l-4 border-l-success bg-card p-5">
            <p className="chip-success">
              <BadgeCheck className="h-3.5 w-3.5" aria-hidden />
              Verified
            </p>
            <p className="mt-2 text-base font-semibold text-foreground">{profile.phone}</p>
            <Link href={next ?? "/join/mentor"} className="btn-primary mt-4 inline-flex">
              Apply as a {runtimeTerms.partner}
            </Link>
          </div>
        </SectionPanel>
      ) : (
        <SectionPanel tone="brand" icon={Smartphone} title="Verify your number">
          <PhoneVerifyForm
            initialPhone={profile?.phone ?? ""}
            dryRun={OTP_DRY_RUN}
            next={next}
            firebaseEnabled={firebaseEnabled}
            firebaseConfigured={firebaseConfigured}
          />
        </SectionPanel>
      )}
    </div>
  );
}
