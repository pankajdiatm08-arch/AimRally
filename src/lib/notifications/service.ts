/**
 * ═══════════════════════════════════════════════════════════════════════
 *  NOTIFICATION SERVICE — S9.1 / S9.2
 * ═══════════════════════════════════════════════════════════════════════
 *  Moat infrastructure: the peer-invite mechanic only works if the invited
 *  peer actually gets a message. See docs/architecture-round2.md.
 *
 *  Idempotent by construction, not by discipline: notification_log has a
 *  unique constraint on (user_id, event_type, entity_id). A second call for
 *  the same event - a retried cron tick, a duplicate trigger - hits that
 *  constraint and comes back `deduped` instead of sending twice.
 *
 *  Uses the SERVICE-ROLE store because the caller is virtually never the
 *  notification's own recipient: a mentor's action notifies a learner, a
 *  cron tick notifies both sides. There is no user session to scope this
 *  to, which is exactly the case the privileged store exists for.
 *
 *  Channel routing: WhatsApp is attempted first when preferred and
 *  reachable; on failure this falls back to email in the same call, which
 *  trivially satisfies "within 5 minutes" (Feature 26 scenario 2) rather
 *  than relying on a delayed retry.
 *
 *  ⚠️  NOTIFICATIONS_DRY_RUN=true (the default outside production) records
 *      the row and logs the rendered message instead of calling a provider.
 *      That is what lets the whole invite mechanic be built and demoed
 *      before WhatsApp Business verification clears — which has a
 *      days-to-weeks lead time we do not control.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { dryRunDefault } from "@/lib/config/env";
import { serviceStore } from "@/lib/db";
import { resolveInitialChannel, type ResolvedChannel } from "./channel";
import { emailProvider } from "./providers/email";
import { whatsappProvider } from "./providers/whatsapp";
import { renderTemplate } from "./templates";
import { EVENT_CATEGORY, type NotificationEventType } from "./types";
import type {
  NotificationMessage, NotificationTarget, NotifyParams, NotifyResult,
} from "./types";

/**
 * Dry run unless explicitly switched off, and off by default in
 * production. Shared helper rather than a local string comparison — see
 * src/lib/config/env.ts for why the literal `"production"` test was unsafe.
 */
export const DRY_RUN = dryRunDefault("NOTIFICATIONS_DRY_RUN");

type Store = ReturnType<typeof serviceStore>;

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  EVENTS WHOSE CONSENT IS THE SUBSCRIPTION ITSELF
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  FOLLOWING SOMEBODY DID NOTHING AT ALL, AND THE PRODUCT SAID IT HAD
 *      WORKED.
 *
 *      `feed` events are gated on `prefs.feedOptIn`, and migration 176
 *      correctly set that column's default to FALSE — consent defaults
 *      off. The consequence nobody traced: a learner tapped Follow, the
 *      API answered `following: true` with a follower count, and then no
 *      announcement was ever delivered to them. Found by
 *      `probe:follow-announcements`, which drove the real routes; the unit
 *      tests on the announcer passed throughout, because the announcer was
 *      never the broken part.
 *
 *  ⚠️  THIS DOES NOT WEAKEN 176. It distinguishes two different things
 *      that shared one boolean:
 *
 *        · a general FEED — platform suggestions about topics and matches
 *          nobody asked for by name. Default off, and rightly.
 *        · a SUBSCRIPTION — "tell me when THIS named person publishes",
 *          created by a deliberate act, revocable by one tap, and
 *          meaningless if it delivers nothing.
 *
 *      The second is specific, informed and revocable — which is what
 *      consent is. Requiring a second, global, default-off toggle on top
 *      of it does not protect anybody; it just makes a button lie.
 *
 *  These remain fully silenceable: unfollow ends them immediately (the
 *  follower list is read at send time), `enableMentorFollows` switches the
 *  whole feature off product-wide, and the channel preferences still apply
 *  below. What they are not is blocked by a default the follower never saw.
 */
