/**
 * 237 — what every channel connector is. One connector per platform, and a
 * platform without one is simply not available: its connector refuses, it
 * never pretends.
 *
 * ⚠️  A CONNECTOR NEVER SEES A DATABASE AND NEVER LOGS. It takes the
 *     credential as an argument, uses it for one call, and forgets it. Its
 *     errors carry a code and no request detail — a platform's error body
 *     can echo the request, and the request carries the credential.
 */
import type { ConnectionPlatform } from "./vocabulary";

export type ConnectorErrorCode =
  | "PLATFORM_NOT_AVAILABLE"
  | "TOKEN_REJECTED"
  | "CHANNEL_NOT_FOUND"
  | "TARGET_NOT_A_CHANNEL"
  | "BOT_CANNOT_POST"
  | "PLATFORM_RATE_LIMITED"
  | "PLATFORM_UNREACHABLE"
  | "SEND_FAILED"
  | "SHARE_TEXT_MISSING";

export class ConnectorError extends Error {
  readonly code: ConnectorErrorCode;
  /** Seconds the platform asked us to wait, when it said. */
  readonly retryAfter: number | null;
  constructor(code: ConnectorErrorCode, message: string, retryAfter: number | null = null) {
    super(message);
    this.code = code;
    this.retryAfter = retryAfter;
    this.name = "ConnectorError";
  }
}

/** What the platform confirmed about the place the organiser named. All public facts. */
export type VerifiedTarget = {
  /** The canonical form to store: `@name`, or the numeric id of a private channel. */
  target: string;
  targetTitle: string | null;
  /** The account that will post (a bot's username). */
  accountName: string | null;
  /** A link to the channel for "Your own channels", when one can be formed. */
  linkUrl: string | null;
};

export type TransportMode = "live" | "dry-run";

export interface ChannelConnector {
  readonly platform: ConnectionPlatform;
  /** False for every platform without a connector, and for Telegram where posting is not switched on. */
  readonly available: boolean;
  readonly mode: TransportMode | null;
  /** Check the credential and that it may post to `target`. Throws ConnectorError. */
  verify(credential: string, target: string): Promise<VerifiedTarget>;
  /** Post `text` to `target`. Returns the platform's id for the post. Throws ConnectorError. */
  send(credential: string, target: string, text: string): Promise<{ messageRef: string }>;
}

/** The connector for a platform that has none yet. Says so; never fakes a result. */
export function unavailableConnector(platform: ConnectionPlatform): ChannelConnector {
  const refuse = async (): Promise<never> => {
    throw new ConnectorError("PLATFORM_NOT_AVAILABLE", "Connecting this platform is not available yet.");
  };
  return { platform, available: false, mode: null, verify: refuse, send: refuse };
}
