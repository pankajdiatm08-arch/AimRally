/**
 * 235 — campaign demand signals and their vocabulary.
 *
 * ⚠️  NO `.from("campaign_demand_…")` AND NO `.from("demand_…")` IN HERE.
 *     Every table has one `for select` policy and no write policy; every
 *     write is a security-definer RPC in migration 235, which is where the
 *     flag, the organiser rule, the `platform` scope and the audit row live.
 *
 * Every call names its function as a literal `.rpc("…")`, so
 * `contract.test.ts` finds each one in the migrations and in the mock.
 */
import type {
  BandCalibration, DemandAdminList, DemandBoard, DemandImport, DemandSignal, ImportResult, SourceResult,
  VocabularyAdminList,
} from "@/lib/demandSignals/types";
import type { SignalRow } from "@/lib/demandSignals/pipeline";
import type { RawVocabulary } from "@/lib/demandSignals/vocabularyModel";
import type {
  DemandPlatform, DetectedLanguage, EntryMethod, Intent, ScriptCode, SignalStatus, SourceStatus,
} from "@/lib/demandSignals/vocabulary";
import { assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;
type Raw = Record<string, unknown>;

const str = (v: unknown): string => (v == null ? "" : String(v));
const nstr = (v: unknown): string | null => (v == null || v === "" ? null : String(v));
const num = (v: unknown, d = 0): number => (v == null || v === "" || Number.isNaN(Number(v)) ? d : Number(v));
const obj = (v: unknown): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});
const list = (v: unknown): Raw[] => (Array.isArray(v) ? (v as Raw[]) : []);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

function toSignal(r: Raw): DemandSignal {
  return {
    id: str(r.id),
    campaignId: str(r.campaign_id),
    platform: str(r.platform) as DemandPlatform,
    sourceUrl: nstr(r.source_url),
    sourceHost: nstr(r.source_host),
    sourceExternalId: nstr(r.source_external_id),
    excerpt: str(r.excerpt),
    language: str(r.language) as DetectedLanguage,
    languageConfidence: r.language_confidence === "high" ? "high" : "low",
    script: str(r.script) as ScriptCode,
    requestedLanguage: nstr(r.requested_language),
    intent: str(r.intent) as Intent,
    matchedTerms: list(r.matched_terms).map((t) => ({
      term: str(t.term),
      concept: str(t.concept),
      label: str(t.label),
      relation: t.relation === "related" || t.relation === "implied" ? t.relation : "same",
    })),
    score: num(r.score),
    scoreParts: obj(r.score_parts),
    optOut: r.opt_out === true,
    postedAt: nstr(r.posted_at),
    entryMethod: str(r.entry_method) as EntryMethod,
    connector: nstr(r.connector),
    importId: nstr(r.import_id),
    status: str(r.status) as SignalStatus,
    statusChangedAt: nstr(r.status_changed_at),
    sourceStatus: (r.source_status === "removed" ? "removed" : "unverified") as SourceStatus,
    sourceStatusAt: nstr(r.source_status_at),
    seenCount: num(r.seen_count, 1),
    lastSeenAt: str(r.last_seen_at),
    createdAt: str(r.created_at),
    expiresAt: str(r.expires_at),
    addedByMe: r.added_by_me === true,
    ...(r.campaign_title !== undefined ? { campaignTitle: nstr(r.campaign_title) } : {}),
  };
}

function toSourceResults(v: unknown): SourceResult[] {
  return list(v).map((s) => ({
    source: str(s.source),
    ok: s.ok === true,
    ...(s.fetched !== undefined ? { fetched: num(s.fetched) } : {}),
    ...(s.cursor !== undefined ? { cursor: nstr(s.cursor) } : {}),
    ...(s.error !== undefined ? { error: nstr(s.error) } : {}),
  }));
}

function toImport(r: Raw): DemandImport {
  return {
    id: str(r.id),
    ...(r.campaign_id !== undefined ? { campaignId: str(r.campaign_id) } : {}),
    ...(r.campaign_title !== undefined ? { campaignTitle: str(r.campaign_title) } : {}),
    method: r.method === "import" ? "import" : "connector",
    connector: nstr(r.connector),
    status: r.status === "partial" || r.status === "failed" ? r.status : "succeeded",
    received: num(r.received),
    added: num(r.added),
    duplicates: num(r.duplicates),
    notRelevant: num(r.not_relevant),
    refused: num(r.refused),
    sourceResults: toSourceResults(r.source_results),
    createdAt: str(r.created_at),
  };
}

