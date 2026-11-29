import Link from "next/link";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import RecordingRetentionConsole from "./RecordingRetentionConsole";

export const dynamic = "force-dynamic";
export const metadata = { title: "Recording retention" };

export default async function RecordingRetentionPage() {
  const guard = await requireScope("platform");
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Platform scope required</h1>
        <p className="mt-2 text-sm text-muted-foreground">Only platform administrators may set hosted class-recording retention.</p>
        <Link href="/admin" className="btn-primary mt-5 inline-flex">Back to admin</Link>
      </div>
    );
  }

  return <RecordingRetentionConsole initialSettings={await store().liveDelivery.recordingRetentionSettings()} />;
}
