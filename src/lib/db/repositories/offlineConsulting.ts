/**
 * Offline consulting invitations and itemised cost agreements (076/079).
 *
 * Exact addresses and direct contact details never cross this seam. The UI
 * receives a broad city/area, a public venue category and integer-paise
 * cost lines. Payment is intentionally not part of this repository yet.
 */
import type {
  OfflineConsultingAttendee, OfflineConsultingRequest,
  OfflineConsultingVenueType,
} from "../types";
import { assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

function toRequest(row: Record<string, unknown>): OfflineConsultingRequest {
  return {
    id: String(row.id ?? ""),
    requesterId: String(row.requester_id ?? ""),
    requesterName: row.requester_name == null ? null : String(row.requester_name),
    preferredPartnerId: row.preferred_partner_id == null ? null : String(row.preferred_partner_id),
    preferredPartnerName: row.preferred_partner_name == null ? null : String(row.preferred_partner_name),
    acceptedBy: row.accepted_by == null ? null : String(row.accepted_by),
    acceptedPartnerName: row.accepted_partner_name == null ? null : String(row.accepted_partner_name),
    title: String(row.title ?? ""),
    outcome: String(row.outcome ?? ""),
    cityCode: String(row.city_code ?? ""),
    cityLabel: String(row.city_label ?? ""),
    areaLabel: row.area_label == null ? null : String(row.area_label),
    venueType: String(row.venue_type ?? "other_public") as OfflineConsultingVenueType,
    startsAt: String(row.starts_at ?? ""),
    timezone: String(row.timezone ?? "Asia/Kolkata"),
    durationMinutes: Number(row.duration_minutes ?? 60),
    capacity: Number(row.capacity ?? 1),
    visibility: String(row.visibility ?? "selected_partner") as OfflineConsultingRequest["visibility"],
    status: String(row.status ?? "open") as OfflineConsultingRequest["status"],
    costs: {
      professionalFeePaise: Number(row.professional_fee_paise ?? 0),
      transportPaise: Number(row.transport_paise ?? 0),
      accommodationPaise: Number(row.accommodation_paise ?? 0),
      venuePaise: Number(row.venue_paise ?? 0),
      equipmentRentalPaise: Number(row.equipment_rental_paise ?? 0),
      consumablesPaise: Number(row.consumables_paise ?? 0),
      maintenancePaise: Number(row.maintenance_paise ?? 0),
      contingencyPaise: Number(row.contingency_paise ?? 0),
      totalPaise: Number(row.quote_total_paise ?? 0),
    },
    costResponsibilityNote: row.cost_responsibility_note == null ? null : String(row.cost_responsibility_note),
    logisticsNote: row.logistics_note == null ? null : String(row.logistics_note),
    safetyAcknowledgedAt: String(row.safety_acknowledged_at ?? ""),
    acceptedAt: row.accepted_at == null ? null : String(row.accepted_at),
    createdAt: String(row.created_at ?? ""),
    updatedAt: String(row.updated_at ?? ""),
  };
}

function toAttendee(row: Record<string, unknown>): OfflineConsultingAttendee {
  return {
    requestId: String(row.request_id ?? ""),
    userId: String(row.user_id ?? ""),
    displayName: row.display_name == null ? null : String(row.display_name),
    attendeeRole: String(row.attendee_role ?? "learner") as OfflineConsultingAttendee["attendeeRole"],
    status: String(row.status ?? "invited") as OfflineConsultingAttendee["status"],
    invitedAt: String(row.invited_at ?? ""),
    respondedAt: row.responded_at == null ? null : String(row.responded_at),
  };
}

export function offlineConsultingRepo(client: ClientGetter) {
  return {
    async listMine(): Promise<OfflineConsultingRequest[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("offline_consulting_for_current_user", {});
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map(toRequest);
    },

    async get(id: string): Promise<OfflineConsultingRequest | null> {
      return (await this.listMine()).find((item) => item.id === id) ?? null;
    },

    async attendees(id: string): Promise<OfflineConsultingAttendee[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("offline_consulting_attendees_for_request", { p_request_id: id });
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map(toAttendee);
    },

    async create(input: {
      preferredPartnerId: string | null;
      title: string;
      outcome: string;
      cityCode: string;
      cityLabel: string;
      areaLabel: string | null;
      venueType: OfflineConsultingVenueType;
      startsAt: string;
      timezone: string;
      durationMinutes: number;
      capacity: number;
      visibility: OfflineConsultingRequest["visibility"];
      professionalFeePaise: number;
      transportPaise: number;
      accommodationPaise: number;
      venuePaise: number;
      equipmentRentalPaise: number;
      consumablesPaise: number;
      maintenancePaise: number;
      contingencyPaise: number;
      costResponsibilityNote: string | null;
      logisticsNote: string | null;
      safetyAcknowledged: boolean;
    }): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("create_offline_consulting_request", {
        p_preferred_partner_id: input.preferredPartnerId,
        p_title: input.title,
        p_outcome: input.outcome,
        p_city_code: input.cityCode,
        p_city_label: input.cityLabel,
        p_area_label: input.areaLabel,
        p_venue_type: input.venueType,
        p_starts_at: input.startsAt,
        p_timezone: input.timezone,
        p_duration_minutes: input.durationMinutes,
        p_capacity: input.capacity,
        p_visibility: input.visibility,
        p_professional_fee_paise: input.professionalFeePaise,
        p_transport_paise: input.transportPaise,
        p_accommodation_paise: input.accommodationPaise,
        p_venue_paise: input.venuePaise,
        p_equipment_rental_paise: input.equipmentRentalPaise,
        p_consumables_paise: input.consumablesPaise,
        p_maintenance_paise: input.maintenancePaise,
        p_contingency_paise: input.contingencyPaise,
        p_cost_responsibility_note: input.costResponsibilityNote,
        p_logistics_note: input.logisticsNote,
        p_safety_acknowledged: input.safetyAcknowledged,
      });
      assertOk(error);
      return String(data ?? "");
    },

    async accept(id: string): Promise<{ id: string; status: string; quoteTotalPaise: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("accept_offline_consulting_request", { p_request_id: id });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return { id: String(row.id ?? id), status: String(row.status ?? "accepted"), quoteTotalPaise: Number(row.quote_total_paise ?? 0) };
    },

    async decline(id: string, reason: string | null): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("decline_offline_consulting_request", { p_request_id: id, p_reason: reason });
      assertOk(error);
    },

    async cancel(id: string, reason: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("cancel_offline_consulting_request", { p_request_id: id, p_reason: reason });
      assertOk(error);
    },

    async inviteLearner(id: string, username: string): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("invite_offline_consulting_learner", { p_request_id: id, p_username: username });
      assertOk(error);
      return String(data ?? "");
    },

    async respondInvite(id: string, accept: boolean): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("respond_offline_consulting_invite", { p_request_id: id, p_accept: accept });
      assertOk(error);
    },
  };
}
