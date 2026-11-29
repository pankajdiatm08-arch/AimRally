/**
 * Credentials, plural — and topics, free text.
 *
 * ⚠️  A VERTICAL AND A TOPIC ARE NOT THE SAME THING, and this repository
 *     is where that distinction is easiest to blur.
 *
 *       · A **vertical** is a curated track the platform has decided to
 *         operate. Flag-gated, RLS-enforced, dormant ones absent from the
 *         payload entirely. Read it through `config.listVerticals()`.
 *       · A **topic** is a word somebody typed. It carries no operational
 *         promise, so it needs no gate, and anyone can create one.
 *
 *     Do not add a "create vertical" method here. The reason topics exist
 *     is so nobody ever needs one.
 *
 * A learner's topics are deliberately NOT public: what a mentor teaches
 * is a shopfront, what a learner is struggling with is not.
 */
import type { MentorCredentialRow, TopicRow } from "../rows";
import type { BlockedTopicInfo, MentorCredential, PendingTopic, Topic } from "../types";
import { asRow, asRows, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

const toTopic = (r: TopicRow): Topic => ({
  slug: r.slug,
  label: r.label,
  usageCount: r.usage_count ?? 0,
});

export function topicsRepo(client: ClientGetter) {
  return {
    // ── Credentials ─────────────────────────────────────────────────────
    /** Every verified domain this mentor holds. Public by design. */
    async credentialsOf(userId: string): Promise<MentorCredential[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("credentials_of", { p_user_id: userId });
      if (error) return [];
      return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
        domain: String(r.domain),
        verifiedTitle: String(r.verified_title),
        approvedAt: String(r.approved_at),
      }));
    },

    async isVerifiedIn(userId: string, domain: string): Promise<boolean> {
      const sb = await client();
      const { data, error } = await sb.rpc("is_verified_in_domain", {
        p_user_id: userId, p_domain: domain,
      });
      if (error) return false;
      return data === true;
    },

    /**
     * Raises `NOT_VERIFIED_IN_DOMAIN` unless the caller may publish there.
     * `general` is the open track and needs only an active mentor role.
     */
    async assertCanPublishIn(domain: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("assert_can_publish_in", { p_domain: domain });
      assertOk(error);
    },

    // ── Topics ──────────────────────────────────────────────────────────
    /** Typeahead. Prefix matches first, then by how many people use it. */
    async search(query: string, limit = 10): Promise<Topic[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("search_topics", {
        p_query: query, p_limit: limit,
      });
      if (error) return [];
      return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
        slug: String(r.slug),
        label: String(r.label),
        usageCount: Number(r.usage_count ?? 0),
      }));
    },

    /** The most-used topics, for an empty search box. */
    async labelsFor(slugs: string[]): Promise<Map<string, string>> {
      if (slugs.length === 0) return new Map();
      const sb = await client();
      const { data } = await sb.from("topics").select("slug, label").in("slug", slugs);
      return new Map(asRows<{ slug: string; label: string }>(data).map((r) => [r.slug, r.label]));
    },

    async popular(limit = 12): Promise<Topic[]> {
      const sb = await client();
      const { data } = await sb
        .from("topics")
        .select("*")
        .eq("status", "active")
        .order("usage_count", { ascending: false })
        .limit(limit);
      return asRows<TopicRow>(data).map(toTopic);
    },

    async mineAsMentor(userId: string): Promise<string[]> {
      const sb = await client();
      const { data } = await sb
        .from("mentor_topics").select("topic_slug").eq("user_id", userId);
      return asRows<{ topic_slug: string }>(data).map((r) => r.topic_slug);
    },

    async mineAsLearner(userId: string): Promise<string[]> {
      const sb = await client();
      const { data } = await sb
        .from("learner_topics").select("topic_slug").eq("user_id", userId);
      return asRows<{ topic_slug: string }>(data).map((r) => r.topic_slug);
    },

    async forSession(sessionId: string): Promise<string[]> {
      const sb = await client();
      const { data } = await sb
        .from("session_topics").select("topic_slug").eq("session_id", sessionId);
      return asRows<{ topic_slug: string }>(data).map((r) => r.topic_slug);
    },

    /**
     * Replace-in-full. The UI is a chip list and "what it looks like now"
     * is the only state the user has in mind — a partial update would
     * make the caller diff, and a caller that diffs wrongly loses a topic
     * silently.
     */
    async setMine(role: "mentor" | "learner", labels: string[]): Promise<string[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("set_my_topics", {
        p_role: role, p_labels: labels,
      });
      assertOk(error);
      return ((data ?? {}) as { topics?: string[] }).topics ?? [];
    },

    /**
     * Get-or-create by free text, WITHOUT touching anyone's own topic
     * list — `upsert_topic` is the same primitive `set_my_topics` already
     * uses internally, exposed on its own so "follow this new term" (G8)
     * doesn't have to go through replace-in-full semantics meant for a
     * profile's chip list.
     */
    async ensureTopic(label: string): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("upsert_topic", { p_label: label });
      assertOk(error);
      return String(data ?? "");
    },

    async setForSession(sessionId: string, labels: string[]): Promise<string[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("set_session_topics", {
        p_session_id: sessionId, p_labels: labels,
      });
      assertOk(error);
      return ((data ?? {}) as { topics?: string[] }).topics ?? [];
    },

    // ── Admin tidying ───────────────────────────────────────────────────
    // ⚠️  `merge`/`block` below wrap the OLD migration-026 RPCs
    //     (`admin_merge_topic`/`admin_block_topic`), superseded by 032's
    //     `merge_topics`/`block_topic`/`unblock_topic` in communityRepo.
    //     Kept only because something may still call them; new moderation
    //     work uses the 032 ones.
    async merge(from: string, into: string, reason: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("admin_merge_topic", {
        p_from: from, p_into: into, p_reason: reason,
      });
      assertOk(error);
    },

    async block(slug: string, reason: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("admin_block_topic", {
        p_slug: slug, p_reason: reason,
      });
      assertOk(error);
    },

    /** Raw rows for the admin console, including merged and blocked. */
    async all(limit = 200): Promise<(Topic & { status: string })[]> {
      const sb = await client();
      const { data } = await sb
        .from("topics").select("*").order("usage_count", { ascending: false }).limit(limit);
      return asRows<TopicRow>(data).map((r) => ({ ...toTopic(r), status: r.status }));
    },

    // ── I1 topic-creation review gate (032) ──────────────────────────────
    /** Three blocks in thirty days holds this person's topics for review. */
    async requiresReview(userId: string): Promise<boolean> {
      const sb = await client();
      const { data, error } = await sb.rpc("topic_creation_requires_review", {
        p_user_id: userId,
      });
      if (error) return false;
      return data === true;
    },

    /**
     * Topics from a creator currently under review, that nobody has looked
     * at yet.
     *
     * ⚠️  NOT A SEPARATE STATUS. `reviewed_at is null` is the general
     *     "usable immediately, reviewed after" marker 032 put on every
     *     topic — there is no `pending` value in `topics.status`, and a
     *     topic under review is `active` and usable exactly like any other.
     *     Scoped to flagged creators (`topic_creator_state.requires_review`)
     *     rather than every unreviewed topic ever, because that unscoped
     *     list would never empty out.
     */
    async pendingReview(): Promise<PendingTopic[]> {
      const sb = await client();
      const { data: flagged } = await sb
        .from("topic_creator_state").select("user_id").eq("requires_review", true);
      const userIds = asRows<{ user_id: string }>(flagged).map((r) => r.user_id);
      if (userIds.length === 0) return [];

      const { data } = await sb
        .from("topics")
        .select("*")
        .in("created_by", userIds)
        .is("reviewed_at", null)
        .order("created_at");

      const rows = asRows<TopicRow>(data);
      return Promise.all(
        rows.map(async (t) => {
          const { data: p } = await sb
            .from("profiles").select("full_name").eq("id", t.created_by ?? "").maybeSingle();
          return {
            slug: t.slug,
            label: t.label,
            createdAt: t.created_at,
            createdByName: asRow<{ full_name: string | null }>(p)?.full_name ?? null,
          };
        })
      );
    },

    /** Currently blocked — the admin console's unblock list. */
    async blockedTopics(): Promise<BlockedTopicInfo[]> {
      const sb = await client();
      const { data } = await sb
        .from("topics")
        .select("*")
        .eq("status", "blocked")
        .order("blocked_at", { ascending: false });
      return asRows<TopicRow>(data).map((t) => ({
        slug: t.slug,
        label: t.label,
        blockedAt: t.blocked_at,
        blockedReason: t.blocked_reason,
      }));
    },
  };
}

export type TopicsRepo = ReturnType<typeof topicsRepo>;
