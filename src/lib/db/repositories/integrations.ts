import type {
  ClaimedIntegrationEvent, InstitutionIntegration, IntegrationOutboxItem,
} from "../types";
import { asRows, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;
const str = (value: unknown): string | null => value == null ? null : String(value);
const num = (value: unknown): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

export function integrationsRepo(client: ClientGetter) {
  return {
    async list(institutionId: string): Promise<InstitutionIntegration[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("institution_integrations_for_current_user", {
        p_institution_id: institutionId,
      });
      assertOk(error);
      return asRows<Record<string, unknown>>(data).map((r) => ({
        integrationId: String(r.integration_id),
        kind: r.kind === "csv_export" ? "csv_export" : "signed_webhook",
        displayName: String(r.display_name ?? "Integration"),
        endpointUrl: str(r.endpoint_url),
        secretKeyRef: str(r.secret_key_ref),
        eventTypes: Array.isArray(r.event_types) ? r.event_types.map(String) : [],
        enabled: r.enabled === true,
        createdAt: String(r.created_at ?? ""),
        updatedAt: String(r.updated_at ?? ""),
      }));
    },

    async upsert(input: {
      institutionId: string;
      integrationId?: string | null;
      kind: "signed_webhook" | "csv_export";
      displayName: string;
      endpointUrl?: string | null;
      secretKeyRef?: string | null;
      eventTypes: string[];
    }): Promise<{ integrationId: string; enabled: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("upsert_institution_integration", {
        p_institution_id: input.institutionId,
        p_integration_id: input.integrationId ?? null,
        p_kind: input.kind,
        p_display_name: input.displayName,
        p_endpoint_url: input.endpointUrl ?? null,
        p_secret_key_ref: input.secretKeyRef ?? null,
        p_event_types: input.eventTypes,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return { integrationId: String(r.integration_id), enabled: r.enabled === true };
    },

    async setEnabled(integrationId: string, enabled: boolean): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("set_institution_integration_enabled", {
        p_integration_id: integrationId,
        p_enabled: enabled,
      });
      assertOk(error);
    },

    async queueTest(integrationId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("queue_integration_test_event", {
        p_integration_id: integrationId,
      });
      assertOk(error);
    },

    async outbox(institutionId: string, limit = 100): Promise<IntegrationOutboxItem[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("institution_outbox_for_current_user", {
        p_institution_id: institutionId,
        p_limit: limit,
      });
      assertOk(error);
      return asRows<Record<string, unknown>>(data).map((r) => ({
        eventId: String(r.event_id),
        integrationId: String(r.integration_id),
        integrationName: String(r.integration_name ?? "Integration"),
        eventType: String(r.event_type ?? "unknown"),
        entityType: String(r.entity_type ?? "unknown"),
        entityId: String(r.entity_id ?? ""),
        status: String(r.status ?? "pending") as IntegrationOutboxItem["status"],
        attempts: num(r.attempts),
        availableAt: String(r.available_at ?? ""),
        deliveredAt: str(r.delivered_at),
        lastError: str(r.last_error),
        createdAt: String(r.created_at ?? ""),
      }));
    },

    async claim(limit = 25): Promise<ClaimedIntegrationEvent[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("claim_integration_events", { p_limit: limit });
      assertOk(error);
      return asRows<Record<string, unknown>>(data).map((r) => ({
        eventId: String(r.event_id),
        lockToken: String(r.lock_token),
        integrationId: String(r.integration_id),
        eventType: String(r.event_type),
        entityType: String(r.entity_type),
        entityId: String(r.entity_id),
        payload: (r.payload && typeof r.payload === "object" && !Array.isArray(r.payload))
          ? r.payload as Record<string, unknown> : {},
        attempts: num(r.attempts),
        endpointUrl: String(r.endpoint_url ?? ""),
        secretKeyRef: String(r.secret_key_ref ?? ""),
      }));
    },

    async finish(input: {
      eventId: string;
      lockToken: string;
      success: boolean;
      error?: string | null;
      retrySeconds?: number;
    }): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("finish_integration_event", {
        p_event_id: input.eventId,
        p_lock_token: input.lockToken,
        p_success: input.success,
        p_error: input.error ?? null,
        p_retry_seconds: input.retrySeconds ?? 60,
      });
      assertOk(error);
    },
  };
}
