/**
 * Privacy-safe local demand radar for verified Learning Partners (085).
 *
 * Preferences are private. The radar returns only aggregate learner demand
 * bands and already-public consulting requests; it never returns learner ids,
 * profiles, exact counts, coordinates or contact details.
 */
import type { Client } from "./support";
import { assertOk } from "./support";
import type { PartnerLocalDemandItem, PartnerLocalDiscoveryPreference } from "../types";

type ClientGetter = () => Promise<Client>;

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

function preference(row: Record<string, unknown>): PartnerLocalDiscoveryPreference {
  return {
    enabled: row.enabled === true,
    cityCode: String(row.city_code ?? ""),
    cityLabel: String(row.city_label ?? ""),
    areaLabel: row.area_label == null ? null : String(row.area_label),
    topicSlugs: strings(row.topic_slugs),
    languages: strings(row.languages),
    acceptsOnline: row.accepts_online === true,
    acceptsInPerson: row.accepts_in_person === true,
    availabilityNote: row.availability_note == null ? null : String(row.availability_note),
    consentedAt: String(row.consented_at ?? ""),
    updatedAt: String(row.updated_at ?? ""),
  };
}

function demandItem(row: Record<string, unknown>): PartnerLocalDemandItem {
  return {
    kind: row.kind === "offline_consulting" ? "offline_consulting" : "aggregate_learning_demand",
    entityId: String(row.entity_id ?? ""),
    title: String(row.title ?? ""),
    subtitle: String(row.subtitle ?? ""),
    href: String(row.href ?? "/mentor/local-opportunities"),
    demandBand: String(row.demand_band ?? "3–5"),
    rankReasons: strings(row.rank_reasons),
    startsAt: row.starts_at == null ? null : String(row.starts_at),
  };
}

export function partnerLocalDiscoveryRepo(client: ClientGetter) {
  return {
    async currentPreference(): Promise<PartnerLocalDiscoveryPreference | null> {
      const sb = await client();
      const { data, error } = await sb
        .from("partner_local_discovery_preferences")
        .select("enabled,city_code,city_label,area_label,topic_slugs,languages,accepts_online,accepts_in_person,availability_note,consented_at,updated_at")
        .maybeSingle();
      assertOk(error);
      return data ? preference(data as Record<string, unknown>) : null;
    },

    async save(input: Omit<PartnerLocalDiscoveryPreference, "consentedAt" | "updatedAt"> & { consent: boolean }): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("upsert_partner_local_discovery", {
        p_enabled: input.enabled,
        p_city_code: input.cityCode,
        p_city_label: input.cityLabel,
        p_area_label: input.areaLabel,
        p_topic_slugs: input.topicSlugs,
        p_languages: input.languages,
        p_accepts_online: input.acceptsOnline,
        p_accepts_in_person: input.acceptsInPerson,
        p_availability_note: input.availabilityNote,
        p_consent: input.consent,
      });
      assertOk(error);
    },

    async radar(limit = 24): Promise<PartnerLocalDemandItem[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("partner_local_demand_radar", {
        p_limit: Math.max(1, Math.min(Number.isFinite(limit) ? Math.trunc(limit) : 24, 50)),
      });
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map(demandItem);
    },
  };
}

export type PartnerLocalDiscoveryRepo = ReturnType<typeof partnerLocalDiscoveryRepo>;
