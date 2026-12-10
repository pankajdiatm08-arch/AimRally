import { ok, fail, failFromError, failDisabled } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { closeLiveRoom, discardLiveRoom, live, openLiveRoom } from "@/lib/live";
import { mintLiveJoin, resolveLiveFlags } from "@/lib/live/access";
import { claimCurrentLiveDevice, persistLiveDeviceCookie } from "@/lib/live/deviceGate";
import { liveRoomExpiresAt } from "@/lib/sessions/classState";

export const dynamic = "force-dynamic";

/**
 * Which browser this is. Opaque and random — see the note at the claim call
 * for why this is not a fingerprint.
 *
 * `httpOnly` so page scripts cannot read or forge it, and `sameSite: "lax"`
 * so it survives a normal navigation back into a class. Not `secure` in
 * development, or it would never be set over plain http on localhost and the
 * guardrail would be untestable locally — the exact shape of defect that has
 * shipped in this repo before.
 */
/**
 * The room, and a join ticket for THIS caller. Ticket refreshes and the
 * server-rendered page share `mintLiveJoin`, so reconnect cannot bypass the
 * same media flags, webinar restrictions or budget guard used at first load.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const identity = await getIdentity();
    if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
    const [liveSessionsEnabled, externalHandoffEnabled] = await Promise.all([
      isEnabled("enableLiveSessions"),
      isEnabled("enableExternalMeetingHandoff"),
    ]);

    const data = store();
    const session = await data.sessions.summary(id);
    if (!session) return fail("NOT_FOUND", "No such class.", 404);

    const isMentor = session.mentorId === identity.userId;
    const enrolled = await data.sessions.isParticipant(id, identity.userId);
    if (!isMentor && !enrolled) return fail("NOT_A_PARTICIPANT", "You are not on this class.", 403);

    const room = await data.liveDelivery.room(id);
    if (!room || !room.openedAt || room.closedAt) {
      if (!liveSessionsEnabled && !externalHandoffEnabled) return failDisabled();
      return ok({ open: false, isMentor, provider: live().driver });
    }

    // A configured external delivery uses our existing live-room state only
    // as the class/workspace marker. Its bearer URL is resolved by the
    // dedicated POST gateway below, never by this JSON read route.
    if (room.provider === "external") {
      // Once an external class is live, finish it through the same safe
      // workspace even if an operator pauses new external openings. A
      // provider link cannot be recalled from people already in the call.
      return ok({ open: true, isMentor, provider: "external", inProduct: true });
    }

    if (!liveSessionsEnabled) return failDisabled();

    /**
     * ⚠️  ONE DEVICE PER LEARNER — CHECKED BEFORE A TICKET IS MINTED, AND OFF
     *     BY DEFAULT (179).
     *
     *     Sharing a login is permitted deliberately at launch, so this
     *     normally records the device and returns `allowed`. The refusal only
     *     bites when `enableSingleDeviceLiveJoin` is switched on.
     *
     *     Placed BEFORE `mintLiveJoin` on purpose: minting reserves media
     *     budget and issues a provider URL, so refusing afterwards would
     *     spend real money on a join that is then rejected.
     *
     *     The device id is an opaque random value in a first-party cookie —
     *     not a fingerprint. Collecting hardware characteristics to police
     *     seat sharing would be disproportionate under the DPDP Act, and this
     *     is enough: it distinguishes two browsers without identifying
     *     either. Clearing cookies reads as a new device, which is fine.
     *
     *     A failure here must not break the room while the guardrail is off,
     *     so it fails OPEN — but only for the cosmetic case. When the flag is
     *     on, `claimDevice` is the authority and its refusal is returned.
     */
    const claim = await claimCurrentLiveDevice(data, id);

    if (!claim.allowed) {
      const refused = fail(
        "DEVICE_LIMIT_REACHED",
        "This class is already open on another device. Close it there, or wait a minute and try again.",
        409,
      );
      return persistLiveDeviceCookie(refused, claim.deviceId);
    }

    const profile = await data.sessions.profileOf(identity.userId);
    const access = await mintLiveJoin({
      sessionId: id,
      room,
      userId: identity.userId,
      displayName: profile?.fullName ?? "Participant",
      isMentor,
      experienceType: session.experienceType,
      scheduledEndAt: liveRoomExpiresAt(session.scheduledAt, session.durationMinutes),
      cookieHeader: req.headers.get("cookie"),
    });

    const response = ok({
      open: true,
      isMentor,
      provider: access.provider,
      inProduct: access.ticket.inProduct,
      url: access.ticket.url,
      security: access.ticket.security,
      mediaMode: access.mediaMode,
      receiveOnly: access.receiveOnly,
      screenShareAvailable: access.screenShareAvailable,
      /**
       * Surfaced so the room can say "you were moved from another device"
       * rather than leaving somebody wondering why their phone went quiet.
       * `deviceLimit` reports whether the guardrail is even active, which the
       * UI needs to decide whether to explain the rule at all.
       */
      deviceLimit: claim.enforced,
      tookOverDevice: claim.tookOver,
    });
    // Same value back every time, so a returning tab keeps its identity.
    return persistLiveDeviceCookie(response, claim.deviceId);
  } catch (e) {
    return failFromError(e);
  }
}

