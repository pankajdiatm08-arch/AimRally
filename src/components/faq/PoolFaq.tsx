"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE QUESTIONS SOMEBODY HAS BEFORE THEY JOIN
 * ═══════════════════════════════════════════════════════════════════════
 *  Two blocks, and the order is load-bearing.
 *
 *  FIRST, always, the generated entries: refunds, who is teaching, when
 *  it runs, and the certificate if there is one. They are computed from
 *  facts at render and cannot be edited, because they are the four
 *  answers most likely to be written wrongly or to go stale. A creator
 *  saying "no refunds" one card above the platform's own guarantee is the
 *  failure this ordering exists to prevent.
 *
 *  THEN the creator's own, up to fifteen, in the order they chose.
 *
 *  ⚠️  THE DISCLAIMER IS NOT A SETTING. It renders on every FAQ, under
 *      both blocks, with no flag and no creator control. Migration 214
 *      routes outcome-guarantee language to review rather than blocking
 *      it precisely BECAUSE a phrase list is not the protection — this
 *      sentence is.
 *
 *  ⚠️  AN EMPTY CUSTOM BLOCK IS ABSENT, NOT A PLACEHOLDER. "No questions
 *      yet" on a page somebody is deciding to pay from reads as neglect,
 *      and it nags the creator on a surface that belongs to the reader.
 */
import { useState } from "react";
import { Lock, Pencil, Plus, ShieldCheck, Trash2 } from "lucide-react";
import SessionTime from "@/components/common/SessionTime";
import { terms } from "@/config/terminology";
import type { FaqEntry, FaqForParent } from "@/lib/db/types";
import {
  FAQ_ANSWER_MAX, FAQ_ANSWER_MIN, FAQ_QUESTION_MAX, FAQ_QUESTION_MIN,
  MAX_FAQ_ENTRIES, faqAuthorLabel, isMoneyQuestion, mentionsOutcomeGuarantee,
  outcomeDisclaimer,
} from "@/lib/faq/rules";
import { systemFaqEntries } from "@/lib/faq/systemEntries";
import { describeFindings, scanFaqForOffPlatformContact } from "@/lib/sessions/contentScan";

type Draft = { entryId: string | null; question: string; answer: string; sortOrder: number };

const BLANK: Draft = { entryId: null, question: "", answer: "", sortOrder: 100 };

