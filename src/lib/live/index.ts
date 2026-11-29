/**
 * Driver selection for the live-room seam.
 *
 * One env var, same shape as DB_DRIVER and the payments seam. Everything
 * outside src/lib/live holds a `LiveProvider` and never names a vendor.
 *
 * ⚠️  LIVE_PROVIDER=auto TRIES ENABLED/CREDENTIALED MEDIA PROVIDERS, THEN AN
 *     EXPLICITLY CONFIGURED JITSI HOST, AND RETAINS THE IN-PRODUCT TEXT ROOM
 *     AS THE FINAL CONTROLLED FALLBACK.
 *
 *     Every real provider has a free tier with a real ceiling: Daily's is a
 *     usage or account ceiling. Cloudflare RealtimeKit is first when its
 *     release flag and credentials are present; Daily and 100ms remain optional.
 *     A provider failure must not mean "live delivery is down" — it means the
 *     NEXT session to open a room gets the next permitted provider, and then the
 *     in-product room (real chat, pulse, attendance — just no video). Jitsi may
 *     also be used when configured, but a public instance is not treated as an
 *     unlimited production entitlement.
 *
 * ⚠️  THE CHOICE IS MADE ONCE, AT ROOM CREATION, AND IS STICKY.
 *
 *     A class cannot be half on Daily and half on 100ms — once
 *     `live_rooms.provider` records which one actually created the room,
 *     every later join for that session MUST go through the SAME provider
 *     regardless of what LIVE_PROVIDER resolves to by then. `joinLiveRoom`
 *     takes the stored driver as an explicit argument for exactly this
 *     reason — it does not re-run fallback or re-read the env var.
 *
 *     This fixes a real, latent bug: the route used to call `live()` (the
 *     env-resolved default) for BOTH creating a room and minting a join
 *     ticket for it. That happened to work only because a single
 *     deployment's LIVE_PROVIDER never changed between the two calls; the
 *     moment "auto" can pick a DIFFERENT provider per session, the old code
 *     would mint a join ticket against the wrong vendor's API using another
 *     vendor's room reference.
 */
import { createHmac } from "crypto";
import { IS_PRODUCTION } from "@/lib/config/env";
import {
  signTicket,
  TICKET_TTL_SECONDS,
  type JoinTicket,
  type LiveDriver,
  type LiveProvider,
  type RoomRole,
} from "./provider";

/**
 * The in-product room. Not a placeholder — this is a real room with real
 * chat, a real pulse and real attendance. Only the video is missing.
 */
const mockProvider: LiveProvider = {
  driver: "mock",
  label: "In-product room (no video)",
  canRecord: false,

  async createRoom({ sessionId }) {
    // Derived from the session id rather than random, so reopening a room
    // after a crash lands on the same reference instead of orphaning it.
    return `local:${sessionId}`;
  },

  async joinTicket({ sessionId, roomRef, userId, role }) {
    const expiresAt = Date.now() + TICKET_TTL_SECONDS * 1000;
    const token = signTicket({ roomRef, userId, role, expiresAt });
    const localSessionId = sessionId || roomRef.replace(/^local:/, "");

    return {
      url: `/sessions/${localSessionId}/live?t=${encodeURIComponent(token)}`,
      inProduct: true,
      security: {
        identityBound: true,
        providerEnforcedExpiry: true,
        expiresInSeconds: TICKET_TTL_SECONDS,
        bearerLink: false,
      },
    };
  },
};

// ── Cloudflare RealtimeKit ───────────────────────────────────────────

type CloudflareEnvelope<T> = {
  success?: boolean;
  result?: T | { data?: T };
  data?: T;
  errors?: Array<{ message?: string }>;
};

function cloudflareData<T>(payload: CloudflareEnvelope<T>): T | null {
  if (payload.data) return payload.data;
  if (payload.result !== null && payload.result !== undefined && typeof payload.result === "object" && "data" in payload.result) {
    return (payload.result as { data?: T }).data ?? null;
  }
  return (payload.result as T | undefined) ?? null;
}

