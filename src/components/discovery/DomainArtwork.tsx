import {
  BookOpenCheck,
  Briefcase,
  ClipboardCheck,
  Code2,
  Dumbbell,
  FlaskConical,
  GraduationCap,
  Landmark,
  Ruler,
  Scale,
  Stethoscope,
  Wrench,
  type LucideIcon,
} from "lucide-react";

export type DomainFamily = "exam" | "tech" | "wellness" | "vocational" | "career" | "research" | "general";

export function inferDomainFamily(input: { key?: string | null; label?: string | null; category?: string | null }): DomainFamily {
  const category = input.category?.toLowerCase();
  if (category === "exam" || category === "tech" || category === "wellness" || category === "vocational"
      || category === "career" || category === "research") {
    return category;
  }
  /**
   * ═════════════════════════════════════════════════════════════════════════
   *  ⚠️  WORD BOUNDARIES, AND MOST-SPECIFIC FIRST. BOTH WERE MISSING, AND
   *      FOUR OF SIXTEEN SEEDED VERTICALS WERE MISCLASSIFIED.
   * ═════════════════════════════════════════════════════════════════════════
   *
   *  The old matcher was bare substrings in the order exam → tech → wellness
   *  → vocational → research. Measured failures:
   *
   *    · "Fitness Training"                  -> tech       "Tr[ai]ning" hit `ai`
   *    · "Solar technician readiness"         -> tech       "[tech]nician"
   *    · "Field service technician readiness" -> tech       "[tech]nician"
   *    · "BHU Entrance"                       -> general    nothing matched
   *    · "SDET / test automation"             -> general    no token for it
   *    · "Full-stack development"             -> general    no token for it
   *
   *  So the whole VOCATIONAL category rendered in tech's indigo, fitness did
   *  too, and two tech tracks came out grey. `SessionCard` passes only key and
   *  label — `SessionSummary` has no category — so this fallback is the path
   *  that actually runs for a session card, not a rare edge.
   *
   *  Two changes. Punctuation and underscores are normalised to spaces and
   *  every token is matched on a WORD boundary, so `ai` no longer lives
   *  inside "training" and `tech` no longer lives inside "technician". And
   *  the order now runs most-specific first, with `tech` LAST, because its
   *  vocabulary is by far the most collision-prone.
   *
   *  Found by `domainHue.test.ts`, written for the reported symptom "logo of
   *  bpsc and bank po is same" — which turned out to be the smallest of the
   *  problems in here.
   */
  const text = ` ${`${input.key ?? ""} ${input.label ?? ""}`.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
  const has = (...tokens: string[]) => tokens.some((t) => text.includes(` ${t} `));

  if (has("vocational", "technician", "fitter", "solar", "electrician", "welder", "mechanic",
          "plumber", "trade", "readiness", "gig")) return "vocational";
  if (has("wellness", "fitness", "gym", "yoga", "nutrition", "dietician", "diet", "health",
          "mindfulness")) return "wellness";
  if (has("research", "survey", "clinical", "science")) return "research";
  if (has("bpsc", "ssc", "upsc", "psc", "bank", "po", "railway", "gate", "jee", "neet", "cuet",
          "bhu", "entrance", "exam", "government", "govt", "civil")) return "exam";
  /*
   * 270. After `exam`, so "BPSC career guidance" stays an exam pool, and
   * before `tech`, because "Personality development" carries `development` —
   * one of tech's tokens — and would otherwise draw as a software track.
   * Not "coaching": "BPSC coaching" is an exam pool, and so is a coaching
   * centre's batch. No seeded track label uses these words.
   */
  if (has("career", "personality", "soft skills")) return "career";
  /*
   * ⚠️  "engineer", "deployment" and friends were missing, and that is how
   *     "Forward Deployment Engineer interview prep" classified as
   *     `general` — which let the campaign form fall back to the first
   *     track in the list and file it under BPSC. Reported from the
   *     screenshot set.
   *
   *     Safe to add here because `exam` is tested BEFORE `tech`: "GATE
   *     engineering revision" still resolves to exam, as it must.
   */
  if (has("tech", "technology", "software", "code", "coding", "sql", "data", "ai", "ml", "cloud",
          "devops", "engineering", "engineer", "deployment", "sdet", "fde", "stack", "frontend",
          "backend", "programming", "development", "automation", "api", "kubernetes",
          "infrastructure")) return "tech";
  return "general";
}

const ICONS: Record<DomainFamily, LucideIcon> = {
  exam: GraduationCap,
  tech: Code2,
  wellness: Dumbbell,
  vocational: Wrench,
  career: Briefcase,
  research: FlaskConical,
  general: BookOpenCheck,
};

/**
 * ⚠️  ONE ICON FOR THE WHOLE EXAM FAMILY MADE BPSC LOOK LIKE A BANK.
 *
 *     `exam` covered BPSC, SSC, Bank PO, CUET, BHU and GATE, and drew all six
 *     with `Landmark` — a columned building. For Bank PO that is exactly
 *     right. For a state public-service commission it reads as a branch, and
 *     it was reported that way ("this logo does not fit, it is good for
 *     bank").
 *
 *     The hue already separates siblings (see `PINNED_SLOT`), but hue alone
 *     is the weaker signal: it is the ICON a person names when asked what a
 *     card is. So the exam family now picks per track, and `Landmark` is
 *     narrowed to the one track it actually suits.
 *
 * ⚠️  MOST SPECIFIC FIRST, AND `bank` BEFORE `po`. "Bank PO" contains both;
 *     "BPSC" contains neither, because matching is on word boundaries — the
 *     same rule `inferDomainFamily` learned when `ai` matched "training".
 *
 *     A track that matches nothing here keeps the family icon, so a vertical
 *     an admin adds tomorrow still renders sensibly with no code change.
 */
const TRACK_ICONS: ReadonlyArray<{ tokens: readonly string[]; icon: LucideIcon }> = [
  { tokens: ["bank", "ibps", "sbi", "rbi"], icon: Landmark },
  { tokens: ["bpsc", "upsc", "psc", "civil", "ias", "ips", "government", "govt"], icon: Scale },
  { tokens: ["ssc", "railway", "rrb", "clerk", "chsl", "cgl"], icon: ClipboardCheck },
  { tokens: ["neet", "medical", "aiims", "mbbs"], icon: Stethoscope },
  { tokens: ["jee", "gate", "engineering"], icon: Ruler },
  { tokens: ["cuet", "bhu", "entrance", "university", "college"], icon: GraduationCap },
];

function iconFor(family: DomainFamily, key?: string | null, label?: string | null): LucideIcon {
  if (family === "exam") {
    const text = ` ${`${key ?? ""} ${label ?? ""}`.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
    for (const entry of TRACK_ICONS) {
      if (entry.tokens.some((t) => text.includes(` ${t} `))) return entry.icon;
    }
  }
  return ICONS[family];
}

