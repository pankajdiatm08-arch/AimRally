import Link from "next/link";
import { UserRound } from "lucide-react";
import BackLink from "@/components/common/BackLink";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { getIdentity, requireRole } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { campaignRequestReturnPath } from "@/lib/auth/campaignRequestReturn";
import PartnerBioEditor from "./PartnerBioEditor";
import PhotoEditor from "./PhotoEditor";
import ProfileFocusEditor from "./ProfileFocusEditor";
// 227: the learner's own switch. Renders nothing unless the admin switch is on.
import PersonalizationSetting from "@/components/recommendations/PersonalizationSetting";

export const dynamic = "force-dynamic";
export const metadata = { title: "Your profile" };

export default async function ProfileSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; setup?: string }>;
}) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Learner access required</h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  /**
   * ⚠️  ONE PAGE FOR ONE PERSON, NOT ONE PAGE PER ROLE.
   *
   *     The identity model is that a human holds ROLES as memberships — the
   *     same person is a learner and becomes a partner the day results drop.
   *     So the partner section is appended here rather than living at its
   *     own route: a dual-role user edits one profile, in one place, instead
   *     of hunting for a second settings page they may not know exists.
   *
   *     Read from `activeRoles`, not from the `active_role` cookie, which is
   *     a performance hint and never an authority.
   */
  const identity = await getIdentity();
  const isPartner = identity?.activeRoles.includes("mentor") ?? false;
  const params = await searchParams;
  const setupReturnPath = params.setup === "username" && params.next === "/join/mentor"
    ? "/join/mentor"
    : params.setup === "username" && params.next === "/join/learner"
      ? "/join/learner"
      : params.setup === "username"
        && await isEnabled("enableCampaignRequestAuthReturn")
        ? campaignRequestReturnPath(params.next)
        : null;

  return (
    /*
     * 9 Oct colour pass: a brand band (a person setting themselves up), then
     * every editable thing on a tinted panel with its white card inside.
     *
     * ⚠️  NO `btn-primary` MAY APPEAR ABOVE "Save learning profile". The
     *     `profile-update` journey clicks `button.btn-primary` `.first()` —
     *     which is why the band carries no action.
     */
    <div className="mx-auto max-w-3xl space-y-6 py-6">
      <PageHeader
        back={<BackLink href="/" label="Back to home" />}
        tone="brand"
        icon={UserRound}
        title="Your profile"
        description="How you appear to others, how they find you, and what you are learning right now."
      />
      <PhotoEditor />
      <ProfileFocusEditor campaignReturnPath={setupReturnPath} />
      {/* Untitled, and `empty:hidden` because PersonalizationSetting renders
          nothing at all while its admin switch is off — an empty tinted box
          would be a hole in the page. */}
      <SectionPanel tone="brand" className="empty:hidden">
        <PersonalizationSetting />
      </SectionPanel>
      {isPartner && <PartnerBioEditor />}
    </div>
  );
}