function realtimeKitConfig() {
  return {
    accountId: process.env.CLOUDFLARE_REALTIMEKIT_ACCOUNT_ID ?? process.env.CLOUDFLARE_ACCOUNT_ID ?? "",
    appId: process.env.CLOUDFLARE_REALTIMEKIT_APP_ID ?? "",
    apiToken: process.env.CLOUDFLARE_REALTIMEKIT_API_TOKEN ?? "",
    participantSecret:
      process.env.CLOUDFLARE_REALTIMEKIT_PARTICIPANT_SECRET ??
      (!IS_PRODUCTION ? process.env.LIVE_ROOM_SECRET ?? "mentorpool-dev-realtimekit" : ""),
    // Baseline presets MUST deny screen publishing. The feature flag below
    // selects the explicit screen-share variants when a participant is allowed.
    hostPreset: process.env.CLOUDFLARE_REALTIMEKIT_HOST_PRESET ?? "",
    guestPreset: process.env.CLOUDFLARE_REALTIMEKIT_GUEST_PRESET ?? "",
    screenShareHostPreset: process.env.CLOUDFLARE_REALTIMEKIT_SCREENSHARE_HOST_PRESET ?? "",
    screenShareGuestPreset: process.env.CLOUDFLARE_REALTIMEKIT_SCREENSHARE_GUEST_PRESET ?? "",
    audioHostPreset:
      process.env.CLOUDFLARE_REALTIMEKIT_AUDIO_HOST_PRESET ??
      process.env.CLOUDFLARE_REALTIMEKIT_HOST_PRESET ?? "",
    audioGuestPreset:
      process.env.CLOUDFLARE_REALTIMEKIT_AUDIO_GUEST_PRESET ??
      process.env.CLOUDFLARE_REALTIMEKIT_GUEST_PRESET ?? "",
    webinarGuestPreset: process.env.CLOUDFLARE_REALTIMEKIT_WEBINAR_GUEST_PRESET ?? "",
    webinarAudioGuestPreset: process.env.CLOUDFLARE_REALTIMEKIT_WEBINAR_AUDIO_GUEST_PRESET ?? process.env.CLOUDFLARE_REALTIMEKIT_WEBINAR_GUEST_PRESET ?? "",
  };
}

function requireRealtimeKitConfig() {
  const cfg = realtimeKitConfig();
  if (!cfg.accountId || !cfg.appId || !cfg.apiToken || !cfg.participantSecret) {
    throw new Error(
      "Cloudflare RealtimeKit needs CLOUDFLARE_REALTIMEKIT_ACCOUNT_ID (or CLOUDFLARE_ACCOUNT_ID), " +
      "CLOUDFLARE_REALTIMEKIT_APP_ID, CLOUDFLARE_REALTIMEKIT_API_TOKEN and " +
      "CLOUDFLARE_REALTIMEKIT_PARTICIPANT_SECRET."
    );
  }
  if (!cfg.hostPreset || !cfg.guestPreset) {
    throw new Error(
      "Cloudflare RealtimeKit host and guest preset names are not configured."
    );
  }
  return cfg;
}

