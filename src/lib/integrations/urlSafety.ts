import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { parseIntegrationEndpoint } from "@/lib/integrations/endpointPolicy";

function unsafeIPv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  // `parts.length === 4` is already guaranteed above, so these four reads
  // never actually miss — the `?? -1` fallbacks exist only so TypeScript's
  // generic `number[]` type (which cannot see that earlier length check)
  // doesn't treat every comparison below as possibly-undefined. -1 can
  // never satisfy any of the specific ranges being checked, so a fallback
  // that could in principle never trigger still fails closed if it did.
  const a = parts[0] ?? -1, b = parts[1] ?? -1, c = parts[2] ?? -1;
  return a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224;
}

function unsafeIPv6(address: string): boolean {
  // `.split(...)` on a string always returns at least one element; the
  // fallback is only to satisfy the generic `string[]` index type.
  const normal = address.toLowerCase().split("%")[0] ?? "";
  if (normal === "::" || normal === "::1") return true;
  if (normal.startsWith("fc") || normal.startsWith("fd") || normal.startsWith("fe8") ||
      normal.startsWith("fe9") || normal.startsWith("fea") || normal.startsWith("feb") ||
      normal.startsWith("ff") || normal.startsWith("2001:db8")) return true;
  // IPv4-mapped IPv6.
  const mapped = normal.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  return mapped ? unsafeIPv4(mapped) : false;
}

export function isUnsafeIntegrationAddress(address: string): boolean {
  const version = isIP(address);
  return version === 4 ? unsafeIPv4(address) : version === 6 ? unsafeIPv6(address) : true;
}

export type ResolvedIntegrationEndpoint = {
  url: URL;
  address: string;
  family: 4 | 6;
};

/**
 * Resolve immediately before dispatch and return the exact public address the
 * transport must connect to. Every answer must be public; accepting one safe
 * answer while silently ignoring a private one makes DNS rebinding possible.
 */
export async function resolveSafeIntegrationEndpoint(raw: string): Promise<ResolvedIntegrationEndpoint> {
  const url = parseIntegrationEndpoint(raw);
  const addresses = await lookup(url.hostname, { all: true, verbatim: true });
  if (addresses.length === 0 || addresses.some((entry) => isUnsafeIntegrationAddress(entry.address))) {
    throw new Error("Connector endpoint resolved to a private or unsafe address.");
  }
  const selected = addresses.find((entry) => entry.family === 4) ?? addresses[0];
  if (!selected || (selected.family !== 4 && selected.family !== 6)) {
    throw new Error("Connector endpoint did not resolve to a usable public address.");
  }
  return { url, address: selected.address, family: selected.family };
}

/** Backwards-compatible shape validator used by existing callers/tests. */
export async function assertSafeIntegrationEndpoint(raw: string): Promise<URL> {
  return (await resolveSafeIntegrationEndpoint(raw)).url;
}
