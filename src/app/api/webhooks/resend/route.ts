import { z } from "zod";
import { serviceStore } from "@/lib/db";
import { verifySvixSignature } from "@/lib/notifications/svix";

export const dynamic = "force-dynamic";
const MAX_BODY_BYTES = 1024 * 1024;

const payloadSchema = z.object({
  type: z.string().trim().min(1).max(100),
  created_at: z.string().datetime({ offset: true }),
  data: z.object({
    email_id: z.string().trim().min(1).max(255).optional(),
    error: z.union([z.string(), z.object({ message: z.string().optional() }).passthrough()]).optional(),
    reason: z.string().optional(),
    bounce: z.object({
      message: z.string().optional(),
      type: z.string().optional(),
      // Resend documents this as `subType`; accept the older lowercase
      // spelling too so replayed fixtures from either shape remain useful.
      subType: z.string().optional(),
      subtype: z.string().optional(),
    }).passthrough().optional(),
  }).passthrough(),
}).passthrough();

function errorText(data: z.infer<typeof payloadSchema>["data"]): string | null {
  if (typeof data.error === "string") return data.error.slice(0, 500);
  if (data.error && typeof data.error === "object" && typeof data.error.message === "string") {
    return data.error.message.slice(0, 500);
  }
  if (typeof data.bounce?.message === "string") return data.bounce.message.slice(0, 500);
  if (typeof data.reason === "string") return data.reason.slice(0, 500);
  return null;
}

/**
 * Resend/Svix delivery webhook.
 *
 * Signature verification happens against `request.text()` before JSON is
 * parsed. The route stores only a small non-PII metadata projection and calls
 * a service-role-only RPC whose Svix-id primary key makes provider retries
 * harmless.
 */
export async function POST(req: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET?.trim() ?? "";
  if (!secret) {
    return Response.json({ ok: false, error: "webhook_not_configured" }, { status: 503 });
  }

  const declaredLength = Number(req.headers.get("content-length") ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return Response.json({ ok: false, error: "payload_too_large" }, { status: 413 });
  }

  const rawBody = await req.text();
  if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
    return Response.json({ ok: false, error: "payload_too_large" }, { status: 413 });
  }

  const verified = verifySvixSignature({
    rawBody,
    svixId: req.headers.get("svix-id"),
    svixTimestamp: req.headers.get("svix-timestamp"),
    svixSignature: req.headers.get("svix-signature"),
    secret,
  });
  if (!verified.ok) {
    // Keep the response deliberately generic; signature-oracle detail belongs
    // in server logs, not in a public endpoint.
    console.warn(`[resend-webhook] rejected: ${verified.reason}`);
    return Response.json({ ok: false, error: "invalid_signature" }, { status: 400 });
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const parsed = payloadSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return Response.json({ ok: false, error: "invalid_payload" }, { status: 422 });
  }

  const svixId = req.headers.get("svix-id")!.trim();
  const metadata: Record<string, unknown> = {};
  if (parsed.data.data.bounce?.type) metadata.bounceType = parsed.data.data.bounce.type;
  const bounceSubtype = parsed.data.data.bounce?.subType ?? parsed.data.data.bounce?.subtype;
  if (bounceSubtype) metadata.bounceSubtype = bounceSubtype;

  try {
    const result = await serviceStore().support.applyEmailWebhook({
      svixId,
      eventType: parsed.data.type,
      providerMessageId: parsed.data.data.email_id ?? null,
      eventCreatedAt: parsed.data.created_at,
      error: errorText(parsed.data.data),
      metadata,
    });
    return Response.json({ ok: true, data: result });
  } catch (error) {
    console.error("[resend-webhook] apply failed", error);
    // A non-2xx tells Svix to retry. The database event-id primary key keeps
    // that retry idempotent after a partially completed request.
    return Response.json({ ok: false, error: "processing_failed" }, { status: 500 });
  }
}
