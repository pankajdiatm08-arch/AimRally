"use client";
/**
 * 235 — one post somebody wrote elsewhere, as its pool's organiser sees it.
 *
 * ⚠️  THE ORIGINAL AND OUR READING OF IT ARE KEPT APART. The excerpt is shown
 *     verbatim, in its own script, marked with its language so a screen
 *     reader pronounces it correctly; "Why it matched" underneath is the
 *     platform's interpretation and is labelled as such (S10 P7).
 *
 * ⚠️  "VIEW ORIGINAL" IS A PLAIN LINK: new tab, `rel="noopener noreferrer
 *     nofollow"`, hostname printed. Clicking it records nothing anywhere —
 *     not a visit, not an interest (S10 P14, P15). A removed original shows
 *     as unavailable with its last-seen date, never as a live link (P8).
 */
import { ExternalLink } from "lucide-react";
import SessionTime from "@/components/common/SessionTime";
import type { DemandSignal } from "@/lib/demandSignals/types";
import {
  BAND_LABELS,
  ENTRY_METHOD_LABELS,
  INTENT_LABELS,
  STATUS_ACTION_LABELS,
  STATUS_ACTIONS,
  STATUS_LABELS,
  TEACHING_LANGUAGE_LABELS,
  bandOf,
  languageLabel,
  platformLabel,
  type SignalStatus,
} from "@/lib/demandSignals/vocabulary";

const htmlLang = (code: string): string | undefined => (code === "und" ? undefined : code);

