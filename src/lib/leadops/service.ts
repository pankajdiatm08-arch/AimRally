/**
 * ═══════════════════════════════════════════════════════════════════════
 *  INGESTION — ONE RUN, SEVERAL PLATFORMS, ONE MERGED LIST
 * ═══════════════════════════════════════════════════════════════════════
 *  The operator picks sources and a persona; this walks them, normalises
 *  whatever each connector returned, and hands every signal to
 *  `leadops_ingest_signal`, which is where the deduplication actually
 *  happens.
 *
 *  ⚠️  A PULLED RUN NO LONGER HAPPENS IN A REQUEST HANDLER (218).
 *
 *      `POST /api/sales/runs` used to call this inline, fanning out to up
 *      to twelve external APIs while a browser waited. It was bounded by
 *      a schema cap and a per-source kill switch, which made it survivable
 *      rather than correct: an inline fan-out that works in QA is
 *      discovered in production under a timeout, with the run row stuck
 *      at `running` and nothing to resume it.
 *
 *      So the request now calls `leadops_enqueue_run` and returns, and
 *      `POST /api/cron/sales-runs` claims queued runs and executes them
 *      here. `executeRun` is the worker's entry point; `runSources` is
 *      gone, because leaving a function that starts AND runs a search
 *      would leave the inline path one import away.
 *
 *      The PUSH paths are unchanged and deliberately still synchronous:
 *      an authorised import and a signed webhook arrive holding their
 *      signals and call nobody, so there is nothing to move off the
 *      request path. See `ingestPushedSignals`.
 *
 *  ⚠️  THE DEDUPE IS NOT HERE, AND MUST NOT MOVE HERE.
 *
 *      Collapsing two platform accounts into one human is a UNIQUE index
 *      on `crm_leads.dedupe_key` plus a UNIQUE on
 *      `lead_identities.identity_key`. Doing it in TypeScript instead
 *      would mean two concurrent runs could each decide a person is new,
 *      and the mock — which enforces no constraints — would report a
 *      clean pass while real Postgres forked the record.
 *
 *      What this layer does is order the work and count what happened.
 *
 *  ⚠️  SCORING RUNS AFTER INGEST, NOT DURING. The score needs the
 *      repeat-activity count, which is only true once the activity row
 *      exists, and the suppression flag, which the RPC returns. Scoring
 *      a signal before writing it produced an off-by-one on every
 *      first-ever signal in the reference implementation.
 */
import type { DataStore } from "@/lib/db";
import { detectLanguage } from "@/lib/demandSignals/language";
import { compileVocabulary, EMPTY_RAW_VOCABULARY, type Vocabulary } from "@/lib/demandSignals/vocabularyModel";
import {
  accountIdentityKey,
  contactRouteStrength,
  daysSince,
  detectInterests,
  explicitIntent,
  keepOnlyAccountedContacts,
  signalKey,
  sourceConfidence,
} from "./normalise";
import { pullConnector } from "./registry";
import { settleRunStatus } from "./runStatus";
import { scoreLead } from "./scoring";
import { classifySourceFailure, sourceFailureAction, type SourceFailureKind } from "./sourceHealth";
import type { LeadPersona, LeadSourceConfig, RawSignal } from "./types";

/** How one source did in one run (243). Never carries a credential. */
export type SourceResultEntry = {
  sourceId: string;
  label: string;
  status: "success" | "failed" | "skipped";
  found: number;
  inserted: number;
  known: number;
  refused: number;
  error?: string;
  kind?: SourceFailureKind;
  action?: string;
};

/**
 * The languages a source's classes are taught in, as its operator declared
 * them in `config.languages` (e.g. ["hi", "en"]). Empty when undeclared,
 * and then language plays no part in the score.
 */
export function declaredLanguages(source: Pick<LeadSourceConfig, "config">): string[] {
  const raw = source.config.languages;
  return Array.isArray(raw) ? raw.map((x) => String(x).trim()).filter(Boolean) : [];
}

