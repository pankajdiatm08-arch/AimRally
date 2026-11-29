import Link from "next/link";
import { notFound } from "next/navigation";
import { Plug } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import ConnectorConsole from "./ConnectorConsole";

export const metadata = { title: "Institution connectors" };
export const dynamic = "force-dynamic";

export default async function InstitutionConnectorsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await getIdentity())) {
    return <div className="mx-auto max-w-md py-16 text-center"><h1 className="text-xl font-bold">Sign in required</h1><Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link></div>;
  }
  // Was "an administrator can stage and enable this beta from feature flags"
  // — our release process, told to a college's IT staff.
  if (!(await isEnabled("enableLmsConnectors"))) notFound();

  const data = store();
  const institution = (await data.cohorts.myInstitutions().catch(() => [])).find((row) => row.institutionId === id);
  if (!institution) {
    return <div className="mx-auto max-w-md py-16 text-center"><h1 className="text-xl font-bold">Not found</h1><p className="mt-2 text-sm text-muted-foreground">Only an institution owner or staff member can manage its connectors.</p></div>;
  }
  const [integrations, outbox] = await Promise.all([
    data.integrations.list(id),
    data.integrations.outbox(id, 100),
  ]);

  return (
    <div className="mx-auto max-w-5xl py-6">
      {/* 9 Oct colour pass: a CALM band — a technical settings page for the
          institution's IT staff, not a hub. Same words in the h1. */}
      <PageHeader
        tone="calm"
        icon={Plug}
        eyebrow={institution.name}
        title="Institution and LMS connectors"
        description="Send attendance, certificates and recordings to your own LMS. Classes, refunds and payouts never depend on it."
      />
      {/* Kept, shortened: it stops anyone reading this as an LTI 1.3
          certification claim. */}
      <div className="notice-info text-sm">
        Signed webhooks and private CSV export are available. This is not a certified LTI 1.3 integration.
      </div>
      <div className="mt-7"><ConnectorConsole institutionId={id} integrations={integrations} outbox={outbox} /></div>
      <Link href={`/institutions/${id}`} className="btn-ghost mt-8 inline-flex text-sm">Institution workspace</Link>
    </div>
  );
}
