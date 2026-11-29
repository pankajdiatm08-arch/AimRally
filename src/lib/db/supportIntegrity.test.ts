import { readFileSync } from "fs";
import { join } from "path";
import { beforeEach, describe, expect, it } from "vitest";
import { MockStore } from "./mock/store";
import { callRpc } from "./mock/rpc";

const ADMIN = "00000000-0000-4000-8000-0000000000a1";
const USER = "00000000-0000-4000-8000-0000000000u1";
const CONVERSATION = "00000000-0000-4000-8000-0000000000c1";
const MESSAGE = "00000000-0000-4000-8000-0000000000m1";

let store: MockStore;

beforeEach(() => {
  store = new MockStore();
  store.rows("profiles").push(
    { id: ADMIN, full_name: "Platform Admin", is_internal: true },
    { id: USER, full_name: "Ordinary User", is_internal: false }
  );
  store.rows("role_memberships").push(
    { user_id: ADMIN, role: "admin", status: "active" },
    { user_id: USER, role: "learner", status: "active" }
  );
  store.rows("admin_profiles").push({
    user_id: ADMIN, scopes: ["platform"], staff_email: "admin@mentorpool.test",
  });
  store.rows("support_conversations").push({
    id: CONVERSATION,
    user_id: null,
    guest_email: "guest@example.com",
    guest_name: "Guest",
    subject: "Help",
    status: "waiting_on_user",
  });
  store.rows("support_messages").push({
    id: MESSAGE,
    conversation_id: CONVERSATION,
    sender_kind: "admin",
    sender_id: ADMIN,
    body: "The original staff reply",
    created_at: "2026-08-07T00:00:00.000Z",
    email_delivery_status: "not_applicable",
    email_delivery_error: null,
    email_delivery_attempted_at: null,
    email_delivery_attempt_count: 0,
    email_delivery_provider_id: null,
    email_delivery_next_retry_at: null,
    email_delivery_last_event_at: null,
  });
});

