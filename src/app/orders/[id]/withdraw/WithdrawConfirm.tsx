"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import FormError from "@/components/common/FormError";
import SheetSelect from "@/components/ui/SheetSelect";
import { PAUSED_BODY, PAUSED_NEXT, PAUSED_TITLE, UNCERTAIN_BODY } from "./copy";

/**
 * The confirm half of the withdrawal screen.
 *
 * ⚠️  THE REASON IS OPTIONAL (263). "Never block someone getting their money
 *     back": the button used to stay disabled until a reason was chosen, so
 *     a learner who did not want to explain could not leave. The field is
 *     still offered first and is still the best signal we get about *why*
 *     people leave — but skipping it now stores a neutral sentence in the
 *     database ("Withdrawn from the class"), so the credit-note line on the
 *     invoice is never empty and nothing here has to invent wording.
 *

 * The amount is passed in already computed and rendered above — this
 * component never recalculates it. Two places computing the same refund
 * is two places to disagree, and the one the learner reads would not be
 * the one that runs.
 */
/**
 * The reasons people actually leave, in the learner's words.
 *
 * ⚠️  THE FIRST TWO ARE ABOUT US, AND THEY ARE FIRST ON PURPOSE. In a
 *     demand-led product the most valuable thing a withdrawal can tell us
 *     is that the pool did not fill or stayed too small to be worth it.
 *     Burying those under "clashes with an exam" would hide our own failure
 *     behind the learner's diary.
 *
 *     The stored value is the LABEL, not the code: `reason` is read by a
 *     human reviewer during a dispute, and "the group never filled up" is
 *     legible where `pool_never_filled` is not.
 */
const WITHDRAW_REASONS = [
  { code: "pool_never_filled", label: "The group never filled up" },
  { code: "too_few_joined", label: "Too few people joined to make it worth it" },
  { code: "timing_changed", label: "The date or time no longer works for me" },
  { code: "clashes", label: "It clashes with an exam or other commitment" },
  { code: "found_alternative", label: "I found something else that fits better" },
  { code: "cost", label: "I cannot afford it right now" },
  { code: "not_what_expected", label: "It is not what I expected it to cover" },
] as const;

