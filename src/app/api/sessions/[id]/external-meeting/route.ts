import { NextResponse } from "next/server";
import { externalMeetingDeliverySchema, externalMeetingJoinPartSchema } from "@/lib/api/validation";
import { fail, failDisabled, failFromError, ok } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { serviceStore, store } from "@/lib/db";
import { claimCurrentLiveDevice, persistLiveDeviceCookie } from "@/lib/live/deviceGate";
import { parseExternalMeetingJoinUrl } from "@/lib/sessions/externalMeetingUrl";

export const dynamic = "force-dynamic";

async function enabled(): Promise<boolean> {
  return isEnabled("enableExternalMeetingHandoff");
}

function approvedProviderTarget(provider: "google_meet" | "zoom", value: string): URL | null {
  return parseExternalMeetingJoinUrl(provider, value)?.url ?? null;
}

/** Safe metadata for the mentor editor or enrolled class page. Never a URL. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const identity = await getIdentity();
    if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
    // Safe metadata is allowed for a class that is already live even if an
    // operator pauses the flag mid-class; the database rejects all other
    // flag-off reads. That keeps a paid class from being stranded halfway.
    return ok(await store().externalDelivery.status(id));
  } catch (error) {
    return failFromError(error);
  }
}

/** Configure or deliberately replace a not-yet-open manual provider link. */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    if (!await enabled()) return failDisabled();
    const identity = await getIdentity();
    if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

    const data = store();
    const session = await data.sessions.summary(id);
    if (!session) return fail("NOT_FOUND", "No such class.", 404);
    if (session.pricePaise !== 0) {
      return fail("PAID_CLASS_EXTERNAL_NOT_ALLOWED", "Paid classes use the live classroom.", 409);
    }

    const parsed = externalMeetingDeliverySchema.safeParse(await req.json());
    if (!parsed.success) {
      return fail("VALIDATION_FAILED", "Paste a complete HTTPS Zoom or Google Meet link.", 422);
    }
    if (!parseExternalMeetingJoinUrl(parsed.data.provider, parsed.data.joinUrl)) {
      return fail("VALIDATION_FAILED", "Paste a complete class invitation link, not a provider home or create page.", 422);
    }

    return ok(await store().externalDelivery.configure({
      sessionId: id,
      provider: parsed.data.provider,
      joinUrl: parsed.data.joinUrl,
      timeLimitMinutes: parsed.data.timeLimitMinutes,
    }));
  } catch (error) {
    return failFromError(error);
  }
}

/** Remove a destination before the mentor opens the class workspace. */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    if (!await enabled()) return failDisabled();
    const identity = await getIdentity();
    if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
    await store().externalDelivery.remove(id);
    return ok({ removed: true });
  } catch (error) {
    return failFromError(error);
  }
}

/**
 * The only URL-release path. It is POST (an intentional click, not a
 * prefetchable link), confirms the learner's seat in the database, then
 * redirects without putting the provider URL into rendered HTML or JSON.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    // 302: the continuation button names the part it is for. Anything
    // missing or malformed means "the live part"; the database resolver is
    // the only thing that decides which meeting this person reaches.
    const form = await req.formData().catch(() => null);
    const partField = form?.get("part");
    const requested = externalMeetingJoinPartSchema.safeParse(typeof partField === "string" ? partField : undefined);
    const requestedPart = requested.success ? requested.data : null;

    const identity = await getIdentity();
    if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

    const data = store();
    const session = await data.sessions.summary(id);
    if (!session) return fail("NOT_FOUND", "No such class.", 404);
    const isMentor = session.mentorId === identity.userId;
    const enrolled = isMentor || await data.sessions.isParticipant(id, identity.userId);
    if (!enrolled) return fail("NOT_A_PARTICIPANT", "You are not on this class.", 403);

    // Safe metadata confirms that this is a currently open external room.
    // The status RPC also preserves the normal flag-off behavior unless a
    // paid class is already live, so a kill switch never silently reroutes it.
    const status = await data.externalDelivery.status(id);
    if (!status.configured || !status.opened) {
      return fail("ROOM_NOT_OPEN", "The class video has not opened yet.", 409);
    }
    if (!isMentor && Date.now() < Date.parse(session.scheduledAt) - 30 * 60_000) {
      return fail(
        "EXTERNAL_DELIVERY_NOT_RELEASED",
        "Class video unlocks 30 minutes before the scheduled start.",
        409,
      );
    }

    // The entitlement check above comes before any device action. A
    // reserved/unpaid person cannot claim a delivery slot.
    const claim = await claimCurrentLiveDevice(data, id);
    if (!claim.allowed) {
      return persistLiveDeviceCookie(
        fail(
          "DEVICE_LIMIT_REACHED",
          "This class is already open on another device. Close it there, or wait a minute and try again.",
          409,
        ),
        claim.deviceId,
      );
    }

    // This service-only resolver is intentionally after every user-bound
    // check. It is the only operation that can receive the raw bearer URL.
    // Whoever passed the checks above may join every part of this class;
    // a late joiner is sent straight to the part that is live now.
    const destination = await serviceStore().externalDelivery.serverJoinUrl(id, requestedPart);

    // The RPC validates this on every access. Parsing again keeps a damaged
    // database row from ever becoming an open redirect at the HTTP boundary.
    const target = approvedProviderTarget(destination.provider, destination.url);
    if (!target) {
      return fail("VALIDATION_FAILED", "This class video link is not available.", 422);
    }

    const response = NextResponse.redirect(target, { status: 303 });
    response.headers.set("Cache-Control", "private, no-store, max-age=0");
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    return persistLiveDeviceCookie(response, claim.deviceId);
  } catch (error) {
    return failFromError(error);
  }
}
