"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { RefundTier } from "@/lib/db";
import RefundTierCards, { type TierOption } from "@/components/payments/RefundTierCards";
import FormError from "@/components/common/FormError";
import DomainArtwork from "@/components/discovery/DomainArtwork";
import { useTerms } from "@/components/terminology/TerminologyProvider";
import SheetSelect from "@/components/ui/SheetSelect";
import StepHeading from "./StepHeading";

type Vertical = { key: string; label: string };

const MAX_ACTIVE_FREE = 3;

/** Rupees in the form, integer paise on the wire. Converted once, here. */
const toPaise = (rupees: string): number => Math.round(Number(rupees || "0") * 100);

/** `datetime-local` gives wall-clock with no zone; the server needs an instant. */
function toIsoWithOffset(local: string): string {
  return new Date(local).toISOString();
}

export default function NewSessionForm({
  verticals, defaultVertical, activeFreeCount, tiersEnabled, tiers, defaultTier, workshopsEnabled, webinarsEnabled,
  visibilityEnabled = false,
}: {
  /**
   * The tracks this partner may publish into — the ONLY list the Track
   * select offers. Decided by the page, never here: it is about to narrow to
   * the partner's verified tracks (migration 260 enforces the same rule in
   * the database).
   */
  verticals: Vertical[];
  defaultVertical: string;
  activeFreeCount: number;
  tiersEnabled: boolean;
  tiers: TierOption[];
  defaultTier: RefundTier;
  workshopsEnabled: boolean;
  webinarsEnabled: boolean;
  /** `enableSessionVisibility` (148). Off means every class is public. */
  visibilityEnabled?: boolean;
}) {
  const terms = useTerms();
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [verticalKey, setVerticalKey] = useState(defaultVertical || verticals[0]?.key || "");
  const [description, setDescription] = useState("");
  const [pricingChoice, setPricingChoice] = useState<"free" | "paid" | null>(null);
  const free = pricingChoice === "free";
  const [priceRupees, setPriceRupees] = useState("499");
  const [scheduledLocal, setScheduledLocal] = useState("");
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [floorLearners, setFloorLearners] = useState(3);
  const [capacity, setCapacity] = useState(20);
  const [mode, setMode] = useState<"video" | "audio" | "text">("video");
  const [experienceType, setExperienceType] = useState<"class" | "workshop" | "webinar">("class");
  /**
   * 148. Chosen at creation, not after.
   *
   * A batch created public and narrowed a minute later was public for that
   * minute — long enough to be crawled, recommended, or seen. A teacher
   * setting up their own students' class should never have to publish it
   * first.
   */
  const [visibility, setVisibility] = useState<"public" | "unlisted" | "roster">("public");
  const [preparation, setPreparation] = useState("");
  const [materials, setMaterials] = useState("");
  const [equipment, setEquipment] = useState("");
  const [safety, setSafety] = useState("");
  const [showcase, setShowcase] = useState(false);
  const [secondCamera, setSecondCamera] = useState(false);
  const [presenterLimit, setPresenterLimit] = useState(3);
  const [refundTier, setRefundTier] = useState<RefundTier>(defaultTier);
  const [busy, setBusy] = useState(false);
  const submitLock = useRef(false);
  const [error, setError] = useState<string | null>(null);
  /** Set only when the session published but the chosen tier did not save. */
  const [tierWarning, setTierWarning] = useState<{ sessionId: string; message: string } | null>(null);

  const atFreeLimit = free && activeFreeCount >= MAX_ACTIVE_FREE;
  const trackLabel = verticals.find((vertical) => vertical.key === verticalKey)?.label ?? "";
  const titlePlaceholder = verticalKey.toLowerCase().includes("sdet")
    ? "SDET — Selenium waits and flaky-test triage"
    : /bpsc|ssc|bank|upsc|gate|jee|neet|cuet|bhu|exam/i.test(verticalKey)
      ? `${trackLabel || "Exam"} answer structure — live walkthrough`
      : trackLabel ? `${trackLabel} — practical live session` : "Describe the outcome learners will achieve";

  /**
   * ⚠️  RESOLVED AFTER MOUNT, NOT DURING RENDER — AND IT ONLY BROKE ON iOS.
   *
   *     `Intl.DateTimeFormat().resolvedOptions().timeZone` during render
   *     runs on the SERVER too, where it resolves the server's zone. That
   *     is a hydration mismatch whenever the two differ, and it shipped as
   *     one: this page threw "Hydration failed because the server rendered
   *     text didn't match the client" on iPhone SE, iPhone 13 and iPad, and
   *     on NO Chromium device.
   *
   *     The reason it is Safari-only is the alias: WebKit answers
   *     `Asia/Calcutta` where Node answers `Asia/Kolkata`. Same zone, two
   *     IANA identifiers, different rendered string. `SessionTime`'s header
   *     already documents this exact trap — "'Asia/Kolkata' and
   *     'Asia/Calcutta' are the same zone with different identifiers" — and
   *     resolves after mount for the same reason. This form was written
   *     against the render path instead.
   *
   *     `null` until mounted, so server and client agree on the first
   *     paint. The label falls back to the declared profile zone, which is
   *     the honest thing to show before the browser has been asked.
   */
  const [viewerTz, setViewerTz] = useState<string | null>(null);
  useEffect(() => {
    setViewerTz(Intl.DateTimeFormat().resolvedOptions().timeZone);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // React state does not disable the button until the next render. This
    // synchronous lock closes the double-click/Enter-key gap immediately.
    if (submitLock.current) return;
    submitLock.current = true;
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          verticalKey,
          description: description.trim() || undefined,
          pricePaise: free ? 0 : toPaise(priceRupees),
          mode,
          language: "en",
          scheduledAt: toIsoWithOffset(scheduledLocal),
          durationMinutes,
          // Submit only ever runs on the client, so the effect above has
          // already fired. The fallback exists so a null can never reach the
          // API as the session's canonical zone -- that column is not
          // nullable and a wrong zone is a no-show.
          timezone: viewerTz ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
          floorLearners,
          capacity,
          experienceType,
          visibility,
          workshop: experienceType === "workshop" ? {
            preparation: preparation.trim() || undefined,
            materials: materials.split("\n").map((v) => v.trim()).filter(Boolean),
            equipment: equipment.split("\n").map((v) => v.trim()).filter(Boolean),
            safety: safety.trim() || undefined, showcase, secondCamera,
          } : undefined,
          webinar: experienceType === "webinar" ? { presenterLimit, chat: true, qna: true, polls: true } : undefined,
        }),
      });
      const json = await res.json();
      if (!json.ok) { setError(json.error.message); return; }

      const sessionId = json.data.session.id as string;

      // ⚠️  A SECOND CALL, NOT A SECOND CHANCE. The session now exists with
      //     no orders against it, so the tier is still freely settable — but
      //     if THIS call fails, the session is already published under
      //     whatever the database defaulted to (the most generous tier,
      //     which fails toward the learner, so nobody is shortchanged by
      //     the failure — only the mentor's chosen terms did not take). We
      //     stay on THIS page and say so, rather than navigating away with
      //     a message nothing downstream would ever read.
      if (!free && tiersEnabled && refundTier !== defaultTier) {
        const tierRes = await fetch("/api/refund-policies", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId, tier: refundTier }),
        });
        const tierJson = await tierRes.json();
        if (!tierJson.ok) {
          setTierWarning({ sessionId, message: tierJson.error.message });
          return;
        }
      }

      router.push(`/sessions/${sessionId}`);
    } catch {
      // No message on a network failure before (9 Oct 2026). Neutral words:
      // the class may already exist if only a later step failed.
      setError("Could not reach the server. Check your classes before trying again.");
    } finally {
      submitLock.current = false;
      setBusy(false);
    }
  }

  if (tierWarning) {
    return (
      <div className="card space-y-4 p-5">
        <p className="notice-warning p-4">
          <strong className="block font-bold">Published — but your refund terms did not save.</strong>
          {tierWarning.message} The class is selling under the default
          terms right now, not the ones you picked.
        </p>
        <div className="flex flex-wrap gap-2">
          <Link href={`/sessions/${tierWarning.sessionId}`} className="btn-primary">
            View the class
          </Link>
          <Link href="/mentor/refund-policy" className="btn-ghost">
            Fix the refund terms
          </Link>
        </div>
      </div>
    );
  }

  // Display only: a workshop or webinar adds one numbered section after the
  // first, so the numbers after it move up by one.
  const formatStep = experienceType === "workshop" || experienceType === "webinar" ? 1 : 0;

  return (
    // Numbered white sections, one decision each (design-system pass, 9 Oct),
    // on the page's indigo SectionPanel. ⚠️  The "Free class" checkbox must stay the FIRST checkbox in
    // the default (class) layout: `journey-ui.mjs › partner-publishes-class`
    // ticks `input[type="checkbox"]` `.first()`. The workshop checkboxes
    // only render for a workshop, as before.
    <form onSubmit={submit} className="space-y-5">
      <section className="card overflow-hidden p-0">
        {/* The chosen track's own rule, live as the track changes: the same
            6px tag the class card and class page will carry. */}
        {verticalKey && (
          <DomainArtwork
            rule
            verticalKey={verticalKey}
            verticalLabel={verticals.find((v) => v.key === verticalKey)?.label ?? ""}
          />
        )}
        <div className="p-5">
          <StepHeading step={1} title="About the class">
            What {terms.learnersLower} see first when they find it.
          </StepHeading>

          <div className="mt-4 space-y-4">
            <div>
              <label className="label" htmlFor="title">Title</label>
              <input id="title" className="input" value={title} maxLength={160} required
                onChange={(e) => setTitle(e.target.value)}
                placeholder={titlePlaceholder} />
            </div>

            {(workshopsEnabled || webinarsEnabled) && <div>
              <label className="label" htmlFor="experienceType">Experience type</label>
              <SheetSelect
                id="experienceType"
                label="Experience type"
                value={experienceType}
                onValueChange={(next) => setExperienceType(next as typeof experienceType)}
                groups={[{ options: [
                  { value: "class", label: "Interactive class" },
                  ...(workshopsEnabled ? [{ value: "workshop", label: "Hands-on workshop" }] : []),
                  ...(webinarsEnabled ? [{ value: "webinar", label: `${terms.webinar} / masterclass` }] : []),
                ] }]}
              />
              <p className="mt-1 text-sm text-muted-foreground">Booking and payment work the same for every format.</p>
            </div>}

            <div className="grid gap-4 sm:grid-cols-2">
              {/* Bottom sheets on a phone, native selects from 640px up
                  (SheetSelect). Same ids, same controlled state. */}
              <div>
                <label className="label" htmlFor="verticalKey">Track</label>
                <SheetSelect
                  id="verticalKey"
                  label="Track"
                  required
                  value={verticalKey}
                  onValueChange={setVerticalKey}
                  groups={[{ options: verticals.map((v) => ({ value: v.key, label: v.label })) }]}
                />
              </div>
              <div>
                <label className="label" htmlFor="mode">Mode</label>
                <SheetSelect
                  id="mode"
                  label="Mode"
                  value={mode}
                  onValueChange={(next) => setMode(next as typeof mode)}
                  groups={[{ options: [
                    { value: "video", label: "Video" },
                    { value: "audio", label: "Audio" },
                    { value: "text", label: "Text" },
                  ] }]}
                />
              </div>
            </div>

            <div>
              <label className="label" htmlFor="description">What will you cover? (optional)</label>
              <textarea id="description" className="input min-h-20" value={description}
                maxLength={2000} onChange={(e) => setDescription(e.target.value)} />
            </div>
          </div>
        </div>
      </section>

      {experienceType === "workshop" && <section className="card p-5">
        <StepHeading step={2} title="Hands-on preparation">Works for cooking, repair, craft, solar, fitter and other practical sessions.</StepHeading>
        <div className="mt-4 space-y-4">
          <div>
            <label className="label" htmlFor="preparation">Before the workshop</label>
            <textarea id="preparation" className="input min-h-20" value={preparation} onChange={(e)=>setPreparation(e.target.value)} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="materials">Materials / ingredients — one per line</label>
              <textarea id="materials" className="input min-h-24" value={materials} onChange={(e)=>setMaterials(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="equipment">Equipment — one per line</label>
              <textarea id="equipment" className="input min-h-24" value={equipment} onChange={(e)=>setEquipment(e.target.value)} />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="safety">Safety / setup guidance</label>
            <textarea id="safety" className="input min-h-20" value={safety} onChange={(e)=>setSafety(e.target.value)} />
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-foreground">
            <label className="flex min-h-11 cursor-pointer items-center gap-2">
              <input type="checkbox" className="h-5 w-5 accent-[hsl(var(--primary))]" checked={showcase} onChange={(e)=>setShowcase(e.target.checked)} />
              {terms.learners} may show their result
            </label>
            <label className="flex min-h-11 cursor-pointer items-center gap-2">
              <input type="checkbox" className="h-5 w-5 accent-[hsl(var(--primary))]" checked={secondCamera} onChange={(e)=>setSecondCamera(e.target.checked)} />
              Second camera recommended
            </label>
          </div>
        </div>
      </section>}

      {experienceType === "webinar" && <section className="card p-5">
        <StepHeading step={2} title={`${terms.webinar} controls`}>Your audience watches and joins in through Q&A, polls and chat.</StepHeading>
        <div className="mt-4">
          <label className="label" htmlFor="presenterLimit">Maximum presenters</label>
          <input id="presenterLimit" type="number" min={1} max={8} className="input max-w-28" value={presenterLimit} onChange={(e)=>setPresenterLimit(Number(e.target.value)||3)} />
        </div>
      </section>}

      {/* Money stays plain: a white section and the existing fields, no tint. */}
      <section className="card p-5">
        <StepHeading step={2 + formatStep} title="Price">
          Keep it free, or set what each {terms.learnerLower} pays.
        </StepHeading>

        <fieldset className="mt-3">
          <legend className="sr-only">Choose whether this class is free or paid</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border p-3 text-sm font-semibold text-foreground">
              <input type="radio" name="pricing" value="free" checked={pricingChoice === "free"}
                onChange={() => setPricingChoice("free")}
                className="h-5 w-5 accent-[hsl(var(--primary))]" />
              Free class
            </label>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border p-3 text-sm font-semibold text-foreground">
              <input type="radio" name="pricing" value="paid" checked={pricingChoice === "paid"}
                onChange={() => setPricingChoice("paid")}
                className="h-5 w-5 accent-[hsl(var(--primary))]" />
              Paid class
            </label>
          </div>
          {pricingChoice === null && (
            <p className="mt-2 text-sm text-muted-foreground">Choose one before publishing.</p>
          )}
          {pricingChoice === "free" ? (
            <p className="mt-2 text-sm text-muted-foreground">
              No payment step for anyone. {activeFreeCount} of {MAX_ACTIVE_FREE} free
              classes currently running.
            </p>
          ) : pricingChoice === "paid" ? (
            <div className="mt-3">
              <label className="label" htmlFor="price">Price per learner (₹)</label>
              <input id="price" className="input" type="number" min={1} step={1}
                value={priceRupees} onChange={(e) => setPriceRupees(e.target.value)} />
              <p className="mt-1 text-sm text-muted-foreground">
                {terms.learners} see this price and the refund terms before they pay.
                {/* 284: true under both business models. Who collects and who
                    pays you is on your payouts page, from the setting. */}
                {" "}You are paid your share after the class.
              </p>

              {/* ⚠️  CHOSEN HERE, NOT ON A SEPARATE SCREEN VISITED LATER. This
                  used to say "set your terms under Refund terms" and leave —
                  so a mentor could publish, and a learner could see, a price
                  with no refund terms behind it yet. `enableRefundTermsAtCreation`. */}
              {/* ⚠️  THE WHOLE BOX GOES when there is no tier to choose. An
                  earlier pass kept a sentence here explaining which terms
                  applied; the box, its heading and that sentence are all
                  gone now. A mentor with no decision to make should not be
                  shown a decision they cannot make. What a LEARNER is told
                  is unchanged and lives on the checkout and withdrawal
                  screens, which is where it matters. */}
              {tiersEnabled && (
                <div className="mt-4 border-t border-border pt-4">
                  <p className="label mb-2">Refund terms</p>
                  <RefundTierCards
                    options={tiers}
                    value={refundTier}
                    onChange={setRefundTier}
                  />
                  <p className="mt-2 text-sm text-muted-foreground">
                    Whatever you choose, a class that does not happen is
                    always refunded in full.
                  </p>
                </div>
              )}
            </div>
          ) : null}
        </fieldset>
      </section>

      <section className="card p-5">
        <StepHeading step={3 + formatStep} title="When it runs">
          Set the start in your own time. Each {terms.learnerLower} also sees it in theirs.
        </StepHeading>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="when">Starts</label>
            <input id="when" className="input" type="datetime-local" required
              value={scheduledLocal} onChange={(e) => setScheduledLocal(e.target.value)} />
            {/* "detecting" rather than a guess: naming the wrong zone to the
                person setting the start time is how a class gets scheduled an
                hour out. It resolves on the next tick. */}
            <p className="mt-1 text-sm text-muted-foreground">
              Your timezone: {viewerTz ?? "detecting…"}
            </p>
          </div>
          <div>
            <label className="label" htmlFor="duration">Duration (minutes)</label>
            <input id="duration" className="input" type="number" min={10} max={480}
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(Number(e.target.value) || 60)} />
          </div>
        </div>
      </section>

      <section className="card p-5">
        <StepHeading step={4 + formatStep} title="Seats">
          The class runs once the minimum have joined. Capacity is the most it will take.
        </StepHeading>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="floor">Minimum learners</label>
            <input id="floor" className="input" type="number" min={1} max={100}
              value={floorLearners}
              onChange={(e) => setFloorLearners(Number(e.target.value) || 1)} />
          </div>
          <div>
            <label className="label" htmlFor="capacity">Capacity</label>
            <input id="capacity" className="input" type="number" min={1} max={500}
              value={capacity} onChange={(e) => setCapacity(Number(e.target.value) || 20)} />
          </div>
        </div>

        {/* 148. Only rendered when the control exists — a select that cannot
            be honoured is worse than no select. The wording avoids calling
            `unlisted` private: it keeps the class out of discovery and search,
            and anyone with the link can still open it. */}
        {visibilityEnabled && (
          <div className="mt-4 border-t border-border pt-4">
            <label className="label" htmlFor="visibility">Who can find this class</label>
            <SheetSelect
              id="visibility"
              label="Who can find this class"
              value={visibility}
              onValueChange={(next) => setVisibility(next as typeof visibility)}
              groups={[{ options: [
                // Short enough to read whole in a phone's closed select (review,
                // 13 Oct: it was cut to "Anyone — listed in discovery a…" on a
                // privacy setting). The full meaning is the line below the box.
                { value: "public", label: "Anyone — in Search and Discover" },
                { value: "unlisted", label: "Link only — not listed" },
                { value: "roster", label: "My group only" },
              ] }]}
            />
            <p className="mt-1 text-sm text-muted-foreground">
              {visibility === "public"
                ? "Learners can find this by browsing or searching."
                : visibility === "unlisted"
                  ? "Kept out of discovery, search and search engines. Anyone you send the link to can open it — and so can anyone they forward it to."
                  : "Only your cohort and people already holding a seat can open it, even with the link. You can change this later."}
            </p>
          </div>
        )}
      </section>

      {atFreeLimit && (
        <p className="notice-warning font-semibold">
          You already have {MAX_ACTIVE_FREE} free classes running. Complete
          one before publishing another.
        </p>
      )}

      {error && <FormError>{error}</FormError>}

      <button type="submit" className="btn-primary w-full"
        disabled={busy || pricingChoice === null || atFreeLimit || title.length < 3 || !scheduledLocal}>
        {busy ? "Publishing…" : "Publish class"}
      </button>
    </form>
  );
}
