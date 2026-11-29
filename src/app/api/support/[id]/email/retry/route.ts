import { ok, fail, failFromError } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { deliverGuestSupportReply } from "@/lib/notifications/supportDelivery";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Context) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const { id } = await params;
  const body = await req.json().catch(() => ({})) as { messageId?: unknown };
  const messageId = typeof body.messageId === "string" ? body.messageId : "";
  if (!messageId) return fail("VALIDATION_FAILED", "Choose a support reply to resend.", 422);

  try {
    const data = store();
    const conversation = await data.support.byId(id);
    if (!conversation || conversation.userId || !conversation.guestEmail) {
      return fail("NOT_FOUND", "No guest support conversation was found.", 404);
    }

    const message = (await data.support.messages(id)).find((item) => item.id === messageId);
    if (!message || message.senderKind !== "admin") {
      return fail("NOT_FOUND", "No staff reply was found.", 404);
    }
    const stalePending = message.emailDeliveryStatus === "pending" &&
      Boolean(message.emailDeliveryAttemptedAt) &&
      Date.now() >= Date.parse(message.emailDeliveryAttemptedAt!) + 15 * 60 * 1000;
    if (!["failed", "bounced"].includes(message.emailDeliveryStatus) && !stalePending) {
      return fail("CONFLICT", "This email is not waiting for a retry.", 409);
    }
    if (message.emailDeliveryNextRetryAt && Date.now() < Date.parse(message.emailDeliveryNextRetryAt)) {
      return fail("RATE_LIMITED", "Please wait before retrying this email.", 429);
    }

    const fallbackAttemptCount = stalePending
      ? Math.max(1, message.emailDeliveryAttemptCount)
      : Math.max(1, message.emailDeliveryAttemptCount + 1);

    return ok(await deliverGuestSupportReply({
      messageId,
      guestEmail: conversation.guestEmail,
      guestName: conversation.guestName,
      subject: conversation.subject,
      body: message.body,
      fallbackAttemptCount,
    }));
  } catch (error) {
    return failFromError(error);
  }
}
