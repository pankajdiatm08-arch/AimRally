/**
 * 294 — local mirror of the paid recording-download ledger.
 *
 * This deliberately is not a thin wrapper around `payment_orders`. A class
 * seat, its refund rules and a mentor payout are a different commercial
 * product from a personal offline recording licence. The production
 * migration enforces that separation with private tables and RPCs; this
 * module gives offline development the same vocabulary and refusals.
 */
import { randomUUID } from "crypto";
import { parseProviderId } from "@/lib/payments/registry";
import type { MockStore, Row } from "./store";

type RpcResult = { data: unknown; error: { message: string } | null };
type Caller = { serviceRole?: boolean };

export type RecordingDownloadHelpers = {
  /** Mirrors 296: resolve the role implied by the action, not active_role. */
  flagOnForRole: (key: string, userId: string | null, role: "learner" | "mentor") => boolean;
  requireScope: (scope: string) => RpcResult | null;
  isMentorOf: (sessionId: string, userId: string | null) => boolean;
  writeAudit: (entry: Row) => void;
};

const ok = (data: unknown): RpcResult => ({ data, error: null });
const fail = (message: string): RpcResult => ({ data: null, error: { message } });
const nowIso = () => new Date().toISOString();
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const nullableText = (value: unknown): string | null => {
  const valueText = text(value);
  return valueText || null;
};
const integer = (value: unknown): number | null => {
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
};
const inRange = (value: number | null, lower: number, upper: number) =>
  value !== null && value >= lower && value <= upper;
const downloadFlagsOn = (
  helpers: RecordingDownloadHelpers,
  uid: string | null,
  role: "learner" | "mentor",
) => helpers.flagOnForRole("enableRecordingDownloads", uid, role);
const checkoutFlagsOn = (helpers: RecordingDownloadHelpers, uid: string | null) =>
  downloadFlagsOn(helpers, uid, "learner") && helpers.flagOnForRole("enablePayments", uid, "learner");

function recordingFor(store: MockStore, recordingId: string): Row | undefined {
  return store.rows("session_recordings").find((row) => row.id === recordingId);
}

function recordingAvailable(row: Row | undefined): row is Row {
  if (!row || row.visible !== true || row.storage_deleted_at != null) return false;
  const until = Date.parse(String(row.available_until ?? ""));
  return Number.isFinite(until) && until > Date.now();
}

/** Exactly mirrors the SQL predicate: mentor OR a marked-attended learner. */
function playbackEligible(store: MockStore, recordingId: string, userId: string | null): boolean {
  if (!userId) return false;
  const recording = recordingFor(store, recordingId);
  if (!recordingAvailable(recording)) return false;
  const sessionId = String(recording.session_id ?? "");
  const mentor = store.rows("sessions").some((session) => session.id === sessionId && session.mentor_id === userId);
  if (mentor) return true;
  return store.rows("session_participants").some((participant) =>
    participant.session_id === sessionId && participant.user_id === userId && participant.attended === true,
  );
}

function offerFor(store: MockStore, recordingId: string): Row | undefined {
  return store.rows("recording_download_offers").find((row) => row.recording_id === recordingId);
}

function activeGrant(store: MockStore, recordingId: string, buyerId: string): Row | undefined {
  return store.rows("recording_download_grants").find((grant) =>
    grant.recording_id === recordingId && grant.buyer_id === buyerId && grant.revoked_at == null,
  );
}

function configuredSettings(store: MockStore): Row {
  let settings = store.rows("recording_download_settings").find((row) => row.id === true);
  if (!settings) {
    settings = { id: true, default_price_paise: null, default_license: null, updated_by: null, updated_at: nowIso() };
    store.rows("recording_download_settings").push(settings);
    store.persist("recording_download_settings");
  }
  return settings;
}

function settingsPayload(settings: Row): Row {
  const price = integer(settings.default_price_paise);
  const license = nullableText(settings.default_license);
  return {
    default_price_paise: price,
    default_license: license,
    configured: price !== null && license !== null,
    updated_at: settings.updated_at ?? null,
  };
}

function settingsForAdmin(store: MockStore, helpers: RecordingDownloadHelpers): RpcResult {
  const denied = helpers.requireScope("platform");
  if (denied) return denied;
  return ok(settingsPayload(configuredSettings(store)));
}