/**
 * 1 when the text is in a language the source's classes are taught in, 0
 * when it is not, and null when that cannot be said — nothing declared, or
 * the language of the text is unknown. Romanised Hindi counts as Hindi.
 */
export function languageFit(detected: string | null | undefined, declared: string[]): number | null {
  if (!declared.length || !detected || detected === "und" || detected === "unknown") return null;
  const norm = (l: string) => l.toLowerCase().replace(/-latn$/, "");
  return declared.map(norm).includes(norm(detected)) ? 1 : 0;
}

/**
 * A language detector for this run, or null when no source declares a
 * language (the common case, and then nothing is loaded). The vocabulary is
 * data (235); unreadable, the detector still names every script.
 */
async function languageDetectorFor(
  store: DataStore,
  sources: LeadSourceConfig[]
): Promise<((text: string) => string) | null> {
  if (!sources.some((s) => declaredLanguages(s).length > 0)) return null;
  let vocab: Vocabulary;
  try {
    vocab = compileVocabulary(await store.demandSignals.vocabulary());
  } catch {
    vocab = compileVocabulary(EMPTY_RAW_VOCABULARY, { degraded: true });
  }
  return (text) => detectLanguage(text, vocab).language;
}

export type RunOutcome = {
  runId: string;
  platforms: string[];
  targetPersona: LeadPersona;
  inserted: number;
  skipped: number;
  /** How many signals landed on a human we already had. */
  merged: number;
  /**
   * Signals the database REFUSED, as distinct from signals it accepted and
   * already knew about.
   *
   * ⚠️  THE DISTINCTION IS WHAT MAKES A RUN'S STATUS HONEST, AND ITS
   *     ABSENCE WAS A REAL DEFECT. `skipped` counts both, so
   *     `inserted === 0 && skipped > 0` is the perfectly healthy shape of
   *     a re-run that learned nothing new — and it is also the shape of a
   *     run where every single signal was rejected. Without a separate
   *     count the two are indistinguishable and the second was reported
   *     as `success`. See the status rule in `executeRun`.
   */
  refused: number;
  /** Per-source failures. A run does not abandon nine sources because one 429s. */
  failures: Array<{ sourceId: string; label: string; message: string }>;
  /** How each source did (243). */
  sourceResults: SourceResultEntry[];
  status: "success" | "partial" | "failed";
};

/**
 * Turn one signal into the arguments `leadops_ingest_signal` wants, then
 * score the lead it landed on.
 */
async function ingestOne(
  store: DataStore,
  source: LeadSourceConfig,
  runId: string,
  targetPersona: LeadPersona,
  signal: RawSignal,
  languageOf: ((text: string) => string) | null = null
): Promise<{ inserted: boolean; merged: boolean }> {
  const contacts = keepOnlyAccountedContacts(signal.contacts);
  const interests = detectInterests(signal.text);

  const result = await store.leadops.ingestSignal({
    runId,
    sourceId: source.id,
    signalKey: signalKey(signal.platform, signal.externalId),
    identityKey: accountIdentityKey(signal.platform, signal.accountId),
    observedAt: signal.observedAt,
    text: signal.text,
    displayName: signal.displayName ?? null,
    handle: signal.handle ?? null,
    profileUrl: signal.profileUrl ?? null,
    sourceUrl: signal.url ?? null,
    // Null lets the RUN's persona win inside the RPC. Sending the
    // source hint here would override the thing the operator just chose.
    persona: targetPersona === "unknown" ? null : targetPersona,
    contacts,
    interests,
    metadata: signal.metadata ?? {},
  });

  // A signal we already had changes nothing about the lead, so there is
  // nothing to re-score. Re-scoring anyway would rewrite `scored_at` on
  // every sweep and make "when did we last learn something" meaningless.
  if (!result.inserted) return { inserted: false, merged: result.mergedAcrossPlatforms };

  const detail = await store.leadops.detail(result.leadId);
  const recentCount = detail.activities.filter(
    (a) => daysSince(a.observedAt) <= 30
  ).length;

  const score = scoreLead({
    recencyDays: daysSince(signal.observedAt),
    explicitIntent: explicitIntent(signal.text),
    // Four signals in a month is "engaged"; more does not mean more.
    repeatActivity: Math.min(1, recentCount / 4),
    domainMatch: interests[0]?.confidence ?? 0.2,
    contactRoute: contactRouteStrength(contacts),
    sourceConfidence: sourceConfidence(source.authMode),
    priorEngagement: detail.lead.score > 0 ? 0 : 0,
    languageFit: languageOf ? languageFit(languageOf(signal.text), declaredLanguages(source)) : null,
    suppressed: detail.lead.suppressed,
  });

  await store.leadops.applyScore({
    leadId: result.leadId,
    score: score.score,
    band: score.band,
    modelVersion: score.modelVersion,
    reasons: score.components,
  });

  return { inserted: true, merged: result.mergedAcrossPlatforms };
}

