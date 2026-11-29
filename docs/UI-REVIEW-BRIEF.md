# LearnRelay — UI/UX review brief

**For a reviewer working from the screenshot pack.** Everything below is measured from the source on 29 Sep 2026, not estimated. Where a number is a judgement or is unverified, it says so.

> **Revision 2.** A first round of review has already been actioned — see
> §10 for exactly what changed and what the numbers were before. If you
> reviewed revision 1, the screenshots you have are stale.
>
> **The colour palette and the typeface are deliberately unchanged.** Both
> are brand decisions tied to the unsettled product name. Everything in §10
> was done without touching either, which is also a claim you can check.

---

## 1. What the product is

A **demand-led group-mentoring marketplace**, India-first, aimed at competitive-exam preparation (BPSC, SSC, CUET).

Two directions of travel, and the second is the unusual one:

1. A verified recent qualifier publishes a class; learners pool small payments to fill it.
2. **A learner posts an unmet need. It persists, attracts compatible learners, becomes viable, and then recruits a teacher.**

Judge the interface against (2) as much as (1). If the screens only read as "a course catalogue", that is itself a finding.

**Constraints that are settled and not open to redesign:**

- Money is integer paise; amounts render as `₹1,299`.
- Funds are held by a licensed payment aggregator, never by the platform. Copy must not imply otherwise.
- **Interface text is English only.** Localised vocabulary is a separate open question. Do not recommend Hindi UI strings.
- The product name is not settled. `LearnRelay` is a placeholder resolved from config, never hard-coded.
- One human = one profile; roles are memberships. The same person can be learner and mentor. A "switch role" control is deliberate, not redundant.

---

## 2. What you are looking at

**357 screenshots — 51 scenarios × 7 device profiles.**

| Profile group | Devices | Viewport widths |
|---|---|---|
| `ios/` (153) | iPhone SE, iPhone 13, iPad | 320, 390, 810 |
| `android/` (102) | Pixel 5, Galaxy S9 | 393, 360 |
| `desktop/` (102) | two breakpoints | 1280, 1920 |

Filenames are `<profile>/<device>/<NN>-<slug>.png`. Full-page captures, not viewport crops.

**Two honest limits on this evidence:**

- Captures **neutralise `position: sticky` and `position: fixed`** so a stitched full-page image doesn't repeat the header. Absolute positioning is preserved. So **sticky headers, floating bars and open overlays are not represented faithfully** — don't review those from stills.
- These are **device-emulated in Chromium/WebKit**, not real hardware. Nothing here establishes real iOS/Android behaviour, virtual-keyboard handling, safe areas, or installed-PWA layout.

---

## 3. ⚠️ Read this before filing anything as missing

Large parts of the product are **behind feature flags that are deliberately OFF**. Absent features are usually configuration, not omission.

| Flag | State | What is therefore absent or inert |
|---|---|---|
| `enablePayments` | **off** | Real checkout. Payment screens render in a sandbox mode. |
| `enableAssessments` | **off** | Exams and grading. |
| `enablePlatformFee` | **off** | Commission is zero by design, so a rate can be staged before it charges anyone. |
| `enableRefunds`, `enableEscrow` | **off** | Refund and escrow consoles. |
| `enableProfilePhotos` | **off** | **All avatars render as lettermarks.** This is the normal case, not a fallback. |
| `enableRuntimeBranding` | **off** | Runtime rename/repalette; compiled defaults shown. |
| `enableResearchStudies`, `enableCohorts` | **off** | Those sections. |

**The lettermark point matters for your review.** Photographs are optional, most people will never add one, and **no surface may nag or "complete-prompt" towards uploading one**. A photograph is explicitly *not* an identity claim — verification is a separate document review. Do not recommend profile-completion nudges tied to photos.

---

## 4. Colour

### Tokens (light theme, HSL)

| Token | Value | Role |
|---|---|---|
| `--background` | `242 38% 94%` | page canvas (lavender-tinted) |
| `--foreground` | `235 39% 13%` | body text (dark navy) |
| `--primary` | `244 58% 51%` → `#433acb` | brand / primary action |
| `--muted` | `232 32% 90%` | secondary surfaces |
| `--muted-foreground` | `235 22% 37%` | secondary text |
| `--success` | `152 60% 27%` | enrolment, confirmation |
| `--urgent` | `25 95% 33%` | act-now, warnings |
| `--destructive` | `0 72% 42%` | irreversible actions |
| `--border` | `231 25% 82%` | card and control edges |

Dark theme is a full parallel set.

### Measured contrast (WCAG sRGB relative luminance)

| Pair | Ratio | AA normal text (4.5:1) |
|---|---|---|
| Body on card | **17.68:1** | pass |
| Body on canvas | **14.81:1** | pass |
| Muted on muted surface | **6.13:1** | pass |
| Primary-foreground on primary | **7.04:1** | pass |
| Urgent-foreground on urgent | **4.82:1** | pass |
| Destructive-foreground on destructive | **5.81:1** | pass |
| Success-foreground on success | **5.28:1** | pass |
| **Input outline vs white card** | **~1.55:1** | **assess separately** — this is a boundary, not text, but check whether each field still reads as a control |

