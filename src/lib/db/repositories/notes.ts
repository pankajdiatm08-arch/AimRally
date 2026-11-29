/** Learner/mentor-published notes: upvote, downvote, comment, share (113). */
import type { NoteComment, NoteDetail, NoteFeedItem } from "../types";
import { assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

function toFeedItem(row: Record<string, unknown>): NoteFeedItem {
  return {
    noteId: String(row.note_id ?? ""),
    title: String(row.title ?? ""),
    excerpt: String(row.excerpt ?? ""),
    hasAttachment: row.has_attachment === true,
    attachmentContentType: row.attachment_content_type == null ? null : String(row.attachment_content_type),
    verticalKey: row.vertical_key == null ? null : String(row.vertical_key),
    topicSlug: row.topic_slug == null ? null : String(row.topic_slug),
    authorId: String(row.author_id ?? ""),
    authorName: row.author_name == null ? null : String(row.author_name),
    voteScore: Number(row.vote_score ?? 0),
    commentCount: Number(row.comment_count ?? 0),
    myVote: row.my_vote === 1 || row.my_vote === -1 ? row.my_vote : null,
    createdAt: String(row.created_at ?? ""),
    totalCount: Number(row.total_count ?? 0),
  };
}

export function notesRepo(client: ClientGetter) {
  return {
    async publish(input: {
      title: string; body: string | null; vertical: string | null; topicSlug: string | null;
      attachmentPath: string | null; attachmentContentType: string | null;
    }): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("publish_note", {
        p_title: input.title, p_body: input.body, p_vertical: input.vertical, p_topic_slug: input.topicSlug,
        p_attachment_path: input.attachmentPath, p_attachment_content_type: input.attachmentContentType,
      });
      assertOk(error);
      return String(data ?? "");
    },

    /**
     * Author-only. The attachment has three states: a new `attachmentPath`
     * replaces it, `removeAttachment: true` clears it, and passing neither
     * keeps whatever is already there — this repo never holds the current
     * path itself (`note_detail` never returns it), so it cannot resend it.
     */
    async update(noteId: string, input: {
      title: string; body: string | null; vertical: string | null; topicSlug: string | null;
      attachmentPath: string | null; attachmentContentType: string | null; removeAttachment: boolean;
    }): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("update_note", {
        p_note_id: noteId, p_title: input.title, p_body: input.body, p_vertical: input.vertical, p_topic_slug: input.topicSlug,
        p_attachment_path: input.attachmentPath, p_attachment_content_type: input.attachmentContentType,
        p_remove_attachment: input.removeAttachment,
      });
      assertOk(error);
    },

    async hide(noteId: string, reason: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("hide_note", { p_note_id: noteId, p_reason: reason });
      assertOk(error);
    },

    async vote(noteId: string, vote: -1 | 0 | 1): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("vote_note", { p_note_id: noteId, p_vote: vote });
      assertOk(error);
    },

    async comment(noteId: string, body: string): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("comment_on_note", { p_note_id: noteId, p_body: body });
      assertOk(error);
      return String(data ?? "");
    },

    async hideComment(commentId: string, reason: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("hide_note_comment", { p_comment_id: commentId, p_reason: reason });
      assertOk(error);
    },

    async feed(input: { vertical: string | null; topicSlug: string | null; sort: "top" | "new"; limit: number; offset: number }): Promise<NoteFeedItem[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("note_feed", {
        p_vertical: input.vertical, p_topic_slug: input.topicSlug, p_sort: input.sort,
        p_limit: input.limit, p_offset: input.offset,
      });
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map(toFeedItem);
    },

    async detail(noteId: string): Promise<NoteDetail | null> {
      const sb = await client();
      const { data, error } = await sb.rpc("note_detail", { p_note_id: noteId });
      assertOk(error);
      const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
      if (!row) return null;
      return {
        noteId: String(row.note_id ?? ""),
        title: String(row.title ?? ""),
        body: row.body == null ? null : String(row.body),
        hasAttachment: row.has_attachment === true,
        attachmentContentType: row.attachment_content_type == null ? null : String(row.attachment_content_type),
        verticalKey: row.vertical_key == null ? null : String(row.vertical_key),
        topicSlug: row.topic_slug == null ? null : String(row.topic_slug),
        authorId: String(row.author_id ?? ""),
        authorName: row.author_name == null ? null : String(row.author_name),
        status: row.status === "hidden" ? "hidden" : "published",
        voteScore: Number(row.vote_score ?? 0),
        commentCount: Number(row.comment_count ?? 0),
        myVote: row.my_vote === 1 || row.my_vote === -1 ? row.my_vote : null,
        createdAt: String(row.created_at ?? ""),
        updatedAt: String(row.updated_at ?? row.created_at ?? ""),
      };
    },

    async comments(noteId: string): Promise<NoteComment[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("note_comments_for", { p_note_id: noteId });
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
        commentId: String(row.comment_id ?? ""),
        body: String(row.body ?? ""),
        authorId: String(row.author_id ?? ""),
        authorName: row.author_name == null ? null : String(row.author_name),
        createdAt: String(row.created_at ?? ""),
      }));
    },

    /** Server-side only: never send the raw path to the browser. */
    async attachmentPath(noteId: string): Promise<string | null> {
      const sb = await client();
      const { data, error } = await sb.rpc("note_attachment_path", { p_note_id: noteId });
      assertOk(error);
      return data == null ? null : String(data);
    },
  };
}
