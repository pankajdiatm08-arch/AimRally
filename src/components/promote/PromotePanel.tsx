"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  228 — "PROMOTE THIS POOL", SEEN ONLY BY THE POOL'S ORGANISER
 * ═══════════════════════════════════════════════════════════════════════
 *  A pool only runs if enough people join, so this answers "where do the
 *  people who would join this actually gather?" with a short list of PUBLIC
 *  places a person on staff has checked — for this pool's track and
 *  language — plus the way to join each one, a post to paste, and a private
 *  record of where the organiser has asked, joined and posted.
 *
 *  ⚠️  WHAT IT WILL NEVER DO, AND THE PANEL SAYS SO. It posts nothing,
 *      reads no member list, collects nobody's details and signs in
 *      nowhere. Every action is either a link the organiser opens or text
 *      they paste themselves.
 *
 *  ⚠️  THE COPIED LINK CARRIES `?src=`. That is the whole attribution
 *      mechanism: a visit through it is recorded by a separate beacon, and
 *      joins are counted later by reading the members table. Nothing in the
 *      join flow knows this panel exists.
 *
 *  Rendered by `PromoteSlot` only when the flag is on and the viewer
 *  organises this pool. The server refuses every action otherwise anyway.
 */
import { useEffect, useMemo, useState } from "react";
import { Megaphone } from "lucide-react";
import SessionTime from "@/components/common/SessionTime";
import SheetSelect from "@/components/ui/SheetSelect";
import { copyText } from "@/lib/sharing/copyText";
import type { BoardChannel, BoardMyChannel, ProgressUpdate, PromoteBoard } from "@/lib/promote/types";
import { fillTemplate, pickTemplate, priceForPost } from "@/lib/promote/templates";
import { trackedPoolUrl } from "@/lib/promote/urls";
import {
  KIND_LABELS,
  PROMOTE_LANGUAGES,
  STATUS_LABELS,
  promoteLanguageLabel,
  type ProgressStatus,
} from "@/lib/promote/vocabulary";
import PromotePlaceCard, { type CopyState, type PlaceView } from "./PromotePlaceCard";
import { AddMyChannelForm, SuggestPlaceForm, type MyChannelDraft, type SuggestionDraft } from "./PromoteForms";

type CallResult<T> = { ok: true; data: T } | { ok: false; message: string; code?: string };

async function call<T>(path: string, init: RequestInit = {}): Promise<CallResult<T>> {
  try {
    const res = await fetch(path, {
      ...init,
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      cache: "no-store",
    });
    const json = (await res.json().catch(() => null)) as
      | { ok?: boolean; data?: T; error?: { message?: string; code?: string } }
      | null;
    if (json?.ok) return { ok: true, data: json.data as T };
    return {
      ok: false,
      message: json?.error?.message ?? "That did not go through. Try again.",
      code: json?.error?.code,
    };
  } catch {
    return { ok: false, message: "Could not reach the server. Nothing was saved — try again." };
  }
}

function fromChannel(c: BoardChannel): PlaceView {
  return {
    ...c,
    joinMode: c.joinMode,
    mine: false,
  };
}

function fromMine(c: BoardMyChannel): PlaceView {
  return {
    ...c,
    name: c.label,
    joinMode: null,
    joinInstructions: null,
    postingNotes: null,
    available: true,
    mine: true,
  };
}

const SOURCE_NOTE: Record<PromoteBoard["languageSource"], string> = {
  chosen: "You chose this.",
  class: "Taken from the class this pool became. Change it if you promote in another language.",
  profile: "Taken from your profile. Change it if this pool is taught in another language.",
  default: "Change it if this pool is taught in another language.",
};

