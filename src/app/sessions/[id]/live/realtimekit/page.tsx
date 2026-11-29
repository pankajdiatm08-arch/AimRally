import Link from "next/link";
import { notFound } from "next/navigation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import RealtimeKitEmbed from "./RealtimeKitEmbed";

export const metadata = { title: "Live audio and video" };
export const dynamic = "force-dynamic";

export default async function RealtimeKitRoom({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const identity = await getIdentity();
  if (!identity) {
    return (
      // The live room's dark-ink surface (as `LiveHeader`), on tokens rather
      // than a raw slate. White buttons on it, so the one way out is unmissable.
      <div className="flex min-h-screen items-center justify-center bg-primary p-6 text-center text-primary-foreground">
        <div><h1 className="text-xl font-bold">Sign in required</h1><Link href={`/login?next=/sessions/${id}/live`} className="btn-ghost mt-4 inline-flex focus-visible:outline-white">Sign in</Link></div>
      </div>
    );
  }

  if (!(await isEnabled("enableLiveSessions")) || !(await isEnabled("enableCloudflareRealtimeKit"))) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-primary p-6 text-center text-primary-foreground">
        {/* Same reasoning as the live room: a learner is mid-class. Offer
            the room that does work rather than a dead end. */}
        <div><h1 className="text-xl font-bold">Audio and video are not available for this class</h1><Link href={`/sessions/${id}/live`} className="btn-ghost mt-4 inline-flex focus-visible:outline-white">Go to the text room</Link></div>
      </div>
    );
  }

  const data = store();
  const session = await data.sessions.summary(id);
  if (!session) notFound();
  const allowed = session.mentorId === identity.userId || await data.sessions.isParticipant(id, identity.userId);
  if (!allowed) notFound();
  const room = await data.liveDelivery.room(id);
  if (!room?.openedAt || room.closedAt || room.provider !== "cloudflare_realtimekit") notFound();

  return <RealtimeKitEmbed sessionId={id} />;
}
