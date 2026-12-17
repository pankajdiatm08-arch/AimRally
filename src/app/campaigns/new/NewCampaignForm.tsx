"use client";
import { useTerms } from "@/components/terminology/TerminologyProvider";
/**
 * Prices are entered in RUPEES and converted to integer paise exactly once,
 * here at the boundary. Rule 1 is that money is integer paise everywhere
 * inside; asking a learner to type "9900" for ₹99 would be absurd, so the
 * conversion has to live somewhere, and one place is safer than several.
 */
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { suggestVertical } from "@/lib/campaigns/suggestVertical";
import FormError from "@/components/common/FormError";
import DomainArtwork from "@/components/discovery/DomainArtwork";
import SeatFill from "@/components/sessions/SeatFill";
import SheetSelect from "@/components/ui/SheetSelect";

type Vertical = { key: string; label: string };

/**
 * A numbered section opening: the number on a SOLID indigo chip (colour
 * pass, 9 Oct — the pale tint chip was one more faded thing), then the
 * heading and its one line. The number is `aria-hidden` because it is a
 * reading aid, not part of the heading.
 */
function StepHeading({ step, title, children }: { step: number; title: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary text-sm font-bold text-primary-foreground">
        {step}
      </span>
      <div className="min-w-0">
        <h2 className="text-lg font-bold leading-tight">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{children}</p>
      </div>
    </div>
  );
}

const toPaise = (rupees: string): number => Math.round(Number(rupees || "0") * 100);

