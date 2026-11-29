"use client";
/**
 * The WEAK clue for "What are you preparing for?" (252): a signed-out visitor
 * who opens a shared class or pool link has told us their track without
 * being asked. Remembered for 30 days in `mp_field_seen`, and ONLY when they
 * have not chosen one — a tap always outranks a visit, and this never writes
 * over a choice. The landing page shows it as "Showing BPSC first — from the
 * class you opened" with a Change button, so it is never silent.
 *
 * Rendered by the page only while `enableLandingFieldChoice` is on and the
 * visitor is signed out. Renders nothing visible.
 */
import { useEffect } from "react";
import { encodeField, FIELD_COOKIE, FIELD_SEEN_COOKIE, FIELD_SEEN_MAX_AGE } from "@/lib/landing/fieldChoice";

export default function RememberFieldSeen({ trackKey, from }: { trackKey: string; from: "class" | "pool" }) {
  useEffect(() => {
    const has = (name: string) => document.cookie.split("; ").some((c) => c.startsWith(`${name}=`) && c.length > name.length + 1);
    if (has(FIELD_COOKIE)) return;
    const secure = location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${FIELD_SEEN_COOKIE}=${encodeURIComponent(encodeField({ trackKey, from }))}; Max-Age=${FIELD_SEEN_MAX_AGE}; Path=/; SameSite=Lax${secure}`;
  }, [trackKey, from]);
  return null;
}
