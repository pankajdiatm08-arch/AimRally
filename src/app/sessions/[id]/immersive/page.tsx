import Link from "next/link";
import BackLink from "@/components/common/BackLink";
import { notFound } from "next/navigation";
import { Rotate3d } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import ImmersiveMedia from "./ImmersiveMedia";

export const dynamic = "force-dynamic";
export const metadata = { title: "Immersive session media" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await isEnabled("enable360Sessions"))) notFound();
  const s = await store().sessions.summary(id);
  if (!s) notFound();
  const identity = await getIdentity();
  if (!identity) return <div className="mx-auto max-w-xl py-12"><h1 className="text-2xl font-bold">Sign in to view session media</h1><Link href="/login" className="btn-primary mt-4 inline-flex">Sign in</Link></div>;
  const isMentor = identity.userId === s.mentorId;
  const participant = await store().sessions.isParticipant(id, identity.userId);
  if (!isMentor && !participant) return <div className="mx-auto max-w-xl py-12"><h1 className="text-2xl font-bold">Participant access required</h1><Link href={`/sessions/${id}`} className="btn-ghost mt-4 inline-flex">Back to session</Link></div>;
  return (
    <div className="mx-auto max-w-5xl py-6">
      {/* 9 Oct colour pass: a brand band (a working page of the class), and
          the media and the upload forms on brand panels below. */}
      <PageHeader
        back={<BackLink href={`/sessions/${id}`} label="Back to session" />}
        tone="brand"
        icon={Rotate3d}
        title="360° and walkthrough media"
        description="For looking around physical spaces: sites, kitchens, labs and workshops."
      />
      <ImmersiveMedia sessionId={id} isMentor={isMentor} />
    </div>
  );
}