describe("support email integrity", () => {
  it("serialises one attempt and changes only delivery bookkeeping", async () => {
    const original = { ...store.rows("support_messages")[0]! };

    const begun = await callRpc(store, "begin_support_email_delivery", {
      p_message_id: MESSAGE,
      p_stale_after_seconds: 900,
    }, ADMIN);
    expect(begun.error).toBeNull();
    expect((begun.data as { attempt_count: number }).attempt_count).toBe(1);

    const duplicate = await callRpc(store, "begin_support_email_delivery", {
      p_message_id: MESSAGE,
      p_stale_after_seconds: 900,
    }, ADMIN);
    expect(duplicate.error?.message).toBe("EMAIL_IN_FLIGHT");

    const accepted = await callRpc(store, "set_support_email_delivery", {
      p_message_id: MESSAGE,
      p_status: "accepted",
      p_provider_message_id: "resend_123",
    }, ADMIN);
    expect(accepted.error).toBeNull();

    const changed = store.rows("support_messages")[0]!;
    expect(changed.body).toBe(original.body);
    expect(changed.sender_kind).toBe(original.sender_kind);
    expect(changed.sender_id).toBe(original.sender_id);
    expect(changed.created_at).toBe(original.created_at);
    expect(changed.email_delivery_status).toBe("accepted");
    expect(changed.email_delivery_attempt_count).toBe(1);
    expect(changed.email_delivery_provider_id).toBe("resend_123");
  });

  it("applies signed-provider outcomes idempotently and ignores stale events", async () => {
    await callRpc(store, "begin_support_email_delivery", { p_message_id: MESSAGE }, ADMIN);
    await callRpc(store, "set_support_email_delivery", {
      p_message_id: MESSAGE, p_status: "accepted", p_provider_message_id: "resend_123",
    }, ADMIN);

    const delivered = await callRpc(store, "apply_support_email_webhook", {
      p_svix_id: "evt_1",
      p_event_type: "email.delivered",
      p_provider_message_id: "resend_123",
      p_event_created_at: "2026-08-07T01:00:00.000Z",
      p_metadata: {},
    }, null);
    expect(delivered.error).toBeNull();
    expect(store.rows("support_messages")[0]!.email_delivery_status).toBe("delivered");

    const duplicate = await callRpc(store, "apply_support_email_webhook", {
      p_svix_id: "evt_1",
      p_event_type: "email.bounced",
      p_provider_message_id: "resend_123",
      p_event_created_at: "2026-08-07T02:00:00.000Z",
    }, null);
    expect((duplicate.data as { duplicate: boolean }).duplicate).toBe(true);
    expect(store.rows("support_messages")[0]!.email_delivery_status).toBe("delivered");

    const stale = await callRpc(store, "apply_support_email_webhook", {
      p_svix_id: "evt_2",
      p_event_type: "email.bounced",
      p_provider_message_id: "resend_123",
      p_event_created_at: "2026-08-07T00:59:00.000Z",
      p_error: "old bounce",
    }, null);
    expect((stale.data as { result: string }).result).toBe("stale");
    expect(store.rows("support_messages")[0]!.email_delivery_status).toBe("delivered");
  });


  it("replays a verified webhook that arrived before the provider id was recorded", async () => {
    const early = await callRpc(store, "apply_support_email_webhook", {
      p_svix_id: "evt_early",
      p_event_type: "email.delivered",
      p_provider_message_id: "resend_early",
      p_event_created_at: "2026-08-07T01:00:00.000Z",
      p_metadata: {},
    }, null);
    expect((early.data as { result: string }).result).toBe("unmatched");
    expect(store.rows("support_messages")[0]!.email_delivery_status).toBe("not_applicable");

    await callRpc(store, "begin_support_email_delivery", { p_message_id: MESSAGE }, ADMIN);
    const accepted = await callRpc(store, "set_support_email_delivery", {
      p_message_id: MESSAGE,
      p_status: "accepted",
      p_provider_message_id: "resend_early",
    }, ADMIN);

    expect(accepted.error).toBeNull();
    expect((accepted.data as { status: string }).status).toBe("delivered");
    expect(store.rows("support_messages")[0]!.email_delivery_status).toBe("delivered");
    expect(store.rows("support_messages")[0]!.email_delivery_last_event_at)
      .toBe("2026-08-07T01:00:00.000Z");
    const event = store.rows("support_email_webhook_events")
      .find((row) => row.svix_id === "evt_early");
    expect(event?.processing_result).toBe("applied");
    expect(event?.matched_message_id).toBe(MESSAGE);
  });

  it("refuses ordinary users and browser admins at the service-role boundary", async () => {
    // Not an exact match: this RPC's SCOPE_REQUIRED carries the same
    // descriptive suffix `requireScope()` uses everywhere else in this file
    // (`rpc.test.ts` itself only ever asserts `.toContain("SCOPE_REQUIRED")`
    // for exactly this reason).
    expect((await callRpc(store, "begin_support_email_delivery", {
      p_message_id: MESSAGE,
    }, USER)).error?.message).toContain("SCOPE_REQUIRED");

    expect((await callRpc(store, "apply_support_email_webhook", {
      p_svix_id: "evt_browser",
      p_event_type: "email.delivered",
      p_provider_message_id: "resend_123",
      p_event_created_at: "2026-08-07T01:00:00.000Z",
    }, ADMIN)).error?.message).toBe("FORBIDDEN");

    store.rows("support_messages")[0]!.sender_kind = "user";
    expect((await callRpc(store, "begin_support_email_delivery", {
      p_message_id: MESSAGE,
    }, ADMIN)).error?.message).toBe("CONFLICT");
  });

  it("has no broad message UPDATE policy and exposes webhook writes only by RPC", () => {
    const migration049 = readFileSync(
      join(process.cwd(), "supabase", "migrations", "049_support_email_integrity.sql"),
      "utf8"
    );
    const migration051 = readFileSync(
      join(process.cwd(), "supabase", "migrations", "051_support_email_webhooks.sql"),
      "utf8"
    );
    expect(migration049).toContain("drop policy if exists support_message_platform_update");
    // Bounded, not `[\s\S]*` — an unbounded gap here false-matched across
    // the WHOLE combined file: "create policy" for some unrelated table,
    // followed eventually by the word "support_messages" in a comment or
    // function body, followed eventually by a `select ... for update` row
    // lock (which `begin_support_email_delivery` genuinely uses, for
    // serialization — a lock is not a policy). {0,300} is enough to span one
    // real `create policy ... on ... support_messages ... for update`
    // statement and no more.
    expect(`${migration049}\n${migration051}`).not.toMatch(
      /create\s+policy[\s\S]{0,300}support_messages[\s\S]{0,300}for\s+update/i
    );
    expect(migration051).toContain("function public.begin_support_email_delivery");
    expect(migration051).toContain("function public.apply_support_email_webhook");
    expect(migration051).toContain("to service_role");
  });
});