async function realtimeKitRequest<T>(path: string, init: RequestInit): Promise<T> {
  const cfg = requireRealtimeKitConfig();
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cfg.accountId)}` +
      `/realtime/kit/${encodeURIComponent(cfg.appId)}${path}`,
    {
      ...init,
      headers: {
        Authorization: `Bearer ${cfg.apiToken}`,
        Accept: "application/json",
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    }
  );
  const payload = (await response.json().catch(() => ({}))) as CloudflareEnvelope<T>;
  if (!response.ok || payload.success === false) {
    const detail = payload.errors?.map((e) => e.message).filter(Boolean).join("; ");
    throw new Error(`Cloudflare RealtimeKit request failed (${response.status})${detail ? `: ${detail}` : ""}`);
  }
  const data = cloudflareData(payload);
  if (!data) throw new Error("Cloudflare RealtimeKit returned no data.");
  return data;
}

/**
 * Stable correlation without sending a raw MentorPool user id to the media
 * provider. The provider can still correlate a reconnect, but a leaked
 * value cannot be reversed into the platform UUID.
 */
export function realtimeKitCustomParticipantId(input: {
  sessionId: string;
  userId: string;
  role: RoomRole;
}): string {
  const { participantSecret } = requireRealtimeKitConfig();
  return createHmac("sha256", participantSecret)
    .update(`${input.sessionId}:${input.userId}:${input.role}`)
    .digest("hex")
    .slice(0, 48);
}

function cloudflareRealtimeKitProvider(): LiveProvider {
  return {
    driver: "cloudflare_realtimekit",
    label: "Cloudflare RealtimeKit",
    // RealtimeKit supports recording/export, but MentorPool has not yet
    // connected that provider workflow. Keep this false so UI/operator
    // metadata cannot imply that live-call recording is available.
    canRecord: false,

    async createRoom({ title }) {
      const meeting = await realtimeKitRequest<{ id?: string }>("/meetings", {
        method: "POST",
        body: JSON.stringify({ title }),
      });
      if (!meeting.id) throw new Error("Cloudflare RealtimeKit returned no meeting id.");
      return meeting.id;
    },

    async joinTicket({
      sessionId,
      roomRef,
      userId,
      displayName,
      role,
      existingParticipantId,
      mediaMode = "video_audio",
      audienceMode = "interactive",
      screenShareEnabled = false,
    }): Promise<JoinTicket> {
      if (mediaMode === "text_only") {
        return {
          url: `/sessions/${sessionId}/live`,
          inProduct: true,
          embedded: false,
          security: {
            identityBound: true,
            providerEnforcedExpiry: true,
            expiresInSeconds: TICKET_TTL_SECONDS,
            bearerLink: false,
          },
        };
      }

      const cfg = requireRealtimeKitConfig();
      const screenShareRequested = screenShareEnabled
        && audienceMode === "interactive"
        && mediaMode === "video_audio";
      const screenSharePreset = role === "host" ? cfg.screenShareHostPreset : cfg.screenShareGuestPreset;
      // A missing optional screen-share preset denies THAT capability rather
      // than collapsing a working class to text. Baseline host/guest presets
      // are the no-share presets by configuration contract.
      const mayShareScreen = screenShareRequested && Boolean(screenSharePreset);
      if (screenShareRequested && !screenSharePreset) {
        console.warn(`[live] screen sharing requested for ${role}, but the RealtimeKit screen-share preset is not configured; joining without screen sharing`);
      }
      const preset = audienceMode === "receive_only" && role === "guest"
        ? (mediaMode === "audio_only" ? cfg.webinarAudioGuestPreset : cfg.webinarGuestPreset)
        : mediaMode === "audio_only"
          ? (role === "host" ? cfg.audioHostPreset : cfg.audioGuestPreset)
          : mayShareScreen
            ? screenSharePreset
            : (role === "host" ? cfg.hostPreset : cfg.guestPreset);
      if (!preset) {
        if (audienceMode === "receive_only") throw new Error("Webinar receive-only RealtimeKit preset is not configured.");
        throw new Error("The requested RealtimeKit media preset is not configured.");
      }

      let participantId = existingParticipantId ?? null;
      let token: string | null = null;

      if (participantId) {
        // A reconnect may happen after an operator changed a user-level media
        // flag. Update the participant preset BEFORE refreshing its token so
        // the new permission is enforced instead of inheriting stale rights.
        await realtimeKitRequest<{ id?: string; preset_name?: string }>(
          `/meetings/${encodeURIComponent(roomRef)}/participants/${encodeURIComponent(participantId)}`,
          { method: "PATCH", body: JSON.stringify({ preset_name: preset }) }
        );
        const refreshed = await realtimeKitRequest<{ token?: string }>(
          `/meetings/${encodeURIComponent(roomRef)}/participants/${encodeURIComponent(participantId)}/token`,
          { method: "POST", body: "{}" }
        );
        token = refreshed.token ?? null;
      } else {
        const customParticipantId = realtimeKitCustomParticipantId({ sessionId, userId, role });
        const participant = await realtimeKitRequest<{ id?: string; token?: string }>(
          `/meetings/${encodeURIComponent(roomRef)}/participants`,
          {
            method: "POST",
            body: JSON.stringify({
              name: displayName.slice(0, 100),
              preset_name: preset,
              custom_participant_id: customParticipantId,
            }),
          }
        );
        participantId = participant.id ?? null;
        token = participant.token ?? null;
      }

      if (!participantId || !token) {
        throw new Error("Cloudflare RealtimeKit returned no participant token.");
      }

      return {
        // The token lives in the fragment, so it is not sent in the HTTP
        // request or stored in server access logs.
        url: `/sessions/${sessionId}/live/realtimekit#authToken=${encodeURIComponent(token)}`,
        inProduct: false,
        embedded: true,
        providerParticipantId: participantId,
        capabilities: { screenShare: mayShareScreen },
        security: {
          // It authenticates a named participant, but it remains a bearer
          // token until expiry and therefore must not be described as
          // cryptographically bound to this browser.
          identityBound: false,
          providerEnforcedExpiry: true,
          expiresInSeconds: null,
          bearerLink: true,
        },
      };
    },
  };
}

