import type { NativeAnalyticsOverview } from "../types";
import { assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

const asCount = (value: unknown): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

export function analyticsRepo(client: ClientGetter) {
  return {
    async recordEvent(input: {
      eventName: string;
      actorId?: string | null;
      entityType?: string | null;
      entityId?: string | null;
      properties?: Record<string, string | number | boolean | null>;
      environment: "development" | "qa" | "production";
    }): Promise<number> {
      const sb = await client();
      const { data, error } = await sb.rpc("record_product_event", {
        p_event_name: input.eventName,
        p_actor_id: input.actorId ?? null,
        p_entity_type: input.entityType ?? null,
        p_entity_id: input.entityId ?? null,
        p_properties: input.properties ?? {},
        p_environment: input.environment,
      });
      assertOk(error);
      return asCount(data);
    },

    async setRetention(retentionDays: number, reason: string): Promise<number> {
      const sb = await client();
      const { data, error } = await sb.rpc("set_analytics_retention", {
        p_retention_days: retentionDays,
        p_reason: reason,
      });
      assertOk(error);
      return asCount(data);
    },

    async prune(): Promise<number> {
      const sb = await client();
      const { data, error } = await sb.rpc("purge_product_events");
      assertOk(error);
      return asCount(data);
    },

    async overview(days = 30): Promise<NativeAnalyticsOverview> {
      const sb = await client();
      const { data, error } = await sb.rpc("analytics_overview", { p_days: days });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      const events = Array.isArray(r.by_event) ? r.by_event : [];
      const daily = Array.isArray(r.daily) ? r.daily : [];
      return {
        days: asCount(r.days) || days,
        retentionDays: asCount(r.retention_days) || 365,
        total: asCount(r.total),
        uniqueActors: asCount(r.unique_actors),
        byEvent: events.map((x) => {
          const row = x as Record<string, unknown>;
          return { eventName: String(row.event_name ?? "unknown"), count: asCount(row.count) };
        }),
        daily: daily.map((x) => {
          const row = x as Record<string, unknown>;
          return { day: String(row.day ?? ""), count: asCount(row.count) };
        }).filter((x) => x.day.length > 0),
      };
    },
  };
}
