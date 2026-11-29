import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { getIdentity } from "@/lib/auth/guards";
import { getConfig } from "@/lib/config/flags";
import { store } from "@/lib/db";
import BackLink from "@/components/common/BackLink";
import EditNoteForm from "./EditNoteForm";

export const metadata = { title: "Edit note" };
export const dynamic = "force-dynamic";

export default async function EditNotePage({ params }: { params: Promise<{ noteId: string }> }) {
  const { noteId } = await params;
  const identity = await getIdentity();
  if (!identity) {
    return (
      <div className="card mx-auto mt-10 max-w-md p-6 text-center">
        <h1 className="text-xl font-bold">Sign in required</h1>
        <p className="mt-2 text-sm text-muted-foreground">Only the author of a note can edit it.</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  const note = await store().notes.detail(noteId);
  if (!note) notFound();
  if (note.authorId !== identity.userId) {
    return (
      <div className="card mx-auto mt-10 max-w-md p-6 text-center">
        <h1 className="text-xl font-bold">Not your note</h1>
        <p className="mt-2 text-sm text-muted-foreground">Only the author can edit this note.</p>
        <Link href={`/notes/${note.noteId}`} className="btn-ghost mt-5 inline-flex">Read the note</Link>
      </div>
    );
  }

  const config = await getConfig();

  return (
    <div className="mx-auto max-w-2xl py-6">
      <PageHeader
        back={<BackLink href={`/notes/${note.noteId}`} label="Back to the note" />}
        tone="brand"
        icon={Pencil}
        eyebrow="Community"
        title="Edit note"
        description="Changes publish when you save, and the note is marked as edited."
      />
      <SectionPanel tone="brand">
        <EditNoteForm
          noteId={note.noteId}
          initial={{
            title: note.title, body: note.body, vertical: note.verticalKey,
            hasAttachment: note.hasAttachment, attachmentContentType: note.attachmentContentType,
          }}
          verticals={config.verticals.map((v) => ({ key: v.key, label: v.label }))}
        />
      </SectionPanel>
    </div>
  );
}