export default function WithdrawConfirm({
  orderId,
  refundLabel,
  nothingBack,
  /**
   * Whether this learner may pick where the money goes (159).
   *
   * ⚠️  RESOLVED ON THE SERVER AND PASSED IN. Asking the browser to work out
   *     whether a choice exists would mean shipping the seller's rail
   *     configuration to every learner, and a control that offers something
   *     the server will refuse is worse than no control.
   */
  railChoice,
}: {
  orderId: string;
  refundLabel: string;
  nothingBack: boolean;
  railChoice: { defaultRail: "cash" | "credit"; mayChoose: boolean } | null;
}) {
  const router = useRouter();
  const [reasonCode, setReasonCode] = useState("");
  const [otherText, setOtherText] = useState("");
  /**
   * What actually gets stored. A chosen option sends its LABEL so a
   * reviewer reads a sentence; "Something else" sends what they typed.
   * Either way the API still receives one plain `reason` string, so
   * nothing downstream had to change.
   */
  const reason =
    reasonCode === "other"
      ? otherText
      : WITHDRAW_REASONS.find((r) => r.code === reasonCode)?.label ?? "";
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  /**
   * `null` is not "cash" — it is "they did not say", which lets the
   * configured default apply and is recorded as such. Only a deliberate
   * click sets this.
   */
  const [rail, setRail] = useState<"cash" | "credit" | null>(null);
  /**
   * Where a refused or unanswered press leaves the learner. Not a string:
   * the two that matter replace the button, because offering it again would
   * say something untrue.
   *
   *   paused     — a switch refused it before anything was written. The page
   *                was rendered while withdrawals were open (a toggle never
   *                reaches an open tab), so say what the page now would.
   *   uncertain  — no answer, a 5xx, or a CONFLICT, any of which may come
   *                AFTER the refund was queued and the seat given up (the
   *                service can raise once the intent exists). We do not
   *                know, so we say so and point at Your payments. No retry:
   *                a retry invitation is a claim the first one failed.
   */
  const [outcome, setOutcome] = useState<"open" | "paused" | "uncertain">("open");

  async function confirm() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/payments/refund-quote", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId,
          situation: "learner_withdrawal",
          // Omitted rather than sent empty: absent is "no reason given".
          ...(reason.trim() ? { reason: reason.trim() } : {}),
          ...(rail ? { railPreference: rail } : {}),
        }),
      });
      // A non-JSON body (a proxy's 502, a dropped connection mid-read) is an
      // UNANSWERED request, not a refusal.
      const json: { ok?: boolean; error?: { code?: string; message?: string; correlationId?: string } } | null =
        await res.json().catch(() => null);
      if (json?.ok) {
        router.push("/orders");
        return;
      }
      const code = json?.error?.code;
      if (code === "FEATURE_DISABLED") {
        setOutcome("paused");
        // Re-render the page above as it now is, so it stops quoting a
        // figure and listing a seat release that are not on offer.
        router.refresh();
      } else if (!json || res.status >= 500 || code === "CONFLICT") {
        setOutcome("uncertain");
        if (json?.error?.correlationId) setErr(`Reference: ${json.error.correlationId}`);
      } else {
        // Refused before anything was written: signed out, not theirs, a
        // malformed request, too many attempts. The button stays.
        setErr(`${json?.error?.message ?? "Could not withdraw."} Nothing has changed.`);
      }
    } catch {
      // The request may have reached the server and been acted on; only the
      // answer was lost. "Nothing has changed" would be a guess.
      setOutcome("uncertain");
    } finally {
      setBusy(false);
    }
  }

  if (outcome === "paused") {
    return (
      <div className="card mt-4 p-5" role="status">
        <p className="font-bold">{PAUSED_TITLE}</p>
        <p className="mt-2 text-sm">{PAUSED_BODY}</p>
        <p className="mt-2 text-sm">{PAUSED_NEXT}</p>
        <Link href="/support" className="btn-primary mt-4 w-full">Contact support</Link>
      </div>
    );
  }

  if (outcome === "uncertain") {
    return (
      <div className="card mt-4 p-5" role="alert">
        <p className="text-sm font-semibold">{UNCERTAIN_BODY}</p>
        {err && <p className="mt-2 text-xs text-muted-foreground">{err}</p>}
        <Link href="/orders" className="btn-primary mt-4 w-full">Check Your payments</Link>
      </div>
    );
  }

  return (
    <>
    <div className="card mt-4 p-5">
      {/*
        ⚠️  A LIST FIRST, FREE TEXT ONLY FOR "SOMETHING ELSE".

            This was a bare text box with a placeholder. Three problems, and
            the last is the one that matters:
              · it is typing, on a phone, at the moment somebody has already
                decided to leave — so it gets one word or nothing;
              · a placeholder is not a prompt, so "Clashes with an exam"
                quietly framed every withdrawal as the learner's own
                scheduling problem;
              · free text cannot be COUNTED. The docstring above says this
                is "the only signal we get about why people leave", and in a
                pooled product the answer we most need to act on is "the
                pool never filled" — which is OUR failure, not theirs, and
                which no amount of prose mining reliably surfaces.

            The options are written as the learner's experience, not as our
            taxonomy. `reason` still posts a plain string, so the API, the
            stored order and anything a reviewer reads are unchanged.
      */}
      <label className="label" htmlFor="reason-code">Why are you withdrawing? (optional)</label>
      {/*
        A bottom sheet on a phone, the native select from 640px up (9 Oct),
        in controlled mode: the same `#reason-code` id the label names, and
        the same state and "other"-clearing the native select had.
      */}
      <SheetSelect
        id="reason-code"
        label="Why are you withdrawing? (optional)"
        value={reasonCode}
        onValueChange={(next) => { setReasonCode(next); if (next !== "other") setOtherText(""); }}
        groups={[{
          options: [
            { value: "", label: "Choose a reason" },
            ...WITHDRAW_REASONS.map((r) => ({ value: r.code, label: r.label })),
            { value: "other", label: "Something else" },
          ],
        }]}
      />

      {reasonCode === "other" && (
        <input
          id="reason-other"
          className="input mt-2"
          value={otherText}
          maxLength={200}
          placeholder="In your own words"
          aria-label="Tell us why you are withdrawing"
          onChange={(e) => setOtherText(e.target.value)}
        />
      )}

      <p className="mt-1 text-xs text-muted-foreground">
        You can skip this. If you give a reason, it is kept with your order in case anything is queried later.
      </p>

      {/* ⚠️  ONLY WHEN THERE IS SOMETHING TO CHOOSE, and never when nothing
          is coming back. A choice of destination for ₹0 is a cruel control.
          Rendered as a question, not a nudge: the option that costs us more
          is listed first and is not styled as the lesser one, because
          steering somebody toward credit is how a refund becomes a
          complaint. */}
      {!nothingBack && railChoice?.mayChoose && (
        <fieldset className="mt-4 rounded-xl border border-border p-4">
          <legend className="px-1 text-sm font-bold">Where should it go?</legend>
          <div className="mt-1 space-y-2">
            {([
              {
                value: "cash" as const,
                title: "Back to how you paid",
                hint: "Reaches your account in 5–7 working days.",
              },
              {
                value: "credit" as const,
                title: "Keep it as balance here",
                hint: "Ready at once for any class. It can expire; the date shows on your balance.",
              },
            ]).map((option) => (
              <label
                key={option.value}
                className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-border bg-card p-3 has-[:checked]:border-primary has-[:checked]:bg-accent has-[:checked]:ring-1 has-[:checked]:ring-primary"
              >
                <input
                  type="radio"
                  name="rail"
                  className="mt-1"
                  checked={(rail ?? railChoice.defaultRail) === option.value}
                  onChange={() => setRail(option.value)}
                />
                <span>
                  <span className="block text-sm font-bold">{option.title}</span>
                  <span className="block text-xs text-muted-foreground">{option.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {/*
        ⚠️  `btn-danger`, NOT `btn-primary`.
            This releases the seat and cannot be undone — somebody else can
            take it a second later. It wore the ordinary purple primary
            style, identical to "Reserve a seat" and "Pay", so the most
            irreversible control in the learner's account looked exactly
            like the most routine one. Reported from the screenshot set.
            Enabled whether or not a reason is chosen (263): only an
            in-flight request disables it. So the reason is no longer a
            confirmation step — the consequences list above and this
            button's own words ("Withdraw and get ₹X back") are what tell
            the learner what one click does.
      */}
      <button
        className="btn-danger mt-4 w-full"
        onClick={confirm}
        disabled={busy}
      >
        {busy
          ? "Withdrawing…"
          : nothingBack
            ? "Withdraw and get nothing back"
            : `Withdraw and get ${refundLabel} back`}
      </button>

      {err && <FormError className="mt-3">{err}</FormError>}
    </div>

    {/* The safe way out as a real button, one rung under the danger action
        above it, rather than a small underlined line. Only while the seat's
        state is known: see `outcome`. */}
    <Link href="/orders" className="btn-ghost mt-3 w-full bg-card">
      Keep my seat
    </Link>
    </>
  );
}
