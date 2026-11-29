"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A REAL, REDEEMABLE INVITE LINK — MINTED ONE AT A TIME
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  THERE ARE TWO DIFFERENT LINKS ON THIS PAGE AND THEY ARE NOT
 *      INTERCHANGEABLE. Mixing them up is the bug this component exists to
 *      end:
 *
 *        `/campaigns/<id>`   a public description. Anyone may open it and
 *                            read it. It CANNOT admit anybody — a signed-in
 *                            non-member who opens it is told "Open an invite
 *                            link from whoever shared this learning pool to
 *                            join it", which is precisely what the sender
 *                            believed they had just sent.
 *
 *        `/invite/<token>`   a row in `campaign_invites`. The token IS the
 *                            recipient's authorisation — `accept_campaign_invite`
 *                            is security-definer for exactly that reason —
 *                            and it is the only URL that can turn a reader
 *                            into a member.
 *
 *      `CampaignShareKit` reported **"Invite link copied"** while putting the
 *      FIRST one on the clipboard. The journey dead-ended at the one step
 *      that mattered and the sender had no way to find out.
 *
 *  ⚠️  ONE LINK PER PERSON, AND THAT IS THE TOKEN MODEL TALKING — NOT
 *      CAUTION.
 *
 *      A token is NOT bound to a recipient: `invitee_id` and
 *      `invitee_contact` are both nullable in 010 and every invite this
 *      product actually mints leaves both null. Redemption does not spend
 *      the token either — `accept_campaign_invite` refuses `declined`,
 *      `expired` and a closed pool, but NOT `accepted` — so several people
 *      can and do redeem the same link.
 *
 *      So why not one copyable link for a group chat? Because **"Not for
 *      me" on the invite page poisons it for everybody.** `declineInvite`
 *      sets the shared row to `declined`, and from that moment every other
 *      holder of that link is told "This invite was declined." One person
 *      tapping a perfectly reasonable button silently breaks the invitation
 *      for the whole group, and nobody is told.
 *
 *      Minting per press makes decline CORRECT instead of a hazard: the one
 *      person it was for said no, and that link is spent. It is also why the
 *      copy below says so in words — a sender who pastes one link into a
 *      group of six needs to know that before they do it, not afterwards.
 *
 *  Both callers on this page share this one implementation deliberately.
 *  `CampaignActions` and `CampaignShareKit` each had their own notion of
 *  what an invite link was, and that is how the two ended up disagreeing.
 */
import { useState } from "react";
import { Check, Copy, Link2 } from "lucide-react";
import { copyText } from "@/lib/sharing/copyText";

export default function InviteLinkMint({ campaignId }: { campaignId: string }) {
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function mint() {
    setBusy(true);
    setError(null);
    setCopied("idle");
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/invites`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error?.message ?? "Could not create an invite link.");
        return;
      }
      setLink(String(json.data.invite.url));
      /*
       * Put it on the clipboard straight away. The whole point of the
       * mechanic is that inviting is one action, and a mint that then makes
       * somebody hunt for a copy button is two.
       */
      setCopied((await copyText(String(json.data.invite.url))) ? "copied" : "failed");
    } catch {
      setError("Could not reach the server. No invite link was created — try again.");
    } finally {
      // Cleared on every path. The checkout sheet once left this true on two
      // error paths, so the button was dead exactly when the message said to
      // try again.
      setBusy(false);
    }
  }

  async function copy() {
    if (!link) return;
    setCopied((await copyText(link)) ? "copied" : "failed");
  }

  return (
    <div>
      {/* Marigold: the one action that helps a pool FORM (COLOUR_DECISIONS #34). */}
      <button type="button" className="btn-accent" onClick={() => void mint()} disabled={busy}>
        <Link2 className="h-4 w-4" aria-hidden />
        {busy ? "Creating…" : link ? "Create another invite link" : "Create an invite link"}
      </button>

      {link && (
        <div className="mt-3">
          {/* Read-only, but still a focusable field a screen reader lands
              on — so it has to say what it holds. */}
          <input
            readOnly
            value={link}
            className="input font-mono text-xs"
            aria-label="Your invite link"
            onFocus={(e) => e.currentTarget.select()}
          />
          <button type="button" className="btn-ghost mt-2" onClick={() => void copy()}>
            {copied === "copied" ? (
              <Check className="h-4 w-4" aria-hidden />
            ) : (
              <Copy className="h-4 w-4" aria-hidden />
            )}
            {copied === "copied"
              ? "Invite link copied"
              : copied === "failed"
                ? "Copy it from the field above"
                : "Copy invite link"}
          </button>
          {/*
            The sentence that stops the group-chat mistake. It states the
            consequence rather than just the rule, because "one per person"
            on its own reads as red tape and gets ignored.
          */}
          <p className="mt-2 text-xs text-muted-foreground">
            Send this to one person. Inviting several? Create a link for each — if anyone
            declines an invite, that link stops working for everybody who has it. Expires in
            14 days.
          </p>
        </div>
      )}

      {error && (
        <p
          role="alert"
          className="mt-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm font-semibold text-destructive"
        >
          {error}
        </p>
      )}
    </div>
  );
}