/**
 * Jitsi Meet. Self-hostable and useful as an explicitly configured fallback,
 * but not treated as an unlimited or private public service entitlement.
 *
 * ⚠️  NOT EXERCISED AGAINST A REAL DEPLOYMENT. The provider is selected
 *     directly with LIVE_PROVIDER=jitsi, or reached from `auto` only when
 *     JITSI_HOST is explicitly configured. Without that operator decision,
 *     a failed managed provider falls back to MentorPool's private text room
 *     rather than silently moving a class onto meet.jit.si.
 */
function jitsiProvider(): LiveProvider {
  const host = (process.env.JITSI_HOST ?? "").trim();
  if (!host) {
    throw new Error("JITSI_HOST is required before Jitsi can be selected.");
  }

  return {
    driver: "jitsi",
    label: `Jitsi (${host})`,
    canRecord: false,

    async createRoom({ sessionId }) {
      // Prefixed so a room name cannot be guessed from a session id alone.
      return `mp-${sessionId.replace(/-/g, "").slice(0, 20)}`;
    },

    async joinTicket({ roomRef, displayName }): Promise<JoinTicket> {
      // A moderated room needs a signed JWT; this adapter currently produces
      // a shared bearer URL and therefore reports that limitation honestly.
      // Deploy a properly configured Jitsi installation before selecting it
      // for a class that requires stronger provider-side admission control.
      const params = new URLSearchParams({
        // Jitsi reads the display name from the URL fragment in its simple
        // form. The user id is NOT sent: the room does not need it and it
        // would put an internal identifier in a third party's logs.
        "userInfo.displayName": displayName,
      });

      return {
        url: `https://${host}/${roomRef}#${params.toString()}`,
        inProduct: false,
        security: {
          identityBound: false,
          providerEnforcedExpiry: false,
          expiresInSeconds: null,
          bearerLink: true,
        },
      };
    },
  };
}

/**
 * Daily.co. Free tier: one concurrent room and a monthly participant-minute
 * cap on the account as a whole — real numbers, set by Daily, not by us.
 *
 * ⚠️  NOT EXERCISED AGAINST A REAL ACCOUNT. The request shapes below are
 *     Daily's documented REST API (`POST /rooms`, `POST /meeting-tokens`),
 *     and a meeting token IS a genuinely short-lived, per-user, per-room
 *     signed JWT — Daily mints it, we do not — but nobody has sent these
 *     requests to a real Daily account. Needs `DAILY_API_KEY`; `DAILY_DOMAIN`
 *     defaults from the key's own subdomain if unset.
 */
