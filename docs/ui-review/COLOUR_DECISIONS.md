# Colour, background and surface — every request, decided (8 Oct 2026)

One list of every colour and look-and-feel request from the last 60 days (the owner's own messages, scanned from the session transcripts, plus every review the owner pasted and every Gemini colour finding), each decided on its merits. **Owner's rule (8 Oct): "go through the colouring suggestions, jot down all, and based on your judgement apply for each page — don't blindly follow."** The owner's repeated complaint — *faded, colourless, looks done by AI* — outranks any reviewer's advice to freeze the palette.

## What was actually wrong (measured history, not taste)

Several restraint passes each answered one review and together made the product faded:

| Token / class | Was | Effect |
|---|---|---|
| `--background` | 94% lavender → **98%** near-white (3 Oct, "purple-heavy") | white cards on a 98% page ≈ 1.04:1 — one flat white plane |
| `.card` | `bg-card/95` + blur | translucent, edges held up by hairlines only |
| `.eyebrow` | brand → **muted grey** | every section opened in grey |
| `.btn-ghost` | `bg-card/80` + grey border | secondary actions looked disabled |
| finished cards | `opacity-[.72]` | text literally faded |
| `.card-interactive` wash | 97% → 99.5% | domain colour barely visible |

## The requests, and the decision for each

| # | Request (source, date) | Decision | Where |
|---|---|---|---|
| 1 | Page background more aesthetic than white — "candy white", PhonePe/Groww contrast (owner, 25 Aug) | **Adopt.** Neutral cool-grey canvas (`228 24% 95%`), the PhonePe/Groww pattern: grey page, white cards. Not the old 94% *lavender* — that is what made it purple-heavy. | every page |
| 2 | Faded / colourless / looks AI-made (owner, 23 Sep, 8 Oct) | **Adopt** as the goal of this pass: solid cards, deeper tints, coloured headings, defined buttons — measured again by screenshot afterwards | every page |
| 3 | PhonePe / Pearson / Dream11 polish (owner, 14 Aug) | **Adopt PhonePe/Groww's structure** (grey canvas, white raised cards, one deep brand colour, colour on objects). Not Dream11's saturated gradients — wrong for money and trust. | global |
| 4 | Background colour per card state: completed / in progress / upcoming / live (owner, 6 Sep) | **Adopt.** Upcoming = domain wash; live = red frame + red wash; in progress = brand wash; **finished = neutral grey surface, NOT faded text** (opacity removed) | Discover, home, partner pages, profile |
| 5 | BPSC and Bank PO share one colour (owner, 6 Sep) | **Already fixed** (hue keyed per track) | cards |
| 6 | Slate-50 page, white cards, navy primary, emerald verified, amber urgent, crimson destructive (friend's system, 2 Sep) | **Adopt the structure** (grey page, white cards, emerald verified, amber/orange urgent, red destructive already match). **Decline navy primary** — the brand indigo is runtime-editable and frozen by `probe:visual-liveness`. | global |
| 7 | Imagery: mentor photos optional, preview visuals (review, 11 Sep; critique, 8 Oct) | **Adopt "faces" without photos:** the lettermark avatar now appears on every class card's partner line, on Search partner results and the profile. Photos stay optional (`enableProfilePhotos`), never nagged for. | cards, search, profile |
| 8 | Quietest money screens (paid confirmation 5.9% vivid, trust page 52% near-white) (review, 24 Sep) | **Adopt, calmly:** the grey canvas + white solid cards lift both without decoration; success stays green, nothing decorative added to money | checkout, receipt, trust |
| 9 | Second brand colour, e.g. marigold (critique, 8 Oct) | **Decline as a new hue.** Amber is already the EXAM track colour and orange already means "expires"; a marigold brand accent would collide with both. The domain hues already give the feed five colours; this pass makes them more visible instead. | — |
| 10 | Kind tint + kind-coloured icon chips; partner as a person; "Why this matches" as a feature; quieter extras; filled unread bell (reviews + Gemini, 7–8 Oct) | **Done** (7 Oct) | Search, header |
| 11 | Pool card state treatment (review, 8 Oct) | **Done:** dashed while forming, solid green when ready, solid brand when matched | pools |
| 12 | Coloured section headings rather than grey (implied by 2, and the restraint history) | **Adopt:** eyebrows in deep brand ink (not shouting caps); section titles get a short brand accent bar | every page |
| 13 | Secondary actions look faint (Gemini UIR-9995f417; review, 8 Oct) | **Adopt:** ghost buttons become solid white with a brand-tinted edge and brand text — clearly a button, still secondary to the filled primary | every page |
| 14 | Status chips need distinct colour (Gemini UIR-a2d42804, UIR-c28d94ae) | **Adopt where it means something:** live = red, ready/paid = green, expiring = orange, brand = info; finished = neutral. No new colours for colour's sake. | chips |
| 15 | "Needs learners" orange reads as a warning (Gemini UIR-48600603) | **Decline:** it IS time-limited demand; orange means "act before it expires" product-wide | chips |
| 16 | Dev banner less saturated (Gemini ×5) | **Decline:** lower environments only; it must be unmistakable | dev only |
| 17 | Unique colour per icon (earlier Gemini) | **Adapted:** per KIND and DOMAIN, not per icon — colour that carries meaning | Search |
| 18 | Typography: more medium weights, larger text (review, 29 Sep; critique, 8 Oct) | **Defer** (a separate, global change with layout risk); body copy on money/conditions was raised to 14px on 7 Oct | — |
| 19 | 35% opacity disabled states; blue `#2563eb` primary; Inter font (token proposal, 8 Oct) | **Decline:** opacity is exactly what made things look faded and fails `probe:faded-controls`; the brand colour and font are runtime branding | — |
| 20 | Distinct treatment for key moments — payment success, live, earnings (critique, 8 Oct) | **Partly:** live (red frame), ready/paid (green) and finished (neutral) now differ by state; a bespoke celebratory payment screen is deferred to a design pass | states |
| 21 | Checkout, refunds, trust, admin: do not decorate (every review) | **Agree:** they get the canvas and solid cards only — clarity, not colour | money, trust, admin |

## The visual design system brief (pasted by the owner, 8 Oct 2026)

"A face, a seal, and seats that fill" — indigo, marigold, leaf, sindoor, paper, ink; Anek type; seats instead of bars; a key-moment colour per screen; a per-page table. Owner's instruction: **incorporate it; ignore the Hindi text.** Each proposal decided on its merits; where it conflicts with an earlier decision above, the reason for the outcome is given. Numbers are measured (`palette-measure`), not copied from the brief.

| # | Proposal | Decision | Where |
|---|---|---|---|
| 22 | Deep "true" indigo `#1C2763` instead of the Tailwind-default violet-indigo | **Adopt.** `--primary: 231 56% 25%`, hover `231 51% 37%`, accent tint `227 44% 94%`, ring `231 50% 38%`, shadows re-tinted. White on it **13.82:1** (was 7.76:1). Moved everywhere the brand colour is written: tokens, `THEME_DEFAULTS`, PWA manifest + its test, Razorpay sheet fallback, `icon.svg` + rasters, error page, offline page, the four heroes. Supersedes #6's "decline navy" — the owner chose it. Dark theme not changed in this pass. | global |
| 23 | Marigold = "something is forming", a fill only, ink on it | **Adopt** as `--forming` / `-tint` / `-deep`. Marigold on white is 2.15:1, so it is never text and never an unedged graphic; `forming-deep` (5.81:1) carries text and edges. Overlaps the exam track hue (37°) — told apart by shape and words. Supersedes #9's decline: it is now a meaning, not a second brand colour. | seats, pools, share action, paid moment |
| 24 | Leaf `#1B7346`, sindoor `#C4311B` | **Already equivalent** (`--success` 152 60% 27%, `--destructive` 0 72% 42%; a few degrees apart). Not churned. | — |
| 25 | Paper `#F6F7FB` canvas | **Decline.** 97.6% is the near-white that made white cards vanish (≈1.07:1); #1 keeps the 95% cool grey (1.12:1). | — |
| 26 | Ink `#131931`, secondary `#4A5172` | **Already matched** (`#14162e`, `#4a4d73`). | — |
| 27 | Anek Latin + Devanagari, 17px body | **Defer.** A global type change across 116 pages with real wrap/clip risk, and the owner said to ignore the Hindi. Plan: self-host Anek Latin via `next/font/local` behind a flag, then re-run the text-clip/overflow sweep. Body size stays #18. | — |
| 28 | Face + seal | **Adopt.** Indigo disc, white tick, marigold ring with a white gap, ON the face, replacing the green ring. Accessible name unchanged; only `verified` (a document review) draws it; a photograph still never implies it. | `Avatar` everywhere |
| 29 | Credential never cut off | **Already true** — `PartnerLine` wraps, never clamps. | cards |
| 30 | Seats, not a progress bar | **Adopt.** `SeatFill` draws seats up to 20 (a bar above that); minimum as an indigo line; filled seats marigold while forming, green once the minimum is met; `forming-deep` edges for WCAG 1.4.11. Pool cards count seats to what the pool needs; the pool page shows large seats as its hero. Words beside the seats unchanged. | class, series, Live Track and pool cards; pool page |
| 31 | Status by meaning; live = solid sindoor with a pulse | **Adopt** the solid live chip (white on it 6.48:1; pulse stops under reduced motion). "You're in" was already green; "Needs N more" stays urgent orange (#15). | cards |
| 32 | Track chip the quietest | **Already** — the track is an eyebrow word. | — |
| 33 | "Free" as a green price | **Decline.** A price is not a status; green means "you're in" on the same card (decision recorded in `SessionCard`). | — |
| 34 | Buttons: indigo / marigold accent / quiet / danger outline | **Adopt the accent** (`.btn-accent`, ink on marigold 8.26:1) for the actions that make a group form: the pool's Share and "Create an invite link", and the landing hero's one call to action (marigold on indigo, the brief's single bold accent there). Primary follows the token; quiet = existing secondary. | pool, landing |
| 34a | (found while applying 22) Deep indigo as LINK text is all but the body ink | **Fixed:** `--primary-text` (`#2e3d8e`, the brief's second indigo, 9.66:1) wired as Tailwind `textColor.primary`; fills keep `#1c2763`; runtime branding sets both, as it does the ring. | every link |
| 35 | Radius scale 6 / 14 / 22 | **Defer.** Touches every chip and card; half-adopted it would be inconsistent. | — |
| 36 | Bottom sheets for selects; one phone navigation | **Defer** (already open items). | — |
| 37 | "You're in." on marigold after paying | **Adopt** for `paid_held` only — refunds, chargebacks and delivered classes stay calm. The receipt figures stay on a white card; "Your payment went through … Nothing further is due." kept word for word. Supersedes #20's deferral. | paid checkout screen |
| 38 | Earnings: amount on a leaf block | **Decline the block** — money pages stay plain (`probe:visual-liveness`), and a held amount in green would read as paid. Eyebrow de-capitalised. | earnings |
| 39 | Landing: a real pool forming as the hero | **Defer** — needs real pool data on a public page; the hero takes the new indigo now. | landing |
| 40 | Live room: dark, face, pulsing dot | **Defer** the page re-layout; the live chip is adopted. | live |
| 41 | Orders: held indigo, refunded leaf | **Held already** the brand tint. **Refunded green declined** — green is "released to your partner", the opposite outcome. The refund sentence was muted grey (faded); now full-strength. | orders |
| 42 | Progress: completed leaf, next indigo | **Adopt, per page:** attended = green + "Attended"; missed = neutral (green would congratulate an absence); the next class gets an indigo ring and "Next up". Upcoming cards carry their track colour. | progress |
| 43 | Steps: done leaf, current indigo, ahead outline | **Adopt on the pool checklist**, and its 70% text / 50% icon opacity removed. | pool page |
| 44 | Notifications: unread as an indigo edge | **Adapted:** the edge keeps the TONE (good news / action); unread gets the indigo tint (was a hardcoded `indigo-50`) plus a dot and "Unread" for screen readers. The bell's panel lost its 1.23:1 `slate-200` edge. | bell, notifications |
| 45 | Sentence case, never spaced capitals | **Adopt in the chrome and shared parts:** footer headings, bell and notification labels and dates (10px → 12px), the shared `Badge`, For-you and earnings eyebrows. ~30 remaining uses are codes and admin table headers — listed for a later sweep. | footer, bell, badges |
| 46 | Pay button names the amount; "While the pool fills" | **Already true.** | checkout, pool |

## The outside review of what reached the screen (pasted by the owner, 8 Oct, late)

Screenshots-only check of 22–46 against the brief. Each point decided again; the review was right about most of it.

| # | Finding | Decision | Where |
|---|---|---|---|
| 47 | Detail pages still open with the pastel gradient band with circles | **Adopt.** Class and pool pages open with one header card: the thin track rule (keeps `probe:visual-liveness`'s track identity), title and price. | class, pool |
| 48 | Class page shows no face and no seats; the partner is a text link | **Adopt.** "Taught by" block: large face with the seal, name, credential in full, one link to the profile (photo when `enableProfilePhotos` and approved); the seat row under it while seats are on sale. | class |
| 49 | On cards the person is not first; no price beside the action | **Adopt** the order (status row, person, title, time, seats, spaced metadata, foot with price + "View class"). **Decline "Join"**: the card opens the class page, where joining and paying happen. | class, series, Live Track, pool cards |
| 50 | `·`, `→` giveaway patterns | **Adopt in the interface:** card metadata as spaced items, "Video" not `video`, no arrows on card affordances or the hero CTA, "Join now" / "Gathering" headings with a sentence instead of "· partner created". Live Track dates through `<SessionTime>` (it printed its own "11 Oct · 06:28 am" with `toLocaleDateString`, which CLAUDE.md forbids). **Kept:** em-dashes in class titles — partner-written content, and a test pins an exact title. The `·` inside the pool eyebrow ("BPSC · learner requested") stays because `probe:pool-counts` counts that phrase. | cards, discover, landing, class |
| 51 | "Origin: Both ▾" is a native dropdown on a phone | **Adopt, better than a sheet for three options:** a segmented "Show: Both / Classes / Learning pools" (native radios, 44px on touch, origin kept for screen readers). Long lists (track, language on Search) still native — the bottom sheet stays open. | discover |
| 52 | Unlabelled role switch on a phone | **Adopt:** a short word ("Learner" / "Partner" / "Admin"); `BrandIdentity` shows the name whole or the AR mark, never "A…". Learner badge moved off hardcoded `indigo-100/800` onto tokens. | header |
| 53 | Hamburger plus bottom navigation | **Already one by default:** `enableMobileBottomNav` exists and ships OFF (learners only). Turning it on, and then retiring the hamburger, is the owner's call in `/admin/flags`. | phone |
| 54 | Landing hero is the same headline and four feature boxes | **Adopt:** a real pool that is still forming — its title, its seats, the gap to opening — counts only, never who is in it; the four points kept as a light row under the hero. No forming pool → the boxes, no invention. | landing |
| 55 | Sindoor-red strip on every card | **Adopt the cause, not just the symptom:** the exam band ran 12°–62°, so BPSC's rule was full vermilion and SSC's full marigold. Rules are now a 74% tone of the track hue — a tag, not a signal. | cards, class, pool |
| 56 | Seats in two colours | **Already decided (#30), now restated:** green means the class has its MINIMUM and will run, not "you're enrolled". | seats |
| 57 | Magenta avatar backgrounds | **Adopt:** lettermarks draw from five palette tones (indigo, text indigo, leaf, deep marigold, secondary ink; white on each ≥5.81:1), and every card now passes the partner's id so one person keeps one colour everywhere (a card and the class page had disagreed). | avatars |
| 58 | Still Inter; headings not condensed | **Adopt now (supersedes #27's deferral):** Anek Latin, self-hosted like Inter (two subsets, ₹ in latin-ext), measured 9/9 by `scripts/measure-brand-font.mjs` — paints body and ₹, real tabular figures; fallback metrics measured (98%, 91.8% / 20.4%). Headings at 84% / 90% width. Devanagari still not added (owner: leave Hindi aside). | everywhere |
| 59 | Are `--accent` and `--ring` marigold? | **No:** accent is the indigo tint, ring `231 50% 38%` (9.35:1); marigold is never a focus or text colour. | — |

## The seat colour rule, stated once (owner question, 9 Oct: "why yellow 0 of 15")

| Seat | Drawn as | Means |
|---|---|---|
| Filled, minimum **not** met | marigold fill, `forming-deep` edge | someone has joined; the class or pool is still forming |
| Filled, minimum met | green (`success`) | the class has its minimum and **will run**. Never "you are enrolled" |
| Empty, inside the minimum | dashed `forming-deep` edge on `forming-tint` | a seat still **needed** before it runs; the label says "N more needed to run" with the same dashed swatch |
| Empty, beyond the minimum | plain outline | an optional seat |

Above 20 seats the row becomes a bar with the minimum marked as an indigo line. A minimum unknown, or larger than the capacity, draws no dashed seats rather than a wrong count (`SeatFill`, `floorKnown`).

## The 9 Oct review of the field choice, milestones, navigation and live room

| # | Finding | Decision | Where |
|---|---|---|---|
| 60 | Live class: dark ink screen, pulsing dot, face + seal, status out of the title | **Adopt (supersedes #40's deferral).** One `LiveHeader` for waiting and open: indigo panel, the status as its own chip ("Not open yet" / solid destructive "Live now" with a pulsing white dot, still under reduced motion), the title alone, and "<name> is teaching / will open the room" beside a large face with the seal from `verifiedTitle`. The time sits on a white chip so `<SessionTime>`'s muted local line keeps its contrast. Outstanding milestones are an urgent word on a white chip, not "— outstanding". | live |
| 61 | One navigation on a phone | **Adopt (owner's decision; supersedes #36 and #53).** 253 turns the learner bar on with a fifth "More" sheet holding every hamburger link plus Sign out; the header hamburger yields below 640px. **Found while answering the owner:** the bar stands down on live, checkout, pay and exam screens, and the hamburger had been hidden there too, leaving no menu and no Sign out. `HeaderMenuSlot` now uses the same `bottomNavSuppressedOn` predicate, so exactly one of the two is reachable on every phone screen. Signed-out hamburger shortened to five links. | phone |
| 62 | The field choice should carry to Discover | **Adopt.** Same flag, audience, cookies and pure functions as the landing; a typed `?q=` wins; "Show every field" clears the same cookies the landing's Change does. A field with nothing in it says so, with "Start a learning pool". Search stays global. | discover |
| 63 | Live Track: two reason chips | **Adopt:** one, the ranker's strongest, as a full-strength `.chip` (was two 11px muted pills). | Live Track |
| 64 | "Showing only X — from the…" | **Adopt:** a comma, no dash. The probe's phrase "from the learning pool you opened" is kept. | landing, discover |
| 65 | Milestone timeline segments carried no numbers; "OUTSTANDING" in capitals | **Adopt:** part numbers in the segments ("Part 2, now"), the outstanding mark a sentence-case chip. **Reported, not remapped:** the seed marks some deliverables delivered before class `…0015` starts. Chapters (the timeline) and deliverables (materials) are two different models, and the fixture is inconsistent, not the UI. | class, manage |

## The milestone-page reviews (two outside reviews and a reconciliation, 9 Oct, evening)

| # | Finding | Decision | Where |
|---|---|---|---|
| 66 | Parts drawn as the same rounded boxes as seats, dashed for "to come" | **Adopt:** people are a group, parts are a path. `MilestoneProgress` is a numbered path joined by a line: tick in leaf for done, indigo with a "Now" chip for the running part, a plain number for parts to come. Its own counter, "2 of 5 parts done". **Never dashed** — a dashed edge means "a seat still needed to run" and nothing else. | class |
| 67 | Horizontal path on desktop, vertical on phones | **Decline the horizontal half:** the seed has a 12-part class, so a labelled horizontal path scrolls on desktop too, and two layouts are two things to keep true. Vertical everywhere, finished parts collapsed behind "Show N completed parts". | class |
| 68 | Parts listed three times | **Adopt:** the path is the list (title, time in both zones, minutes, price, "Include this part" per step). "All parts as a list" no longer renders when the path does. | class |
| 69 | Seat boxes up to 20 | **12, measured:** seats share one row and shrink (not wrap, as both reviews assumed); at 360px beside "2 of 12 joined" 12 seats are ~12.6px, 20 are ~6.4px. Above 12, the bar with the minimum marked. | every seat row |
| 70 | "OUTSTANDING" on parts nobody has taught | **Adopt "only late is late":** `materialState` — file attached = "Added, N files" (leaf); before the class = "After the class runs"; within 72h of its end = "File coming" with "Due by" in both zones; after = "Overdue" (the only warning). Timed by the CLASS, because a deliverable is a promise on the class and nothing links it to one part. | class, manage |
| 71 | "Materials are not linked to parts, so the per-part status is unsupported" | **Partly declined:** files ARE linked to deliverables (`session_materials.deliverable_id`, chosen at upload); what is not linked is deliverable ↔ part. The status is backed; the defect was warning before anything was due (#70). | — |
| 72 | "2 of 12" twice; "Seats left 10 / will run" | **Adopt:** the Joined stat only when no seat row is drawn; the note is a sentence ("of 12. Enough have joined, so it will run."). | class |
| 73 | "the projection removes your identity" | **Adopt:** "Others see your question but not your name." | class |
| 74 | BPSC credential on an SSC class | **Display adopted, enforcement already exists:** `assert_can_publish_in` refuses a class outside a live credential's track (129/145), so the seed — which inserts past it — is the only source; the owner ruled it test data. The "Taught by" block now shows the credential for the class's own track. | class |
| 75 | "Round part prices" (₹403 last part) | **Adopt for auto-split only, differently:** partners set part prices by hand (the seed's ₹403 is theirs); auto-split used to put the paise remainder on the last part (₹379.80 ×4 + ₹380.80). Now whole rupees with the leftover spread over the first parts (₹380 ×4 + ₹379), reconciling exactly. Hand-set prices are never rounded. | auto-split |
| 76 | Animated "pooling" graphic; "🔥 412 joined this week"; learner faces on public seats; milestones as "phases of one session" | **Decline:** fake activity and trending framing were rejected earlier; who joined is never shown publicly; parts are separately priced on separate dates. | — |

## "Why does everything still look faded?" — the owner, and a measured outside spec (9 Oct, late)

The redesign pass made pages tidy but colour-starved: the capture showed grey canvas, white cards, hairline borders, black text. Colour now arrives through structure and measured tokens.

| # | Finding | Decision | Where |
|---|---|---|---|
| 77 | Cards blend into the page (1.131:1) | **Adopt the measured fix:** `--background 235 37% 93%` (#E7E8F4, lavender) → cards 1.218:1; muted text still 6.63:1. Supersedes #25/#1's cool grey. Runtime defaults, manifest, offline page and tests moved with it. | global |
| 78 | Card border invisible (1.32:1) | **Adopt** `--border 226 22% 80%` → 1.70:1. | global |
| 79 | The indigo tint vanishes on the new canvas (1.023:1) | **Adopt** `--accent 228 52% 91%` (#DCE1F4). | global |
| 80 | Interior pages carry no colour | **Adopt, as structure:** `PageHeader` — a solid band on every page by purpose (indigo for most, marigold where a group forms, a calm indigo tint with an edge for money/settings/support, leaf for earned things) — and `SectionPanel` — tinted sections that white cards sit on. Flat fills only (never #47's pastel circles). Entity pages keep their identity header card and colour their sections. | every non-admin page |
| 81 | "Tints only inside white cards, never on the page" | **Declined for section panels:** the owner asked for colour on sections, and the panel tint measures 1.14:1 against the canvas with a primary edge, so it reads. Small tints (chips, notices, field bars) still live inside cards. | — |
| 82 | Money was the plainest screen | **Adopt colour by meaning (supersedes #21/#38/#41 for money):** held = indigo panel with edge, paid to partner = leaf edge, returned to you = leaf fill, failed = sindoor; amounts stay ink; no track decoration (`probe:visual-liveness` still forbids it). Pending stays neutral — marigold means a group forming. | money |
| 83 | Destructive buttons were solid red rows | **Adopt** the sindoor outline on white. | global |
| 84 | Disabled = 50% opacity (a faded form) | **Adopt** a solid disabled state (#E4E6EF / #6B7090), never opacity. | global |
| 85 | Seats as rounded rectangles | **Adopt fully round seats** — people are dots, parts are a numbered path. | seats |
| 86 | Heading widths | **Adopt** h1 80%, h2 86%, card titles 92%. Body 17px and Devanagari: deferred (wrap risk across every page; owner: leave Hindi aside). | type |
| 87 | Seal on a class whose track the credential does not match | **Adopt:** the seal only for a credential in the class's track (or the open `general` track); otherwise "Verified elsewhere: …" and no seal. Migration 260 stops such classes being published. | class |
| 88 | Phone bottom bar translucent canvas | **Adopt** solid white with a top edge. | phone |
| 89 | Real photographs instead of initials | **Not fabricated:** photographs appear when partners upload and staff approve them (`enableProfilePhotos`); the lettermark stays the normal case (CLAUDE.md). | — |
| 90 | Insider and over-long copy | **Adopt a copy pass on every page:** no implementation talk ("first-party redirect", "projection", "enabled field", "guarded feature", "tranche", "recovery case"), one-sentence intros; trust, money and legal promises kept. | every page |
| 91 | Notices read as washed out on phones (owner screenshots, 10 Oct) | **Adopt:** `.notice-warning` / `-error` / `-success` use OPAQUE tints (`hsl(30 92% 92%)`, `hsl(10 76% 94%)`, `hsl(148 42% 91%)`) instead of alpha over the page, so a notice keeps its colour on any background; ink text keeps AA. | every notice |
| 92 | Section panels' faint outlines (faded-controls probe, 10 Oct) | **Adopt:** section-panel border alphas raised to brand 0.4, forming 0.55, success 0.5, urgent 0.5 — each ≥ 2:1 against its fill, never faded with opacity. | every SectionPanel |
| 93 | Parts of a chapter class on cards (owner, 10 Oct: "milestone classes on the home page") | **Adopt** a flat full-width strip: done = leaf (`bg-success`), on now = indigo (`bg-primary`), ahead = card with an input-weight outline; a bar above 12 parts; the label ("Part 7 of 12 is on now") always in words below it. Marigold stays reserved for "something is forming" (pools), not for a part. | class cards, Live Track, home |
| 94 | A legal hold on a money switch looked like any other row (flag console, 10 Oct) | **Adopt** `notice-danger` (sindoor) for the store-credit legal hold — staff must read it before switching; the rest of the console stays calm. | /admin/flags |
| 95 | A booked seat whose class still needs learners (checkout, 10 Oct) | **Adopt:** `notice-success` (leaf) only when the floor is met; below it the FORMING (marigold) notice "needs N more…", because the seat is held but the class is still gathering. "You're in." stays on marigold after paying (#brief). | class page, checkout |
| 96 | Headings unreadable: "letters jammed, word spaces gone" (owner, 12 Oct, phone screenshot of the partner home) | **Adopt (supersedes #58's condensed widths):** Anek Latin STAYS, at its NORMAL width for every heading (`font-stretch: 100%`) with NORMAL letter-spacing; the Inter-era negative tracking is removed and Tailwind `tight`/`tighter` no longer squeeze (`tailwind.config.ts`). Anek is already ~8% narrower than the system face, so condensing it to 80% and tightening it closed the word spaces. **Owner confirmed it reads properly now: "font, space is fixed — leave it".** Never condense or negatively track this face again. | every heading |

## The functional spec's open items (9 Oct, evening)

| # | Item | Decision |
|---|---|---|
| A1/A2 | Instalments page contradicts itself; "milestones" means two things | **Adopted:** one explanation by whether payment stages are declared; payment screens say "payment stages", class content says "parts". |
| A3 | Invoice prefix `MP/…`, supplier and GST fields | **Prefix settled (263):** new invoices are brand-neutral `IN/2627/0000001` and credit notes `CN/2627/0000001`, within GST rule 46(b)'s 16 characters; issued `MP/…` documents are never renumbered. **GST settled for now (264, owner: "GST should not show now as it is off"):** while `enableTaxOnInvoices` is off a new invoice carries no rate, tax, SAC or GSTIN and the page prints "Invoice", not "Tax invoice". **Still for the CA:** changing the series mid-year, the 16-character reading, and the supplier/GST wording for the day tax is switched on. No tax fields invented. The invoice has its `<h1>`. |
| A4 | Publishing outside a verified track | **Adopted — a real gap:** migration 260. |
| A7/A9 | Expired invite sends a joiner away; accepted looks fresh | **Adopted:** migration 261 + the invite page. |
| A8 | "Four of us want it" beside "Committed: 2" | **Declined:** the creator's own words; the live count is shown beside them and we do not rewrite people's text. |
| A10/A11 | Institutions pitch while off; series checkout button | **Adopted.** |
| A12 | One pattern for switched-off features | **Partly:** the pages the spec named; a full link sweep is listed for later. |
| A13/A19 | Name asked twice; flat track list at onboarding | **Adopted:** pre-filled; grouped by field like the landing. |
| A14 | Refund reason optional | **Owner decision:** the refund API requires a reason (≥3 characters); not changed on a money path without you. |
| A15/A17/A18 | Refund-terms wording, date formats, finance words | **Adopted.** |
| A16 | Native selects | **Adopted on the forms named** (bottom sheets on phones); a few long selects elsewhere remain native and are listed. |

## Outside review, 12 Oct 2026 (cvt-review + due diligence)

Checked against the code, not the screenshots: the screenshot set ran from 10 Oct, so several findings were already fixed by then.

| # | Finding | Decision |
|---|---|---|
| 97 | "1 of 12 joined" overlaps the seat circles | **Adopted, real bug:** the row's 6rem floor was less than twelve seats need, so `flex-wrap` kept the words beside a row that then overflowed. The floor is now computed from the seat count (`SeatFill`), so the words drop to their own line. |
| 98 | `--secondary` invisible on the canvas (1.021:1) | **Adopted:** `228 52% 91%`, the value #79 already gave `--accent`. |
| 99 | Card top strip recoloured, not removed | **Kept:** it is the per-track tag from the 8 Oct brief (colour on objects), already softened to a 74% tone on 8 Oct so it reads as a tag, not as the solid sindoor "now" signal. Removing it brings back the fade the owner rejected. |
| 100 | Devanagari font | **Declined after measuring:** the UI is English-only; the only Devanagari it shows is the "हिन्दी (Hindi)" language label on home and search. Shipping Anek Devanagari costs every home visitor 258 KB (the whole Latin face is 104 KB) to restyle one word every phone already renders in its own Devanagari face, and the Circles list's other scripts would still be system faces. Revisit if Hindi content becomes common. |
| 101 | Body text 16–17px on phones | **Owner decision: not changed** (owner, 12 Oct: font and spacing stay). |
| 102 | "View class" → a Join button | **Declined (as on 8 Oct):** the tap opens the class page, where the time, credential, refund terms and minimum are; "Join" would promise what the tap does not do. |
| 103 | Two raw file inputs | **No change needed:** the only file input is the styled `FileInput` (its native input is visually hidden); the count included the component and its comment. |
| 104 | Inter declared but unused | **Kept:** the one-line revert path for the face (`globals.css`); an unused `@font-face` downloads nothing. |
| 105 | States in titles ("(live now)", "— 3 milestones", "— 12 parts, join from where it is") | **Adopted:** seed and QA titles renamed (`qa-repair-demo-data.mjs` 2b); the page shows state from data. |
| 106 | Credit page example "chose to keep as balance" | **Adopted:** removed. |
| 107 | Series checkout links to `/trust` when the trust centre is off (a 404) | **Adopted:** the link renders only when `enableTrustCentre` is on. |
| — | "You're booked" below the minimum; "Verified elsewhere" on checkout; live room "no video"; "Outstanding" before due; "Strict" pre-ticked | **Already fixed** before the capture (see `sessions/[id]/page.tsx:539`, `live/page.tsx:281`). |

## Outside review, 13–14 Oct 2026 (pattern sweep + mobile craftsmanship)

| # | Finding | Decision |
|---|---|---|
| 108 | Examples, chips and hints ignored the person's field and named switched-off tracks | **Adopted, as one source** (`searchExample.ts`, `popularOutcomesFor`, migration 282) and a probe (`probe:field-examples`) so the next one is caught by a check, not by luck. |
| 109 | Learner home "Upcoming" shows an off-field, full class | **Corrected, then adopted in part:** "Upcoming" is the learner's own bookings, so a class they paid for must show, full or not. The real gap was the missing subtitle: now "Your upcoming classes — Classes you have booked." |
| 110 | Username error far from its button | **Adopted** (own message under the button, focus back to the field). |
| 111 | Class visibility label cut off on a phone | **Adopted:** short labels; the full meaning stays below; unlisted is never called private. |
| 112 | Long instructions inside placeholders | **Adopted as a rule:** the box gets a short example, guidance goes below it. Applied wherever the probe measured a misfit (name, institution, area of study, the landing search). |
| 113 | Search icon for notes | **Adopted for peers:** notes are not in this list; a single peer had the group icon. |
| 114 | Landing Search after four feature cards on a phone | **Adopted, phones only:** search first, the four points after it; desktop unchanged. |
| 115 | Search hero after a query; auth-page footer | **Adopted:** compact "Results for …" header once a query exists; compact footer on login, sign-up and recovery. |
| — | Anita's six credentials; flagging many unrelated qualifications; Next.js patch | **Owner: later** (14 Oct). Proof is already mandatory: a verification request needs a result document AND a government ID (`submitVerificationSchema`). |

## Guardrails kept

AA contrast for every text/tint pair; `probe:faded-controls` and `probe:visual-liveness` re-run after; no opacity on text or controls; dark theme untouched; brand colours remain runtime-editable.
