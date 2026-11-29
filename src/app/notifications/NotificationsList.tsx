"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import SessionTime from "@/components/common/SessionTime";
import { TONE_ACCENT, TONE_LABEL, TONE_TEXT, toneOf, type NotificationTone } from "@/lib/notifications/tone";

type Item = {
  id: number;
  eventType: string;
  subject: string;
  body: string;
  /** Set only where the payload changes the tone — see `NotificationMessage`. */
  tone?: NotificationTone | null;
  read: boolean;
  createdAt: string;
  href: string | null;
};

export default function NotificationsList({ initial, pageSize }: { initial: Item[]; pageSize: number }) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [offset, setOffset] = useState(initial.length);
  const [exhausted, setExhausted] = useState(initial.length < pageSize);

  async function openItem(item: Item) {
    if (busyId != null) return;
    setBusyId(item.id);
    try {
      await fetch(`/api/notifications/${item.id}`, { method: "DELETE" }).catch(() => undefined);
      setItems((prev) => prev.filter((i) => i.id !== item.id));
      if (item.href) router.push(item.href);
    } finally {
      setBusyId(null);
    }
  }

  async function loadMore() {
    setLoadingMore(true);
    try {
      const res = await fetch(`/api/notifications?limit=${pageSize}&offset=${offset}`, { cache: "no-store" });
      const json = await res.json();
      if (json.ok) {
        setItems((prev) => [...prev, ...json.data.items]);
        setOffset((prev) => prev + json.data.items.length);
        if (json.data.items.length < pageSize) setExhausted(true);
      }
    } finally {
      setLoadingMore(false);
    }
  }

  if (items.length === 0) {
    return <p className="card mt-6 p-6 text-sm text-muted-foreground">Nothing here right now.</p>;
  }

  return (
    <div className="mt-6">
      <ul className="space-y-2">
        {items.map((n) => {
          const tone = n.tone ?? toneOf(n.eventType);
          return (
            <li key={n.id} className="card overflow-hidden p-0">
              <button
                type="button"
                onClick={() => void openItem(n)}
                disabled={busyId === n.id}
                /* Unread is the dot and the word, on a WHITE card. A tint
                   here was nearly the colour of the grey page behind it
                   (owner, 8 Oct: "notification and background almost the
                   same") — the card stopped looking like a card. The bell's
                   panel is white, so the tint still works there. */
                className={`block w-full border-l-4 bg-card p-4 text-left transition hover:bg-muted disabled:opacity-60 ${TONE_ACCENT[tone]}`}
                data-read={n.read ? "true" : "false"}
              >
                {/* The word, not just the border — see tone.ts. Sentence case:
                    tracked-out capitals is the tell retired from every chip. */}
                <p className={`flex items-center gap-1.5 text-xs font-semibold ${TONE_TEXT[tone]}`}>
                  {!n.read && <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-primary" />}
                  {!n.read && <span className="sr-only">Unread. </span>}
                  {TONE_LABEL[tone]}
                  {/* The word, visibly, so the dot is never the only signal. */}
                  {!n.read && <span className="ml-auto rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground" aria-hidden>New</span>}
                </p>
                <p className="mt-1 font-bold">{n.subject}</p>
                <p className="mt-1 text-content leading-relaxed text-muted-foreground">{n.body}</p>
                {/*
                  ⚠️  `<SessionTime>`, NOT `toLocaleString()`.

                      A bare `toLocaleString()` with no locale and no zone
                      resolves against the SERVER during SSR and against the
                      BROWSER on hydration, and the two disagree — this was
                      the last remaining hydration error in the app, on this
                      page and in the bell. SessionTime's own header
                      documents the trap ("the viewer's zone is resolved
                      after mount"), and CLAUDE.md states it is the only
                      component permitted to render an instant. These two
                      files were the exception, and there was no reason for
                      it.
                */}
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-muted-foreground">
                    <SessionTime utc={n.createdAt} />
                  </p>
                  {/* What a tap does, said on the card (UI review): it opens the
                      page this is about, or — with nowhere to go — clears it. */}
                  <span className="text-sm font-semibold text-primary">{n.href ? "Open" : "Clear"}</span>
                </div>
              </button>
            </li>
          );
        })}
      </ul>
      {!exhausted && (
        <button type="button" className="btn-ghost mt-4 w-full" disabled={loadingMore} onClick={() => void loadMore()}>
          {loadingMore ? "Loading…" : "Load more"}
        </button>
      )}
    </div>
  );
}