function dailyProvider(): LiveProvider {
  const apiKey = process.env.DAILY_API_KEY ?? "";
  const domain = process.env.DAILY_DOMAIN ?? "";

  return {
    driver: "daily",
    label: `Daily.co${domain ? ` (${domain})` : ""}`,
    canRecord: true,

    async createRoom({ sessionId }) {
      if (!apiKey) throw new Error("DAILY_API_KEY is not set.");

      const name = `mp-${sessionId.replace(/-/g, "").slice(0, 24)}`;
      const res = await fetch("https://api.daily.co/v1/rooms", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          privacy: "private", // Only holders of a meeting token may enter.
          properties: { enable_chat: false, enable_recording: "cloud" },
        }),
      });
      if (!res.ok) {
        // A 402/403 here is exactly what "the free tier's limit is reached"
        // looks like — the caller (openLiveRoom) treats ANY thrown error as
        // "try the next provider", so this is what triggers the fall-through.
        throw new Error(`Daily room creation failed: ${res.status}`);
      }
      return name;
    },

    async discardRoom(roomRef) {
      if (!apiKey) return;
      const res = await fetch(`https://api.daily.co/v1/rooms/${encodeURIComponent(roomRef)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      // A 404 is already clean. Everything else outside 2xx is retained as an
      // operator-visible error rather than silently claiming compensation.
      if (!res.ok && res.status !== 404) {
        throw new Error(`Daily room cleanup failed: ${res.status}`);
      }
    },

    async joinTicket({ roomRef, userId, displayName, role }): Promise<JoinTicket> {
      if (!apiKey) throw new Error("DAILY_API_KEY is not set.");

      const expiresAt = Math.floor(Date.now() / 1000) + TICKET_TTL_SECONDS;
      const res = await fetch("https://api.daily.co/v1/meeting-tokens", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          properties: {
            room_name: roomRef,
            user_name: displayName,
            // The user id is NOT sent as Daily's `user_id` field on purpose —
            // same reasoning as Jitsi: an internal identifier in a third
            // party's logs is a leak this seam exists to avoid.
            is_owner: role === "host",
            exp: expiresAt,
          },
        }),
      });
      if (!res.ok) throw new Error(`Daily token mint failed: ${res.status}`);

      const json = (await res.json()) as { token?: string };
      if (!json.token) throw new Error("Daily returned no token.");

      const base = domain ? `https://${domain}.daily.co` : "https://daily.co";
      return {
        url: `${base}/${roomRef}?t=${encodeURIComponent(json.token)}`,
        inProduct: false,
        // Daily expires the token, but it is still a bearer token: another
        // person holding it can enter as the named participant until expiry.
        security: {
          identityBound: false,
          providerEnforcedExpiry: true,
          expiresInSeconds: TICKET_TTL_SECONDS,
          bearerLink: true,
        },
      };
    },
  };
}

/**
 * 100ms — India-hosted, has a recording API, its own free monthly cap.
 *
 * ⚠️  NOT EXERCISED AGAINST A REAL ACCOUNT, and the shape is the most
 *     involved of the three: a management-API call needs its OWN short-lived
 *     JWT (signed with the app secret, `type: "management"`), used once to
 *     create the room, and then a "room code" — the mechanism 100ms's
 *     Prebuilt UI actually accepts in a URL, rather than a raw auth token —
 *     minted per role. Needs `HUNDRED_MS_ACCESS_KEY`, `HUNDRED_MS_APP_SECRET`
 *     and `HUNDRED_MS_TEMPLATE_ID`; without any one of the three this
 *     throws, which is what sends the fallback chain to Jitsi.
 */
function hundredMsProvider(): LiveProvider {
  const accessKey = process.env.HUNDRED_MS_ACCESS_KEY ?? "";
  const appSecret = process.env.HUNDRED_MS_APP_SECRET ?? "";
  const templateId = process.env.HUNDRED_MS_TEMPLATE_ID ?? "";

  function managementToken(): string {
    // A minimal, unsigned-library JWT: header.payload.signature, HMAC-SHA256.
    // Avoiding a JWT dependency for three fields matches this codebase's own
    // habit of a plain fetch over a vendor SDK wherever the wire format is
    // this simple (see MSG91 in src/lib/otp/provider.ts).
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const now = Math.floor(Date.now() / 1000);
    const payload = Buffer.from(JSON.stringify({
      access_key: accessKey, type: "management", version: 2,
      iat: now, exp: now + 60, jti: `${now}-${Math.random().toString(36).slice(2)}`,
    })).toString("base64url");
    const sig = createHmac("sha256", appSecret).update(`${header}.${payload}`).digest("base64url");
    return `${header}.${payload}.${sig}`;
  }

  return {
    driver: "hundred_ms",
    label: "100ms",
    canRecord: true,

    async createRoom({ sessionId, title }) {
      if (!accessKey || !appSecret || !templateId) {
        throw new Error("100ms is not fully configured.");
      }
      const res = await fetch("https://api.100ms.live/v2/rooms", {
        method: "POST",
        headers: { Authorization: `Bearer ${managementToken()}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          name: `mp-${sessionId.replace(/-/g, "").slice(0, 24)}`,
          description: title, template_id: templateId,
        }),
      });
      if (!res.ok) throw new Error(`100ms room creation failed: ${res.status}`);

      const json = (await res.json()) as { id?: string };
      if (!json.id) throw new Error("100ms returned no room id.");
      return json.id;
    },

    async discardRoom(roomRef) {
      if (!accessKey || !appSecret) return;
      const res = await fetch(`https://api.100ms.live/v2/rooms/${encodeURIComponent(roomRef)}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${managementToken()}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ enabled: false }),
      });
      if (!res.ok && res.status !== 404) {
        throw new Error(`100ms room cleanup failed: ${res.status}`);
      }
    },

    async joinTicket({ roomRef, role }): Promise<JoinTicket> {
      if (!accessKey || !appSecret) throw new Error("100ms is not fully configured.");

      // A room code is per ROLE, not per person, and requesting it freshly
      // does not make an older code expire. Report that honestly; the UI
      // must never call this a personal or time-limited link.
      const res = await fetch(`https://api.100ms.live/v2/room-codes/room/${roomRef}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${managementToken()}`, "Content-Type": "application/json" },
        body: JSON.stringify({ role: role === "host" ? "host" : "guest" }),
      });
      if (!res.ok) throw new Error(`100ms room-code mint failed: ${res.status}`);

      const json = (await res.json()) as { data?: Array<{ code?: string }> };
      const code = json.data?.[0]?.code;
      if (!code) throw new Error("100ms returned no room code.");

      return {
        url: `https://mentorpool.app.100ms.live/meeting/${code}`,
        inProduct: false,
        security: {
          identityBound: false,
          providerEnforcedExpiry: false,
          expiresInSeconds: null,
          bearerLink: true,
        },
      };
    },
  };
}

