"use client";

import { useState } from "react";
import { Check, Copy, Download, Link2, QrCode, Share2 } from "lucide-react";
import { copyText, shareOrCopy } from "@/lib/sharing/copyText";
import InviteLinkMint from "./InviteLinkMint";

/**
 * ⚠️  THIS SECTION USED TO REPORT "INVITE LINK COPIED" FOR A URL THAT
 *     CANNOT ADMIT ANYBODY.
 *
 *     `copyLink` builds `/campaigns/<id>` — a public description. A
 *     signed-in non-member who opens it is told "Open an invite link from
 *     whoever shared this learning pool to join it", which is exactly what
 *     the sender believed they had just sent. The journey dead-ended at the
 *     one step that mattered and the sender had no way to find out.
 *
 *     It is now TWO actions with two different names, because they are two
 *     different things and no amount of relabelling one makes it the other.
 *     See `InviteLinkMint` for the token model and for why an invite is
 *     minted per person rather than copied once.
 */
export default function CampaignShareKit({
  campaignId,
  canInvite,
  shareText,
  shareTitle,
  destinationUrl,
}: {
  campaignId: string;
  /**
   * Membership, not ownership — any member may invite (Feature 16's invite
   * chain), and `createInvite` refuses a non-member with FORBIDDEN. The
   * share assets above are public; only this button needs the gate, and
   * rendering it to a stranger would be a form that can only fail.
   */
  canInvite: boolean;
  shareText: string;
  shareTitle: string;
  destinationUrl: string;
}) {
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");

  async function copyLink() {
    const url = `${window.location.origin}${destinationUrl}`;
    // Never throws, and reports honestly — see `copyText`.
    setCopied((await copyText(url)) ? "copied" : "failed");
    window.setTimeout(() => setCopied("idle"), 2400);
  }

  async function nativeShare() {
    const url = `${window.location.origin}${destinationUrl}`;
    // Swallowing the rejection did nothing at all when the sheet failed for
    // a real reason; `shareOrCopy` falls back to the clipboard but still
    // treats a dismissal as a decision rather than a failure.
    const outcome = await shareOrCopy(url, { title: shareTitle, text: shareText });
    if (outcome === "shared" || outcome === "cancelled") return;
    setCopied(outcome === "copied" ? "copied" : "failed");
    window.setTimeout(() => setCopied("idle"), 2400);
  }

  const asset = (format: "instagram"|"whatsapp"|"linkedin"|"qr") =>
    `/api/campaigns/${campaignId}/social-card?format=${format}&download=1`;

  function shareUrl(channel: "whatsapp" | "linkedin") {
    const url = `${window.location.origin}${destinationUrl}`;
    if (channel === "whatsapp") {
      return `https://wa.me/?text=${encodeURIComponent(`${shareText} ${url}`)}`;
    }
    return `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`;
  }

  async function copyMessage() {
    const url = `${window.location.origin}${destinationUrl}`;
    setCopied((await copyText(`${shareText} ${url}`)) ? "copied" : "failed");
    window.setTimeout(() => setCopied("idle"), 2400);
  }

  return (
    /* Marigold tint: this is the part of the page that makes the pool FORM
       (8 Oct, design-system brief), and its one action is the marigold
       button. The download and copy controls stay white secondary buttons. */
    <section className="card mt-6 border-forming-deep/25 bg-forming-tint/60 p-5" data-forming="">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="eyebrow">Help the pool unlock</p>
          {/* "campaign" is the table name; the eyebrow above already says pool. */}
          <h2 className="mt-1 text-lg font-bold">Invite someone</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {shareText}
          </p>
        </div>
        <button type="button" className="btn-accent btn-sm" onClick={() => void nativeShare()}>
          <Share2 className="h-4 w-4" aria-hidden /> Share
        </button>
      </div>
      <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <a className="btn-accent justify-start" href={shareUrl("whatsapp")} target="_blank" rel="noreferrer">
          Share on WhatsApp
        </a>
        <a className="btn-accent justify-start" href={shareUrl("linkedin")} target="_blank" rel="noreferrer">
          Share on LinkedIn
        </a>
        <button type="button" className="btn-ghost justify-start" onClick={() => void copyMessage()}>
          <Copy className="h-4 w-4" aria-hidden />
          {copied === "copied" ? "Message copied" : "Copy share message"}
        </button>
        <a className="btn-ghost justify-start" href={asset("whatsapp")} download><Download className="h-4 w-4" aria-hidden /> WhatsApp status</a>
        <a className="btn-ghost justify-start" href={asset("instagram")} download><Download className="h-4 w-4" aria-hidden /> Instagram square</a>
        <a className="btn-ghost justify-start" href={asset("linkedin")} download><Download className="h-4 w-4" aria-hidden /> LinkedIn / X</a>
        <a className="btn-ghost justify-start" href={asset("qr")} download><QrCode className="h-4 w-4" aria-hidden /> QR code</a>
      </div>
      {/*
        ── ACTION ONE: the public description. Honest about what it is.
        Anyone may open it and read it; nobody is admitted by it.
      */}
      <div className="mt-4 border-t border-border pt-4">
        <p className="text-sm font-bold">Share the details</p>
        <p className="mt-1 text-sm text-muted-foreground">
          A public page anyone can read — the pool, the price and how close it is. It does
          not let anybody join.
        </p>
        <button type="button" className="btn-ghost mt-2" onClick={() => void copyLink()}>
          {copied === "copied" ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
          {copied === "copied"
            ? "Pool link copied"
            : copied === "failed"
              ? "Copy it from the address bar"
              : "Copy pool link"}
          {copied === "idle" && <Link2 className="h-3.5 w-3.5" aria-hidden />}
        </button>
      </div>

      {/*
        ── ACTION TWO: a real, redeemable token. The thing the button above
        used to claim to be.
      */}
      {canInvite && (
        <div className="mt-4 border-t border-border pt-4">
          <p className="text-sm font-bold">Invite someone to join</p>
          <p className="mt-1 text-sm text-muted-foreground">
            A private link that lets the person you send it to join.
          </p>
          <div className="mt-2">
            <InviteLinkMint campaignId={campaignId} />
          </div>
        </div>
      )}
    </section>
  );
}
