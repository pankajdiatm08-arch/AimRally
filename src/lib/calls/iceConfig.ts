/**
 * ICE servers for in-app calls — free public STUN, plus an OPTIONAL TURN
 * relay from the environment.
 *
 * ⚠️  NOTHING HERE COSTS MONEY BY DEFAULT, AND THAT HAS A PRICE.
 *
 *     STUN only tells each browser its own public address; the audio then
 *     flows directly between the two devices. That works for most home and
 *     mobile networks. It does NOT work when both sides sit behind strict
 *     (symmetric) NATs or firewalls that block peer-to-peer UDP — some
 *     corporate, campus and carrier-grade-NAT networks. Only a TURN relay
 *     fixes those, and a TURN relay carries the audio, so it costs bandwidth.
 *
 *     So TURN is opt-in: set all three of CALL_TURN_URL, CALL_TURN_USERNAME
 *     and CALL_TURN_CREDENTIAL. Without them a minority of pairs cannot
 *     connect, and the call ends with "Couldn't connect — try the class Q&A
 *     instead" rather than hanging.
 *
 * ⚠️  A PARTIAL TURN CONFIGURATION IS IGNORED, NOT HALF-USED. A relay URL
 *     without credentials makes every relayed attempt fail authentication,
 *     which is strictly worse than not offering it.
 *
 * ⚠️  A DIRECT CALL SHOWS EACH SIDE THE OTHER'S PUBLIC IP ADDRESS. That is
 *     how peer-to-peer works. Phone numbers stay private; IP addresses do
 *     not, unless a TURN relay is configured AND the client is forced to
 *     relay-only — which this module does not do, because without TURN that
 *     would make every call fail.
 */
import type { IceServer } from "./types";

/** Google's public STUN servers: free, no account, no credentials. */
export const DEFAULT_STUN_URLS: readonly string[] = [
  "stun:stun.l.google.com:19302",
  "stun:stun1.l.google.com:19302",
];

export type IceConfig = {
  iceServers: IceServer[];
  turnConfigured: boolean;
  /** Configuration problems, for the server log only — never shown to a person. */
  warnings: string[];
};

type Env = Record<string, string | undefined>;

const TURN_SCHEME = /^turns?:[^\s]+$/i;

export function iceConfigFromEnv(env: Env = process.env): IceConfig {
  const iceServers: IceServer[] = [{ urls: [...DEFAULT_STUN_URLS] }];
  const warnings: string[] = [];

  const rawUrl = env.CALL_TURN_URL?.trim() ?? "";
  const username = env.CALL_TURN_USERNAME?.trim() ?? "";
  const credential = env.CALL_TURN_CREDENTIAL?.trim() ?? "";
  const anySet = Boolean(rawUrl || username || credential);

  if (!anySet) return { iceServers, turnConfigured: false, warnings };

  if (!rawUrl || !username || !credential) {
    warnings.push("TURN is partly configured (CALL_TURN_URL, CALL_TURN_USERNAME and CALL_TURN_CREDENTIAL are all required) - ignoring it.");
    return { iceServers, turnConfigured: false, warnings };
  }

  const urls = rawUrl.split(",").map((u) => u.trim()).filter(Boolean);
  const valid = urls.filter((u) => TURN_SCHEME.test(u));
  if (valid.length !== urls.length) {
    warnings.push("CALL_TURN_URL contains an entry that is not a turn: or turns: URL - ignoring those entries.");
  }
  if (valid.length === 0) {
    return { iceServers, turnConfigured: false, warnings };
  }

  iceServers.push({ urls: valid, username, credential });
  return { iceServers, turnConfigured: true, warnings };
}

let logged = false;

/** The process's ICE config. Warnings are logged once, without any credential. */
export function iceConfig(): IceConfig {
  const config = iceConfigFromEnv();
  if (!logged && config.warnings.length > 0) {
    logged = true;
    for (const w of config.warnings) console.warn(`[calls] ${w}`);
  }
  return config;
}