/** Every real, network-backed provider, in fallback priority order. */
function candidateProviders(includeRealtimeKit: boolean): LiveProvider[] {
  return [
    ...(includeRealtimeKit ? [cloudflareRealtimeKitProvider()] : []),
    dailyProvider(),
    hundredMsProvider(),
  ];
}

function providerFor(driver: LiveDriver): LiveProvider {
  switch (driver) {
    case "jitsi": return jitsiProvider();
    case "daily": return dailyProvider();
    case "hundred_ms": return hundredMsProvider();
    case "cloudflare_realtimekit": return cloudflareRealtimeKitProvider();
    case "mock": return mockProvider;
    default:
      throw new Error(`No live provider implements "${driver}".`);
  }
}

function resolveConfiguredDriver(): LiveDriver | "auto" {
  const raw = (process.env.LIVE_PROVIDER ?? "").trim().toLowerCase();

  switch (raw) {
    case "jitsi": return "jitsi";
    case "daily": return "daily";
    case "hundred_ms":
    case "100ms": return "hundred_ms";
    case "cloudflare_realtimekit":
    case "realtimekit":
    case "cloudflare": return "cloudflare_realtimekit";
    case "auto": return "auto";
    case "":
    case "mock":
      if (IS_PRODUCTION && raw === "") {
        console.warn(
          "[live] LIVE_PROVIDER is unset in production — running the in-product " +
          "room, which has no video. Set LIVE_PROVIDER=auto to enable real video " +
          "with automatic fallback, or jitsi/daily/hundred_ms directly."
        );
      }
      return "mock";
    default:
      throw new Error(
        `Refusing to start: LIVE_PROVIDER="${raw}" is not recognised. ` +
        "Use auto, mock, jitsi, daily, hundred_ms or cloudflare_realtimekit."
      );
  }
}

export type LiveOpenOptions = {
  realtimeKitEnabled?: boolean;
  providerFallbackEnabled?: boolean;
  liveVideoEnabled?: boolean;
  liveAudioEnabled?: boolean;
  textFallbackEnabled?: boolean;
};

/**
 * Open a room for a session, resolving "auto" to whichever provider
 * actually succeeds. Returns the driver that won, so the caller can store
 * it — every later join for this session goes through `joinLiveRoom` with
 * THIS value, never re-resolved.
 */
