import { z } from "zod";
import { callerKey, consume } from "@/lib/api/rateLimit";
import { consumeBoth } from "@/lib/api/sharedRateLimit";
import { fail, failValidation, ok,failDisabled } from "@/lib/api/response";
import { isEnabled } from "@/lib/config/flags";
import { hasSensitiveSupportData, notifySupportInbox } from "@/lib/support/formSubmit";

export const dynamic = "force-dynamic";

const fallbackSupportSchema = z.object({
  name: z.string().trim().max(120).optional(),
  email: z.string().trim().email().max(254),
  category: z.string().trim().min(2).max(80),
  subject: z.string().trim().min(3).max(160),
  message: z.string().trim().min(10).max(3000),
  containsNoSensitiveData: z.literal(true),
}).strict();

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

  const parsed = fallbackSupportSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  if (hasSensitiveSupportData({ subject: parsed.data.subject, message: parsed.data.message })) {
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

  try {
    const accepted = await notifySupportInbox({
      name: parsed.data.name,
      email: parsed.data.email,
      category: parsed.data.category,
      subject: parsed.data.subject,
      message: parsed.data.message,
    });
    if (!accepted) {
      return fail("UPSTREAM_UNAVAILABLE", "We could not send that by email. Please try again in a few minutes.", 502);
    }
    return ok({ accepted: true, transport: "formsubmit", storesConversation: false }, 202);
  } catch {
    return fail("UPSTREAM_UNAVAILABLE", "Sending by email is not working right now. Please try again in a few minutes.", 502);
  }
}