/** What the worker was handed by `leadops_claim_runs`. */
export type ClaimedRun = {
  runId: string;
  sourceIds: string[];
  targetPersona: string;
  attempts: number;
  requestedByLabel: string | null;
};

/**
 * Turn the ids stored on a run back into connector configs.
 *
 * ⚠️  THE SOURCE LIST IS RE-READ AT EXECUTION, NOT CARRIED ON THE RUN.
 *
 *     A run can sit in the queue for a sweep interval, and the most
 *     likely thing to happen in that window is somebody switching a
 *     misbehaving source OFF — which is the whole purpose of
 *     `lead_sources.enabled`. Snapshotting the configs at enqueue time
 *     would mean the kill switch did not apply to work already queued,
 *     which is precisely the work it needs to stop.
 */
async function resolveSources(
  store: DataStore,
  sourceIds: string[]
): Promise<{
  configs: LeadSourceConfig[];
  failures: RunOutcome["failures"];
  /**
   * Source-level failures only, keyed by id. Kept separate from
   * `failures` because that list also collects per-SIGNAL refusals, and
   * counting one bad row as a failed source is what used to mark a
   * single-source run `failed` having ingested ninety-nine leads.
   */
  failedSources: Set<string>;
  /** Entries for sources that never reached a connector (243). */
  results: SourceResultEntry[];
}> {
  const { sources } = await store.leadops.sources();
  const byId = new Map(sources.map((s) => [s.id, s]));
  const configs: LeadSourceConfig[] = [];
  const failures: RunOutcome["failures"] = [];
  const failedSources = new Set<string>();
  const results: SourceResultEntry[] = [];
  const empty = { found: 0, inserted: 0, known: 0, refused: 0 };

  for (const id of sourceIds) {
    const found = byId.get(id);
    if (!found) {
      failedSources.add(id);
      failures.push({
        sourceId: id,
        label: id,
        message: "that source no longer exists",
      });
      results.push({
        sourceId: id, label: id, status: "failed", ...empty,
        error: "that source no longer exists", kind: "configuration",
        action: "This source was deleted after the search was queued. Run the search again without it.",
      });
      continue;
    }
    if (!found.enabled) {
      failedSources.add(id);
      failures.push({
        sourceId: id,
        label: found.label,
        message: "switched off before this run reached a worker",
      });
      // Skipped, not failed: switching a source off is a decision, not a
      // fault, so its own health is left as it was. The RUN still counts
      // it as not delivered.
      results.push({
        sourceId: id, label: found.label, status: "skipped", ...empty,
        error: "switched off before this run reached a worker",
      });
      continue;
    }
    configs.push({
      id: found.id,
      platform: found.platform as LeadSourceConfig["platform"],
      connector: found.connector as LeadSourceConfig["connector"],
      authMode: found.authMode as LeadSourceConfig["authMode"],
      label: found.label,
      personaHint: found.personaHint as LeadPersona,
      enabled: found.enabled,
      config: found.config,
      secretRef: null,
      cursorToken: found.cursorToken,
    });
  }

  return { configs, failures, failedSources, results };
}

