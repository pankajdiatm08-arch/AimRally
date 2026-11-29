/**
 * ═══════════════════════════════════════════════════════════════════════
 *  LEADOPS (215)
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  EVERY WRITE IS AN RPC. THERE IS NO `.insert()` OR `.update()` HERE.
 *
 *      The nine LeadOps tables have exactly one policy each and it is
 *      `for select`. 184's header records what that means in practice: a
 *      direct `.update()` against a table with no UPDATE policy does not
 *      error — it matches zero rows, affects zero rows, and returns
 *      success, which is how `gateway_order_id` stayed NULL on every
 *      order until 182.
 *
 *      So authority lives in the security-definer functions, which are
 *      also the only place the caller check and the audit row happen. A
 *      contributor reaching for a broad write policy "to simplify the
 *      repository" is removing both.
 *
 *  ⚠️  EVERY CALLER MUST BE `serviceStore()`, NOT `store()`.
 *
 *      217 leaves the nine LeadOps tables with RLS enabled and NO
 *      POLICY, and revokes EXECUTE on all fourteen functions from
 *      `authenticated`. A request-scoped client therefore reads zero
 *      rows and cannot call anything, whoever is signed in. That is the
 *      intended state: authorisation for LeadOps is the `/sales`
 *      credential, checked in Next before this repository is reached.
 *
 *  ⚠️  READS GO THROUGH A PROJECTION TOO. `leadops_lead_board` returns a
 *      shaped jsonb rather than the tables, so the console never sees a
 *      raw `lead_contacts.value` it did not ask for — the board shows
 *      that a phone number EXISTS and on what basis, and the number
 *      itself appears only on the detail screen somebody deliberately
 *      opened. RLS cannot restrict columns, which is the same reason 012
 *      built `get_public_mentor` instead of widening a policy.
 *
 *  ⚠️  EVERY WRITE TAKES `actorLabel`, AND OMITTING IT IS A REAL DEFECT
 *      THE COMPILER CANNOT CATCH (218).
 *
 *      `p_actor_label` has a database default of NULL so the inbound
 *      webhooks — which have no operator — do not have to lie about one.
 *      The cost is that a route which forgets to pass `salesGate()`'s
 *      `operator` still succeeds and writes an unattributed audit row,
 *      which is the exact defect 218 closed. It is typed as REQUIRED on
 *      every method here so the omission is at least a type error one
 *      level up; the two callers that genuinely have no operator pass an
 *      explicit null and say why.
 */
