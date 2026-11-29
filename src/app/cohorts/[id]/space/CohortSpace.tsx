"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import SessionTime from "@/components/common/SessionTime";
import { MessagesSquare, NotebookText, Send } from "lucide-react";
import type { CohortNote, CohortPost, CohortReply } from "@/lib/db";
import Avatar from "@/components/media/Avatar";
import SectionPanel from "@/components/layout/SectionPanel";
import SheetSelect from "@/components/ui/SheetSelect";

/** The same words the "Type" select offers, so a post reads as what its author chose. */
const KIND_LABEL: Record<CohortPost["kind"], string> = { discussion: "Discussion", resource: "Resource link", announcement: "Announcement" };

type ApiEnvelope<T> = { ok: true; data: T } | { ok: false; error?: { message?: string } };

async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json() as ApiEnvelope<T>;
  if (!body.ok) throw new Error(body.error?.message ?? "The request could not be completed.");
  return body.data;
}

export default function CohortSpace({
  cohortId,
  initialPosts,
  initialNotes,
  canAnnounce,
  canModerate,
  codePadsEnabled,
}: {
  cohortId: string;
  initialPosts: CohortPost[];
  initialNotes: CohortNote[];
  canAnnounce: boolean;
  canModerate: boolean;
  codePadsEnabled: boolean;
}) {
  const router = useRouter();
  const [posts, setPosts] = useState(initialPosts);
  const [notes, setNotes] = useState(initialNotes);
  const [replies, setReplies] = useState<Record<string, CohortReply[]>>({});
  const [openReplies, setOpenReplies] = useState<Record<string, boolean>>({});
  const [kind, setKind] = useState<CohortPost["kind"]>("discussion");
  const [body, setBody] = useState("");
  const [resourceUrl, setResourceUrl] = useState("");
  const [replyBody, setReplyBody] = useState<Record<string, string>>({});
  const [noteId, setNoteId] = useState<string | null>(null);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [noteFormat, setNoteFormat] = useState<CohortNote["format"]>("text");
  const [noteLanguage, setNoteLanguage] = useState("");
  const [noteVersion, setNoteVersion] = useState<number | null>(null);
  const [busy, setBusy] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  const chosenNote = useMemo(
    () => notes.find((note) => note.noteId === noteId) ?? null,
    [notes, noteId]
  );

  async function refreshFeed() {
    const data = await jsonRequest<{ posts: CohortPost[]; notes: CohortNote[] }>(
      `/api/cohorts/${cohortId}/space`
    );
    setPosts(data.posts);
    setNotes(data.notes);
    router.refresh();
  }

  async function createPost() {
    setBusy("post"); setStatus(""); setError("");
    try {
      await jsonRequest(`/api/cohorts/${cohortId}/space`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "createPost",
          kind,
          body,
          resourceUrl: kind === "resource" ? resourceUrl : null,
        }),
      });
      setBody(""); setResourceUrl(""); setKind("discussion");
      setStatus("Shared with the cohort.");
      await refreshFeed();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not share that post.");
    } finally { setBusy(""); }
  }

  async function toggleReplies(postId: string) {
    const next = !openReplies[postId];
    setOpenReplies((current) => ({ ...current, [postId]: next }));
    if (!next || replies[postId]) return;
    setBusy(`load:${postId}`); setError("");
    try {
      const data = await jsonRequest<{ replies: CohortReply[] }>(
        `/api/cohorts/${cohortId}/space?postId=${encodeURIComponent(postId)}`
      );
      setReplies((current) => ({ ...current, [postId]: data.replies }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load replies.");
    } finally { setBusy(""); }
  }

  async function addReply(postId: string) {
    const reply = replyBody[postId]?.trim() ?? "";
    if (!reply) return;
    setBusy(`reply:${postId}`); setError(""); setStatus("");
    try {
      await jsonRequest(`/api/cohorts/${cohortId}/space`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reply", postId, body: reply }),
      });
      setReplyBody((current) => ({ ...current, [postId]: "" }));
      const data = await jsonRequest<{ replies: CohortReply[] }>(
        `/api/cohorts/${cohortId}/space?postId=${encodeURIComponent(postId)}`
      );
      setReplies((current) => ({ ...current, [postId]: data.replies }));
      setPosts((current) => current.map((post) => post.postId === postId
        ? { ...post, replyCount: data.replies.length }
        : post));
      setStatus("Reply shared.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not add the reply.");
    } finally { setBusy(""); }
  }

  function editNote(note: CohortNote) {
    setNoteId(note.noteId);
    setNoteTitle(note.title);
    setNoteContent(note.content);
    setNoteFormat(note.format);
    setNoteLanguage(note.language ?? "");
    setNoteVersion(note.version);
    document.getElementById("cohort-note-editor")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function newNote() {
    setNoteId(null); setNoteTitle(""); setNoteContent(""); setNoteFormat("text"); setNoteLanguage(""); setNoteVersion(null);
  }

  async function saveNote() {
    setBusy("note"); setStatus(""); setError("");
    try {
      const result = await jsonRequest<{ noteId: string; version: number }>(
        `/api/cohorts/${cohortId}/space`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "saveNote",
            noteId,
            title: noteTitle,
            content: noteContent,
            expectedVersion: noteVersion,
            format: noteFormat,
            language: noteFormat === "code" ? noteLanguage || null : null,
          }),
        }
      );
      setNoteId(result.noteId); setNoteVersion(result.version);
      setStatus("Shared note saved.");
      await refreshFeed();
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Could not save the note.";
      setError(message.includes("current state") ? "Someone changed this note while you were editing. Reload it before saving again." : message);
    } finally { setBusy(""); }
  }

  async function moderate(kindToHide: "post" | "reply", id: string) {
    const reason = window.prompt("Why is this being removed from the cohort?");
    if (!reason?.trim()) return;
    setBusy(`moderate:${id}`); setStatus(""); setError("");
    try {
      await jsonRequest(`/api/cohorts/${cohortId}/space`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "moderate", kind: kindToHide, id, reason }),
      });
      setStatus("Removed from the cohort. A record of the removal is kept.");
      await refreshFeed();
      if (kindToHide === "reply") {
        setReplies((current) => {
          const next = { ...current };
          for (const [postId, rows] of Object.entries(next)) {
            next[postId] = rows.map((reply) => reply.replyId === id
              ? { ...reply, body: "[removed by a cohort administrator]" }
              : reply);
          }
          return next;
        });
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not moderate that item.");
    } finally { setBusy(""); }
  }

  return (
    <div className="space-y-8">
      {(status || error) && (
        <p role={error ? "alert" : "status"} className={error ? "notice-error" : "notice-info"}>
          {error || status}
        </p>
      )}

      {/* 9 Oct: posting, the posts and the shared notes each sit on an
          indigo panel, with the white cards on top. */}
      <SectionPanel tone="brand" icon={Send} title="Share with the cohort" description="Share only public or authorised resources. Posts show as plain text.">
      <div className="card p-5">
        <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
          {/* A bottom sheet on a phone, the native select from 640px up
              (SheetSelect). The label sits beside it rather than around it:
              the sheet's button and radios must not be inside another label. */}
          <div className="text-sm font-semibold">
            <label htmlFor="cohort-post-kind">Type</label>
            <SheetSelect
              id="cohort-post-kind"
              label="Type"
              className="mt-1"
              value={kind}
              onValueChange={(next) => setKind(next as CohortPost["kind"])}
              groups={[{ options: [
                { value: "discussion", label: "Discussion" },
                { value: "resource", label: "Resource link" },
                ...(canAnnounce ? [{ value: "announcement", label: "Announcement" }] : []),
              ] }]}
            />
          </div>
          {kind === "resource" && (
            <label className="text-sm font-semibold" htmlFor="cohort-resource-url">
              HTTPS resource
              <input id="cohort-resource-url" className="input mt-1" type="url" value={resourceUrl} onChange={(event) => setResourceUrl(event.target.value)} placeholder="https://…" />
            </label>
          )}
        </div>
        <label className="mt-4 block text-sm font-semibold" htmlFor="cohort-post-body">
          Message
          <textarea id="cohort-post-body" className="input mt-1 min-h-28" maxLength={5000} value={body} onChange={(event) => setBody(event.target.value)} />
        </label>
        <button type="button" className="btn-primary mt-4" disabled={busy === "post" || !body.trim() || (kind === "resource" && !resourceUrl.trim())} onClick={() => void createPost()}>
          {busy === "post" ? "Sharing…" : "Share"}
        </button>
      </div>
      </SectionPanel>

      <SectionPanel tone="brand" icon={MessagesSquare} title="Discussion and resources">
        {posts.length === 0 ? (
          <div className="card flex gap-4 p-5">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden>
              <MessagesSquare className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <p className="font-semibold text-foreground">Nothing has been shared yet.</p>
              <p className="mt-1 text-content text-foreground">
                Your batch&apos;s own place for questions and useful links, for example a past paper your institution shares. Start with the box above.
              </p>
            </div>
          </div>
        ) : (
          <ul className="space-y-3">
            {posts.map((post) => (
              <li key={post.postId} className={`card p-5 ${post.pinned ? "ring-2 ring-primary/35" : ""}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span aria-hidden="true" className="shrink-0">
                      <Avatar name={post.authorName ?? "Cohort member"} userId={post.authorId} size="sm" />
                    </span>
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2">
                        <span className="break-words text-sm font-semibold text-foreground">{post.authorName ?? "Cohort member"}</span>
                        <span className={post.pinned ? "chip-brand-solid" : post.kind === "announcement" ? "chip-brand" : "chip"}>
                          {post.pinned ? "Pinned announcement" : KIND_LABEL[post.kind] ?? post.kind}
                        </span>
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        <SessionTime utc={post.createdAt} />
                      </p>
                    </div>
                  </div>
                  {canModerate && !post.body.startsWith("[removed") && (
                    <button type="button" className="btn-danger btn-sm" disabled={busy === `moderate:${post.postId}`} onClick={() => void moderate("post", post.postId)}>
                      Remove
                    </button>
                  )}
                </div>
                <p className="mt-3 whitespace-pre-wrap break-words text-sm">{post.body}</p>
                {post.resourceUrl && (
                  <a className="mt-3 inline-flex break-all text-sm font-bold text-primary underline" href={post.resourceUrl} target="_blank" rel="noreferrer noopener">
                    Open authorised resource
                  </a>
                )}
                <button type="button" className="btn-ghost mt-4 text-sm" aria-expanded={openReplies[post.postId] === true} onClick={() => void toggleReplies(post.postId)}>
                  {openReplies[post.postId] ? "Hide replies" : `Replies (${post.replyCount})`}
                </button>
                {openReplies[post.postId] && (
                  <div className="mt-3 border-l-2 border-border pl-4">
                    {busy === `load:${post.postId}` ? (
                      <p className="text-sm text-muted-foreground">Loading replies…</p>
                    ) : (
                      <ul className="space-y-3">
                        {(replies[post.postId] ?? []).map((reply) => (
                          <li key={reply.replyId} className="text-sm">
                            <div className="flex items-start justify-between gap-3">
                              <p className="min-w-0 flex-1 whitespace-pre-wrap break-words">{reply.body}</p>
                              {canModerate && !reply.body.startsWith("[removed") && (
                                <button type="button" className="btn-danger btn-sm shrink-0" onClick={() => void moderate("reply", reply.replyId)}>Remove</button>
                              )}
                            </div>
                            <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground"><span className="font-semibold text-foreground">{reply.authorName ?? "Cohort member"}</span><SessionTime utc={reply.createdAt} /></p>
                          </li>
                        ))}
                      </ul>
                    )}
                    <label className="mt-4 block text-sm font-semibold" htmlFor={`reply-${post.postId}`}>
                      Add a reply
                      <textarea id={`reply-${post.postId}`} className="input mt-1 min-h-20" maxLength={3000} value={replyBody[post.postId] ?? ""} onChange={(event) => setReplyBody((current) => ({ ...current, [post.postId]: event.target.value }))} />
                    </label>
                    <button type="button" className="btn-secondary mt-2 text-sm" disabled={busy === `reply:${post.postId}` || !(replyBody[post.postId]?.trim())} onClick={() => void addReply(post.postId)}>
                      {busy === `reply:${post.postId}` ? "Replying…" : "Reply"}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </SectionPanel>

      {/* Still `#cohort-note-editor` on the section: `editNote` scrolls to it. */}
      <SectionPanel
        id="cohort-note-editor"
        tone="brand"
        icon={NotebookText}
        title="Shared notes"
        actions={<button type="button" className="btn-ghost text-xs" onClick={newNote}>New</button>}
      >
      <div className="grid gap-5 lg:grid-cols-[18rem_1fr]">
        <div>
          {notes.length === 0 ? (
            <p className="rounded-xl border border-dashed border-primary/30 bg-card p-3 text-sm text-foreground">No shared notes yet.</p>
          ) : (
            <ul className="space-y-2">
              {notes.map((note) => (
                <li key={note.noteId}>
                  <button type="button" className={`w-full rounded-xl border p-3 text-left text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 ${noteId === note.noteId ? "border-primary/40 bg-accent text-accent-foreground" : "border-border bg-card hover:border-primary/40"}`} onClick={() => editNote(note)}>
                    <span className="block font-bold">{note.title}</span>
                    {/* Spaced items, not a "·" run (9 Oct capture review). */}
                    <span className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                      <span>{note.format === "code" ? (note.language ? `Code pad, ${note.language}` : "Code pad") : "Text note"}</span>
                      <span>Version {note.version}</span>
                      <span>Last edited by {note.updatedByName ?? "a member"}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="card p-5">
          <h3 className="font-semibold">{chosenNote ? `Edit ${chosenNote.title}` : "Create a shared note"}</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Code pads are plain text and are never executed. If someone saves first, you will be asked to reload instead of overwriting their work.
          </p>
          {codePadsEnabled && (
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="text-sm font-semibold">
                <label htmlFor="cohort-note-format">Format</label>
                <SheetSelect
                  id="cohort-note-format"
                  label="Format"
                  className="mt-1"
                  value={noteFormat}
                  onValueChange={(value) => {
                    const next = value === "code" ? "code" : "text";
                    setNoteFormat(next);
                    if (next === "text") setNoteLanguage("");
                  }}
                  groups={[{ options: [
                    { value: "text", label: "Text note" },
                    { value: "code", label: "Plain-text code pad" },
                  ] }]}
                />
              </div>
              {noteFormat === "code" && (
                <label className="text-sm font-semibold" htmlFor="cohort-note-language">
                  Language or format
                  <input
                    id="cohort-note-language"
                    className="input mt-1"
                    maxLength={40}
                    pattern="[A-Za-z0-9_+#.\-]{1,40}"
                    placeholder="Java, SQL, Python, JSON…"
                    value={noteLanguage}
                    onChange={(event) => setNoteLanguage(event.target.value)}
                  />
                </label>
              )}
            </div>
          )}
          <label className="mt-4 block text-sm font-semibold" htmlFor="cohort-note-title">
            Title
            <input id="cohort-note-title" className="input mt-1" maxLength={120} value={noteTitle} onChange={(event) => setNoteTitle(event.target.value)} />
          </label>
          <label className="mt-4 block text-sm font-semibold" htmlFor="cohort-note-content">
            {noteFormat === "code" ? "Code or structured text" : "Note"}
            <textarea
              id="cohort-note-content"
              className={`input mt-1 min-h-64 text-sm ${noteFormat === "code" ? "font-mono" : ""}`}
              maxLength={50000}
              spellCheck={noteFormat !== "code"}
              value={noteContent}
              onChange={(event) => setNoteContent(event.target.value)}
            />
          </label>
          {/* The Save button below is disabled, so this has to say why —
              a disabled control with no explanation reads as a bug. States
              the state of the pad, not the state of a flag. */}
          {noteFormat === "code" && !codePadsEnabled && (
            <p className="notice-info mt-4">This code pad is read-only.</p>
          )}
          <button type="button" className="btn-primary mt-4" disabled={busy === "note" || noteTitle.trim().length < 2 || (noteFormat === "code" && !codePadsEnabled)} onClick={() => void saveNote()}>
            {busy === "note" ? "Saving…" : noteFormat === "code" ? "Save code pad" : "Save note"}
          </button>
          {chosenNote && (
            <div className="mt-5 rounded-xl border border-border bg-muted p-4">
              <p className="text-sm font-semibold text-foreground">Current published content</p>
              {chosenNote.format === "code" ? (
                <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-foreground p-3 text-xs text-white"><code>{chosenNote.content}</code></pre>
              ) : (
                <p className="mt-2 whitespace-pre-wrap break-words text-sm">{chosenNote.content}</p>
              )}
            </div>
          )}
        </div>
      </div>
      </SectionPanel>
    </div>
  );
}