export default function NewCampaignForm({ verticals, defaultTitle, defaultVerticalKey, poolSignalId }: { verticals: Vertical[]; defaultTitle?: string; defaultVerticalKey?: string; poolSignalId?: string | null }) {
  const terms = useTerms();
  const router = useRouter();
  const [title, setTitle] = useState(defaultTitle ?? "");
  /**
   * ⚠️  THIS USED TO DEFAULT TO `verticals[0]?.key`, WHICH IS BPSC.
   *
   *     So "Forward Deployment Engineer interview prep" was created as a
   *     BPSC pool — reported from the screenshot set. A plausible wrong
   *     value gets submitted where a blank one gets filled in, and demand
   *     filed under the wrong track never aggregates with its own kind,
   *     which is the mechanic the product is built on.
   *
   *     Now: an explicit default is honoured, a confident inference from
   *     the title is offered WITH its reason shown, and anything else
   *     starts empty and asks. The select is `required`, so empty cannot
   *     be submitted.
   */
  const [verticalKey, setVerticalKey] = useState(
    defaultVerticalKey && verticals.some((v) => v.key === defaultVerticalKey)
      ? defaultVerticalKey
      : suggestVertical(defaultTitle ?? "", verticals)?.key ?? ""
  );
  /** Whether the learner has taken the track into their own hands. */
  const [trackTouched, setTrackTouched] = useState(false);

  // Re-offer as they type the title, until they choose for themselves.
  const suggestion = suggestVertical(title, verticals);
  const suggestedKey = suggestion?.key ?? "";

  /*
   * Adopt the suggestion only while the learner has not touched the field.
   * The moment they pick a track, their choice is final and no amount of
   * retyping the title may quietly move it — silently overriding a
   * deliberate choice is the same class of bug as silently defaulting.
   */
  useEffect(() => {
    if (trackTouched) return;
    setVerticalKey(suggestedKey);
  }, [suggestedKey, trackTouched]);

  const showingSuggestion =
    !trackTouched && suggestion != null && suggestion.key === verticalKey;
  const [description, setDescription] = useState("");
  const [free, setFree] = useState(false);
  const [priceRupees, setPriceRupees] = useState("1000");
  const [floorLearners, setFloorLearners] = useState(5);
  const [mentorSlots, setMentorSlots] = useState(1);
  const [expiresInDays, setExpiresInDays] = useState(30);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const perLearnerPaise = free ? 0 : toPaise(priceRupees);
  // A free pool is gated on headcount, so its money marker must be zero.
  const viabilityPaise = free ? 0 : perLearnerPaise * floorLearners;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          verticalKey,
          description: description.trim() || undefined,
          perLearnerPaise,
          viabilityPaise,
          floorLearners,
          mentorSlots,
          expiresInDays,
        }),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error.message);
        return;
      }
      // Best-effort: the campaign already exists either way; a failure to
      // link back to the pool request that inspired it must not block navigation.
      if (poolSignalId) {
        await fetch(`/api/pool-requests/${poolSignalId}/link`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ campaignId: json.data.campaign.id }),
        }).catch(() => {});
      }
      router.push(`/campaigns/${json.data.campaign.id}`);
    } catch {
      // A network or JSON failure used to fall through with no message at
      // all — the button simply came back (9 Oct 2026).
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    // Three numbered white sections, one decision each (design-system pass,
    // 9 Oct): what, what it costs, how big it must get. They sit on the
    // page's indigo SectionPanel, never straight on the grey canvas.
    // The field ids,
    // the order of the checkbox and the textarea, and the one submit are
    // what `journey-ui.mjs › campaign-create` drives, and they are unchanged.
    <form onSubmit={submit} className="space-y-5">
      <section className="card overflow-hidden p-0">
        {/* The chosen track's own rule, live as the track changes: the same
            6px tag the pool's card and page will carry. */}
        {verticalKey && (
          <DomainArtwork
            rule
            verticalKey={verticalKey}
            verticalLabel={verticals.find((v) => v.key === verticalKey)?.label ?? ""}
          />
        )}
        <div className="p-5">
          <StepHeading step={1} title="What you want to learn">
            Name it the way you would search for it.
          </StepHeading>

          <div className="mt-4 space-y-4">
            <div>
              <label className="label" htmlFor="title">What do you want taught?</label>
              <input id="title" className="input" value={title} maxLength={160} required
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Forward Deployment Engineer interview prep" />
            </div>

            <div>
              <label className="label" htmlFor="verticalKey">Track</label>
              {/*
                An empty first option so nothing is preselected by accident.
                `required` makes the browser refuse it, which is the correct
                outcome for a need that does not fit any existing track — the
                person says so, rather than the form deciding for them.
                A bottom sheet on a phone, the native select from 640px up
                (SheetSelect); same id, same controlled value, same handler.
              */}
              <SheetSelect
                id="verticalKey"
                label="Track"
                required
                value={verticalKey}
                onValueChange={(next) => { setTrackTouched(true); setVerticalKey(next); }}
                describedBy={showingSuggestion ? "track-reason" : undefined}
                groups={[{ options: [{ value: "", label: "Choose a track…" }, ...verticals.map((v) => ({ value: v.key, label: v.label }))] }]}
              />

              {/* The inference is stated, never silent. */}
              {showingSuggestion && (
                <p id="track-reason" className="mt-1 text-sm text-muted-foreground">
                  Suggested: {suggestion.reason} Change it if that is not right.
                </p>
              )}
              {!trackTouched && verticalKey === "" && title.trim().length > 0 && (
                <p className="mt-1 text-sm text-muted-foreground">
                  Pick the closest track.
                </p>
              )}
            </div>

            <div>
              <label className="label" htmlFor="description">Anything a {terms.partnerLower} should know (optional)</label>
              <textarea id="description" className="input min-h-20" value={description}
                maxLength={2000} onChange={(e) => setDescription(e.target.value)} />
            </div>
          </div>
        </div>
      </section>

      <section className="card p-5">
        <StepHeading step={2} title="Price">
          Make it free, or set one price that every {terms.learnerLower} pays.
        </StepHeading>

        <div className="mt-3">
          <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-semibold text-foreground">
            <input type="checkbox" checked={free} onChange={(e) => setFree(e.target.checked)}
              className="h-5 w-5 accent-[hsl(var(--primary))]" />
            This is a free class
          </label>
          {!free ? (
            <div className="mt-3">
              <label className="label" htmlFor="price">Price per learner (₹)</label>
              <input id="price" className="input" type="number" min={1} step={1}
                value={priceRupees} onChange={(e) => setPriceRupees(e.target.value)} />
              <p className="mt-1 text-sm text-muted-foreground">
                Everyone pays the same. The price locks when a {terms.partnerLower} takes it on.
              </p>
            </div>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">
              No payment is needed to join.
            </p>
          )}
        </div>
      </section>

      <section className="card p-5">
        <StepHeading step={3} title="Group size and deadline">
          How many people it needs to run, and how long it stays open.
        </StepHeading>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="floor">Minimum learners to run</label>
            <input id="floor" className="input" type="number" min={1} max={100}
              value={floorLearners}
              onChange={(e) => setFloorLearners(Number(e.target.value) || 1)} />
          </div>
          <div>
            <label className="label" htmlFor="expiry">Close after (days)</label>
            <input id="expiry" className="input" type="number" min={1} max={90}
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(Number(e.target.value) || 30)} />
          </div>
          <div>
              <label className="label" htmlFor="mentorSlots">Learning Partner slots</label>
            <input id="mentorSlots" className="input" type="number" min={1} max={10}
              value={mentorSlots}
              onChange={(e) => setMentorSlots(Number(e.target.value) || 1)} />
            <p className="mt-1 text-sm text-muted-foreground">
              Choose how many Learning Partners this request needs. You can ask for more before delivery starts.
            </p>
          </div>
        </div>

        {/* A preview of the pool page's own seat row, drawn from the number
            just typed. `enrolled={1}` because the originator is the first
            committed learner (`createCampaign`). `meetsFloor` is omitted, so
            it can only ever show as forming: the form decides nothing. The
            large seats only while they fit a 360px screen. On the forming
            tint, because a pool gathering is exactly what marigold means. */}
        <div className="mt-4 rounded-xl border border-forming-deep/30 bg-forming-tint p-4 text-foreground">
          <p className="text-sm font-semibold text-forming-deep">Preview</p>
          <SeatFill
            className="mt-2"
            size={floorLearners <= 10 ? "lg" : "sm"}
            enrolled={1}
            capacity={Math.max(floorLearners, 1)}
            floor={floorLearners}
          />
          <p className="mt-2 text-sm text-foreground">
            Your seat is included. The remaining seats fill as people join.
          </p>
        </div>

        {/* What the organiser is building towards, so it reads as a figure,
            not a footnote (7 Oct UI review). On the indigo tint it always
            had, ink at full strength; the conversion is untouched. */}
        {!free && (
          <p className="mt-4 rounded-xl border border-primary/20 bg-accent p-3 text-sm text-accent-foreground">
            A {terms.partnerLower} sees this as worth <strong className="amount">₹{(viabilityPaise / 100).toLocaleString("en-IN")}</strong>{" "}
            once {floorLearners} learners join.
          </p>
        )}
      </section>

      {error && <FormError>{error}</FormError>}

      {/* Marigold: this is the one action on the screen that makes a group
          form (COLOUR_DECISIONS #34). */}
      <button type="submit" className="btn-accent w-full" disabled={busy || title.length < 3}
        aria-describedby={title.length < 3 ? "create-pool-why-disabled" : undefined}>
        {busy ? "Creating…" : "Create learning pool and invite peers"}
      </button>
      {/* A disabled button says why (UI review): it used to just sit there grey. */}
      {!busy && title.length < 3 && (
        <p id="create-pool-why-disabled" className="text-center text-sm text-muted-foreground">
          Say what you want taught (at least 3 characters) to continue.
        </p>
      )}
    </form>
  );
}