function toCalibration(v: unknown): BandCalibration[] {
  return list(v).map((b) => ({
    band: b.band === "strong" || b.band === "good" ? b.band : "weak",
    total: num(b.total),
    contacted: num(b.contacted),
    joined: num(b.joined),
    dismissed: num(b.dismissed),
  }));
}

export function demandSignalsRepo(client: ClientGetter) {
  return {
    /** Every active vocabulary row the matcher needs. A word list: not gated on the flag. */
    async vocabulary(): Promise<RawVocabulary> {
      const sb = await client();
      const { data, error } = await sb.rpc("demand_vocab_snapshot", {});
      assertOk(error);
      const r = obj(data);
      return {
        concepts: list(r.concepts).map((c) => ({
          key: str(c.key),
          label: str(c.label),
          kind: str(c.kind) as RawVocabulary["concepts"][number]["kind"],
          families: strings(c.families),
          implies: strings(c.implies),
          verticals: strings(c.verticals),
        })),
        terms: list(r.terms).map((t) => ({ conceptKey: str(t.concept_key), term: str(t.term), languageCode: str(t.language_code) })),
        lexicon: list(r.lexicon).map((l) => ({
          kind: str(l.kind),
          term: str(l.term),
          value: nstr(l.value),
          weight: num(l.weight, 1),
          languageCode: str(l.language_code),
        })),
        loadedAt: nstr(r.loaded_at) ?? undefined,
      };
    },

    /** The organiser's panel. Refuses anyone who is not the pool's organiser or platform staff. */
    async board(campaignId: string): Promise<DemandBoard> {
      const sb = await client();
      const { data, error } = await sb.rpc("demand_signals_board", { p_campaign_id: campaignId });
      assertOk(error);
      const r = obj(data);
      const c = obj(r.campaign);
      const counts = obj(r.counts);
      return {
        campaign: {
          id: str(c.id),
          title: str(c.title),
          description: nstr(c.description),
          mentorOutline: nstr(c.mentor_outline),
          verticalKey: str(c.vertical_key),
          status: str(c.status),
          hasPartner: c.has_partner === true,
        },
        canManage: r.can_manage === true,
        readOnly: r.read_only === true,
        role: r.role === "originator" || r.role === "partner" ? r.role : "staff",
        signals: list(r.signals).map(toSignal),
        counts: {
          total: num(counts.total),
          new: num(counts.new),
          contacted: num(counts.contacted),
          joined: num(counts.joined),
          dismissed: num(counts.dismissed),
        },
        imports: list(r.imports).map(toImport),
        calibration: toCalibration(r.calibration),
        retentionDays: num(r.retention_days, 90),
      };
    },

    /** One pasted post. The same link again is "seen again", not a second signal. */
    async add(campaignId: string, signal: SignalRow): Promise<{ created: boolean; signal: DemandSignal }> {
      const sb = await client();
      const { data, error } = await sb.rpc("demand_signal_add", { p_campaign_id: campaignId, p_signal: signal });
      assertOk(error);
      const r = obj(data);
      return { created: r.created === true, signal: toSignal(obj(r.signal)) };
    },

    /** A staff import or a connector run, with an honest status for the whole run. */
    async importBatch(
      campaignId: string,
      method: "import" | "connector",
      connector: string | null,
      signals: SignalRow[],
      summary: { received: number; notRelevant: number; refused: number; sourceResults: SourceResult[] },
    ): Promise<ImportResult> {
      const sb = await client();
      const { data, error } = await sb.rpc("demand_signal_import", {
        p_campaign_id: campaignId,
        p_method: method,
        p_connector: connector,
        p_signals: signals,
        p_summary: {
          received: summary.received,
          not_relevant: summary.notRelevant,
          refused: summary.refused,
          source_results: summary.sourceResults,
        },
      });
      assertOk(error);
      const r = obj(data);
      return {
        importId: str(r.import_id),
        status: r.status === "partial" || r.status === "failed" ? r.status : "succeeded",
        received: num(r.received),
        added: num(r.added),
        duplicates: num(r.duplicates),
        notRelevant: num(r.not_relevant),
        refused: num(r.refused),
        sourceResults: toSourceResults(r.source_results),
      };
    },

    async setStatus(signalId: string, status: SignalStatus, reason: string | null = null): Promise<DemandSignal> {
      const sb = await client();
      const { data, error } = await sb.rpc("demand_signal_set_status", {
        p_signal_id: signalId,
        p_status: status,
        p_reason: reason,
      });
      assertOk(error);
      return toSignal(obj(data));
    },

    async setSourceStatus(signalId: string, sourceStatus: SourceStatus): Promise<DemandSignal> {
      const sb = await client();
      const { data, error } = await sb.rpc("demand_signal_set_source_status", {
        p_signal_id: signalId,
        p_source_status: sourceStatus,
      });
      assertOk(error);
      return toSignal(obj(data));
    },

    /** Staff, `platform` scope: every pool's signals, imports and how the bands turned out. */
    async adminList(filters: { campaignId?: string | null; platform?: string | null; language?: string | null; status?: string | null } = {}): Promise<DemandAdminList> {
      const sb = await client();
      const { data, error } = await sb.rpc("demand_signals_admin_list", {
        p_campaign_id: filters.campaignId ?? null,
        p_platform: filters.platform ?? null,
        p_language: filters.language ?? null,
        p_status: filters.status ?? null,
      });
      assertOk(error);
      const r = obj(data);
      return {
        signals: list(r.signals).map(toSignal),
        pools: list(r.pools).map((p) => ({
          id: str(p.id),
          title: str(p.title),
          verticalKey: str(p.vertical_key),
          status: str(p.status),
          signals: num(p.signals),
        })),
        imports: list(r.imports).map(toImport),
        calibration: toCalibration(r.calibration),
        retentionDays: num(r.retention_days, 90),
      };
    },

    /** Retention: the platform's own sweep (service role) or a staff member. */
    async purgeExpired(): Promise<{ purged: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("demand_signals_purge_expired", {});
      assertOk(error);
      return { purged: num(obj(data).purged) };
    },

    async vocabularyAdminList(): Promise<VocabularyAdminList> {
      const sb = await client();
      const { data, error } = await sb.rpc("demand_vocab_admin_list", {});
      assertOk(error);
      const r = obj(data);
      return {
        concepts: list(r.concepts).map((c) => ({
          key: str(c.key), label: str(c.label), kind: str(c.kind), families: strings(c.families), implies: strings(c.implies),
          verticals: strings(c.verticals), active: c.active === true, updatedAt: nstr(c.updated_at), updatedByName: nstr(c.updated_by_name),
        })),
        terms: list(r.terms).map((t) => ({
          id: str(t.id), conceptKey: str(t.concept_key), term: str(t.term), languageCode: str(t.language_code),
          active: t.active === true, updatedAt: nstr(t.updated_at), updatedByName: nstr(t.updated_by_name),
        })),
        lexicon: list(r.lexicon).map((l) => ({
          id: str(l.id), kind: str(l.kind), term: str(l.term), value: nstr(l.value), weight: num(l.weight, 1),
          languageCode: str(l.language_code), active: l.active === true, updatedAt: nstr(l.updated_at), updatedByName: nstr(l.updated_by_name),
        })),
      };
    },

    async saveConcept(input: {
      key: string; label: string; kind: string; families: string[]; implies: string[]; verticals: string[]; active: boolean; reason: string;
    }): Promise<{ key: string; created: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("demand_vocab_save_concept", {
        p_key: input.key,
        p_label: input.label,
        p_kind: input.kind,
        p_families: input.families,
        p_implies: input.implies,
        p_verticals: input.verticals,
        p_active: input.active,
        p_reason: input.reason,
      });
      assertOk(error);
      const r = obj(data);
      return { key: str(r.key), created: r.created === true };
    },

    async saveTerm(input: { id: string | null; conceptKey: string; term: string; languageCode: string; active: boolean; reason: string }): Promise<{ id: string; active: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("demand_vocab_save_term", {
        p_id: input.id,
        p_concept_key: input.conceptKey,
        p_term: input.term,
        p_language_code: input.languageCode,
        p_active: input.active,
        p_reason: input.reason,
      });
      assertOk(error);
      const r = obj(data);
      return { id: str(r.id), active: r.active === true };
    },

    async saveLexicon(input: {
      id: string | null; kind: string; term: string; value: string | null; weight: number; languageCode: string; active: boolean; reason: string;
    }): Promise<{ id: string; active: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("demand_vocab_save_lexicon", {
        p_id: input.id,
        p_kind: input.kind,
        p_term: input.term,
        p_value: input.value,
        p_weight: input.weight,
        p_language_code: input.languageCode,
        p_active: input.active,
        p_reason: input.reason,
      });
      assertOk(error);
      const r = obj(data);
      return { id: str(r.id), active: r.active === true };
    },
  };
}

export type DemandSignalsRepo = ReturnType<typeof demandSignalsRepo>;
