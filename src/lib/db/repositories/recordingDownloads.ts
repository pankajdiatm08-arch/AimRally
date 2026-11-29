/**
 * 294 — paid offline copies of an already-authorised recording.
 *
 * This is intentionally not part of `paymentsRepo`: a class payment grants
 * a seat and carries refund/payout semantics, whereas this repository owns a
 * personal digital-product licence. Every state change is an RPC, so callers
 * never gain direct access to the private commerce tables or storage paths.
 */
import type {
  RecordingDownloadAdminOffer,
  RecordingDownloadGrantRevocation,
  RecordingDownloadGatewayCapture,
  RecordingDownloadGrantStatus,
  RecordingDownloadOfferState,
  RecordingDownloadOfferStatus,
  RecordingDownloadOrder,
  RecordingDownloadOrderStatus,
  RecordingDownloadServerFile,
  RecordingDownloadSettings,
} from "../types";
import { asRow, assertOk, DataError, type Client } from "./support";

type ClientGetter = () => Promise<Client>;
type Raw = Record<string, unknown>;

const offerStatuses = new Set<RecordingDownloadOfferStatus>([
  "draft", "submitted", "approved", "paused", "removed",
]);
const orderStatuses = new Set<RecordingDownloadOrderStatus>(["created", "captured", "cancelled"]);

function rawObject(value: unknown): Raw {
  return asRow<Raw>(value) ?? {};
}

