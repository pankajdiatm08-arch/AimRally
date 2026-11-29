"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LIVE_MEDIA_PREFERENCE_COOKIE } from "@/lib/live/preferences";

/**
 * Audio-first is a learner preference, not an entitlement. The server still
 * applies the global/audience/user feature flag and the media budget before
 * issuing a provider token.
 */
export default function LowBandwidthControl({ selected }: { selected: boolean }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);

  function toggle() {
    setSaving(true);
    const value = selected ? "auto" : "audio";
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${LIVE_MEDIA_PREFERENCE_COOKIE}=${value}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
    router.refresh();
    window.setTimeout(() => setSaving(false), 800);
  }

  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3">
      <div>
        <p className="text-sm font-bold">Low-bandwidth mode</p>
        <p className="text-xs text-muted-foreground">
          {selected
            ? "Audio-first is on. Chat, questions and attendance continue normally."
            : "Use audio-first when mobile data or the connection is limited."}
        </p>
      </div>
      <button
        type="button"
        className="btn-ghost text-sm"
        aria-pressed={selected}
        disabled={saving}
        onClick={toggle}
      >
        {saving ? "Applying…" : selected ? "Use video when available" : "Use audio-first"}
      </button>
    </div>
  );
}
