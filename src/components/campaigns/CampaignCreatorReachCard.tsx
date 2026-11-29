"use client";

import { useEffect, useId, useState } from "react";
import { ChevronDown, Eye, Lock } from "lucide-react";

const POLL_INTERVAL_MS = 60_000;

type ViewerKind = {
  key: string;
  count: number;
};

type AudienceCategory = {
  key: string;
  label: string;
  count: number;
};

type CampaignCreatorReach = {
  sampleReady: boolean;
  uniqueViews: number | null;
  viewerKinds: ViewerKind[];
  segments: AudienceCategory[];
  updatedAt: string | null;
};

type RecordValue = Record<string, unknown>;

function isRecord(value: unknown): value is RecordValue {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function safeLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const label = value.replace(/\s+/g, " ").trim();
  return label.length > 0 && label.length <= 80 ? label : null;
}

function parseViewerKinds(value: unknown): ViewerKind[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((item) => {
    if (!isRecord(item) || typeof item.key !== "string") return [];
    const count = safeCount(item.count);
    if (count === null || count === 0) return [];

    // Only the two deliberately broad, server-approved groups may be shown.
    if (item.key !== "learner" && item.key !== "mentor" && item.key !== "verified_mentor") return [];
    return [{ key: item.key, count }];
  });
}

function parseCategories(value: unknown): AudienceCategory[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((item) => {
    if (!isRecord(item) || typeof item.key !== "string") return [];
    const label = safeLabel(item.label);
    const count = safeCount(item.count);
    if (!label || count === null || count === 0) return [];

    // The endpoint supplies a curated broad-category label. The card never
    // reads a profile, title, school, employer, or free-text background.
    return [{ key: item.key, label, count }];
  }).slice(0, 8);
}

function parseReach(value: unknown): CampaignCreatorReach | null {
  if (!isRecord(value) || value.ok !== true || !isRecord(value.data)) return null;

  const data = value.data;
  const uniqueViews = safeCount(data.uniqueViews);
  const sampleReady = data.sampleReady === true && uniqueViews !== null;

  return {
    sampleReady,
    uniqueViews: sampleReady ? uniqueViews : null,
    viewerKinds: sampleReady ? parseViewerKinds(data.viewerKinds) : [],
    segments: sampleReady ? parseCategories(data.segments) : [],
    updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : null,
  };
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => "");
  if (!text) return null;

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function isFeatureUnavailable(status: number, payload: unknown): boolean {
  if (status === 401 || status === 403 || status === 404) return true;
  if (!isRecord(payload) || !isRecord(payload.error)) return false;

  const code = payload.error.code;
  return code === "FEATURE_DISABLED" || code === "NOT_FOUND" || code === "FORBIDDEN";
}

function viewerKindLabel(key: string): string {
  if (key === "verified_mentor") return "Verified mentors";
  if (key === "mentor") return "Mentors";
  return "Learners";
}

function countLabel(count: number): string {
  return new Intl.NumberFormat("en-IN").format(count);
}

/**
 * Both inputs are privacy-rounded by the server. Keep the visual share just
 * as coarse, so a percentage cannot accidentally imply a precise headcount.
 */
function approximateShareLabel(count: number, total: number | null): string | null {
  if (!total || total <= 0) return null;
  const share = Math.round((count / total) * 20) * 5;
  return `about ${Math.min(100, Math.max(0, share))}%`;
}

/**
 * A private, aggregate-only campaign reach card. Its parent is responsible
 * for mounting it only for the campaign originator. This component still
 * treats an unauthorised or disabled response as absent, so an accidental
 * client-side mount cannot reveal a misleading error surface.
 */
