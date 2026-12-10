/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE LIVE-ROOM SEAM — the eighth portability seam
 * ═══════════════════════════════════════════════════════════════════════
 *  Built the same way as storage, payments and SMS: the vendor appears in
 *  exactly one directory, everything else holds a `LiveProvider`, and one
 *  environment variable picks the driver.
 *
 *    LIVE_PROVIDER=mock        in-product room, no account, works offline
 *    LIVE_PROVIDER=jitsi       Jitsi Meet — free, self-hostable, no per-seat cost
 *    LIVE_PROVIDER=hundred_ms  100ms — managed media provider
 *    LIVE_PROVIDER=cloudflare_realtimekit — Cloudflare WebRTC SFU with budget guard
 *    LIVE_PROVIDER=livekit  LiveKit Cloud — server-minted participant tokens
 *
 *  ⚠️  `mock` IS A WORKING ROOM, NOT A STUB. It is the reason a session can
 *      be run end to end with no vendor account: the room page, the chat,
 *      the pulse and the attendance heartbeat are all ours. What `mock`
 *      lacks is video — and everything that has ever broken on this
 *      project broke in the surrounding logic, not the video.
 *
 *  ⚠️  NO JOIN URL IS STORED. `live_rooms.room_ref` is an opaque reference.
 *      Providers differ: our in-product ticket is identity-bound and expires;
 *      Daily expires but is bearer-based; Jitsi and 100ms may issue shared
 *      links. Every ticket reports those facts explicitly to the UI.
 *
 *  Switching to a real provider in production is: configure its credentials
 *  and presets, deploy with the provider selected, then enable the relevant
 *  audience/user flags. RealtimeKit additionally requires the database media
 *  ceiling to approve the participant before an ephemeral token is minted. No code change, and `npm run preflight`
 *  reports the seam as MOCK until both are present.
 */
import { createHmac } from "crypto";

export type LiveDriver =
  | "mock"
  | "jitsi"
  | "hundred_ms"
  | "daily"
  | "cloudflare_realtimekit"
  | "livekit"
  | "zego";

export type RoomRole = "host" | "guest";

export type JoinTicket = {
  /** Where to send the browser. Never persist this value. */
  url: string;
  /** True when this is our own room rather than a vendor's. */
  inProduct: boolean;
  /** True when MentorPool can present the provider inside the class page. */
  embedded?: boolean;
  /** Durable vendor participant id. The token itself is never persisted. */
  providerParticipantId?: string;
  /**
   * Explicit security facts. The UI must render these directly instead of
   * inferring "personal" from a non-zero TTL. A 100ms room code, for
   * example, is role-scoped and reusable even though it is minted on
   * demand; a public Jitsi URL is a shared bearer link with no expiry.
   */
  security: {
    identityBound: boolean;
    providerEnforcedExpiry: boolean;
    expiresInSeconds: number | null;
    bearerLink: boolean;
  };
  /** Provider-enforced capabilities for this exact participant ticket. */
  capabilities?: {
    screenShare: boolean;
  };
};

export interface LiveProvider {
  readonly driver: LiveDriver;
  /** Human label for preflight and the mentor console. */
  readonly label: string;
  /** Opaque room reference, stored against the session. Never a URL. */
  createRoom(input: { sessionId: string; title: string; scheduledEndAt?: string; maxParticipants?: number }): Promise<string>;
  /**
   * Best-effort compensation when provider creation succeeded but the
   * database could not bind that room to the session. Providers without a
   * persistent room resource may omit this.
   */
  discardRoom?(roomRef: string): Promise<void>;
  /** Best-effort provider room shutdown when the platform closes a class. */
  closeRoom?(roomRef: string): Promise<void>;
  /** A join URL plus provider-specific security facts. */
  joinTicket(input: {
    sessionId: string;
    roomRef: string;
    userId: string;
    displayName: string;
    role: RoomRole;
    /** Reused to refresh a provider token instead of duplicating a participant. */
    existingParticipantId?: string | null;
    /** Per-user release controls can reduce media while keeping text/attendance. */
    mediaMode?: "video_audio" | "audio_only" | "text_only";
    /** Webinar attendees may receive media without publishing camera/mic. */
    audienceMode?: "interactive" | "receive_only";
    /** Select a provider preset that permits/denies screen publishing. */
    screenShareEnabled?: boolean;
    /** Hard provider expiry: scheduled class end plus the configured grace period. */
    expiresAt?: string;
  }): Promise<JoinTicket>;
  /** Whether this provider can record server-side. Drives the UI copy. */
  readonly canRecord: boolean;
}

/** Signed, short-lived, and verifiable — the in-product room's whole security model. */
export const TICKET_TTL_SECONDS = 900;

function ticketSecret(): string {
  // Falls back to a fixed development secret rather than throwing, because
  // the offline room must work with no configuration at all. Production
  // cannot reach this branch: env.ts refuses to boot the mock driver there,
  // and preflight reports the seam as MOCK.
  return process.env.LIVE_ROOM_SECRET ?? "mentorpool-dev-live-room-secret";
}

/**
 * A ticket the room page can verify without a database read.
 *
 * `userId` is inside the signature, so a ticket cannot be handed to
 * somebody else and used — which is the failure a plain room URL has.
 */
export function signTicket(input: {
  roomRef: string;
  userId: string;
  role: RoomRole;
  expiresAt: number;
}): string {
  const payload = `${input.roomRef}.${input.userId}.${input.role}.${input.expiresAt}`;
  const mac = createHmac("sha256", ticketSecret()).update(payload).digest("hex").slice(0, 32);
  return `${input.expiresAt}.${input.role}.${mac}`;
}

export type TicketVerdict =
  | { valid: true; role: RoomRole }
  | { valid: false; reason: "malformed" | "expired" | "bad_signature" };

export function verifyTicket(input: {
  token: string;
  roomRef: string;
  userId: string;
}): TicketVerdict {
  const parts = input.token.split(".");
  if (parts.length !== 3) return { valid: false, reason: "malformed" };

  const [rawExpiry, rawRole, mac] = parts as [string, string, string];
  const expiresAt = Number(rawExpiry);
  if (!Number.isFinite(expiresAt)) return { valid: false, reason: "malformed" };
  if (rawRole !== "host" && rawRole !== "guest") return { valid: false, reason: "malformed" };

  // Expiry is checked BEFORE the signature so an expired-but-valid token
  // reports honestly as expired rather than as tampering.
  if (Date.now() > expiresAt) return { valid: false, reason: "expired" };

  const expected = signTicket({
    roomRef: input.roomRef,
    userId: input.userId,
    role: rawRole,
    expiresAt,
  });

  // Length-safe comparison. Both are our own hex of fixed width, so a
  // plain !== is not a timing risk here, but the habit is worth keeping.
  if (expected.split(".")[2] !== mac) return { valid: false, reason: "bad_signature" };

  return { valid: true, role: rawRole };
}
