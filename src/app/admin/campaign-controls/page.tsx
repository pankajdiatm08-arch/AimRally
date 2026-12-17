import Link from "next/link";
import { requireScope } from "@/lib/auth/guards";
import CampaignControlSettings from "./CampaignControlSettings";

export const dynamic = "force-dynamic";
export const metadata = { title: "Campaign controls" };

export default async function CampaignControlsPage() {
  const guard = await requireScope("platform");
  if (!guard.ok) {
    return <div className="mx-auto max-w-md py-16 text-center"><h1 className="text-xl font-bold">Platform access needed</h1><p className="mt-2 text-sm text-muted-foreground">{guard.message}</p><Link href="/admin" className="btn-primary mt-5 inline-flex">Back to admin</Link></div>;
  }
  return <CampaignControlSettings />;
}
