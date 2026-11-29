"use client";
/**
 * 228 — one public place (or one of the organiser's own channels) inside the
 * Promote panel: what it is, how to join it, and the four honest actions —
 * open it, copy the tracked link, copy the post, record where you are.
 *
 * ⚠️  "OPEN" IS A PLAIN LINK. `target="_blank"` with `rel="noopener
 *     noreferrer nofollow"`, and the hostname is printed on the button so the
 *     organiser sees exactly where it goes before they click. Nothing here
 *     signs in anywhere, reads a member list or posts on anyone's behalf.
 */
import { Check, Copy, ExternalLink, Trash2 } from "lucide-react";
import SessionTime from "@/components/common/SessionTime";
import type { ProgressFields } from "@/lib/promote/types";
import { hostnameOf } from "@/lib/promote/urls";
import {
  JOIN_MODE_LABELS,
  KIND_LABELS,
  STATUS_ACTIONS,
  STATUS_LABELS,
  languagesText,
  promoteLanguageLabel,
  type JoinMode,
  type ProgressStatus,
  type PromotionKind,
} from "@/lib/promote/vocabulary";

export type PlaceView = ProgressFields & {
  id: string;
  ref: string;
  name: string;
  url: string;
  kind: PromotionKind;
  languages: string[];
  joinMode: JoinMode | null;
  joinInstructions: string | null;
  postingNotes: string | null;
  /** False only for a listed place an admin has since retired. */
  available: boolean;
  mine: boolean;
};

/** `language` is set when a post was copied in a language OTHER than the pool's. */
export type CopyState = { kind: "link" | "post" | "failed"; text: string; language?: string } | null;

/*
 * ⚠️  ONE LOOK PER STATUS (owner case S3 #135: "Request access / Awaiting
 *     approval / Approved visually distinct"). Every status used to render
 *     the same `chip-brand`, so "Requested" (waiting on the group's admin)
 *     and "Joined" (the admin let you in) looked identical. The colour is
 *     never the only signal — the word is always there — but at a glance a
 *     list of twelve places now reads as where you are with each.
 */
const STATUS_CHIP: Record<ProgressStatus, string> = {
  discovered: "chip",
  requested: "chip border-dashed",
  joined: "chip-success",
  posted: "chip-brand",
  declined: "chip-urgent",
};

const TIMES: { key: keyof ProgressFields; label: string }[] = [
  { key: "requestedAt", label: "Requested" },
  { key: "joinedAt", label: "Joined" },
  { key: "postedAt", label: "Posted" },
  { key: "declinedAt", label: "Declined" },
];

