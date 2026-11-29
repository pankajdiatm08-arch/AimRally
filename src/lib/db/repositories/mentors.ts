/**
 * Public mentor profile and profile links.
 *
 * The public projection comes from the `get_public_mentor` RPC rather than
 * a table read, for a reason worth knowing: `profiles_self_read` restricts
 * public.profiles to its owner and admins, which is correct. RLS is
 * row-level and cannot restrict columns, so widening that policy to expose
 * a mentor's name would have exposed their email and phone with it. A
 * security-definer function returning a narrow projection is the way to
 * publish four fields without publishing the row.
 *
 * The RPC also returns null for anyone who is not an active verified
 * mentor, so a pending mentor's claimed title cannot leak.
 */
import type { ProfileLinkRow, ProfileRow } from "../rows";
import type {
  LinkStatus, LiveTrackMentorSignal, PartnerCheckKind, ProfileLink, PublicMentorProfile, PublicProfileLink, ReviewableProfileLink,
} from "../types";
import { asRow, asRows, assertOk, DataError, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

const toLink = (r: ProfileLinkRow): ProfileLink => ({
  id: r.id,
  userId: r.user_id,
  platform: r.platform,
  url: r.url,
  hostname: r.hostname,
  status: r.status,
  reviewerNote: r.reviewer_note,
  reviewedAt: r.reviewed_at,
  createdAt: r.created_at,
});

/** Shape of the RPC's json payload. Kept local — it is not a domain type. */
type PublicMentorPayload = {
  user_id: string;
  full_name: string | null;
  verified_title: string | null;
  /** 306. Live check kinds; absent from a pre-306 database. */
  checks?: unknown;
  domain: string | null;
  bio: string | null;
  sessions_completed: number;
  learners_taught: number;
  rating_count: number;
  rating_avg: number | null;
  rating_visible: boolean;
  min_ratings: number;
  abandonment_flags: number;
  /**
   * Null when `enableMentorReliabilityStat` is off — the projection omits
   * it in Postgres rather than the caller filtering it, the same way the
   * rating average is withheld there.
   */
  reliability: {
    delivered: number;
    ghosted: number;
    committed: number;
    visible: boolean;
    min_sessions: number;
    reliability_bps: number | null;
  } | null;
  links: PublicProfileLink[];
};

export function mentorsRepo(client: ClientGetter) {
  return {
    /**
     * Public-safe ranking projection for a finite Live Track shelf. One RPC
     * instead of publicProfile()+credentials_of per mentor; the SQL reuses
     * get_public_mentor, so suspended/unverified partners remain absent.
     */
    /**
     * Each partner's live credentials by track, for the cards on one page
     * (cvt review #2: a card must name the credential for ITS class's track,
     * and seal only that). One `credentials_of` call per DISTINCT partner —
     * a page shows a handful — through the same public definer the profile
     * page uses, so nothing new is exposed. A failure for one partner yields
     * no credentials for them, and the card falls back to no seal.
     */
    async credentialsFor(userIds: string[]): Promise<Map<string, { domain: string; verifiedTitle: string }[]>> {
      const sb = await client();
      const ids = [...new Set(userIds.filter(Boolean))];
      const out = new Map<string, { domain: string; verifiedTitle: string }[]>();
      await Promise.all(ids.map(async (id) => {
        const { data, error } = await sb.rpc("credentials_of", { p_user_id: id });
        out.set(id, error ? [] : ((data ?? []) as Record<string, unknown>[]).map((c) => ({
          domain: String(c.domain), verifiedTitle: String(c.verified_title),
        })));
      }));
      return out;
    },

    async liveTrackSignals(userIds: string[]): Promise<LiveTrackMentorSignal[]> {
      const ids = [...new Set(userIds.filter(Boolean))].slice(0, 30);
      if (ids.length === 0) return [];
      const sb = await client();
      const { data, error } = await sb.rpc("live_track_mentor_signals", { p_mentor_ids: ids });
      assertOk(error);
      return asRows<{
        user_id: string; full_name: string | null; verified_title: string | null;
        sessions_completed: number; learners_taught: number; rating_count: number;
        rating_avg: number | null; reliability_bps: number | null;
      }>(data).map((r) => ({
        userId: r.user_id,
        fullName: r.full_name,
        verifiedTitle: r.verified_title,
        sessionsCompleted: Number(r.sessions_completed ?? 0),
        learnersTaught: Number(r.learners_taught ?? 0),
        ratingCount: Number(r.rating_count ?? 0),
        ratingAvg: r.rating_avg == null ? null : Number(r.rating_avg),
        reliabilityBps: r.reliability_bps == null ? null : Number(r.reliability_bps),
      }));
    },

    /** Null when the subject is not an active verified mentor → the route 404s. */
    async publicProfile(userId: string): Promise<PublicMentorProfile | null> {
      const sb = await client();
      const { data, error } = await sb.rpc("get_public_mentor", { p_user_id: userId });
      assertOk(error);

      const p = asRow<PublicMentorPayload>(data);
      if (!p) return null;

      // Credentials are COMPOSED here rather than folded into
      // `get_public_mentor`. That function is the security-definer
      // projection that correctly hides email and phone, and widening it
      // is the single riskiest edit in the mentor path — a mistake there
      // leaks contact details. `credentials_of` is its own security-
      // definer function with its own public read policy, so two calls
      // beat one rewrite.
      const { data: creds } = await sb.rpc("credentials_of", { p_user_id: userId });

      return {
        userId: p.user_id,
        fullName: p.full_name,
        verifiedTitle: p.verified_title ?? null,
        checks: (Array.isArray(p.checks) ? p.checks : []).filter((k): k is PartnerCheckKind =>
          k === "identity" || k === "result" || k === "work_experience" || k === "certification" || k === "qualification"),
        domain: p.domain,
        credentials: ((creds ?? []) as Record<string, unknown>[]).map((c) => ({
          domain: String(c.domain),
          verifiedTitle: String(c.verified_title),
          approvedAt: String(c.approved_at),
        })),
        bio: p.bio,
        sessionsCompleted: p.sessions_completed,
        learnersTaught: p.learners_taught,
        ratingCount: p.rating_count,
        ratingAvg: p.rating_visible ? p.rating_avg : null,
        ratingVisible: p.rating_visible,
        minRatings: p.min_ratings,
        abandonmentFlags: p.abandonment_flags,
        reliability: p.reliability
          ? {
              delivered: p.reliability.delivered,
              ghosted: p.reliability.ghosted,
              committed: p.reliability.committed,
              visible: p.reliability.visible,
              minSessions: p.reliability.min_sessions,
              reliabilityBps: p.reliability.reliability_bps,
            }
          : null,
        links: p.links ?? [],
      };
    },

    /** The owner's own links, whatever their status. */
    async myLinks(userId: string): Promise<ProfileLink[]> {
      const sb = await client();
      const { data } = await sb
        .from("mentor_profile_links")
        .select("*")
        .eq("user_id", userId)
        .order("created_at");
      return asRows<ProfileLinkRow>(data).map(toLink);
    },

    async getLink(linkId: string): Promise<ProfileLink | null> {
      const sb = await client();
      const { data } = await sb
        .from("mentor_profile_links")
        .select("*")
        .eq("id", linkId)
        .maybeSingle();
      const row = asRow<ProfileLinkRow>(data);
      return row ? toLink(row) : null;
    },

    /**
     * Always inserted as `pending_review`. A link is not publicly visible
     * until an admin has looked at the destination.
     */
    async addLink(input: {
      id: string;
      userId: string;
      platform: ProfileLink["platform"];
      url: string;
      hostname: string;
      createdAt: string;
    }): Promise<ProfileLink> {
      const sb = await client();
      const { error } = await sb.from("mentor_profile_links").insert({
        id: input.id,
        user_id: input.userId,
        platform: input.platform,
        url: input.url,
        hostname: input.hostname,
        status: "pending_review",
        created_at: input.createdAt,
      });
      assertOk(error);

      const created = await this.getLink(input.id);
      if (!created) throw new DataError("INTERNAL_ERROR", "profile link insert did not persist");
      return created;
    },

    /**
     * Change a destination. The database returns the row to
     * `pending_review` and clears the prior decision — a mentor cannot
     * approve a clean URL then repoint it at a payment page.
     */
    async updateLinkUrl(input: {
      linkId: string;
      platform: ProfileLink["platform"];
      url: string;
      hostname: string;
    }): Promise<ProfileLink> {
      const sb = await client();
      const { error } = await sb
        .from("mentor_profile_links")
        .update({
          platform: input.platform,
          url: input.url,
          hostname: input.hostname,
          // Set here too so the mock behaves like the trigger does.
          status: "pending_review",
          reviewer_id: null,
          reviewer_note: null,
          reviewed_at: null,
        })
        .eq("id", input.linkId);
      assertOk(error);

      const updated = await this.getLink(input.linkId);
      if (!updated) throw new DataError("NOT_FOUND", "no such profile link");
      return updated;
    },

    async deleteLink(linkId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.from("mentor_profile_links").delete().eq("id", linkId);
      assertOk(error);
    },

    /** How many links occupy a slot. Rejected ones do not. */
    async activeLinkCount(userId: string): Promise<number> {
      const links = await this.myLinks(userId);
      return links.filter((l) => l.status !== "rejected").length;
    },

    // ── Admin queue ─────────────────────────────────────────────────────
    async listLinksByStatus(status: LinkStatus): Promise<ReviewableProfileLink[]> {
      const sb = await client();
      const { data } = await sb
        .from("mentor_profile_links")
        .select("*")
        .eq("status", status)
        .order("created_at");
      const links = asRows<ProfileLinkRow>(data).map(toLink);

      return Promise.all(
        links.map(async (link) => {
          const { data: p } = await sb
            .from("profiles")
            .select("id, full_name")
            .eq("id", link.userId)
            .maybeSingle();
          const { data: m } = await sb
            .from("mentor_profiles")
            .select("user_id, verified_title")
            .eq("user_id", link.userId)
            .maybeSingle();
          return {
            ...link,
            mentorName: asRow<Pick<ProfileRow, "full_name">>(p)?.full_name ?? null,
            mentorVerifiedTitle:
              asRow<{ verified_title: string | null }>(m)?.verified_title ?? null,
          };
        })
      );
    },

    /** Admin decision. The RPC writes the audit row in the same transaction. */
    async reviewLink(
      linkId: string,
      decision: "approve" | "reject",
      note: string | null
    ): Promise<{ id: string; status: LinkStatus }> {
      const sb = await client();
      const { data, error } = await sb.rpc("admin_review_profile_link", {
        p_link_id: linkId, p_decision: decision, p_note: note,
      });
      assertOk(error);
      const r = (data ?? {}) as { id?: string; status?: LinkStatus };
      return {
        id: r.id ?? linkId,
        status: r.status ?? (decision === "approve" ? "approved" : "rejected"),
      };
    },
  };
}

export type MentorsRepo = ReturnType<typeof mentorsRepo>;
