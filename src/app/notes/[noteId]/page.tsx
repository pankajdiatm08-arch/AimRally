import { notFound } from "next/navigation";
import { getIdentity } from "@/lib/auth/guards";
import { getConfig } from "@/lib/config/flags";
import { verticalLabel } from "@/lib/config/verticalLabel";
import { store } from "@/lib/db";
import { avatarUrlsFor } from "@/lib/media/service";
import BackLink from "@/components/common/BackLink";
import NoteDetailView from "./NoteDetailView";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ noteId: string }> }) {
  const { noteId } = await params;
  const note = await store().notes.detail(noteId);
  return { title: note ? note.title : "Note" };
}

export default async function NoteDetailPage({ params }: { params: Promise<{ noteId: string }> }) {
  const { noteId } = await params;
  const [note, comments, identity] = await Promise.all([
    store().notes.detail(noteId),
    store().notes.comments(noteId),
    getIdentity(),
  ]);
  if (!note) notFound();

  const scopes = identity?.activeRoles.includes("admin") ? await store().identity.myScopes() : [];

  /*
   * The header's track and the author's face. All cosmetic, so all fail
   * open: a note that will not open because a credential lookup failed is
   * worse than a note shown with a plain lettermark. The seal comes only
   * from the public verified-partner projection, never from a photograph.
   */
  const [config, signals, photos] = await Promise.all([
    getConfig(),
    store().mentors.liveTrackSignals([note.authorId]).catch(() => []),
    avatarUrlsFor([note.authorId]).catch(() => new Map<string, string>()),
  ]);
  const track = note.verticalKey
    ? {
        key: note.verticalKey,
        label: verticalLabel(config.verticals, note.verticalKey),
        category: config.verticals.find((v) => v.key === note.verticalKey)?.category ?? null,
      }
    : null;
  const authorVerifiedTitle = signals.find((s) => s.userId === note.authorId)?.verifiedTitle ?? null;

  return (
    <div className="mx-auto max-w-3xl py-6">
      <BackLink href="/notes" label="Back to notes" />
      <NoteDetailView
        note={note}
        initialComments={comments}
        canAct={Boolean(identity)}
        viewerUserId={identity?.userId ?? null}
        canModerate={scopes.includes("safety")}
        track={track}
        authorVerifiedTitle={authorVerifiedTitle}
        authorPhoto={photos.get(note.authorId) ?? null}
      />
    </div>
  );
}
