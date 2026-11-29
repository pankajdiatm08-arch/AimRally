import { notFound } from "next/navigation";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import Link from "next/link";
import { BadgeCheck, Link2 } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { requireRole } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { myLinks } from "@/lib/mentors/service";
import { canTeachAsPartner } from "@/lib/mentors/canTeach";
import LinkManager from "./LinkManager";

export const metadata = { title: "Profile links" };
export const dynamic = "force-dynamic";

export default async function MentorLinksPage() {
  const runtimeTerms = await getRuntimeTerms();
  const guard = await requireRole(["mentor"]);

  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">
          {guard.status === 401 ? "Sign in required" : `${runtimeTerms.partner} access needed`}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href={guard.status === 401 ? "/login" : "/join/mentor"} className="btn-primary mt-5 inline-flex">
          {guard.status === 401 ? "Sign in" : `Apply as a ${runtimeTerms.partner}`}
        </Link>
      </div>
    );
  }

  const mentor = await store().identity.getMentorProfile(guard.identity.userId);

  // 306: links (LinkedIn, DigiLocker…) are for every partner who may teach.
  if (!(await canTeachAsPartner(mentor))) {
    return (
      <div className="mx-auto max-w-2xl py-4">
        <PageHeader tone="brand" icon={Link2} eyebrow={runtimeTerms.partner} title="Profile links" />
        {/* Something only you can do next, so the orange panel. */}
        <SectionPanel
          tone="urgent"
          icon={BadgeCheck}
          title="Verification first"
          description="Links show on your public profile, which goes live once you are verified."
        >
          <Link href="/mentor/verify" className="btn-primary inline-flex">Get verified</Link>
        </SectionPanel>
      </div>
    );
  }

  if (!(await isEnabled("enableMentorProfileLinks"))) notFound();

  const links = await myLinks(guard.identity.userId);

  /* 9 Oct colour pass: a brand band (a partner presenting themselves), the
     links and the add form on a brand panel, the refusals on an orange one —
     knowing them saves you a rejected link. */
  return (
    <div className="mx-auto max-w-2xl py-4">
      <PageHeader
        tone="brand"
        icon={Link2}
        eyebrow={runtimeTerms.partner}
        title="Profile links"
        description="Up to eight links, such as LinkedIn, YouTube or your own website. Each is checked before it goes public."
        actions={
          <Link href={`/mentors/${guard.identity.userId}`} className="btn-inverse">
            View my public profile
          </Link>
        }
      />

      <LinkManager initial={links} />

      {/* ONE line, not a policy section (owner, 9 Oct: "is it really needed
          to mention what we cannot accept and why"). A refused link already
          says exactly why, at the moment it is added. */}
      <p className="mt-4 text-sm text-muted-foreground">
        Link your profile page rather than a single post. Short links, payment pages and WhatsApp links are not accepted.
      </p>
    </div>
  );
}