/**
 * Execute one CLAIMED run: pull every source, ingest what came back, and
 * settle the run.
 *
 * ⚠️  A FAILING SOURCE IS RECORDED, NOT FATAL. Nine platforms and one
 *     rate-limited API should produce nine platforms' worth of leads and
 *     a named failure, not nothing.
 *
 * ⚠️  THE STATUS RULE, WHICH TAKES TWO FORMS BECAUSE ONE WAS NOT ENOUGH.
 *
 *     A run is `failed` when either is true:
 *
 *       · EVERY SOURCE IT ASKED FOR FAILED — the pull threw, the source
 *         was deleted, or it was switched off after the run was queued.
 *         The denominator is what the run ASKED for, not what resolved: a
 *         run whose every source went away has no configs at all, and
 *         reporting that as a success is the worst of the three answers.
 *
 *       · EVERY SIGNAL IT ATTEMPTED WAS REFUSED. A source can pull
 *         perfectly and have the database reject all hundred rows it
 *         returned, and before this that was reported as `success`
 *         whenever a second source happened not to fail. Reported as a
 *         bug by an external re-audit, and the fix needed a separate
 *         refusal count — because `skipped` also counts signals we
 *         accepted and already knew, which is the normal shape of a
 *         re-run and must stay a success.
 *
 *     Otherwise it is `partial` when ANY source failed (243 · the owner's
 *     case S3 #123), and `success` only when every source worked. Partial
 *     is still not failed — the rule above stands — and each source's own
 *     result rides on the run (`sourceResults`), so the console can say
 *     which one and what to do about it.
 *
 * ⚠️  A SIGNAL REFUSAL IS NOT A SOURCE FAILURE, AND CONFLATING THEM WAS
 *     THE OTHER HALF OF THE BUG. One malformed row out of a hundred used
 *     to mark its source "failed", so a single-source run went `failed`
 *     having ingested ninety-nine leads. The two counters are separate
 *     now: `failedSources` decides the first rule, `refused` the second,
 *     and both appear in the error text either way so nothing is hidden.
 */
