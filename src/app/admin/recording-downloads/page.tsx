import Link from "next/link";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import RecordingDownloadsConsole from "./RecordingDownloadsConsole";

export const dynamic = "force-dynamic";
export const metadata = { title: "Recording downloads" };

/**
 * This is intentionally not feature-gated. A platform administrator must be
 * able to prepare terms or pause a rights issue after the public customer
 * switch is off. The purchase, offer and delivery paths enforce their own
 * effective flags server-side.
 */
export default async function RecordingDownloadsPage() {
  const guard = await requireScope("platform");
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Platform scope required</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Only platform administrators may set recording-download terms or review rights confirmations.
        </p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  const data = store();
  const [settings, offers] = await Promise.all([
    data.recordingDownloads.adminSettings(),
    data.recordingDownloads.adminOffers(),
  ]);

  return <RecordingDownloadsConsole initialSettings={settings} initialOffers={offers} />;
}