import type {
  LeadBoard,
  LeadBoardRow,
  LeadDetail,
  LeadIdentity,
  LeadRunRow,
  LeadRunSourceResult,
  LeadScoreReason,
  LeadSourceBoard,
  LeadSourceRow,
} from "../types";
import { assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

// ── Narrowing the projection without `any` ────────────────────────────
// The RPCs return jsonb. Rule 5 puts contact data inside the no-`any`
// boundary, so the shape is walked rather than asserted.

function rec(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}
function list(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function s(v: unknown): string {
  return typeof v === "string" ? v : "";
}
function sOrNull(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null;
}
function n(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const parsed = Number(v);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}
function b(v: unknown): boolean {
  return v === true;
}
function strings(v: unknown): string[] {
  return list(v).filter((x): x is string => typeof x === "string");
}

function toReasons(v: unknown): LeadScoreReason[] {
  return list(v).map((raw) => {
    const r = rec(raw);
    return {
      key: s(r.key),
      label: s(r.label),
      value: n(r.value),
      weight: n(r.weight),
      contribution: n(r.contribution),
      detail: s(r.detail),
    };
  });
}

function toIdentities(v: unknown): LeadIdentity[] {
  return list(v).map((raw) => {
    const r = rec(raw);
    return {
      platform: s(r.platform),
      handle: sOrNull(r.handle ?? r.profileUrl),
      profileUrl: sOrNull(r.profileUrl ?? r.profile_url),
    };
  });
}

function toBoardRow(raw: unknown): LeadBoardRow {
  const r = rec(raw);
  return {
    id: s(r.id),
    displayName: sOrNull(r.display_name),
    platforms: strings(r.platforms),
    identities: toIdentities(r.identities),
    persona: s(r.persona),
    stage: s(r.stage),
    ownerUserId: sOrNull(r.owner_user_id),
    ownerName: sOrNull(r.owner_name),
    suppressed: b(r.suppressed),
    suppressionReason: sOrNull(r.suppression_reason),
    hasStrongIdentifier: b(r.has_strong_identifier),
    retentionBasis: s(r.retention_basis),
    retentionUntil: sOrNull(r.retention_until),
    lastContactedAt: sOrNull(r.last_contacted_at),
    firstSeenAt: s(r.first_seen_at),
    lastSeenAt: s(r.last_seen_at),
    score: n(r.score),
    band: s(r.band) || "low",
    reasons: toReasons(r.reasons),
    modelVersion: sOrNull(r.model_version),
    scoredAt: sOrNull(r.scored_at),
    activityCount: n(r.activity_count),
    outreachCount: n(r.outreach_count),
    lastActivityAt: sOrNull(r.last_activity_at),
    interests: list(r.interests).map((x) => {
      const i = rec(x);
      return { domain: s(i.domain), confidence: n(i.confidence) };
    }),
    contactRoutes: list(r.contact_routes).map((x) => {
      const c = rec(x);
      return { kind: s(c.kind), consentBasis: s(c.consentBasis ?? c.consent_basis) };
    }),
  };
}

function toSourceResult(raw: unknown): LeadRunSourceResult {
  const r = rec(raw);
  const status = s(r.status);
  return {
    sourceId: s(r.sourceId),
    label: s(r.label),
    status: status === "failed" || status === "skipped" ? status : "success",
    found: n(r.found),
    inserted: n(r.inserted),
    known: n(r.known),
    refused: n(r.refused),
    error: sOrNull(r.error),
    kind: sOrNull(r.kind),
    action: sOrNull(r.action),
  };
}

function toRun(raw: unknown): LeadRunRow {
  const r = rec(raw);
  return {
    sourceResults: list(r.source_results).map(toSourceResult),
    id: s(r.id),
    sourceIds: strings(r.source_ids),
    platforms: strings(r.platforms),
    targetPersona: s(r.target_persona),
    startedAt: s(r.started_at),
    claimedAt: sOrNull(r.claimed_at),
    finishedAt: sOrNull(r.finished_at),
    status: s(r.status),
    attempts: n(r.attempts),
    requestedByLabel: sOrNull(r.requested_by_label),
    insertedCount: n(r.inserted_count),
    skippedCount: n(r.skipped_count),
    mergedCount: n(r.merged_count),
    error: sOrNull(r.error),
  };
}

export function leadOpsRepo(client: ClientGetter) {
  // ── Reads ───────────────────────────────────────────────────────────

  async function board(filters: {
    stage?: string | null;
    persona?: string | null;
    platforms?: string[] | null;
    query?: string | null;
    limit?: number;
  }): Promise<LeadBoard> {
    const sb = await client();
    const { data, error } = await sb.rpc("leadops_lead_board", {
      p_stage: filters.stage ?? null,
      p_persona: filters.persona ?? null,
      // An empty array means "no platform filter", not "match nothing".
      // Sending `[]` would make an unticked filter row silently hide
      // every lead, which reads as an empty database.
      p_platforms: filters.platforms?.length ? filters.platforms : null,
      p_query: filters.query ?? null,
      p_limit: filters.limit ?? 50,
    });
    assertOk(error);

    const payload = rec(data);
    return {
      leads: list(payload.leads).map(toBoardRow),
      counts: Object.fromEntries(
        Object.entries(rec(payload.counts)).map(([k, v]) => [k, n(v)])
      ),
    };
  }

  async function detail(leadId: string): Promise<LeadDetail> {
    const sb = await client();
    const { data, error } = await sb.rpc("leadops_lead_detail", { p_lead_id: leadId });
    assertOk(error);

    const payload = rec(data);
    const lead = toBoardRow({
      ...rec(payload.lead),
      identities: payload.identities,
      // The detail projection returns the score as its own object; the
      // board row shape wants it flattened.
      score: rec(payload.score).score,
      band: rec(payload.score).band,
      reasons: rec(payload.score).reasons,
      model_version: rec(payload.score).model_version,
      scored_at: rec(payload.score).scored_at,
    });

    return {
      lead,
      identities: toIdentities(payload.identities),
      interests: list(payload.interests).map((x) => {
        const i = rec(x);
        return {
          domain: s(i.domain),
          confidence: n(i.confidence),
          evidence: strings(i.evidence),
        };
      }),
      contacts: list(payload.contacts).map((x) => {
        const c = rec(x);
        return {
          kind: s(c.kind),
          value: s(c.value),
          consentBasis: s(c.consent_basis),
          sourceUrl: sOrNull(c.source_url),
          lastUsedAt: sOrNull(c.last_used_at),
          createdAt: s(c.created_at),
        };
      }),
      activities: list(payload.activities).map((x) => {
        const a = rec(x);
        return {
          id: s(a.id),
          platform: s(a.platform),
          observedAt: s(a.observed_at),
          textExcerpt: s(a.text_excerpt),
          sourceUrl: sOrNull(a.source_url),
        };
      }),
      outreach: list(payload.outreach).map((x) => {
        const o = rec(x);
        return {
          id: s(o.id),
          channel: s(o.channel),
          direction: s(o.direction),
          outcome: s(o.outcome),
          startedAt: s(o.started_at),
          notes: sOrNull(o.notes),
          nextActionAt: sOrNull(o.next_action_at),
          // The URL itself never leaves the database for a list view.
          // Whether a recording EXISTS is what the console needs.
          hasRecording: sOrNull(o.recording_url) !== null,
        };
      }),
    };
  }

  /**
   * One run, by id, so a console can report its progress honestly.
   *
   * ⚠️  IT READS THE SOURCE BOARD RATHER THAN ADDING AN RPC, AND THAT IS
   *     A DELIBERATE TRADE. `leadops_source_board` already returns the
   *     last twenty runs, which is where a just-queued run always is.
   *     Adding a `leadops_run_detail` function would mean a migration, a
   *     grant, a mock mirror and a probe for a read that is already
   *     available — and `/sales` is a console used by a handful of
   *     people, polled at most five times after a click.
   *
   *     Null rather than a throw when it is not in the window: a run that
   *     has aged out of the last twenty is not an error, and the caller's
   *     honest answer is "cannot tell you any more" rather than a 500.
   */
  async function runById(runId: string): Promise<LeadRunRow | null> {
    const { runs } = await sources();
    return runs.find((r) => r.id === runId) ?? null;
  }

  async function sources(): Promise<LeadSourceBoard> {
    const sb = await client();
    const { data, error } = await sb.rpc("leadops_source_board", {});
    assertOk(error);

    const payload = rec(data);
    return {
      sources: list(payload.sources).map((raw): LeadSourceRow => {
        const r = rec(raw);
        return {
          id: s(r.id),
          platform: s(r.platform),
          connector: s(r.connector),
          authMode: s(r.authMode),
          label: s(r.label),
          personaHint: s(r.personaHint),
          enabled: b(r.enabled),
          authorisationNote: s(r.authorisationNote),
          retentionDays: n(r.retentionDays),
          config: rec(r.config),
          cursorToken: sOrNull(r.cursorToken),
          lastRunAt: sOrNull(r.lastRunAt),
          lastSuccessAt: sOrNull(r.lastSuccessAt),
          lastError: sOrNull(r.lastError),
          lastStatus: r.lastStatus === "success" || r.lastStatus === "failed" ? r.lastStatus : null,
          lastFailureKind: sOrNull(r.lastFailureKind),
          signalCount: n(r.signalCount),
        };
      }),
      runs: list(payload.runs).map(toRun),
    };
  }

  // ── Writes ──────────────────────────────────────────────────────────

  async function upsertSource(input: {
    sourceId?: string | null;
    platform: string;
    connector: string;
    authMode: string;
    label: string;
    personaHint: string;
    authorisationNote: string;
    /**
     * ⚠️  OMITTING THIS MEANS "DO NOT CHANGE". IT USED TO MEAN "ERASE".
     *
     *     This line read `p_config: input.config ?? {}`, so a caller that
     *     did not mention `config` replaced the connector's arguments
     *     with an empty object. `PATCH /api/sales/sources` — the kill
     *     switch — is exactly such a caller, so switching a source off
     *     and on again destroyed its `{ query: … }` or `{ videoId: … }`,
     *     and the next run failed with "no query configured" while
     *     nothing anywhere said the configuration had been deleted.
     *     Reported by an external re-audit; confirmed by reading this
     *     line against the route.
     *
     *     Same shape as the `.update()` that matched zero rows and left
     *     `gateway_order_id` NULL until 182: a write that looks like it
     *     worked and quietly loses data.
     *
     *     `leadops_upsert_source` already had the right semantics —
     *     `config = coalesce(p_config, s.config)` on the update branch —
     *     so NULL has always meant "leave it alone". This layer was
     *     throwing that away. The distinction is now explicit and
     *     documented in the database too (migration 220):
     *
     *       · `undefined` / `null` -> leave the stored config untouched
     *       · `{}`                 -> deliberately clear it
     */
    config?: Record<string, unknown> | null;
    secretRef?: string | null;
    retentionDays?: number;
    enabled?: boolean;
    reason: string;
    actorLabel: string | null;
  }): Promise<{ sourceId: string; enabled: boolean }> {
    const sb = await client();
    const { data, error } = await sb.rpc("leadops_upsert_source", {
      p_source_id: input.sourceId ?? null,
      p_platform: input.platform,
      p_connector: input.connector,
      p_auth_mode: input.authMode,
      p_label: input.label,
      p_persona_hint: input.personaHint,
      p_authorisation_note: input.authorisationNote,
      // `?? null`, never `?? {}`. See the field comment above.
      p_config: input.config ?? null,
      p_secret_ref: input.secretRef ?? null,
      p_retention_days: input.retentionDays ?? 180,
      p_enabled: input.enabled ?? false,
      p_reason: input.reason,
      p_actor_label: input.actorLabel,
    });
    assertOk(error);
    const r = rec(data);
    return { sourceId: s(r.sourceId), enabled: b(r.enabled) };
  }

  /**
   * Start a run that is ALREADY RUNNING. For the push paths only — an
   * authorised import or a signed webhook holds its signals and has
   * nothing to fan out to.
   *
   * A pulled, multi-platform search must use `enqueueRun` instead: that
   * one calls twelve other people's APIs and does not belong in a request
   * handler.
   */
  async function startRun(input: {
    sourceIds: string[];
    targetPersona: string;
    reason: string;
    actorLabel: string | null;
  }): Promise<{ runId: string; platforms: string[]; targetPersona: string }> {
    const sb = await client();
    const { data, error } = await sb.rpc("leadops_start_run", {
      p_source_ids: input.sourceIds,
      p_target_persona: input.targetPersona,
      p_reason: input.reason,
      p_actor_label: input.actorLabel,
    });
    assertOk(error);
    const r = rec(data);
    return {
      runId: s(r.runId),
      platforms: strings(r.platforms),
      targetPersona: s(r.targetPersona),
    };
  }

  /**
   * Put a pulled, multi-platform search on the queue and return. No
   * external call happens here — `POST /api/cron/sales-runs` does the
   * work, and `claimRuns` is what hands it over exactly once.
   */
  async function enqueueRun(input: {
    sourceIds: string[];
    targetPersona: string;
    reason: string;
    actorLabel: string | null;
  }): Promise<{ runId: string; platforms: string[]; targetPersona: string; status: string }> {
    const sb = await client();
    const { data, error } = await sb.rpc("leadops_enqueue_run", {
      p_source_ids: input.sourceIds,
      p_target_persona: input.targetPersona,
      p_reason: input.reason,
      p_actor_label: input.actorLabel,
    });
    assertOk(error);
    const r = rec(data);
    return {
      runId: s(r.runId),
      platforms: strings(r.platforms),
      targetPersona: s(r.targetPersona),
      status: s(r.status) || "queued",
    };
  }

  /**
   * Take a batch of queued runs, atomically.
   *
   * ⚠️  THE ATOMICITY IS IN POSTGRES, NOT HERE. `leadops_claim_runs` uses
   *     `for update skip locked`, the same pattern as
   *     `claim_integration_events`, so two workers claim disjoint sets. A
   *     "select then update" in this file would let both claim the same
   *     run and ingest it twice — and the mock, which enforces nothing,
   *     would report a clean pass.
   */
  async function claimRuns(limit = 5): Promise<{
    lockToken: string;
    runs: Array<{
      runId: string;
      sourceIds: string[];
      targetPersona: string;
      attempts: number;
      requestedByLabel: string | null;
    }>;
  }> {
    const sb = await client();
    const { data, error } = await sb.rpc("leadops_claim_runs", { p_limit: limit });
    assertOk(error);
    const payload = rec(data);
    return {
      lockToken: s(payload.lockToken),
      runs: list(payload.runs).map((raw) => {
        const r = rec(raw);
        return {
          runId: s(r.runId),
          sourceIds: strings(r.sourceIds),
          targetPersona: s(r.targetPersona),
          attempts: n(r.attempts),
          requestedByLabel: sOrNull(r.requestedByLabel),
        };
      }),
    };
  }

  async function ingestSignal(input: {
    runId: string | null;
    sourceId: string;
    signalKey: string;
    identityKey: string;
    observedAt: string;
    text: string;
    displayName?: string | null;
    handle?: string | null;
    profileUrl?: string | null;
    sourceUrl?: string | null;
    persona?: string | null;
    contacts: unknown[];
    interests: unknown[];
    metadata: Record<string, unknown>;
  }): Promise<{ leadId: string; inserted: boolean; mergedAcrossPlatforms: boolean }> {
    const sb = await client();
    const { data, error } = await sb.rpc("leadops_ingest_signal", {
      p_run_id: input.runId,
      p_source_id: input.sourceId,
      p_signal_key: input.signalKey,
      p_identity_key: input.identityKey,
      p_observed_at: input.observedAt,
      p_text: input.text,
      p_display_name: input.displayName ?? null,
      p_handle: input.handle ?? null,
      p_profile_url: input.profileUrl ?? null,
      p_source_url: input.sourceUrl ?? null,
      p_persona: input.persona ?? null,
      p_contacts: input.contacts,
      p_interests: input.interests,
      p_metadata: input.metadata,
    });
    assertOk(error);
    const r = rec(data);
    return {
      leadId: s(r.leadId),
      inserted: b(r.inserted),
      mergedAcrossPlatforms: b(r.mergedAcrossPlatforms),
    };
  }

  async function finishRun(input: {
    runId: string;
    status: "running" | "success" | "partial" | "failed";
    inserted: number;
    skipped: number;
    merged: number;
    error?: string | null;
    cursors?: Record<string, string>;
    actorLabel: string | null;
    /** How each source did (243). Omitted, the run settles on 218's per-run rule. */
    sourceResults?: Array<Omit<LeadRunSourceResult, "error" | "kind" | "action"> & {
      error?: string | null;
      kind?: string | null;
      action?: string | null;
    }>;
  }): Promise<void> {
    const sb = await client();
    const { error } = await sb.rpc("leadops_finish_run", {
      p_run_id: input.runId,
      p_status: input.status,
      p_inserted: input.inserted,
      p_skipped: input.skipped,
      p_merged: input.merged,
      p_error: input.error ?? null,
      p_cursors: input.cursors ?? {},
      p_actor_label: input.actorLabel,
      p_source_results: input.sourceResults ?? null,
    });
    assertOk(error);
  }

  async function applyScore(input: {
    leadId: string;
    score: number;
    band: string;
    modelVersion: string;
    reasons: unknown[];
  }): Promise<void> {
    const sb = await client();
    const { error } = await sb.rpc("leadops_apply_score", {
      p_lead_id: input.leadId,
      p_score: input.score,
      p_band: input.band,
      p_model_version: input.modelVersion,
      p_reasons: input.reasons,
    });
    assertOk(error);
  }

  async function assign(
    leadId: string,
    ownerUserId: string | null,
    reason: string,
    actorLabel: string | null
  ): Promise<{ ownerUserId: string | null }> {
    const sb = await client();
    const { data, error } = await sb.rpc("leadops_assign", {
      p_lead_id: leadId,
      p_owner_user_id: ownerUserId,
      p_reason: reason,
      p_actor_label: actorLabel,
    });
    assertOk(error);
    return { ownerUserId: sOrNull(rec(data).ownerUserId) };
  }

  async function logOutreach(input: {
    leadId: string;
    channel: string;
    direction: string;
    outcome: string;
    startedAt?: string | null;
    endedAt?: string | null;
    notes?: string | null;
    nextActionAt?: string | null;
    recordingUrl?: string | null;
    recordingConsentAt?: string | null;
    actorLabel: string | null;
  }): Promise<{ outreachId: string; outcome: string }> {
    const sb = await client();
    const { data, error } = await sb.rpc("leadops_log_outreach", {
      p_lead_id: input.leadId,
      p_channel: input.channel,
      p_direction: input.direction,
      p_outcome: input.outcome,
      p_started_at: input.startedAt ?? new Date().toISOString(),
      p_ended_at: input.endedAt ?? null,
      p_notes: input.notes ?? null,
      p_next_action_at: input.nextActionAt ?? null,
      p_recording_url: input.recordingUrl ?? null,
      p_recording_consent_at: input.recordingConsentAt ?? null,
      p_actor_label: input.actorLabel,
    });
    assertOk(error);
    const r = rec(data);
    return { outreachId: s(r.outreachId), outcome: s(r.outcome) };
  }

  async function suppress(
    leadId: string,
    reason: string,
    source: string,
    actorLabel: string | null
  ): Promise<{ alsoSuppressed: number }> {
    const sb = await client();
    const { data, error } = await sb.rpc("leadops_suppress_lead", {
      p_lead_id: leadId,
      p_reason: reason,
      p_source: source,
      p_actor_label: actorLabel,
    });
    assertOk(error);
    return { alsoSuppressed: n(rec(data).alsoSuppressed) };
  }

  return {
    board,
    detail,
    sources,
    runById,
    upsertSource,
    startRun,
    enqueueRun,
    claimRuns,
    ingestSignal,
    finishRun,
    applyScore,
    assign,
    logOutreach,
    suppress,
  };
}