function setSettings(
  store: MockStore,
  params: Record<string, unknown>,
  uid: string | null,
  helpers: RecordingDownloadHelpers,
): RpcResult {
  const denied = helpers.requireScope("platform");
  if (denied) return denied;
  const reason = nullableText(params.p_reason);
  const priceRaw = params.p_default_price_paise;
  const price = priceRaw == null ? null : integer(priceRaw);
  const license = nullableText(params.p_default_license);
  if (!reason || reason.length < 3 || reason.length > 500) return fail("REASON_REQUIRED");
  if (priceRaw != null && !inRange(price, 100, 5_000_000)) return fail("VALIDATION_FAILED");
  if (license !== null && (license.length < 3 || license.length > 120)) return fail("VALIDATION_FAILED");

  const settings = configuredSettings(store);
  const before = { defaultPricePaise: integer(settings.default_price_paise), defaultLicense: nullableText(settings.default_license) };
  Object.assign(settings, {
    default_price_paise: price,
    default_license: license,
    updated_by: uid,
    updated_at: nowIso(),
  });
  store.persist("recording_download_settings");
  helpers.writeAudit({
    actor_id: uid,
    actor_role: "admin",
    action: "recording_download.settings_updated",
    entity_type: "recording_download_settings",
    entity_id: "default",
    reason,
    metadata: { before, after: { defaultPricePaise: price, defaultLicense: license } },
  });
  return ok(settingsPayload(settings));
}

function submitOffer(
  store: MockStore,
  params: Record<string, unknown>,
  uid: string | null,
  helpers: RecordingDownloadHelpers,
): RpcResult {
  if (!uid) return fail("UNAUTHENTICATED");
  const recordingId = text(params.p_recording_id);
  const suggestedRaw = params.p_suggested_price_paise;
  const suggested = suggestedRaw == null ? null : integer(suggestedRaw);
  if (suggestedRaw != null && !inRange(suggested, 100, 5_000_000)) return fail("VALIDATION_FAILED");
  if (params.p_rights_confirmed !== true) return fail("RIGHTS_CONFIRMATION_REQUIRED");

  const recording = recordingFor(store, recordingId);
  if (!recording) return fail("FORBIDDEN");
  const sessionId = String(recording.session_id ?? "");
  if (!helpers.isMentorOf(sessionId, uid)) return fail("FORBIDDEN");
  // The parent capability is sufficient for a mentor to prepare an offer;
  // the child flag only controls buyer visibility and checkout.
  if (!helpers.flagOnForRole("enableRecordings", uid, "mentor")) return fail("FEATURE_DISABLED");
  if (!recordingAvailable(recording)) return fail("RECORDING_UNAVAILABLE");

  const time = nowIso();
  let offer = offerFor(store, recordingId);
  if (offer && offer.mentor_id !== uid) return fail("FORBIDDEN");
  if (offer) {
    Object.assign(offer, {
      status: "submitted",
      suggested_price_paise: suggested,
      rights_confirmed_at: offer.rights_confirmed_at ?? time,
      rights_confirmed_by: offer.rights_confirmed_by ?? uid,
      submitted_at: time,
      reviewed_at: null,
      reviewed_by: null,
      review_reason: null,
      price_paise: null,
      license_version: null,
      updated_at: time,
    });
  } else {
    offer = {
      id: randomUUID(),
      recording_id: recordingId,
      session_id: sessionId,
      mentor_id: uid,
      status: "submitted",
      suggested_price_paise: suggested,
      price_paise: null,
      license_version: null,
      rights_confirmed_at: time,
      rights_confirmed_by: uid,
      submitted_at: time,
      reviewed_at: null,
      reviewed_by: null,
      review_reason: null,
      created_at: time,
      updated_at: time,
    };
    store.rows("recording_download_offers").push(offer);
  }
  store.persist("recording_download_offers");
  helpers.writeAudit({
    actor_id: uid,
    actor_role: "mentor",
    action: "recording_download.offer_submitted",
    entity_type: "recording_download_offer",
    entity_id: String(offer.id),
    metadata: { recording_id: recordingId, suggested_price_paise: suggested },
  });
  return ok({ id: offer.id, status: offer.status });
}

