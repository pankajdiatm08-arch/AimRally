import { HandCoins, ShieldCheck, UsersRound } from "lucide-react";

/**
 * Three reasons to be here, for the indigo band beside sign-in and sign-up
 * (9 Oct 2026). The band used to stretch to the form's height with two lines
 * of text in it — a tall empty block the owner read as something failing to
 * load. Each line is a promise the product keeps, in plain words.
 *
 * ⚠️  284: THE MONEY LINE IS TRUE UNDER BOTH BUSINESS MODELS. It used to say
 *     "A licensed payment provider holds it", which stops being true the day
 *     the platform becomes the seller (`enableSellerModel`). The promise a
 *     learner relies on — a class that does not go ahead is refunded in full
 *     — holds either way, so that is what it says.
 */
const REASONS = [
  // 306: true in every joining mode. Not every partner is checked any more
  // (owner, 27 Nov); what IS checked is shown on their profile.
  { icon: ShieldCheck, title: "Review experience and shared evidence", body: "Meet a Learning Partner whose experience and shared evidence you can review, or book a published class." },
  { icon: UsersRound, title: "Learn in a small group", body: "Join a class, or start a pool with people who want the same thing." },
  { icon: HandCoins, title: "Your money is protected", body: "If the class does not go ahead, you get a full refund. Your partner is paid after the class." },
] as const;

export default function JoinReasons() {
  return (
    <ul className="mt-2 space-y-4" data-join-reasons="">
      {REASONS.map(({ icon: Icon, title, body }) => (
        <li key={title} className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white text-[hsl(var(--primary))]" aria-hidden>
            <Icon className="h-5 w-5" />
          </span>
          <span className="min-w-0">
            <span className="block font-semibold text-white">{title}</span>
            <span className="block text-sm text-[hsl(227_45%_91%)]">{body}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
