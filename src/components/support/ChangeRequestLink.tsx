import Link from "next/link";
import { LifeBuoy } from "lucide-react";
import { changeRequestHref, type ChangeRequestKind } from "@/lib/support/changeRequest";

/**
 * 259 — "Need to change something you can't edit here?" for the OWNER of a
 * class or pool. The caller decides who sees it (its partner / its creator)
 * and checks `enableChangeRequestLink`; this only renders the way out. It
 * goes to the existing support form, pre-filled — see `changeRequest.ts` for
 * why this is not an admin edit queue.
 */
export default function ChangeRequestLink({ kind, id, className = "" }: { kind: ChangeRequestKind; id: string; className?: string }) {
  return (
    <aside className={`card flex flex-wrap items-center gap-3 p-4 ${className}`} data-change-request="">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent text-accent-foreground" aria-hidden>
        <LifeBuoy className="h-5 w-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Need to change something you can&rsquo;t edit here?</p>
        <p className="text-sm text-muted-foreground">
          Ask our team. The form arrives filled in with this {kind === "class" ? "class" : "learning pool"}, so you only say what to change and why.
        </p>
      </div>
      <Link href={changeRequestHref(kind, id)} className="btn-ghost btn-sm">Ask for a change</Link>
    </aside>
  );
}
