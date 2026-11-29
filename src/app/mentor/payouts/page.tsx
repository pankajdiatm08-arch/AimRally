import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import Link from "next/link";
import { CircleAlert, CircleCheck, CirclePause, Hourglass, Landmark, ReceiptText, ShieldCheck, Smartphone, type LucideIcon } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel, { type SectionTone } from "@/components/layout/SectionPanel";
import { rupees } from "@/lib/format/money";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { getBusinessModel } from "@/lib/config/flags";
import { brand } from "@/config/brand";
import { partnerPayoutExplanation } from "@/lib/legal/businessModelCopy";
import PayoutOnboardingCard from "./PayoutOnboardingCard";
import PayoutUpiCard from "./PayoutUpiCard";
import { PAYOUT_STATUS_LABEL, holdReasonSentence, payoutDay } from "./payoutCopy";

export const metadata = { title: "Getting paid" };
export const dynamic = "force-dynamic";

/*
 * The account state as a tinted panel by meaning (9 Oct): not set up and
 * rejected need their action (urgent), being checked is in hand (brand),
 * ready is done (success). Whole tone names, never built from a string.
 */
const KYC_COPY: Record<
  "none" | "pending" | "verified" | "rejected",
  { headline: string; detail: string; tone: SectionTone; icon: LucideIcon }
> = {
  none: {
    headline: "Not set up yet",
    detail:
      "You can run classes and earn now; the money is held safely. It reaches your bank once this is done.",
    tone: "urgent",
    icon: CircleAlert,
  },
  pending: {
    headline: "Being checked",
    detail:
      "Your payment provider is verifying your details, usually within a working day. Nothing is needed from you.",
    tone: "brand",
    icon: Hourglass,
  },
  verified: {
    headline: "Ready to receive money",
    detail: "Earnings are released to you after each class is delivered.",
    tone: "success",
    icon: CircleCheck,
  },
  rejected: {
    headline: "Your provider could not verify this",
    detail:
      "Nothing is lost: what you have earned stays held until this is fixed. The reason is below.",
    tone: "urgent",
    icon: CircleAlert,
  },
};

/**
 * Phase C, Journey 2 — payout onboarding and KYC state.
 *
 * ⚠️  NO BANK DETAILS ARE COLLECTED OR SHOWN HERE, and none ever will be
 *     (rule 9). Account numbers and PAN live at the payment gateway; we
 *     keep an opaque reference and a KYC verdict. The onboarding step is
 *     therefore a handoff to the gateway, not a form.
 *
 * The screen's job is to make the *state* legible — a mentor whose payout
 * is held needs to know it is held, why, and that the money still exists.
 */