export default function DemandSignalCard({
  signal,
  busy,
  canManage,
  onStatus,
  onSourceRemoved,
}: {
  signal: DemandSignal;
  busy: boolean;
  canManage: boolean;
  onStatus: (status: SignalStatus) => void;
  onSourceRemoved: (removed: boolean) => void;
}) {
  const band = bandOf(signal.score);
  const reasons = Array.isArray(signal.scoreParts.reasons) ? (signal.scoreParts.reasons as unknown[]).map(String) : [];
  const uncertain = signal.language === "und" || signal.languageConfidence === "low";
  const headingId = `demand-signal-${signal.id}`;
  const where = signal.sourceHost?.replace(/^www\./, "") ?? null;
  const requested = signal.requestedLanguage
    ? (TEACHING_LANGUAGE_LABELS as Record<string, string>)[signal.requestedLanguage] ?? signal.requestedLanguage
    : null;

  return (
    /*
     * Somebody asking for this pool is demand GATHERING. 9 Oct: the panel
     * around it is now the forming tint, so the card is white with the
     * marigold edge (a wash on a wash vanished), and the quoted post takes
     * the tint instead. Every line of text is full-strength ink.
     */
    <li
      className="min-w-0 rounded-xl border border-l-4 border-forming-deep/30 border-l-forming-deep bg-card p-4"
      data-testid="demand-signal"
      data-id={signal.id}
      data-status={signal.status}
      data-language={signal.language}
      data-platform={signal.platform}
      data-band={band}
      data-entry={signal.entryMethod}
      aria-labelledby={headingId}
    >
      <h4 id={headingId} className="sr-only">
        {`Post on ${platformLabel(signal.platform)}, ${languageLabel(signal.language)}, ${BAND_LABELS[band].toLowerCase()}`}
      </h4>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="chip badge-label" data-testid="demand-platform">{platformLabel(signal.platform)}</span>
        <span className={uncertain ? "chip badge-label" : "chip-brand badge-label"} data-testid="demand-language">
          {signal.language === "und" ? "Language uncertain" : `${languageLabel(signal.language)}${uncertain ? " (uncertain)" : ""}`}
        </span>
        <span className="chip badge-label">{INTENT_LABELS[signal.intent]}</span>
        <span className="chip badge-label" data-testid="demand-entry">
          {signal.entryMethod === "connector" && signal.connector
            ? `${ENTRY_METHOD_LABELS.connector} (${signal.connector})`
            : ENTRY_METHOD_LABELS[signal.entryMethod]}
        </span>
        <span className={band === "strong" ? "chip-success badge-label" : "chip badge-label"} data-testid="demand-score">
          {BAND_LABELS[band]} ({signal.score})
        </span>
        {signal.status !== "new" && (
          <span className="chip-brand badge-label" data-testid="demand-status-chip">{STATUS_LABELS[signal.status]}</span>
        )}
      </div>

      <blockquote
        className="mt-3 whitespace-pre-wrap rounded-r-lg border-l-4 border-forming-deep bg-forming-tint py-2 pl-3 pr-2 text-sm leading-relaxed [overflow-wrap:anywhere]"
        lang={htmlLang(signal.language)}
        dir="auto"
        data-testid="demand-excerpt"
      >
        {signal.excerpt}
      </blockquote>

      <div className="mt-3 text-sm">
        <p className="text-xs font-semibold text-foreground">Why it matched (our reading, not the post)</p>
        <ul className="mt-1 flex flex-wrap gap-1.5" data-testid="demand-matched-terms">
          {/* "term (Concept)" rather than an arrow between the two: an arrow
              on an interface element is the giveaway pattern (COLOUR_DECISIONS #50). */}
          {signal.matchedTerms.map((t) => {
            const differs = t.term.toLowerCase() !== t.label.toLowerCase();
            const related = t.relation === "related";
            return (
              <li key={`${t.concept}-${t.term}`} className="chip badge-label bg-card">
                <span lang={/[^\u0000-ɏ]/.test(t.term) ? htmlLang(signal.language) : undefined}>{t.term}</span>
                {(differs || related) && (
                  <span>
                    {" ("}
                    {differs && t.label}
                    {differs && related && ", "}
                    {related && "related"}
                    {")"}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        {reasons.length > 0 && (
          // Spaced, not joined by "·" (9 Oct capture review).
          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-foreground [overflow-wrap:anywhere]" data-testid="demand-reasons">
            {reasons.map((reason, i) => <span key={i}>{reason}</span>)}
          </p>
        )}
        {requested && <p className="mt-1 text-xs">Asks to be taught in {requested}.</p>}
      </div>

      {signal.optOut && (
        <p className="notice-warning mt-3 text-xs" data-testid="demand-opt-out">
          The poster asked not to be contacted. Read the original, but do not message them.
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-foreground">
        {signal.postedAt && (
          <span>
            Posted <SessionTime utc={signal.postedAt} />
          </span>
        )}
        <span>
          Added <SessionTime utc={signal.createdAt} />
        </span>
        {signal.seenCount > 1 && <span data-testid="demand-seen">Seen {signal.seenCount} times</span>}
      </div>

      <div className="mt-3">
        {signal.sourceUrl && signal.sourceStatus !== "removed" ? (
          <a
            className="btn-secondary btn-sm max-w-full"
            href={signal.sourceUrl}
            target="_blank"
            rel="noopener noreferrer nofollow"
            aria-label={`View original post on ${where}, opens in a new tab`}
            data-testid="demand-view-original"
          >
            <ExternalLink className="h-4 w-4 shrink-0" aria-hidden />
            <span className="truncate">{where ? `View original on ${where}` : "View original"}</span>
          </a>
        ) : signal.sourceUrl ? (
          <p className="text-sm font-semibold" data-testid="demand-original-removed">
            Original no longer available.
            <span className="font-normal text-foreground"> Last seen <SessionTime utc={signal.lastSeenAt} /></span>
          </p>
        ) : (
          <p className="text-sm text-foreground" data-testid="demand-no-link">
            No public link — shared from a private WhatsApp group.
          </p>
        )}
      </div>

      {canManage && (
        <div className="mt-3" role="group" aria-label={`What you did about this ${platformLabel(signal.platform)} post`}>
          <div className="flex flex-wrap gap-2">
            {STATUS_ACTIONS.map((status) => {
              const pressed = signal.status === status;
              const blocked = status === "contacted" && signal.optOut;
              return (
                <button
                  key={status}
                  type="button"
                  className={pressed ? "btn-primary btn-sm" : "btn-ghost btn-sm"}
                  aria-pressed={pressed}
                  disabled={busy || blocked}
                  title={blocked ? "The poster asked not to be contacted" : undefined}
                  onClick={() => onStatus(pressed ? "new" : status)}
                  data-testid={`demand-status-${status}`}
                >
                  {STATUS_ACTION_LABELS[status]}
                </button>
              );
            })}
            {signal.sourceUrl && (
              <button
                type="button"
                className="btn-ghost btn-sm"
                aria-pressed={signal.sourceStatus === "removed"}
                disabled={busy}
                onClick={() => onSourceRemoved(signal.sourceStatus !== "removed")}
                data-testid="demand-source-removed"
              >
                {signal.sourceStatus === "removed" ? "The original is back" : "The original was removed"}
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}
