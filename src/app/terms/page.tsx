import LegalDocument from "@/components/legal/LegalDocument";
import { brand } from "@/config/brand";
import { legalContext } from "@/lib/legal/context";
import { DRAFT_NOTICE, termsSections } from "@/lib/legal/documents";

export const metadata = { title: "Terms of use" };
// The contract clause follows `enableSellerModel`, and switchable clauses
// follow their flags: read per request, never baked at build time.
export const dynamic = "force-dynamic";

/** 284. Public, signed out included — a visitor reads the terms before an account exists. */
export default async function TermsPage() {
  const ctx = await legalContext();
  return (
    <LegalDocument
      title="Terms of use"
      intro={`The rules for using ${brand.name}, booking a class and paying for one, in plain English.`}
      draftNotice={DRAFT_NOTICE}
      sections={termsSections(ctx)}
      model={ctx.model}
    />
  );
}
