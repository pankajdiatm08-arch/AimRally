import Link from "next/link";
import { notFound } from "next/navigation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import LiveKitEmbed from "./LiveKitEmbed";
import "@livekit/components-styles";

export const metadata = { title: "Live classroom" };
export const dynamic = "force-dynamic";

export default async function LiveKitRoomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const identity = await getIdentity();
  if (!identity) {
    return <main className="grid min-h-screen place-items-center bg-primary p-6 text-center text-primary-foreground"><section><h1 className="text-xl font-bold">Sign in to join</h1><Link className="btn-ghost mt-4 inline-flex" href={`/login?next=/sessions/${id}/live`}>Sign in</Link></section></main>;
  }
  if (!(await isEnabled("enableLiveSessions"))) notFound();

  const data = store();
  const [session, room] = await Promise.all([
    data.sessions.summary(id),
    data.liveDelivery.room(id),
  ]);
  if (!session || !room?.openedAt || room.closedAt || room.provider !== "livekit") notFound();
  const isMentor = session.mentorId === identity.userId;
  if (!isMentor && !(await data.sessions.isParticipant(id, identity.userId))) notFound();

  const expiresAt = new Date(Date.parse(session.scheduledAt) + session.durationMinutes * 60_000 + 5 * 60_000).toISOString();
  const serverUrl = (process.env.LIVEKIT_URL ?? "").trim();
  if (!serverUrl) notFound();
  return <LiveKitEmbed sessionId={id} serverUrl={serverUrl} expiresAt={expiresAt} />;
}
