import Link from "next/link";
import { notFound } from "next/navigation";
import { FolderLock, WifiOff } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import OfflineLibrary from "./OfflineLibrary";

export const metadata = { title: "Offline learning" };
export const dynamic = "force-dynamic";

/*
 * 9 Oct colour pass: a calm band and the library on a brand panel. The intro
 * used to describe the mechanism ("a non-exportable key held by this browser
 * profile … never put in the service-worker cache"); it now says what that
 * means for the learner, and the never-saved list stays as a promise.
 */
export default async function OfflinePage() {
  const identity = await getIdentity();
  const enabled = await isEnabled("enableOfflineLearning");
  if (!enabled) notFound();
  if (!identity) return <div className="mx-auto max-w-md py-16 text-center"><h1 className="text-xl font-bold">Sign in while online first</h1><p className="mt-2 text-sm text-muted-foreground">We check your class access before anything can be saved.</p><Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link></div>;

  return (
    <div className="mx-auto max-w-3xl py-6">
      <PageHeader
        tone="calm"
        icon={WifiOff}
        eyebrow="Low-connectivity mode"
        title="Encrypted materials on this device"
        description="Class materials you save are encrypted and stay on this device."
      />
      <SectionPanel tone="brand" icon={FolderLock} title="Saved on this device">
        <div className="notice-info mb-4">
          Once saved, a copy cannot be taken back remotely, so remove items from
          shared devices and use them only as the material&rsquo;s owner allows.
          Video, live rooms, chat, payments and account pages are never saved
          offline.
        </div>
        <OfflineLibrary ownerId={identity.userId} />
      </SectionPanel>
    </div>
  );
}
