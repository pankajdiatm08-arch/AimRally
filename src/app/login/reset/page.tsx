import { notFound } from "next/navigation";
import { KeyRound } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { isEnabled } from "@/lib/config/flags";
import { MOCK_DB } from "@/lib/db";
import ResetForm from "./ResetForm";

export const metadata = { title: "Reset your password" };
export const dynamic = "force-dynamic";

/**
 * Absent unless passwords are actually in use.
 *
 * With `enableEmailPasswordLogin` off nobody has a password to reset, so a
 * reset page would be a form that cannot help anybody — and, worse, would
 * imply the product uses passwords when its sign-in screen promises the
 * opposite. Mock mode has no auth provider to email through at all.
 *
 * 9 Oct colour pass: a calm band (account recovery, not a marketing door)
 * and the form on a brand panel.
 */
export default async function ResetPasswordPage() {
  if (MOCK_DB || !(await isEnabled("enableEmailPasswordLogin"))) notFound();

  return (
    <div className="mx-auto max-w-md py-10">
      <PageHeader
        tone="calm"
        icon={KeyRound}
        title="Reset your password"
        description="We will email you a link to set a new one."
      />
      <SectionPanel tone="brand">
        {/* Reaching this component at all already proves the flag was on —
            the page above notFound()s otherwise — so passing true here is
            accurate, not assumed. */}
        <ResetForm enabled />
      </SectionPanel>
    </div>
  );
}
