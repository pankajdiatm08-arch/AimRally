import { redirect } from "next/navigation";
import { getIdentity } from "@/lib/auth/guards";
import { terms } from "@/config/terminology";
import { store } from "@/lib/db";
import JoinLearnerForm from "./JoinLearnerForm";
import PersonalizationSetting from "@/components/recommendations/PersonalizationSetting";

export const metadata = { title: `Join as a ${terms.learner}` };
export const dynamic = "force-dynamic";

/** Same gate as ../mentor/page.tsx — see the note there for why. */
export default async function JoinLearnerPage() {
  const identity = await getIdentity();
  if (!identity) redirect("/login?next=/join/learner");
  /*
   * A13: sign-up already asked for the name, so the form starts with it
   * instead of asking a second time. A convenience only — a failed read costs
   * the pre-fill, never the page, and the field stays editable.
   */
  const profile = await store().identity.getProfile(identity.userId).catch(() => null);
  // 227: the personalization switch, in the form; renders nothing while the admin switch is off.
  return <JoinLearnerForm personalization={<PersonalizationSetting />} initialName={profile?.fullName ?? ""} />;
}