export async function openLiveRoom(
  sessionId: string,
  title: string,
  options: LiveOpenOptions = {}
): Promise<{
  driver: LiveDriver; roomRef: string;
}> {
  const configured = resolveConfiguredDriver();
  const mediaEnabled = options.liveVideoEnabled !== false || options.liveAudioEnabled !== false;

  if (!mediaEnabled) {
    if (options.textFallbackEnabled === false) {
      throw new Error("FEATURE_DISABLED: live audio, video and text fallback are all disabled");
    }
    return { driver: mockProvider.driver, roomRef: await mockProvider.createRoom({ sessionId, title }) };
  }

  if (configured !== "auto") {
    if (configured === "cloudflare_realtimekit" && options.realtimeKitEnabled === false) {
      if (options.textFallbackEnabled === false) {
        throw new Error("FEATURE_DISABLED: Cloudflare RealtimeKit is switched off");
      }
      return { driver: mockProvider.driver, roomRef: await mockProvider.createRoom({ sessionId, title }) };
    }
    const provider = configured === "mock" ? mockProvider : providerFor(configured);
    return { driver: provider.driver, roomRef: await provider.createRoom({ sessionId, title }) };
  }

  // ⚠️  THE FALLBACK CHAIN. Each candidate is tried in turn; the first to
  //     create a room wins. A missing credential and a real "limit reached"
  //     error from the vendor look identical here on purpose — both mean
  //     "cannot use this one right now", and the same, single reaction to
  //     both is what makes this "always running" rather than something that
  //     needs a human to notice and switch a flag.
  const candidates = candidateProviders(options.realtimeKitEnabled === true);
  const attempted = options.providerFallbackEnabled === false ? candidates.slice(0, 1) : candidates;
  for (const provider of attempted) {
    try {
      const roomRef = await provider.createRoom({ sessionId, title });
      return { driver: provider.driver, roomRef };
    } catch (e) {
      console.warn(`[live] ${provider.driver} unavailable, trying the next provider: ${e}`);
    }
  }

  // Never silently move a private class onto the public meet.jit.si service.
  // Jitsi is an automatic media fallback only when an operator supplied a
  // host they have deliberately accepted/configured. Otherwise preserve the
  // class in MentorPool's private text/attendance room.
  if (options.providerFallbackEnabled !== false && (process.env.JITSI_HOST ?? "").trim()) {
    const jitsi = jitsiProvider();
    return { driver: jitsi.driver, roomRef: await jitsi.createRoom({ sessionId, title }) };
  }
  if (options.textFallbackEnabled !== false) {
    return { driver: mockProvider.driver, roomRef: await mockProvider.createRoom({ sessionId, title }) };
  }
  throw new Error("LIVE_PROVIDER_UNAVAILABLE: no permitted media provider could create the room");
}

const KNOWN_DRIVERS: readonly LiveDriver[] = [
  "mock", "jitsi", "hundred_ms", "daily", "cloudflare_realtimekit",
];

/**
 * Mint a join ticket through the SPECIFIC provider that created this room —
 * `driver` comes from the stored `live_rooms.provider` (a plain `string` at
 * the repository boundary, since it is read back from a database column),
 * never re-resolved from LIVE_PROVIDER. See the file header for why
 * re-resolving here would be the bug.
 */
export async function discardLiveRoom(driver: string, roomRef: string): Promise<boolean> {
  if (!KNOWN_DRIVERS.includes(driver as LiveDriver)) return false;
  const provider = providerFor(driver as LiveDriver);
  if (!provider.discardRoom) return false;
  await provider.discardRoom(roomRef);
  return true;
}

export async function joinLiveRoom(
  driver: string,
  input: {
    sessionId: string;
    roomRef: string;
    userId: string;
    displayName: string;
    role: RoomRole;
    existingParticipantId?: string | null;
    mediaMode?: "video_audio" | "audio_only" | "text_only";
    audienceMode?: "interactive" | "receive_only";
    screenShareEnabled?: boolean;
  }
): Promise<JoinTicket> {
  if (!KNOWN_DRIVERS.includes(driver as LiveDriver)) {
    throw new Error(`Stored live room provider "${driver}" is not a known driver.`);
  }
  return providerFor(driver as LiveDriver).joinTicket(input);
}

/**
 * The provider THIS DEPLOYMENT defaults to — used only for copy that has no
 * specific session yet (e.g. "no room opened", where there is no stored
 * driver to defer to). Never use this to join an EXISTING room; see
 * `joinLiveRoom`.
 */
export function live(): LiveProvider {
  const configured = resolveConfiguredDriver();
  // `auto` cannot know which provider will win until room creation. Return
  // the guaranteed private fallback for pre-open copy instead of implying
  // that a public or configured Jitsi service has already been selected.
  return configured === "auto" ? mockProvider : providerFor(configured);
}

/** True when the room is ours. Drives copy, so the UI never over-promises. */
export function isInProductRoom(): boolean {
  return live().driver === "mock";
}

export type { JoinTicket, LiveDriver, LiveProvider, RoomRole };
export { TICKET_TTL_SECONDS, verifyTicket } from "./provider";