function reviewOffer(
  store: MockStore,
  params: Record<string, unknown>,
  uid: string | null,
  helpers: RecordingDownloadHelpers,
): RpcResult {
  const denied = helpers.requireScope("platform");
  if (denied) return denied;
  const offerId = text(params.p_offer_id);
  const status = text(params.p_status).toLowerCase();
  const reason = nullableText(params.p_reason);
  const requestedPriceRaw = params.p_price_paise;
  const requestedPrice = requestedPriceRaw == null ? null : integer(requestedPriceRaw);
  const requestedLicense = nullableText(params.p_license_version);
  if (!["approved", "paused", "removed"].includes(status)) return fail("VALIDATION_FAILED");
  if (!reason || reason.length < 3 || reason.length > 500) return fail("REASON_REQUIRED");

  const offer = store.rows("recording_download_offers").find((row) => row.id === offerId);
  if (!offer) return fail("NOT_FOUND");

  let price: number | null = null;
  let license: string | null = null;
  if (status === "approved") {
    if (offer.status !== "submitted" || offer.rights_confirmed_at == null) return fail("CONFLICT");
    if (!recordingAvailable(recordingFor(store, String(offer.recording_id)))) return fail("RECORDING_UNAVAILABLE");
    const settings = configuredSettings(store);
    price = requestedPrice ?? integer(settings.default_price_paise);
    license = requestedLicense ?? nullableText(settings.default_license);
    if (price === null || license === null) return fail("DOWNLOAD_COMMERCE_NOT_CONFIGURED");
    if (!inRange(price, 100, 5_000_000) || license.length < 3 || license.length > 120) return fail("VALIDATION_FAILED");
  }

  Object.assign(offer, {
    status,
    price_paise: price,
    license_version: license,
    reviewed_at: nowIso(),
    reviewed_by: uid,
    review_reason: reason,
    updated_at: nowIso(),
  });
  store.persist("recording_download_offers");
  helpers.writeAudit({
    actor_id: uid,
    actor_role: "admin",
    action: "recording_download.offer_reviewed",
    entity_type: "recording_download_offer",
    entity_id: String(offer.id),
    reason,
    metadata: { status, price_paise: price, recording_id: offer.recording_id },
  });
  return ok({ id: offer.id, status, price_paise: price, license_version: license });
}

/** Bounded platform review projection; raw order/buyer rows remain private. */
function offersForAdmin(store: MockStore, helpers: RecordingDownloadHelpers): RpcResult {
  const denied = helpers.requireScope("platform");
  if (denied) return denied;
  const offers = store.rows("recording_download_offers")
    .map((offer) => {
      const mentor = store.rows("profiles").find((profile) => profile.id === offer.mentor_id);
      const session = store.rows("sessions").find((candidate) => candidate.id === offer.session_id);
      const activeGrantCount = store.rows("recording_download_grants").filter((grant) =>
        grant.recording_id === offer.recording_id && grant.revoked_at == null,
      ).length;
      return {
        id: offer.id,
        recording_id: offer.recording_id,
        session_id: offer.session_id,
        mentor_id: offer.mentor_id,
        mentor_name: mentor?.full_name ?? null,
        session_title: session?.title ?? null,
        status: offer.status,
        suggested_price_paise: integer(offer.suggested_price_paise),
        price_paise: integer(offer.price_paise),
        license_version: nullableText(offer.license_version),
        rights_confirmed_at: offer.rights_confirmed_at ?? null,
        submitted_at: offer.submitted_at ?? null,
        reviewed_at: offer.reviewed_at ?? null,
        review_reason: nullableText(offer.review_reason),
        created_at: offer.created_at ?? null,
        updated_at: offer.updated_at ?? null,
        active_grant_count: activeGrantCount,
      };
    })
    .sort((left, right) => String(right.updated_at ?? "").localeCompare(String(left.updated_at ?? "")));
  return ok(offers);
}

function revokeGrant(
  store: MockStore,
  params: Record<string, unknown>,
  uid: string | null,
  helpers: RecordingDownloadHelpers,
): RpcResult {
  const denied = helpers.requireScope("platform");
  if (denied) return denied;
  const recordingId = text(params.p_recording_id);
  const buyerId = text(params.p_buyer_id);
  const reason = nullableText(params.p_reason);
  if (!reason || reason.length < 3 || reason.length > 500) return fail("REASON_REQUIRED");
  const grant = store.rows("recording_download_grants").find((candidate) =>
    candidate.recording_id === recordingId && candidate.buyer_id === buyerId,
  );
  if (!grant) return fail("NOT_FOUND");
  if (grant.revoked_at != null) return ok({ grant_id: grant.id, revoked: true, already_revoked: true });
  Object.assign(grant, { revoked_at: nowIso(), revoked_by: uid, revoke_reason: reason });
  store.persist("recording_download_grants");
  helpers.writeAudit({
    actor_id: uid,
    actor_role: "admin",
    action: "recording_download.grant_revoked",
    entity_type: "recording_download_grant",
    entity_id: String(grant.id),
    reason,
    metadata: { recording_id: recordingId, buyer_id: buyerId, order_id: grant.order_id },
  });
  return ok({ grant_id: grant.id, revoked: true, already_revoked: false });
}

