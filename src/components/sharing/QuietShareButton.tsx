"use client";

import { Check, Share2 } from "lucide-react";
import { useState } from "react";
import { shareOrCopy } from "@/lib/sharing/copyText";

/**
 * A low-noise share action: native device sheet where available, otherwise
 * copy the canonical link. No like count, streak, follower prompt or forced
 * modal. Sharing is a deliberate learner action, not an engagement trap.
 */
export default function QuietShareButton({
  href,
  title,
  text,
  compact = false,
}: {
  href: string;
  title: string;
  text: string;
  compact?: boolean;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function share() {
    const url = new URL(href, window.location.origin).toString();
    // `shareOrCopy` never throws — a bare `clipboard.writeText` here raised
    // an uncaught pageerror and the button did nothing at all.
    const outcome = await shareOrCopy(url, { title, text });
    if (outcome === "shared" || outcome === "cancelled") return;
    setState(outcome === "copied" ? "copied" : "failed");
    window.setTimeout(() => setState("idle"), 2400);
  }

  return (
    <button
      type="button"
      onClick={() => void share()}
      // Compact stays visually quiet, but its touch area is 44 px on a phone:
      // the review measured it at 69 × 24.
      className={compact ? "inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-xs font-medium text-muted-foreground hover:bg-card hover:text-primary sm:min-h-8" : "btn-ghost gap-2"}
      aria-label={`Share ${title}`}
    >
      {state === "copied" ? <Check className="h-4 w-4" aria-hidden /> : <Share2 className="h-4 w-4" aria-hidden />}
      {/* "Copy it yourself" rather than silence: the link is in the address
          bar, and saying nothing looks like a dead button. */}
      {state === "copied" ? "Copied" : state === "failed" ? "Copy the link above" : "Share"}
    </button>
  );
}
