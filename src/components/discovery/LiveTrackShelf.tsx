"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import type { LiveTrackItem } from "@/lib/discovery/liveTrack";
import SessionTime from "@/components/common/SessionTime";
import DomainArtwork from "@/components/discovery/DomainArtwork";
import PartnerLine, { hasPartner } from "@/components/sessions/PartnerLine";
import PartsStrip from "@/components/sessions/PartsStrip";
import SeatFill from "@/components/sessions/SeatFill";
import { rupees } from "@/lib/format/money";

// The shared formatter, so the shelf and the cards print the same figure —
// this rounded to whole rupees, and ₹499.50 read as ₹500 on the shelf only.
function money(paise: number): string {
  if (paise === 0) return "Free";
  return rupees(paise);
}

/**
 * A phone card needs a clear answer about whether the class can run, not a
 * second dense visual system. The full seats/parts treatment remains at the
 * wider card size and on the class page.
 */
function compactClassState(item: LiveTrackItem): string {
  if (item.capacity <= 0) return item.meetsFloor ? "minimum reached" : "class is forming";

  const joined = `${item.enrolledCount} of ${item.capacity} joined`;
  if (item.meetsFloor) return `${joined} · minimum reached`;

  const stillNeeded = Math.max(0, item.floorLearners - item.enrolledCount);
  return stillNeeded > 0 ? `${joined} · ${stillNeeded} more needed` : joined;
}

