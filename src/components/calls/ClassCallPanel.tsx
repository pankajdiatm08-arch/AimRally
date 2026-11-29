"use client";
/**
 * The class page's call section, drawn from what the server said this person
 * may do (`in_app_call_targets`). Nothing here decides eligibility; it only
 * shows the buttons the database already approved.
 *
 *   · A learner with a confirmed seat sees "Call in app — your number stays
 *     private" for the class's partner (and any accepted co-teacher).
 *   · The partner sees their own switch, and — once it is on — the learners
 *     they can call.
 */
import { useBrand } from "@/components/branding/BrandingProvider";
import { useTerms } from "@/components/terminology/TerminologyProvider";
import { refusalMessage } from "@/lib/calls/messages";
import type { CallTargets } from "@/lib/calls/types";
import CallButton from "./CallButton";
import CallPreferenceToggle from "./CallPreferenceToggle";

export default function ClassCallPanel({ sessionId, targets }: { sessionId: string; targets: CallTargets }) {
  const brand = useBrand();
  const terms = useTerms();
  const callable = targets.targets.filter((t) => t.callable);

  if (targets.side === "learner") {
    return (
      <section aria-labelledby="class-call-heading" className="card mt-6 p-5" data-class-call-section="learner">
        <h2 id="class-call-heading" className="text-base font-bold">Talk to your {terms.partnerLower}</h2>
        <ul className="mt-3 space-y-3">
          {callable.map((t) => {
            const who = t.name ?? `your ${terms.partnerLower}`;
            return (
              <li key={t.userId}>
                <CallButton
                  sessionId={sessionId}
                  calleeId={t.userId}
                  label="Call in app — your number stays private"
                  ariaLabel={`Call in app — your number stays private. Calls ${who}.`}
                />
                {targets.targets.length > 1 && (
                  <p className="mt-1 text-xs text-muted-foreground">{who}{t.lead ? "" : ", co-teaching"}</p>
                )}
              </li>
            );
          })}
        </ul>
        <p className="mt-3 text-xs text-muted-foreground">
          They only see the call if they have {brand.name} open right now — nothing is sent to their phone.
          Calls are never recorded and last up to 15 minutes. If it can&rsquo;t connect, the class Q&amp;A
          always reaches them.
        </p>
      </section>
    );
  }

  // Partner side.
  const allowed = targets.partnerAllowsCalls === true;
  return (
    <section aria-labelledby="class-call-heading" className="card mt-6 p-5" data-class-call-section="partner">
      <h2 id="class-call-heading" className="text-base font-bold">In-app calls with learners</h2>
      <div className="mt-3">
        <CallPreferenceToggle initial={allowed} refreshOnChange />
      </div>
      {allowed && callable.length > 0 && (
        <ul className="mt-4 divide-y divide-border">
          {callable.map((t) => {
            const who = t.name ?? "this learner";
            return (
              <li key={t.userId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span className="min-w-0 break-words font-medium">{who}</span>
                <CallButton
                  sessionId={sessionId}
                  calleeId={t.userId}
                  label="Call in app"
                  ariaLabel={`Call in app: ${who}. Neither number is shared.`}
                  variant="ghost"
                />
              </li>
            );
          })}
        </ul>
      )}
      {allowed && callable.length === 0 && (
        <p className="mt-3 text-sm text-muted-foreground">
          {targets.reason && targets.reason !== "partner_calls_off"
            ? refusalMessage(targets.reason, { brandName: brand.name, partner: terms.partner }, "partner")
            : "Nobody in this class can be called yet — calls open once a learner's seat is confirmed."}
        </p>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        Learners only see your call if they have {brand.name} open right now. Your number is never shared.
      </p>
    </section>
  );
}
