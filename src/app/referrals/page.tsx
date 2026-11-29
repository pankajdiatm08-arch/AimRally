import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import Link from "next/link";
import { Gift, Share2, UsersRound } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { rupees } from "@/lib/format/money";
import { getIdentity } from "@/lib/auth/guards";
import { getConfig, isEnabled } from "@/lib/config/flags";
import QuietShareButton from "@/components/sharing/QuietShareButton";
import Avatar from "@/components/media/Avatar";
import { store } from "@/lib/db";
import { avatarUrlsFor } from "@/lib/media/service";

export const metadata = { title: "Refer a friend" };
export const dynamic = "force-dynamic";

const STATUS_COPY: Record<string, string> = {
  pending: "Joined — reward unlocks when they attend a class",
  qualified: "Attended — reward earned",
  rewarded: "Paid to you",
  void: "Not eligible — you have reached the cap",
};

/* Joined and waiting is still forming; attended and paid are done. */
const STATUS_TONE: Record<string, string> = {
  pending: "font-semibold text-forming-deep",
  qualified: "font-semibold text-success",
  rewarded: "font-semibold text-success",
  void: "text-muted-foreground",
};

/**
 * F42 — referral rewards.
 *
 * ⚠️  THE PAGE STATES THE QUALIFYING CONDITION BEFORE THE REWARD, not
 *     after. The reward exists only once the person you invited actually
 *     ATTENDS something. Leading with the money and burying the condition
 *     is how a referral scheme turns into a complaint queue.
 */
export default async function ReferralsPage() {
  const runtimeTerms = await getRuntimeTerms();
  const identity = await getIdentity();
  if (!identity) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Sign in required</h1>
        <p className="mt-2 text-sm text-muted-foreground">Your referral code is yours alone.</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  if (!(await isEnabled("enableReferrals"))) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Referrals are not open yet</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Nothing is lost — this will switch on without anyone needing to do
          anything.
        </p>
        <Link href="/discover" className="btn-primary mt-5 inline-flex">Find a {runtimeTerms.classLower}</Link>
      </div>
    );
  }

  const data = store();
  const config = await getConfig();
  const code = await data.discovery.myReferralCode();
  const referrals = await data.discovery.myReferrals(identity.userId);

  const earned = referrals
    .filter((r) => r.status === "qualified" || r.status === "rewarded")
    .reduce((sum, r) => sum + r.rewardPaise, 0);
  // Faces for the people you brought. Lettermarks unless a photograph is
  // approved and photos are on; cosmetic, so a failure means none.
  const photos = await avatarUrlsFor([...new Set(referrals.map((r) => r.referredId))])
    .catch(() => new Map<string, string>());

  return (
    <div className="mx-auto max-w-2xl py-6">
      {/* 9 Oct: the marigold band — inviting someone is how a group forms.
          The condition still comes before the reward (see the note above). */}
      <PageHeader
        tone="forming"
        icon={Gift}
        eyebrow="Referrals"
        title="Bring someone with you"
        description={<>Share your code. When someone who used it <strong>attends their first {runtimeTerms.classLower}</strong>, you earn a reward.</>}
      />

      {/*
        The code on a white card on the forming panel (it used to be the
        forming wash itself). `tracking-widest` stays on the code: it is data
        a person reads out character by character, not a label in spaced
        capitals.
      */}
      <SectionPanel tone="forming" icon={Share2} title="Your code" description="It never changes. You are credited only once the person you invite attends.">
      <div className="card border-l-4 border-l-forming-deep p-5">
        <p className="text-3xl font-bold tracking-widest">{code}</p>
        {config.flags.enableReferralDeepLinks === true && (() => {
          const referralPath = `/r/${encodeURIComponent(code)}?next=${encodeURIComponent("/join/learner")}`;
          return <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-forming-deep/25 pt-4">
            {/* eslint-disable-next-line @next/next/no-img-element -- dynamically generated same-origin SVG; next/image's SVG optimizer needs a next.config security opt-in this isn't the place to add */}
            {config.flags.enableQrSharing === true && <img src={`/api/share/qr?path=${encodeURIComponent(referralPath)}`} alt="QR code for your referral link" className="h-32 w-32 rounded-xl border border-border bg-card p-2" />}
            <div><p className="text-sm font-bold">Share one direct link</p><p className="mt-1 max-w-sm text-sm text-foreground">Friends can look around first and sign up only when they need to.</p>
              {/* 254: a sharer is told BEFORE anyone sees their name. */}
              {config.flags.enableReferralInviterName === true && (
                <p className="mt-2 max-w-sm rounded-lg border border-primary/25 bg-accent px-3 py-2 text-sm text-accent-foreground" data-referral-name-notice="">
                  People who open your link see your first name, so they know who invited them. Nothing else about you is shown.
                </p>
              )}<div className="mt-3 flex flex-wrap gap-2"><QuietShareButton href={referralPath} title="Join my learning network" text="Explore this learning network with my referral." />{config.flags.enableInstallHub === true && <Link href="/install" className="btn-ghost">Install options</Link>}</div></div>
          </div>;
        })()}
      </div>
      </SectionPanel>

      {/* Money to them: the leaf box, the amount in ink (money stays plain). */}
      {earned > 0 && (
        <p className="money-returned mt-5 text-sm text-foreground">
          You have earned <strong className="amount">{rupees(earned)}</strong> so far.
        </p>
      )}

      <SectionPanel tone="brand" icon={UsersRound} title="People you brought" className="mt-5">
        {referrals.length === 0 ? (
          <div className="card p-5 text-sm">
            <p className="font-semibold">Nobody yet.</p>
            <p className="mt-1 text-muted-foreground">
              A friend who joins with your code and attends their first {runtimeTerms.classLower} appears here with their reward.
              For example, a classmate preparing for the same exam could join the next pool you are in.
            </p>
            <Link href="/discover" className="btn-ghost mt-4 inline-flex">Find a {runtimeTerms.classLower} to share</Link>
          </div>
        ) : (
          <ul className="space-y-2">
            {referrals.map((r) => (
              <li key={r.id} className="card flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar
                    name={r.referredName ?? "Learner"}
                    userId={r.referredId}
                    size="md"
                    imageUrl={photos.get(r.referredId) ?? null}
                  />
                  <div className="min-w-0">
                    <p className="font-semibold">{r.referredName ?? "A learner"}</p>
                    {/* The state by meaning, always with its words. */}
                    <p className={`text-sm ${STATUS_TONE[r.status] ?? "text-muted-foreground"}`}>
                      {STATUS_COPY[r.status] ?? r.status}
                    </p>
                  </div>
                </div>
                <span className="price">
                  {r.rewardPaise > 0 ? rupees(r.rewardPaise) : "—"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </SectionPanel>

      <p className="mt-6 text-xs text-muted-foreground">
        Rewards are capped per person, and paid only for people who turn up,
        never for sign-ups.
      </p>
    </div>
  );
}
