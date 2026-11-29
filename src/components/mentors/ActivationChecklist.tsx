import Link from "next/link";
import type { TopicDemand } from "@/lib/db";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";

type Step = {
  done: boolean;
  title: string;
  why: string;
  href: string;
  action: string;
  /** Only needed for paid sessions — said so, rather than implied. */
  optionalUntil?: string;
};

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  K2 — A NEWLY VERIFIED MENTOR KNOWS WHAT TO DO
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  SUPPLY IS THE SCARCE SIDE OF THIS MARKETPLACE, and until now an
 *      approved mentor landed on a dashboard with no guidance at all. The
 *      most valuable person on the platform arrived and was shown nothing
 *      to do.
 *
 *  Every item states WHY it matters and what it unlocks. A checklist of
 *  bare instructions gets ignored; one that explains the payoff gets done.
 *
 *  Free-first is deliberate and is presented first: free sessions build the
 *  reputation that paid ones need, and payout onboarding is marked as
 *  needed only when there is money to receive — so nobody is blocked at a
 *  KYC form before they have taught anything.
 */
export default async function ActivationChecklist({
  hasLink,
  hasPublished,
  hasRefundTier,
  payoutReady,
  refundPoliciesEnabled,
  payoutsEnabled,
  suggestions,
}: {
  hasLink: boolean;
  hasPublished: boolean;
  hasRefundTier: boolean;
  payoutReady: boolean;
  /**
   * ⚠️  A CHECKLIST MUST NOT ASK FOR A SWITCHED-OFF FEATURE, AND MUST NOT
   *     TICK ONE EITHER.
   *
   *     With `enableRefundPolicies` off, this told every verified partner
   *     to "Choose your refund terms" and linked them to a page whose own
   *     service reports `enabled: false` — a dead prompt, and the single
   *     outstanding item on the list, so it read as the next thing to do.
   *
   *     The payout step was the mirror failure and the worse of the two:
   *     `payoutReady` comes from the persona's KYC status, so with
   *     `enablePayoutOnboarding` off it still rendered a green tick. A
   *     checklist asserting "you are set up to get paid" about a feature
   *     nobody can reach is a promise the product cannot keep.
   *
   *     Omitted rather than greyed out. A disabled row still says the
   *     capability exists and invites "when will this open?", which is a
   *     support conversation about a flag the learner-facing product does
   *     not admit to having. The count is derived from `steps.length`, so
   *     removing a step corrects "3 of 4 done" by itself.
   */
  refundPoliciesEnabled: boolean;
  payoutsEnabled: boolean;
  /** Topics in their domain with people waiting and nothing scheduled. */
  suggestions: TopicDemand[];
}) {
  const terms = await getRuntimeTerms();
  const steps: Step[] = [
    {
      done: hasPublished,
      title: "Publish a free class",
      why:
        "Start here. A free class is how you get your first reviews, and reviews " +
        "are what make a paid class sell. Nobody buys from a profile with no history.",
      href: "/mentor/sessions/new",
      action: "Create a class",
    },
    {
      done: hasLink,
      title: "Add a profile link",
      why:
        // 306: not "your verified title proves the result" — not every
        // partner has a checked title.
        "A link, such as LinkedIn or a DigiLocker document, lets a learner see " +
        "your background and how you explain things. Every link is reviewed before it appears.",
      href: "/mentor/links",
      action: "Add a link",
    },
    {
      done: hasRefundTier,
      title: "Choose your refund terms",
      why:
        /*
          Was: "clearer terms convert better" + "which is safe, just not
          chosen". The first is growth-team vocabulary — a BPSC qualifier
          does not think in conversion rates — and the second describes the
          default-policy branch rather than telling them what happens.
        */
        `${terms.learners} see these before they pay, and they decide faster when they know the terms up front. ` +
        "If you skip it, the most generous terms apply.",
      href: "/mentor/refund-policy",
      action: "Set terms",
    },
    {
      done: payoutReady,
      title: "Set up how you get paid",
      why:
        "Only needed once you run a paid class. Money is held safely until this " +
        "is done, so there is no hurry and nothing is lost by waiting.",
      href: "/mentor/payouts",
      action: "Set up payouts",
      optionalUntil: "your first paid class",
    },
  ].filter((step) => {
    // See the note on the props: a step for an unreachable feature is
    // either a dead prompt or a false tick. Both are worse than silence.
    if (step.href === "/mentor/refund-policy") return refundPoliciesEnabled;
    if (step.href === "/mentor/payouts") return payoutsEnabled;
    return true;
  });

  // Nothing left to ask for — either everything is done, or everything that
  // remained belonged to a feature that is switched off.
  if (steps.length === 0) return null;

  const remaining = steps.filter((s) => !s.done).length;
  if (remaining === 0) return null;

  return (
    <section className="card mb-6 border border-primary/30 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-bold">Getting started</h2>
        <p className="text-sm text-muted-foreground">
          {steps.length - remaining} of {steps.length} done
        </p>
      </div>

      <ol className="mt-4 space-y-3">
        {steps.map((step) => (
          <li
            key={step.title}
            className={`rounded-lg border p-4 ${
              step.done ? "border-success/30 bg-success/10" : "border-border"
            }`}
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className={`font-semibold ${step.done ? "text-success" : ""}`}>
                {step.done && <span aria-hidden>✓ </span>}
                {step.title}
              </h3>
              {step.optionalUntil && !step.done && (
                <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
                  needed for {step.optionalUntil}
                </span>
              )}
            </div>

            {!step.done && (
              <>
                <p className="mt-1 text-sm text-muted-foreground">{step.why}</p>
                <Link href={step.href} className="btn-ghost mt-3 inline-flex text-sm">
                  {step.action}
                </Link>
              </>
            )}
          </li>
        ))}
      </ol>

      {/* K2 scenario 3: unmet demand surfaced at activation, with numbers.
          "Publish something" is advice; "eleven people are waiting for this"
          is a decision. */}
      {suggestions.length > 0 && (
        <div className="mt-5 border-t border-border pt-4">
          <h3 className="font-semibold">People are already waiting for these</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Topics with followers and nothing scheduled. Publishing one of these
            means an audience before you start.
          </p>
          <ul className="mt-3 space-y-1 text-sm">
            {suggestions.map((t) => (
              <li key={t.slug} className="flex flex-wrap justify-between gap-2">
                <span className="font-semibold">{t.label}</span>
                <span className="text-muted-foreground">
                  {t.followers} waiting, nothing scheduled
                </span>
              </li>
            ))}
          </ul>
          <Link href="/topics" className="btn-ghost mt-3 inline-flex text-sm">
            See everything people are waiting for
          </Link>
        </div>
      )}
    </section>
  );
}
