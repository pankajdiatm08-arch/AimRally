import Link from "next/link";
import type { LegalSection } from "@/lib/legal/documents";

/**
 * 284. One layout for the Terms and the Refund policy. The draft notice is
 * the first thing on the page, in full ink, and is not optional: it is
 * passed in, so a page cannot render a document without one.
 */
export default function LegalDocument({
  title, intro, draftNotice, sections, model,
}: {
  title: string;
  intro: string;
  draftNotice: string;
  sections: LegalSection[];
  model: string;
}) {
  return (
    <article className="mx-auto max-w-2xl py-6" data-legal-document="" data-business-model={model}>
      <p className="notice-warning text-sm font-semibold text-foreground" data-legal-draft="">{draftNotice}</p>
      <h1 className="mt-5 text-2xl font-bold text-foreground">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{intro}</p>
      {sections.map((s) => (
        <section key={s.heading} className="mt-6">
          <h2 className="text-lg font-semibold text-foreground">{s.heading}</h2>
          {s.paragraphs.map((p) => (
            <p key={p} className="mt-2 text-sm leading-relaxed text-foreground">{p}</p>
          ))}
        </section>
      ))}
      <p className="mt-8 text-sm text-muted-foreground">
        <Link href="/terms" className="font-semibold text-primary underline underline-offset-2">Terms of use</Link>
        {" · "}
        <Link href="/refund-policy" className="font-semibold text-primary underline underline-offset-2">Refund policy</Link>
        {" · "}
        <Link href="/privacy" className="font-semibold text-primary underline underline-offset-2">Privacy</Link>
        {" · "}
        <Link href="/contact" className="font-semibold text-primary underline underline-offset-2">Contact us</Link>
      </p>
    </article>
  );
}
