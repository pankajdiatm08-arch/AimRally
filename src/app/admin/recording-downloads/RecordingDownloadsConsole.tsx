"use client";

import { useState } from "react";
import type {
  RecordingDownloadAdminOffer,
  RecordingDownloadSettings,
} from "@/lib/db";

type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error?: { message?: string } };

type ReviewStatus = "approved" | "paused" | "removed";

const rupees = (paise: number | null) => paise == null
  ? "Not set"
  : `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

function asRupeesInput(paise: number | null) {
  return paise == null ? "" : String(paise / 100);
}

function priceToPaise(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) : Number.NaN;
}

function isPermittedPrice(value: number | null): value is number {
  return value != null && Number.isInteger(value) && value >= 100 && value <= 5_000_000;
}

function isBlankOrPermittedPrice(value: number | null): boolean {
  return value === null || isPermittedPrice(value);
}

function reviewedAt(offer: RecordingDownloadAdminOffer) {
  const value = offer.reviewedAt ?? offer.submittedAt ?? offer.updatedAt;
  return value ? new Date(value).toLocaleString("en-IN") : "—";
}

function StateChip({ status }: { status: RecordingDownloadAdminOffer["status"] }) {
  const tone = status === "approved"
    ? "chip-success"
    : status === "submitted"
      ? "chip-forming"
      : status === "removed"
        ? "chip border-destructive/30 bg-destructive/10 text-destructive"
        : "chip";
  return <span className={tone}>{status}</span>;
}

function ReviewForm({
  offer,
  defaults,
  busy,
  onReview,
}: {
  offer: RecordingDownloadAdminOffer;
  defaults: RecordingDownloadSettings;
  busy: boolean;
  onReview: (input: {
    offerId: string;
    status: ReviewStatus;
    pricePaise: number | null;
    licenseVersion: string | null;
    reason: string;
  }) => Promise<void>;
}) {
  const [status, setStatus] = useState<ReviewStatus>(offer.status === "approved" ? "paused" : "approved");
  const [price, setPrice] = useState(asRupeesInput(offer.pricePaise ?? offer.suggestedPricePaise ?? defaults.defaultPricePaise));
  const [license, setLicense] = useState(offer.licenseVersion ?? defaults.defaultLicense ?? "");
  const [reason, setReason] = useState("");
  const proposedPrice = priceToPaise(price);
  const canSubmit = reason.trim().length >= 3 && (status !== "approved" || (isPermittedPrice(proposedPrice) && license.trim().length >= 3));

  return (
    <form
      className="mt-4 grid gap-3 rounded-xl border border-border bg-muted/30 p-4 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        void onReview({
          offerId: offer.id,
          status,
          pricePaise: status === "approved" ? proposedPrice : null,
          licenseVersion: status === "approved" ? license.trim() || null : null,
          reason: reason.trim(),
        });
      }}
    >
      <label className="text-sm font-semibold" htmlFor={`recording-offer-action-${offer.id}`}>
        Decision
        <select
          id={`recording-offer-action-${offer.id}`}
          className="input mt-1 w-full"
          value={status}
          onChange={(event) => setStatus(event.target.value as ReviewStatus)}
        >
          {offer.status === "submitted" && <option value="approved">Approve for purchase</option>}
          <option value="paused">Pause new purchases</option>
          <option value="removed">Remove for a rights or safety reason</option>
        </select>
      </label>
      <label className="text-sm font-semibold" htmlFor={`recording-offer-price-${offer.id}`}>
        Personal-copy price (₹)
        <input
          id={`recording-offer-price-${offer.id}`}
          className="input mt-1 w-full"
          type="number"
          min="1"
          max="50000"
          step="0.01"
          disabled={status !== "approved"}
          value={price}
          onChange={(event) => setPrice(event.target.value)}
        />
      </label>
      <label className="text-sm font-semibold sm:col-span-2" htmlFor={`recording-offer-license-${offer.id}`}>
        Licence / rights version
        <input
          id={`recording-offer-license-${offer.id}`}
          className="input mt-1 w-full"
          maxLength={120}
          disabled={status !== "approved"}
          value={license}
          onChange={(event) => setLicense(event.target.value)}
          placeholder="For example: Personal study copy v1"
        />
      </label>
      <label className="text-sm font-semibold sm:col-span-2" htmlFor={`recording-offer-reason-${offer.id}`}>
        Audit reason
        <input
          id={`recording-offer-reason-${offer.id}`}
          className="input mt-1 w-full"
          minLength={3}
          maxLength={500}
          required
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder="What was checked, or why access should change"
        />
      </label>
      <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
        <button className="btn-primary" type="submit" disabled={busy || !canSubmit}>
          {busy ? "Saving…" : status === "approved" ? "Approve offer" : status === "paused" ? "Pause offer" : "Remove offer"}
        </button>
        <p className="text-xs text-muted-foreground">
          {status === "approved"
            ? "Approval creates an offer only; checkout still requires the customer flag and a ready payment gateway."
            : "This stops new purchases. It does not fabricate a refund or change a previous payment."}
        </p>
      </div>
    </form>
  );
}

export default function RecordingDownloadsConsole({
  initialSettings,
  initialOffers,
}: {
  initialSettings: RecordingDownloadSettings;
  initialOffers: RecordingDownloadAdminOffer[];
}) {
  const [settings, setSettings] = useState(initialSettings);
  const [offers, setOffers] = useState(initialOffers);
  const [price, setPrice] = useState(asRupeesInput(initialSettings.defaultPricePaise));
  const [license, setLicense] = useState(initialSettings.defaultLicense ?? "");
  const [settingsReason, setSettingsReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    const response = await fetch("/api/admin/recording-downloads", { cache: "no-store" });
    const body = await response.json() as ApiResult<{
      settings: RecordingDownloadSettings;
      offers: RecordingDownloadAdminOffer[];
    }>;
    if (!response.ok || !body.ok) throw new Error(!body.ok ? body.error?.message ?? "Could not refresh recording downloads." : "Could not refresh recording downloads.");
    setSettings(body.data.settings);
    setOffers(body.data.offers);
    setPrice(asRupeesInput(body.data.settings.defaultPricePaise));
    setLicense(body.data.settings.defaultLicense ?? "");
  }

  async function saveSettings() {
    setBusy("settings"); setMessage(null); setError(null);
    try {
      const response = await fetch("/api/admin/recording-downloads", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          defaultPricePaise: priceToPaise(price),
          defaultLicense: license.trim() || null,
          reason: settingsReason.trim(),
        }),
      });
      const body = await response.json() as ApiResult<RecordingDownloadSettings>;
      if (!response.ok || !body.ok) throw new Error(!body.ok ? body.error?.message ?? "Could not save default terms." : "Could not save default terms.");
      setSettings(body.data);
      setSettingsReason("");
      setMessage("Default terms saved and recorded in the audit log.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save default terms.");
    } finally {
      setBusy(null);
    }
  }

  async function review(input: {
    offerId: string;
    status: ReviewStatus;
    pricePaise: number | null;
    licenseVersion: string | null;
    reason: string;
  }) {
    setBusy(input.offerId); setMessage(null); setError(null);
    try {
      const response = await fetch("/api/admin/recording-downloads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const body = await response.json() as ApiResult<unknown>;
      if (!response.ok || !body.ok) throw new Error(!body.ok ? body.error?.message ?? "Could not review this offer." : "Could not review this offer.");
      await refresh();
      setMessage(input.status === "approved" ? "Offer approved. It remains dormant until its customer rollout and payment readiness are enabled." : "Offer updated. New purchases have been stopped.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not review this offer.");
    } finally {
      setBusy(null);
    }
  }

  const canSaveSettings = settingsReason.trim().length >= 3 && isBlankOrPermittedPrice(priceToPaise(price));
  const queue = offers.filter((offer) => offer.status === "submitted");
  const reviewed = offers.filter((offer) => offer.status !== "submitted");

  return (
    <div className="mx-auto max-w-5xl space-y-6 py-6">
      <header>
        <p className="eyebrow">Digital product staging</p>
        <h1 className="mt-2 text-3xl font-bold leading-tight">Recording downloads</h1>
        <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
          Review a mentor&apos;s confirmed rights and set terms for a personal offline copy of an already-authorised recording. This never changes class access, mentor payouts, refunds, or normal attendee streaming.
        </p>
      </header>

      <div className="notice-warning text-sm">
        <strong>Staging only until rollout is enabled.</strong> This console does not activate customer checkout. Before a buyer can purchase, <code>enableRecordings</code>, <code>enableRecordingDownloads</code>, the correct audience/override, and a ready payment provider must all be on. <a className="underline" href="/admin/flags">Open feature flags</a>.
      </div>

      {message && <p role="status" className="notice-success text-sm">{message}</p>}
      {error && <p role="alert" className="notice-error text-sm">{error}</p>}

      <section className="card p-5" aria-labelledby="recording-download-defaults">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <h2 id="recording-download-defaults" className="font-bold">Default terms</h2>
            <p className="mt-1 text-sm text-muted-foreground">Used only when an approved offer does not receive a specific price or licence.</p>
          </div>
          <span className={settings.configured ? "chip-success" : "chip"}>{settings.configured ? "complete" : "incomplete"}</span>
        </div>
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <label className="text-sm font-semibold" htmlFor="recording-download-default-price">
            Default personal-copy price (₹)
            <input id="recording-download-default-price" className="input mt-1 w-full" type="number" min="1" max="50000" step="0.01" value={price} onChange={(event) => setPrice(event.target.value)} placeholder="For example: 99" />
          </label>
          <label className="text-sm font-semibold" htmlFor="recording-download-default-license">
            Default licence / rights version
            <input id="recording-download-default-license" className="input mt-1 w-full" maxLength={120} value={license} onChange={(event) => setLicense(event.target.value)} placeholder="For example: Personal study copy v1" />
          </label>
          <label className="text-sm font-semibold md:col-span-2" htmlFor="recording-download-default-reason">
            Audit reason
            <input id="recording-download-default-reason" className="input mt-1 w-full" minLength={3} maxLength={500} value={settingsReason} onChange={(event) => setSettingsReason(event.target.value)} placeholder="Why these default terms are being set or changed" />
          </label>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button className="btn-primary" type="button" disabled={busy !== null || !canSaveSettings} onClick={() => void saveSettings()}>{busy === "settings" ? "Saving…" : "Save default terms"}</button>
          <p className="text-xs text-muted-foreground">Either default may be blank while staging, but an offer cannot be approved without both a price and licence.</p>
        </div>
      </section>

      <section className="space-y-3" aria-labelledby="recording-download-review-queue">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div><p className="eyebrow">Rights review</p><h2 id="recording-download-review-queue" className="mt-1 text-xl font-bold">Submitted offers</h2></div>
          <span className="text-sm text-muted-foreground">{queue.length} waiting</span>
        </div>
        {queue.length === 0 ? (
          <div className="card p-5 text-sm text-muted-foreground">No mentor-submitted recording downloads are waiting for review.</div>
        ) : queue.map((offer) => (
          <article key={offer.id} className="card p-5">
            <OfferFacts offer={offer} />
            <ReviewForm offer={offer} defaults={settings} busy={busy === offer.id} onReview={review} />
          </article>
        ))}
      </section>

      {reviewed.length > 0 && (
        <section className="space-y-3" aria-labelledby="recording-download-reviewed">
          <div><p className="eyebrow">History</p><h2 id="recording-download-reviewed" className="mt-1 text-xl font-bold">Reviewed offers</h2></div>
          {reviewed.map((offer) => (
            <article key={offer.id} className="card p-5">
              <OfferFacts offer={offer} />
              {offer.status === "approved" ? (
                <ReviewForm offer={offer} defaults={settings} busy={busy === offer.id} onReview={review} />
              ) : (
                <p className="mt-3 text-sm text-muted-foreground">A paused or removed offer needs a new mentor submission before it can be approved again. This preserves a new submission and review trail.</p>
              )}
            </article>
          ))}
        </section>
      )}
    </div>
  );
}

function OfferFacts({ offer }: { offer: RecordingDownloadAdminOffer }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2"><h3 className="font-bold">{offer.sessionTitle}</h3><StateChip status={offer.status} /></div>
        <p className="mt-1 text-sm text-muted-foreground">Mentor: {offer.mentorName ?? `ID ${offer.mentorId.slice(0, 8)}…`}</p>
        <p className="mt-2 text-xs text-muted-foreground">Suggested {rupees(offer.suggestedPricePaise)} · Active grants {offer.activeGrantCount.toLocaleString("en-IN")} · Last action {reviewedAt(offer)}</p>
        {offer.reviewReason && <p className="mt-2 text-sm text-muted-foreground">Last review note: {offer.reviewReason}</p>}
      </div>
      {offer.status === "approved" && <div className="text-right text-sm"><p className="font-bold">{rupees(offer.pricePaise)}</p><p className="mt-1 text-xs text-muted-foreground">{offer.licenseVersion ?? "No licence version"}</p></div>}
    </div>
  );
}
