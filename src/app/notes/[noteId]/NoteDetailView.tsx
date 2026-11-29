"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowBigDown, ArrowBigUp, FileText, Image as ImageIcon, MessageSquare, Pencil, Paperclip, Share2 } from "lucide-react";
import type { NoteComment, NoteDetail } from "@/lib/db";
import SectionPanel from "@/components/layout/SectionPanel";
import { shareOrCopy } from "@/lib/sharing/copyText";
import Avatar from "@/components/media/Avatar";
import DomainArtwork from "@/components/discovery/DomainArtwork";

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40";

export default function NoteDetailView({
  note, initialComments, canAct, viewerUserId, canModerate,
  track = null, authorVerifiedTitle = null, authorPhoto = null,
}: {
  note: NoteDetail; initialComments: NoteComment[]; canAct: boolean; viewerUserId: string | null; canModerate: boolean;
  /** The note's track, resolved on the server. Absent when the note has none. */
  track?: { key: string; label: string; category: string | null } | null;
  /** From the public verified-partner projection only. Drives the seal. */
  authorVerifiedTitle?: string | null;
  /** A resolved photograph URL, when one is approved and photos are on. */
  authorPhoto?: string | null;
}) {
  const router = useRouter();
  const [score, setScore] = useState(note.voteScore);
  const [myVote, setMyVote] = useState(note.myVote);
  const [comments, setComments] = useState(initialComments);
  const [commentBody, setCommentBody] = useState("");
  const [attachmentUrl, setAttachmentUrl] = useState<string | null>(null);
  const [shared, setShared] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [voteError, setVoteError] = useState("");

  const isAuthor = viewerUserId != null && viewerUserId === note.authorId;
  const isOwnNote = isAuthor;
  const authorName = note.authorName ?? "a member";
  const isPdf = note.attachmentContentType === "application/pdf";

  async function cast(next: -1 | 1) {
    if (!canAct || isOwnNote) return;
    setVoteError("");
    const value = myVote === next ? 0 : next;
    const previousScore = score;
    const previousVote = myVote;
    setScore((s) => s + (value - (previousVote ?? 0)));
    setMyVote(value === 0 ? null : value);
    const res = await fetch(`/api/notes/${note.noteId}/vote`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ vote: value }),
    });
    const json = await res.json();
    if (!json.ok) {
      setScore(previousScore);
      setMyVote(previousVote);
      setVoteError(json.error?.message ?? "Could not record your vote.");
    }
    /**
     * ⚠️  NO SUCCESS MESSAGE HERE, AND THAT IS THE RIGHT CALL.
     *
     *     A toast saying "Upvoted." was added and then removed: the score
     *     beside the button already changes and the arrow already takes
     *     `text-primary`, so the confirmation was redundant with what the
     *     reader is looking at. Failure is the only outcome that needs
     *     words, and `voteError` supplies them.
     *
     *     Same conclusion for `share()` below, which swaps its own label to
     *     "Copied" for two seconds. Every action on this page reports
     *     itself in place; a floating duplicate would be noise.
     */
  }

  async function loadAttachment() {
    const res = await fetch(`/api/notes/${note.noteId}/attachment-url`);
    const json = await res.json();
    if (json.ok) setAttachmentUrl(json.data.url);
  }

  async function submitComment() {
    if (commentBody.trim().length < 1) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/notes/${note.noteId}/comments`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body: commentBody }),
      });
      const json = await res.json();
      if (!json.ok) { setError(json.error?.message ?? "Could not post that comment."); return; }
      setComments((prev) => [...prev, {
        commentId: json.data.commentId, body: commentBody, authorId: viewerUserId ?? "", authorName: "You", createdAt: new Date().toISOString(),
      }]);
      setCommentBody("");
    } finally { setBusy(false); }
  }

  async function share() {
    const url = window.location.href;
    // Had no clipboard fallback, so it did nothing on a non-secure origin.
    // A cancelled native sheet must not show "Shared" either.
    const outcome = await shareOrCopy(url, { title: note.title });
    if (outcome === "cancelled" || outcome === "failed") return;
    setShared(true);
    setTimeout(() => setShared(false), 2000);
  }

  async function hideNote() {
    const reason = window.prompt("Why is this note being removed?");
    if (!reason || reason.trim().length < 3) return;
    const res = await fetch(`/api/notes/${note.noteId}/hide`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason }),
    });
    const json = await res.json();
    if (json.ok) router.push("/notes");
  }

  /*
   * The author as a person: face, name, and the credential in full when a
   * document review verified one. Linked to the public profile ONLY then,
   * because `/mentors/[id]` 404s for anybody who is not a verified partner.
   */
  const authorBlock = (
    <>
      {/* Hidden from assistive tech: the name and credential beside it say
          everything the face does, and would otherwise be read twice. */}
      <span aria-hidden="true" className="shrink-0">
        <Avatar
          name={authorName}
          userId={note.authorId}
          size="md"
          verified={Boolean(authorVerifiedTitle)}
          verifiedTitle={authorVerifiedTitle}
          imageUrl={authorPhoto}
        />
      </span>
      <span className="min-w-0">
        <span className="block text-xs text-muted-foreground">Written by</span>
        <span className="block break-words font-bold text-foreground group-hover:text-primary group-hover:underline">
          {authorName}
        </span>
        {authorVerifiedTitle && (
          <span className="block break-words text-sm text-muted-foreground">{authorVerifiedTitle}</span>
        )}
      </span>
    </>
  );

  return (
    <article className="mt-2">
      {/* ONE header card: the track as the same thin rule the cards carry,
          then the title, the author and the date, then what you can do. */}
      <header className="card overflow-hidden p-0">
        {track && (
          <DomainArtwork verticalKey={track.key} verticalLabel={track.label} category={track.category} rule />
        )}
        <div className="p-5 sm:p-6">
          {track && <p className="eyebrow">{track.label}</p>}
          <h1 className={`break-words text-3xl font-bold leading-tight ${track ? "mt-2" : ""}`}>{note.title}</h1>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            {authorVerifiedTitle ? (
              <Link
                href={`/mentors/${note.authorId}`}
                className={`group flex min-w-0 items-center gap-3 rounded-xl ${FOCUS}`}
              >
                {authorBlock}
              </Link>
            ) : (
              <div className="flex min-w-0 items-center gap-3">{authorBlock}</div>
            )}
            <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
              <span>
                {new Date(note.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
              </span>
              {note.updatedAt !== note.createdAt && <span>Edited</span>}
            </p>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-border pt-4">
            <div className="inline-flex items-center gap-1 rounded-xl border border-primary/25 bg-accent p-1">
              <button type="button" aria-label="Upvote" disabled={!canAct || isOwnNote}
                title={isOwnNote ? "You cannot vote on your own note" : undefined}
                className={`grid h-10 w-10 place-items-center rounded-lg transition ${FOCUS} ${myVote === 1 ? "bg-accent text-primary" : "text-muted-foreground hover:bg-card hover:text-primary"}`} onClick={() => void cast(1)}>
                <ArrowBigUp className="h-6 w-6" aria-hidden />
              </button>
              <span className="min-w-[2ch] px-1 text-center text-base font-bold tabular-nums text-foreground">{score}</span>
              <button type="button" aria-label="Downvote" disabled={!canAct || isOwnNote}
                title={isOwnNote ? "You cannot vote on your own note" : undefined}
                className={`grid h-10 w-10 place-items-center rounded-lg transition ${FOCUS} ${myVote === -1 ? "bg-destructive/10 text-destructive" : "text-muted-foreground hover:bg-card hover:text-destructive"}`} onClick={() => void cast(-1)}>
                <ArrowBigDown className="h-6 w-6" aria-hidden />
              </button>
              {isOwnNote && (
                <span className="sr-only">You cannot vote on your own note</span>
              )}
            </div>
            <button type="button" className="btn-ghost btn-sm inline-flex gap-1.5" onClick={() => void share()}>
              <Share2 className="h-4 w-4" aria-hidden />{shared ? "Copied" : "Share"}
            </button>
            {isAuthor && (
              <Link href={`/notes/${note.noteId}/edit`} className="btn-ghost btn-sm inline-flex gap-1.5">
                <Pencil className="h-4 w-4" aria-hidden />Edit
              </Link>
            )}
            {(isAuthor || canModerate) && (
              <button type="button" className="btn-danger btn-sm" onClick={() => void hideNote()}>Remove</button>
            )}
          </div>
          {voteError && (
            <p role="alert" className="mt-2 text-sm font-medium text-destructive">{voteError}</p>
          )}
        </div>
      </header>

      {/* The body in a reading measure. Rendered exactly as before — plain
          text with its own line breaks kept; only the column and the
          leading changed. 9 Oct: the white reading card and the attachment
          sit on an indigo-tint panel, so the note is never white-on-grey. */}
      {(note.body || note.hasAttachment) && (
      <SectionPanel tone="brand" className="mt-4">
      {note.body && (
        <div className="card p-5 sm:p-8">
          <p className="max-w-prose whitespace-pre-wrap break-words text-[1.0625rem] leading-8 text-foreground">{note.body}</p>
        </div>
      )}

      {note.hasAttachment && (
        <section className={`card p-4 sm:p-5 ${note.body ? "mt-4" : ""}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden>
                {isPdf ? <FileText className="h-5 w-5" /> : note.attachmentContentType?.startsWith("image/") ? <ImageIcon className="h-5 w-5" /> : <Paperclip className="h-5 w-5" />}
              </span>
              <div className="min-w-0">
                <p className="font-semibold text-foreground">Attachment</p>
                <p className="text-sm text-muted-foreground">
                  {isPdf ? "PDF document" : note.attachmentContentType?.startsWith("image/") ? "Photo" : "File"}
                </p>
              </div>
            </div>
            {attachmentUrl ? (
              isPdf ? (
                <a href={attachmentUrl} target="_blank" rel="noopener noreferrer" className="btn-ghost btn-sm inline-flex gap-1.5">
                  <Paperclip className="h-4 w-4" aria-hidden />Open attached PDF
                </a>
              ) : null
            ) : (
              <button type="button" className="btn-ghost btn-sm inline-flex gap-1.5" onClick={() => void loadAttachment()}>
                <Paperclip className="h-4 w-4" aria-hidden />View attachment
              </button>
            )}
          </div>
          {attachmentUrl && !isPdf && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={attachmentUrl} alt={`Attachment for ${note.title}`} className="mt-4 max-h-[32rem] rounded-xl border border-border" />
          )}
        </section>
      )}
      </SectionPanel>
      )}

      {/* The conversation on its own indigo panel; the form and the thread
          share one white card inside it. Still `#comments`, which the feed
          links to. */}
      <SectionPanel
        id="comments"
        tone="brand"
        icon={MessageSquare}
        title={<>{comments.length} comment{comments.length === 1 ? "" : "s"}</>}
        className="mt-6"
      >
        {(canAct || comments.length > 0) && (
        <div className="card p-5 sm:p-6">
        {canAct && (
          <div>
            {/* aria-label, not just the placeholder: a placeholder disappears
                the moment you type and is not an accessible name. */}
            <label className="block">
              <span className="label">Add a comment</span>
              <textarea
                className="input min-h-20" value={commentBody} onChange={(e) => setCommentBody(e.target.value)}
                maxLength={2000} placeholder="Add a comment" aria-label="Add a comment"
              />
            </label>
            {error && <p role="alert" className="mt-1 text-sm font-medium text-destructive">{error}</p>}
            <button type="button" className="btn-primary mt-3" disabled={busy || !commentBody.trim()} onClick={() => void submitComment()}>
              {busy ? "Posting…" : "Comment"}
            </button>
          </div>
        )}

        <ul className={`divide-y divide-border ${canAct ? "mt-5" : ""} ${canAct && comments.length > 0 ? "border-t border-border" : ""}`}>
            {comments.map((comment) => {
              const name = comment.authorName ?? "a member";
              return (
                <li key={comment.commentId} className="flex gap-3 py-4">
                  <span aria-hidden="true" className="shrink-0">
                    <Avatar name={name} userId={comment.authorId || name} size="sm" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap gap-x-3 text-sm">
                      <span className="font-semibold text-foreground">{name}</span>
                      <span className="text-muted-foreground">
                        {new Date(comment.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
                      </span>
                    </p>
                    <p className="mt-1 whitespace-pre-wrap break-words text-content text-foreground">{comment.body}</p>
                  </div>
                </li>
              );
            })}
        </ul>
        </div>
        )}
      </SectionPanel>
    </article>
  );
}