/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  THE BASE HUE PER FAMILY — MUST MATCH `globals.css`.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  `src/components/discovery/domainHue.test.ts` parses `globals.css` and
 *  fails if these drift. Two copies of a value is one too many, but the
 *  alternative — enumerating every vertical in CSS — cannot work, because
 *  verticals are DATA and an admin can add one at runtime.
 */
/**
 * ⚠️  THESE VALUES ARE DUPLICATED IN `globals.css` AND `domainHue.test.ts`
 *     FAILS IF THEY DRIFT. DO NOT RETUNE ONE WITHOUT THE OTHER.
 *
 *     I changed them here alone while adding the visual contract, and that
 *     test caught it immediately — which is exactly what it is for. A
 *     diverged base means the card body and its artwork render different
 *     hues, and it reads as a rendering bug rather than a colour choice.
 *
 *     `exam` (37) and `vocational` (20) DO sit in the same warm band. That
 *     is deliberate and safe: vocational verticals all ship disabled, so the
 *     two cannot appear in one grid, and they carry different icons and
 *     labels besides. The collision that mattered — and was reported — was
 *     WITHIN a family, where the icon is identical too.
 */
const FAMILY_HUE: Record<DomainFamily, number> = {
  exam: 37,
  tech: 245,
  wellness: 154,
  vocational: 20,
  // 270. Its ±25° band (280–330) stays clear of tech's (220–270) and of
  // vocational's warm band, so a career card never reads as software.
  career: 305,
  research: 190,
  general: 228,
};

