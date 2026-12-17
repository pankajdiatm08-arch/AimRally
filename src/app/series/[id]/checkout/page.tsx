import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Repeat, ShoppingBag } from "lucide-react";
import SessionTime from "@/components/common/SessionTime";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { rupees } from "@/lib/format/money";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { remainingOccurrences } from "@/lib/sessions/service";
import SeriesCheckoutButton from "./SeriesCheckoutButton";

export const metadata = { title: "Series checkout" };
export const dynamic = "force-dynamic";

/**
 * Every outcome that is not the payment sheet — free, nothing left, paid in
 * full, payments not open — as the same calm money band (9 Oct): the h1
 * text of each is unchanged, the explanation is the band's description and
 * the one way forward is its action.
 */
function Outcome({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mx-auto max-w-lg py-6">
      <PageHeader tone="calm" icon={Repeat} eyebrow="Series checkout" title={title} description={children} actions={action} />
    </div>
  );
}

/**
 * I4 — buy every remaining class in a series in one action.
 *
 * ⚠️  N ORDERS BEHIND ONE SCREEN. There is no single combined order to show
 *     here — `startSeriesCheckout` creates one `create_payment_order` per
 *     remaining class, exactly as the single-class checkout does for one.
 *     The total below is their sum, and the guarantee is stated per class
 *     because that is what is actually true: a class that does not happen
 *     is refunded on its own, never the whole series at once.
 */