export default function LiveTrackShelf({
  items,
  signedIn,
  compact = false,
  filter,
  subtitle,
}: {
  items: LiveTrackItem[];
  signedIn: boolean;
  compact?: boolean;
  /**
   * The PAGE's filter, when the page has one. Discover put "Filter this
   * page" and "Filter this Live Track" one above the other — two boxes that
   * both narrow what is on screen, which the 7 Oct visual review read as
   * a third kind of search. Given a filter, the shelf follows it and shows
   * no box of its own; where there is no page filter (home), it keeps one.
   */
  filter?: string;
  /**
   * Overrides the shelf's description when the page has narrowed it — after
   * a visitor chose a field (252) "a mix … across learning domains" was false.
   */
  subtitle?: string;
}) {
  const [query, setQuery] = useState("");
  const external = filter !== undefined;
  const visible = useMemo(() => {
    const needle = (external ? filter : query).trim().toLowerCase();
    if (!needle) return items;
    return items.filter((item) =>
      `${item.title} ${item.verticalLabel} ${item.mentorName ?? ""} ${item.mentorTitle ?? ""}`.toLowerCase().includes(needle)
    );
  }, [items, query, external, filter]);

  if (items.length === 0) return null;

  return (
    <section className={compact ? "" : "surface-section"} aria-labelledby="live-track-title">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Live Track</p>
          <h2 id="live-track-title" className="mt-1 text-xl font-bold">What is approaching next</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            {subtitle ?? (signedIn
              ? "Your field and interests first, then the best of the rest."
              : "A mix of upcoming classes across tracks.")}
          </p>
        </div>
        {!external && (
          <label className="min-w-[15rem] max-w-sm flex-1 sm:flex-none" htmlFor="live-track-filter">
            <span className="sr-only">Filter Live Track</span>
            <div className="relative">
              <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                id="live-track-filter"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                // White fill + the field edge: on the tinted section the bare
                // input read as a faint outline (owner, 9 Oct).
                className="input h-11 border-input bg-card pl-9 shadow-[var(--shadow-1)]"
                placeholder="Filter this Live Track"
              />
            </div>
          </label>
        )}
      </div>

      {visible.length === 0 ? (
        <div className="card mt-4 p-5 text-sm text-muted-foreground">
          {external ? "No Live Track card matches the filter above." : "No Live Track card matches that filter."}
        </div>
      ) : (
        <div className="scroll-shelf mt-4" role="list" aria-label="Live Track classes">
          {visible.map((item) => {
            /**
             * ⚠️  ALWAYS THE CLASS PAGE. IT USED TO SEND STRANGERS TO /login.
             *
             *     This read `signedIn ? /sessions/<id> : /login?next=…`, so
             *     every card in the shelf put a sign-in wall in front of an
             *     anonymous visitor — and the button said "Sign in to view".
             *
             *     **That was not true.** `sessions_public_read` (148, widened
             *     in 174) makes a public or unlisted class readable with no
             *     session at all; measured, anonymous gets `200`. So the
             *     shelf was gating content the database serves freely,
             *     telling people they had to sign in when they did not, and
             *     contradicting `SessionCard` on `/discover`, which links
             *     straight through for everyone.
             *
             *     A login wall on the first thing a stranger sees is the most
             *     expensive possible place to put one.
             */
            const destination = `/sessions/${item.id}`;
            // `userId` keeps one colour per person across every surface.
            const partner = { name: item.mentorName, verifiedTitle: item.mentorTitle, userId: item.mentorId, sealed: item.mentorSealed };
            // Its own prefix: `SessionCard` may render the same class lower
            // down the same page, and an id must not repeat.
            const partnerId = hasPartner(partner) ? `live-track-partner-${item.id}` : undefined;
            return (
              /*
                ⚠️  THE LIST ROLE IS ON A WRAPPER, NOT ON THE LINK. It sat on
                    the `<a>` itself, and a role on an element REPLACES its
                    own — every card in the shelf was announced as a list
                    item and not as a link, which ARIA in HTML also forbids
                    on `a[href]`. The wrapper takes the sizing and the snap.
              */
              <div key={item.id} role="listitem" className="flex min-w-[285px] max-w-[320px] snap-start">
              <Link
                href={destination}
                className="card-interactive group flex w-full flex-col overflow-hidden"
                aria-label={`${item.title}, ${item.verticalLabel}. Open class`}
                /* The label replaces the card's text as its name; without
                   this the partner would be silent to a screen reader. */
                aria-describedby={partnerId}
              >
                {/*
                  `rule`, not `compact`: these are cards, and each one
                  already prints its track in a chip immediately below.
                  The band was showing "BPSC" twice, 8px apart, on every
                  card in the shelf.
                */}
                <DomainArtwork verticalKey={item.verticalKey} verticalLabel={item.verticalLabel} category={item.domainCategory} rule />
                <div className="flex flex-1 flex-col p-4 sm:p-5">
                {/* The track as the quietest label on the card (the brief:
                    "the least useful thing on a card"), then the PERSON first,
                    as on `SessionCard`. The price moved to the foot. */}
                <p className="eyebrow">{item.verticalLabel}</p>
                {/*
                  ⚠️  THIS WAS `line-clamp-1` AND CUT THE CREDENTIAL IN HALF —
                      "Anita Qualifier · BPSC 2024 Mains…". The verified
                      title is the trust detail, so it now has its own line
                      and wraps. `PartnerLine` is what the class cards use.
                */}
                {partnerId && <PartnerLine partner={partner} id={partnerId} className="mt-2.5" />}
                <h3 className="mt-2 line-clamp-2 text-base font-bold leading-snug group-hover:text-primary">{item.title}</h3>
                {/*
                  ⚠️  `<SessionTime>`, NOT `toLocaleDateString` + "·". CLAUDE.md:
                      it is the only component that renders an instant — a bare
                      locale format resolves against the server during SSR and
                      the browser on hydration — and "11 Oct · 06:28 am" was the
                      one date in the product in its own format (8 Oct review).
                */}
                <p className="mt-1.5 text-sm font-semibold">
                  <SessionTime utc={item.scheduledAt} canonicalTz={item.timezone} />
                </p>
                <div className="mt-3 flex max-w-full flex-wrap gap-1.5">
                  {/* ONE reason, the strongest (the ranker orders them): two
                      chips of 11px muted text read as tags nobody asked for
                      (9 Oct review). Full-strength text on a solid chip. */}
                  {item.reasons.slice(0, 1).map((reason) => (
                    <span key={reason} className="chip max-w-full truncate">{reason}</span>
                  ))}
                </div>
                {/*
                  `mt-auto`: pinned to the foot of the card, so the bars line
                  up across a shelf whose cards differ in height.

                  The same `SeatFill` as `SessionCard`, which had a bar while
                  this card had "6/10 joined" in 12px grey. The item carries
                  its server-calculated floor state, so the desktop treatment
                  uses the same forming/ready rule as every class card.
                */}
                <div className="mt-auto pt-3">
                  {/* Phones keep the decision signal in one readable line;
                      the richer progress graphics stay intact from `sm` up. */}
                  <p className="text-xs font-semibold leading-relaxed text-muted-foreground sm:hidden">
                    {compactClassState(item)}
                  </p>
                  <div className="hidden sm:block">
                    {item.parts && <PartsStrip parts={item.parts} className="mb-2.5" />}
                    {/* The floor too, so the colour rule matches every class card. */}
                    <SeatFill enrolled={item.enrolledCount} capacity={item.capacity} floor={item.floorLearners} meetsFloor={item.meetsFloor} />
                  </div>
                  {/*
                    Same reasoning as `SessionCard`: the card is already one
                    link, so this is a quiet affordance rather than a solid
                    primary button repeated across the whole shelf. It also no
                    longer changes wording for signed-out visitors, because the
                    destination no longer changes for them.
                  */}
                  {/* Price beside the action, no arrow — as on `SessionCard`. */}
                  <div className="mt-3 flex items-center justify-between gap-3 border-t border-border/70 pt-3">
                    <span className="amount text-base font-bold">{money(item.pricePaise)}</span>
                    <span className="text-xs font-semibold text-muted-foreground transition group-hover:text-primary group-hover:underline group-focus-visible:text-primary">
                      View class
                    </span>
                  </div>
                </div>
                </div>
              </Link>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
