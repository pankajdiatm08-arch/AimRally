import { request } from "node:https";
import { resolveSafeIntegrationEndpoint } from "@/lib/integrations/urlSafety";

const RESPONSE_DRAIN_LIMIT = 64 * 1024;

/**
 * POST JSON to a connector without a second DNS lookup.
 *
 * The socket connects to the public IP resolved by our safety policy while
 * TLS SNI and certificate verification use the original hostname. Node's
 * native HTTPS client does not follow redirects, closing both DNS-rebinding
 * and redirect-to-private-host SSRF paths.
 */
export async function postJsonToPinnedPublicEndpoint(input: {
  endpoint: string;
  body: string;
  headers: Record<string, string>;
  timeoutMs?: number;
}): Promise<{ status: number }> {
  const resolved = await resolveSafeIntegrationEndpoint(input.endpoint);
  const timeoutMs = Math.max(1_000, Math.min(input.timeoutMs ?? 10_000, 30_000));

  return await new Promise((resolve, reject) => {
    const req = request({
      protocol: "https:",
      hostname: resolved.address,
      family: resolved.family,
      port: resolved.url.port ? Number(resolved.url.port) : 443,
      path: `${resolved.url.pathname}${resolved.url.search}`,
      method: "POST",
      servername: resolved.url.hostname,
      rejectUnauthorized: true,
      headers: {
        ...input.headers,
        Host: resolved.url.host,
        "Content-Length": Buffer.byteLength(input.body),
      },
    }, (response) => {
      let drained = 0;
      response.on("data", (chunk: Buffer) => {
        drained += chunk.length;
        // We never need the body. Stop retaining it while still draining the
        // socket enough for a clean close and connection reuse.
        if (drained > RESPONSE_DRAIN_LIMIT) response.destroy();
      });
      response.on("end", () => resolve({ status: response.statusCode ?? 0 }));
      response.on("close", () => {
        if (drained > RESPONSE_DRAIN_LIMIT) resolve({ status: response.statusCode ?? 0 });
      });
    });

    req.once("error", reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error("Connector request timed out.")));
    req.end(input.body);
  });
}
