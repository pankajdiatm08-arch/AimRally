import Link from "next/link";
import { CheckCircle2, DoorClosed, GraduationCap, HandCoins, MailX, Users } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { getIdentity } from "@/lib/auth/guards";
import { getConfig } from "@/lib/config/flags";
import { store } from "@/lib/db";
import MentorOutline from "@/components/campaigns/MentorOutline";
import DomainArtwork from "@/components/discovery/DomainArtwork";
import PoolFaq from "@/components/faq/PoolFaq";
import Avatar from "@/components/media/Avatar";
import { verticalLabel } from "@/lib/config/verticalLabel";
import { avatarUrlsFor } from "@/lib/media/service";
import InviteActions from "./InviteActions";

import { terms } from "@/config/terminology";
export const metadata = { title: "You have been invited" };
export const dynamic = "force-dynamic";

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN")}`;

/**
 * What an invited peer sees. Deliberately thin on people and heavy on
 * numbers: the count, the aggregate and the pooled value, never who is
 * already in the pool (Feature 16, privacy scenario).
 */
export default async function InvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const data = store();

  /*
   * ⚠️  223. THIS USED TO BE `inviteByToken`, A PLAIN TABLE READ, AND IT
   *     MEANT THE INVITE PAGE DID NOT WORK FOR THE PERSON IT IS FOR.
   *
   *     `campaign_invites_party_read` (010) admits the inviter, the invitee
   *     and admins. A signed-out recipient is none of them — and because
   *     every invite this product mints leaves `invitee_id` NULL, neither is
   *     a signed-IN one until after they have redeemed. Measured on real
   *     Postgres: service_role 4 rows, anon 0. So a valid, unexpired token
   *     rendered "This invite link is not valid.", identical to a token
   *     typed at random, and the core journey could not be completed.
   *
   *     `invitePreview` is the security-definer projection — the token IS
   *     the authorisation, which is exactly the reasoning 010 wrote above
   *     `accept_campaign_invite` and then applied to redemption alone.
   *
   *     It returns a verdict and, on the valid path only, the campaign id.
   *     It deliberately does NOT return `inviterId`, `inviteeId` or
   *     `inviteeContact` — the last is a raw phone number or email, and RLS
   *     cannot restrict columns, which is why this is a projection rather
   *     than a wider policy.
   */
  const preview = await data.campaigns.invitePreview(token);

  /*
   * ⚠️  261: THE PREVIEW NOW SAYS WHAT IT KNOWS (owner spec A7/A9, 9 Oct).
   *     An expired or declined link still names its pool and whether that
   *     pool is open — pools are public by design — so a visitor who could
   *     still join is offered "Join this pool" instead of being sent to a
   *     generic list (invite links are how pools grow). An ACCEPTED link is
   *     "already used", never shown as a fresh invitation; its own member
   *     still sees the pool as normal.
   */
  const poolHref = preview.campaignId ? `/campaigns/${preview.campaignId}` : null;
  const joinIfOpen = preview.poolOpen && poolHref
    ? <Link href={poolHref} className="btn-primary">Join this pool</Link>
    : undefined;
  if (preview.verdict === "expired") {
    return joinIfOpen
      ? <Dead title="This invite link has expired." body="The learning pool is still open, so you can join it directly." action={joinIfOpen} />
      : <Dead title="This invite link has expired." body="Invite links last 14 days. Ask whoever sent it for a fresh one." />;
  }
  if (preview.verdict === "declined") {
    return <Dead title="This invite was declined." body={joinIfOpen ? "The learning pool is still open if you change your mind." : undefined} action={joinIfOpen} />;
  }
  if (preview.verdict === "accepted" && preview.campaignId) {
    const viewer = await getIdentity();
    const isMemberAlready = viewer ? await data.campaigns.isMember(preview.campaignId, viewer.userId) : false;
    if (!isMemberAlready) {
      return <Dead title="This invite has already been used." body={joinIfOpen ? "The learning pool is still open, so you can join it from its page." : undefined} action={joinIfOpen} />;
    }
    // Their own used link: fall through to the pool, which shows "You are in".
  }
  /*
   * `not_found`, and anything without a pool id, collapse to one refusal.
   * Rule 7: a payload this page cannot make sense of must never render a
   * pool somebody could commit money to.
   */
  if ((preview.verdict !== "valid" && preview.verdict !== "accepted") || !preview.campaignId) {
    return <Dead title="This invite link is not valid." />;
  }

  const campaign = await data.campaigns.summary(preview.campaignId);
  if (!campaign) return <Dead title="That learning pool no longer exists." />;

  const identity = await getIdentity();
  const joined = identity ? await data.campaigns.isMember(campaign.id, identity.userId) : false;
  const closed = campaign.status !== "gathering_learners" && campaign.status !== "open_to_mentors";

  // Every mention of a mentor links to their public profile — someone
  // deciding whether to commit money should be one click from the evidence.
  const mentor = campaign.mentorId
    ? await data.mentors.publicProfile(campaign.mentorId)
    : null;
  // A photograph is cosmetic: any failure falls back to the lettermark.
  const mentorPhoto = mentor
    ? (await avatarUrlsFor([mentor.userId]).catch(() => new Map<string, string>())).get(mentor.userId) ?? null
    : null;

  /*
   * ⚠️  214 WIRED THE FAQ INTO `/campaigns/[id]` AND `/sessions/[id]` AND
   *     NOT INTO THIS PAGE — the one screen whose entire purpose is somebody
   *     deciding whether to join. The invite page served title, description,
   *     price, committed count, pooled value, the partner and the payment
   *     explanation, and none of the questions the creator wrote precisely
   *     for this reader.
   *
   * Read HERE rather than inside the component so a SIGNED-OUT viewer gets
   * it server-rendered. That is the normal case on an invite link — the
   * recipient usually has no account yet — and `faq_for_parent` is granted
   * to `anon` by 214 for exactly this. It is the public read path: the
   * projection itself decides that `pending_review` entries are visible
   * only to the creators, the author and safety staff, so a stranger sees
   * published entries and nothing else.
   *
   * `.catch(() => null)` makes the section absent rather than taking the
   * invite page down with it. Rule 7 cuts that way here for the same reason
   * it does on the pool page: this is not the money surface, and an invite
   * that will not load is worse than an invite with no FAQ.
   */
  const config = await getConfig();
  const faq = config.flags.enablePoolFaq === true
    ? await data.faq.forParent({ campaignId: campaign.id }).catch(() => null)
    : null;

  return (
    <div className="mx-auto max-w-xl py-8">
      {/* 9 Oct: one header card with the thin track rule, the same opening
          as the pool page this invite is for. */}
      <header className="card overflow-hidden p-0">
        <DomainArtwork
          verticalKey={campaign.verticalKey}
          verticalLabel={verticalLabel(config.verticals, campaign.verticalKey)}
          category={config.verticals.find((v) => v.key === campaign.verticalKey)?.category ?? null}
          rule
        />
        <div className="p-5 sm:p-6">
          {/* "<first name> invited you" (261: first word only, never for a
              suspended or departing account); otherwise the old wording. */}
          <p className="eyebrow">{preview.inviterFirstName ? `${preview.inviterFirstName} invited you` : "You have been invited"}</p>
          <h1 className="mt-2 text-3xl font-bold leading-tight">{campaign.title}</h1>
          {campaign.description && (
            <p className="mt-3 text-content text-muted-foreground">{campaign.description}</p>
          )}
        </div>
      </header>

      {/* 9 Oct colour pass: the entity header stays (it is this pool's
          identity card); its SECTIONS carry the colour. The pool and the
          decision sit on marigold "forming" panels, who teaches on brand. */}
      <SectionPanel tone="forming" icon={Users} title="The pool so far" className="mt-6">
        {/* Three across at every width — see the class page's stat row. */}
        <dl className="grid grid-cols-3 gap-2 sm:gap-3">
          <Stat label="Per learner" value={rupees(campaign.perLearnerPaise)}
            note="Same for everyone" />
          <Stat label="Committed" value={String(campaign.learnerCount)}
            note={campaign.learnerCount === 1 ? "learner" : "learners"} />
          <Stat label="Pooled value" value={rupees(campaign.pooledPaise)}
            note={campaign.viable ? `${terms.partners} can respond` : "Still gathering"} />
        </dl>
      </SectionPanel>

      {mentor && (
        /* The class page's "Taught by" block: one link to the profile, the
           face (sealed only by a document review), name, and the credential
           on its own line, never truncated. It was a green box, and green
           here means "you're in", which this is not. */
        <SectionPanel tone="brand" icon={GraduationCap} title={terms.partner} className="mt-5">
        <div className="card p-4">
          <Link
            href={`/mentors/${mentor.userId}`}
            className="group flex items-center gap-3 rounded-xl border border-border bg-accent p-3 transition hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <Avatar
              name={mentor.fullName ?? terms.partner}
              userId={mentor.userId}
              size="lg"
              verified={Boolean(mentor.verifiedTitle)}
              verifiedTitle={mentor.verifiedTitle}
              imageUrl={mentorPhoto}
            />
            <span className="min-w-0">
              <span className="block font-bold group-hover:text-primary group-hover:underline">
                {mentor.fullName ?? terms.partner}
              </span>
              {mentor.verifiedTitle && (
                <span className="block text-sm text-muted-foreground">{mentor.verifiedTitle}</span>
              )}
            </span>
          </Link>
          <p className="mt-2 text-sm text-muted-foreground">
            See their classes, ratings and links before you commit.
          </p>
          {/* What they said they would teach, milestone by milestone. Directly
              under who they are, because the two answer one question together.
              Absent entirely when no partner has accepted yet. */}
          <MentorOutline outline={campaign.mentorOutline} className="mt-4" />
        </div>
        </SectionPanel>
      )}
      {/* Mounted here when there is no partner block to hold it, as before. */}
      {!mentor && <MentorOutline outline={campaign.mentorOutline} className="mt-4" />}

      {/*
        The decision. A closed pool is said plainly; joined is DONE (a
        success panel); otherwise the choice sits on the forming panel with
        the money promise directly above the buttons that act on it.
      */}
      {closed ? (
        <SectionPanel tone="forming" icon={DoorClosed} title="This learning pool is no longer accepting learners." className="mt-5" />
      ) : joined ? (
        <SectionPanel tone="success" icon={CheckCircle2} title="You are in" className="mt-5">
          <p className="card p-4 text-sm font-semibold text-foreground">
            You are already in this learning pool. You will be told when a {terms.partnerLower} takes it on.
          </p>
        </SectionPanel>
      ) : (
        <SectionPanel tone="forming" icon={HandCoins} title="Join this pool" className="mt-5">
          <div className="card p-4 sm:p-5">
            {/* Kept whole: nothing is charged now, and the price is locked. */}
            <p className="text-sm text-foreground">
              Nothing is charged now. You pay only once an eligible {terms.partnerLower} takes it on,
              and the price is locked at {rupees(campaign.perLearnerPaise)} for everyone,
              including anyone who joins later.
            </p>
            {identity ? (
              <InviteActions token={token} />
            ) : (
              <div className="mt-4">
                <p className="text-sm font-semibold">Sign in to join this learning pool.</p>
                <Link href="/login" className="btn-primary mt-3 inline-flex">Sign in</Link>
              </div>
            )}
          </div>
        </SectionPanel>
      )}

      {/*
        Below the decision, not above it. The generated entries at the top of
        this section answer refunds, who is teaching, when it runs and
        certificates — so it reads as the detail somebody drops into after
        the headline numbers, which is the order the pool page uses too.
      */}
      {faq && <PoolFaq endpoint={`/api/campaigns/${campaign.id}/faq`} initial={faq} />}
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="card min-w-0 p-3 sm:p-4">
      <dt className="eyebrow">{label}</dt>
      <dd className="mt-1 text-xl font-bold sm:text-2xl">{value}</dd>
      <p className="break-words mt-0.5 text-sm leading-snug text-muted-foreground">{note}</p>
    </div>
  );
}

/* A dead invite still opens on the invite's marigold band (it is about a
   pool), with the one way onward on the band itself. */
function Dead({ title, body, action }: { title: string; body?: string; action?: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-xl py-10">
      <PageHeader
        tone="forming"
        icon={MailX}
        eyebrow="Invite"
        title={title}
        description={body}
        actions={action ?? <Link href="/discover" className="btn-ghost">Browse classes</Link>}
      />
    </div>
  );
}
