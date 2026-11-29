import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import Link from "next/link";
import { CircleAlert, CirclePause, HandCoins, ReceiptText, Wallet } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { rupees } from "@/lib/format/money";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { isEnabled } from "@/lib/config/flags";
import { indianFinancialYear } from "@/lib/format/financialYear";
import { PAYOUT_STATUS_LABEL, holdReasonSentence, payoutDay } from "../payouts/payoutCopy";

export const metadata = { title: "Earnings" };
export const dynamic = "force-dynamic";

/** 266: India's calendar, as the statement itself now reads it. */
function financialYearOf(d = new Date()): string {
  return indianFinancialYear(d);
}

/**
 * Phase C, Journey 2 — earnings, payouts, and the G2 annual statement.
 *
 * Three things the spec asks for and this renders:
 *
 *   · **Gross, platform fee, optional TDS, net.** Not one number. TDS is
 *     absent from the interface while its dedicated admin control is off,
 *     but historical deductions remain visible if any already exist.
 *   · **Failed payouts with their retry state, and `exhausted` ones
 *     surfaced rather than buried.** A payout that quietly stops being
 *     retried is money the mentor is still owed and nobody is chasing.
 *   · **The annual statement**, because the alternative is adding up
 *     payout emails at filing time.
 */
export default async function EarningsPage({
  searchParams,
}: {
  searchParams: Promise<{ fy?: string }>;
}) {
  const runtimeTerms = await getRuntimeTerms();
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">
          {guard.status === 401 ? "Sign in required" : `${runtimeTerms.partner} access needed`}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href="/mentor/verify" className="btn-primary mt-5 inline-flex">
          Apply to mentor
        </Link>
      </div>
    );
  }

  const { fy } = await searchParams;
  const year = fy ?? financialYearOf();
  const me = guard.identity.userId;

  const data = store();
  const payouts = await data.payments.myPayouts(me);
  const account = await data.payments.payoutAccount(me);
  const tdsEnabled = await isEnabled("enableTdsDeductions");

  // The statement RAISES if its total disagrees with the TDS ledger,
  // rather than rendering a number somebody might file a return on. That
  // is worth surfacing as an error, not swallowing.
  let statement = null;
  let statementError: string | null = null;
  try {
    statement = await data.finance.earningsStatement(me, year);
  } catch (e) {
    statementError =
      e instanceof Error ? e.message : "The statement could not be produced.";
  }

  // Hide TDS completely while the future control is off. Historical rows
  // are the one exception: once money was withheld, removing it from a past
  // statement would make the statement less truthful, not simpler.
  const showTds = tdsEnabled || Boolean(
    statement && (statement.tdsPaise > 0 || statement.payouts.some((p) => p.tdsPaise > 0))
  );

  const exhausted = payouts.filter((p) => p.exhausted);
  const failed = payouts.filter((p) => p.status === "failed" && !p.exhausted);

  return (
    <div className="mx-auto max-w-4xl py-3 sm:py-6">
      {/*
        ⚠️  CALM, AND STILL RESTRAINED (9 Oct). Money opens on the calm band —
            indigo tint with a solid edge — and the figures sit in WHITE cards
            inside tinted panels. Earnings stays on the RESTRAINED list
            (`probe:visual-liveness`, COLOUR_DECISIONS #21 and #38): no
            `card-interactive`, no `domain-*`, no `data-domain` anywhere on
            this page. Colour here is by meaning only; amounts stay in ink.
      */}
      <PageHeader
        tone="calm"
        icon={Wallet}
        eyebrow={<>{runtimeTerms.partner} payouts</>}
        title="Your earnings"
        description="What learners paid, every deduction, and what reached your account."
        actions={<span className="chip-brand-solid">FY {year}</span>}
      />

      {/* KYC blocks PAID sessions only. Saying which is the difference
          between an actionable warning and a vague one. */}
      {account?.kycStatus !== "verified" && (
        <SectionPanel
          tone="urgent"
          icon={CircleAlert}
          title={account ? "Your payout account is not verified yet" : "No payout account linked"}
          description={<>You can run <strong>free</strong> classes now. Paid ones cannot pay out until your payment provider clears your details{account?.kycNote ? ` — ${account.kycNote}` : ""}.</>}
        />
      )}

      {/* The reason is a CODE and is never printed: `holdReasonSentence`
          maps it (it used to read "on hold — open recovery case"). */}
      {account?.payoutsHeld && (
        <SectionPanel
          tone="urgent"
          icon={CirclePause}
          title="Payouts are on hold"
          description={<>{holdReasonSentence(account.holdReason)} Nothing is lost: what you have earned stays yours and is released when this is done.</>}
        />
      )}

      {/* ── The statement ──
          Leads with what reached them, large, on the success panel: the
          number a partner opens this page for (owner's outside review,
          9 Oct). The deduction chain sits under it so it still checks in
          one pass. */}
      <SectionPanel
        tone="success"
        icon={HandCoins}
        title={`Financial year ${year}`}
        actions={
          <div className="flex gap-2 text-sm">
            {[financialYearOf(), financialYearOf(new Date(Date.now() - 365 * 86_400_000))]
              .filter((v, i, a) => a.indexOf(v) === i)
              .map((v) => (
                <Link
                  key={v}
                  href={`/mentor/earnings?fy=${v}`}
                  // The other year is a live link in link ink, not a greyed one.
                  className={v === year
                    ? "inline-flex min-h-[2.75rem] items-center rounded-lg bg-card px-3 font-bold text-foreground underline underline-offset-4"
                    : "inline-flex min-h-[2.75rem] items-center rounded-lg px-3 font-semibold text-primary underline underline-offset-4 hover:no-underline"}
                >
                  {v}
                </Link>
              ))}
          </div>
        }
      >
        {statementError ? (
          <div className="card border-l-4 border-l-destructive p-4">
            <p className="font-bold text-destructive">This statement cannot be produced</p>
            <p className="mt-1 text-sm text-foreground">
              We could not check its totals, so we are showing nothing rather than
              a figure you might file a return on. Contact support and we will fix it.
            </p>
          </div>
        ) : statement ? (
          <>
            <div className="card p-5 sm:p-6">
              <p className="text-sm font-semibold text-foreground">Net to you this year</p>
              <p className="amount mt-1 text-4xl text-foreground sm:text-5xl">{rupees(statement.netPaise)}</p>
              <p className="mt-1 text-sm text-muted-foreground">After the platform fee{showTds ? " and TDS" : ""}.</p>
            </div>
            {/*
              ⚠️  SHOWN AS A SUM, NOT AS FOUR TILES.
                  Four equal boxes reading "Gross 450 · Platform fee 50 · TDS
                  0 · Net 450" invited exactly the reading it got from a
                  reviewer: that the arithmetic was broken. The numbers were
                  right and the LAYOUT was the lie — nothing said which
                  figures were deductions from which. Migration 194 makes
                  `gross − fee − TDS = net` true on the face of it; this
                  renders it so a partner can check it in one pass.
            */}
            <dl className="money-summary mt-3 overflow-hidden">
              <Row label="Learners paid" value={rupees(statement.grossPaise)} />
              <Row label="Platform fee" value={`− ${rupees(statement.platformFeePaise)}`} />
              {showTds && (
                <Row
                  label="TDS deducted"
                  value={`− ${rupees(statement.tdsPaise)}`}
                  note={statement.tdsPaise === 0 ? "no deduction in this period" : undefined}
                />
              )}
              <Row label="Net to you" value={rupees(statement.netPaise)} strong />
            </dl>

            {(statement.legalName || statement.gstin || (showTds && statement.tan)) && (
              // Spaced items, not a "·" run (9 Oct capture review).
              <p className="mt-3 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                <span>{statement.legalName ?? "Platform statement"}</span>
                {statement.gstin ? <span>GSTIN {statement.gstin}</span> : null}
                {showTds && statement.tan ? <span>TAN {statement.tan}</span> : null}
              </p>
            )}

            {statement.payouts.length > 0 && (
              <div className="card mt-4 divide-y divide-border">
                {statement.payouts.map((p) => (
                  <div key={p.payoutId} className="flex flex-wrap items-baseline justify-between gap-2 p-3 text-sm">
                    {/* The day in India time, never the ISO "2026-10-01". */}
                    <span className="flex min-w-0 flex-1 flex-wrap gap-x-3">
                      <span className="min-w-0 truncate">{p.sessionTitle ?? "A class"}</span>
                      <span className="text-muted-foreground">{payoutDay(p.paidAt)}</span>
                    </span>
                    <span className="flex flex-wrap gap-x-3 text-muted-foreground">
                      <span>{rupees(p.grossPaise)} gross</span>
                      {showTds && p.tdsPaise > 0 ? <span>{rupees(p.tdsPaise)} TDS</span> : null}
                    </span>
                    <span className="amount">{rupees(p.netPaise)}</span>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : null}
      </SectionPanel>

      {/* ── Payouts needing attention, surfaced not buried ── */}
      {(exhausted.length > 0 || failed.length > 0) && (
        <SectionPanel tone="urgent" icon={CircleAlert} title="Payouts needing attention">
          <div className="space-y-3">
            {/* White cards with a state-coloured edge and the state in words:
                an amount on a red or orange fill is a coloured money block
                (COLOUR_DECISIONS #38), and the word carries the state anyway. */}
            {exhausted.map((p) => (
              <div key={p.id} className="card border-l-4 border-l-destructive p-4">
                <p className="font-bold">
                  <span className="amount">{rupees(p.amountPaise)}</span>{" "}
                  <span className="text-destructive">— retries exhausted</span>
                </p>
                <p className="mt-1 text-sm">
                  {p.failureReason ?? "The payment provider refused it."} We have stopped
                  retrying. <strong>The money is still yours</strong>, and our team
                  will send it by hand.
                </p>
              </div>
            ))}
            {failed.map((p) => (
              <div key={p.id} className="card border-l-4 border-l-urgent p-4">
                <p className="font-bold">
                  <span className="amount">{rupees(p.amountPaise)}</span>{" "}
                  <span className="text-urgent">— will retry</span>
                </p>
                <p className="mt-1 text-sm">
                  {p.failureReason ?? "The last attempt did not go through."} Attempt{" "}
                  {p.attempts} of {p.maxAttempts}
                  {p.nextRetryAt ? `, next on ${payoutDay(p.nextRetryAt)}` : ""}. Check
                  your linked account details.
                </p>
              </div>
            ))}
          </div>
        </SectionPanel>
      )}

      <SectionPanel tone="brand" icon={ReceiptText} title="All payouts">
        {payouts.length === 0 ? (
          <p className="card p-4 text-sm text-foreground">
            Nothing yet. A payout is created after a class is delivered.
          </p>
        ) : (
          <div className="card divide-y divide-border">
            {/* "Payment 2", not "tranche 2": the schema's word, not theirs
                (check-user-facing-copy fences it). */}
            {payouts.map((p) => (
              <div key={p.id} className="flex flex-wrap items-baseline justify-between gap-2 p-3 text-sm">
                <span className="font-medium">{PAYOUT_STATUS_LABEL[p.status] ?? p.status}</span>
                <span className="text-muted-foreground">Payment {p.tranche}</span>
                <span className="amount">{rupees(p.netPaise)}</span>
              </div>
            ))}
          </div>
        )}
      </SectionPanel>
    </div>
  );
}

/**
 * One line of the statement. A row rather than a tile, because these four
 * numbers are a running deduction and tiles present them as peers — which
 * is how "Gross 450 / fee 50 / net 450" came to read as broken arithmetic.
 *
 * The total is set apart by weight, size and the rule above it, not by an
 * indigo fill: a filled money block is what the earnings page declines
 * (COLOUR_DECISIONS #38), and the result line of a sum reads as one anyway.
 */
function Row({
  label, value, note, strong,
}: { label: string; value: string; note?: string; strong?: boolean }) {
  return (
    <div className={`flex flex-wrap items-baseline justify-between gap-2 px-4 py-4 sm:px-5 ${strong ? "border-t-2 border-foreground" : "border-t border-border first:border-t-0"}`}>
      <dt className={strong ? "font-bold text-foreground" : "text-sm text-muted-foreground"}>
        {label}
        {note && <span className="ml-2 text-xs text-muted-foreground">{note}</span>}
      </dt>
      <dd className={strong ? "amount text-xl" : "price"}>
        {value}
      </dd>
    </div>
  );
}
