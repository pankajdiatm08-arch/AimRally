/**
 * Notification log and preferences.
 *
 * `claim()` is the idempotency primitive: notification_log is unique on
 * (user_id, event_type, entity_id), so the INSERT itself is the claim. A
 * second caller for the same event gets null back instead of a duplicate
 * message. Writes run through the service-role store — the caller is
 * virtually never the recipient, so there is no session to scope them to.
 */
import type { NotificationPreferencesRow, NotificationRow, ProfileRow } from "../rows";
import { DataError } from "../types";
import type {
  NotificationPreferences, NotificationRecord, NotificationStatus,
} from "../types";
import { asRow, asRows, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

/**
 * ⚠️  THIS IS THE SECOND PLACE CONSENT WAS DEFAULTED, AND IT DISAGREED WITH
 *     THE DATABASE.
 *
 *     Migration 008 defaulted `marketing_opt_in` and `feed_opt_in` to `true`
 *     in the schema; **176** flipped both to `false` because a pre-ticked box
 *     is not consent under the DPDP Act. This object is what a caller sees
 *     when a person has NO preferences row at all — and it still said
 *     `true`, so the migration would have been quietly undone for exactly
 *     the people it was written to protect: those who never chose anything.
 *
 *     Found by asking whether the mock mirrors 175 and 176, not by a test.
 *     Worth noting how it hid: 176 changes what Postgres writes for NEW
 *     rows; this changes what the application ASSUMES when there is no row.
 *     Both are "the default", and fixing one looks complete.
 *
 *     `email` for the channel, matching 176: WhatsApp promotional delivery
 *     carries its own opt-in regime, so it is not assumed for somebody who
 *     has chosen nothing. Transactional notices are unaffected — they are
 *     never gated on these switches.
 */
export const PREFERENCE_DEFAULTS: NotificationPreferences = {
  preferredChannel: "email",
  marketingOptIn: false,
  feedOptIn: false,
  optionalPaused: false,
};

const toRecord = (r: NotificationRow): NotificationRecord => ({
  id: r.id,
  userId: r.user_id,
  eventType: r.event_type,
  entityId: r.entity_id,
  channel: r.channel,
  status: r.status,
  payload: r.payload ?? {},
  // `?? null` rather than a bare read: an absent column and an explicit
  // null must look identical, or an unread notification counts as read.
  readAt: r.read_at ?? null,
  sentAt: r.sent_at ?? null,
  createdAt: r.created_at,
});

export function notificationsRepo(client: ClientGetter) {
  return {
    async preferences(userId: string): Promise<NotificationPreferences> {
      const sb = await client();
      const { data } = await sb
        .from("notification_preferences")
        .select("user_id, preferred_channel, marketing_opt_in, feed_opt_in, optional_paused")
        .eq("user_id", userId)
        .maybeSingle();
      const row = asRow<NotificationPreferencesRow>(data);
      if (!row) return PREFERENCE_DEFAULTS;
      return {
        preferredChannel: row.preferred_channel,
        marketingOptIn: row.marketing_opt_in,
        feedOptIn: row.feed_opt_in,
        // `=== true`: a row from before 251 (or a mock row without the
        // column) reads as not paused, which is what it was.
        optionalPaused: row.optional_paused === true,
      };
    },

    async savePreferences(
      userId: string,
      patch: Partial<NotificationPreferences>
    ): Promise<string[]> {
      const set: Record<string, string | boolean> = { user_id: userId };
      if (patch.preferredChannel !== undefined) set.preferred_channel = patch.preferredChannel;
      if (patch.marketingOptIn !== undefined) set.marketing_opt_in = patch.marketingOptIn;
      if (patch.feedOptIn !== undefined) set.feed_opt_in = patch.feedOptIn;
      if (patch.optionalPaused !== undefined) set.optional_paused = patch.optionalPaused;

      const sb = await client();
      const { error } = await sb
        .from("notification_preferences")
        .upsert(set, { onConflict: "user_id" });
      assertOk(error);
      return Object.keys(set).filter((k) => k !== "user_id");
    },

    /** The bell shows live rows only — dismissed ones survive as claims (118). */
    async list(userId: string, limit = 20, offset = 0): Promise<NotificationRecord[]> {
      const sb = await client();
      const { data } = await sb
        .from("notification_log")
        .select("*")
        .eq("user_id", userId)
        .is("dismissed_at", null)
        .order("created_at", { ascending: false })
        .range(offset, offset + limit - 1);
      return asRows<NotificationRow>(data).map(toRecord);
    },

    /** Marks everything currently unread as read. Idempotent by nature. */
    async markAllRead(userId: string, at: string): Promise<void> {
      const sb = await client();
      const { error } = await sb
        .from("notification_log")
        .update({ read_at: at })
        .eq("user_id", userId)
        .is("read_at", null);
      assertOk(error);
    },

    /**
     * The recipient clears THIS ONE from their bell at the moment they read
     * it — see 116's comment for why that is not the same act as opening the
     * dropdown to glance at subjects.
     *
     * ⚠️  A DISMISSAL, NOT A DELETE (118). The row is also the
     *     `(user_id, event_type, entity_id)` idempotency claim that 008
     *     built, and that the campaign and reminder sweeps rely on to send
     *     exactly once. Deleting it let a cleared notice come straight back
     *     on the next sweep tick. Only the retention sweep hard-deletes.
     */
    async dismiss(userId: string, id: number): Promise<void> {
      const sb = await client();
      // Ownership checked by a read first, same as every other owner-scoped
      // mutation here (e.g. `deleteLearnerProfileLink`) — and it works
      // identically against both drivers with no extra surface.
      const { data: existing } = await sb
        .from("notification_log")
        .select("id")
        .eq("id", id)
        .eq("user_id", userId)
        .maybeSingle();
      if (!existing) throw new DataError("NOT_FOUND", "No such notification.");

      // `.is("dismissed_at", null)` keeps a repeat call harmless rather than
      // moving the original dismissal time — the row is still there to be
      // updated now that this is a flag and not a delete, so without it a
      // double-click (or a second tab) would re-stamp it and quietly extend
      // what the retention sweep measures against.
      const { error } = await sb
        .from("notification_log")
        .update({ dismissed_at: new Date().toISOString() })
        .eq("id", id)
        .eq("user_id", userId)
        .is("dismissed_at", null);
      assertOk(error);
    },

    /** Retention sweep — deletes by age regardless of read state (116). */
    async purgeExpired(): Promise<number> {
      const sb = await client();
      const { data, error } = await sb.rpc("purge_old_notifications");
      assertOk(error);
      return Number(data ?? 0);
    },

    /** Public read: how long a notification lives, and how many survive per user, if nobody opens them. */
    async retentionSettings(): Promise<{ retentionDays: number; maxPerUser: number }> {
      const sb = await client();
      const { data } = await sb.from("notification_settings").select("retention_days, max_per_user").eq("id", 1).single();
      const row = data as { retention_days?: number; max_per_user?: number } | null;
      return { retentionDays: Number(row?.retention_days ?? 5), maxPerUser: Number(row?.max_per_user ?? 5) };
    },

    async adminSetRetention(input: { retentionDays: number; maxPerUser: number; reason: string }): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("admin_set_notification_settings", {
        p_retention_days: input.retentionDays, p_max_per_user: input.maxPerUser, p_reason: input.reason,
      });
      assertOk(error);
    },

    /**
     * A reminder-shaped notification is dismissed by the ACTION it was
     * about, not merely by being clicked — "you have a class in 2 hours"
     * is resolved by actually joining, not by opening the bell or even
     * clicking through to the session page. Called from `enrol()`.
     * Owner-scoped: relies on the same `notification_log_self_mark_read` RLS
     * policy (009) `dismiss` does, no service-role escalation needed.
     *
     * ⚠️  DISMISSES, DOES NOT DELETE (118) — and only rows still live, so a
     *     row already cleared keeps its original dismissal time. Deleting
     *     these destroyed the claim the reminder sweep dedupes on, which
     *     meant the next tick re-sent the very reminder joining had just
     *     resolved.
     */
    async dismissSessionReminders(userId: string, sessionId: string): Promise<void> {
      const sb = await client();
      await sb
        .from("notification_log")
        .update({ dismissed_at: new Date().toISOString() })
        .eq("user_id", userId)
        .eq("entity_id", sessionId)
        .is("dismissed_at", null)
        .in("event_type", ["reminder_24h", "reminder_1h", "waitlist_offer", "join_request_approved", "session_confirmed"]);
    },

    // ── Service-role side ───────────────────────────────────────────────
    /** Reachability for a user. An unverified phone is not a phone. */
    async target(userId: string): Promise<{ phone: string | null; email: string | null; activeRole: "learner" | "mentor" | "admin" | null } | null> {
      const sb = await client();
      const { data } = await sb
        .from("profiles")
        .select("id, phone, phone_verified, email, active_role")
        .eq("id", userId)
        .maybeSingle();
      const row = asRow<Pick<ProfileRow, "phone" | "phone_verified" | "email" | "active_role">>(data);
      if (!row) return null;
      return { phone: row.phone_verified ? row.phone : null, email: row.email, activeRole: row.active_role };
    },

    /**
     * Insert the log row that IS the idempotency claim. Null means some
     * earlier call already owns this event — do not send again.
     */
    async claim(args: {
      userId: string;
      eventType: string;
      entityId: string;
      channel: "whatsapp" | "email" | "in_app";
      payload: Record<string, unknown>;
    }): Promise<number | null> {
      const sb = await client();
      const { data, error } = await sb
        .from("notification_log")
        .insert({
          user_id: args.userId,
          event_type: args.eventType,
          entity_id: args.entityId,
          channel: args.channel,
          status: "pending",
          payload: args.payload,
        })
        .select("id")
        .single();

      if (error) {
        if (error.code === "23505") return null;
        throw new Error(
          `[notifications] could not log ${args.eventType} for ${args.userId}: ${error.message}`
        );
      }
      // FIFO cap: keep the bell bounded per-arrival rather than waiting for
      // the periodic time-based sweep — best-effort, must never block a
      // send that already succeeded.
      //
      // ⚠️  NOT `.catch()`. `sb.rpc()` returns a PostgrestFilterBuilder, which
      //     implements PromiseLike — it has `then` and NOTHING else, so
      //     `.catch()` is `undefined` and calling it throws a TypeError right
      //     here, after the row is inserted and before DRY_RUN is consulted.
      //     The mock driver hides it completely: its `rpc()` is an async
      //     function, so it returns a real Promise that does have `.catch`.
      //     Green offline, and in production `notify()` (which does not catch)
      //     turned a committed mutation into a 500, while `notifyAll()` swallowed
      //     it and silently sent nothing.
      //
      //     PostgREST reports failure by RESOLVING with `{ error }` rather than
      //     rejecting, so reading `error` is also the only thing that would ever
      //     have logged anything.
      const { error: capError } = await sb.rpc("enforce_notification_cap", {
        p_user_id: args.userId,
      });
      if (capError) console.error("[notifications] cap enforcement failed", capError);
      return (data as { id: number }).id;
    },

    async mark(
      id: number,
      status: NotificationStatus,
      opts: { channel?: "whatsapp" | "email" | "in_app"; failureReason?: string | null; sentAt?: string } = {}
    ): Promise<void> {
      const set: Record<string, string | null> = {
        status,
        failure_reason: opts.failureReason ?? null,
      };
      if (opts.channel) set.channel = opts.channel;
      if (status === "sent") set.sent_at = opts.sentAt ?? new Date().toISOString();

      const sb = await client();
      await sb.from("notification_log").update(set).eq("id", id);
    },
  };
}

export type NotificationsRepo = ReturnType<typeof notificationsRepo>;
