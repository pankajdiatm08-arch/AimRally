import Link from "next/link";
import { notFound } from "next/navigation";
import { isEnabled } from "@/lib/config/flags";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import { brand } from "@/config/brand";
import { sharedPaymentPromise } from "@/lib/legal/businessModelCopy";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { BadgeCheck, Banknote, Briefcase, Database, Eye, FileCheck2, Landmark, LockKeyhole, RefreshCcw, Scale, ShieldCheck } from "lucide-react";

// Flags are read below and toggle at runtime, so this route must never be
// statically rendered — a baked-in flag value would ignore the admin console.
export const dynamic = "force-dynamic";

export const metadata = { title: "Trust centre" };


/*
 * 9 Oct: the landing page's trust-panel pattern, because this is a "do not
 * decorate" surface (COLOUR_DECISIONS #21) and `probe:visual-liveness` holds
 * it to zero domain treatment. White cards, a SOLID meaning-coloured left
 * edge and a filled icon chip: green where the promise is a proof (a
 * reviewed credential, recorded attendance), brand where it is a protection.
 * Full class strings so Tailwind keeps them.
 *
 * 9 Oct colour pass: a LEAF band (these are protections), and the cards now
 * sit on panels grouped by that same meaning — proofs on a success panel,
 * protections on a brand panel — instead of loose on the grey canvas. Still
 * never `card-interactive`, `domain-*` or `data-domain`.
 */
const TONE = {
  proof: { edge: "border-l-success", chip: "bg-success text-success-foreground" },
  protection: { edge: "border-l-primary", chip: "bg-primary text-primary-foreground" },
} as const;

type TrustPromise = { icon: typeof BadgeCheck; tone: (typeof TONE)[keyof typeof TONE]; title: string; body: string };

function PromiseCard({ icon: Icon, tone, title, body }: TrustPromise) {
  return (
    <article className={`card border-l-4 bg-card p-5 ${tone.edge}`}>
      <span className={`grid h-11 w-11 place-items-center rounded-xl ${tone.chip}`} aria-hidden>
        <Icon className="h-5 w-5" />
      </span>
      <h3 className="mt-3 font-bold">{title}</h3>
      <p className="mt-2 text-sm text-muted-foreground">{body}</p>
    </article>
  );
}

export default async function TrustPage() {
  const terms=await getRuntimeTerms();
  /* Copy pass, 9 Oct: each body says what the rule means for the reader.
     Gone: "holds the active role", "the ordinary withdrawal tier", "signed
     access", "ranking reasons" — our vocabulary, not theirs. */
  const proofs: TrustPromise[] = [
    { icon: BadgeCheck, tone: TONE.proof, title: `See what a ${terms.partnerLower} shares`, body: `A profile can show the person's experience and shared evidence, so you can review the context before booking. Labels make clear what has been reviewed and what remains external.` },
    { icon: FileCheck2, tone: TONE.proof, title: "Certificates require attendance", body: "A certificate comes from recorded attendance, never just from enrolling or paying." },
  ];
  const protections: TrustPromise[] = [
    // "integer paise internally" was our engineering detail on a page meant
    // to build confidence. What a learner needs is that the number is exact
    // and only ever moves in their favour.
    { icon: Banknote, tone: TONE.protection, title: "Price shown before commitment", body: `The ${terms.learnerLower} sees the exact full amount before paying. A bigger group can only bring it down.` },
    { icon: RefreshCcw, tone: TONE.protection, title: "Non-delivery means a full refund", body: `If the ${terms.sessionLower} does not happen, the payment is returned in full, whatever the usual withdrawal rules say.` },
    { icon: LockKeyhole, tone: TONE.protection, title: "Private-by-default learning", body: `${terms.learner} interests are not public, and recordings open only through short-lived private links.` },
    { icon: Eye, tone: TONE.protection, title: "Rules and recommendations are explainable", body: "Search results say why they rank where they do, and suggestions stay inside your field." },
  ];
  const [trustEnabled, advisoryEnabled] = await Promise.all([
    isEnabled("enableTrustCentre"), isEnabled("enableCareerAdvisory"),
  ]);
  if (!trustEnabled) notFound();
  return (
    <div className="py-4">
      {/* A flat leaf band, never the emerald-to-indigo gradient it once was:
          trust is said in words and solid cards, not decoration. */}
      <PageHeader
        tone="success"
        icon={ShieldCheck}
        eyebrow="Plain-language operating rules"
        title="Trust should be visible before a learner pays or shares information."
        description="Who may teach, how money and refunds work, what a certificate proves, and what we never expose."
      />

      <SectionPanel tone="success" icon={BadgeCheck} title="What is proven">
        <div className="grid gap-4 sm:grid-cols-2">
          {proofs.map((p) => <PromiseCard key={p.title} {...p} />)}
        </div>
      </SectionPanel>

      <SectionPanel tone="brand" icon={ShieldCheck} title="How you are protected">
        <div className="grid gap-4 sm:grid-cols-2">
          {protections.map((p) => <PromiseCard key={p.title} {...p} />)}
        </div>
      </SectionPanel>

      <SectionPanel tone="brand" icon={Scale} title="Who holds what">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="card border-l-4 border-l-primary bg-card p-6">
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden><Database className="h-5 w-5" /></span>
            <h3 className="mt-3 font-bold">What the platform owns</h3>
            <p className="mt-2 text-sm text-muted-foreground">Seats, attendance, refund entitlement, certificates and support history are kept in our own records.</p>
          </div>
          <div className="card border-l-4 border-l-primary bg-card p-6">
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden><Landmark className="h-5 w-5" /></span>
            <h3 className="mt-3 font-bold">How payment works</h3>
            {/*
              ⚠️  284: TRUE UNDER BOTH BUSINESS MODELS. This said "A licensed
                  payment provider takes, holds and settles payments … The
                  platform does not operate a user wallet." The first half is
                  false once the platform is the seller (`enableSellerModel`),
                  and the wallet line stops being true the day the store-credit
                  rail is switched on. Who sells the class is in the Terms,
                  which render from the setting.
            */}
            <p className="mt-2 text-sm text-muted-foreground">
              {sharedPaymentPromise({ brandName: brand.name, partnerLower: terms.partnerLower })}{" "}
              Our payment partner processes the payment, sends refunds back to the way you paid, and sets up payout accounts.{" "}
              <Link href="/terms" className="font-semibold text-primary underline underline-offset-2">Terms</Link>{" "}·{" "}
              <Link href="/refund-policy" className="font-semibold text-primary underline underline-offset-2">Refund policy</Link>
            </p>
          </div>
        </div>
      </SectionPanel>

      <SectionPanel tone="brand" icon={Briefcase} title="Career and pre-joining advisory">
        <div className="card border-l-4 border-l-primary bg-card p-6">
          <p className="text-sm text-muted-foreground">Advisory covers transferable skills, public role information and work the learner owns. Employer or client documents, source code, credentials, customer data and unreleased plans stay out of it. Automated checks help, but each participant stays responsible.</p>
          {advisoryEnabled ? <Link href="/advisory/new" className="btn-ghost mt-4 inline-flex">Read the advisory framing</Link> : <p className="mt-3 text-sm font-medium text-foreground">Advisory is not open yet.</p>}
        </div>
      </SectionPanel>

      <nav className="mt-6 flex flex-wrap gap-3"><Link href="/settings/privacy" className="btn-ghost">Privacy and data rights</Link><Link href="/support" className="btn-ghost">Ask support</Link><Link href="/discover" className="btn-primary">Explore learning</Link></nav>
    </div>
  );
}