export async function executeRun(
  store: DataStore,
  run: ClaimedRun,
  workerLabel: string
): Promise<RunOutcome> {
  const requested = [...new Set(run.sourceIds)];
  const targetPersona = run.targetPersona as LeadPersona;
  const { configs, failures, failedSources, results } = await resolveSources(store, requested);
  const languageOf = await languageDetectorFor(store, configs);

  let inserted = 0;
  let skipped = 0;
  let merged = 0;
  let attempted = 0;
  let refused = 0;
  const cursors: Record<string, string> = {};
  const platforms = [...new Set(configs.map((c) => c.platform))];

  for (const source of configs) {
    // How THIS source did, kept apart from every other (243 · S3 #48).
    const entry: SourceResultEntry = {
      sourceId: source.id, label: source.label, status: "success",
      found: 0, inserted: 0, known: 0, refused: 0,
    };
    results.push(entry);
    const connector = pullConnector(source.connector);
    if (!connector) {
      entry.status = "skipped";
      entry.error = "receives by push only, so a search has nothing to fetch";
      /**
       * An inbound-only source in a pull run — nothing to fetch.
       *
       * ⚠️  NOT AN ERROR HERE, BUT NOT SELECTABLE EITHER ANY MORE. A
       *     Telegram bot is legitimately part of a saved selection, so
       *     skipping it is right. What was wrong was the console OFFERING
       *     it in "search several platforms at once": picking WhatsApp
       *     inbound and pressing search produced `success / 0 leads`
       *     having searched nothing. `/sales` now groups sources by what
       *     they can actually do, so this branch is a safety net rather
       *     than a routine path.
       */
      continue;
    }

    try {
      const pulled = await connector.pull(source, source.cursorToken);
      entry.found = pulled.signals.length;
      for (const signal of pulled.signals) {
        attempted += 1;
        try {
          const r = await ingestOne(store, source, run.runId, targetPersona, signal, languageOf);
          if (r.inserted) {
            inserted += 1;
            entry.inserted += 1;
          } else {
            skipped += 1;
            entry.known += 1;
          }
          if (r.merged) merged += 1;
        } catch (e) {
          // One malformed signal does not end a page of a hundred, and
          // does not condemn its source either.
          skipped += 1;
          refused += 1;
          entry.refused += 1;
          failures.push({
            sourceId: source.id,
            label: source.label,
            message: e instanceof Error ? e.message : "signal refused",
          });
        }
      }
      if (pulled.nextCursor) cursors[source.id] = pulled.nextCursor;
      // A source whose EVERY signal was refused delivered nothing usable,
      // and saying "success" for it is the same lie one level down.
      if (entry.found > 0 && entry.refused === entry.found) {
        failedSources.add(source.id);
        entry.status = "failed";
        entry.kind = "refused";
        entry.error = `every one of the ${entry.found} signal(s) it returned was refused`;
        entry.action = sourceFailureAction(source.connector, "refused");
      }
    } catch (e) {
      failedSources.add(source.id);
      const message = e instanceof Error ? e.message : "source failed";
      const kind = classifySourceFailure(e);
      entry.status = "failed";
      entry.kind = kind;
      entry.error = message;
      entry.action = sourceFailureAction(source.connector, kind);
      failures.push({ sourceId: source.id, label: source.label, message });
    }
  }

  const status = settleRunStatus({
    requested: requested.length,
    failedSources: failedSources.size,
    attempted,
    refused,
  });

  await store.leadops.finishRun({
    runId: run.runId,
    status,
    inserted,
    skipped,
    merged,
    error: failures.length
      ? failures.map((f) => `${f.label}: ${f.message}`).join("; ").slice(0, 2000)
      : null,
    cursors,
    // The WORKER, not the operator. Who asked is on the run row and is
    // copied into this audit row's metadata by `leadops_finish_run`; the
    // two are different actors and the log should not merge them.
    actorLabel: workerLabel,
    sourceResults: results,
  });

  return {
    runId: run.runId,
    platforms,
    targetPersona,
    inserted,
    skipped,
    merged,
    refused,
    failures,
    sourceResults: results,
    status,
  };
}

/**
 * The cron rail's entry point: claim a batch of queued runs and execute
 * them.
 *
 * ⚠️  ONE RUN THROWING MUST NOT ABANDON THE BATCH. `executeRun` already
 *     absorbs per-source and per-signal failures, so a throw reaching
 *     here means something structural — a repository refusal, a database
 *     error. That run is settled as `failed` with the message attached,
 *     and the sweep carries on. A worker that stops at the first bad run
 *     leaves the rest queued until somebody notices.
 *
 * ⚠️  IF SETTLING IT ALSO FAILS, LEAVE IT ALONE. The run stays `running`
 *     with its `claimed_at` set, so the fifteen-minute staleness rule in
 *     `leadops_claim_runs` re-claims it on a later sweep — up to the
 *     five-attempt cap, after which it is marked failed rather than
 *     retried forever. Swallowing the error here and reporting a clean
 *     sweep is what would actually lose the run.
 */
