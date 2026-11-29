import Link from "next/link";
import { CalendarDays, MapPin, Users } from "lucide-react";
import SessionTime from "@/components/common/SessionTime";
import type { OfflineConsultingRequest } from "@/lib/db";
import { rupees } from "@/lib/format/money";

/*
 * Status by meaning, on tokens, keeping each colour it had (it was sky /
 * slate / indigo palette classes): open is waiting on a partner, the brand
 * tint; accepted is confirmed, solid green; declined stays neutral;
 * cancelled stays red; completed is the solid brand indigo. The word is
 * always printed too, never colour alone. Exported so the detail page
 * states the same status the same way.
 */
export const STATUS_CHIP: Record<OfflineConsultingRequest["status"], string> = {
  open: "chip-brand",
  accepted: "chip-success",
  declined: "chip",
  cancelled: "chip border-destructive/30 bg-destructive/10 text-destructive",
  completed: "chip-brand-solid",
};

export default function OfflineConsultingCard({ item }: { item: OfflineConsultingRequest }) {
  return (
    <article className="card flex flex-col overflow-hidden">
      <div className="flex-1 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="eyebrow">In-person learning request</p>
          <span className={`${STATUS_CHIP[item.status] ?? STATUS_CHIP.open} capitalize`}>{item.status}</span>
        </div>
        {/* An h3 under the list panel's h2. */}
        <h3 className="card-title mt-2 text-lg font-bold">{item.title}</h3>
        <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-muted-foreground">{item.outcome}</p>
        {/* Time first, then the spaced metadata, as on the class cards. */}
        <dl className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <div className="flex basis-full items-start gap-2">
            <CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
            <div><dt className="sr-only">Date</dt><dd><SessionTime utc={item.startsAt} canonicalTz={item.timezone} /></dd></div>
          </div>
          <div className="flex items-start gap-2">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
            <div><dt className="sr-only">Location</dt><dd>{item.cityLabel}{item.areaLabel ? `, ${item.areaLabel}` : ""}</dd></div>
          </div>
          <div className="flex items-start gap-2">
            <Users className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
            <div><dt className="sr-only">Capacity</dt><dd>Up to {item.capacity} learner{item.capacity === 1 ? "" : "s"}</dd></div>
          </div>
        </dl>
      </div>
      {/* Price beside the action, as on the class and pool cards. Money stays
          calm but coloured (9 Oct): a light indigo strip, the figure in ink.
          No arrow — the words say what the link does. */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-primary/15 bg-accent px-5 py-3">
        <p className="text-sm">
          <span className="sr-only">Quoted total </span>
          <span className="amount text-base">{rupees(item.costs.totalPaise)}</span>
          <span className="text-xs text-foreground" aria-hidden> quoted</span>
        </p>
        <Link
          href={`/offline-consulting/${item.id}`}
          className="inline-flex min-h-11 items-center rounded-md text-sm font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          Review details and cost plan
        </Link>
      </div>
    </article>
  );
}