export default function CampaignCreatorReachCard({
  campaignId,
  className = "",
}: {
  campaignId: string;
  className?: string;
}) {
  const detailId = useId();
  const [reach, setReach] = useState<CampaignCreatorReach | null>(null);
  const [loadedCampaignId, setLoadedCampaignId] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [manualState, setManualState] = useState<"auto" | "open" | "closed">("auto");

  useEffect(() => {
    if (!campaignId) return;

    // A route transition can reuse this component instance. Clear its local
    // presentation state as well as guarding render below, so Campaign A's
    // aggregate can never be shown under Campaign B while B is loading.
    setReach(null);
    setLoadedCampaignId(null);
    setUnavailable(false);
    setLoadError(false);
    setHovered(false);
    setFocused(false);
    setManualState("auto");

    let disposed = false;
    let controller: AbortController | null = null;

    const load = async () => {
      controller?.abort();
      const request = new AbortController();
      controller = request;

      try {
        const response = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/creator-reach`, {
          cache: "no-store",
          headers: { Accept: "application/json" },
          signal: request.signal,
        });
        const payload = await readJson(response);
        if (disposed || request.signal.aborted) return;

        if (isFeatureUnavailable(response.status, payload)) {
          setUnavailable(true);
          setReach(null);
          setLoadError(false);
          setLoadedCampaignId(campaignId);
          return;
        }

        const parsed = response.ok ? parseReach(payload) : null;
        if (!parsed) {
          // Keep a previously good aggregate visible if a transient request
          // fails; never replace it with unvalidated response data.
          setLoadError(true);
          setLoadedCampaignId(campaignId);
          return;
        }

        setReach(parsed);
        setUnavailable(false);
        setLoadError(false);
        setLoadedCampaignId(campaignId);
      } catch (error) {
        if (disposed || request.signal.aborted) return;
        setLoadError(true);
        setLoadedCampaignId(campaignId);
      }
    };

    // This is a private management metric, not a live feed. Do not keep
    // invoking the aggregate while a creator has this tab hidden.
    const loadWhenVisible = () => {
      if (document.visibilityState === "visible") void load();
    };

    loadWhenVisible();
    const interval = window.setInterval(loadWhenVisible, POLL_INTERVAL_MS);
    document.addEventListener("visibilitychange", loadWhenVisible);

    return () => {
      disposed = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", loadWhenVisible);
      controller?.abort();
    };
  }, [campaignId]);

  const isCurrentCampaign = loadedCampaignId === campaignId;
  const currentReach = isCurrentCampaign ? reach : null;
  const currentUnavailable = isCurrentCampaign && unavailable;
  const currentLoadError = isCurrentCampaign && loadError;

  if (!campaignId || currentUnavailable) return null;

  if (!currentReach) {
    if (currentLoadError) {
      return (
        <section className={`card p-4 ${className}`} aria-label="Campaign reach" data-testid="campaign-creator-reach-error">
          <p className="text-sm text-muted-foreground" role="status">
            Views are temporarily unavailable. Your campaign and responses are unaffected.
          </p>
        </section>
      );
    }

    return (
      <section className={`card p-4 ${className}`} aria-busy="true" aria-label="Loading campaign reach" data-testid="campaign-creator-reach-loading">
        <p className="text-sm text-muted-foreground">Loading view insights...</p>
      </section>
    );
  }

  const hasBreakdown = currentReach.viewerKinds.length > 0 || currentReach.segments.length > 0;
  const automaticPreview = hovered || focused;
  const detailsOpen = manualState === "open" || (manualState === "auto" && automaticPreview);

  return (
    <section
      className={`card overflow-hidden p-4 ${className}`}
      aria-labelledby={`${detailId}-title`}
      data-testid="campaign-creator-reach"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        const nextTarget = event.relatedTarget;
        if (!(nextTarget instanceof Node) || !event.currentTarget.contains(nextTarget)) {
          setFocused(false);
          setManualState("auto");
        }
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5" aria-hidden /> Only you see this
          </p>
          <h2 id={`${detailId}-title`} className="mt-1 text-base font-bold">Campaign reach</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Rounded, 30-day signed-in unique opens. An open is not interest or intent.
          </p>
        </div>
        <Eye className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
      </div>

      {!currentReach.sampleReady ? (
        <div className="mt-4 rounded-xl border border-dashed border-border bg-muted/40 p-3" data-testid="campaign-creator-reach-building">
          <p className="font-semibold">Building a privacy-protected sample</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Views and audience groups appear only after enough eligible people have opened this campaign.
          </p>
        </div>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-3xl font-bold tabular-nums" data-testid="campaign-creator-reach-count">
                {countLabel(currentReach.uniqueViews ?? 0)}
              </p>
              <p className="text-sm text-muted-foreground">rounded unique opens in the last 30 days</p>
            </div>
            {hasBreakdown && (
              <button
                type="button"
                className="btn-ghost min-h-10 gap-1.5 px-3 text-sm"
                aria-expanded={detailsOpen}
                aria-controls={detailId}
                onClick={() => {
                  setManualState((current) => current === "open" ? "closed" : "open");
                }}
              >
                Audience mix
                <ChevronDown className={`h-4 w-4 transition-transform motion-reduce:transition-none ${detailsOpen ? "rotate-180" : ""}`} aria-hidden />
              </button>
            )}
          </div>

          {hasBreakdown && detailsOpen && (
            <div
              id={detailId}
              className="mt-4 grid gap-3 border-t border-border pt-4 sm:grid-cols-2"
              data-testid="campaign-creator-reach-breakdown"
            >
              {currentReach.viewerKinds.length > 0 && (
                <div className="rounded-xl bg-muted/55 p-3">
                  <h3 className="text-sm font-bold">Viewer type</h3>
                  <ul className="mt-2 space-y-1.5 text-sm" aria-label="Viewer type aggregate">
                    {currentReach.viewerKinds.map((kind) => (
                      <li key={kind.key} className="flex items-center justify-between gap-3">
                        <span>{viewerKindLabel(kind.key)}</span>
                        <span className="font-semibold tabular-nums">{countLabel(kind.count)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {currentReach.segments.length > 0 && (
                <div className="rounded-xl bg-muted/55 p-3">
                  <h3 className="text-sm font-bold">Anonymous audience segments</h3>
                  <ul className="mt-2 space-y-1.5 text-sm" aria-label="Anonymous audience segment aggregate">
                    {currentReach.segments.map((segment) => (
                      <li key={segment.key} className="flex items-center justify-between gap-3">
                        <span className="min-w-0 break-words">{segment.label}</span>
                        <span className="shrink-0 font-semibold tabular-nums">
                          {countLabel(segment.count)}
                          {approximateShareLabel(segment.count, currentReach.uniqueViews) && ` · ${approximateShareLabel(segment.count, currentReach.uniqueViews)}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </>
      )}

      <p className="mt-4 text-xs text-muted-foreground">
        Counts and shares are rounded and update automatically; a new open can take up to 15 minutes to appear. Individual viewers, profiles, employers, schools, and exact fields are never shown here.
      </p>
    </section>
  );
}
