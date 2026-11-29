"use client";
/**
 * 228 — records that somebody arrived at a pool through a promoted link.
 *
 * Renders nothing. Reads `?src=` once, after mount, and posts it — once per
 * pool and place per browser tab session — to `/api/promote/visits`. The
 * server stores the pool, the place, the signed-in visitor or null, and the
 * time; nothing else.
 *
 * ⚠️  NEVER THROWS, NEVER RETRIES, NEVER WAITS. Attribution is a cosmetic
 *     concern for the visitor (rule 7: fail open on cosmetics). A beacon that
 *     could break or delay the page somebody is deciding to join from would
 *     cost far more than the count it records.
 *
 * Mounted only while the flag is on; with it off this component does not
 * exist on the page at all.
 */
import { useEffect } from "react";
import { parseChannelRef } from "@/lib/promote/urls";

export default function PromoteVisitBeacon({ campaignId }: { campaignId: string }) {
  useEffect(() => {
    const ref = parseChannelRef(new URLSearchParams(window.location.search).get("src"));
    if (!ref) return;

    const key = `promote-visit:${campaignId}:${ref}`;
    try {
      if (window.sessionStorage.getItem(key)) return;
      window.sessionStorage.setItem(key, "1");
    } catch {
      // Storage refused (private mode, a locked-down profile): send once
      // for this mount anyway. The server dedupes signed-in visitors.
    }

    void fetch("/api/promote/visits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ campaignId, src: ref }),
      credentials: "same-origin",
      keepalive: true,
    }).catch(() => undefined);
  }, [campaignId]);

  return null;
}
