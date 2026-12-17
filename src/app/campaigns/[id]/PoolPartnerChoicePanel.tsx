"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  265 — THE CREATOR'S SIDE: offers to teach this pool, and the choice
 * ═══════════════════════════════════════════════════════════════════════
 *  Rendered only for the person who started the pool, only while
 *  `enablePoolPartnerChoice` is the rule (the database says so through
 *  `pool_partner_view`, platform-wide).
 *
 *  ⚠️  CHOOSING IS ONE-WAY, SO IT ASKS ONCE MORE. It locks the price for
 *      every member, tells them, and closes every other offer. A second,
 *      plainly worded button is the confirmation — not a browser dialog,
 *      which a screen reader announces poorly and a phone styles worse.
 *
 *  ⚠️  THE SEAL IS FOR A CREDENTIAL IN THIS TRACK, NOTHING ELSE. A partner
 *      offering on a `general` pool holds no credential for it (026), so
 *      their face carries no seal — the same rule as everywhere `<Avatar>`
 *      appears. A photograph is never a trust signal.
 */
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { UserPlus, Users } from "lucide-react";
import Avatar from "@/components/media/Avatar";
import SectionPanel from "@/components/layout/SectionPanel";
import type { PoolPartnerInvite, PoolPartnerOffer } from "@/lib/db";

export type OfferWithFace = PoolPartnerOffer & { imageUrl: string | null };

export default function PoolPartnerChoicePanel({
  campaignId,
  verticalLabel,
  partnerLabel,
  offers,
  invites,
  canChoose,
  canInvite,
  deadlinePassed,
}: {
  campaignId: string;
  verticalLabel: string;
  /** `terms.partnerLower`, passed in so the runtime terminology applies. */
  partnerLabel: string;
  offers: OfferWithFace[];
  invites: PoolPartnerInvite[];
  canChoose: boolean;
  canInvite: boolean;
  deadlinePassed: boolean;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [username, setUsername] = useState("");

  const open = offers.filter((o) => o.status === "open");

  async function choose(offer: OfferWithFace) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/offers/${offer.id}/choose`, { method: "POST" });
      const json = await res.json();
      if (!json.ok) { setError(json.error.message); return; }
      setNotice(`${offer.partnerName ?? `This ${partnerLabel}`} will teach this pool. Everyone in it has been told.`);
      setConfirming(null);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/partner-invites`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: username.trim() }),
      });
      const json = await res.json();
      if (!json.ok) { setError(json.error.message); return; }
      const who = json.data.partnerName ?? `@${username.trim().replace(/^@/, "")}`;
      setNotice(json.data.invited
        ? `${who} has been asked to offer. You still choose who teaches it.`
        : `${who} was already invited.`);
      setUsername("");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <SectionPanel
      id="pool-offers"
      className="mt-6"
      tone="forming"
      icon={Users}
      title="Offers to teach this pool"
      description={
        deadlinePassed
          ? "The deadline passed, so a partner can no longer be chosen."
          : "You choose who teaches it. Choosing locks the price for everyone and closes the other offers."
      }
    >
      {open.length === 0 ? (
        <div className="card p-4 text-sm">
          No offers yet. Verified {partnerLabel}s in {verticalLabel} can offer to teach it, and you
          can invite one by username below.
        </div>
      ) : (
        <ul className="space-y-3">
          {open.map((offer) => {
            const name = offer.partnerName ?? `An eligible ${partnerLabel}`;
            return (
              <li key={offer.id} className="card p-4">
                <div className="flex items-start gap-3">
                  <Avatar
                    name={name}
                    userId={offer.partnerId}
                    size="md"
                    verified={offer.holdsTrackCredential}
                    verifiedTitle={offer.verifiedTitle}
                    imageUrl={offer.imageUrl}
                  />
                  <div className="min-w-0">
                    <p className="font-semibold">
                      <Link href={`/mentors/${offer.partnerId}`} className="underline hover:text-primary">
                        {name}
                      </Link>
                    </p>
                    {offer.verifiedTitle && (
                      <p className="text-sm text-muted-foreground">{offer.verifiedTitle}</p>
                    )}
                    {offer.invited && <p className="mt-0.5 text-xs text-muted-foreground">You invited them</p>}
                  </div>
                </div>

                <p className="label mt-3">Their plan</p>
                <p className="mt-1 whitespace-pre-line text-sm">{offer.outline}</p>

                {canChoose && (confirming === offer.id ? (
                  <div className="mt-3 rounded-xl border border-border p-3" role="group" aria-labelledby={`confirm-${offer.id}`}>
                    <p id={`confirm-${offer.id}`} className="text-sm font-semibold">
                      Choose {name} to teach this pool?
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Everyone in the pool is told, the price is locked, and the other offers close.
                      This cannot be undone here.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button type="button" className="btn-primary" disabled={busy} onClick={() => void choose(offer)}>
                        {busy ? "Choosing…" : `Yes, choose ${name}`}
                      </button>
                      <button type="button" className="btn-secondary" disabled={busy} onClick={() => setConfirming(null)}>
                        Not yet
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn-primary mt-3"
                    disabled={busy}
                    onClick={() => { setError(null); setConfirming(offer.id); }}
                  >
                    Choose this partner
                  </button>
                ))}
              </li>
            );
          })}
        </ul>
      )}

      {canInvite && (
        <form onSubmit={invite} className="card mt-4 p-4">
          <label htmlFor="invite-partner" className="label flex items-center gap-2">
            <UserPlus className="h-4 w-4" aria-hidden /> Invite a partner
          </label>
          <p id="invite-partner-help" className="mt-1 text-xs text-muted-foreground">
            Their username, as it appears on their profile. They are asked to offer; you still choose.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <input
              id="invite-partner"
              className="input min-w-0 flex-1"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="username"
              aria-describedby="invite-partner-help"
              maxLength={41}
            />
            <button type="submit" className="btn-secondary" disabled={busy || username.trim().length < 3}>
              {busy ? "Sending…" : "Send invite"}
            </button>
          </div>
        </form>
      )}

      {invites.length > 0 && (
        <div className="card mt-4 p-4">
          <p className="label">Invited</p>
          <ul className="mt-2 space-y-1 text-sm">
            {invites.map((i) => (
              <li key={i.partnerId}>
                {i.partnerName ?? "A partner"}
                {i.username ? <span className="text-muted-foreground"> · @{i.username}</span> : null}
                <span className="text-muted-foreground"> · {i.offered ? "has offered" : "not offered yet"}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p role="status" aria-live="polite" className="mt-3 text-sm">{notice}</p>
      {error && <p role="alert" className="mt-1 text-sm text-destructive">{error}</p>}
    </SectionPanel>
  );
}