function rawList(value: unknown): Raw[] {
  return Array.isArray(value) ? value.filter((item): item is Raw => Boolean(item) && typeof item === "object" && !Array.isArray(item)) : [];
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function nullableNumber(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function requiredString(value: unknown, message: string): string {
  const parsed = nullableString(value);
  if (!parsed) throw new DataError("INTERNAL_ERROR", message);
  return parsed;
}

function offerStatus(value: unknown): RecordingDownloadOfferStatus | null {
  return typeof value === "string" && offerStatuses.has(value as RecordingDownloadOfferStatus)
    ? value as RecordingDownloadOfferStatus
    : null;
}

function orderStatus(value: unknown): RecordingDownloadOrderStatus {
  if (typeof value === "string" && orderStatuses.has(value as RecordingDownloadOrderStatus)) {
    return value as RecordingDownloadOrderStatus;
  }
  throw new DataError("INTERNAL_ERROR", "Recording download order returned an invalid status.");
}

function settingsFrom(value: unknown): RecordingDownloadSettings {
  const row = rawObject(value);
  return {
    defaultPricePaise: nullableNumber(row.default_price_paise),
    defaultLicense: nullableString(row.default_license),
    configured: row.configured === true,
    updatedAt: nullableString(row.updated_at),
  };
}

function offerStateFrom(value: unknown): RecordingDownloadOfferState {
  const row = rawObject(value);
  return {
    enabled: row.enabled === true,
    available: row.available === true,
    granted: row.granted === true,
    purchasable: row.purchasable === true,
    mentorOffer: row.mentor_offer === true,
    status: offerStatus(row.status),
    suggestedPricePaise: nullableNumber(row.suggested_price_paise),
    pricePaise: nullableNumber(row.price_paise),
    licenseVersion: nullableString(row.license_version),
    reviewReason: nullableString(row.review_reason),
  };
}

function adminOfferFrom(value: unknown): RecordingDownloadAdminOffer {
  const row = rawObject(value);
  const activeGrantCount = nullableNumber(row.active_grant_count);
  if (activeGrantCount == null || !Number.isInteger(activeGrantCount) || activeGrantCount < 0) {
    throw new DataError("INTERNAL_ERROR", "Recording download review queue returned an invalid grant count.");
  }
  const status = offerStatus(row.status);
  if (!status) throw new DataError("INTERNAL_ERROR", "Recording download review queue returned an invalid status.");
  return {
    id: requiredString(row.id, "Recording download review queue returned no offer ID."),
    recordingId: requiredString(row.recording_id, "Recording download review queue returned no recording ID."),
    sessionId: requiredString(row.session_id, "Recording download review queue returned no session ID."),
    mentorId: requiredString(row.mentor_id, "Recording download review queue returned no mentor ID."),
    mentorName: nullableString(row.mentor_name),
    sessionTitle: requiredString(row.session_title, "Recording download review queue returned no session title."),
    status,
    suggestedPricePaise: nullableNumber(row.suggested_price_paise),
    pricePaise: nullableNumber(row.price_paise),
    licenseVersion: nullableString(row.license_version),
    rightsConfirmedAt: nullableString(row.rights_confirmed_at),
    submittedAt: nullableString(row.submitted_at),
    reviewedAt: nullableString(row.reviewed_at),
    reviewReason: nullableString(row.review_reason),
    createdAt: requiredString(row.created_at, "Recording download review queue returned no creation time."),
    updatedAt: requiredString(row.updated_at, "Recording download review queue returned no update time."),
    activeGrantCount,
  };
}

function orderFrom(value: unknown): RecordingDownloadOrder {
  const row = rawObject(value);
  const amountPaise = nullableNumber(row.amount_paise);
  if (amountPaise == null || !Number.isInteger(amountPaise) || amountPaise < 100) {
    throw new DataError("INTERNAL_ERROR", "Recording download order returned an invalid amount.");
  }
  return {
    orderId: requiredString(row.order_id, "Recording download order returned no ID."),
    status: orderStatus(row.status),
    amountPaise,
    gatewayOrderId: nullableString(row.gateway_order_id),
    gateway: nullableString(row.gateway),
  };
}

/**
 * RPC-only repository. `serverDownload()` and `recordGatewayEvent()` must be
 * called through `serviceStore()` after the HTTP boundary has authenticated
 * the request or verified the provider webhook.
 */
export function recordingDownloadsRepo(client: ClientGetter) {
  return {
    async adminSettings(): Promise<RecordingDownloadSettings> {
      const sb = await client();
      const { data, error } = await sb.rpc("recording_download_settings_for_admin");
      assertOk(error);
      return settingsFrom(data);
    },

    /** Platform-only bounded review queue; never query the private tables directly. */
    async adminOffers(): Promise<RecordingDownloadAdminOffer[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("recording_download_offers_for_admin");
      assertOk(error);
      return rawList(data).map(adminOfferFrom);
    },

    async setAdminSettings(input: {
      defaultPricePaise: number | null;
      defaultLicense: string | null;
      reason: string;
    }): Promise<RecordingDownloadSettings> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_set_recording_download_settings", {
        p_default_price_paise: input.defaultPricePaise,
        p_default_license: input.defaultLicense,
        p_reason: input.reason,
      });
      assertOk(error);
      return settingsFrom(data);
    },

    /** Mentor-only: affirm ownership/permission and submit an offer for review. */
    async submitOffer(input: {
      recordingId: string;
      suggestedPricePaise: number | null;
      rightsConfirmed: boolean;
    }): Promise<{ id: string; status: RecordingDownloadOfferStatus }> {
      const sb = await client();
      const { data, error } = await sb.rpc("submit_recording_download_offer", {
        p_recording_id: input.recordingId,
        p_suggested_price_paise: input.suggestedPricePaise,
        p_rights_confirmed: input.rightsConfirmed,
      });
      assertOk(error);
      const row = rawObject(data);
      const status = offerStatus(row.status);
      if (!status) throw new DataError("INTERNAL_ERROR", "Recording download offer returned an invalid status.");
      return { id: requiredString(row.id, "Recording download offer returned no ID."), status };
    },

    /** Platform-only review. Approved terms are immutable on the order. */
    async reviewOffer(input: {
      offerId: string;
      status: Extract<RecordingDownloadOfferStatus, "approved" | "paused" | "removed">;
      pricePaise?: number | null;
      licenseVersion?: string | null;
      reason: string;
    }): Promise<{
      id: string;
      status: RecordingDownloadOfferStatus;
      pricePaise: number | null;
      licenseVersion: string | null;
    }> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_review_recording_download_offer", {
        p_offer_id: input.offerId,
        p_status: input.status,
        p_price_paise: input.pricePaise ?? null,
        p_license_version: input.licenseVersion ?? null,
        p_reason: input.reason,
      });
      assertOk(error);
      const row = rawObject(data);
      const status = offerStatus(row.status);
      if (!status) throw new DataError("INTERNAL_ERROR", "Recording download review returned an invalid status.");
      return {
        id: requiredString(row.id, "Recording download review returned no ID."),
        status,
        pricePaise: nullableNumber(row.price_paise),
        licenseVersion: nullableString(row.license_version),
      };
    },

    /** Learner/mentor-safe projection. No path, URL, order or other buyer data. */
    async offerForViewer(recordingId: string): Promise<RecordingDownloadOfferState> {
      const sb = await client();
      const { data, error } = await sb.rpc("recording_download_offer_for_viewer", {
        p_recording_id: recordingId,
      });
      assertOk(error);
      return offerStateFrom(data);
    },

    /** Opens or resumes the standalone digital-product order before a gateway bind. */
    async beginOrder(recordingId: string): Promise<RecordingDownloadOrder> {
      const sb = await client();
      const { data, error } = await sb.rpc("begin_recording_download_order", {
        p_recording_id: recordingId,
      });
      assertOk(error);
      return orderFrom(data);
    },

    /** Binds exactly one provider order ID to the buyer's standalone order. */
    async bindGatewayOrder(input: {
      orderId: string;
      gatewayOrderId: string;
      gateway: string | null;
    }): Promise<RecordingDownloadOrder> {
      const sb = await client();
      const { data, error } = await sb.rpc("bind_recording_download_gateway_order", {
        p_order_id: input.orderId,
        p_gateway_order_id: input.gatewayOrderId,
        p_gateway: input.gateway,
      });
      assertOk(error);
      return orderFrom({ ...rawObject(data), status: "created" });
    },

    /** Platform-only individual revocation for a concrete rights/safety incident. */
    async revokeGrant(input: {
      recordingId: string;
      buyerId: string;
      reason: string;
    }): Promise<RecordingDownloadGrantRevocation> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_revoke_recording_download_grant", {
        p_recording_id: input.recordingId,
        p_buyer_id: input.buyerId,
        p_reason: input.reason,
      });
      assertOk(error);
      const row = rawObject(data);
      return {
        grantId: requiredString(row.grant_id, "Recording download revocation returned no grant ID."),
        revoked: row.revoked === true,
        alreadyRevoked: row.already_revoked === true,
      };
    },

    async grantStatus(recordingId: string): Promise<RecordingDownloadGrantStatus> {
      const sb = await client();
      const { data, error } = await sb.rpc("recording_download_grant_status", {
        p_recording_id: recordingId,
      });
      assertOk(error);
      const row = rawObject(data);
      return { enabled: row.enabled === true, granted: row.granted === true };
    },

    /** SERVICE ROLE ONLY. Do not put its result in a JSON response. */
    async serverDownload(recordingId: string, buyerId: string): Promise<RecordingDownloadServerFile> {
      const sb = await client();
      const { data, error } = await sb.rpc("recording_download_for_server", {
        p_recording_id: recordingId,
        p_buyer_id: buyerId,
      });
      assertOk(error);
      const row = rawObject(data);
      const resolvedRecordingId = requiredString(row.recording_id, "Recording download resolver returned no recording ID.");
      if (resolvedRecordingId !== recordingId) {
        throw new DataError("INTERNAL_ERROR", "Recording download resolver returned the wrong recording.");
      }
      return {
        recordingId: resolvedRecordingId,
        storagePath: requiredString(row.storage_path, "Recording download resolver returned no storage path."),
      };
    },

    /** SERVICE ROLE ONLY. Provider-authenticated capture; safe on retries. */
    async recordGatewayEvent(input: {
      gateway: string;
      externalEventId: string;
      gatewayOrderId: string;
      eventType: string;
      amountPaise: number;
      gatewayPaymentId?: string | null;
    }): Promise<RecordingDownloadGatewayCapture> {
      const sb = await client();
      const { data, error } = await sb.rpc("record_recording_download_gateway_event", {
        p_gateway: input.gateway,
        p_external_event_id: input.externalEventId,
        p_gateway_order_id: input.gatewayOrderId,
        p_event_type: input.eventType,
        p_amount_paise: input.amountPaise,
        p_gateway_payment_id: input.gatewayPaymentId ?? null,
      });
      assertOk(error);
      const row = rawObject(data);
      return {
        matched: row.matched === true,
        duplicate: row.duplicate === true,
        movedMoney: row.moved_money === true,
        orderId: nullableString(row.order_id),
        grantId: nullableString(row.grant_id),
      };
    },
  };
}

export type RecordingDownloadsRepo = ReturnType<typeof recordingDownloadsRepo>;