export async function sweepQueuedRuns(
  store: DataStore,
  workerLabel: string,
  limit = 5
): Promise<{
  claimed: number;
  runs: RunOutcome[];
  failed: Array<{ runId: string; message: string }>;
}> {
  const { runs: claimed } = await store.leadops.claimRuns(limit);
  const outcomes: RunOutcome[] = [];
  const failed: Array<{ runId: string; message: string }> = [];

  for (const run of claimed) {
    try {
      outcomes.push(await executeRun(store, run, workerLabel));
    } catch (e) {
      const message = e instanceof Error ? e.message : "run failed";
      failed.push({ runId: run.runId, message });
      console.error("[leadops] run failed outright", run.runId, e);
      try {
        await store.leadops.finishRun({
          runId: run.runId,
          status: "failed",
          inserted: 0,
          skipped: 0,
          merged: 0,
          error: message.slice(0, 2000),
          actorLabel: workerLabel,
        });
      } catch (settleError) {
        console.error("[leadops] could not settle a failed run", run.runId, settleError);
      }
    }
  }

  return { claimed: claimed.length, runs: outcomes, failed };
}

/**
 * Ingest signals that arrived by push (a webhook, or an authorised
 * import). Same path, no connector, and a run of its own so the audit
 * trail looks identical to a pulled one.
 *
 * ⚠️  IT CARRIES THE SAME STATUS RULE AS `executeRun`, AND IT HAD THE
 *     SAME DEFECT. This function hard-coded `status: 'success'`, so an
 *     import whose every row the database refused answered 200 with a
 *     successful-looking run. Only the external re-audit's pulled-run
 *     example was reported, but the push path is the one where a human
 *     just uploaded a file and will believe the result.
 */
export async function ingestPushedSignals(
  store: DataStore,
  source: LeadSourceConfig,
  targetPersona: LeadPersona,
  signals: RawSignal[],
  reason: string,
  /**
   * The gate-verified operator for an authorised import, and NULL for an
   * inbound webhook — where there genuinely is no human, only a verified
   * signature. Required rather than defaulted so the webhook route has to
   * state the null deliberately.
   */
  actorLabel: string | null
): Promise<RunOutcome> {
  const started = await store.leadops.startRun({
    sourceIds: [source.id],
    targetPersona,
    reason,
    actorLabel,
  });

  let inserted = 0;
  let skipped = 0;
  let merged = 0;
  let refused = 0;
  const failures: RunOutcome["failures"] = [];
  const entry: SourceResultEntry = {
    sourceId: source.id, label: source.label, status: "success",
    found: signals.length, inserted: 0, known: 0, refused: 0,
  };
  const languageOf = await languageDetectorFor(store, [source]);

  for (const signal of signals) {
    try {
      const r = await ingestOne(store, source, started.runId, targetPersona, signal, languageOf);
      if (r.inserted) {
        inserted += 1;
        entry.inserted += 1;
      } else {
        skipped += 1;
        entry.known += 1;
      }
      if (r.merged) merged += 1;
    } catch (e) {
      skipped += 1;
      refused += 1;
      entry.refused += 1;
      failures.push({
        sourceId: source.id,
        label: source.label,
        message: e instanceof Error ? e.message : "signal refused",
      });
    }
  }

  // Every row refused is not a success, however many rows there were.
  // `refused` rather than `skipped`, because an import of rows we already
  // hold legitimately inserts nothing and IS a success.
  if (signals.length > 0 && refused === signals.length) {
    entry.status = "failed";
    entry.kind = "refused";
    entry.error = `every one of the ${signals.length} row(s) was refused`;
    entry.action = sourceFailureAction(source.connector, "refused");
  }
  const status = settleRunStatus({
    requested: 1,
    failedSources: entry.status === "failed" ? 1 : 0,
    attempted: signals.length,
    refused,
  });

  await store.leadops.finishRun({
    runId: started.runId,
    status,
    inserted,
    skipped,
    merged,
    error: failures.length ? failures.map((f) => f.message).join("; ").slice(0, 2000) : null,
    actorLabel,
    sourceResults: [entry],
  });

  return {
    runId: started.runId,
    platforms: started.platforms,
    targetPersona,
    inserted,
    skipped,
    merged,
    refused,
    failures,
    sourceResults: [entry],
    status,
  };
}
