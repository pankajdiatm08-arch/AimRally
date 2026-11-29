"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState, useTransition } from "react";
import {
  Ban,
  Clock,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  Search,
  SlidersHorizontal,
  TriangleAlert,
  Users,
} from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import type { LeadBoard as Board, LeadBoardRow, LeadRunRow } from "@/lib/db/types";
import type { LeadPersona } from "@/lib/leadops/types";
import { isSettledRunStatus, settledRunLabel } from "@/lib/leadops/runStatus";
import SessionTime from "@/components/common/SessionTime";
import ScoreBreakdown from "./ScoreBreakdown";

type SourceOption = { id: string; label: string; platform: string };
type PassiveSource = { label: string; platform: string };
type PersonaOption = { value: LeadPersona; label: string; hint: string };

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WATCHING A QUEUED RUN
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  THE QUEUE CREATED A REPORTING GAP AND THE CONSOLE FELL INTO IT.
 *
 *      Moving the twelve-API fan-out off the request path was right, but
 *      this component kept reading `{ inserted, merged, skipped }` off a
 *      response that no longer carries them, so an operator was told
 *      "undefined new, undefined matched somebody we already had,
 *      undefined already known". Reported by an external re-audit of the
 *      packaged build.
 *
 *  ⚠️  THREE STATES, AND NONE OF THEM IS FABRICATED.
 *
 *      `queued` and `running` come from the stored row, read back through
 *      `GET /api/sales/runs?runId=…`. "Running…" appears only when the
 *      database says a worker holds the run — an animation that tracked
 *      nothing and never resolved would be worse than an honest "queued",
 *      because it would imply the work had started when the cron rail may
 *      not have fired yet.
 *
 *  ⚠️  BOUNDED, AND BACKING OFF, THEN A BUTTON. Six checks over about
 *      ninety seconds, then it stops and hands over "Check again" — the
 *      shape `src/app/orders/PendingSettlementWatch.tsx` already
 *      established, and for the same reason: an unbounded poll is a tab
 *      that hammers the origin all afternoon on a screen somebody leaves
 *      open and walks away from.
 *
 *      The budget is longer than that component's because a sales run
 *      waits on a cron schedule rather than on a webhook that is usually
 *      instant. When it runs out it does NOT claim the run failed — it
 *      has learned nothing that would justify that. It says it stopped
 *      checking, and where to look.
 * ═══════════════════════════════════════════════════════════════════════
 */
const WATCH_BACKOFF_MS = [3_000, 5_000, 8_000, 13_000, 21_000, 34_000];

type RunWatch =
  | { phase: "idle" }
  /** Queued locally; we have not read the row back yet. */
  | { phase: "submitted"; runId: string; sourceCount: number; persona: string; platforms: string[] }
  | { phase: "watching"; runId: string; run: LeadRunRow; attempt: number }
  | { phase: "settled"; runId: string; run: LeadRunRow }
  | { phase: "gave_up"; runId: string }
  | { phase: "error"; message: string };

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  ONE LIST, EVERY PLATFORM
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  THE PLATFORM FILTER NARROWS; IT NEVER SPLITS. There is no
 *      "YouTube tab". The whole point of the merge is that the same
 *      human found on two platforms is one row — a per-platform view
 *      would show them twice and undo the deduplication in the UI.
 *
 *  ⚠️  NO HARDCODED PALETTE CLASSES. Every colour here is a semantic
 *      token (`text-muted-foreground`, `bg-muted`, `text-destructive`,
 *      `chip-success`, `chip-urgent`). The 180 hardcoded
 *      `bg-blue-500`-style classes already in the tree are a known
 *      defect; this screen does not add to them.
 *
 *  ⚠️  LABELS ARE SENTENCE CASE. `.eyebrow` carries `tracking-normal`
 *      deliberately — the systematic tracked caps were removed in
 *      revision 2 of the UI brief and are not coming back here.
 */