export default async function SeriesCheckoutPage({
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
        <p className="mt-2 text-sm text-muted-foreground">
          You need an account so your seats and any refund can be traced back to you.
        </p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  // Fails closed (rule 7): this page is reachable by URL even when the
  // link to it is hidden elsewhere, and it must refuse just as completely.
  if (!(await isEnabled("enableSeries"))) {
    /*
     * The copy says the classes can still be joined one at a time, so the
     * action goes to them (owner's spec A11): the next class still to run,
     * else the first. Discover has no series filter. A read failure is
     * navigation only, so it falls back to Discover rather than erroring.
     */
    const classes = await store().sessions.listBySeries(id).catch(() => []);
    const firstClass = remainingOccurrences(classes)[0] ?? classes[0] ?? null;
    return (
      <Outcome
        title="This cannot be bought as a whole series"
        action={firstClass
          ? <Link href={`/sessions/${firstClass.id}`} className="btn-primary">See the classes in this series</Link>
          : <Link href="/discover" className="btn-primary">Back to discover</Link>}
      >
        <strong>Nothing was charged.</strong> You can still join the classes one at a time.
      </Outcome>
    );
  }

  const data = store();
  const series = await data.community.seriesSummary(id);
  if (!series) notFound();

  const occurrences = await data.sessions.listBySeries(id);
  const remaining = remainingOccurrences(occurrences);
  const sample = occurrences[0] ?? null;

  /**
   * ⚠️  THIS PAGE OFFERED TO CHARGE FOR CLASSES THE LEARNER HAD ALREADY
   *     PAID FOR.
   *
   *     `remainingOccurrences` answers a SCHEDULING question — which classes
   *     have yet to run — and the total was `pricePaise × remaining.length`,
   *     so it never consulted what had been paid. Measured: with occurrence
   *     one captured at ₹1,299, returning here said
   *
   *         "2 of 2 classes remaining · Classes in this purchase 2 · Total ₹2,598"
   *
   *     for a series with ₹1,299 already in. It told the learner they owed
   *     double.
   *
   *     `SeriesCheckoutButton` was right all along — it receives
   *     `alreadyPaid` per order from `POST /api/series/[id]/checkout` and
   *     skips those — so the amount actually charged was correct. **The
   *     defect was entirely in what the page claimed**, which is the worse
   *     half: a learner who reads ₹2,598 and closes the tab is not
   *     reassured by a button that would have charged them ₹1,299.
   *
   *     Found by arranging the state the screenshot sweep photographs and
   *     reading the page, after an external review asked whether that shot
   *     genuinely proved a partial resume. It did not — and neither did the
   *     product.
   *
   * ⚠️  A CONFIRMED SEAT IS THE TEST, not an order row. `create_payment_order`
   *     makes one order per occurrence up front, so unpaid orders exist from
   *     the first visit; counting those would make every first visit look
   *     already-paid. The seat is what money buys.
   */
  const paidSeatIds = await data.sessions
    .myConfirmedSessionIds(identity.userId)
    .catch(() => new Set<string>());
  const payable = remaining.filter((s) => !paidSeatIds.has(s.id));
  const alreadyPaidCount = remaining.length - payable.length;

  const backToSeries = sample
    ? <Link href={`/sessions/${sample.id}`} className="btn-primary">Back to the series</Link>
    : undefined;

  if (series.pricePaise === 0) {
    return (
      <Outcome title="This series is free" action={backToSeries}>
        There is nothing to pay. Join classes individually from the series.
      </Outcome>
    );
  }

  if (remaining.length === 0) {
    return (
      <Outcome title="Nothing left to buy" action={backToSeries}>
        Every class in this series has already run, or none is currently scheduled.
      </Outcome>
    );
  }

  /*
   * ⚠️  PAID IN FULL IS A DIFFERENT SENTENCE FROM "already run". The branch
   *     above is about the timetable; this one is about the money, and
   *     collapsing them would tell somebody who has paid for everything that
   *     their classes are over.
   */
  if (payable.length === 0) {
    return (
      <Outcome title="You have paid for all of these" action={backToSeries}>
        All {remaining.length} remaining class{remaining.length === 1 ? "" : "es"} in
        this series are already yours. <strong>Nothing further is owed.</strong>
      </Outcome>
    );
  }

  // Fails closed: with payments off there is no way to reach the gateway.
  if (!(await isEnabled("enablePayments"))) {
    return (
      <Outcome
        title="This cannot be paid for right now"
        action={<Link href="/discover" className="btn-primary">Find a free class</Link>}
      >
        <strong>Nothing was charged.</strong> Free classes are open as usual.
      </Outcome>
    );
  }

  const totalPaise = series.pricePaise * payable.length;
  // The trust link only where /trust answers: with the trust centre off it is a 404.
  const trustEnabled = await isEnabled("enableTrustCentre");

  return (
    <div className="mx-auto max-w-lg py-6">
      <PageHeader
        tone="calm"
        icon={Repeat}
        eyebrow="Series checkout"
        title={series.title}
        description={<>{series.cadence.charAt(0).toUpperCase() + series.cadence.slice(1)} series, with {remaining.length} of {series.occurrences} classes still to run. You will complete one payment step per unpaid class.</>}
      />
      {/*
        ⚠️  "STILL TO RUN", NOT "REMAINING" (the band's description above) —
            the two are different numbers and that line read as the second
            while meaning the first.

            `remaining.length` counts classes in the series that have not
            been held. Directly beneath it, the notice says "1 of these 2
            classes is already paid for", and the total charges for 1. So
            the page said "2 of 2 classes remaining" above "you are paying
            for 1", which reads as a discount the learner has to work out —
            or worse, as a mistake in their favour they should not trust.

            The word was the whole problem: nothing here was miscalculated.
      */}
      {/*
        Said before any figure, so the smaller total below is explained
        rather than looking like a discount somebody has to work out. The
        leaf money box: this is money the learner has already put in.
      */}
      {alreadyPaidCount > 0 && (
        <p className="money-returned mb-5 p-3 text-sm text-foreground" role="status">
          {/* The verb agrees with the PAID count, which is the subject. */}
          <strong>{alreadyPaidCount} of these {remaining.length} classes {alreadyPaidCount === 1 ? "is" : "are"} already paid for.</strong>{" "}
          {/*
            ⚠️  "nothing is charged twice" EARNS ITS FOUR WORDS. I cut it
                while compressing this screen and the READY contract for
                shot 45 caught it on all seven device profiles. The contract
                is right: a series resume is the exact screen where a
                learner who was once double-charged looks for the denial,
                and "charged only for" implies it where this states it.
                The compression that mattered was two green panels becoming
                one line — not trimming the reassurance itself.
          */}
          You are charged only for the {payable.length}{" "}
          {payable.length === 1 ? "class" : "classes"} still owed — nothing is
          charged twice.
        </p>
      )}

      {/* ⚠️  The panel title must never contain "Classes in this purchase" or
              "Total": two probes and a screenshot contract read those words
              followed directly by their figures. */}
      <SectionPanel tone="brand" icon={ShoppingBag} title="What you are paying for">
      <div className="card p-5">
        <dl className="space-y-2 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Per class</dt>
            <dd className="amount">{rupees(series.pricePaise)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Classes in this purchase</dt>
            <dd className="font-bold tabular-nums">{payable.length}</dd>
          </div>
          <div className="flex items-baseline justify-between border-t border-border pt-2">
            <dt className="font-semibold">Total</dt>
            <dd className="amount text-lg font-bold">{rupees(totalPaise)}</dd>
          </div>
        </dl>

        <ul className="mt-4 space-y-1 border-t border-border pt-4 text-xs text-muted-foreground">
          {/* The dates being bought, not every date in the series. */}
          {payable.map((s) => (
            <li key={s.id}>
              <SessionTime utc={s.scheduledAt} canonicalTz={s.timezone} />
            </li>
          ))}
        </ul>
      </div>

      <SeriesCheckoutButton seriesId={id} amountLabel={rupees(totalPaise)} count={payable.length} />

      {/*
        ⚠️  ONE LINE, NOT TWO GREEN BOXES AND A FOOTNOTE.

            This screen used to carry the already-paid banner, a second
            panel of the same colour and weight for the refund promise, and
            a three-clause footnote under the button. On a phone the policy
            text outweighed the numbers, and the two green panels competed
            for the same attention — so neither read as more important.

            Worse, one fact was stated twice in different words: the panel's
            "each class in this purchase is its own order" and the
            footnote's "you will be asked to confirm each one" describe the
            same mechanism.

            What survives is what changes behaviour. **Confirming each class
            separately** is first because somebody who is not told will see
            the second prompt as a failed payment and retry it. The refund
            promise stays because "what if it does not run" is the question
            this product has to answer at the moment of payment. How the
            money is held is true, reassuring and NOT urgent — it belongs
            behind the trust link that already exists, not in front of the
            button.
      */}
      <p className="mt-3 text-center text-xs text-foreground">
        One click starts payment for the listed classes, but each class is a
        separate order and payment step. If a class does not run, that class
        is refunded in full; simply missing a delivered class is not a
        non-delivery refund.
        {trustEnabled && (
          <>
            {" "}
            <Link href="/trust" className="rounded font-semibold text-primary underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">How payment works</Link>
          </>
        )}
      </p>
      </SectionPanel>
    </div>
  );
}