function viewerOffer(store: MockStore, params: Record<string, unknown>, uid: string | null, helpers: RecordingDownloadHelpers): RpcResult {
  if (!uid) return fail("UNAUTHENTICATED");
  const recordingId = text(params.p_recording_id);
  const recording = recordingFor(store, recordingId);
  const isMentor = Boolean(recording && helpers.isMentorOf(String(recording.session_id), uid));
  if (!downloadFlagsOn(helpers, uid, isMentor ? "mentor" : "learner")) return ok({ enabled: false });
  if (!isMentor && !playbackEligible(store, recordingId, uid)) return ok({ enabled: true, available: false });
  const offer = offerFor(store, recordingId);
  if (!offer) return ok({ enabled: true, available: false });
  if (isMentor) {
    return ok({
      enabled: true,
      available: false,
      mentor_offer: true,
      status: offer.status,
      suggested_price_paise: integer(offer.suggested_price_paise),
      price_paise: integer(offer.price_paise),
      license_version: nullableText(offer.license_version),
      review_reason: nullableText(offer.review_reason),
    });
  }
  const granted = Boolean(activeGrant(store, recordingId, uid));
  if (offer.status !== "approved" && !granted) return ok({ enabled: true, available: false });
  const approved = offer.status === "approved";
  return ok({
    enabled: true,
    available: true,
    granted,
    purchasable: approved && !granted && helpers.flagOnForRole("enablePayments", uid, "learner"),
    price_paise: approved ? integer(offer.price_paise) : null,
    license_version: approved ? nullableText(offer.license_version) : null,
  });
}

function beginOrder(store: MockStore, params: Record<string, unknown>, uid: string | null, helpers: RecordingDownloadHelpers): RpcResult {
  if (!uid) return fail("UNAUTHENTICATED");
  if (!checkoutFlagsOn(helpers, uid)) return fail("FEATURE_DISABLED");
  const recordingId = text(params.p_recording_id);
  if (!playbackEligible(store, recordingId, uid)) return fail("FORBIDDEN");
  const offer = offerFor(store, recordingId);
  if (!offer || offer.status !== "approved") return fail("NOT_FOUND");
  const price = integer(offer.price_paise);
  const license = nullableText(offer.license_version);
  if (!inRange(price, 100, 5_000_000) || !license) return fail("DOWNLOAD_COMMERCE_NOT_CONFIGURED");

  const existing = store.rows("recording_download_orders").find((row) => row.buyer_id === uid && row.recording_id === recordingId);
  if (existing) {
    if (existing.status === "captured") {
      return ok({ order_id: existing.id, status: "captured", amount_paise: existing.amount_paise, gateway_order_id: existing.gateway_order_id });
    }
    if (existing.status === "cancelled") return fail("CONFLICT");
    return ok({
      order_id: existing.id,
      status: existing.status,
      amount_paise: existing.amount_paise,
      gateway_order_id: existing.gateway_order_id,
      gateway: existing.gateway,
    });
  }

  const time = nowIso();
  const order: Row = {
    id: randomUUID(), offer_id: offer.id, recording_id: recordingId, buyer_id: uid,
    amount_paise: price, license_version: license, status: "created", gateway: null,
    gateway_order_id: null, gateway_payment_id: null, captured_at: null,
    created_at: time, updated_at: time,
  };
  store.rows("recording_download_orders").push(order);
  store.persist("recording_download_orders");
  helpers.writeAudit({
    actor_id: uid,
    actor_role: "learner",
    action: "recording_download.order_started",
    entity_type: "recording_download_order",
    entity_id: String(order.id),
    metadata: { recording_id: recordingId, amount_paise: price },
  });
  return ok({ order_id: order.id, status: "created", amount_paise: price, gateway_order_id: null, gateway: null });
}

