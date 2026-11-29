import Link from "next/link";
import { notFound } from "next/navigation";
import { Landmark, ListOrdered, Wallet } from "lucide-react";
import { rupees } from "@/lib/format/money";
import BackLink from "@/components/common/BackLink";
import SessionTime from "@/components/common/SessionTime";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { Progress } from "@/components/ui/progress";
import { getIdentity } from "@/lib/auth/guards";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import { store } from "@/lib/db";
import { trancheStateFor, trancheTotals } from "@/lib/payments/trancheState";

export const metadata = { title: "Where your money is" };
export const dynamic = "force-dynamic";

type Row = {
  tranche: number;
  label: string;
  completedAt: string | null;
  state: "released" | "on_its_way" | "failed" | "held" | "disputed" | "not_yet";
  detail: string;
  /** The real payout amount when one exists; null falls back to the split. */
  amountPaise: number | null;
};

/**
 * F5 — the tranche timeline.
 *
 * ⚠️  THE SAME LEDGER THE MENTOR SEES, from the learner's side. Not a
 *     softened summary: released, held, disputed and not-yet-delivered, per
 *     milestone. If the two sides were shown different numbers, the first
 *     dispute would be about the numbers rather than the session.
 *
 * ⚠️  A DECLARED-BUT-UNDELIVERED MILESTONE IS SHOWN AS OUTSTANDING even
 *     though it is unflattering to the mentor. That visibility is what makes
 *     a dispute answerable three weeks later — hiding it until somebody
 *     complains means the complaint arrives with nothing behind it.
 */
