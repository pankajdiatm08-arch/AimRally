"use client";
import { useTerms } from "@/components/terminology/TerminologyProvider";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  NOTIFICATION BELL
 * ═══════════════════════════════════════════════════════════════════════
 *  Reads /api/notifications, which reads notification_log — the same rows
 *  the service wrote when it sent (or dry-ran) each message. So the bell
 *  can never disagree with what actually went out, and the whole invite
 *  mechanic is demonstrable offline with NOTIFICATIONS_DRY_RUN=true.
 *
 *  ⚠️  A NOTIFICATION IS DELETED WHEN ITS OWN ITEM IS OPENED, NOT WHEN THE
 *      BELL IS. Opening the dropdown to glance at subjects is not the same
 *      act as reading one — the previous "mark everything read on open"
 *      behaviour made per-item navigation meaningless (everything was
 *      already "read" before you clicked anything). Clicking an item now
 *      deletes that one row and follows its own destination, per 116.
 *
 *  Accessibility is a requirement, not polish: the trigger is a real
 *  button with aria-expanded, the panel is a labelled dialog, Escape
 *  closes it, and focus returns to the trigger.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import SessionTime from "@/components/common/SessionTime";
import { Bell } from "lucide-react";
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

/** Poll rather than subscribe: no Supabase Realtime in business logic. */
const POLL_MS = 60_000;

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  ONE POLL, HOWEVER MANY BELLS ARE MOUNTED
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  THE LAYOUT RENDERS THIS COMPONENT TWICE — once in the desktop nav
 *      and once in the mobile row. CSS hides one of them; it does not
 *      unmount it. So both ran their own interval and every signed-in
 *      person made TWO identical requests a minute, forever, in production
 *      as well as in development. It shows up in any server log as
 *      perfectly paired lines:
 *
 *        GET /api/notifications?limit=20 200 in 1687ms
 *        GET /api/notifications?limit=20 200 in 1683ms
 *
 *      Deduplicating at the fetch would have been enough for the double
 *      request, but not for the two timers. A module-level store fixes
 *      both, and stays correct if a third bell is ever added.
 *
 *  One interval exists while at least one bell is mounted, and the
 *  in-flight promise is shared so a refresh triggered by one bell serves
 *  the other rather than racing it.
 */
type Snapshot = { items: Item[]; unread: number; loaded: boolean };

let snapshot: Snapshot = { items: [], unread: 0, loaded: false };
const listeners = new Set<(s: Snapshot) => void>();
let inFlight: Promise<void> | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

function publish(next: Snapshot): void {
  snapshot = next;
  for (const listener of listeners) listener(snapshot);
}