function bindGatewayOrder(store: MockStore, params: Record<string, unknown>, uid: string | null, helpers: RecordingDownloadHelpers): RpcResult {
  if (!uid) return fail("UNAUTHENTICATED");
  if (!checkoutFlagsOn(helpers, uid)) return fail("FEATURE_DISABLED");
  const orderId = text(params.p_order_id);
  const gatewayOrderId = nullableText(params.p_gateway_order_id);
  const gateway = nullableText(params.p_gateway)?.toLowerCase() ?? null;
  if (!gatewayOrderId || gatewayOrderId.length < 4 || gatewayOrderId.length > 180) return fail("VALIDATION_FAILED");
  if (gateway && !parseProviderId(gateway)) return fail("VALIDATION_FAILED");
  const order = store.rows("recording_download_orders").find((row) => row.id === orderId);
  if (!order) return fail("NOT_FOUND");
  if (order.buyer_id !== uid) return fail("FORBIDDEN");
  if (order.status !== "created") return fail("CONFLICT");
  if (order.gateway_order_id != null && order.gateway_order_id !== gatewayOrderId) return fail("GATEWAY_BINDING_CONFLICT");
  const boundElsewhere = store.rows("recording_download_orders").some((candidate) => candidate.id !== orderId && candidate.gateway_order_id === gatewayOrderId);
  if (boundElsewhere) return fail("GATEWAY_BINDING_CONFLICT");
  Object.assign(order, { gateway_order_id: gatewayOrderId, gateway: gateway ?? order.gateway ?? null, updated_at: nowIso() });
  store.persist("recording_download_orders");
  return ok({ order_id: order.id, gateway_order_id: order.gateway_order_id, amount_paise: order.amount_paise, gateway: order.gateway });
}

function grantStatus(store: MockStore, params: Record<string, unknown>, uid: string | null, helpers: RecordingDownloadHelpers): RpcResult {
  if (!uid) return fail("UNAUTHENTICATED");
  if (!downloadFlagsOn(helpers, uid, "learner")) return ok({ enabled: false, granted: false });
  const recordingId = text(params.p_recording_id);
  return ok({ enabled: true, granted: Boolean(activeGrant(store, recordingId, uid) && recordingAvailable(recordingFor(store, recordingId))) });
}

function serverRecording(store: MockStore, params: Record<string, unknown>, caller: Caller): RpcResult {
  if (caller.serviceRole !== true) return fail("FORBIDDEN");
  const recordingId = text(params.p_recording_id);
  const buyerId = text(params.p_buyer_id);
  if (!activeGrant(store, recordingId, buyerId)) return fail("FORBIDDEN");
  const recording = recordingFor(store, recordingId);
  if (!recordingAvailable(recording)) return fail("NOT_FOUND");
  return ok({ storage_path: recording.storage_path, recording_id: recording.id });
}