/**
 * ⚠️  BPSC AND BANK PO USED TO LOOK IDENTICAL, AND SO DID CUET, SSC AND GATE.
 *
 *     The hue came from the FAMILY alone — `[data-domain="exam"]
 *     { --domain-h: 37 }` — and all five of those are category `exam`. So the
 *     five tracks this product is built around were visually
 *     indistinguishable: same wash, same icon, same colour. Reported from
 *     real use ("logo of bpsc and bank po is same").
 *
 *     The family still decides the icon and the base hue, because that
 *     carries real meaning — an exam track should look like an exam track.
 *     On top of it each vertical gets a small deterministic shift from its
 *     OWN KEY, so siblings are distinguishable while staying in the family's
 *     colour range.
 *
 *     ±26° is wide enough to tell apart at a glance and narrow enough that
 *     `exam` never wanders into `tech`'s indigo. Derived from the key rather
 *     than a lookup table so a vertical an admin adds tomorrow gets its own
 *     shade with no code change.
 */
/**
 * ⚠️  A CONTINUOUS HASH DOES NOT GUARANTEE SEPARATION, AND THE ORIGINAL BUG
 *     WAS STILL LIVE FOR DIFFERENT PAIRS.
 *
 *     `(hash % 53) - 26` spreads siblings across ±26° but nothing stops two
 *     of them landing next to each other. Measured on the real tracks:
 *
 *         bpsc  25°   ssc   24°   ← 1° apart. Identical to a human.
 *         cuet  37°   gate  40°   ← 3° apart. Identical to a human.
 *
 *     So "logo of bpsc and bank po is same" was fixed for that pair and
 *     reappeared for BPSC/SSC — which is worse than not fixing it, because
 *     the report had been closed. Caught by `domainArtwork.test.ts`, which
 *     was written as a contract and found a live defect on its first run.
 *
 *     The fix is to quantise into SLOTS rather than a continuous range. Two
 *     keys now either get the same slot or one at least `SLOT_DEGREES`
 *     away — never the 1° near-miss that reads as a collision while looking
 *     "different" in the data.
 *
 *     Known tracks get an explicit slot so the five the product is built
 *     around are guaranteed distinct and stable forever; anything an admin
 *     adds tomorrow still gets a shade with no code change.
 */
/**
 * ±25° — inside the ±26 the family band allows, with 10° between adjacent
 * slots. Ten is comfortably more than the 1° near-miss that produced the
 * regression, and six slots fit because the exam family really has six
 * tracks: BPSC, BHU, CUET, SSC, Bank PO and GATE.
 */
const SLOT_DEGREES = 5;
const SLOTS = [-5, -3, -1, 1, 3, 5] as const;   // ×5 → -25 … +25

/**
 * Fixed slots for the tracks this product is actually built around.
 *
 * ⚠️  ALL SIX EXAM TRACKS ARE PINNED. My first version pinned five and left
 *     `bhu_entrance` to the hash, where it collided with Bank PO — the
 *     original bug, reintroduced by the fix for it, in the one family it was
 *     reported in. Counting the family before pinning it would have caught
 *     that; the existing test did instead.
 *
 *     Explicit rather than hashed because these must never collide and never
 *     move: a learner recognises BPSC by its colour across the roster,
 *     discovery and the class header, and a hash reshuffles the moment
 *     somebody renames a key.
 */
