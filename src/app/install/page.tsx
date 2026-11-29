import { notFound } from "next/navigation";
import { Download, Share2 } from "lucide-react";
import InstallHubClient from "@/components/install/InstallHubClient";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { isEnabled } from "@/lib/config/flags";

// Flags are read below and toggle at runtime, so this route must never be
// statically rendered — a baked-in flag value would ignore the admin console.
export const dynamic = "force-dynamic";

export const metadata = { title: "Install and share", description: "Install the app, scan a QR code, or share a normal link." };

function httpsUrl(value: string | undefined): string | null {
  try {
    if (!value) return null;
    const u = new URL(value);
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/*
 * 9 Oct colour pass: a calm band (a utility page) and the install and share
 * cards on one brand panel. The intro used to explain that native store
 * links "can be switched on later without replacing public URLs or referral
 * links" — our roadmap, not the visitor's concern — so it is gone.
 */
export default async function InstallPage() {
  if (!(await isEnabled("enableInstallHub"))) notFound();
  const nativeLinks = await isEnabled("enableNativeStoreLinks");
  const qrEnabled = await isEnabled("enableQrSharing");
  return (
    <div className="mx-auto max-w-4xl py-4">
      <PageHeader
        tone="calm"
        icon={Download}
        eyebrow="Use it anywhere"
        title="Install or share without losing the page you care about"
        description="Add the app to your home screen, or share a link that opens the same page."
      />
      <SectionPanel tone="brand" icon={Share2} title="Install or share">
        <InstallHubClient
          androidUrl={httpsUrl(process.env.NEXT_PUBLIC_ANDROID_APP_URL)}
          iosUrl={httpsUrl(process.env.NEXT_PUBLIC_IOS_APP_URL)}
          nativeLinks={nativeLinks}
          qrEnabled={qrEnabled}
        />
      </SectionPanel>
    </div>
  );
}
