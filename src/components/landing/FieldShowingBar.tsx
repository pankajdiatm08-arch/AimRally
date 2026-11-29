"use client";
/**
 * "Showing only <field>" on a page OTHER than the landing (Discover), with
 * the one way out: show every field. Behind `enableLandingFieldChoice`, for
 * signed-out visitors only — the page decides that; this only renders it.
 *
 * ⚠️  ONE PREFERENCE, ONE MEANING. "Show every field" clears the same two
 *     cookies the landing's Change button clears, so Discover and the landing
 *     never disagree about what this visitor chose. Asking again happens on
 *     the landing, where the question lives.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FIELD_COOKIE, FIELD_SEEN_COOKIE, type FieldPreference } from "@/lib/landing/fieldChoice";

export default function FieldShowingBar({ preference, className = "" }: { preference: FieldPreference; className?: string }) {
  const router = useRouter();
  const [announce, setAnnounce] = useState("");

  function showEverything() {
    for (const name of [FIELD_COOKIE, FIELD_SEEN_COOKIE]) {
      document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax`;
    }
    setAnnounce("Showing every field.");
    router.refresh();
  }

  return (
    <div data-field-showing="" className={`flex flex-wrap items-center justify-between gap-3 rounded-xl bg-accent px-4 py-3 ${className}`}>
      <p className="sr-only" role="status" aria-live="polite">{announce}</p>
      <p className="text-sm">
        Showing only <strong className="text-accent-foreground">{preference.label}</strong>
        <span className="text-muted-foreground">
          {preference.source === "seen"
            ? `, from the ${preference.seenFrom === "pool" ? "learning pool" : "class"} you opened`
            : ", the field you chose"}
        </span>
      </p>
      <button type="button" className="btn-ghost btn-sm" onClick={showEverything}>Show every field</button>
    </div>
  );
}
