import { createHmac } from "crypto";
import { isEnabled } from "@/lib/config/flags";
import { serviceStore } from "@/lib/db";
import { postJsonToPinnedPublicEndpoint } from "./httpsTransport";

const MAX_ERROR = 900;

function integrationSecret(ref: string): string | null {
  if (!/^[A-Z][A-Z0-9_]{2,39}$/.test(ref)) return null;
  return process.env[`LMS_INTEGRATION_SECRET_${ref}`] ?? null;
}

function retrySeconds(attempt: number): number {
  return Math.min(21_600, Math.max(60, 60 * 2 ** Math.max(0, attempt - 1)));
}

export async function dispatchInstitutionIntegrations(limit = 25): Promise<{
  claimed: number;
  delivered: number;
  failed: number;
}> {
  if (!(await isEnabled("enableLmsConnectors"))) {
    return { claimed: 0, delivered: 0, failed: 0 };
  }

  const data = serviceStore();
  const events = await data.integrations.claim(limit);
  let delivered = 0;
  let failed = 0;

  for (const event of events) {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const body = JSON.stringify({
      id: event.eventId,
      type: event.eventType,
      entity: { type: event.entityType, id: event.entityId },
      data: event.payload,
      sentAt: new Date().toISOString(),
    });
    const secret = integrationSecret(event.secretKeyRef);

    try {
      if (!secret) throw new Error(`Missing environment secret for ${event.secretKeyRef}`);
      const signature = createHmac("sha256", secret)
        .update(`${timestamp}.${body}`)
        .digest("hex");
      const response = await postJsonToPinnedPublicEndpoint({
        endpoint: event.endpointUrl,
        body,
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "MentorPool-Institution-Connector/1.0",
          "X-MentorPool-Event-Id": event.eventId,
          "X-MentorPool-Timestamp": timestamp,
          "X-MentorPool-Signature": `v1=${signature}`,
        },
      });
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`Endpoint returned HTTP ${response.status}`);
      }
      await data.integrations.finish({
        eventId: event.eventId,
        lockToken: event.lockToken,
        success: true,
      });
      delivered++;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Connector delivery failed";
      await data.integrations.finish({
        eventId: event.eventId,
        lockToken: event.lockToken,
        success: false,
        error: message.slice(0, MAX_ERROR),
        retrySeconds: retrySeconds(event.attempts),
      });
      failed++;
    }
  }
  return { claimed: events.length, delivered, failed };
}
