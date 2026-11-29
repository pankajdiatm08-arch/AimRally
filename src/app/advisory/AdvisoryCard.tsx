import Link from "next/link";
import type { AdvisoryRequest } from "@/lib/db";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";

const LABELS: Record<AdvisoryRequest["kind"], string> = {
  career_advisory: "Career advisory",
  portfolio_review: "Portfolio review",
  mock_interview: "Mock interview",
  onboarding_readiness: "Onboarding readiness",
};

/*
 * Status by meaning, as a coloured chip with the word in it (it was one grey
 * pill for every state): open is waiting on a partner, the brand tint;
 * accepted and scheduled are confirmed, solid green; completed is the solid
 * brand indigo; declined and cancelled are over, neutral. Exported so the
 * detail page says the same thing the same way.
 */
export const ADVISORY_STATUS_CHIP: Record<AdvisoryRequest["status"], string> = {
  open: "chip-brand",
  accepted: "chip-success",
  scheduled: "chip-success",
  completed: "chip-brand-solid",
  declined: "chip",
  cancelled: "chip",
};

export default async function AdvisoryCard({ request }: { request: AdvisoryRequest }) {
  const runtimeTerms = await getRuntimeTerms();
  return (
    /* A white card that sits on the page's tinted panel; its title is an h3
       under the panel's h2. */
    <article className="card flex flex-col p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="eyebrow">{LABELS[request.kind]}</p>
        <span className={`${ADVISORY_STATUS_CHIP[request.status] ?? "chip"} capitalize`}>{request.status.replaceAll("_", " ")}</span>
      </div>
      <h3 className="card-title mt-2 font-bold">
        <Link href={`/advisory/${request.id}`} className="rounded hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">{request.title}</Link>
      </h3>
      <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">{request.goal}</p>
      {/* Spaced items rather than one line joined by "·". */}
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-foreground">
        <span>{request.preferredPartnerName ? `${runtimeTerms.partner}: ${request.preferredPartnerName}` : `Open to verified ${runtimeTerms.partnersLower}`}</span>
        {request.joiningDate && (
          <span className="text-muted-foreground">Target {new Date(`${request.joiningDate}T00:00:00`).toLocaleDateString("en-IN")}</span>
        )}
      </p>
    </article>
  );
}
