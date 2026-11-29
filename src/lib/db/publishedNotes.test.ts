/**
 * 113 — publish/upvote/downvote/comment/share. Pins: publishing and
 * mutation require an active learner or mentor role and the feature flag;
 * reading (feed/detail/comments) works for a signed-out visitor because a
 * shared link has to work for someone who never logs in; a note's author
 * cannot vote on their own note; hiding is self-service for the author and
 * scope-gated + audited for anyone else; a topic merge carries notes along.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./mock/rpc";
import { MockStore, type Row } from "./mock/store";

const ADMIN = "30000000-0000-4000-8000-000000000000"; // holds admin + safety scope
const AUTHOR = "30000000-0000-4000-8000-000000000001";
const OTHER = "30000000-0000-4000-8000-000000000002";
const OUTSIDER = "30000000-0000-4000-8000-000000000003"; // no learner/mentor role

let store: MockStore;

function push(table: string, rows: Row[]): void {
  store.rows(table).push(...rows);
}

function rpc(name: string, params: Record<string, unknown>, uid: string | null) {
  return callRpc(store, name, params, uid);
}

async function publish(uid: string, overrides: Record<string, unknown> = {}): Promise<string> {
  const result = await rpc("publish_note", {
    p_title: "Derivative shortcuts for GATE CSE", p_body: "Product rule, chain rule, and when each applies.",
    p_vertical: "bpsc", ...overrides,
  }, uid);
  expect(result.error).toBeNull();
  return String(result.data);
}

function firstRow<T>(result: { data: unknown }): T {
  return (Array.isArray(result.data) ? result.data[0] : result.data) as T;
}

beforeEach(() => {
  store = new MockStore();
  push("profiles", [
    { id: ADMIN, full_name: "Platform Admin", is_internal: true },
    { id: AUTHOR, full_name: "Ravi Author" },
    { id: OTHER, full_name: "Priya Other" },
    { id: OUTSIDER, full_name: "No Role Nisha" },
  ]);
  push("role_memberships", [
    { user_id: ADMIN, role: "admin", status: "active" },
    { user_id: AUTHOR, role: "learner", status: "active" },
    { user_id: OTHER, role: "mentor", status: "active" },
  ]);
  push("admin_profiles", [{ user_id: ADMIN, scopes: ["safety"] }]);
  push("verticals", [{ key: "bpsc", label: "BPSC", category: "exam", enabled: true }]);
  push("feature_flags", [
    { key: "enableNotePublishing", enabled: true, learner_enabled: null, mentor_enabled: null, anonymous_enabled: true },
  ]);
});

describe("publishing", () => {
  it("fails closed while the feature is disabled", async () => {
    store.rows("feature_flags").find((f) => f.key === "enableNotePublishing")!.enabled = false;
    const result = await rpc("publish_note", { p_title: "A note", p_body: "Body text" }, AUTHOR);
    expect(result.error?.message).toContain("FEATURE_DISABLED");
  });

  it("refuses a caller with no learner or mentor role", async () => {
    const result = await rpc("publish_note", { p_title: "A note", p_body: "Body text" }, OUTSIDER);
    expect(result.error?.message).toContain("ROLE_NOT_HELD");
  });

  it("rejects a title outside 3-160 characters", async () => {
    const result = await rpc("publish_note", { p_title: "ab", p_body: "Body text" }, AUTHOR);
    expect(result.error?.message).toContain("VALIDATION_FAILED");
  });

  it("requires body text or an attachment — neither is not enough", async () => {
    const result = await rpc("publish_note", { p_title: "A perfectly fine title" }, AUTHOR);
    expect(result.error?.message).toContain("VALIDATION_FAILED");
  });

  it("accepts an attachment-only note with no body", async () => {
    const result = await rpc("publish_note", {
      p_title: "Photographed page of notes", p_attachment_path: `${AUTHOR}/x.jpg`, p_attachment_content_type: "image/jpeg",
    }, AUTHOR);
    expect(result.error).toBeNull();
  });

  it("rejects a title or body that solicits off-platform contact", async () => {
    const result = await rpc("publish_note", { p_title: "DM me on whatsapp for notes", p_body: "Body text" }, AUTHOR);
    expect(result.error?.message).toContain("OFFPLATFORM_CONTACT_NOT_ALLOWED");
  });

  it("a published note appears in the public feed, readable by a signed-out visitor", async () => {
    await publish(AUTHOR);
    const feed = await rpc("note_feed", {}, null);
    expect(feed.error).toBeNull();
    expect((feed.data as unknown[]).length).toBe(1);
  });
});

describe("editing", () => {
  it("lets the author update their own note's title and body", async () => {
    const noteId = await publish(AUTHOR);
    const updated = await rpc("update_note", { p_note_id: noteId, p_title: "A better title", p_body: "Revised explanation." }, AUTHOR);
    expect(updated.error).toBeNull();
    const detail = firstRow<{ title: string; body: string }>(await rpc("note_detail", { p_note_id: noteId }, AUTHOR));
    expect(detail.title).toBe("A better title");
    expect(detail.body).toBe("Revised explanation.");
  });

  it("refuses to let anyone but the author update a note", async () => {
    const noteId = await publish(AUTHOR);
    const result = await rpc("update_note", { p_note_id: noteId, p_title: "Hijacked title", p_body: "x" }, OTHER);
    expect(result.error?.message).toContain("FORBIDDEN");
  });

  it("keeps the existing attachment when neither a new one nor removal is requested", async () => {
    const noteId = await publish(AUTHOR, { p_body: undefined, p_attachment_path: `${AUTHOR}/a.png`, p_attachment_content_type: "image/png" });
    const updated = await rpc("update_note", { p_note_id: noteId, p_title: "Same attachment, new title", p_body: null }, AUTHOR);
    expect(updated.error).toBeNull();
    const detail = firstRow<{ has_attachment: boolean }>(await rpc("note_detail", { p_note_id: noteId }, AUTHOR));
    expect(detail.has_attachment).toBe(true);
  });

  it("replaces the attachment when a new path is sent", async () => {
    const noteId = await publish(AUTHOR, { p_body: undefined, p_attachment_path: `${AUTHOR}/old.png`, p_attachment_content_type: "image/png" });
    await rpc("update_note", {
      p_note_id: noteId, p_title: "New attachment", p_attachment_path: `${AUTHOR}/new.pdf`, p_attachment_content_type: "application/pdf",
    }, AUTHOR);
    const note = store.rows("published_notes").find((r) => r.id === noteId);
    expect(note!.attachment_path).toBe(`${AUTHOR}/new.pdf`);
  });

  it("clears the attachment when removal is explicitly requested, but only if body text remains", async () => {
    const noteId = await publish(AUTHOR, { p_body: undefined, p_attachment_path: `${AUTHOR}/a.png`, p_attachment_content_type: "image/png" });

    const withoutBody = await rpc("update_note", { p_note_id: noteId, p_title: "Trying to remove with nothing left", p_remove_attachment: true }, AUTHOR);
    expect(withoutBody.error?.message).toContain("VALIDATION_FAILED");

    const withBody = await rpc("update_note", { p_note_id: noteId, p_title: "Removed the attachment", p_body: "Text now carries the note.", p_remove_attachment: true }, AUTHOR);
    expect(withBody.error).toBeNull();
    const detail = firstRow<{ has_attachment: boolean }>(await rpc("note_detail", { p_note_id: noteId }, AUTHOR));
    expect(detail.has_attachment).toBe(false);
  });

  it("still rejects off-platform-contact text and out-of-range titles on edit", async () => {
    const noteId = await publish(AUTHOR);
    const flagged = await rpc("update_note", { p_note_id: noteId, p_title: "Fine title", p_body: "call me on +919000000000" }, AUTHOR);
    expect(flagged.error?.message).toContain("OFFPLATFORM_CONTACT_NOT_ALLOWED");
    const badTitle = await rpc("update_note", { p_note_id: noteId, p_title: "ab", p_body: "Fine body" }, AUTHOR);
    expect(badTitle.error?.message).toContain("VALIDATION_FAILED");
  });
});

describe("voting", () => {
  it("refuses to let the author vote on their own note", async () => {
    const noteId = await publish(AUTHOR);
    const result = await rpc("vote_note", { p_note_id: noteId, p_vote: 1 }, AUTHOR);
    expect(result.error?.message).toContain("cannot vote on your own note");
  });

  it("records an upvote and a downvote, and changing a vote replaces it rather than stacking", async () => {
    const noteId = await publish(AUTHOR);
    await rpc("vote_note", { p_note_id: noteId, p_vote: 1 }, OTHER);
    let detail = firstRow<{ vote_score: number; my_vote: number }>(await rpc("note_detail", { p_note_id: noteId }, OTHER));
    expect(detail.vote_score).toBe(1);
    expect(detail.my_vote).toBe(1);

    await rpc("vote_note", { p_note_id: noteId, p_vote: -1 }, OTHER);
    detail = firstRow(await rpc("note_detail", { p_note_id: noteId }, OTHER));
    expect(detail.vote_score).toBe(-1);
    expect(detail.my_vote).toBe(-1);
  });

  it("clearing a vote (0) removes it", async () => {
    const noteId = await publish(AUTHOR);
    await rpc("vote_note", { p_note_id: noteId, p_vote: 1 }, OTHER);
    await rpc("vote_note", { p_note_id: noteId, p_vote: 0 }, OTHER);
    const detail = firstRow<{ vote_score: number; my_vote: number | null }>(await rpc("note_detail", { p_note_id: noteId }, OTHER));
    expect(detail.vote_score).toBe(0);
    expect(detail.my_vote).toBeNull();
  });

  it("refuses a vote from a caller with no learner or mentor role", async () => {
    const noteId = await publish(AUTHOR);
    const result = await rpc("vote_note", { p_note_id: noteId, p_vote: 1 }, OUTSIDER);
    expect(result.error?.message).toContain("ROLE_NOT_HELD");
  });
});

describe("comments", () => {
  it("posts a comment visible to everyone, including signed out", async () => {
    const noteId = await publish(AUTHOR);
    const posted = await rpc("comment_on_note", { p_note_id: noteId, p_body: "This helped a lot, thank you." }, OTHER);
    expect(posted.error).toBeNull();
    const comments = await rpc("note_comments_for", { p_note_id: noteId }, null);
    expect((comments.data as { body: string }[])[0]!.body).toBe("This helped a lot, thank you.");
  });

  it("rejects a comment that solicits off-platform contact", async () => {
    const noteId = await publish(AUTHOR);
    const result = await rpc("comment_on_note", { p_note_id: noteId, p_body: "call me on +919000000000" }, OTHER);
    expect(result.error?.message).toContain("OFFPLATFORM_CONTACT_NOT_ALLOWED");
  });

  it("refuses a comment from a caller with no learner or mentor role", async () => {
    const noteId = await publish(AUTHOR);
    const result = await rpc("comment_on_note", { p_note_id: noteId, p_body: "Nice note" }, OUTSIDER);
    expect(result.error?.message).toContain("ROLE_NOT_HELD");
  });
});

describe("moderation", () => {
  it("lets the author hide their own note, without an audit row", async () => {
    const noteId = await publish(AUTHOR);
    const hidden = await rpc("hide_note", { p_note_id: noteId, p_reason: "Outdated" }, AUTHOR);
    expect(hidden.error).toBeNull();
    expect(store.rows("audit_log")).toHaveLength(0);
    const feed = await rpc("note_feed", {}, null);
    expect((feed.data as unknown[]).length).toBe(0);
  });

  it("refuses to let an unrelated learner hide someone else's note", async () => {
    const noteId = await publish(AUTHOR);
    const result = await rpc("hide_note", { p_note_id: noteId, p_reason: "I don't like it" }, OTHER);
    expect(result.error?.message).toContain("FORBIDDEN");
  });

  it("lets a safety-scoped admin hide someone else's note, and audits it", async () => {
    const noteId = await publish(AUTHOR);
    const hidden = await rpc("hide_note", { p_note_id: noteId, p_reason: "Reported for spam" }, ADMIN);
    expect(hidden.error).toBeNull();
    const audited = store.rows("audit_log").find((r) => r.action === "note.hidden");
    expect(audited).toBeTruthy();
    expect(audited!.entity_id).toBe(noteId);
  });

  it("requires a reason to hide a note", async () => {
    const noteId = await publish(AUTHOR);
    const result = await rpc("hide_note", { p_note_id: noteId, p_reason: "" }, AUTHOR);
    expect(result.error?.message).toContain("REASON_REQUIRED");
  });

  it("lets a comment's own author remove it, and a safety-scoped admin remove someone else's", async () => {
    const noteId = await publish(AUTHOR);
    const commentId = String((await rpc("comment_on_note", { p_note_id: noteId, p_body: "Thanks!" }, OTHER)).data);

    const selfRemove = await rpc("hide_note_comment", { p_comment_id: commentId, p_reason: "Changed my mind" }, OTHER);
    expect(selfRemove.error).toBeNull();

    const commentId2 = String((await rpc("comment_on_note", { p_note_id: noteId, p_body: "Another one" }, OTHER)).data);
    const forbidden = await rpc("hide_note_comment", { p_comment_id: commentId2, p_reason: "Not mine" }, AUTHOR);
    expect(forbidden.error?.message).toContain("FORBIDDEN");

    const adminRemove = await rpc("hide_note_comment", { p_comment_id: commentId2, p_reason: "Reported" }, ADMIN);
    expect(adminRemove.error).toBeNull();
  });
});

describe("topic merge integration", () => {
  it("carries a note's topic tag along when its topic is merged", async () => {
    push("topics", [
      { slug: "gate-cse-old", label: "GATE CSE (old)", status: "active" },
      { slug: "gate-cse", label: "GATE CSE", status: "active" },
    ]);
    const noteId = await publish(AUTHOR, { p_topic_slug: "gate-cse-old" });
    const merged = await rpc("merge_topics", { p_source: "gate-cse-old", p_target: "gate-cse", p_reason: "Duplicate topic" }, ADMIN);
    expect(merged.error).toBeNull();
    const note = store.rows("published_notes").find((r) => r.id === noteId);
    expect(note!.topic_slug).toBe("gate-cse");
  });
});