async function loadShared(): Promise<void> {
  // A second caller joins the first request instead of issuing its own.
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const res = await fetch("/api/notifications?limit=20", { cache: "no-store" });
      if (!res.ok) return;
      const json = await res.json();
      if (!json.ok) return;
      publish({ items: json.data.items, unread: json.data.unread, loaded: true });
    } catch {
      /* a bell that cannot load is cosmetic — fail open and stay quiet */
      publish({ ...snapshot, loaded: true });
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

/** Optimistic removal after the row is deleted server-side. */
function dropLocally(item: Item): void {
  publish({
    items: snapshot.items.filter((i) => i.id !== item.id),
    unread: item.read ? snapshot.unread : Math.max(0, snapshot.unread - 1),
    loaded: snapshot.loaded,
  });
}

function subscribe(listener: (s: Snapshot) => void): () => void {
  listeners.add(listener);
  if (timer === null) timer = setInterval(() => void loadShared(), POLL_MS);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
}

export default function NotificationBell() {
  const terms = useTerms();
  const router = useRouter();
  const [state, setState] = useState<Snapshot>(snapshot);
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const { items, unread, loaded } = state;
  const load = useCallback(() => loadShared(), []);

  useEffect(() => {
    const unsubscribe = subscribe(setState);
    // Only the first mount needs to fetch; the second is served the shared
    // snapshot, or joins the request already in flight.
    void loadShared();
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  function toggle() {
    setOpen((prev) => !prev);
  }

  /** Reading IS deleting — see the file's own header comment for why. */
  async function openItem(item: Item) {
    if (busyId != null) return;
    setBusyId(item.id);
    try {
      await fetch(`/api/notifications/${item.id}`, { method: "DELETE" }).catch(() => undefined);
      // Through the shared store, so the other bell in the layout drops the
      // row too. Before this they held separate state and the hidden one
      // kept a stale count until its next poll.
      dropLocally(item);
      setOpen(false);
      if (item.href) router.push(item.href);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={toggle}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        /*
          ⚠️  44px, NOT 36px — and the GLYPH stays small.
              `h-9 w-9` is 36×36 and sits outside the shared `.btn` floor,
              so it never picked up the coarse-pointer override that takes
              `.btn-sm` back to 44px. The target grows; the icon does not,
              because a bigger drawing is not the accessibility fix.

          ⚠️  A LUCIDE BELL, NOT AN EMOJI. 🔔 renders in whatever the OS
              ships — a different shape and colour on Android, iOS,
              Windows and macOS — so the one control present on every
              screen was the only one that looked like a different product
              per device.

          ⚠️  `border-input`, THE SAME OUTLINE AS ITS NEIGHBOURS. It was
              `border-slate-200` (1.23:1 on white) beside the role switcher
              and menu button, which use `border-input` — so the one control
              on every screen read as faded or disabled next to two that
              did not. Reported by the owner; it predates the canvas change.
        */
        /* ⚠️  UNREAD LOOKS ACTIVE, NOT JUST BADGED (7 Oct visual review).
               An outline bell with a 10px count left the badge doing all the
               signalling. With something unread the bell fills and sits on
               the accent surface; with nothing, it is the quiet outline. */
        className={`relative inline-flex h-11 w-11 items-center justify-center rounded-xl border transition hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 ${
          unread > 0 ? "border-primary/40 bg-accent text-primary" : "border-input bg-background text-foreground"
        }`}
        data-unread={unread > 0 ? "true" : "false"}
      >
        <Bell className="h-5 w-5" aria-hidden fill={unread > 0 ? "currentColor" : "none"} />
        {unread > 0 && (
          <span
            aria-hidden
            className="absolute -right-1 -top-1 min-w-[18px] rounded-full bg-primary px-1 text-[10px] font-bold leading-[18px] text-white"
          >
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          /*
            ⚠️  BELOW `sm` THIS IS ANCHORED TO THE VIEWPORT, NOT TO THE BELL.
                `absolute right-0 w-80` pins a 320px panel to a bell that
                sits well inside the header, so its LEFT edge leaves the
                screen: measured -62px at 320px wide, -22px at 360px and
                -7px at 375px. The first item, the settings link and the
                close affordance were all partly unreachable on the widths
                most of our learners actually use.
                Widening to `max-w-[calc(100vw-2rem)]` does not fix it —
                the right edge is still tied to the bell, so the panel just
                gets narrower while staying off-centre.
                So: a viewport-inset sheet on phones, the existing anchored
                popover from `sm` up. `max-h` + `overflow-y-auto` because a
                long list must scroll inside the panel rather than push the
                page.
          */
          className={
            "fixed inset-x-4 top-16 z-50 max-h-[70vh] overflow-y-auto rounded-xl " +
            // `border-border`, not `slate-200` (1.23:1 — the faint outline
            // this file already retired from the bell itself).
            "border border-border bg-card shadow-[var(--shadow-3)] " +
            "sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:max-h-none sm:w-80 sm:overflow-visible"
          }
        >
          <div className="flex items-center justify-between border-b border-border px-3 py-2">
            <p className="eyebrow">Notifications</p>
            <a href="/settings/notifications" className="text-xs font-medium text-primary hover:underline">
              Settings
            </a>
          </div>

          <ul className="max-h-96 overflow-y-auto">
            {loaded && items.length === 0 && (
              <li className="px-3 py-6 text-center text-sm text-muted-foreground">
                Nothing yet. Invites, pool updates and {terms.partnerLower} decisions land here.
              </li>
            )}
            {items.map((n) => {
              const tone = n.tone ?? toneOf(n.eventType);
              return (
                <li key={n.id} className="border-b border-border last:border-0">
                  <button
                    type="button"
                    onClick={() => void openItem(n)}
                    disabled={busyId === n.id}
                    /* Unread: the brand tint (a token, not a hardcoded
                       `indigo-50`) plus a dot and the word for a screen
                       reader — never the tint alone. */
                    className={`block w-full border-l-4 px-3 py-2.5 text-left transition hover:bg-muted disabled:opacity-60 ${TONE_ACCENT[tone]} ${n.read ? "" : "bg-accent/70"}`}
                    data-read={n.read ? "true" : "false"}
                  >
                    {/* The word, not just the border — see tone.ts. Sentence
                        case at 12px: 10px tracked-out capitals is the
                        template tell globals.css retired from every chip. */}
                    <p className={`flex items-center gap-1.5 text-xs font-semibold ${TONE_TEXT[tone]}`}>
                      {!n.read && <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-primary" />}
                      {!n.read && <span className="sr-only">Unread. </span>}
                      {TONE_LABEL[tone]}
                    </p>
                    <p className="mt-0.5 text-sm font-bold">{n.subject}</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{n.body}</p>
                    {/* Same reason as NotificationsList: a bare
                        toLocaleString mismatches between server and client.
                        SessionTime is the only sanctioned instant renderer. */}
                    <p className="mt-1 text-xs text-muted-foreground">
                      <SessionTime utc={n.createdAt} />
                    </p>
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="border-t border-border px-3 py-2 text-center">
            <Link
              href="/notifications"
              className="text-xs font-medium text-primary hover:underline"
              onClick={() => setOpen(false)}
            >
              View all
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
