/**
 * Browser-safe connector endpoint validation. Keep this module free of Node
 * built-ins because Zod schemas are shared by server and client bundles.
 */
function unsafeIPv4Literal(address: string): boolean {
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

function looksLikeIPv4(host: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
}

function unsafeIPv6Literal(address: string): boolean {
  // `.split(...)` on a string always returns at least one element; the
  // fallback is only to satisfy the generic `string[]` index type.
  const normal = address.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0] ?? "";
  if (normal === "::" || normal === "::1") return true;
  if (normal.startsWith("fc") || normal.startsWith("fd") || normal.startsWith("fe8") ||
      normal.startsWith("fe9") || normal.startsWith("fea") || normal.startsWith("feb") ||
      normal.startsWith("ff") || normal.startsWith("2001:db8")) return true;
  const mapped = normal.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  return mapped ? unsafeIPv4Literal(mapped) : false;
}

function looksLikeIPv6(host: string): boolean {
  return host.includes(":");
}

/**
 * Validate the stable URL shape at the request boundary. DNS is deliberately
 * re-checked immediately before dispatch in urlSafety.ts to prevent rebinding.
 */
export function parseIntegrationEndpoint(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Connector endpoint is not a valid URL.");
  }
  if (url.protocol !== "https:") throw new Error("Connector endpoint must use HTTPS.");
  if (url.username || url.password) throw new Error("Connector endpoint must not contain URL credentials.");
  if (url.hash) throw new Error("Connector endpoint must not contain a fragment.");

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const isLiteralV4 = looksLikeIPv4(host);
  const isLiteralV6 = looksLikeIPv6(host);
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
      host.endsWith(".internal") || host.endsWith(".home.arpa") || host === "metadata.google.internal" ||
      (!host.includes(".") && !isLiteralV6) ||
      (isLiteralV4 && unsafeIPv4Literal(host)) ||
      (isLiteralV6 && unsafeIPv6Literal(host))) {
    throw new Error("Connector endpoint must be a public HTTPS host.");
  }
  return url;
}