export default function PromotePanel({
  initial,
  trackLabel,
}: {
  initial: PromoteBoard;
  trackLabel: string;
}) {
  const [board, setBoard] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [copied, setCopied] = useState<Record<string, CopyState>>({});
  const [origin, setOrigin] = useState("");

  useEffect(() => setOrigin(window.location.origin), []);

  const campaignId = board.campaign.id;
  const base = `/api/promote/campaigns/${encodeURIComponent(campaignId)}`;
  const price = priceForPost(board.campaign.perLearnerPaise);

  const channels = useMemo(() => board.channels.map(fromChannel), [board.channels]);
  const mine = useMemo(() => board.myChannels.map(fromMine), [board.myChannels]);
  const templatesByRef = useMemo(() => {
    const map = new Map<string, Record<string, string>>();
    for (const c of board.channels) map.set(c.ref, c.postTemplates);
    return map;
  }, [board.channels]);
  const posted = useMemo(
    () => [...channels, ...mine].filter((p) => p.postedAt).sort((a, b) => String(b.postedAt).localeCompare(String(a.postedAt))),
    [channels, mine],
  );

  function linkFor(ref: string): string {
    return trackedPoolUrl(origin || "", campaignId, ref);
  }

  function postFor(ref: string, language: string = board.language): string {
    const picked = pickTemplate(templatesByRef.get(ref) ?? {}, language);
    return fillTemplate(picked.text, { title: board.campaign.title, url: linkFor(ref), price });
  }

  /** The languages a place keeps its own post in, other than the one "Copy post" uses. */
  function otherPostsFor(ref: string): { code: string; label: string }[] {
    const templates = templatesByRef.get(ref) ?? {};
    const used = pickTemplate(templates, board.language).language;
    return Object.keys(templates)
      .filter((code) => code !== used && templates[code]?.trim())
      .sort()
      .map((code) => ({ code, label: promoteLanguageLabel(code) }));
  }

  async function refresh(allLanguages: boolean = board.allLanguages): Promise<boolean> {
    const result = await call<{ board: PromoteBoard }>(`${base}?all=${allLanguages ? "1" : "0"}`);
    if (!result.ok) {
      setError(result.message);
      return false;
    }
    setBoard(result.data.board);
    return true;
  }

  async function run(key: string, work: () => Promise<boolean>) {
    setBusy(key);
    setError(null);
    try {
      await work();
    } finally {
      setBusy(null);
    }
  }

  function changeLanguage(language: string) {
    void run("language", async () => {
      const result = await call(`${base}/language`, { method: "PUT", body: JSON.stringify({ language }) });
      if (!result.ok) {
        setError(result.message);
        return false;
      }
      const done = await refresh();
      if (done) setAnnouncement(`Showing places for a pool in ${promoteLanguageLabel(language)}.`);
      return done;
    });
  }

  function toggleAll(next: boolean) {
    void run("all", async () => {
      const done = await refresh(next);
      if (done) setAnnouncement(next ? "Showing places in every language." : `Showing places in ${promoteLanguageLabel(board.language)} or any language.`);
      return done;
    });
  }

  function applyProgress(update: ProgressUpdate) {
    setBoard((current) => {
      const patch = <T extends { ref: string }>(row: T): T =>
        row.ref === update.ref
          ? {
              ...row,
              status: update.status,
              discoveredAt: update.discoveredAt,
              requestedAt: update.requestedAt,
              joinedAt: update.joinedAt,
              postedAt: update.postedAt,
              declinedAt: update.declinedAt,
            }
          : row;
      return { ...current, channels: current.channels.map(patch), myChannels: current.myChannels.map(patch) };
    });
  }

  function setStatus(place: PlaceView, status: ProgressStatus) {
    void run(place.ref, async () => {
      const result = await call<{ progress: ProgressUpdate }>(`${base}/status`, {
        method: "POST",
        body: JSON.stringify({ channelRef: place.ref, status }),
      });
      if (!result.ok) {
        setError(result.message);
        return false;
      }
      applyProgress(result.data.progress);
      setAnnouncement(`${place.name}: marked ${STATUS_LABELS[status].toLowerCase()}.`);
      return true;
    });
  }

  /** Opening a place records `discovered`; it never overwrites a later status. */
  function opened(place: PlaceView) {
    if (place.status) return;
    void call<{ progress: ProgressUpdate }>(`${base}/status`, {
      method: "POST",
      body: JSON.stringify({ channelRef: place.ref, status: "discovered" }),
    }).then((result) => {
      if (result.ok) applyProgress(result.data.progress);
    });
  }

  async function copy(place: PlaceView, kind: "link" | "post", language?: string) {
    const text = kind === "link" ? linkFor(place.ref) : postFor(place.ref, language);
    const worked = await copyText(text);
    setCopied((current) => ({ ...current, [place.ref]: worked ? { kind, text, language } : { kind: "failed", text } }));
    const what = kind === "link" ? "Link" : language ? `${promoteLanguageLabel(language)} post` : "Post";
    setAnnouncement(worked ? `${what} copied.` : "Could not copy.");
  }

  async function addMine(draft: MyChannelDraft): Promise<string | null> {
    const result = await call(`/api/promote/my-channels`, {
      method: "POST",
      body: JSON.stringify({ ...draft, verticalTags: [board.campaign.verticalKey] }),
    });
    if (!result.ok) return result.message;
    await refresh();
    setAnnouncement(`${draft.label} added to your channels.`);
    return null;
  }

  function removeMine(place: PlaceView) {
    void run(place.ref, async () => {
      const result = await call(`/api/promote/my-channels/${encodeURIComponent(place.id)}`, { method: "DELETE" });
      if (!result.ok) {
        setError(result.message);
        return false;
      }
      const done = await refresh();
      if (done) setAnnouncement(`${place.name} removed from your channels.`);
      return done;
    });
  }

  async function suggest(draft: SuggestionDraft): Promise<string | null> {
    const result = await call(`/api/promote/suggestions`, {
      method: "POST",
      body: JSON.stringify({ ...draft, verticalTags: [board.campaign.verticalKey] }),
    });
    if (!result.ok) return result.message;
    await refresh();
    setAnnouncement(`${draft.name} sent for review.`);
    return null;
  }

  const languageName = promoteLanguageLabel(board.language);

  function card(place: PlaceView, removable: boolean) {
    return (
      <PromotePlaceCard
        key={place.ref}
        place={place}
        busy={busy === place.ref}
        copied={copied[place.ref] ?? null}
        postPreview={postFor(place.ref)}
        onOpen={() => opened(place)}
        onCopyLink={() => void copy(place, "link")}
        onCopyPost={() => void copy(place, "post")}
        otherPosts={otherPostsFor(place.ref)}
        onCopyPostIn={(code) => void copy(place, "post", code)}
        onStatus={(status) => setStatus(place, status)}
        onRemove={removable ? () => removeMine(place) : undefined}
      />
    );
  }

  return (
    /*
     * 9 Oct: the forming panel — promoting is how a pool fills. Built from
     * SectionPanel's classes by hand so the heading id and every test hook
     * stay as they were; the faded `bg-muted/30` header strip is gone, and
     * each part below is a white card on the tint.
     */
    <section
      className="section-panel section-panel-forming mt-6"
      aria-labelledby="promote-title"
      data-testid="promote-panel"
      data-language={board.language}
      data-all-languages={board.allLanguages ? "true" : "false"}
      data-section-tone="forming"
    >
      <div>
        <div className="flex min-w-0 items-start gap-3">
          <span className="section-panel-icon" aria-hidden>
            <Megaphone className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="eyebrow">Only you see this</p>
            <h2 id="promote-title" className="section-panel-title mt-0.5">Promote this pool</h2>
            <p className="mt-1 max-w-2xl text-sm text-foreground">
              Public places where people preparing for {trackLabel} already gather. Join each one
              its own way, then share your link. Nothing is posted for you and nobody&apos;s
              details are collected.
            </p>
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] sm:items-end">
          <div className="min-w-0">
            <label className="label" htmlFor="promote-language">Language of this pool</label>
            {/* A bottom sheet on a phone, the native select from 640px up (SheetSelect). */}
            <SheetSelect
              id="promote-language"
              label="Language of this pool"
              value={board.language}
              disabled={busy === "language"}
              onValueChange={changeLanguage}
              describedBy="promote-language-note"
              groups={[{ options: [
                ...PROMOTE_LANGUAGES.map((l) => ({ value: l.code, label: l.label })),
                ...(PROMOTE_LANGUAGES.some((l) => l.code === board.language) ? [] : [{ value: board.language, label: languageName }]),
              ] }]}
            />
          </div>
          <label className="flex min-h-[2.75rem] items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4"
              checked={board.allLanguages}
              disabled={busy === "all"}
              onChange={(e) => toggleAll(e.target.checked)}
              data-testid="promote-all-languages"
            />
            Show places in every language
          </label>
        </div>
        <p id="promote-language-note" className="mt-1 text-xs text-muted-foreground">
          {SOURCE_NOTE[board.languageSource]}
        </p>

        {(board.totals.visits > 0 || board.totals.joins > 0) && (
          // Spaced items, not a "·" run (9 Oct capture review). "N visits
          // through your links" is asserted by PromotePanel.component.test.
          <p className="mt-3 flex flex-wrap gap-x-3 text-sm font-semibold" data-testid="promote-totals">
            <span>{board.totals.visits} {board.totals.visits === 1 ? "visit" : "visits"} through your links</span>
            <span>{board.totals.joins} joined after arriving from one</span>
          </p>
        )}
      </div>

      <div aria-live="polite" role="status" className="sr-only">{announcement}</div>
      {error && (
        <p role="alert" className="mt-4 rounded-xl border border-destructive/30 bg-card p-3 text-sm font-semibold text-destructive">
          {error}
        </p>
      )}

      {/* The places themselves are white cards straight on the tint. */}
      <div className="mt-6">
        <h3 className="text-base font-bold">Places that fit</h3>
        <p className="mt-1 text-sm text-foreground">
          {board.allLanguages
            ? `For ${trackLabel}, in every language.`
            : `For ${trackLabel}, in ${languageName} or any language.`}
        </p>
        {channels.length === 0 ? (
          <div className="mt-3 rounded-xl border border-dashed border-forming-deep/45 bg-card p-4 text-sm" data-testid="promote-empty">
            <p className="font-semibold">
              No public places for this pool are listed yet{board.allLanguages ? "" : ` in ${languageName}`}.
            </p>
            <p className="mt-1 text-muted-foreground">
              {board.allLanguages
                ? "If you know one, suggest it below. It appears here once someone has checked it."
                : "Try every language, or suggest a place you know below. It appears here once someone has checked it."}
            </p>
            {!board.allLanguages && (
              <button type="button" className="btn-ghost btn-sm mt-2" onClick={() => toggleAll(true)}>
                Show places in every language
              </button>
            )}
          </div>
        ) : (
          <ul className="mt-3 space-y-3" data-testid="promote-places">
            {channels.map((place) => card(place, false))}
          </ul>
        )}
      </div>

      <div className="card mt-5 p-5">
        <h3 className="text-base font-bold">Already posted</h3>
        {posted.length === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">
            Nothing yet. Mark a place as posted once your post is up, and it is listed here.
          </p>
        ) : (
          <ul className="mt-2 space-y-2 text-sm" data-testid="promote-posted">
            {posted.map((p) => (
              <li key={p.ref} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1" data-ref={p.ref}>
                <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">
                  {p.name}
                  <span className="ml-3 font-normal text-muted-foreground">{KIND_LABELS[p.kind]}</span>
                </span>
                <span className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                  <span>Posted <SessionTime utc={String(p.postedAt)} /></span>
                  {p.visits > 0 ? <span>{p.visits} {p.visits === 1 ? "visit" : "visits"}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card mt-5 p-5">
        <h3 className="text-base font-bold">Your own channels</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Groups you already belong to, seen only by you. We keep a link and a name, never a login.
        </p>
        {mine.length > 0 && (
          <ul className="mt-3 space-y-3" data-testid="promote-my-channels">
            {mine.map((place) => card(place, true))}
          </ul>
        )}
        <AddMyChannelForm onSubmit={addMine} defaultLanguage={board.language} />
      </div>

      <div className="card mt-5 p-5">
        <h3 className="text-base font-bold">Suggest a public place</h3>
        <SuggestPlaceForm onSubmit={suggest} trackLabel={trackLabel} defaultLanguage={board.language} />
        {board.suggestions.length > 0 && (
          <div className="mt-4">
            <h4 className="text-sm font-bold">Your suggestions</h4>
            <ul className="mt-2 space-y-2 text-sm" data-testid="promote-suggestions">
              {board.suggestions.map((s) => (
                <li key={s.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1" data-state={s.state}>
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className="font-semibold">{s.name}</span>
                    <span className="ml-3 text-muted-foreground">{KIND_LABELS[s.kind]}</span>
                  </span>
                  <span className={s.state === "approved" ? "chip-success" : "chip"}>
                    {s.state === "pending" ? "Waiting for review" : s.state === "approved" ? "Listed" : "Not listed"}
                  </span>
                  {s.state === "rejected" && s.rejectedReason && (
                    <span className="w-full text-xs text-muted-foreground">{s.rejectedReason}</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
