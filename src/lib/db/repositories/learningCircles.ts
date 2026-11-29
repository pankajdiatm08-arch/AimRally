/**
 * Privacy-first nearby learner matching (migration 066).
 *
 * The repository deliberately exposes no email, phone, exact address,
 * coordinates, raw distance or one-sided interest state. A public-style
 * alias, city and a computed coarse area band are the complete identity surface until
 * both adults express interest and choose to invite each other into an
 * ordinary learning pool.
 */
import type {
  LearningCircleCandidate, LearningCircleMatch, LearningCircleProfile,
} from "../types";
import { assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

function toProfile(row: Record<string, unknown>): LearningCircleProfile {
  return {
    displayAlias: String(row.display_alias ?? ""),
    cityCode: String(row.city_code ?? ""),
    cityLabel: String(row.city_label ?? ""),
    areaLabel: row.area_label == null ? null : String(row.area_label),
    radiusKm: Number(row.radius_km ?? 10),
    onlineOk: row.online_ok === true,
    inPersonOk: row.in_person_ok === true,
    languages: strings(row.languages),
    topicSlugs: strings(row.topic_slugs),
    availabilitySummary: String(row.availability_summary ?? ""),
    intro: row.intro == null ? null : String(row.intro),
    enabled: row.enabled !== false,
    updatedAt: String(row.updated_at ?? ""),
  };
}

function toCandidate(row: Record<string, unknown>): LearningCircleCandidate {
  return {
    peerId: String(row.peer_id ?? ""),
    displayAlias: String(row.display_alias ?? ""),
    cityLabel: String(row.city_label ?? ""),
    distanceBand: row.distance_band === "same area" ? "same area" : "same city",
    sharedTopics: strings(row.shared_topics),
    sharedLanguages: strings(row.shared_languages),
    onlineOk: row.online_ok === true,
    inPersonOk: row.in_person_ok === true,
    availabilitySummary: String(row.availability_summary ?? ""),
    intro: row.intro == null ? null : String(row.intro),
    score: Number(row.score ?? 0),
  };
}

function toMatch(row: Record<string, unknown>): LearningCircleMatch {
  return {
    peerId: String(row.peer_id ?? ""),
    displayAlias: String(row.display_alias ?? ""),
    cityLabel: String(row.city_label ?? ""),
    distanceBand: row.distance_band === "same area" ? "same area" : "same city",
    sharedTopics: strings(row.shared_topics),
    sharedLanguages: strings(row.shared_languages),
    onlineOk: row.online_ok === true,
    inPersonOk: row.in_person_ok === true,
    availabilitySummary: String(row.availability_summary ?? ""),
    intro: row.intro == null ? null : String(row.intro),
    matchedAt: String(row.matched_at ?? ""),
  };
}

export function learningCirclesRepo(client: ClientGetter) {
  return {
    async profile(): Promise<LearningCircleProfile | null> {
      const sb = await client();
      const { data, error } = await sb.rpc("circle_profile_for_current_user", {});
      assertOk(error);
      const rows = (data ?? []) as Record<string, unknown>[];
      return rows[0] ? toProfile(rows[0]) : null;
    },

    async saveProfile(input: Omit<LearningCircleProfile, "updatedAt"> & { adultConfirmed: boolean }): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("upsert_learning_circle_profile", {
        p_display_alias: input.displayAlias,
        p_city_code: input.cityCode,
        p_city_label: input.cityLabel,
        p_area_label: input.areaLabel,
        p_radius_km: input.radiusKm,
        p_online_ok: input.onlineOk,
        p_in_person_ok: input.inPersonOk,
        p_languages: input.languages,
        p_topic_slugs: input.topicSlugs,
        p_availability_summary: input.availabilitySummary,
        p_intro: input.intro,
        p_adult_confirmed: input.adultConfirmed,
        p_enabled: input.enabled,
      });
      assertOk(error);
    },

    async candidates(limit = 24): Promise<LearningCircleCandidate[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("list_learning_circle_candidates", { p_limit: limit });
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map(toCandidate);
    },

    async expressInterest(peerId: string): Promise<{ matched: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("express_learning_circle_interest", { p_peer_id: peerId });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return { matched: row.matched === true };
    },

    async decline(peerId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("decline_learning_circle_candidate", { p_peer_id: peerId });
      assertOk(error);
    },

    async matches(): Promise<LearningCircleMatch[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("list_learning_circle_matches", {});
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map(toMatch);
    },
  };
}