export default function PromotePlaceCard({
  place,
  busy,
  copied,
  postPreview,
  onOpen,
  onCopyLink,
  onCopyPost,
  onStatus,
  onRemove,
  otherPosts = [],
  onCopyPostIn,
}: {
  place: PlaceView;
  busy: boolean;
  copied: CopyState;
  /** The filled post, for the preview. Null for the organiser's own channels' first render. */
  postPreview: string;
  onOpen: () => void;
  onCopyLink: () => void;
  onCopyPost: () => void;
  onStatus: (status: ProgressStatus) => void;
  onRemove?: () => void;
  /** The other languages this place keeps a post in, beyond the one Copy post uses (7 Oct). */
  otherPosts?: { code: string; label: string }[];
  onCopyPostIn?: (code: string) => void;
}) {
  const host = hostnameOf(place.url);
  const headingId = `promote-place-${place.id}`;

  return (
    <li
      className="min-w-0 rounded-xl border border-border bg-card p-4"
      data-testid="promote-place"
      data-ref={place.ref}
      data-status={place.status ?? "none"}
      data-mine={place.mine ? "true" : "false"}
      data-copied-kind={copied?.kind ?? undefined}
      data-copied-text={copied && copied.kind !== "failed" ? copied.text : undefined}
      aria-labelledby={headingId}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 id={headingId} className="font-bold leading-snug [overflow-wrap:anywhere]">
            {place.name}
          </h4>
          {/* Spaced items, not a "·" run (9 Oct capture review). */}
          <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground [overflow-wrap:anywhere]">
            <span>{KIND_LABELS[place.kind]}</span>
            <span className="min-w-0">{host}</span>
            {place.joinMode ? <span>{JOIN_MODE_LABELS[place.joinMode]}</span> : null}
          </p>
          {/* Chips, not a sentence, so a list of places scans by language (7 Oct). */}
          <p className="mt-1 flex flex-wrap gap-1" aria-label={`Languages: ${languagesText(place.languages)}`}>
            {place.languages.length === 0
              ? <span className="chip text-xs">{languagesText(place.languages)}</span>
              : place.languages.map((code) => <span key={code} lang={code} className="chip text-xs">{promoteLanguageLabel(code)}</span>)}
          </p>
        </div>
        {place.status && (
          <span className={`${STATUS_CHIP[place.status]} shrink-0`} data-testid="promote-status-chip" data-chip-status={place.status}>
            {STATUS_LABELS[place.status]}
          </span>
        )}
      </div>

      {!place.available && !place.mine && (
        <p className="mt-2 text-xs font-semibold text-muted-foreground">
          No longer listed. Your record of it is kept.
        </p>
      )}

      {place.joinInstructions && (
        <p className="mt-3 text-sm [overflow-wrap:anywhere]">
          <span className="font-semibold">How to join: </span>
          {place.joinInstructions}
        </p>
      )}
      {place.postingNotes && (
        <p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">
          <span className="font-semibold text-foreground">Their rules on posting: </span>
          {place.postingNotes}
        </p>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <a
          className="btn-secondary btn-sm max-w-full"
          href={place.url}
          target="_blank"
          rel="noopener noreferrer nofollow"
          onClick={onOpen}
          aria-label={`Open ${place.name} at ${host}, in a new tab`}
          data-testid="promote-open"
        >
          <ExternalLink className="h-4 w-4 shrink-0" aria-hidden />
          <span className="truncate">Open {host}</span>
        </a>
        <button type="button" className="btn-ghost btn-sm" onClick={onCopyLink} data-testid="promote-copy-link">
          {copied?.kind === "link" ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
          {copied?.kind === "link" ? "Link copied" : "Copy link"}
        </button>
        <button type="button" className="btn-ghost btn-sm" onClick={onCopyPost} data-testid="promote-copy-post">
          {copied?.kind === "post" && !copied.language ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
          {copied?.kind === "post" && !copied.language ? "Post copied" : "Copy post"}
        </button>
        {/* One button per other language the place keeps a post in, so a
            bilingual group gets the post in the language it reads (7 Oct). */}
        {otherPosts.map((other) => (
          <button key={other.code} type="button" className="btn-ghost btn-sm" onClick={() => onCopyPostIn?.(other.code)} data-testid={`promote-copy-post-${other.code}`}>
            {copied?.kind === "post" && copied.language === other.code ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
            {copied?.kind === "post" && copied.language === other.code ? `${other.label} post copied` : `Copy ${other.label} post`}
          </button>
        ))}
        {onRemove && (
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={onRemove}
            disabled={busy}
            aria-label={`Remove ${place.name} from your channels`}
          >
            <Trash2 className="h-4 w-4" aria-hidden /> Remove
          </button>
        )}
      </div>
      {copied?.kind === "failed" && (
        <p className="mt-2 text-xs font-semibold text-destructive" role="alert">
          Could not copy. Select the text in the preview below and copy it yourself.
        </p>
      )}

      <details className="mt-3 rounded-lg border border-primary/25 bg-accent px-3 py-2 text-sm text-foreground">
        <summary className="cursor-pointer font-semibold">Preview the post</summary>
        <p className="mt-2 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]" data-testid="promote-post-preview">
          {postPreview}
        </p>
      </details>

      <div className="mt-3" role="group" aria-label={`Where you are with ${place.name}`}>
        <p className="text-xs font-medium text-muted-foreground">Where you are</p>
        <div className="mt-1 flex flex-wrap gap-2">
          {STATUS_ACTIONS.map((status) => {
            const pressed = place.status === status;
            return (
              <button
                key={status}
                type="button"
                className={pressed ? "btn-primary btn-sm" : "btn-ghost btn-sm"}
                aria-pressed={pressed}
                disabled={busy}
                onClick={() => onStatus(status)}
                data-testid={`promote-status-${status}`}
              >
                {STATUS_LABELS[status]}
              </button>
            );
          })}
        </div>
      </div>

      {TIMES.some((t) => place[t.key]) && (
        <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
          {TIMES.filter((t) => place[t.key]).map((t) => (
            <li key={t.key}>
              {t.label}: <SessionTime utc={String(place[t.key])} />
            </li>
          ))}
        </ul>
      )}

      {(place.visits > 0 || place.joins > 0) && (
        <p className="mt-2 flex flex-wrap gap-x-3 text-xs text-muted-foreground" data-testid="promote-place-counts">
          <span>{place.visits} {place.visits === 1 ? "visit" : "visits"} through this link</span>
          <span>{place.joins} joined after arriving from it</span>
        </p>
      )}
    </li>
  );
}
