"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { SessionQuestion } from "@/lib/db";
import { useTerms } from "@/components/terminology/TerminologyProvider";
import FormError from "@/components/common/FormError";

/**
 * Questions before and after reserving a seat.
 *
 * The server projection decides what each viewer may see and whether they
 * may vote. Prospective askers are never named publicly. The component
 * therefore renders permissions rather than reconstructing them from role
 * hints in the browser.
 */
export default function Questions({
  sessionId,
  questions,
  canAsk,
  canAskPreJoin,
  signedIn,
  isPartner,
  preJoinEnabled,
  maxOpenPerLearner,
  anonymityAllowed,
}: {
  sessionId: string;
  questions: SessionQuestion[];
  canAsk: boolean;
  canAskPreJoin: boolean;
  signedIn: boolean;
  isPartner: boolean;
  preJoinEnabled: boolean;
  maxOpenPerLearner: number;
  /** `enableAnonymousQuestions` (201). Off means every asker is named. */
  anonymityAllowed: boolean;
}) {
  const terms = useTerms();
  const router = useRouter();
  const [body, setBody] = useState("");
  const [anonymous, setAnonymous] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [answering, setAnswering] = useState<string | null>(null);
  const [answer, setAnswer] = useState("");
  const [moderating, setModerating] = useState<string | null>(null);
  const [moderationReason, setModerationReason] = useState("");
  const [preJoinOpen, setPreJoinOpen] = useState(preJoinEnabled);

  /**
   * ⚠️  THE CLASS PAGE WAS 15,804 PIXELS TALL ON AN iPHONE SE, AND MOST OF
   *     IT WAS THIS LIST.
   *
   *     Measured by the screenshot sweep and reported by the owner's
   *     reviewer. Even where the fixture is unusually chatty, a production
   *     class with thirty questions must not bury the milestones, the
   *     price and the join button under thirty near-identical cards.
   *
   *     Shown in full rather than paginated: the questions are ALREADY
   *     ordered by usefulness, so the first few are the ones worth
   *     reading, and a learner who wants the rest gets them in one click
   *     with no round trip. Pagination would add a control and a loading
   *     state to solve a problem that is only about height.
   */
  const [showAll, setShowAll] = useState(false);
  const FIRST_SHOWN = 5;
  const visible = showAll ? questions : questions.slice(0, FIRST_SHOWN);
  const hidden = questions.length - visible.length;

  async function send(url: string, method: string, payload: unknown) {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (json.ok) return true;
      setErr(json.error?.message ?? "That did not work.");
      return false;
    } catch {
      setErr("Could not reach the server.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function ask() {
    const url = canAsk
      ? `/api/sessions/${sessionId}/questions`
      : `/api/sessions/${sessionId}/questions/prejoin`;
    const payload = canAsk ? { body: body.trim(), anonymous } : { body: body.trim() };
    if (await send(url, "POST", payload)) {
      setBody("");
      setAnonymous(false);
      router.refresh();
    }
  }

  async function vote(questionId: string, voted: boolean) {
    if (await send(`/api/sessions/${sessionId}/questions`, "PATCH", { questionId, voted })) {
      router.refresh();
    }
  }

  async function submitAnswer(questionId: string) {
    if (await send(`/api/sessions/${sessionId}/questions`, "PUT", {
      questionId,
      answer: answer.trim(),
    })) {
      setAnswering(null);
      setAnswer("");
      router.refresh();
    }
  }

  async function hideQuestion(questionId: string) {
    if (await send(`/api/sessions/${sessionId}/questions`, "DELETE", {
      questionId,
      hidden: true,
      reason: moderationReason.trim(),
    })) {
      setModerating(null);
      setModerationReason("");
      router.refresh();
    }
  }

  async function togglePreJoin() {
    const next = !preJoinOpen;
    if (await send(`/api/sessions/${sessionId}/questions/settings`, "PUT", { enabled: next })) {
      setPreJoinOpen(next);
      router.refresh();
    }
  }

  const canCompose = canAsk || (canAskPreJoin && preJoinOpen);
  const minLength = canAsk ? 5 : 10;
  const maxLength = canAsk ? 1000 : 500;

  /*
   * `id="questions"` so `/sessions/<id>#questions` actually resolves.
   * The section had `aria-labelledby` and no `id`, so every link written
   * to that anchor — the obvious one to write — landed at the top of the
   * page instead, silently. A wrong anchor does not error; it just
   * doesn't move, which is why nothing caught it.
   *
   * ⚠️  THIS NOTE USED TO BE A `{/* … *\/}` JSX COMMENT SITTING BETWEEN
   *     `return (` AND THE ROOT ELEMENT, WHICH DOES NOT COMPILE. A JSX
   *     comment is an expression container and needs a parent element;
   *     with nothing around it, `return ( {…} <section/> )` is two
   *     expressions and `tsc` reported six syntax errors in this file.
   *     `npm run typecheck` was failing on it before this line was
   *     written. Moved out of the JSX, where a comment about the markup
   *     can live without being part of it.
   */
  return (
    <section id="questions" className="mt-8" aria-labelledby="session-questions-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="session-questions-title" className="text-lg font-bold">
            Questions for the {terms.partnerLower}
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Read answers before reserving a seat. Enrolled learners can upvote what should receive class time.
          </p>
        </div>
        {isPartner && (
          <button
            type="button"
            className="btn-ghost text-sm"
            onClick={() => void togglePreJoin()}
            disabled={busy}
            aria-pressed={preJoinOpen}
          >
            Pre-join questions: {preJoinOpen ? "open" : "closed"}
          </button>
        )}
      </div>

      {canCompose && (
        <div className="card mt-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="font-bold">
                {canAsk ? "Ask for the class" : "Ask before you join"}
              </p>
              {!canAsk && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Up to {maxOpenPerLearner} unanswered questions per class. One per minute, five per day.
                  Links, contact details and promotional messages are refused.
                </p>
              )}
            </div>
            {!canAsk && (
              <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
                Public if answered
              </span>
            )}
          </div>

          <label className="label mt-3" htmlFor="question">Your question</label>
          <textarea
            id="question"
            className="input min-h-24"
            value={body}
            maxLength={maxLength}
            placeholder={canAsk
              ? "Which part should we spend extra time on?"
              : "Will this class cover troubleshooting after installation, or only the setup steps?"}
            onChange={(event) => setBody(event.target.value)}
          />
          <div className="mt-1 flex justify-between gap-3 text-xs text-muted-foreground">
            <span>{body.trim().length < minLength ? `At least ${minLength} characters` : "Keep it specific and reusable for other learners."}</span>
            <span>{body.length}/{maxLength}</span>
          </div>

          {/*
            ⚠️  THE CHECKBOX GOES WHEN `enableAnonymousQuestions` IS OFF —
                and the DATABASE is what actually enforces it.

                Anonymity invites spam, so an admin can now require that
                every asker is named (201). Hiding this control is the
                cosmetic half: `lock_question_anonymity` is a
                `before insert` trigger that forces `anonymous := false`,
                because a control removed from the UI is still reachable by
                anybody posting at the route.

                The copy changes too, rather than the checkbox silently
                vanishing. "Your name will be shown" is the fact the asker
                needs before they type, not after they post — the same
                reason sign-up asks for a username before spending the
                one-time code.
          */}
          {canAsk && (
            anonymityAllowed ? (
              <>
                <label className="mt-2 flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={anonymous}
                    onChange={(event) => setAnonymous(event.target.checked)}
                  />
                  Ask without my name
                </label>
                {/* Plain words, not "the projection removes your identity" (9 Oct review). */}
                <p className="mt-1 text-sm text-muted-foreground">
                  Others see your question but not your name.
                </p>
              </>
            ) : (
              <p className="mt-2 text-xs text-muted-foreground">
                Your name will be shown with this question.
              </p>
            )
          )}

          <button
            type="button"
            className="btn-primary mt-3"
            onClick={() => void ask()}
            disabled={busy || body.trim().length < minLength}
          >
            {busy ? "Sending…" : "Post question"}
          </button>
        </div>
      )}

      {!signedIn && preJoinOpen && (
        <div className="mt-3 rounded-xl border border-primary/20 bg-primary/5 p-4 text-sm">
          <p className="font-bold">Need one detail before deciding?</p>
          <p className="mt-1 text-muted-foreground">Sign in to ask a limited public question. No seat or payment is required.</p>
          <Link href={`/login?next=/sessions/${sessionId}`} className="btn-ghost mt-3 inline-flex text-sm">
            Sign in to ask
          </Link>
        </div>
      )}

      {signedIn && !canAsk && canAskPreJoin && !preJoinOpen && (
        <p className="mt-3 rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
          The {terms.partnerLower} has closed new pre-join questions. Existing answered questions remain visible.
        </p>
      )}

      {questions.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          No answered questions yet.
        </p>
      ) : (
        <ul className="mt-4 space-y-3">
          {visible.map((question) => (
            <li key={question.id} className="card p-4">
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => void vote(question.id, !question.voted)}
                  disabled={busy || !question.canVote}
                  aria-pressed={question.voted}
                  aria-label={`${question.voted ? "Remove your upvote from" : "Upvote"} this question. ${question.upvotes} so far.`}
                  title={question.canVote ? "Upvote this question" : "Voting is available to eligible learners other than the asker"}
                  className={`h-fit rounded-lg border px-2 py-1 text-sm font-bold ${
                    question.voted ? "border-primary bg-primary/10 text-primary" : "border-border"
                  } disabled:cursor-not-allowed disabled:opacity-50`}
                >
                  ▲ {question.upvotes}
                </button>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {question.kind === "pre_join" && (
                      <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground">
                        Asked before joining
                      </span>
                    )}
                    {question.mine && (
                      <span className="rounded-full bg-foreground/5 px-2 py-0.5 text-xs font-medium">Your question</span>
                    )}
                  </div>
                  <p className="mt-2 break-words">{question.body}</p>
                  {/*
                    ⚠️  THE SERVER DECIDES WHETHER THERE IS A NAME; THIS ONLY
                        RENDERS IT.

                        This used to hardcode "Asked by a prospective
                        learner" for every `pre_join` row, which was true
                        while pre-join anonymity was structural. Under 201
                        an admin can switch anonymity off, and
                        `list_questions` then supplies the real
                        `asker_name` — which this discarded, so the page
                        kept saying "a prospective learner" about somebody
                        the projection had just named. The same shape as
                        the series checkout total: the API was right and
                        the screen was wrong, which is the half the learner
                        actually reads.

                        `anonymous` and `askerName` come from one
                        expression in the projection precisely so they
                        cannot disagree — so trust them here rather than
                        re-deriving from `kind`.
                  */}
                  <p className="mt-1 text-xs text-muted-foreground">
                    {question.anonymous
                      ? (question.kind === "pre_join"
                          ? "Asked by a prospective learner"
                          : "Asked anonymously")
                      : question.kind === "pre_join"
                        ? `Asked before joining by ${question.askerName ?? "a learner"}`
                        : `Asked by ${question.askerName ?? "a learner"}`}
                  </p>

                  {question.answer && (
                    <div className="mt-3 rounded-lg border border-success/30 bg-success/10 p-3 text-sm text-success">
                      <p className="font-semibold">{terms.partner}&apos;s answer</p>
                      <p className="mt-1 break-words">{question.answer}</p>
                    </div>
                  )}

                  {isPartner && !question.answer && (
                    answering === question.id ? (
                      <div className="mt-3">
                        <label className="label" htmlFor={`answer-${question.id}`}>Your public answer</label>
                        <textarea
                          id={`answer-${question.id}`}
                          className="input min-h-20"
                          value={answer}
                          maxLength={2000}
                          onChange={(event) => setAnswer(event.target.value)}
                        />
                        <p className="mt-1 text-xs text-muted-foreground">At least 5 characters; links and contact details are refused.</p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <button
                            type="button"
                            className="btn-primary text-sm"
                            onClick={() => void submitAnswer(question.id)}
                            disabled={busy || answer.trim().length < 5}
                          >
                            Post answer
                          </button>
                          <button type="button" className="btn-ghost text-sm" onClick={() => { setAnswering(null); setAnswer(""); }}>
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button type="button" className="btn-ghost mt-2 text-sm" onClick={() => setAnswering(question.id)}>
                        Answer publicly
                      </button>
                    )
                  )}

                  {isPartner && (
                    moderating === question.id ? (
                      <div className="mt-3 rounded-lg border border-destructive/30 bg-destructive/10 p-3">
                        <label className="label" htmlFor={`hide-${question.id}`}>Why hide this question?</label>
                        <input
                          id={`hide-${question.id}`}
                          className="input"
                          value={moderationReason}
                          maxLength={300}
                          placeholder="Off-topic, duplicate, promotional, or contains contact details"
                          onChange={(event) => setModerationReason(event.target.value)}
                        />
                        <div className="mt-2 flex gap-2">
                          <button
                            type="button"
                            className="btn-danger text-sm"
                            onClick={() => void hideQuestion(question.id)}
                            disabled={busy || moderationReason.trim().length < 3}
                          >
                            Hide with audit reason
                          </button>
                          <button type="button" className="btn-ghost text-sm" onClick={() => { setModerating(null); setModerationReason(""); }}>
                            Keep visible
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button type="button" className="mt-2 text-xs font-medium text-destructive underline" onClick={() => setModerating(question.id)}>
                        Hide from the class page
                      </button>
                    )
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {/*
        Counts the hidden ones rather than saying "Show more", so the
        learner knows whether it is worth the tap. Collapsing again is
        offered for the same reason the list is collapsed at all.
      */}
      {hidden > 0 && (
        <button
          type="button"
          className="btn-ghost mt-3 w-full justify-center text-sm"
          onClick={() => setShowAll(true)}
        >
          View all {questions.length} questions
        </button>
      )}
      {showAll && questions.length > FIRST_SHOWN && (
        <button
          type="button"
          className="btn-ghost mt-3 w-full justify-center text-sm"
          onClick={() => setShowAll(false)}
        >
          Show fewer
        </button>
      )}

      {err && <FormError className="mt-3">{err}</FormError>}
    </section>
  );
}
