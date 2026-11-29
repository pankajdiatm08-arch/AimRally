"use client";
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowBigDown, ArrowBigUp, MessageSquare, Newspaper, Paperclip, Share2 } from "lucide-react";
import type { NoteFeedItem } from "@/lib/db";
import SectionPanel from "@/components/layout/SectionPanel";
import { shareOrCopy } from "@/lib/sharing/copyText";
import Avatar from "@/components/media/Avatar";
import DomainArtwork, { domainStyle, inferDomainFamily } from "@/components/discovery/DomainArtwork";

/** What the server resolved about an author's face. Both optional: the lettermark is the normal case. */
export type NoteAuthorFace = { verifiedTitle: string | null; imageUrl: string | null };

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40";

function VoteButtons({ note, canAct, onVoted }: {
  note: NoteFeedItem; canAct: boolean; onVoted: (noteId: string, score: number, myVote: -1 | 1 | null) => void;
}) {
  const [busy, setBusy] = useState(false);

  async function cast(next: -1 | 1) {
    if (!canAct || busy) return;
    setBusy(true);
    const value = note.myVote === next ? 0 : next;
    try {
      const res = await fetch(`/api/notes/${note.noteId}/vote`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ vote: value }),
      });
      const json = await res.json();
      if (json.ok) {
        const delta = value - (note.myVote ?? 0);
        onVoted(note.noteId, note.voteScore + delta, value === 0 ? null : value);
      }
    } finally { setBusy(false); }
  }

  return (
    <div className="flex shrink-0 flex-col items-center gap-0.5 self-start rounded-xl border border-border bg-card px-1 py-1">
      <button
        type="button" aria-label="Upvote" disabled={!canAct || busy}
        className={`grid h-9 w-9 place-items-center rounded-lg transition ${FOCUS} ${note.myVote === 1 ? "bg-accent text-primary" : "text-muted-foreground hover:bg-accent hover:text-primary"}`}
        onClick={() => void cast(1)}
      >
        <ArrowBigUp className="h-5 w-5" aria-hidden />
      </button>
      <span className="text-sm font-bold tabular-nums text-foreground">{note.voteScore}</span>
      <button
        type="button" aria-label="Downvote" disabled={!canAct || busy}
        className={`grid h-9 w-9 place-items-center rounded-lg transition ${FOCUS} ${note.myVote === -1 ? "bg-destructive/10 text-destructive" : "text-muted-foreground hover:bg-destructive/10 hover:text-destructive"}`}
        onClick={() => void cast(-1)}
      >
        <ArrowBigDown className="h-5 w-5" aria-hidden />
      </button>
    </div>
  );
}

