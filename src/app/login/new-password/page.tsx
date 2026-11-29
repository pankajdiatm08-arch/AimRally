import Link from "next/link";
import { notFound } from "next/navigation";
import { KeyRound, TimerOff } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { MOCK_DB } from "@/lib/db";
import NewPasswordForm from "./NewPasswordForm";

export const metadata = { title: "Set a new password" };
export const dynamic = "force-dynamic";

/**
 * ⚠️  REACHABLE ONLY WITH A SESSION, AND THAT IS THE WHOLE SECURITY MODEL.
 *
 *     The reset email points at /auth/callback, which exchanges the link
 *     for a session and forwards here. So arriving with a session IS the
 *     proof that the person controls that mailbox — there is no token in
 *     this page's URL to leak, replay or shoulder-surf.
 *
 *     Arriving WITHOUT one means the link expired, was already used, or
 *     somebody typed the path. Saying so plainly beats a password form
 *     that would fail on submit for a reason nobody could guess.
 *
 * 9 Oct colour pass: calm bands, like reset; the form on a brand panel.
 */
export default async function NewPasswordPage() {
  if (MOCK_DB || !(await isEnabled("enableEmailPasswordLogin"))) notFound();

  if (!(await getIdentity())) {
    return (
      <div className="mx-auto max-w-md py-10">
        <PageHeader
          tone="calm"
          icon={TimerOff}
          title="That link has expired"
          description="Reset links are short-lived and work once. Ask for a new one."
          actions={
            <Link href="/login/reset" className="btn-primary">
              Send me another
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md py-10">
      <PageHeader
        tone="calm"
        icon={KeyRound}
        title="Set a new password"
        description="This replaces any previous one. Sign-in links keep working either way."
      />
      <SectionPanel tone="brand">
        {/* Reaching this component at all already proves the flag was on —
            the page above notFound()s otherwise — so passing true here is
            accurate, not assumed. */}
        <NewPasswordForm enabled />
      </SectionPanel>
    </div>
  );
}