export default async function TranchesPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const identity = await getIdentity();

  if (!identity) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Sign in required</h1>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  const data = store();
  const order = await data.payments.order(id);

  // Not 403 — that would confirm the order exists. Somebody else's ledger
  // should be indistinguishable from one that was never created.
  if (!order || (order.learnerId !== identity.userId && order.payerUserId !== identity.userId)) {
    notFound();
  }

  if (!order.sessionId) notFound();

  const [session, milestones, disputes, payouts, refunds, boughtChapters] = await Promise.all([
    data.sessions.summary(order.sessionId),
    data.disputes.milestones(order.sessionId).catch(() => []),
    data.disputes.forSession(order.sessionId).catch(() => []),
    // Payouts are per order, which is the 020 fix. Filtering by order here
    // rather than by session is what makes a pooled session's figures right.
    data.payments.myPayouts(order.mentorId).catch(() => []),
    data.payments.refundsFor(order.id).catch(() => []),
    data.payments.chaptersBoughtBy(order.id).catch(() => []),
  ]);

  if (!session) notFound();

  const forThisOrder = payouts.filter((p) => p.orderId === order.id);
  const terms = await getRuntimeTerms();

  /**
   * ⚠️  ONLY `paid` IS RELEASED. THIS USED TO COUNT `pending` AND
   *     `processing` TOO, UNDER A HEADING THAT SAYS "PAID TO YOUR PARTNER".
   *
   *     A `pending` payout is an instruction we have recorded and the
   *     aggregator has not acted on. Counting it as released overstated what
   *     the partner had received AND understated "still held", because held
   *     is computed by subtracting it — one wrong number produced two.
   *
   *     `failed` was already excluded from the total but still rendered as
   *     "Released" on the row (any payout row for the tranche did), so a
   *     failed payout read as "your partner has been paid for it". That is
   *     the more serious half: the summary was merely optimistic, the row
   *     was false.
   */
  const refundedPaise = refunds.reduce((sum, r) => sum + r.amountPaise, 0);
  const { releasedPaise, onItsWayPaise, stillHeldPaise } = trancheTotals({
    payouts: forThisOrder,
    mentorAmountPaise: order.mentorAmountPaise,
    refundedPaise,
  });

  /**
   * ⚠️  THE EVEN SPLIT IS A FALLBACK, NOT THE FIGURE.
   *
   *     Every released tranche has a real amount on its payout row. Dividing
   *     `mentorAmountPaise` by the milestone count and printing that instead
   *     showed an invented number beside a real one — and they disagree
   *     whenever the split is uneven or the order bought only part of the
   *     class. The real amount is used wherever one exists; the division is
   *     used only for milestones nothing has been paid for yet, and is
   *     labelled "about".
   */
  const trancheCount = Math.max(milestones.length, 1);
  const perTranche = Math.floor(order.mentorAmountPaise / trancheCount);

  const rows: Row[] = milestones.map((m) => {
    const tranche = m.tranche ?? m.sortOrder;
    const dispute = disputes.find(
      (d) => d.tranche === tranche && (d.status === "gathering" || d.status === "open")
    );
    const paid = forThisOrder.find((p) => p.tranche === tranche);

    /*
     * ⚠️  THE PAYOUT'S STATUS DECIDES, NOT ITS EXISTENCE.
     *
     *     This was `if (paid)` on any payout row for the tranche, so a
     *     `pending` or `failed` payout rendered "Released — your partner has
     *     been paid for it". Money that has not moved, described as moved.
     *
     *     The decision lives in `trancheState.ts` so it can be tested: a
     *     failed payout needs a gateway that fails on demand, which is why
     *     this branch was never exercised while it was inline here.
     */
    const { state, amountPaise } = trancheStateFor({
      payout: paid,
      disputed: Boolean(dispute),
      completedAt: m.completedAt,
    });

    /*
     * Learner copy says "payment stage" (9 Oct, owner's spec A2). "Tranche"
     * is the payout table's word and "milestone" the partner's; "part" is
     * what the class covers, which is a different thing.
     */
    const DETAIL: Record<typeof state, string> = {
      disputed:
        "Held while this stage is disputed. Only this stage's share is held back.",
      released:
        `Delivered, and your ${terms.partnerLower} has been paid for it.`,
      // 284: none of these names who holds the money — that differs between
      // the marketplace and seller models (`enableSellerModel`).
      on_its_way:
        `Delivered. Your ${terms.partnerLower} is being paid for it. You owe nothing.`,
      failed:
        `The payment to your ${terms.partnerLower} did not go through, so the money for this stage ` +
        `has not left. We will sort it out. You do not need to pay again.`,
      held:
        "Marked delivered. Your money for this stage stays held while you can still " +
        "say it was not delivered.",
      not_yet: "Not delivered yet. Nothing has been paid out for this.",
    };

    return {
      tranche,
      label: m.label,
      completedAt: state === "not_yet" ? null : m.completedAt,
      state,
      amountPaise,
      detail: DETAIL[state],
    };
  });

  /*
   * The same states and colours as `Money.tsx` (9 Oct): held is the indigo
   * panel, released a leaf edge on white, failed and disputed sindoor, and
   * on-its-way / not-yet neutral. `held` is the HEALTHY state of a delivered
   * stage whose money is with the aggregator — in `urgent` it once made 2 of
   * 3 stages on a perfectly fine order look broken. The word is always in
   * the chip too, so colour never carries a state alone.
   */
  const TONE: Record<Row["state"], string> = {
    released: "border-success/30 border-l-4 border-l-success bg-card",
    on_its_way: "border-border border-l-4 border-l-input bg-card",
    failed: "border-destructive/30 border-l-4 border-l-destructive bg-destructive/10",
    held: "border-primary/25 border-l-4 border-l-primary bg-accent",
    disputed: "border-destructive/30 border-l-4 border-l-destructive bg-destructive/10",
    not_yet: "border-border border-l-4 border-l-input bg-card",
  };

  const CHIP: Record<Row["state"], string> = {
    released: "chip-success",
    on_its_way: "chip-brand",
    failed: "chip border-transparent bg-destructive text-destructive-foreground",
    held: "chip-brand-solid",
    disputed: "chip border-transparent bg-destructive text-destructive-foreground",
    not_yet: "chip",
  };

  const LABEL: Record<Row["state"], string> = {
    released: "Released",
    // Deliberately not "Released": the money has not reached them.
    on_its_way: "On its way",
    failed: "Payout failed — still held",
    held: "Held",
    disputed: "Disputed — held",
    // Not "Outstanding": to a learner that reads as money owed or late. The
    // stage is simply not delivered yet (outside review, 9 Oct).
    not_yet: "Not delivered yet",
  };

  const releasedCount = rows.filter((r) => r.state === "released").length;
  const progressLabel =
    `${releasedCount} of ${rows.length} payment stage${rows.length === 1 ? "" : "s"} released`;

  /*
   * ⚠️  ONE EXPLANATION, CHOSEN BY THE DATA (owner's spec A1, 9 Oct). The
   *     page printed "no declared milestones" AND "split evenly across the
   *     milestones" on the same order. Whether stages exist is what the page
   *     already loaded (`milestones`), never the partner-written title.
   */
  const hasStages = milestones.length > 0;

  /* A tile per money position, coloured by meaning as in `Money.tsx`. */
  const TILE = {
    released: "card border-l-4 border-l-success p-4",
    on_its_way: "card border-l-4 border-l-input p-4",
    held: "money-held",
    returned: "money-returned",
  } as const;

  return (
    <div className="mx-auto max-w-2xl py-6">
      <PageHeader
        back={<BackLink href="/orders" label="Back to your payments" />}
        tone="calm"
        icon={Wallet}
        eyebrow="Your money"
        title={session.title}
        description={<>You paid <span className="amount">{rupees(order.amountPaise)}</span>. Here is where it is now, the same view your {terms.partnerLower} sees.</>}
      />

      <SectionPanel tone="brand" icon={Landmark} title="Where it is now">
        {/*
          "Still held" subtracts BOTH released and on-its-way, because money the
          provider is in the middle of sending is no longer sitting in escrow
          either. Counting on-its-way as released would overstate one and
          understate the other from a single mistake, which is what it did.
        */}
        <dl className={`grid gap-3 ${onItsWayPaise > 0 ? "sm:grid-cols-4" : "sm:grid-cols-3"}`}>
          <div className={TILE.released}>
            <dt className="eyebrow">Released</dt>
            <dd className="amount mt-1 text-lg font-bold">{rupees(releasedPaise)}</dd>
            <dd className="text-sm text-foreground">paid to your {terms.partnerLower}</dd>
          </div>
          {onItsWayPaise > 0 && (
            <div className={TILE.on_its_way}>
              <dt className="eyebrow">On its way</dt>
              <dd className="amount mt-1 text-lg font-bold">{rupees(onItsWayPaise)}</dd>
              <dd className="text-sm text-foreground">sending to your {terms.partnerLower}</dd>
            </div>
          )}
          <div className={TILE.held}>
            <dt className="eyebrow">Still held</dt>
            <dd className="amount mt-1 text-lg font-bold">
              {rupees(stillHeldPaise)}
            </dd>
            <dd className="text-sm text-foreground">not paid out yet</dd>
          </div>
          <div className={TILE.returned}>
            <dt className="eyebrow">Returned</dt>
            <dd className="amount mt-1 text-lg font-bold">{rupees(refundedPaise)}</dd>
            <dd className="text-sm text-foreground">back to you</dd>
          </div>
        </dl>

        {/*
          ⚠️  WHAT THIS ORDER ACTUALLY BOUGHT.

              The stage list below is the CLASS's, and a learner who bought
              only some parts (029/119) was shown every stage with a share of
              their money divided across all of them — including work they
              never paid for. `session_deliverables` and `session_chapters` are
              unlinked, so the honest fix is to state the scope rather than
              invent a mapping between them.
        */}
        {boughtChapters.length > 0 && (
          <p className="card mt-4 p-4 text-sm">
            You bought {boughtChapters.length} part{boughtChapters.length === 1 ? "" : "s"} of this
            class: <strong>{boughtChapters.map((c) => c.title).join(", ")}</strong>. The payment
            stages below cover the whole class. You paid for your parts only.
          </p>
        )}

        {/* The sentence that matters most on any money screen here. */}
        {/* Protection first. It said "— not by us, and not by your partner",
            which is accurate and makes the reader wonder who we are. */}
        {/* A solid white card in full ink: this was muted grey straight on the
            canvas, which made the most important sentence the faintest one. */}
        {/* "Stage by stage" only where the class HAS stages (outside review,
            cvt #4): it was said on a class with none, two lines above "This
            class has no payment stages". */}
        <p className="card mt-4 p-4 text-sm text-foreground">
          {/* 284: no custodian named — true under both business models. */}
          Your money is <strong>held</strong> until it is paid to your {terms.partnerLower}
          {hasStages
            ? <>, stage by stage, once each is delivered and you have had time to raise a problem.</>
            : <> after the class is delivered and you have had time to raise a problem.</>}
        </p>
      </SectionPanel>

      <SectionPanel tone="brand" icon={ListOrdered} title="Payment stages" className="mt-5">
      {hasStages && (
        <div className="mb-4">
          <Progress
            value={Math.round((releasedCount / rows.length) * 100)}
            aria-label={progressLabel}
          />
          <p className="mt-1 text-xs text-foreground">{progressLabel}</p>
        </div>
      )}

      {!hasStages ? (
        <p className="card p-4 text-sm text-foreground">
          This class has no payment stages, so the whole amount is released once
          it is delivered.
        </p>
      ) : (
        <ol className="space-y-3">
          {rows.map((r) => (
            <li key={r.tranche} className={`rounded-xl border p-4 text-foreground ${TONE[r.state]}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-bold">{r.label}</p>
                <span className={`${CHIP[r.state]} shrink-0`}>{LABEL[r.state]}</span>
              </div>

              <p className="mt-1 text-sm">{r.detail}</p>

              <p className="mt-2 text-sm">
                {/* The real figure where one exists; the split only where
                    nothing has been paid, and said to be approximate. */}
                {r.amountPaise !== null
                  ? `${rupees(r.amountPaise)} of your ${terms.partnerLower}'s share`
                  : `About ${rupees(perTranche)} of your ${terms.partnerLower}'s share`}
                {r.completedAt && (
                  <>
                    {" · delivered "}
                    {/* An instant, so through <SessionTime> in the class's
                        own zone (it was a bare toLocaleDateString). */}
                    <SessionTime utc={r.completedAt} canonicalTz={session.timezone} />
                  </>
                )}
              </p>

              {/* Offered exactly where the decision is being made, and only
                  where it is still possible. */}
              {r.state === "held" && (
                <Link
                  href={`/sessions/${order.sessionId}`}
                  className="mt-1 inline-flex min-h-11 items-center rounded text-sm font-semibold text-primary underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  This was not delivered — raise it
                </Link>
              )}
            </li>
          ))}
        </ol>
      )}

      {/* Only where there ARE stages — see `hasStages`. */}
      {hasStages && (
        <p className="mt-4 text-xs text-foreground">
          Split evenly across the payment stages your {terms.partnerLower} set. It is a share of
          what they are owed, not a price per stage.
        </p>
      )}
      </SectionPanel>

      <div className="mt-6 flex flex-wrap gap-3">
        <Link href="/orders" className="btn-ghost text-sm">All your payments</Link>
        <Link href={`/sessions/${order.sessionId}`} className="btn-ghost text-sm">The class</Link>
      </div>
    </div>
  );
}