/** Open the room. Mentor-only, database-leased and provider-compensated. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const identity = await getIdentity();
    if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
    const [liveSessionsEnabled, externalHandoffEnabled] = await Promise.all([
      isEnabled("enableLiveSessions"),
      isEnabled("enableExternalMeetingHandoff"),
    ]);

    const data = store();
    const session = await data.sessions.summary(id);
    if (!session) return fail("NOT_FOUND", "No such class.", 404);
    if (session.mentorId !== identity.userId) return fail("FORBIDDEN", "Only the mentor can open the room.", 403);

    // A configured external room is opened through its own route, which
    // preserves the URL boundary. Do not accidentally create a second native
    // provider room beside the mentor's Zoom/Meet class.
    const external = await data.externalDelivery.status(id).catch(() => null);
    if (external?.configured) {
      if (externalHandoffEnabled) {
        return fail("CONFLICT", "This class is configured for an external video room. Open it from the class page.", 409);
      }
      // Never silently create a second provider room when a paused rollout
      // still has a private external setup saved for this paid class.
      return failDisabled(409);
    }

    if (!liveSessionsEnabled) return failDisabled();

    if (session.pricePaise === 0 && !external?.configured) {
      return fail(
        "FREE_CLASS_EXTERNAL_REQUIRED",
        "Add your Google Meet or Zoom link before opening this free class.",
        409,
      );
    }

    const reservation = await data.liveDelivery.reserveOpenRoom(id);
    if (reservation.state === "existing") return ok({ open: true, provider: reservation.provider });
    if (reservation.state === "opening") return ok({ open: false, opening: true }, 202);

    const flags = await resolveLiveFlags();
    let createdRoom: { driver: string; roomRef: string } | null = null;
    try {
      createdRoom = await openLiveRoom(id, session.title, {
        liveKitEnabled: flags.liveKitEnabled,
        zegoEnabled: flags.zegoEnabled,
        realtimeKitEnabled: flags.realtimeKitEnabled,
        dailyEnabled: flags.dailyEnabled,
        hundredMsEnabled: flags.hundredMsEnabled,
        paidClass: session.pricePaise > 0,
        maxParticipants: session.capacity,
        scheduledEndAt: liveRoomExpiresAt(session.scheduledAt, session.durationMinutes),
        reserveCapacity: session.pricePaise > 0
          ? async (provider) => {
              const sb = await data.liveDelivery.reserveProviderCapacity(id, provider);
              return sb.reserved;
            }
          : undefined,
        releaseCapacity: session.pricePaise > 0
          ? (provider) => data.liveDelivery.releaseProviderCapacity(id, provider)
          : undefined,
        providerFallbackEnabled: flags.providerFallbackEnabled,
        liveVideoEnabled: flags.liveVideoEnabled,
        liveAudioEnabled: flags.liveAudioEnabled,
        textFallbackEnabled: flags.textFallbackEnabled,
      });
      await data.liveDelivery.finalizeOpenRoom({
        sessionId: id,
        token: reservation.token,
        provider: createdRoom.driver,
        roomRef: createdRoom.roomRef,
      });
      return ok({ open: true, provider: createdRoom.driver }, 201);
    } catch (e) {
      if (createdRoom) {
        const persisted = await data.liveDelivery.room(id).catch(() => null);
        const bound = persisted?.openedAt && !persisted.closedAt &&
          persisted.provider === createdRoom.driver && persisted.roomRef === createdRoom.roomRef;
        if (!bound) {
          await discardLiveRoom(createdRoom.driver, createdRoom.roomRef).catch((cleanupError) => {
            console.error(`[live] provider-room compensation failed for ${id}`, cleanupError);
          });
          if (["livekit", "zego", "cloudflare_realtimekit", "daily", "hundred_ms"].includes(createdRoom.driver)) {
            await data.liveDelivery.releaseProviderCapacity(
              id,
              createdRoom.driver as "livekit" | "zego" | "cloudflare_realtimekit" | "daily" | "hundred_ms",
            ).catch((releaseError) => {
              console.error(`[live] provider-capacity release failed for ${id}`, releaseError);
            });
          }
        }
      }
      await data.liveDelivery.releaseOpenRoom(id, reservation.token).catch(() => undefined);
      if (e instanceof Error && e.message === "LIVE_PROVIDER_CAPACITY_FULL") {
        return fail(
          "LIVE_PROVIDER_CAPACITY_FULL",
          "Live classroom capacity is temporarily unavailable. Please try again shortly or contact support.",
          503,
        );
      }
      throw e;
    }
  } catch (e) {
    return failFromError(e);
  }
}

/** Heartbeat: idempotently asserts that this participant is still present. */
export async function PATCH(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const identity = await getIdentity();
    if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
    return ok({ secondsPresent: await store().liveDelivery.heartbeat(id) });
  } catch (e) {
    return failFromError(e);
  }
}

/** Close the room and derive attendance from time actually present. */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const identity = await getIdentity();
    if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
    const data = store();
    const room = await data.liveDelivery.room(id);
    if (!room) return fail("NOT_FOUND", "No such class.", 404);

    // Only the mentor can close the room.
    const session = await data.sessions.summary(id);
    if (!session) return fail("NOT_FOUND", "No such class.", 404);
    if (session.mentorId !== identity.userId) return fail("FORBIDDEN", "Only the mentor can close the room.", 403);

    // A scheduled expiry, a second browser, or a lost response can close the
    // database room before the mentor's final click arrives. Treat that state
    // as an already-successful close so the following completion request can
    // still finish the class instead of surfacing ROOM_NOT_OPEN forever.
    const attendance = room.closedAt
      ? {
          attendanceMarked: 0,
          requiredSeconds: Math.floor(session.durationMinutes * 60 * 0.5),
          requiresManualAttendanceReview: room.provider === "external",
          alreadyClosed: true,
        }
      : await data.liveDelivery.closeRoom(id);

    // Provider shutdown is compensation only. Database closure and attendance
    // must succeed even if an external API is unavailable.
    if (room.provider !== "external") {
      await closeLiveRoom(room.provider, room.roomRef).catch((error) => {
        console.error(`[live] provider room close failed for ${id}`, error);
      });
    }

    return ok(attendance);
  } catch (e) {
    return failFromError(e);
  }
}
