import { notFound } from "next/navigation";
import Link from "next/link";
import { NotebookPen } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { requireRole } from "@/lib/auth/guards";
import { getConfig, isEnabled } from "@/lib/config/flags";
import BackLink from "@/components/common/BackLink";
import PublishNoteForm from "./PublishNoteForm";

export const metadata = { title: "Publish a note" };
export const dynamic = "force-dynamic";

export default async function NewNotePage() {
  const guard = await requireRole(["learner", "mentor"]);
  if (!guard.ok) {
    return (
      <div className="card mx-auto mt-10 max-w-md p-6 text-center">
        <h1 className="text-xl font-bold">Sign in required</h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  if (!(await isEnabled("enableNotePublishing"))) notFound();

  const config = await getConfig();

  return (
    <div className="mx-auto max-w-2xl py-6">
      <PageHeader
        back={<BackLink href="/notes" label="Back to notes" />}
        tone="brand"
        icon={NotebookPen}
        eyebrow="Community"
        title="Publish a note"
        description="Text, a photo of a handwritten page, or both. It publishes under your own name."
      />
      {/* The form's white sections sit on one indigo panel (9 Oct), the
          same shape as notification settings. Field order is unchanged —
          the notes journey reads the first input as the title. */}
      <SectionPanel tone="brand">
        <PublishNoteForm verticals={config.verticals.map((v) => ({ key: v.key, label: v.label }))} />
      </SectionPanel>
    </div>
  );
}
