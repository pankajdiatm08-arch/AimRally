"use client";
/**
 * The mentor side of a demand campaign: accept the pool, then confirm it
 * into a scheduled session.
 *
 * ⚠️  BOTH STEPS HAD A WORKING ENDPOINT AND NO CALLER ANYWHERE IN THE UI.
 *     `POST /api/campaigns/[id]/accept` and `POST /api/campaigns/[id]/confirm`
 *     existed, were correct, and there was no button, form, or link that
 *     reached either — so a demand campaign could never become a session
 *     through the product itself, only by calling the API directly. Found
 *     while wiring refund terms into this same moment.
 *
 * ⚠️  REFUND TERMS ARE CHOSEN HERE, AT CONFIRMATION — not on a separate
 *     screen visited afterwards. This is the moment the price and the
 *     mentor are both fixed, which is the same moment session creation
 *     asks the question.
 */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { HandHeart } from "lucide-react";
import type { RefundTier } from "@/lib/db";
import RefundTierCards, { type TierOption } from "@/components/payments/RefundTierCards";
import SheetSelect from "@/components/ui/SheetSelect";
import SectionPanel from "@/components/layout/SectionPanel";

export default function CampaignMentorActions({
  campaignId,
  verticalKey,
  verticalLabel,
  free,
  status,
  isAssignedMentor,
  eligibleToAccept,
  verificationNote,
  tiersEnabled,
  tiers,
  defaultTier,
  choiceMode = false,
  myOffer = null,
  invitedMe = false,
}: {
  campaignId: string;
  verticalKey: string;
  verticalLabel: string;
  free: boolean;
  status: string;
  /** This campaign's mentor is the signed-in viewer. */
  isAssignedMentor: boolean;
  /** The database says this viewer may take (or offer to teach) this pool. */
  eligibleToAccept: boolean;
  /** Set when a mentor is signed in but cannot accept — says why. */
  verificationNote: string | null;
  tiersEnabled: boolean;
  tiers: TierOption[];
  defaultTier: RefundTier;
  /** 265. The pool's creator chooses its partner: offer, do not accept. */
  choiceMode?: boolean;
  /** 265. The viewer's own open offer on this pool. */
  myOffer?: { id: string; outline: string } | null;
  /** 265. The creator asked this partner to offer. */
  invitedMe?: boolean;
}) {
  const router = useRouter();
  const [outline, setOutline] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [scheduledLocal, setScheduledLocal] = useState("");
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [mode, setMode] = useState<"video" | "audio" | "text">("video");
  const [refundTier, setRefundTier] = useState<RefundTier>(defaultTier);
  /**
   * ⚠️  THIRD SITE OF THE SAME iOS-ONLY HYDRATION BUG. See the long note in
   *     `mentor/sessions/new/NewSessionForm.tsx`.
   *
   *     Resolving the zone during render runs it on the server too, and
   *     WebKit answers `Asia/Calcutta` where Node answers `Asia/Kolkata` —
   *     same zone, different identifier, different rendered string, so
   *     hydration fails on Safari and nowhere else.
   *
   *     This one was NOT caught by the device sweep, because `/campaigns/[id]`
   *     is a dynamic route and the screenshot set only walks static ones.
   *     Found by grepping for the pattern after the first two.
   *
   *     `AdvisoryRequestForm` and `OfflineConsultingForm` compute the zone
   *     the same way and are deliberately left alone: they only put it in a
   *     request body, never into the DOM, so there is no rendered text for
   *     the two engines to disagree about.
   */
  const [viewerTz, setViewerTz] = useState<string | null>(null);
  useEffect(() => {
    setViewerTz(Intl.DateTimeFormat().resolvedOptions().timeZone);
  }, []);

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/accept`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ outline: outline.trim() }),
      });
      const json = await res.json();
      if (!json.ok) { setError(json.error.message); return; }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  /** 265. An offer is the plan, never a price — the members' price is set. */
  async function offer() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/offers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ outline: outline.trim() }),
      });
      const json = await res.json();
      if (!json.ok) { setError(json.error.message); return; }
      setOutline("");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function withdrawOffer(offerId: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/offers/${offerId}`, { method: "DELETE" });
      const json = await res.json();
      if (!json.ok) { setError(json.error.message); return; }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function confirm(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scheduledAt: new Date(scheduledLocal).toISOString(),
          durationMinutes,
          // Client-only submit path; fallback keeps a null out of the
          // non-nullable canonical-zone column.
          timezone: viewerTz ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
          mode,
        }),
      });
      const json = await res.json();
      if (!json.ok) { setError(json.error.message); return; }

      const sessionId = json.data.session.id as string;

      if (!free && tiersEnabled && refundTier !== defaultTier) {
        const tierRes = await fetch("/api/refund-policies", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId, tier: refundTier }),
        });
        const tierJson = await tierRes.json();
        if (!tierJson.ok) {
          setError(
            `Scheduled — but your refund terms did not save: ${tierJson.error.message}. ` +
            "It is selling under the default terms; change it from Refund terms."
          );
          router.refresh();
          return;
        }
      }

      router.push(`/sessions/${sessionId}`);
    } finally {
      setBusy(false);
    }
  }

  // ── Not yet accepted by anybody, and open to mentors ──
  if (status === "open_to_mentors") {
    if (!eligibleToAccept) {
      // ⚠️  A form that cannot succeed is not offered. If a mentor is
      //     signed in but not verified in this track, they are told exactly
      //     that instead of being handed a button that will fail — the same
      //     reasoning as refusing to show a co-mentor invite to somebody who
      //     cannot accept it.
      return verificationNote ? (
        <div className="card mt-6 border border-urgent/30 bg-urgent/10 p-4 text-sm text-urgent">
          {verificationNote}
        </div>
      ) : null;
    }

    /*
     * ⚠️  265: WHILE THE CREATOR CHOOSES, THERE IS NO "ACCEPT". A partner
     *     offers their plan and the person who started the pool decides.
     *     Off, everything below this block is exactly as it was.
     */
    if (choiceMode) {
      return (
        <SectionPanel
          id="offer-to-teach"
          className="mt-6"
          tone="forming"
          icon={HandHeart}
          title={myOffer ? "Your offer to teach this pool" : "Offer to teach this pool"}
          description={
            myOffer
              ? "The person who started it chooses who teaches it. You will get a message either way."
              : "The person who started this pool chooses who teaches it. The price is already set for every learner — your offer is your plan."
          }
        >
          {invitedMe && !myOffer && (
            <p className="mb-3 text-sm font-semibold">The person who started this pool invited you to offer.</p>
          )}
          {myOffer ? (
            <div className="card p-4">
              <p className="label">Your plan</p>
              <p className="mt-1 whitespace-pre-line text-sm">{myOffer.outline}</p>
              <button
                type="button"
                className="btn-secondary mt-3"
                onClick={() => { if (myOffer) void withdrawOffer(myOffer.id); }}
                disabled={busy}
              >
                {busy ? "Withdrawing…" : "Withdraw my offer"}
              </button>
            </div>
          ) : (
            <div className="card p-4">
              <label className="label" htmlFor="offer-outline">What you will teach, part by part</label>
              <textarea
                id="offer-outline"
                className="input min-h-24"
                value={outline}
                maxLength={4000}
                onChange={(e) => setOutline(e.target.value)}
                aria-describedby="offer-outline-requirement"
                placeholder="1. Diagnostic class 2. Weak-area drills 3. Full mock and review"
              />
              <p
                id="offer-outline-requirement"
                className={`mt-1 text-xs ${outline.trim().length < 10 ? "font-semibold text-urgent" : "text-muted-foreground"}`}
              >
                {outline.trim().length < 10
                  ? `Write at least ${10 - outline.trim().length} more character${10 - outline.trim().length === 1 ? "" : "s"} — the group reads this before choosing.`
                  : "The group reads this before choosing."}
              </p>
              <button
                type="button"
                className="btn-primary mt-3"
                onClick={() => void offer()}
                disabled={busy || outline.trim().length < 10}
              >
                {busy ? "Sending…" : "Send my offer"}
              </button>
            </div>
          )}
          {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
        </SectionPanel>
      );
    }

    return (
      <div className="card mt-6 p-5">
        <p className="font-bold">Accept this learning pool</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Accepting locks the price for every learner already committed and
          asks them to pay. Describe what you will deliver — this is shown
          to them before they do.
        </p>
        <label className="label mt-4" htmlFor="outline">What you will teach, part by part</label>
        <textarea
          id="outline"
          className="input min-h-24"
          value={outline}
          maxLength={4000}
          onChange={(e) => setOutline(e.target.value)}
          aria-describedby="outline-requirement"
          placeholder="1. Diagnostic class 2. Weak-area drills 3. Full mock and review"
        />
        {/* ⚠️  A DISABLED BUTTON MUST SAY WHY. This one needs ten characters of
            outline and said so nowhere, so it read as broken — the commonest
            way a working control looks like a bug. The requirement is stated
            before the attempt, and the button is only the last step. */}
        <p
          id="outline-requirement"
          className={`mt-1 text-xs ${outline.trim().length < 10 ? "font-semibold text-urgent" : "text-muted-foreground"}`}
        >
          {outline.trim().length < 10
            ? `Write at least ${10 - outline.trim().length} more character${10 - outline.trim().length === 1 ? "" : "s"} — learners read this before they pay.`
            : "Learners read this before they pay."}
        </p>
        <button
          type="button"
          className="btn-primary mt-3"
          onClick={() => void accept()}
          disabled={busy || outline.trim().length < 10}
        >
          {busy ? "Accepting…" : "Accept and lock the price"}
        </button>
        {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
      </div>
    );
  }

  // ── Accepted by ME, not yet scheduled ──
  if (status === "mentor_accepted" && isAssignedMentor) {
    return (
      <form onSubmit={confirm} className="card mt-6 space-y-4 p-5">
        <div>
          <p className="font-bold">Schedule and confirm</p>
          <p className="mt-1 text-sm text-muted-foreground">
            The last step. Every committed learner sees this the moment you
            confirm it.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="camp-when">Starts</label>
            <input
              id="camp-when" className="input" type="datetime-local" required
              value={scheduledLocal} onChange={(e) => setScheduledLocal(e.target.value)}
            />
            <p className="mt-1 text-xs text-muted-foreground">
              Your timezone: {viewerTz ?? "detecting…"}
            </p>
          </div>
          <div>
            <label className="label" htmlFor="camp-duration">Duration (minutes)</label>
            <input
              id="camp-duration" className="input" type="number" min={10} max={480}
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(Number(e.target.value) || 60)}
            />
          </div>
        </div>

        <div>
          <label className="label" htmlFor="camp-mode">Mode</label>
          <SheetSelect
            id="camp-mode" label="Mode" value={mode}
            onValueChange={(next) => setMode(next as typeof mode)}
            groups={[{ options: [{ value: "video", label: "Video" }, { value: "audio", label: "Audio" }, { value: "text", label: "Text" }] }]}
          />
        </div>

        {/* Absent, not explained — see the note in
            mentor/sessions/new/NewSessionForm.tsx. */}
        {!free && tiersEnabled && (
          <div className="rounded-xl border border-border p-4">
            <p className="label mb-2">Refund terms for {verticalLabel}</p>
            <RefundTierCards options={tiers} value={refundTier} onChange={setRefundTier} />
            <p className="mt-2 text-xs text-muted-foreground">
              A class that never happens is always refunded in full,
              whatever you choose here.
            </p>
          </div>
        )}

        <button type="submit" className="btn-primary w-full" disabled={busy || !scheduledLocal}>
          {busy ? "Confirming…" : "Confirm and notify learners"}
        </button>

        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </form>
    );
  }

  return null;
}