export default function LeadBoard({
  board,
  sources,
  listening,
  imports,
  personas,
  platforms,
  filters,
}: {
  board: Board;
  /** Searchable sources ONLY. See the grouping comment in `page.tsx`. */
  sources: SourceOption[];
  listening: PassiveSource[];
  imports: PassiveSource[];
  personas: ReadonlyArray<PersonaOption>;
  platforms: string[];
  filters: { stage: string | null; persona: string | null; platforms: string[]; q: string | null };
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();

  const [chosenSources, setChosenSources] = useState<string[]>([]);
  const [runPersona, setRunPersona] = useState<LeadPersona>("learner");
  const [watch, setWatch] = useState<RunWatch>({ phase: "idle" });
  const [queueing, setQueueing] = useState(false);
  const [manualBusy, setManualBusy] = useState(false);
  const [openLead, setOpenLead] = useState<string | null>(null);

  function setParam(key: string, value: string | null) {
    const next = new URLSearchParams(params.toString());
    if (value === null || value === "") next.delete(key);
    else next.set(key, value);
    startTransition(() => router.push(`/sales?${next.toString()}`));
  }

  function togglePlatform(p: string) {
    const next = new URLSearchParams(params.toString());
    const current = next.getAll("platforms");
    next.delete("platforms");
    const updated = current.includes(p)
      ? current.filter((x) => x !== p)
      : [...current, p];
    for (const v of updated) next.append("platforms", v);
    startTransition(() => router.push(`/sales?${next.toString()}`));
  }

  /**
   * ⚠️  THIS QUEUES A SEARCH. IT DOES NOT RUN ONE (218).
   *
   *     The handler used to fan out to up to twelve external APIs while
   *     this button spun. Now the request writes one row and returns, so
   *     the response carries no counts — and the message must say so.
   *     Counts of zero would read as "your search found nobody", which is
   *     a completely different and much more misleading answer than "not
   *     yet run".
   */
  async function queueRun() {
    setQueueing(true);
    setWatch({ phase: "idle" });
    try {
      const res = await fetch("/api/sales/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceIds: chosenSources,
          targetPersona: runPersona,
          reason: `Searching ${chosenSources.length} source(s) for ${runPersona}`,
        }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "That search could not be queued.");
      const d = json.data as { runId: string; platforms: string[]; status: string };
      setWatch({
        phase: "submitted",
        runId: d.runId,
        sourceCount: chosenSources.length,
        persona: runPersona,
        platforms: d.platforms,
      });
    } catch (e) {
      setWatch({
        phase: "error",
        message: e instanceof Error ? e.message : "Could not reach the server.",
      });
    } finally {
      setQueueing(false);
    }
  }

  /**
   * Read the stored row back.
   *
   * ⚠️  IT REPORTS WHAT THE DATABASE SAYS AND NOTHING ELSE. No optimistic
   *     transition to "running", no inferred completion from elapsed
   *     time. If the read fails the watch stops with an honest message
   *     rather than looping on a broken endpoint.
   */
  const readRun = useCallback(
    async (runId: string): Promise<LeadRunRow | null> => {
      const res = await fetch(`/api/sales/runs?runId=${encodeURIComponent(runId)}`, {
        headers: { accept: "application/json" },
      });
      const json = await res.json();
      if (!json.ok) return null;
      return json.data as LeadRunRow;
    },
    []
  );

  const runId = watch.phase === "submitted" || watch.phase === "watching" ? watch.runId : null;
  const attempt = watch.phase === "watching" ? watch.attempt : 0;

  useEffect(() => {
    if (!runId) return;
    if (attempt >= WATCH_BACKOFF_MS.length) {
      setWatch({ phase: "gave_up", runId });
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      const run = await readRun(runId).catch(() => null);
      if (cancelled) return;
      if (!run) {
        // The run is no longer in the recent window, or the read failed.
        // Either way this component cannot honestly say more.
        setWatch({ phase: "gave_up", runId });
        return;
      }
      // `partial` is settled too (243): a watch that only knew success and
      // failed would keep polling a part-failed run and then call it queued.
      if (isSettledRunStatus(run.status)) {
        setWatch({ phase: "settled", runId, run });
        // New leads exist now, so the list below is stale.
        router.refresh();
        return;
      }
      setWatch({ phase: "watching", runId, run, attempt: attempt + 1 });
    }, WATCH_BACKOFF_MS[attempt]);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [runId, attempt, readRun, router]);

  const checkNow = useCallback(async () => {
    const id = watch.phase === "gave_up" ? watch.runId : null;
    if (!id) return;
    setManualBusy(true);
    const run = await readRun(id).catch(() => null);
    if (run && isSettledRunStatus(run.status)) {
      setWatch({ phase: "settled", runId: id, run });
      router.refresh();
    } else if (run) {
      // Restart the budget from the beginning: the person is watching.
      setWatch({ phase: "watching", runId: id, run, attempt: 0 });
    }
    setManualBusy(false);
  }, [watch, readRun, router]);

  return (
    <div className="space-y-6">
      {/* ── Run a search across several platforms at once ─────────────
          9 Oct: SectionPanel's own classes by hand, because this section's
          `aria-labelledby` and heading id are kept exactly as they were
          (SectionPanel would derive both from one id). The form sits on a
          white card: its selected chips use the accent tint, which IS the
          brand panel's colour. */}
      <section className="section-panel section-panel-brand" aria-labelledby="leadops-run" data-section-tone="brand">
        <div className="mb-4 flex min-w-0 items-start gap-3">
          <span className="section-panel-icon" aria-hidden>
            <Search className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 id="leadops-run" className="section-panel-title">
              Search several platforms at once
            </h2>
            <p className="mt-0.5 text-sm text-foreground">
              Pick the sources and who you are looking for. Results come back
              as one merged list.
            </p>
          </div>
        </div>

        <div className="card space-y-4 p-5">
        <fieldset>
          <legend className="label">Sources you can search</legend>
          {sources.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No searchable source is approved yet.{" "}
              <Link href="/sales/sources" className="font-semibold text-primary underline">
                Configure one
              </Link>
              . Listening and import sources are shown below — they are not
              searched, so they cannot be part of a run.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {sources.map((s) => {
                const on = chosenSources.includes(s.id);
                return (
                  <label
                    key={s.id}
                    className={`inline-flex min-h-[2.75rem] cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm transition ${
                      on
                        ? "border-primary/40 bg-accent text-accent-foreground font-semibold"
                        : "border-border bg-card hover:bg-muted"
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[hsl(var(--primary))]"
                      checked={on}
                      onChange={() =>
                        setChosenSources((prev) =>
                          prev.includes(s.id) ? prev.filter((x) => x !== s.id) : [...prev, s.id]
                        )
                      }
                    />
                    <span>
                      {s.label}
                      <span className="ml-1.5 text-xs text-muted-foreground">{s.platform}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </fieldset>

        <fieldset>
          <legend className="label">Who are you looking for?</legend>
          <div className="flex flex-wrap gap-2">
            {personas.map((p) => {
              const on = runPersona === p.value;
              return (
                <label
                  key={p.value}
                  className={`inline-flex min-h-[2.75rem] cursor-pointer flex-col justify-center rounded-xl border px-3 py-2 transition ${
                    on
                      ? "border-primary/40 bg-accent text-accent-foreground"
                      : "border-border bg-card hover:bg-muted"
                  }`}
                >
                  <span className="flex items-center gap-2 text-sm font-semibold">
                    <input
                      type="radio"
                      name="targetPersona"
                      className="h-4 w-4 accent-[hsl(var(--primary))]"
                      checked={on}
                      onChange={() => setRunPersona(p.value)}
                    />
                    {p.label}
                  </span>
                  <span className="ml-6 text-xs text-muted-foreground">{p.hint}</span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className="btn-primary"
            disabled={queueing || chosenSources.length === 0}
            onClick={queueRun}
          >
            <Play className="mr-1.5 h-4 w-4" aria-hidden />
            {queueing ? "Queueing…" : "Queue search"}
          </button>
          <p className="text-xs text-muted-foreground">
            The persona applies to this run only. Searches run in the
            background, so results appear a little after you press this.
          </p>
        </div>

        <RunProgress watch={watch} onCheckNow={checkNow} manualBusy={manualBusy} />

        {/*
          ⚠️  SHOWN, NOT OFFERED. These are real, working sources — they
              simply are not searched, because they arrive on their own or
              are uploaded. Listing them beside the search control is what
              stops somebody looking for WhatsApp in the tick list above
              and concluding it is broken; putting them IN that list is
              what produced a run reporting success having searched
              nothing.
        */}
        {(listening.length > 0 || imports.length > 0) && (
          <div className="rounded-xl border border-primary/25 bg-accent p-3 text-sm text-accent-foreground">
            {listening.length > 0 && (
              <p>
                <strong className="text-foreground">Listening (not searched): </strong>
                {listening.map((s) => `${s.label} · ${s.platform}`).join(", ")}. These
                arrive on their own, when somebody messages us or a signed
                webhook fires.
              </p>
            )}
            {imports.length > 0 && (
              <p className={listening.length > 0 ? "mt-1.5" : ""}>
                <strong className="text-foreground">Imports (not searched): </strong>
                {imports.map((s) => `${s.label} · ${s.platform}`).join(", ")}. These take
                an uploaded export, with an explicit statement that it was
                authorised.
              </p>
            )}
          </div>
        )}
        </div>
      </section>

      {/* ── Filters ───────────────────────────────────────────────────
          The same hand-built panel, for the same reason (ids kept). */}
      <section className="section-panel section-panel-brand" aria-labelledby="leadops-filters" data-section-tone="brand">
        <div className="mb-4 flex min-w-0 items-center gap-3">
          <span className="section-panel-icon" aria-hidden>
            <SlidersHorizontal className="h-5 w-5" />
          </span>
          <h2 id="leadops-filters" className="section-panel-title">
            Narrow the list
          </h2>
        </div>

        <div className="card space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">Platforms</span>
          {platforms.map((p) => {
            const on = filters.platforms.includes(p);
            return (
              <button
                key={p}
                type="button"
                aria-pressed={on}
                onClick={() => togglePlatform(p)}
                className={`min-h-[2.75rem] rounded-xl border px-3 text-sm transition ${
                  on
                    ? "border-primary/40 bg-accent font-semibold text-accent-foreground"
                    : "border-border bg-card hover:bg-muted"
                }`}
              >
                {p}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="label" htmlFor="leadops-persona">
              Persona
            </label>
            <select
              id="leadops-persona"
              className="input"
              value={filters.persona ?? ""}
              onChange={(e) => setParam("persona", e.target.value || null)}
            >
              <option value="">Anyone</option>
              {personas.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="min-w-[14rem] flex-1">
            <label className="label" htmlFor="leadops-q">
              Name or handle
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <input
                id="leadops-q"
                className="input pl-9"
                defaultValue={filters.q ?? ""}
                placeholder="Search the merged list"
                onKeyDown={(e) => {
                  if (e.key === "Enter") setParam("q", e.currentTarget.value.trim() || null);
                }}
              />
            </div>
          </div>
        </div>
        </div>
      </section>

      {/* ── The merged list ─────────────────────────────────────────── */}
      <SectionPanel tone="brand" icon={Users} title="People found">
        {board.leads.length === 0 ? (
          <div className="card p-8 text-center">
            <p className="font-semibold">Nothing matches.</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {pending ? "Loading…" : "Run a search, or widen the filters above."}
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {board.leads.map((lead) => (
              <LeadCard
                key={lead.id}
                lead={lead}
                open={openLead === lead.id}
                onToggle={() => setOpenLead(openLead === lead.id ? null : lead.id)}
              />
            ))}
          </ul>
        )}
      </SectionPanel>
    </div>
  );
}

/**
 * The three states of a queued run, and nothing in between.
 *
 * ⚠️  EVERY LINE BELOW IS DERIVED FROM A STORED VALUE. The only claim
 *     made without reading the row is "Queued", immediately after the
 *     POST that created it as queued — which is what the response said.
 *     "Running" requires `status === 'running'`, and counts are rendered
 *     only once the run is settled, because before that they are zeroes
 *     that mean "not yet" and read as "none".
 */
function RunProgress({
  watch,
  onCheckNow,
  manualBusy,
}: {
  watch: RunWatch;
  onCheckNow: () => void;
  manualBusy: boolean;
}) {
  if (watch.phase === "idle") return null;

  if (watch.phase === "error") {
    return (
      <p role="alert" className="text-sm font-medium text-destructive">
        {watch.message}
      </p>
    );
  }

  if (watch.phase === "submitted") {
    return (
      <p role="status" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <Clock className="h-4 w-4" aria-hidden />
        <span>
          Search queued — looking across {watch.sourceCount}{" "}
          {watch.sourceCount === 1 ? "source" : "sources"} for {watch.persona}s
          {watch.platforms.length > 0 ? ` on ${watch.platforms.join(", ")}` : ""}. Nothing
          has been fetched yet.
        </span>
      </p>
    );
  }

  if (watch.phase === "watching") {
    const queued = watch.run.status === "queued";
    return (
      <p role="status" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        {queued ? (
          <Clock className="h-4 w-4" aria-hidden />
        ) : (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        )}
        <span>
          {queued
            ? "Still queued — waiting for a worker to pick it up."
            : `Running…${watch.run.attempts > 1 ? ` (attempt ${watch.run.attempts})` : ""}`}
        </span>
      </p>
    );
  }

  if (watch.phase === "gave_up") {
    return (
      <p role="status" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        {/*
          It does NOT say the run failed. Nothing observed here would
          justify that — the budget simply ran out, which usually means the
          cron schedule has not fired yet.
        */}
        <span>
          Stopped checking. The search is still queued and will run on the next
          sweep —{" "}
          <Link href="/sales/sources" className="font-semibold text-primary underline">
            Lead sources
          </Link>{" "}
          lists every run and its progress.
        </span>
        <button type="button" onClick={onCheckNow} disabled={manualBusy} className="btn-ghost btn-sm gap-1.5">
          {manualBusy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          )}
          Check again
        </button>
      </p>
    );
  }

  const { run } = watch;
  const failed = run.status === "failed";
  const partial = run.status === "partial";
  const failedSources = run.sourceResults.filter((r) => r.status === "failed").length;
  const ofSources = run.sourceResults.length || run.sourceIds.length;
  // One entry per named source problem, de-duplicated: a source that
  // refused forty signals is one warning, not forty.
  const warnings = run.error
    ? [...new Set(run.error.split("; ").filter(Boolean))].length
    : 0;

  return (
    <p
      role="status"
      className={`flex flex-wrap items-center gap-2 text-sm ${
        failed ? "font-medium text-destructive" : "text-muted-foreground"
      }`}
    >
      {(failed || partial) && <TriangleAlert className="h-4 w-4" aria-hidden />}
      <span>
        {failed ? "Nothing could be searched. " : ""}
        {partial ? `${settledRunLabel("partial", failedSources, ofSources)}. ` : ""}
        {run.insertedCount} new · {run.mergedCount} matched existing leads ·{" "}
        {run.skippedCount} already known
        {warnings > 0
          ? ` · ${warnings} source ${warnings === 1 ? "warning" : "warnings"}`
          : ""}
      </span>
      {run.error && (
        <span className="w-full text-xs text-muted-foreground">{run.error}</span>
      )}
    </p>
  );
}

function LeadCard({
  lead,
  open,
  onToggle,
}: {
  lead: LeadBoardRow;
  open: boolean;
  onToggle: () => void;
}) {
  const name = lead.displayName ?? "Name not published";

  return (
    <li className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-bold">{name}</h3>
            {lead.suppressed ? (
              <span className="chip-urgent">
                <Ban className="mr-1 h-3.5 w-3.5" aria-hidden />
                Asked not to be contacted
              </span>
            ) : (
              <span className="chip">{lead.stage.replace(/_/g, " ")}</span>
            )}
            <span className="chip-brand">{lead.persona}</span>
          </div>

          {/*
            Every platform, on the row, because the merge is the feature.
            A reader has to be able to see at a glance that this one row
            is two accounts, or the deduplication is invisible work.
          */}
          <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
            <Layers className="h-4 w-4" aria-hidden />
            {lead.identities.length > 0
              ? lead.identities.map((i) => (
                  <span key={`${i.platform}-${i.handle ?? ""}`}>
                    {i.platform}
                    {i.handle ? ` · ${i.handle}` : ""}
                  </span>
                ))
              : lead.platforms.join(", ")}
          </p>

          {lead.interests.length > 0 && (
            <p className="mt-1 text-sm text-muted-foreground">
              Interested in {lead.interests.map((i) => i.domain.replace(/-/g, " ")).join(", ")}
            </p>
          )}

          {/*
            ⚠️  WHAT WE HOLD, NOT THE VALUE ITSELF. The board shows that
                a phone number exists and on what basis; the number is on
                the detail screen, which somebody has to deliberately open.
          */}
          <p className="mt-1 text-xs text-muted-foreground">
            {lead.contactRoutes.length > 0
              ? `Reachable by ${lead.contactRoutes
                  .map((c) => `${c.kind} (${c.consentBasis.replace(/_/g, " ")})`)
                  .join(", ")}`
              : "No contact route we are allowed to use."}
          </p>

          {/*
            The honest edge of the dedupe, said where it matters. Without
            a shared email or phone there may be a second record for the
            same person and we cannot know.
          */}
          {!lead.hasStrongIdentifier && (
            <p className="mt-1 text-xs text-muted-foreground">
              No shared email or phone on file, so a second record for the
              same person would not be detected.
            </p>
          )}
        </div>

        <div className="text-right">
          <p className="eyebrow">Priority score</p>
          <p className="amount text-2xl">{lead.score}</p>
          <p className="text-xs text-muted-foreground">out of 100 · {lead.band}</p>
          <button
            type="button"
            className="btn-ghost btn-sm mt-2"
            aria-expanded={open}
            onClick={onToggle}
          >
            {open ? "Hide why" : "Why this score"}
          </button>
        </div>
      </div>

      {open && (
        <div className="mt-4 border-t border-border pt-4">
          <ScoreBreakdown reasons={lead.reasons} suppressed={lead.suppressed} />
          <p className="mt-3 text-xs text-muted-foreground">
            Retained as {lead.retentionBasis.replace(/_/g, " ")}
            {/* Through `<SessionTime>` in India time, as the lead page does. */}
            {lead.retentionUntil
              ? <> until <SessionTime utc={lead.retentionUntil} canonicalTz="Asia/Kolkata" /></>
              : ""}
            . {lead.activityCount} observation{lead.activityCount === 1 ? "" : "s"},{" "}
            {lead.outreachCount} outreach record{lead.outreachCount === 1 ? "" : "s"}.
          </p>
          <Link
            href={`/sales/${lead.id}`}
            className="btn-ghost btn-sm mt-3 inline-flex"
          >
            Open full record
          </Link>
        </div>
      )}
    </li>
  );
}