Text contrast is not the problem here. **Do not recommend a blanket saturation increase.**

### The colour finding we already know about

**96.5% of saturated pixels on the landing page sit in the 240–270° band** — Tailwind's default indigo/violet. There is effectively one hue in the product, and no secondary or semantic palette carrying meaning.

**A colour direction has deliberately not been chosen yet**, because it is tied to the unsettled product name. If you have a view, give it as options with trade-offs — not a single decree.

---

## 5. Typography

**There is no brand typeface.** The stack is `ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI"` — so it renders as Segoe UI on Windows, San Francisco on iOS, Roboto on Android. No Devanagari face is declared either, which matters because learner-authored content (a class title, a question) can already be Hindi.

### Weight distribution — counted across rendered components

| Class | Before rev 2 | **Now** |
|---|---|---|
| `font-extrabold` | 797 | **381** |
| `font-bold` | 243 | **547** |
| `font-semibold` | 296 | 225 |
| **`font-medium`** | **0** | **183** |
| `font-normal` | 6 | 6 |

A scripted, context-aware pass kept extrabold on the 165 real headings
(`text-2xl` and up) and demoted the other 416; 12px bold/semibold metadata
became medium. **A heading can now outrank a label, which it structurally
could not before.** Whether the resulting hierarchy is *right* is a fair
question for you — the previous state made the question unanswerable.

### Size distribution — still the weakest area

| Class | Uses |
|---|---|
| `text-sm` (14px) | **1,443** |
| `text-xs` (12px) | **805** |
| `text-base` (16px) | 18 |

**~80% of all text is still 12–14px.** Only form inputs moved to 16px, and
that was a bug fix rather than a design change: iOS Safari auto-zooms any
field below 16px and leaves the page zoomed. **The broader size scale has
not been addressed** and is open for your view.

**63 uppercase** usages remain, but the systematic ones are gone — see §10.

---

## 6. Components and sizes

| Component | Measured size | Note |
|---|---|---|
| `.btn` | **44px** min height | shared floor; `.btn-sm` returns to 44px on coarse pointers |
| `.input` | **44px** min height, **16px** text | full-width, 12px radius |
| Notification bell | **44 × 44** | recently raised from 36px |
| Mobile menu trigger | **44 × 44** | recently raised from 36px |
| Dialog close | **44 × 44** | was ~24 × 24; padding grew, the glyph did not |
| Icons | 20px glyph inside a 44px target | |

**Visual language:** 514 `rounded-*` usages, only **37 shadows** (cards separate by border and colour, not elevation — this is deliberate and worth keeping), **20 gradients**, **64 files** importing Lucide icons, **35 text arrows (`→`)** standing in for icons.

---

## 7. Every screen, grouped by workflow

**Discovery / entry (anonymous)** — `01-landing`, `25-signup`, `26-signup-partner`, `27-signin`, `28-signin-phone`, `50-privacy-public`

**Browse and search (learner)** — `02-discover`, `03-search`, `34-search-results` (mixed result types), `35-search-partner` (person by name), `42-wider-network` (external results with evidence)

**The pooling mechanic — the differentiator** — `29-pool-gathering` (below floor, the 0→1 surface), `30-pool-viable`, `31-pool-matched`, `32-pool-expired` (nobody charged), `33-demand-feed`, `49-pool-waiting-room`, `11-campaign-new`

**Class and purchase** — `04-class-paid`, `06-class-free`, `05-checkout`, `43-checkout-first-time`, `44-paid-confirmed`, `36-series-checkout`, `45-series-resumed`, `48-question-prejoin`

**Money after purchase** — `10-orders`, `38-order-invoice`, `37-order-tranches`, `39-withdraw-refund` (quote shown *before* committing)

**Delivery** — `07-live-room`, `09-progress`, `47-milestones-mixed` (12 parts: 3 done, 1 running, 8 to come), `21-notes`

**Assessment** — `40-assessments`, `46-assessment-result`

**Partner side** — `14-partner-home`, `15-partner-session`, `16-partner-earnings`

**Institution / group** — `17-cohorts`, `18-institutions`

**Account** — `12-settings-profile`, `13-settings-notify`, `08-notifications`, `51-privacy-controls`, `23-install`

**Trust and support** — `24-trust`, `22-support`

**Staff** — `19-admin-flags`, `20-admin-refunds`, `41-reconciliation`

---

## 8. Findings already open — please add to these, don't just re-find them

So your time goes on what we haven't seen:

1. **One hue.** 96.5% of saturated pixels in 240–270°; no semantic colour system. Colour direction deliberately unchosen.
2. **No brand typeface**, no Devanagari coverage.
3. **Weight and size hierarchy** — figures in §5.
4. **Card hierarchy is inverted.** The largest element on a class card is a decorative circle carrying no information, while the mentor's verified credential and the seat count — the trust asset and the core mechanic — are the smallest, greyest text. *A seat-fill progress bar has just been added; the decoration has not been removed.*
5. **Badge semantics.** `Free` and `You're in` were both green — a price and a status sharing one colour. *Free is now neutral.* Category badges are still the most colourful thing on a card, arguably backwards.
6. **`+7px` horizontal side-scroll** on 4 partner screens at 320px and 360px, from the mobile header action row. *A fix is in the tree but was not picked up by the server that took these shots — treat as unverified.*
7. **Eyebrow labels** — 66 uppercase micro-labels, roughly one per section.
8. **Filter bar** carries four controls plus an explicit Apply.
9. **"Nothing here for you?"** is arguably the best-designed element on Discover and sits in the sidebar, where it is seen last — on a platform with thin supply, it may be the most useful thing on the page.
10. **Dialog close target** ~24px against a 44px floor everywhere else.

---

## 9. What would help most

In rough priority:

1. **Does the pooling mechanic read?** Looking only at `29`–`33` and `49`, can you tell that a group is forming, how far off it is, and what happens if it doesn't fill? That mechanic is the business.
2. **Hierarchy per screen.** For each screen, name the one thing that should dominate, and say whether it does.
3. **Trust on money screens.** `05`, `36`, `38`, `39`, `44` — is it clear what is being charged, by whom, held by whom, and what happens on cancellation?
4. **Mobile first.** Most learners will be on a budget Android at 360px. Review `android/galaxy-s9/` before desktop.
5. **Where does it look templated, and precisely why?** "Generic" isn't actionable; "three cards share one container treatment for three different content types" is.

**When you report, please:** cite the exact filename, say whether a finding is a defect or a preference, and give the failure case. Distinguish *this is wrong* from *I would do it differently* — both are useful, but they get scheduled differently.

**Don't propose** anything requiring Hindi UI copy, photo-completion nudges, holding funds on-platform, or a wholesale rebrand — those are settled or blocked elsewhere.

---

## 10. What changed since revision 1

Actioned from the first round. Every item here is checkable in the current
screenshots.

| Change | Before | Now |
|---|---|---|
| **Gradient heroes** | landing, partner home and search each blended indigo→violet across 3–5 stops, with decorative haloes, circles and dashed connector lines | **one flat `hsl(245 58% 33%)`** on all three; decorative SVG removed |
| **Weight scale** | 797 extrabold, 0 medium | 381 extrabold, **183 medium** |
| **Eyebrow labels** | `11px extrabold uppercase tracking-widest` in brand colour, ~1 per section | sentence case, medium, normal tracking, muted |
| **Class card band** | 96px decorative band, the largest element on the card, printing the track name that a chip 8px below also printed | **6px hue rule**; the chip carries the name |
| **Detail-page hero** | same band | restored to full height — it is the image stand-in while photos are off |
| **Seat fill** | "2/10 joined" in 12px grey | **progress bar**, green once the floor is met, reading "2 of 10 joined" |
| **`Free` badge** | `success` green — the same colour as `You're in` | neutral; green now only ever means enrolled |
| **Dialog close** | ~24 × 24 | 44 × 44 |
| **Notification panel** | `w-80` anchored to the bell; **62px off-screen at 320px** | viewport-inset sheet below `sm`, bounded height, internal scroll |
| **Notification bell** | 🔔 emoji, OS-drawn, 36 × 36 | Lucide `Bell`, 44 × 44 |
| **Form inputs** | 14px — iOS auto-zoomed on focus | 16px |
| **Numerals** | proportional; ₹799 and ₹1,899 different widths | `tabular-nums` product-wide |
| **Headings** | default tracking at 30px+ | negative tracking on `h1` / `text-2xl`+ |

### Deliberately NOT changed

- **The brand hue.** Deepened within the same family — `245 63% 54%` →
  `244 58% 51%`, i.e. **less** saturated, not more. White on it now
  measures 7.90:1 against 7.02:1. No new colour was introduced and the
  hue moved by one degree; this is restraint, not a repalette. The
  frozen-token probe correctly failed on the change and has been
  re-frozen at the new value.
- **The typeface.** Still the system stack. An attempt to install Mukta and
  Anek side by side for comparison was reverted: `next/font` resolves under
  webpack but **not under Turbopack in this environment**, and every page
  returned 500. `globals.css` reads `var(--font-brand, …)`, so wiring a face
  later is one variable.
- **Card anatomy.** The mentor's face as the card anchor — the biggest
  single recommendation from round one — depends on both decisions above.

### Still open, and worth your attention

1. **~80% of text is still 12–14px.** Untouched apart from inputs.
2. **`CampaignCard` has no track rule**, so the "Gathering" cards at the
   bottom of Discover do not match the grid above them.
3. **Metric cards still carry decorative corner orbs.**
4. Filter bar: four controls plus an explicit Apply.
5. **"Nothing here for you?"** is still in the sidebar.
6. 35 text arrows (`→`) standing in for icons.
7. Category chips are arguably still the most colourful thing on a card.