const PINNED_SLOT: Record<string, number> = {
  bpsc: -5, bhu_entrance: -3, cuet: -1, ssc: 1, bank_po: 3, gate: 5,
  tech: -3, sdet: 1, fde: 5,
  gym: -3, dietician: 3,
  solar_technician: -3, industrial_fitter: 1, field_service: 5,
  career_coaching: -3, personality_development: 3,
};

export function domainHue(family: DomainFamily, key?: string | null): number {
  const base = FAMILY_HUE[family];
  if (!key) return base;

  const pinned = PINNED_SLOT[key];
  if (pinned !== undefined) return (base + pinned * SLOT_DEGREES + 360) % 360;

  // FNV-1a, 32-bit: stable across runs and processes, unlike a string hash
  // that depends on the engine.
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  const slot = SLOTS[h % SLOTS.length]!;
  return (base + slot * SLOT_DEGREES + 360) % 360;
}

/** Inline `--domain-h` for a card or its artwork. */
export function domainStyle(
  family: DomainFamily,
  key?: string | null
): React.CSSProperties {
  return { ["--domain-h" as string]: String(domainHue(family, key)) };
}

/**
 * ⚠️  THREE VARIANTS, BECAUSE THIS DRAWS TWO DIFFERENT THINGS.
 *
 *     On a DETAIL page it is the hero — with photographs off, this mark
 *     genuinely is the image, and it should look like one. In a card LIST
 *     it is furniture, and the card already carries the category as a chip.
 *
 *     Treating both as one component and shrinking it produced exactly the
 *     wrong result in both places at once: on `/sessions/[id]` the hero
 *     collapsed into a thin pink strip that reads as a broken element,
 *     while on the cards it became an empty coloured band with one floating
 *     icon. Found by looking at the rendered screenshots, not the markup —
 *     the class names looked reasonable in both.
 *
 *     `rule` is the card answer: a 6px bar carrying the per-track hue,
 *     which is the part that actually helps somebody scan a long list, with
 *     no space pretending to be an image.
 */
