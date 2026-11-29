import Link from "next/link";
import { LifeBuoy, Smartphone, UserCheck } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { brand } from "@/config/brand";
import { isEnabled } from "@/lib/config/flags";
import RecoverForm from "./RecoverForm";

export const metadata = { title: "Recover your account" };
export const dynamic = "force-dynamic";

/**
 * F51 — the way back in when the email is gone.
 *
 * ⚠️  THE ROUTE EXISTED WITH NO PAGE. `/api/auth/recover` was built in
 *     Sprint 6 and nothing in the product ever linked to it or called it —
 *     so a learner who lost their email had a working recovery endpoint and
 *     no way to reach it. Found by scanning for API routes with no caller.
 *
 * 9 Oct colour pass: a calm band (recovery is a support moment, not a
 * welcome), the phone route on a brand panel, the slower staff route on its
 * own panel underneath.
 */
export default async function RecoverPage() {
  const enabled = await isEnabled("enableAccountRecovery");

  return (
    <div className="mx-auto max-w-md py-10">
      <PageHeader
        tone="calm"
        icon={LifeBuoy}
        eyebrow="Recover"
        title="Lost access to your email?"
        description="Use the mobile number verified on your account instead."
      />

      <SectionPanel tone="brand" icon={Smartphone} title="Recover with your phone">
        {enabled ? (
          <RecoverForm />
        ) : (
          <p className="notice-info p-4">
            Recovery by phone is not open yet.{" "}
            <Link href="/support" className="font-semibold underline">Contact support</Link>{" "}
            and we can restore your access once we have checked who you are.
          </p>
        )}
      </SectionPanel>

      <SectionPanel tone="brand" icon={UserCheck} title="No verified number either?">
        <p className="text-sm text-foreground">
          Our team can restore it after checking evidence that the account is
          yours. This takes longer, because that check cannot be rushed.
        </p>
      </SectionPanel>

      <p className="mt-6 text-sm text-muted-foreground">
        {brand.name} will never ask you for a code. If somebody does, it is not
        us.{" "}
        <Link href="/login" className="font-semibold text-primary underline">Back to sign in</Link>
      </p>
    </div>
  );
}
