import LegalDocument from "@/components/legal/LegalDocument";
import { legalContext } from "@/lib/legal/context";
import { DRAFT_NOTICE, refundPolicySections } from "@/lib/legal/documents";

export const metadata = { title: "Refund policy" };
// Who makes a refund follows `enableSellerModel`; tiers, disputes and store
// credit follow their own flags. Read per request.
export const dynamic = "force-dynamic";

/** 284. Public, signed out included — refund terms are read before paying. */
export default async function RefundPolicyPage() {
  const ctx = await legalContext();
  return (
    <LegalDocument
      title="Refund policy"
      intro="When you get money back for a class, how much, and where it goes."
      draftNotice={DRAFT_NOTICE}
      sections={refundPolicySections(ctx)}
      model={ctx.model}
    />
  );
}
