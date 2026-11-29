"use client";

import { useEffect, useRef } from "react";

/**
 * Records a meaningful campaign-detail open, not a feed impression.
 *
 * It waits until the page has been visible for four seconds, never runs on
 * the server, and makes only one best-effort attempt per tab session. The
 * endpoint derives identity, role and an approved learning-track segment
 * itself; this component deliberately sends no viewer data.
 */
export default function CampaignViewBeacon({
  campaignId,
  viewerId,
}: {
  campaignId: string;
  /**
   * Only scopes this tab-local attempt marker. The server remains the sole
   * authority for identity and daily de-duplication.
   */
  viewerId: string;
}) {
  // Scope this in-memory marker to the same identity as sessionStorage. A
  // client-side route change can reuse this component instance for a new
  // campaign, which must receive its own qualified-open attempt.
  const attemptedStorageKey = useRef<string | null>(null);

  useEffect(() => {
    // A shared device can change accounts without creating a new tab. Keep
    // that person's first qualified open eligible instead of carrying the
    // previous account's best-effort client marker across the sign-in swap.
    const storageKey = `campaign-view-attempt:${campaignId}:${viewerId}`;
    let timer: number | null = null;
    let cancelled = false;

    const alreadyAttempted = () => {
      try {
        return window.sessionStorage.getItem(storageKey) === "1";
      } catch {
        // Storage can be unavailable in a privacy-hardened browser. The
        // server-side daily uniqueness constraint remains the backstop.
        return false;
      }
    };

    const attemptedForThisOpen = () => attemptedStorageKey.current === storageKey;

    const markAttempted = () => {
      attemptedStorageKey.current = storageKey;
      try {
        window.sessionStorage.setItem(storageKey, "1");
      } catch {
        // Best effort only; do not make storage availability a page failure.
      }
    };

    const send = () => {
      if (cancelled || attemptedForThisOpen() || alreadyAttempted()) return;
      markAttempted();
      void fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/creator-reach`, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        keepalive: true,
        // A JSON-only, same-origin endpoint means a third-party HTML form
        // cannot manufacture campaign views for a signed-in person.
        headers: { "Content-Type": "application/json" },
        body: "{}",
      }).catch(() => {
        // A reach beacon must never surface an error or retry itself. A later
        // tab session may make a fresh, database-deduplicated attempt.
      });
    };

    const schedule = () => {
      if (cancelled || attemptedForThisOpen() || alreadyAttempted()) return;
      if (document.visibilityState !== "visible") return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(send, 4_000);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") schedule();
      else if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    schedule();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [campaignId, viewerId]);

  return null;
}
