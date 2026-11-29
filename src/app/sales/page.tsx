import { notFound } from "next/navigation";
import { Contact, Scale } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { serviceStore } from "@/lib/db";
import { salesGate } from "@/lib/leadops/gate";
import { LEAD_PLATFORMS, TARGETABLE_PERSONAS, sourceCapability } from "@/lib/leadops/types";
import { SCORE_CAVEAT, SCORE_LABEL } from "@/lib/leadops/scoring";
import LeadBoard from "./LeadBoard";
import SalesLogin from "./SalesLogin";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Leads",
  // Real contact details behind a shared password. It should never be
  // in an index, whatever the gate says.
  robots: { index: false, follow: false },
};

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE LEAD BOARD — /sales, OUTSIDE THE PRODUCT ENTIRELY
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  THIS IS NOT AN ADMIN PAGE, AND NOT BY ACCIDENT.
 *
 *      LeadOps has no feature flag, no role and no admin scope. It does
 *      not appear in admin navigation and is not reachable from an
 *      admin screen. Its nine tables carry RLS with NO POLICY (217), so
 *      no product session of any kind — learner, partner, or an admin
 *      holding every scope — can read a lead. Reads go through
 *      `serviceStore()`, after the gate below.
 *
 *  ⚠️  UNCONFIGURED IS A 404, NOT AN EMPTY PAGE (RULE 7). With
 *      `SALES_LOGIN_*` unset the door does not exist. A 403 or a login
 *      form would confirm the route is there.
 *
 *  ⚠️  THE PAGE NAMES WHO IS SIGNED IN (218), AND THAT IS NOT DECORATION.
 *
 *      Every action from this console now writes the operator into
 *      `audit_log.actor_label`. A screen that records a name without
 *      showing it is how the wrong person acts under somebody else's
 *      session — the browser was left open, and nothing on the page said
 *      whose it was.
 *
 *  ⚠️  THE SCORE IS NEVER RENDERED WITH A PERCENT SIGN. The reference
 *      implementation showed `78%` under a heading of "Likelihood",
 *      which reads as "78% likely to buy" — a claim nothing in this
 *      product can support, because no lead has ever converted. It is a
 *      priority rank and it shows its arithmetic.
 */
export default async function SalesLeadsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const gate = await salesGate();
  if (!gate.ok && gate.reason === "unconfigured") notFound();
  if (!gate.ok) return <SalesLogin />;

  const sp = await searchParams;
  const one = (k: string): string | null => {
    const v = sp[k];
    return typeof v === "string" && v !== "" ? v : null;
  };
  const many = (k: string): string[] => {
    const v = sp[k];
    if (Array.isArray(v)) return v.filter((x): x is string => typeof x === "string");
    return typeof v === "string" && v !== "" ? [v] : [];
  };

  const platforms = many("platforms").filter((p) =>
    (LEAD_PLATFORMS as readonly string[]).includes(p)
  );

  /**
   * ⚠️  `serviceStore()`, NOT `store()`, AND IT IS LOAD-BEARING.
   *
   *     217 leaves the LeadOps tables with RLS enabled and no policy, so
   *     a request-scoped client reads zero rows however the caller
   *     signed in. The authorisation already happened, above, against a
   *     credential that is not a Supabase account — there is no session
   *     for RLS to scope to. This is exactly the case `serviceStore()`
   *     documents itself as existing for, and it is only safe because
   *     the gate is the line above it.
   */
  const data = serviceStore();
  const [board, { sources }] = await Promise.all([
    data.leadops.board({
      stage: one("stage"),
      persona: one("persona"),
      platforms: platforms.length ? platforms : null,
      query: one("q"),
      limit: 100,
    }),
    data.leadops.sources(),
  ]);

  const suppressedCount = board.counts.suppressed ?? 0;
  const enabledSources = sources.filter((s) => s.enabled);

  /**
   * ⚠️  ONLY SEARCHABLE SOURCES REACH THE SEARCH CONTROL.
   *
   *     Every enabled source used to be offered there, including the four
   *     that cannot be searched — the worker does `if (!connector)
   *     continue`, so ticking WhatsApp inbound and pressing the button
   *     produced a run reporting `success` and zero leads having searched
   *     nothing. The other two groups are still SHOWN, because they are
   *     real and working sources and hiding them would replace a
   *     misleading control with a misleading absence; they are shown as
   *     what they are rather than as things to tick.
   */
  const grouped = {
    search: enabledSources.filter((s) => sourceCapability(s.connector) === "search"),
    listening: enabledSources.filter((s) => sourceCapability(s.connector) === "listening"),
    imports: enabledSources.filter((s) => sourceCapability(s.connector) === "import"),
  };

  return (
    <div className="space-y-6 py-6">
      {/*
        No BackLink. There is nowhere to go back TO: /sales is not
        inside the admin shell and is not reachable from any product
        page, so a "back to admin" link would be the one thread tying
        the two together.
      */}
      {/*
        9 Oct: the brand band. The operator chip sits in the band's actions:
        every action here is recorded against this name, and a screen that
        writes a name into an audit log without showing it is how the wrong
        person acts under somebody else's session.
      */}
      <PageHeader
        tone="brand"
        icon={Contact}
        eyebrow="Sales"
        title="Leads"
        description="One merged list across every platform we may read. Two accounts become one row only when they share an email or phone."
        actions={
          <p className="chip bg-card" title="Every action from this console is recorded against this name.">
            Signed in as {gate.operator}
          </p>
        }
      />

      {/*
        Said on the screen, not only in a migration comment. The person
        working this list is the one who most needs to know that the
        number beside a name is a work order rather than a forecast — and
        that the sources are legally bounded, because the first thing
        somebody asks of a lead console is "can we also pull LinkedIn".
      */}
      <SectionPanel tone="brand" icon={Scale} title="Before you start">
        <div className="card space-y-3 p-4 text-sm">
          <p>
            <strong>{SCORE_LABEL} is a ranking aid, not a forecast.</strong>{" "}
            {SCORE_CAVEAT} Open any lead to see which signals produced its
            number.
          </p>
          <p className="text-muted-foreground">
            <strong className="text-foreground">Sources are limited on purpose.</strong>{" "}
            Authorised APIs, approved exports and signed webhooks only. Pages
            behind somebody else&rsquo;s login are not a source, and neither is
            an exported group chat — the people in it gave their number to the
            group, not to us.
          </p>
          {suppressedCount > 0 && (
            <p className="text-muted-foreground">
              <strong className="text-foreground">
                {suppressedCount} {suppressedCount === 1 ? "person has" : "people have"} asked
                not to be contacted.
              </strong>{" "}
              They score zero and nothing outbound can be logged against them.
            </p>
          )}
        </div>
      </SectionPanel>

      <LeadBoard
        board={board}
        sources={grouped.search.map((s) => ({
          id: s.id,
          label: s.label,
          platform: s.platform,
        }))}
        listening={grouped.listening.map((s) => ({ label: s.label, platform: s.platform }))}
        imports={grouped.imports.map((s) => ({ label: s.label, platform: s.platform }))}
        personas={TARGETABLE_PERSONAS}
        platforms={[...LEAD_PLATFORMS]}
        filters={{
          stage: one("stage"),
          persona: one("persona"),
          platforms,
          q: one("q"),
        }}
      />
    </div>
  );
}
