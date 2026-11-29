import Link from "next/link";
import { NotebookText } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import { getIdentity } from "@/lib/auth/guards";
import { getConfig, isEnabled } from "@/lib/config/flags";
import { verticalLabel } from "@/lib/config/verticalLabel";
import { store } from "@/lib/db";
import { avatarUrlsFor } from "@/lib/media/service";
import NotesFeed, { type NoteAuthorFace } from "./NotesFeed";

export const metadata = { title: "Published notes" };
export const dynamic = "force-dynamic";

export default async function NotesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const sort = sp.sort === "new" ? "new" : "top";
  const identity = await getIdentity();

  const notes = await store().notes.feed({ vertical: null, topicSlug: null, sort, limit: 20, offset: 0 });
  // Gates the publish CONTROL only. The feed itself stays readable.
  const publishingEnabled = await isEnabled("enableNotePublishing");
  const canPublish = Boolean(identity) && publishingEnabled;

  /*
   * Faces for the authors. Both reads are cosmetic, so both fail open to
   * the lettermark: a feed that will not load because a credential lookup
   * hiccuped is worse than a feed without seals. The seal comes ONLY from
   * the public verified-partner projection (`verifiedTitle`), never from a
   * photograph existing.
   */
  const authorIds = [...new Set(notes.map((n) => n.authorId).filter(Boolean))];
  const [config, signals, photos] = await Promise.all([
    getConfig(),
    store().mentors.liveTrackSignals(authorIds).catch(() => []),
    avatarUrlsFor(authorIds).catch(() => new Map<string, string>()),
  ]);
  const verifiedById = new Map(signals.map((s) => [s.userId, s.verifiedTitle]));
  const authors: Record<string, NoteAuthorFace> = {};
  for (const id of authorIds) {
    authors[id] = { verifiedTitle: verifiedById.get(id) ?? null, imageUrl: photos.get(id) ?? null };
  }
  const trackLabels: Record<string, string> = {};
  for (const n of notes) {
    if (n.verticalKey) trackLabels[n.verticalKey] = verticalLabel(config.verticals, n.verticalKey);
  }

  return (
    <div className="mx-auto max-w-3xl py-6">
      <PageHeader
        tone="brand"
        icon={NotebookText}
        eyebrow="Community"
        title="Published notes"
        description="Notes people publish under their own name. Upvote what helped and share what is worth spreading."
        /*
          ⚠️  THIS LINK LED TO A 404 WHENEVER PUBLISHING WAS SWITCHED OFF.

              `/notes/new` calls `notFound()` when `enableNotePublishing`
              is off — correctly, fail closed. This button did not know, so
              the feed offered a prominent primary control that took the
              learner to a not-found page. Found by `probe:flag-ui`, which
              exists because `FollowButton` had the same shape: a page that
              loads fine either way, with a control inside it that does not
              respect the flag.

              Reading the feed stays available with publishing off; only
              the ability to add to it goes away.
        */
        actions={canPublish ? <Link href="/notes/new" className="btn-inverse">Publish a note</Link> : undefined}
      />

      <NotesFeed
        // Keyed by the sort: Top ↔ New is a soft navigation, and the feed
        // seeds its state from `initial` once — without a new key the list
        // kept the previous order (found 9 Oct 2026).
        key={sort}
        initial={notes}
        sort={sort}
        canAct={Boolean(identity)}
        emptyAction={canPublish ? <Link href="/notes/new" className="btn-primary inline-flex">Publish a note</Link> : null}
        authors={authors}
        trackLabels={trackLabels}
      />

      {!identity && (
        <p className="notice-info mt-6 p-4 text-center">
          <Link href="/login" className="font-semibold text-primary underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">Sign in</Link> to vote, comment or publish your own note.
        </p>
      )}
    </div>
  );
}
