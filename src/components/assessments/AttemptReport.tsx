/**
 * The candidate's detailed report (122) — the thing a mock test is actually
 * for. "34/50" is a mark; this is the reason somebody comes back.
 *
 * ⚠️  THE ANSWER KEY IS A SEPARATE GATE FROM THE MARK, and this renders
 *     whichever the server allowed. While the run is still open the key stays
 *     hidden even though the mark is shown — a candidate holding the key
 *     during an open window is holding the paper for everyone still sitting
 *     it. The screen says which state it is in rather than silently omitting
 *     things.
 *
 * A server component: there is nothing interactive here, and the answer key
 * should never travel to a client bundle that could cache it.
 */
import { AlertTriangle, CheckCircle2, Circle, Hourglass, XCircle } from "lucide-react";
import type { AssessmentAttemptReport } from "@/lib/db";
import SectionPanel from "@/components/layout/SectionPanel";

export default function AttemptReport({ report }: { report: AssessmentAttemptReport }) {
  if (report.status === "withheld") {
    return (
      // Information, not a failure: a brand panel with its solid icon chip.
      <SectionPanel tone="brand" icon={Hourglass} title="Your result is not out yet">
        <p className="card p-4 text-sm text-foreground">
          Your answers are saved. Your score and the answers appear here once
          the marks are released.
        </p>
      </SectionPanel>
    );
  }

  const pct = Math.round(report.scoreBps / 100);

  /*
   * 9 Oct colour pass: the result panel takes its colour from the outcome —
   * passed on the leaf success panel, under the line on the orange urgent
   * panel — and the score and the questions are white cards ON it.
   */
  return (
    <SectionPanel
      tone={report.passed ? "success" : "urgent"}
      icon={report.passed ? CheckCircle2 : AlertTriangle}
      title="Your result"
      actions={
        // Solid, in words: a pass in green, a mark under the line in orange.
        <span className={report.passed ? "chip-success" : "chip-urgent"}>
          {report.passed ? "Passed" : `Below the ${Math.round(report.passBps / 100)}% pass mark`}
        </span>
      }
    >
      <div className="space-y-4">
      <div className="card p-5">
        <p className="amount text-3xl">
          {report.scorePoints}/{report.maxPoints}
          <span className="ml-2 text-lg font-bold text-muted-foreground">{pct}%</span>
        </p>
      </div>

      {!report.answersVisible && (
        <p className="rounded-xl border border-l-4 border-border border-l-primary bg-card p-3 text-sm text-foreground">
          Correct answers show once this test closes. Your own answers are below.
        </p>
      )}

      <ol className="space-y-3">
        {report.questions.map((q, i) => (
          // Right and wrong carry their meaning in the card's edge too, but
          // the icon and the word below are what state it — an unrevealed
          // answer keeps the plain card, never the "wrong" one.
          <li
            key={q.id}
            className={`card p-4 ${q.correct === true ? "border-success/40" : q.correct === false ? "border-destructive/40" : ""}`}
          >
            <div className="flex items-start gap-2">
              {/* `correct === null` means not revealed yet, not "wrong" —
                  collapsing it to the incorrect icon would tell every
                  candidate their still-hidden answers were all wrong. */}
              {q.correct === true
                ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
                : q.correct === false
                  ? <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
                  : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
              <div className="min-w-0">
                <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                  <span>Question {i + 1} ({q.points} point{q.points === 1 ? "" : "s"})</span>
                  {/* Stated in words as well as by icon colour. */}
                  <span className={`font-semibold ${q.correct === true ? "text-success" : q.correct === false ? "text-destructive" : "text-foreground"}`}>
                    {q.correct === true ? "Correct"
                      : q.correct === false ? "Incorrect"
                      : q.answered ? "Answered, not yet revealed" : "Not answered"}
                  </span>
                </p>
                <p className="mt-1 font-semibold leading-relaxed">{q.prompt}</p>

                <p className="mt-2 text-sm">
                  <span className="text-muted-foreground">You answered: </span>
                  {q.given.length > 0 ? q.given.join(", ") : <em className="text-muted-foreground">nothing</em>}
                </p>

                {q.correctAnswers && (
                  <p className="mt-1 text-sm">
                    <span className="text-muted-foreground">Correct: </span>
                    <span className="font-semibold text-success">{q.correctAnswers.join(", ")}</span>
                  </p>
                )}
                {q.explanation && (
                  <p className="mt-2 rounded-lg bg-muted p-2 text-sm leading-relaxed">{q.explanation}</p>
                )}
              </div>
            </div>
          </li>
        ))}
      </ol>
      </div>
    </SectionPanel>
  );
}