function recordGatewayEvent(
  store: MockStore,
  params: Record<string, unknown>,
  caller: Caller,
  helpers: RecordingDownloadHelpers,
): RpcResult {
  if (caller.serviceRole !== true) return fail("FORBIDDEN");
  const gateway = nullableText(params.p_gateway)?.toLowerCase() ?? null;
  const eventId = nullableText(params.p_external_event_id);
  const gatewayOrderId = nullableText(params.p_gateway_order_id);
  const eventType = nullableText(params.p_event_type);
  const amount = integer(params.p_amount_paise);
  const paymentId = nullableText(params.p_gateway_payment_id);
  if (!gateway || gateway.length < 2 || gateway.length > 40 || !eventId || eventId.length < 3 || eventId.length > 240
    || !gatewayOrderId || gatewayOrderId.length < 4 || gatewayOrderId.length > 180 || !eventType || eventType.length < 3 || eventType.length > 120
    || amount === null || amount < 0 || (paymentId !== null && (paymentId.length < 4 || paymentId.length > 180))) {
    return fail("VALIDATION_FAILED");
  }
  const order = store.rows("recording_download_orders").find((candidate) => candidate.gateway_order_id === gatewayOrderId);
  // 295 changed this ordering: a class-seat event must not be claimed by
  // the download ledger. The central webhook dispatcher can therefore pass
  // it safely to class payments after this says `matched: false`.
  if (!order) return ok({ matched: false, duplicate: false, moved_money: false, order_id: null });
  if (order.gateway != null && order.gateway !== gateway) return fail("CONFLICT");
  if (integer(order.amount_paise) !== amount) return fail("CONFLICT");
  // In Postgres a later refusal rolls the event insert back with the
  // transaction. Check the terminal state before mutating the in-memory
  // ledger so the mock never leaves a phantom event behind.
  if (["payment.captured", "order.paid"].includes(eventType)
    && order.status !== "created" && order.status !== "captured") return fail("CONFLICT");

  const events = store.rows("recording_download_gateway_events");
  let event = events.find((candidate) => candidate.gateway === gateway && candidate.external_event_id === eventId);
  if (event && event.order_id != null) {
    if (event.order_id !== order.id) return fail("CONFLICT");
    return ok({ matched: true, duplicate: true, moved_money: false, order_id: order.id });
  }
  if (event) {
    // A legacy 294 unmatched event may exist. Claim it only for the now
    // matched order and process it in this invocation.
    event.order_id = order.id;
  } else {
    event = {
      id: randomUUID(), gateway, external_event_id: eventId, gateway_order_id: gatewayOrderId,
      event_type: eventType, amount_paise: amount, order_id: order.id, received_at: nowIso(),
    };
    events.push(event);
  }
  if (!["payment.captured", "order.paid"].includes(eventType)) {
    store.persist("recording_download_gateway_events");
    return ok({ matched: true, duplicate: false, moved_money: false, order_id: order.id });
  }
  if (order.status === "captured") {
    store.persist("recording_download_gateway_events");
    return ok({ matched: true, duplicate: false, moved_money: false, order_id: order.id });
  }
  if (order.status !== "created") return fail("CONFLICT");

  Object.assign(order, {
    status: "captured", captured_at: nowIso(), gateway: order.gateway ?? gateway,
    gateway_payment_id: paymentId ?? order.gateway_payment_id ?? null, updated_at: nowIso(),
  });
  let grant = store.rows("recording_download_grants").find((candidate) => candidate.order_id === order.id);
  if (!grant) {
    grant = {
      id: randomUUID(), order_id: order.id, recording_id: order.recording_id, buyer_id: order.buyer_id,
      granted_at: nowIso(), revoked_at: null, revoked_by: null, revoke_reason: null,
    };
    store.rows("recording_download_grants").push(grant);
  }
  store.persist("recording_download_gateway_events");
  store.persist("recording_download_orders");
  store.persist("recording_download_grants");
  helpers.writeAudit({
    actor_id: String(order.buyer_id), actor_role: "learner", action: "recording_download.captured",
    entity_type: "recording_download_order", entity_id: String(order.id),
    metadata: {
      gateway, gateway_order_id: gatewayOrderId, gateway_payment_id: paymentId,
      grant_id: grant.id, amount_paise: order.amount_paise,
    },
  });
  return ok({ matched: true, duplicate: false, moved_money: true, order_id: order.id, grant_id: grant.id });
}

/** One dispatcher entry keeps the giant mock RPC switch readable. */
export function recordingDownloadsRpcMock(
  store: MockStore,
  name: string,
  params: Record<string, unknown>,
  uid: string | null,
  caller: Caller,
  helpers: RecordingDownloadHelpers,
): RpcResult {
  switch (name) {
    case "recording_download_settings_for_admin": return settingsForAdmin(store, helpers);
    case "admin_set_recording_download_settings": return setSettings(store, params, uid, helpers);
    case "submit_recording_download_offer": return submitOffer(store, params, uid, helpers);
    case "admin_review_recording_download_offer": return reviewOffer(store, params, uid, helpers);
    case "recording_download_offers_for_admin": return offersForAdmin(store, helpers);
    case "admin_revoke_recording_download_grant": return revokeGrant(store, params, uid, helpers);
    case "recording_download_offer_for_viewer": return viewerOffer(store, params, uid, helpers);
    case "begin_recording_download_order": return beginOrder(store, params, uid, helpers);
    case "bind_recording_download_gateway_order": return bindGatewayOrder(store, params, uid, helpers);
    case "recording_download_grant_status": return grantStatus(store, params, uid, helpers);
    case "recording_download_for_server": return serverRecording(store, params, caller);
    case "record_recording_download_gateway_event": return recordGatewayEvent(store, params, caller, helpers);
    default: return fail("NOT_FOUND");
  }
}