export default function PoolFaq({
  endpoint,
  initial,
}: {
  /** `/api/campaigns/<id>/faq` or `/api/sessions/<id>/faq`. */
  endpoint: string;
  initial: FaqForParent;
}) {
  const [faq, setFaq] = useState(initial);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const system = systemFaqEntries(faq.facts, terms);
  const visible = faq.entries;
  const full = visible.length >= MAX_FAQ_ENTRIES;

  async function mutate(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error?.message ?? "Could not save that.");
        return false;
      }
      if (json.data?.faq) setFaq(json.data.faq as FaqForParent);
      if (json.data?.reviewStatus === "pending_review") {
        /*
         * ⚠️  THIS USED TO SAY "outcomes OR CONTACT DETAILS". Contact
         *     details are refused outright now, so a saved entry is never
         *     under review for one — and telling a creator their phone
         *     number was saved and is being checked, when it was not
         *     saved at all, is the one thing this message must not do.
         */
        setNotice(
          "Saved, and one of us is reading it before it goes up. " +
            "Nothing is wrong — answers that mention a guaranteed outcome get a second pair of eyes.",
        );
      }
      return true;
      /*
       * ⚠️  `busy` IS CLEARED IN `finally`, ON EVERY PATH. The checkout
       *     sheet once left it true on two error paths, so the button was
       *     dead exactly when the message said to try again.
       */
    } catch {
      setError("Could not reach the server. Nothing was saved — try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!draft) return;
    const question = draft.question.trim();
    const answer = draft.answer.trim();
    const ok = await mutate(
      draft.entryId
        ? { action: "update", entryId: draft.entryId, question, answer, sortOrder: draft.sortOrder }
        : { action: "add", question, answer, sortOrder: draft.sortOrder },
    );
    if (ok) setDraft(null);
  }

  if (!faq.found || !faq.enabled) return null;

  return (
    <section className="card mt-8 overflow-hidden" aria-labelledby="faq-title">
      <div className="border-b border-border bg-muted/30 p-5">
        <p className="eyebrow">Before you join</p>
        <h2 id="faq-title" className="mt-1 text-xl font-bold">
          Questions and answers
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          The first few are filled in by us from the terms actually in force, so they cannot
          go out of date.
        </p>
      </div>

      <ul className="divide-y divide-border">
        {system.map((entry) => (
          <li key={entry.key} className="p-5">
            <div className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
              <div className="min-w-0">
                <h3 className="font-bold leading-snug">{entry.question}</h3>
                {entry.instant && (
                  <p className="mt-1 text-sm">
                    <SessionTime utc={entry.instant.utc} canonicalTz={entry.instant.timezone} />
                  </p>
                )}
                {entry.answer && (
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{entry.answer}</p>
                )}
              </div>
            </div>
          </li>
        ))}

        {/* Absent when there are none. No "nothing here yet" placeholder. */}
        {visible.map((entry) => (
          <li key={entry.id} className="p-5">
            <h3 className="font-bold leading-snug">{entry.question}</h3>
            <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
              {entry.answer}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <p className="text-xs text-muted-foreground">
                {faqAuthorLabel(entry.authorRole, terms.partner)}
              </p>
              {entry.reviewStatus !== "published" && (
                <span className="rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 text-[11px] font-semibold">
                  {entry.reviewStatus === "hidden" ? "Withheld" : "Being checked"}
                  {entry.reviewReason ? ` — ${entry.reviewReason}` : ""}
                </span>
              )}
              {/*
                ⚠️  221. `entry.mine`, NOT `faq.canManage` ALONE. The label
                    beside this is built from the FROZEN `author_role`, so a
                    creator editing the OTHER party's answer rewrote a
                    sentence that went on reading "Added by the pool
                    organiser" — a claim the organiser never made, on the
                    screen somebody decides to pay from. Postgres refuses it
                    now; hiding the button is so a creator is not handed a
                    control that can only fail.
              */}
              {faq.canManage && entry.mine && <EntryControls
                entry={entry}
                locked={faq.locked}
                busy={busy}
                onEdit={() => setDraft({
                  entryId: entry.id,
                  question: entry.question,
                  answer: entry.answer,
                  sortOrder: entry.sortOrder,
                })}
                onRemove={() => void mutate({ action: "remove", entryId: entry.id })}
              />}
              {/*
                Said, not silently absent. A creator looking at a list where
                some entries have an Edit button and some do not reads the
                difference as a bug unless something names it.
              */}
              {faq.canManage && !entry.mine && (
                <span className="text-xs text-muted-foreground">
                  Only whoever wrote this can change it — add your own question instead.
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>

      {/*
        ⚠️  UNCONDITIONAL. No flag, no prop, no creator choice. This is the
            statement that carries the legal position; the phrase check in
            214 only decides what a person looks at.
      */}
      <p className="border-t border-border bg-muted/20 px-5 py-3 text-xs text-muted-foreground">
        {outcomeDisclaimer(terms.partners)}
      </p>

      {faq.canManage && (
        <div className="border-t border-border p-5">
          {faq.locked && (
            <p className="mb-3 flex items-start gap-2 rounded-xl border border-border bg-muted/30 p-3 text-xs">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>
                Somebody has paid having read these, so the answers already here stay as
                written. You can still add a new question.
              </span>
            </p>
          )}

          {draft ? (
            <DraftForm
              draft={draft}
              busy={busy}
              onChange={setDraft}
              onCancel={() => setDraft(null)}
              onSave={() => void save()}
            />
          ) : (
            <button
              type="button"
              className="btn-secondary btn-sm"
              disabled={busy || full}
              onClick={() => setDraft({ ...BLANK, sortOrder: 100 + visible.length })}
            >
              <Plus className="h-4 w-4" aria-hidden /> Add a question
            </button>
          )}

          <p className="mt-2 text-xs text-muted-foreground">
            {visible.length} of {MAX_FAQ_ENTRIES} used.
            {full ? " Remove one to add another." : ""}
          </p>
        </div>
      )}

      {notice && (
        <p className="mx-5 mb-5 rounded-xl border border-border bg-muted/40 p-3 text-sm">{notice}</p>
      )}
      {error && (
        <p
          role="alert"
          className="mx-5 mb-5 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm font-semibold text-destructive"
        >
          {error}
        </p>
      )}
    </section>
  );
}

function EntryControls({
  entry,
  locked,
  busy,
  onEdit,
  onRemove,
}: {
  entry: FaqEntry;
  locked: boolean;
  busy: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  /*
   * The controls are DISABLED and explained rather than hidden. A creator
   * who cannot find the edit button assumes the product is broken; one
   * who is told why reads it as a rule.
   */
  const reason = locked ? "Locked: somebody has paid having read this answer." : undefined;
  return (
    <span className="flex items-center gap-1">
      <button
        type="button"
        className="btn-ghost btn-sm"
        disabled={busy || locked}
        title={reason}
        onClick={onEdit}
      >
        <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit
      </button>
      <button
        type="button"
        className="btn-ghost btn-sm text-muted-foreground"
        disabled={busy || locked}
        title={reason}
        onClick={onRemove}
        aria-label={`Remove the question: ${entry.question}`}
      >
        <Trash2 className="h-3.5 w-3.5" aria-hidden /> Remove
      </button>
    </span>
  );
}

function DraftForm({
  draft,
  busy,
  onChange,
  onCancel,
  onSave,
}: {
  draft: Draft;
  busy: boolean;
  onChange: (d: Draft) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const question = draft.question.trim();
  const answer = draft.answer.trim();

  /*
   * Told BEFORE saving, not after being refused. The database decides
   * either way — these two checks are the same rules, from the same
   * module the mock driver uses, so the warning and the refusal cannot
   * disagree about what is allowed.
   */
  const money = question.length >= FAQ_QUESTION_MIN && isMoneyQuestion(question);
  const guarantee = mentionsOutcomeGuarantee(answer) || mentionsOutcomeGuarantee(question);
  /*
   * ⚠️  THE SAME MODULE THE SERVER REFUSES WITH, so the warning and the
   *     refusal cannot disagree about what is allowed. This is the client
   *     stop and not the authority — the route runs the identical scan and
   *     answers CONTACT_DETAILS_NOT_ALLOWED to anything posted past it.
   */
  const contact = scanFaqForOffPlatformContact(question, answer);
  const valid =
    !money &&
    contact.length === 0 &&
    question.length >= FAQ_QUESTION_MIN &&
    question.length <= FAQ_QUESTION_MAX &&
    answer.length >= FAQ_ANSWER_MIN &&
    answer.length <= FAQ_ANSWER_MAX;

  return (
    <div className="grid gap-3">
      <div>
        <label className="label" htmlFor="faq-question">
          Question
        </label>
        <input
          id="faq-question"
          className="input"
          maxLength={FAQ_QUESTION_MAX}
          value={draft.question}
          onChange={(e) => onChange({ ...draft, question: e.target.value })}
          placeholder="How much prior knowledge do I need?"
        />
      </div>
      <div>
        <label className="label" htmlFor="faq-answer">
          Answer
        </label>
        <textarea
          id="faq-answer"
          className="input min-h-24"
          maxLength={FAQ_ANSWER_MAX}
          value={draft.answer}
          onChange={(e) => onChange({ ...draft, answer: e.target.value })}
          placeholder="Say what somebody deciding whether to join actually needs to know."
        />
      </div>

      {money && (
        <p className="rounded-xl border border-border bg-muted/40 p-3 text-xs">
          Refunds, payment and price are already answered at the top of this section, from the
          terms actually in force. Ask something only you can answer.
        </p>
      )}
      {/*
        A refusal, said before the button is pressed rather than after. It
        names what was found and what to write instead — "not allowed" on
        its own reads as a bug, and the creator has no way to guess which
        of the two fields is the problem.
      */}
      {contact.length > 0 && (
        <p
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs font-semibold text-destructive"
        >
          {describeFindings(contact).replace(/^Contains /, "This answer contains ")} It cannot be
          saved with that in it. People read this before they have joined and before they know
          you, so a way to reach you off the platform here is the easiest thing for somebody
          to impersonate — and it leaves you both without the payment protection that makes
          this work. Take it out and say it in words instead.
        </p>
      )}
      {guarantee && !money && contact.length === 0 && (
        <p className="rounded-xl border border-border bg-muted/40 p-3 text-xs">
          This mentions a guaranteed outcome, so one of us will read it before it goes up.
          You can still save it.
        </p>
      )}

      <div className="flex gap-2">
        <button type="button" className="btn-primary" disabled={busy || !valid} onClick={onSave}>
          {busy ? "Saving…" : "Save"}
        </button>
        <button type="button" className="btn-ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
