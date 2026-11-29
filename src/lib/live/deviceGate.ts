/**
 * Shared first-party device claim for live delivery gateways.
 *
 * It is intentionally an opaque random cookie, not a browser fingerprint.
 * Both the native-room ticket route and the external Zoom/Meet redirect use
 * this one claim so an admin's single-device guardrail cannot be bypassed by
 * choosing a different delivery surface.
 */
import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import type { DataStore } from "@/lib/db";

export const LIVE_DEVICE_COOKIE = "mp_device";
export const LIVE_DEVICE_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  secure: process.env.NODE_ENV === "production",
  maxAge: 60 * 60 * 24 * 180,
};

export type LiveDeviceClaim = {
  allowed: boolean;
  holder: string | null;
  tookOver: boolean;
  enforced: boolean;
  deviceId: string;
};

export async function claimCurrentLiveDevice(
  data: Pick<DataStore, "liveDelivery">,
  sessionId: string,
): Promise<LiveDeviceClaim> {
  const jar = await cookies();
  let deviceId = jar.get(LIVE_DEVICE_COOKIE)?.value ?? "";
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(deviceId)) {
    deviceId = randomUUID().replace(/-/g, "");
  }

  const claim = await data.liveDelivery
    .claimDevice(sessionId, deviceId)
    // The database is authoritative only while the optional guardrail is on.
    // A failure must not make the normal, shipped-off guardrail block class
    // access; the access route has already checked the confirmed seat.
    .catch(() => ({ allowed: true, holder: null, tookOver: false, enforced: false }));

  return { ...claim, deviceId };
}

export function persistLiveDeviceCookie(response: NextResponse, deviceId: string): NextResponse {
  response.cookies.set(LIVE_DEVICE_COOKIE, deviceId, LIVE_DEVICE_COOKIE_OPTIONS);
  return response;
}