export default async function MentorPayoutsPage() {
  const runtimeTerms = await getRuntimeTerms();
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">{runtimeTerms.partner} access needed</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          This page is about getting paid for classes you run.
        </p>
        <Link href="/join/mentor" className="btn-primary mt-5 inline-flex">Become a {runtimeTerms.partner}</Link>
      </div>
    );
  }

  const data = store();
  const [account, payouts, onboarding, payoutOnboardingFlag, model, upiSetup, receipts] = await Promise.all([
    data.payments.payoutAccount(guard.identity.userId),
    data.payments.myPayouts(guard.identity.userId),
    data.payments.myPayoutOnboarding(),
    // This page is a mentor workflow even for a dual-role user whose active
    // browser role is learner. Match the POST RPC's explicit mentor audience.
    data.config.flagForUser("enablePayoutOnboarding", guard.identity.userId, "mentor"),
    getBusinessModel(),
    // Unreadable → no UPI card at all, rather than an empty form that
    // implies nothing is on record.
    data.payoutMethods.mySetup().catch(() => null),
    data.payoutMethods.myReceipts().catch(() => []),
  ]);

  const state = account ? account.kycStatus : "none";
  const activeOnboarding = onboarding?.status === "requested" || onboarding?.status === "awaiting_provider";
  const copy = state === "rejected" && activeOnboarding
    ? {
      headline: "Review requested",
      detail: "Your provider needs a correction. Your updated payout setup is being reviewed; your earnings remain held safely until it is verified.",
      tone: "brand" as const,
      icon: Hourglass,
    }
    : KYC_COPY[state];
  // 283: when payouts are made by UPI (manual or automatic), the UPI is the
  // whole setup, and the payout-account state below is about Route only.
  const paidByUpi = upiSetup?.usesUpi === true;
  const receiptFor = new Map(receipts.map((r) => [r.payoutId, r]));

  const upiPanel = upiSetup && (
    <SectionPanel
      tone={paidByUpi && !upiSetup.vpa ? "urgent" : "brand"}
      icon={Smartphone}
      title="Where we pay you"
      description={paidByUpi && !upiSetup.vpa
        ? "Add your UPI ID or UPI mobile number so your earnings can be sent. Until then they stay held safely."
        : "Your UPI ID, or the mobile number linked to your UPI."}
    >
      <PayoutUpiCard saved={upiSetup.vpa} usedNow={paidByUpi} />
    </SectionPanel>
  );

  const held = payouts
    .filter((p) => p.status === "pending" || p.status === "processing")
    .reduce((sum, p) => sum + p.amountPaise, 0);

  return (
    <div className="mx-auto max-w-2xl py-6">
      {/* Money: the calm band. No `card-interactive`, `domain-*` or
          `data-domain` on this page (rule 5 of the 9 Oct pass). */}
      <PageHeader
        tone="calm"
        icon={Landmark}
        eyebrow={runtimeTerms.partner}
        title="Getting paid"
        description="Whether your payout account is ready, and every payout made to you."
      />

      {paidByUpi ? upiPanel : (
        <SectionPanel tone={copy.tone} icon={copy.icon} title={copy.headline} description={copy.detail}>
          {account?.kycNote && (
            <p className="card p-3 text-sm text-foreground">{account.kycNote}</p>
          )}
        </SectionPanel>
      )}

      {/*
        284: WHO SELLS YOUR CLASSES, AND SO WHO PAYS YOU — the one line on
        this page that differs between the marketplace and seller models.
        Rendered from `enableSellerModel` (read platform-wide), never edited.
      */}
      <p className="card my-5 p-4 text-sm text-foreground" data-business-model={model}>
        {partnerPayoutExplanation(model, { brandName: brand.name })}
      </p>

      {/* A hold is a different thing from a KYC problem and is shown
          separately — conflating them tells a mentor to fix paperwork that
          is already fine. The reason is a code, mapped to a sentence. */}
      {account?.payoutsHeld && (
        <SectionPanel
          tone="urgent"
          icon={CirclePause}
          title="Payouts are on hold"
          description={<>{holdReasonSentence(account.holdReason)} Your earnings are not lost; they are held until this is done.</>}
        />
      )}

      {held > 0 && (
        <p className="money-held mt-5 text-sm text-foreground">
          <strong className="amount">{rupees(held)}</strong> is waiting to reach you.
        </p>
      )}

      {!paidByUpi && (state === "none" || state === "rejected") && (
        <SectionPanel tone="brand" icon={ShieldCheck} title={state === "rejected" ? "Fix payout setup" : "Set up payouts"}>
          <div className="card p-5">
            <p className="text-sm text-foreground">
              Our payment provider takes your bank details and PAN and holds them;{" "}
              <strong>we never see or store them</strong>. We keep only a
              reference and whether you passed.
            </p>

            <PayoutOnboardingCard
              enabled={payoutOnboardingFlag.enabled}
              request={onboarding}
              accountNeedsCorrection={state === "rejected"}
            />
          </div>
        </SectionPanel>
      )}

      {!paidByUpi && upiPanel}

      <SectionPanel tone="brand" icon={ReceiptText} title="Payout history">
        {payouts.length === 0 ? (
          <p className="card p-4 text-sm text-foreground">
            Nothing yet. Payouts appear here after your first delivered class.
          </p>
        ) : (
          <ul className="space-y-2">
            {payouts.map((p) => (
              <li key={p.id} className="card flex items-center justify-between gap-4 p-4">
                <div className="min-w-0">
                  <p className="amount">{rupees(p.amountPaise)}</p>
                  {/* "Payment stage 2", not "Tranche 2" (the schema's word) —
                      the learner's instalments page uses the same name (9 Oct:
                      one name per concept) — and the day in India time
                      whatever the server's zone is. */}
                  <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                    <span>Payment stage {p.tranche}</span>
                    <span>{payoutDay(p.createdAt)}</span>
                  </p>
                  {/* 283: a payout paid by hand carries the day and the
                      reference's last four, to match against a bank statement. */}
                  {receiptFor.has(p.id) && (
                    <p className="mt-1 text-xs text-foreground" data-payout-receipt>
                      Paid on {payoutDay(receiptFor.get(p.id)!.paidOn)} · ref …{receiptFor.get(p.id)!.referenceLast4}
                    </p>
                  )}
                </div>
                {/* The state as a word in a chip; paid is done, so solid leaf.
                    Neutral otherwise: money stays plain. */}
                <span className={p.status === "paid" ? "chip-success shrink-0" : p.status === "failed" ? "chip-urgent shrink-0" : "chip shrink-0"}>
                  {PAYOUT_STATUS_LABEL[p.status] ?? p.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </SectionPanel>

      <p className="mt-6 text-xs text-muted-foreground">
        Looking for totals and your annual statement?{" "}
        <Link href="/mentor/earnings" className="font-semibold text-primary underline underline-offset-4">Earnings</Link>.
      </p>
    </div>
  );
}
