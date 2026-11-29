"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil } from "lucide-react";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  FIX YOUR OWN WORDS — the screen for migration 144
 * ═══════════════════════════════════════════════════════════════════════
 *  The database functions, permission rules and endpoints existed; there
 *  was no box to type into, so a typo was still permanent in practice.
 *
 *  One component for both a class and a group, because the interaction is
 *  identical and the difference is only which endpoint it PATCHes. Two
 *  near-identical forms would drift the first time one of them changed.
 *
 *  ⚠️  PRESENTATION ONLY, AND IT SAYS SO WITHOUT SAYING WHY.
 *
 *      Subject and price are absent — they are terms a learner agreed to
 *      and change through staff. This form does not render them as
 *      disabled inputs: a greyed-out price box invites "how do I change
 *      this?", which is a support ticket rather than an answer. The
 *      caller passes `helpHref` so there is a route to ask.
 *
 *  ⚠️  READ-ONLY UNTIL ASKED. Showing live inputs on a page somebody
 *      opened to READ makes accidental edits easy and makes the page look
 *      like a form. Edit reveals; Cancel restores what was there.
 */
export default function EditableDetails({
  endpoint,
  title,
  description,
  label,
  helpHref,
  showPreview = true,
}: {
  /** Where to PATCH. `/api/sessions/…` or `/api/campaigns/…`. */
  endpoint: string;
  title: string;
  description: string | null;
  /** What is being edited, in the reader's words: "class", "group". */
  label: string;
  /** Where to ask about the fields this form deliberately omits. */
  helpHref?: string;
  /**
   * `false` where the page already prints the title and description right
   * above — the pool page did, so the read-only view showed them twice
   * (3 Oct 2026 UI review). Then only the Edit control renders. Default
   * keeps every other caller exactly as it was.
   */
  showPreview?: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(title);
  const [draftDescription, setDraftDescription] = useState(description ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState(false);

  function start() {
    // Re-seed from props, so Cancel-then-Edit does not resurrect an
    // abandoned draft the user already chose to discard.
    setDraftTitle(title);
    setDraftDescription(description ?? "");
    setErr("");
    setSaved(false);
    setEditing(true);
  }

  async function save() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: draftTitle,
          description: draftDescription.trim() === "" ? null : draftDescription,
        }),
      });
      const json = await res.json();
      // The server's own message, not a generic one: it distinguishes "a
      // finished class cannot be edited" from "only the partner running
      // this class may edit it", and the reader needs to know which.
      if (!json.ok) throw new Error(json.error?.message ?? "Could not save your changes.");
      setEditing(false);
      setSaved(true);
      router.refresh();
    } catch (reason) {
      setErr(reason instanceof Error ? reason.message : "Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  if (!editing && !showPreview) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-ghost inline-flex items-center gap-1.5 text-sm" onClick={start}>
          <Pencil className="h-4 w-4" aria-hidden /> Edit this {label}
        </button>
        {saved && <p role="status" className="text-sm text-success">Saved.</p>}
      </div>
    );
  }

  if (!editing) {
    return (
      <section className="card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="eyebrow">This {label}</p>
            <h2 className="mt-1 text-lg font-bold">{title}</h2>
            {description
              ? <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{description}</p>
              : <p className="mt-1 text-sm italic text-muted-foreground">No description yet.</p>}
          </div>
          <button type="button" className="btn-ghost inline-flex items-center gap-1.5 text-sm" onClick={start}>
            <Pencil className="h-4 w-4" aria-hidden /> Edit
          </button>
        </div>
        {saved && <p className="mt-3 text-sm text-success">Saved.</p>}
      </section>
    );
  }

  return (
    <section className="card space-y-4 p-5">
      <div>
        <p className="eyebrow">Editing this {label}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          The name and description learners see.
          {helpHref && <> To change the subject or the price, <a href={helpHref} className="underline">ask support</a>.</>}
        </p>
      </div>

      <div>
        <label className="label" htmlFor="editable-title">Name</label>
        <input
          id="editable-title"
          className="input"
          value={draftTitle}
          maxLength={160}
          onChange={(e) => setDraftTitle(e.target.value)}
        />
        <p className="mt-1 text-xs text-muted-foreground">{draftTitle.trim().length} / 160</p>
      </div>

      <div>
        <label className="label" htmlFor="editable-description">Description</label>
        <textarea
          id="editable-description"
          className="input min-h-28"
          value={draftDescription}
          maxLength={4000}
          onChange={(e) => setDraftDescription(e.target.value)}
          placeholder="What a learner will walk away able to do."
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {/* Disabled below 3 characters because the server refuses it — better
            to make that visible here than to send a request that cannot win. */}
        <button
          type="button"
          className="btn-primary"
          disabled={busy || draftTitle.trim().length < 3}
          onClick={() => void save()}
        >
          {busy ? "Saving…" : "Save changes"}
        </button>
        <button type="button" className="btn-ghost" disabled={busy} onClick={() => setEditing(false)}>
          Cancel
        </button>
        {draftTitle.trim().length < 3 && (
          <p className="text-xs text-muted-foreground">A name needs at least 3 characters.</p>
        )}
        {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
      </div>
    </section>
  );
}