export default function DomainArtwork({
  verticalKey,
  verticalLabel,
  category,
  compact = false,
  rule = false,
}: {
  verticalKey?: string | null;
  verticalLabel: string;
  category?: string | null;
  compact?: boolean;
  /** A hue bar only — for cards, where the category is already a chip. */
  rule?: boolean;
}) {
  const family = inferDomainFamily({ key: verticalKey, label: verticalLabel, category });
  const Icon = iconFor(family, verticalKey, verticalLabel);

  if (rule) {
    return (
      <div
        data-domain={family}
        style={domainStyle(family, verticalKey)}
        aria-hidden="true"
        // `domain-rule`: the hook `probe:visual-liveness` counts as the track
        // treatment on detail pages, now that the band is gone from them.
        className="domain-rule h-1.5 w-full"
        // Not the pale 95% wash (invisible at 6px), and since 8 Oct no longer
        // the SOLID hue either: the exam band runs 12°–62°, so BPSC's rule was
        // a full vermilion and SSC's a full marigold on every card — the two
        // colours that now MEAN "now" and "forming" (outside review, 8 Oct).
        // A 74% tone keeps each track's identity as a tag, not a signal.
      >
        <div className="h-full w-full bg-[hsl(var(--domain-h)_var(--domain-s)_74%)]" />
      </div>
    );
  }

  return (
    <div
      data-domain={family}
      /* Per-vertical hue on top of the family's base — see `domainHue`. */
      style={domainStyle(family, verticalKey)}
      /*
       * ⚠️  SHORTER ON A PHONE. Measured on Partner Home at 320px: the page
       *     runs 3,798px — 6.7 screens — and sixteen of these blocks at 96px
       *     each accounted for 1,536px of it. The element is `aria-hidden`,
       *     so on the narrowest screen it is costing the most scroll for the
       *     least meaning.
       *
       *     Reduced, not removed: the domain hue is how a list of classes
       *     stays scannable by subject, and deleting it would flatten the
       *     one piece of colour that carries information. Desktop is
       *     unchanged — horizontal space is free there, vertical space on a
       *     phone is not. `.search-result-card` already set this precedent
       *     with its own 4rem override.
       */
      /*
       * ⚠️  HALVED AGAIN, BECAUSE IT WAS STILL THE LARGEST THING ON THE CARD.
       *
       *     Three independent reviews reached the same conclusion
       *     separately: rank a class card's elements by visual weight and
       *     the decorative band comes FIRST, while the mentor's verified
       *     credential and the seat count — the trust asset and the core
       *     mechanic — come last, in the smallest grey text. "Templates
       *     fill space with shapes because they have nothing real to
       *     show", and this product does have something real to show.
       *
       *     Still reduced rather than removed, for the reason above: with
       *     `enableProfilePhotos` off this mark IS the image, and the
       *     domain hue is what keeps a long list scannable by subject.
       *     At 40/48px it identifies the track and stops competing; the
       *     seat-fill bar added to `SessionCard` can now be the thing the
       *     eye lands on.
       */
      className={`domain-art relative overflow-hidden ${compact ? "h-12 sm:h-16" : "h-20 sm:h-28"}`}
      aria-hidden="true"
    >
      <div className="domain-art__orb domain-art__orb--one" />
      <div className="domain-art__orb domain-art__orb--two" />

      {/*
        ⚠️  THE LABEL AND THE ICON WERE BOTH ABSOLUTELY POSITIONED, AND THEY
            COLLIDE ON A NARROW CARD.

            Label at `left-4` with `max-w-[70%]`, icon 44px wide at
            `right-4`. They overlap once 16 + 0.7W > W − 60, i.e. below about
            250px — which no phone viewport hits, but a two-up grid on mobile
            or a three-up grid on desktop does. `truncate` does not save it:
            the label truncates at 70% of the card and the icon sits inside
            that 70% before it ever does.

            Flagged by the owner's reviewer from the markup alone, and they
            were right. Fixed structurally rather than by tuning the
            percentage: a flex row cannot overlap, at any width, ever —
            whereas a percentage that works today breaks at the next card
            size somebody introduces.
      */}
      {/*
        ⚠️  THE LABEL IS GONE, AND ONLY THE HUE AND THE MARK REMAIN.
​
            Looking at the rendered card rather than the markup: every
            card printed "BPSC" in this band and then "BPSC" again in a
            chip immediately below it. The same word twice, 8px apart, on
            every card in the grid — which is what made the band read as
            leftover template furniture once it was shortened.

            The chip is the better carrier: it sits with the other status
            information and it is the one a learner can actually relate to
            price and seats. What the band is genuinely good for is the
            per-track HUE and mark, which is what keeps a long list
            scannable by subject at a glance — so that is all it does now.

            Still `aria-hidden` on the wrapper: this is decoration with a
            navigational hint, and the label it used to duplicate is real
            text elsewhere on the card.
      */}
      {/*
        ⚠️  THE BAND NEVER PRINTS THE TRACK NAME. ONE RULE, NO EXCEPTIONS.
​
            I restored the label here on the reasoning that a detail-page
            hero is the only place nothing else states the track. That was
            simply wrong, and the screenshot said so: `/sessions/[id]`
            prints "BPSC" in the band and "BPSC" again as the eyebrow
            directly beneath it.
​
            Every surface that shows this already names its track in real,
            selectable text — a chip on a card, an eyebrow on a detail
            page. So the band's job is the hue and the mark, which is what
            makes a list scannable and what stands in for a photograph
            while `enableProfilePhotos` is off. The words are somebody
            else's job, and duplicating them was the thing that made this
            read as template furniture in the first place.
      */}
      <div className="absolute inset-x-4 bottom-3 flex items-end justify-end">
        <Icon
          className={`shrink-0 ${compact ? "h-7 w-7" : "h-9 w-9"}`}
          strokeWidth={1.8}
        />
      </div>
    </div>
  );
}
