import Link from "next/link";
import type { ContactLine } from "@/lib/legal/contact";

/**
 * 284. The contact page's body. Renders ONLY the lines it is given — the
 * page decides which are set (`contactLines`) — and always the Help route,
 * which needs no configuration and always works.
 */
export default function ContactDetails({ lines }: { lines: ContactLine[] }) {
  return (
    <div data-contact-details="">
      {lines.length > 0 && (
        <dl className="card grid gap-4 p-5">
          {lines.map((line) => (
            <div key={line.kind} data-contact-line={line.kind}>
              <dt className="text-sm font-semibold text-foreground">{line.label}</dt>
              <dd className="mt-1 text-sm text-foreground">
                {line.kind === "address" ? (
                  <span className="whitespace-pre-line">{line.value}</span>
                ) : (
                  <a href={line.href} className="font-semibold text-primary underline underline-offset-2">{line.value}</a>
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <p className="mt-5 text-sm text-foreground">
        <Link href="/support" className="font-semibold text-primary underline underline-offset-2" data-contact-help="">
          Write to us through Help
        </Link>
        {" "}— the quickest way to reach us about a class, a payment or your account.
      </p>
    </div>
  );
}
