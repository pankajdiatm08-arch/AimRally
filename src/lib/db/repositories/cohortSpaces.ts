/**
 * Private cohort collaboration (056).
 *
 * Discussions, reviewed HTTPS resources and versioned plain-text notes stay
 * inside the institution boundary. They never alter enrolment, payment or
 * attendance, and the database projection replaces moderated bodies rather
 * than leaking the original text to a client that should not see it.
 */
import type { CohortLeaderboardEntry, CohortNote, CohortPost, CohortReply } from "../types";
import { asRows, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

const str = (value: unknown): string | null => value == null ? null : String(value);
const num = (value: unknown, fallback = 0): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export function cohortSpacesRepo(client: ClientGetter) {
  return {
    async posts(cohortId: string): Promise<CohortPost[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("cohort_space_posts", { p_cohort_id: cohortId });
      assertOk(error);
      return asRows<Record<string, unknown>>(data).map((row) => ({
        postId: String(row.post_id),
        kind: String(row.kind) as CohortPost["kind"],
        body: String(row.body ?? ""),
        resourceUrl: str(row.resource_url),
        pinned: row.pinned === true,
        authorId: String(row.author_id),
        authorName: str(row.author_name),
        createdAt: String(row.created_at),
        replyCount: num(row.reply_count),
      }));
    },

    async replies(postId: string): Promise<CohortReply[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("cohort_space_replies", { p_post_id: postId });
      assertOk(error);
      return asRows<Record<string, unknown>>(data).map((row) => ({
        replyId: String(row.reply_id),
        body: String(row.body ?? ""),
        authorId: String(row.author_id),
        authorName: str(row.author_name),
        createdAt: String(row.created_at),
      }));
    },

    async notes(cohortId: string): Promise<CohortNote[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("cohort_space_notes_v2", { p_cohort_id: cohortId });
      assertOk(error);
      return asRows<Record<string, unknown>>(data).map((row) => ({
        noteId: String(row.note_id),
        title: String(row.title ?? ""),
        content: String(row.content ?? ""),
        version: num(row.version, 1),
        format: row.note_format === "code" ? "code" : "text",
        language: str(row.language),
        updatedBy: String(row.updated_by),
        updatedByName: str(row.updated_by_name),
        updatedAt: String(row.updated_at),
      }));
    },

    async createPost(input: {
      cohortId: string;
      kind: CohortPost["kind"];
      body: string;
      resourceUrl?: string | null;
    }): Promise<{ postId: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("create_cohort_post", {
        p_cohort_id: input.cohortId,
        p_kind: input.kind,
        p_body: input.body,
        p_resource_url: input.resourceUrl ?? null,
      });
      assertOk(error);
      return { postId: String((data as Record<string, unknown>)?.post_id) };
    },

    async reply(postId: string, body: string): Promise<{ replyId: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("reply_to_cohort_post", {
        p_post_id: postId,
        p_body: body,
      });
      assertOk(error);
      return { replyId: String((data as Record<string, unknown>)?.reply_id) };
    },

    async saveNote(input: {
      cohortId: string;
      noteId?: string | null;
      title: string;
      content: string;
      expectedVersion?: number | null;
      format?: "text" | "code";
      language?: string | null;
    }): Promise<{ noteId: string; version: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("save_cohort_note_v2", {
        p_cohort_id: input.cohortId,
        p_note_id: input.noteId ?? null,
        p_title: input.title,
        p_content: input.content,
        p_expected_version: input.expectedVersion ?? null,
        p_note_format: input.format ?? "text",
        p_language: input.format === "code" ? input.language ?? null : null,
      });
      assertOk(error);
      const row = (data ?? {}) as Record<string, unknown>;
      return { noteId: String(row.note_id), version: num(row.version, 1) };
    },

    async leaderboard(cohortId: string): Promise<CohortLeaderboardEntry[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("cohort_learning_leaderboard", { p_cohort_id: cohortId });
      assertOk(error);
      return asRows<Record<string, unknown>>(data).map((row) => ({
        rank: num(row.rank),
        userId: String(row.user_id),
        displayName: str(row.display_name),
        attendedClasses: num(row.attended_classes),
        certificates: num(row.certificates),
        points: num(row.points),
        isCurrentUser: row.is_current_user === true,
      }));
    },

    async setLeaderboardOptIn(cohortId: string, optIn: boolean): Promise<boolean> {
      const sb = await client();
      const { data, error } = await sb.rpc("set_cohort_leaderboard_opt_in", {
        p_cohort_id: cohortId,
        p_opt_in: optIn,
      });
      assertOk(error);
      return data === true;
    },

    async moderate(kind: "post" | "reply", id: string, reason: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("moderate_cohort_content", {
        p_kind: kind,
        p_id: id,
        p_reason: reason,
      });
      assertOk(error);
    },
  };
}
