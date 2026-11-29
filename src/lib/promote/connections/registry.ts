/**
 * 237 — which platforms have a connector on THIS server. The one list in the
 * codebase that says a platform can be connected; everything else asks it.
 *
 * Telegram is the only connector. Its transport is chosen by the
 * environment (see ./telegram.ts): live with PROMOTE_TELEGRAM_LIVE=1, a
 * labelled dry run outside production, and NOT AVAILABLE in production
 * without the live switch — production never fakes a post.
 */
import { IS_PRODUCTION } from "@/lib/config/env";
import { unavailableConnector, type ChannelConnector } from "./connector";
import { dryRunTelegramTransport, httpTelegramTransport, telegramConnector, type TelegramTransport } from "./telegram";
import type { ConnectionPlatform } from "./vocabulary";

let transportOverride: TelegramTransport | null | undefined;

export function selectTelegramTransport(env: NodeJS.ProcessEnv = process.env): TelegramTransport | null {
  if (transportOverride !== undefined) return transportOverride;
  if (env.PROMOTE_TELEGRAM_LIVE === "1") return httpTelegramTransport({ apiBase: env.PROMOTE_TELEGRAM_API_BASE });
  if (IS_PRODUCTION) return null;
  return dryRunTelegramTransport();
}

export function connectorFor(platform: ConnectionPlatform): ChannelConnector {
  if (platform === "telegram") return telegramConnector(selectTelegramTransport());
  return unavailableConnector(platform);
}

/** Tests only: `null` = Telegram not available, `undefined` = back to the environment. */
export function setTelegramTransportForTests(transport: TelegramTransport | null | undefined): void {
  transportOverride = transport;
}