const SUBSCRIBED_EVENTS: ReadonlySet<NotificationEventType> = new Set([
  "mentor_published",
  "mentor_published_campaign",
  "mentor_published_note",
]);

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  279: THE ADMIN'S SWITCH FOR EVERY OPTIONAL NOTIFICATION
 * ═══════════════════════════════════════════════════════════════════════
 *
 *      admin OFF               off for everybody
 *      admin ON  + person OFF  off for that person (251's optional_paused)
 *      admin ON  + person ON   eligible optional notices can arrive
 *
 *  Resolved for the RECIPIENT, through the same per-user resolver as the
 *  channel flags below: the caller is a partner publishing or a cron tick,
 *  never the person being told. Follows, saved-search matches and topic
 *  alerts all arrive here, so this one read gates them on every path.
 *
 *  ⚠️  FAILS CLOSED (rule 7). An unreadable flag withholds the optional
 *      notice, and it is logged so an outage is not silent. Transactional
 *      notices never call this — see the branch in `notify`.
 */
export const OPTIONAL_NOTIFICATIONS_FLAG = "enableOptionalNotifications";

async function optionalNotificationsOn(data: Store, userId: string): Promise<boolean> {
  try {
    return (await data.config.flagForUser(OPTIONAL_NOTIFICATIONS_FLAG, userId, null)).enabled === true;
  } catch (e) {
    console.error(`[notifications] ${OPTIONAL_NOTIFICATIONS_FLAG} unreadable for ${userId}; optional notice withheld`, e);
    return false;
  }
}

export async function notify(params: NotifyParams): Promise<NotifyResult> {
  const { userId, eventType, entityId } = params;
  const payload = params.payload ?? {};
  const data = serviceStore();

  const category = EVENT_CATEGORY[eventType];
  if (category !== "transactional") {
    // 279: the admin decides first, before anything about the person is read.
    if (!(await optionalNotificationsOn(data, userId))) return { outcome: "skipped_platform_off" };
    // The RECIPIENT's preferences, never the sender's.
    const prefs = await data.notifications.preferences(userId);
    /*
     * ⚠️  251: THE PERSON'S MASTER PAUSE COMES FIRST, AND IT COVERS FOLLOWS.
     *
     *     A follow is consent to hear about that person (see SUBSCRIBED_EVENTS)
     *     — but somebody must be able to go quiet without unfollowing. While
     *     paused, no optional notice is even created: not in the bell, not by
     *     email or WhatsApp. Turning both channels off was never a mute; the
     *     bell still filled. The follow, saved searches and results are
     *     untouched, and transactional notices never reach this branch.
     */
    if (prefs.optionalPaused) return { outcome: "skipped_opted_out" };
    if (!SUBSCRIBED_EVENTS.has(eventType)) {
      const optedIn = category === "marketing" ? prefs.marketingOptIn : prefs.feedOptIn;
      if (!optedIn) return { outcome: "skipped_opted_out" };
    }
  }

  const target = await data.notifications.target(userId);
  if (!target) {
    console.error(`[notifications] no profile for ${userId}, dropping ${eventType}`);
    return { outcome: "failed" };
  }

  const prefs = await data.notifications.preferences(userId);
  const audienceRole = target.activeRole === "learner" || target.activeRole === "mentor"
    ? target.activeRole
    : null;

  // Background work has no recipient auth session, so it must resolve the
  // same global/audience/user override chain explicitly for the named user.
  // A resolver failure disables only the external channel; the durable
  // in-product notification remains available.
  const [emailFlag, whatsappFlag] = await Promise.all([
    data.config.flagForUser("enableEmailNotifications", userId, audienceRole)
      .then((r) => r.enabled).catch(() => false),
    data.config.flagForUser("enableWhatsAppNotifications", userId, audienceRole)
      .then((r) => r.enabled).catch(() => false),
  ]);
  const initialChannel = resolveInitialChannel(prefs.preferredChannel, target, {
    email: emailFlag,
    whatsapp: whatsappFlag,
  });

  const logId = await data.notifications.claim({
    userId, eventType, entityId, channel: initialChannel, payload,
  });
  if (logId === null) return { outcome: "deduped" };

  const message = renderTemplate(eventType, payload);

  if (DRY_RUN) {
    // The row is real and the bell will show it — only the outbound send is
    // skipped, so every flow downstream behaves exactly as it will in prod.
    console.info(
      `[notifications:dry-run] ${eventType} → ${userId} via ${initialChannel}\n` +
      `  ${message.subject}\n  ${message.body}`
    );
    await data.notifications.mark(logId, "sent", {
      channel: initialChannel,
      failureReason: "dry_run",
    });
    return { outcome: "dry_run", channel: initialChannel };
  }

  return dispatch(data, logId, initialChannel, target, message, { email: emailFlag, whatsapp: whatsappFlag });
}

/**
 * Notify several people about the same event. Sends run concurrently and
 * one failure never blocks the rest — a pool of seven learners must not
 * lose six messages because the second address bounced.
 */
export async function notifyAll(
  userIds: readonly string[],
  build: (userId: string) => NotifyParams
): Promise<NotifyResult[]> {
  const unique = Array.from(new Set(userIds));
  return Promise.all(
    unique.map(async (id) => {
      try {
        return await notify(build(id));
      } catch (e) {
        console.error(`[notifications] failed for ${id}`, e);
        return { outcome: "failed" } as NotifyResult;
      }
    })
  );
}

async function dispatch(
  data: Store,
  logId: number,
  channel: ResolvedChannel,
  target: NotificationTarget,
  message: NotificationMessage,
  availability: { email: boolean; whatsapp: boolean }
): Promise<NotifyResult> {
  if (channel === "in_app") {
    await data.notifications.mark(logId, "sent", {
      channel: "in_app",
      failureReason: "external_channels_disabled_or_unreachable",
    });
    return { outcome: "sent", channel: "in_app" };
  }

  const provider = channel === "whatsapp" ? whatsappProvider : emailProvider;
  const primary = await provider.send(target, message);

  if (primary.ok) {
    await data.notifications.mark(logId, "sent", { channel });
    return { outcome: "sent", channel };
  }

  if (channel === "whatsapp" && availability.email && Boolean(target.email)) {
    const fallback = await emailProvider.send(target, message);
    if (fallback.ok) {
      await data.notifications.mark(logId, "sent", {
        channel: "email",
        failureReason: `whatsapp_failed:${primary.reason}`,
      });
      return { outcome: "sent", channel: "email" };
    }
    await data.notifications.mark(logId, "failed", {
      failureReason: `whatsapp:${primary.reason};email:${fallback.reason}`,
    });
    return { outcome: "failed" };
  }

  await data.notifications.mark(logId, "failed", { failureReason: primary.reason });
  return { outcome: "failed" };
}
