import type {
  SupportConversationRow,
  SupportFaqRow,
  SupportMessageRow,
} from "../rows";
import type {
  SupportCategory,
  SupportConversation,
  SupportEmailDeliveryStatus,
  SupportFaq,
  SupportMessage,
  SupportStatus,
} from "../types";
import { asRows, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;
const cats: SupportCategory[] = [
  "general", "account", "payments", "class", "mentor", "safety", "technical",
  "in_person_request", "mentor_replacement", "learner_seat_transfer",
];
const states: SupportStatus[] = ["open", "waiting_on_user", "waiting_on_support", "closed"];
const deliveryStates: SupportEmailDeliveryStatus[] = [
  "not_applicable", "pending", "accepted", "delivered", "failed", "bounced",
];

const conv = (r: SupportConversationRow): SupportConversation => ({
  id: r.id,
  userId: r.user_id,
  guestName: r.guest_name,
  guestEmail: r.guest_email,
  category: cats.includes(r.category as SupportCategory) ? r.category as SupportCategory : "general",
  subject: r.subject,
  status: states.includes(r.status as SupportStatus) ? r.status as SupportStatus : "open",
  priority: r.priority === "low" || r.priority === "high" || r.priority === "urgent"
    ? r.priority
    : "normal",
  context: r.context ?? {},
  assignedTo: r.assigned_to,
  lastMessageAt: r.last_message_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export function supportCenterRepo(client: ClientGetter) {
  return {
    async listFaqs(includeDisabled = false): Promise<SupportFaq[]> {
      const sb = await client();
      let q = sb.from("support_faqs")
        .select("key,category,question,answer,keywords,href,enabled,sort_order")
        .order("sort_order");
      if (!includeDisabled) q = q.eq("enabled", true);
      const { data, error } = await q;
      assertOk(error);
      return asRows<SupportFaqRow>(data).map((r) => ({
        key: r.key, category: r.category, question: r.question, answer: r.answer,
        keywords: r.keywords ?? [], href: r.href, enabled: r.enabled, sortOrder: r.sort_order,
      }));
    },

    async create(input: {
      name?: string | null;
      email?: string | null;
      category: SupportCategory;
      subject: string;
      message: string;
      context?: Record<string, unknown>;
    }) {
      const sb = await client();
      const { data, error } = await sb.rpc("create_support_conversation", {
        p_name: input.name ?? null,
        p_email: input.email ?? null,
        p_category: input.category,
        p_subject: input.subject,
        p_message: input.message,
        p_context: input.context ?? {},
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return {
        conversationId: String(r.conversation_id ?? ""),
        status: String(r.status ?? "waiting_on_support") as SupportStatus,
      };
    },

    async forUser(userId: string, limit = 50): Promise<SupportConversation[]> {
      const sb = await client();
      const { data, error } = await sb.from("support_conversations")
        .select("*").eq("user_id", userId).order("last_message_at", { ascending: false }).limit(limit);
      assertOk(error);
      return asRows<SupportConversationRow>(data).map(conv);
    },

    async queue(status?: SupportStatus, limit = 100): Promise<SupportConversation[]> {
      const sb = await client();
      let q = sb.from("support_conversations").select("*")
        .order("last_message_at", { ascending: false }).limit(limit);
      if (status) q = q.eq("status", status);
      const { data, error } = await q;
      assertOk(error);
      return asRows<SupportConversationRow>(data).map(conv);
    },

    async byId(id: string): Promise<SupportConversation | null> {
      const sb = await client();
      const { data, error } = await sb.from("support_conversations").select("*").eq("id", id).maybeSingle();
      if (error || !data) return null;
      return conv(data as unknown as SupportConversationRow);
    },

    async messages(id: string): Promise<SupportMessage[]> {
      const sb = await client();
      const { data, error } = await sb.from("support_messages")
        .select("id,conversation_id,sender_kind,sender_id,body,created_at,email_delivery_status,email_delivery_error,email_delivery_attempted_at,email_delivery_attempt_count,email_delivery_provider_id,email_delivery_next_retry_at,email_delivery_last_event_at")
        .eq("conversation_id", id).order("created_at");
      assertOk(error);
      return asRows<SupportMessageRow>(data).map((r) => ({
        id: r.id,
        conversationId: r.conversation_id,
        senderKind: (["user", "admin", "bot", "system"].includes(r.sender_kind)
          ? r.sender_kind
          : "system") as SupportMessage["senderKind"],
        senderId: r.sender_id,
        body: r.body,
        createdAt: r.created_at,
        emailDeliveryStatus: (deliveryStates.includes(r.email_delivery_status as SupportEmailDeliveryStatus)
          ? r.email_delivery_status
          : "not_applicable") as SupportEmailDeliveryStatus,
        emailDeliveryError: r.email_delivery_error,
        emailDeliveryAttemptedAt: r.email_delivery_attempted_at,
        emailDeliveryAttemptCount: Number(r.email_delivery_attempt_count ?? 0),
        emailDeliveryProviderId: r.email_delivery_provider_id,
        emailDeliveryNextRetryAt: r.email_delivery_next_retry_at,
        emailDeliveryLastEventAt: r.email_delivery_last_event_at,
      }));
    },

    async reply(id: string, body: string) {
      const sb = await client();
      const { data, error } = await sb.rpc("add_support_message", {
        p_conversation_id: id,
        p_body: body,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return {
        messageId: String(r.message_id ?? ""),
        status: String(r.status ?? "waiting_on_support") as SupportStatus,
      };
    },

    async close(id: string, reason: string) {
      const sb = await client();
      const { data, error } = await sb.rpc("close_support_conversation", {
        p_conversation_id: id,
        p_reason: reason,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return { conversationId: String(r.conversation_id ?? id), status: "closed" as const };
    },

    /** Atomically start, or safely resume, one idempotent provider attempt. */
    async beginEmailDelivery(messageId: string, staleAfterSeconds = 15 * 60): Promise<{ attemptCount: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("begin_support_email_delivery", {
        p_message_id: messageId,
        p_stale_after_seconds: staleAfterSeconds,
      });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return { attemptCount: Math.max(1, Number(row.attempt_count ?? 1)) };
    },

    /** Narrow RPC: only the immediate provider request outcome, never message content. */
    async setEmailDelivery(
      messageId: string,
      status: "accepted" | "failed",
      options: {
        error?: string | null;
        providerMessageId?: string | null;
        retryAfterSeconds?: number | null;
      } = {}
    ) {
      const sb = await client();
      const { data, error } = await sb.rpc("set_support_email_delivery", {
        p_message_id: messageId,
        p_status: status,
        p_error: options.error ?? null,
        p_provider_message_id: options.providerMessageId ?? null,
        p_retry_after_seconds: options.retryAfterSeconds ?? null,
      });
      assertOk(error);
      return data;
    },

    /** Service-role only: apply one signature-verified Resend/Svix event. */
    async applyEmailWebhook(input: {
      svixId: string;
      eventType: string;
      providerMessageId: string | null;
      eventCreatedAt: string;
      error?: string | null;
      metadata?: Record<string, unknown>;
    }) {
      const sb = await client();
      const { data, error } = await sb.rpc("apply_support_email_webhook", {
        p_svix_id: input.svixId,
        p_event_type: input.eventType,
        p_provider_message_id: input.providerMessageId,
        p_event_created_at: input.eventCreatedAt,
        p_error: input.error ?? null,
        p_metadata: input.metadata ?? {},
      });
      assertOk(error);
      return data;
    },
  };
}