export default function NotesFeed({
  initial, sort, canAct, emptyAction = null, authors = {}, trackLabels = {},
}: {
  initial: NoteFeedItem[];
  sort: "top" | "new";
  canAct: boolean;
  /** The empty state's one next step, decided by the page (which reads the publishing flag). */
  emptyAction?: ReactNode;
  authors?: Record<string, NoteAuthorFace>;
  trackLabels?: Record<string, string>;
}) {
  const [notes, setNotes] = useState(initial);
  const [shared, setShared] = useState<string | null>(null);

  function applyVote(noteId: string, score: number, myVote: -1 | 1 | null) {
    setNotes((prev) => prev.map((n) => (n.noteId === noteId ? { ...n, voteScore: score, myVote } : n)));
  }

  async function share(noteId: string) {
    const url = `${window.location.origin}/notes/${noteId}`;
    // Had no clipboard fallback, so it did nothing on a non-secure origin.
    const outcome = await shareOrCopy(url);
    if (outcome === "cancelled" || outcome === "failed") return;
    setShared(noteId);
    setTimeout(() => setShared((current) => (current === noteId ? null : current)), 2000);
  }

  /* 9 Oct: a two-way switch on the panel's heading row. The chosen order is a
     solid indigo fill, so it reads as chosen by shape as well as colour. */
  const tab = (active: boolean) =>
    `inline-flex min-h-[2.75rem] items-center rounded-lg px-4 ${FOCUS} ${
      active ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-accent hover:text-primary"
    }`;

  return (
    <SectionPanel
      tone="brand"
      icon={Newspaper}
      title={sort === "top" ? "Most upvoted first" : "Newest first"}
      actions={
        <div className="inline-flex gap-1 rounded-xl border border-primary/25 bg-card p-1 text-sm font-semibold">
          <Link href="/notes?sort=top" className={tab(sort === "top")}>Top</Link>
          <Link href="/notes?sort=new" className={tab(sort === "new")}>New</Link>
        </div>
      }
    >
      {notes.length === 0 && (
        <div className="card flex gap-4 p-6">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden>
            <MessageSquare className="h-5 w-5" />
          </span>
          <div className="min-w-0">
          <p className="font-bold">No notes published yet.</p>
          <p className="mt-1 text-content text-foreground">
            Share what helped you, so the next person starts ahead.
            A one-page guide to structuring a BPSC Mains answer is exactly the kind of note people upvote.
          </p>
          {emptyAction && <div className="mt-4">{emptyAction}</div>}
          </div>
        </div>
      )}

      <ul className="space-y-3">
        {notes.map((note) => {
          const name = note.authorName ?? "a member";
          const face = authors[note.authorId];
          const track = note.verticalKey ? trackLabels[note.verticalKey] ?? null : null;
          // A note with a track carries that track's colour, as a class card
          // does: the thin rule plus the domain wash. Untracked notes stay white.
          const family = track ? inferDomainFamily({ key: note.verticalKey, label: track }) : null;
          return (
            <li
              key={note.noteId}
              data-domain={family ?? undefined}
              style={family ? domainStyle(family, note.verticalKey) : undefined}
              className={`${family ? "card-domain" : "card"} overflow-hidden p-0`}
            >
              {track && <DomainArtwork verticalKey={note.verticalKey} verticalLabel={track} rule />}
              <div className="flex gap-4 p-4 sm:p-5">
                <VoteButtons note={note} canAct={canAct} onVoted={applyVote} />
                <div className="min-w-0 flex-1">
                  {track && <p className="eyebrow">{track}</p>}
                  <div className={`flex items-center gap-2.5 ${track ? "mt-2" : ""}`}>
                    <span aria-hidden="true" className="shrink-0">
                      <Avatar
                        name={name}
                        userId={note.authorId}
                        size="sm"
                        verified={Boolean(face?.verifiedTitle)}
                        verifiedTitle={face?.verifiedTitle ?? null}
                        imageUrl={face?.imageUrl ?? null}
                      />
                    </span>
                    <p className="min-w-0 text-sm leading-snug">
                      <span className="block break-words font-semibold text-foreground">by {name}</span>
                      {face?.verifiedTitle && (
                        <span className="block break-words text-xs text-muted-foreground">{face.verifiedTitle}</span>
                      )}
                    </p>
                  </div>
                  <Link
                    href={`/notes/${note.noteId}`}
                    className={`card-title mt-2 block break-words rounded hover:text-primary hover:underline ${FOCUS}`}
                  >
                    {note.title}
                  </Link>
                  {note.excerpt && <p className="mt-1 line-clamp-2 text-content text-muted-foreground">{note.excerpt}</p>}
                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-3 text-sm text-muted-foreground">
                    {note.hasAttachment && (
                      <span className="inline-flex items-center gap-1.5">
                        <Paperclip className="h-4 w-4" aria-hidden />attachment
                      </span>
                    )}
                    <Link
                      href={`/notes/${note.noteId}#comments`}
                      className={`inline-flex min-h-[2.25rem] items-center gap-1.5 rounded font-medium hover:text-primary ${FOCUS}`}
                    >
                      <MessageSquare className="h-4 w-4" aria-hidden />{note.commentCount}
                      <span className="sr-only"> comment{note.commentCount === 1 ? "" : "s"}</span>
                    </Link>
                    <button
                      type="button"
                      className={`inline-flex min-h-[2.25rem] items-center gap-1.5 rounded font-medium hover:text-primary ${FOCUS}`}
                      onClick={() => void share(note.noteId)}
                    >
                      <Share2 className="h-4 w-4" aria-hidden />{shared === note.noteId ? "Copied" : "Share"}
                    </button>
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </SectionPanel>
  );
}
