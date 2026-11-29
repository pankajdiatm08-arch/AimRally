import { z } from "zod";
import { callerKey, consume } from "@/lib/api/rateLimit";
import { consumeBoth } from "@/lib/api/sharedRateLimit";
import { fail, failValidation, ok,failDisabled } from "@/lib/api/response";
import { isEnabled } from "@/lib/config/flags";

export const dynamic = "force-dynamic";

const fallbackSupportSchema = z.object({
  name: z.string().trim().max(120).optional(),
  email: z.string().trim().email().max(254),
  category: z.string().trim().min(2).max(80),
  subject: z.string().trim().min(3).max(160),
  message: z.string().trim().min(10).max(3000),
  containsNoSensitiveData: z.literal(true),
}).strict();

const SENSITIVE = /(?:\botp\b|one[- ]?time code|password|passcode|cvv|card\s*(?:number|no)|upi\s*pin|access[_ -]?token|api[_ -]?key|secret[_ -]?key|private[_ -]?key|bearer\s+[a-z0-9._~-]+)/i;

function configuredEndpoint(): URL | null {
  const raw = process.env.FORMSUBMIT_ENDPOINT?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:" || (host !== "formsubmit.co" && host !== "www.formsubmit.co")) {
      return null;
    }
    if (url.username || url.password || url.port) return null;
    return url;
  } catch {
    return null;
  }
}

/**
 * Last-resort anonymous contact transport.
 *
 * FormSubmit is deliberately NOT an authentication, OTP, payment or account
 * notification provider. The native support record remains the primary path;
 * this endpoint is offered only after that path fails, and it sends no order,
 * session, user-id or authentication context.
 */
export async function POST(req: Request) {
  if (!(await isEnabled("enableFormSubmitContactFallback"))) {
    return failDisabled();
  }

  const endpoint = configuredEndpoint();
  if (!endpoint) {
    return fail("NOT_CONFIGURED", "Sending by email is not available right now. Please try again later.", 503);
  }

  const parsed = fallbackSupportSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  const combined = `${parsed.data.subject}\n${parsed.data.message}`;
  if (SENSITIVE.test(combined)) {
    return fail(
      "VALIDATION_FAILED",
      "Do not send passwords, one-time codes, payment credentials or access secrets through the backup form.",
      422,
      "message"
    );
  }

  const gate = await consumeBoth("support", callerKey(req), consume);
  if (!gate.allowed) {
    return fail("RATE_LIMITED", `Too many messages. Try again in ${Math.ceil(gate.retryAfter / 60)} minutes.`, 429);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const body = new URLSearchParams({
      name: parsed.data.name ?? "Learning network visitor",
      email: parsed.data.email,
      category: parsed.data.category,
      subject: parsed.data.subject,
      message: parsed.data.message,
      _subject: `[Support backup] ${parsed.data.subject}`,
      _template: "table",
      _captcha: "false",
    });
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body,
      redirect: "error",
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) {
      return fail("UPSTREAM_UNAVAILABLE", "We could not send that by email. Please try again in a few minutes.", 502);
    }
    return ok({ accepted: true, transport: "formsubmit", storesConversation: false }, 202);
  } catch {
    return fail("UPSTREAM_UNAVAILABLE", "Sending by email is not working right now. Please try again in a few minutes.", 502);
  } finally {
    clearTimeout(timeout);
  }
}
