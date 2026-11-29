import Link from "next/link";
import { notFound } from "next/navigation";
import { FileText } from "lucide-react";
import BackLink from "@/components/common/BackLink";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { rupees } from "@/lib/format/money";
import { brand } from "@/config/brand";
import { getIdentity } from "@/lib/auth/guards";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import { getBusinessModel } from "@/lib/config/flags";
import { invoiceSupplierLine } from "@/lib/legal/businessModelCopy";
import { store } from "@/lib/db";
import PrintButton from "./PrintButton";

export const metadata = { title: "Invoice" };
export const dynamic = "force-dynamic";

/**
 * Phase C, Journey 1 — the invoice, and any credit note against it.
 *
 * Printable rather than a generated PDF. A print stylesheet gives a real
 * document in every browser with no renderer to keep alive, and "Save as
 * PDF" is one step in the same dialog. Generating one server-side would
 * add a binary dependency to serve a page the browser can already produce.
 *
 * ⚠️  A credit note sits UNDER its original invoice and never replaces it.
 *     An invoice, once issued, is immutable — the tax series depends on it
 *     and gaplessness is a legal requirement, not a preference.
 */
export default async function InvoicePage({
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

  // Not 403 — a 403 confirms the order exists. Someone else's invoice
  // should be indistinguishable from one that was never issued.
  if (!order || order.learnerId !== identity.userId) notFound();

  // ⚠️  `payments.invoice()` takes an INVOICE id, not an order id. Passing
  //     the order id here compiled fine and returned null for every order
  //     that had one — "No invoice yet" on an invoice that existed. Found
  //     by smoke-testing against seeded data, not by the type checker.
  const invoices = await data.payments.myInvoices(identity.userId);
  const invoice = invoices.find((i) => i.orderId === id) ?? null;
  if (!invoice) {
    return (
      <div className="mx-auto max-w-2xl py-6">
        <PageHeader
          back={<BackLink href="/orders" label="Back to your payments" />}
          tone="calm"
          icon={FileText}
          eyebrow="Payments"
          title="No invoice yet"
          description="Your invoice appears once the payment settles. Nothing is missing."
          actions={<Link href="/orders" className="btn-primary">Your payments</Link>}
        />
      </div>
    );
  }

  const session = order.sessionId ? await data.sessions.summary(order.sessionId) : null;
  const refunds = await data.payments.refundsFor(order.id);
  const taxed = invoice.taxAmountPaise !== null && invoice.taxRateBps !== null;
  const runtimeTerms = await getRuntimeTerms();

  return (
    <div className="mx-auto max-w-2xl py-6">
      {/*
        ⚠️  THE PAGE HAD NO <h1> (owner's outside review, 9 Oct). The band
            carries it now, and the whole band — back link included — is
            `print:hidden`, so the printed document is still just the
            invoice: the document names itself in its own header below.
      */}
      <div className="print:hidden">
        <PageHeader
          back={<BackLink href="/orders" label="Back to your payments" />}
          tone="calm"
          icon={FileText}
          eyebrow="Payments"
          title={`Invoice ${invoice.invoiceNumber}`}
          description="Your copy to keep, or save as a PDF."
          actions={<PrintButton />}
        />
      </div>

      {/* The document sits on a brand panel on screen; in print the panel
          drops away and only the white invoice remains. */}
      <SectionPanel tone="brand" className="print:border-0 print:bg-transparent print:p-0">
      <article className="card p-8">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
          <div>
            <p className="text-lg font-bold">{brand.name}</p>
            {invoice.gstin && <p className="mt-1 text-xs text-muted-foreground">GSTIN {invoice.gstin}</p>}
          </div>
          <div className="text-right">
            {/*
              ⚠️  "TAX INVOICE" ONLY WHEN THERE IS TAX ON IT.
                  This heading was unconditional, so an invoice carrying no
                  GST line still announced itself as a tax invoice. Under
                  Indian GST a tax invoice is a specific document issued by a
                  registered supplier charging tax; calling a plain receipt
                  one is a claim about our registration that the document
                  itself then fails to support — there is no GSTIN and no tax
                  row beneath it.
                  `taxed` is the same condition the GST line uses, so the
                  title and the body can no longer disagree. A historical
                  invoice issued while GST was on still reads "Tax invoice",
                  which is correct: invoices are immutable (see the note at
                  the top of this file) and must keep saying what they were.
            */}
            <p className="eyebrow">{taxed ? "Tax invoice" : "Invoice"}</p>
            <p className="font-bold">{invoice.invoiceNumber}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {new Date(invoice.issuedAt).toLocaleDateString("en-IN", {
                day: "numeric", month: "long", year: "numeric",
              })}
            </p>
          </div>
        </header>

        <table className="mt-5 w-full text-sm">
          <caption className="sr-only">Invoice line items</caption>
          <thead>
            <tr className="border-b border-border text-left">
              <th scope="col" className="pb-2 font-semibold">Description</th>
              <th scope="col" className="pb-2 text-right font-semibold">Amount</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="py-3">
                {session ? session.title : `Group learning class`}
                {invoice.sacCode && (
                  <span className="block text-xs text-muted-foreground">SAC {invoice.sacCode}</span>
                )}
              </td>
              <td className="whitespace-nowrap py-3 text-right tabular-nums">
                {rupees(invoice.taxableValuePaise ?? invoice.amountPaise)}
              </td>
            </tr>

            {taxed && (
              <tr>
                <td className="py-1 text-muted-foreground">
                  GST @ {(invoice.taxRateBps as number) / 100}%
                </td>
                <td className="whitespace-nowrap py-1 text-right tabular-nums">{rupees(invoice.taxAmountPaise as number)}</td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr className="border-t border-border">
              <th scope="row" className="pt-3 text-left font-bold">Total paid</th>
              <td className="amount pt-3 text-right text-base font-bold">{rupees(invoice.amountPaise)}</td>
            </tr>
          </tfoot>
        </table>

        {/* Rule 10, said plainly on the document a learner keeps — in full
            ink, not muted grey: it is the compliance sentence. */}
        <p className="money-held mt-5 p-3 text-xs text-foreground">
          {/*
            ⚠️  284: THE SELLER IS THE ONE THIS INVOICE WAS ISSUED UNDER, NOT
                THE LIVE SWITCH. `business_model` is stamped by Postgres at
                issue; reading `getBusinessModel()` here instead would
                rewrite every past invoice the day the model is switched.
                The live value is only a fallback for a mock row that
                predates the stamp.

                ONE STRING, from invoiceSupplierLine. This used to be two JSX
                pieces joined by `{" "}`, and without it rendered
                "…payment aggregator.LearnRelay does not hold learner funds."
                on a document a learner may forward to a tax adviser.
          */}
          {invoiceSupplierLine(invoice.businessModel ?? (await getBusinessModel()), {
            brandName: brand.name, partnerLower: runtimeTerms.partnerLower,
          })}
        </p>

        {/* Money that came back to the learner: the leaf "returned" box. */}
        {refunds.length > 0 && (
          <section className="money-returned mt-6">
            <h2 className="font-bold">Credit notes against this invoice</h2>
            <ul className="mt-2 space-y-1 text-sm">
              {refunds.map((r) => (
                <li key={r.id} className="flex justify-between gap-4">
                  <span className="text-foreground">{r.reason}</span>
                  <span className="amount">−{rupees(r.amountPaise)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-foreground">
              A credit note corrects this invoice. The invoice itself is not
              reissued or renumbered.
            </p>
          </section>
        )}
      </article>
      </SectionPanel>
    </div>
  );
}
