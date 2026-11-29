/**
 * A private handoff to a mentor-owned Zoom or Google Meet room.
 *
 * The stored URL is a bearer credential, so this repository deliberately
 * does not expose a table query. Every operation is a narrow database RPC:
 * metadata is safe to render; `joinUrl()` is server-route-only and is the
 * only method that can receive the raw destination.
 */
import { asRow, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

export type ExternalMeetingProvider = "google_meet" | "zoom";

export type ExternalMeetingStatus = {
  configured: boolean;
  provider: ExternalMeetingProvider | null;
  host: string | null;
  version: number | null;
  /** The provider/class cutoff chosen by the mentor; safe, non-secret metadata. */
  timeLimitMinutes: number | null;
  opened: boolean;
  /**
   * 302: a long class runs as consecutive meetings. Part N is live from
   * room-open + (N−1) × (limit − 5) minutes; the database decides, so the
   * page and the join action can never disagree. 1 / 1 for a single meeting.
   */
  partCount: number;
  currentPart: number;
  nextPart: number | null;
  /** ISO instant the next part opens for everyone; null when none follows. */
  nextPartAt: string | null;
};

const PART_MAX = 6;

function partNumber(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= PART_MAX ? n : fallback;
}

function statusFrom(value: unknown): ExternalMeetingStatus {
  const row = asRow<Record<string, unknown>>(value) ?? {};
  const provider = row.provider === "google_meet" || row.provider === "zoom"
    ? row.provider
    : null;
  const partCount = partNumber(row.part_count, 1);
  const currentPart = Math.min(partNumber(row.current_part, 1), partCount);
  const nextPart = row.next_part == null ? null : partNumber(row.next_part, 0) || null;
  const nextPartAt = typeof row.next_part_at === "string" && Number.isFinite(Date.parse(row.next_part_at))
    ? new Date(row.next_part_at).toISOString()
    : null;
  return {
    configured: row.configured === true,
    provider,
    host: typeof row.host === "string" && row.host ? row.host : null,
    version: Number.isInteger(Number(row.version)) ? Number(row.version) : null,
    timeLimitMinutes: Number.isInteger(Number(row.time_limit_minutes))
      && Number(row.time_limit_minutes) >= 5
      && Number(row.time_limit_minutes) <= 720
      ? Number(row.time_limit_minutes)
      : null,
    opened: row.opened === true,
    partCount,
    currentPart,
    // A next part is real only with both its number and its start.
    nextPart: nextPart !== null && nextPart > currentPart && nextPart <= partCount && nextPartAt ? nextPart : null,
    nextPartAt: nextPart !== null && nextPart > currentPart && nextPart <= partCount ? nextPartAt : null,
  };
}

export function externalDeliveryRepo(client: ClientGetter) {
  return {
    /** Safe state only; the stored meeting URL never crosses this method. */
    async status(sessionId: string): Promise<ExternalMeetingStatus> {
      const sb = await client();
      const { data, error } = await sb.rpc("session_external_delivery_status", {
        p_session_id: sessionId,
      });
      assertOk(error);
      return statusFrom(data);
    },

    async configure(input: {
      sessionId: string;
      provider: ExternalMeetingProvider;
      joinUrl: string;
      timeLimitMinutes: number;
    }): Promise<ExternalMeetingStatus> {
      const sb = await client();
      const { data, error } = await sb.rpc("upsert_session_external_delivery", {
        p_session_id: input.sessionId,
        p_provider: input.provider,
        p_join_url: input.joinUrl,
        p_time_limit_minutes: input.timeLimitMinutes,
      });
      assertOk(error);
      return statusFrom(data);
    },

    /**
     * 302: replace the continuation meetings (parts 2–6) in one step — all
     * checked, or none written. An empty list removes them. Before the class
     * opens only, by the lead verified mentor; audited without the URLs.
     */
    async setParts(sessionId: string, joinUrls: string[]): Promise<ExternalMeetingStatus> {
      const sb = await client();
      const { data, error } = await sb.rpc("set_session_external_delivery_parts", {
        p_session_id: sessionId,
        p_join_urls: joinUrls,
      });
      assertOk(error);
      return statusFrom(data);
    },

    async remove(sessionId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("remove_session_external_delivery", {
        p_session_id: sessionId,
      });
      assertOk(error);
    },

    async open(sessionId: string): Promise<ExternalMeetingStatus> {
      const sb = await client();
      const { data, error } = await sb.rpc("open_session_external_delivery", {
        p_session_id: sessionId,
      });
      assertOk(error);
      return statusFrom({ ...(asRow<Record<string, unknown>>(data) ?? {}), configured: true, opened: true });
    },

    /**
   * Service-route only. The underlying RPC is not executable by an ordinary
   * authenticated browser JWT; the route has already checked a confirmed
   * seat, the release window and the device guard before it asks for this.
   * Never place its return value in an API JSON envelope.
     */
    async serverJoinUrl(
      sessionId: string,
      /** 302: a request for the NEXT part; the database resolves anything else to the live part. */
      requestedPart: number | null = null,
    ): Promise<{ url: string; provider: ExternalMeetingProvider; version: number; part: number; partCount: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("session_external_delivery_for_server", {
        p_session_id: sessionId,
        p_requested_part: requestedPart,
      });
      assertOk(error);
      const row = asRow<Record<string, unknown>>(data);
      const provider = row?.provider === "google_meet" || row?.provider === "zoom"
        ? row.provider
        : null;
      const url = typeof row?.join_url === "string" ? row.join_url : "";
      const version = Number(row?.version ?? 0);
      if (!provider || !url || !Number.isInteger(version) || version < 1) {
        throw new Error("INTERNAL_ERROR: external delivery resolver returned an invalid destination");
      }
      const partCount = partNumber(row?.part_count, 1);
      return { url, provider, version, part: Math.min(partNumber(row?.part, 1), partCount), partCount };
    },
  };
}
