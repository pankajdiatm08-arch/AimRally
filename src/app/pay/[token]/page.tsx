import Link from "next/link";
import { HandCoins, Link2Off } from "lucide-react";
import SessionTime from "@/components/common/SessionTime";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { rupees } from "@/lib/format/money";
import { getIdentity } from "@/lib/auth/guards";
import { previewPaymentRequest } from "@/lib/payments/seats";
import PayForClient from "./PayForClient";

export const metadata = { title: "Pay for a seat" };
export const dynamic = "force-dynamic";

/**
 * Phase C, Journey 1 — someone else pays.
 *
 * A learner who cannot pay online sends this link to a parent, a sibling
 * or a friend. The token IS the capability: there is no way to look a
 * request up by session or by learner, so guessing a session id reveals
 * nothing about who is trying to pay for it.
 *
 * ⚠️  What this page shows about the learner is deliberately thin — their
 *     display name and nothing else. No email, no phone, and nothing about
 *     anyone else on the session. It is the only screen in the product
 *     that shows one person's details to another on the strength of a URL.
 */
export default async function PayForSeatPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const identity = await getIdentity();

  let preview;
  try {
    preview = await previewPaymentRequest(token);
  } catch {
    // Expired, cancelled, already paid and never-existed all land here with
    // the same wording — the token is a secret, and distinguishing them
    // turns this page into an oracle for valid tokens.
    return (
      <div className="mx-auto max-w-lg py-6">
        <PageHeader
          tone="calm"
          icon={Link2Off}
          title="This link is not usable"
          description="It may have expired, been cancelled, or already been paid. Ask for a fresh one."
          actions={<Link href="/discover" className="btn-ghost">Browse classes</Link>}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg py-6">
      <PageHeader
        tone="calm"
        icon={HandCoins}
        eyebrow="A seat needs paying for"
        title={<>{preview.learnerName} asked you to pay for their seat</>}
      />

      {/* The class and the payment on one brand panel, so the white card
          is never straight on the grey canvas. Money inside stays ink. */}
      <SectionPanel tone="brand">
      <div className="card p-5">
        <h2 className="font-bold leading-snug">{preview.title}</h2>
        <div className="mt-2">
          <SessionTime utc={preview.scheduledAt} canonicalTz={preview.timezone} />
        </div>

        {preview.note && (
          <blockquote className="mt-4 border-l-2 border-primary pl-3 text-sm italic text-foreground">
            “{preview.note}”
          </blockquote>
        )}

        <dl className="mt-4 space-y-2 border-t border-border pt-4 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Amount</dt>
            <dd className="amount text-base font-bold">{rupees(preview.pricePaise)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Length</dt>
            <dd>{preview.durationMinutes} minutes</dd>
          </div>
        </dl>
      </div>

      <PayForClient
        token={token}
        amountLabel={rupees(preview.pricePaise)}
        learnerName={preview.learnerName}
        signedIn={!!identity}
      />
      </SectionPanel>
    </div>
  );
}
