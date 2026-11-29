import { brand } from "@/config/brand";

/**
 * WHAT WE HOLD, AND WHAT WE NEVER HOLD.
 *
 * ⚠️  THIS TEXT EXISTED AND NOBODY COULD READ IT BEFORE SIGNING UP.
 *
 *     It lived inside `/settings/privacy`, which begins with `getIdentity()`
 *     and shows a sign-in wall to anyone else — while the footer link that
 *     pointed at it said "Privacy and data rights" to signed-out visitors.
 *     So the one moment a person is deciding whether to hand over a phone
 *     number, the answer to "what will you do with it" was behind the very
 *     account they had not created yet.
 *
 *     Extracted rather than copied. Two versions of a privacy statement is
 *     how one of them quietly goes stale, and the stale one is always the
 *     public one.
 *
 * The authenticated page keeps what genuinely needs an identity — deletion,
 * and the blockers on it. This part needs none.
 */
export function PrivacyNotice({ partnerLower }: { partnerLower: string }) {
  return (
    <>
      <section className="card p-5">
        <h2 className="font-bold">What {brand.name} holds about you</h2>
        <dl className="mt-3 space-y-3 text-sm">
          <div>
            <dt className="font-semibold">Your profile</dt>
            <dd className="text-muted-foreground">
              Name, email, phone, timezone and the tracks you are interested
              in. Deleted when your account is.
            </dd>
          </div>
          <div>
            <dt className="font-semibold">Classes and reviews</dt>
            <dd className="text-muted-foreground">
              What you joined and what you wrote. Reviews stay after deletion
              but stop being attributed to you — removing them would rewrite
              a {partnerLower}&apos;s rating retrospectively.
            </dd>
          </div>
          <div>
            <dt className="font-semibold">Payments and invoices</dt>
            <dd className="text-muted-foreground">
              Amounts, dates and invoice numbers.{" "}
              <strong>Kept for eight years because tax law requires it</strong>,
              even after you delete your account.
            </dd>
          </div>
          <div>
            <dt className="font-semibold">What we never hold</dt>
            <dd className="text-muted-foreground">
              Your bank account number, your PAN, or a password. Payout
              details live with the payment provider; we keep only an opaque
              reference.
            </dd>
          </div>
        </dl>
      </section>

      {/* A white card, so it reads on the tinted panel it now sits on (9 Oct). */}
      <section className="card mt-6 p-5">
        <h2 className="font-bold">Verification documents</h2>
        <p className="mt-1 text-sm text-foreground">
          If you applied as a {partnerLower}, your documents are kept private and only
          the reviewer checking them can open them. They are never public and never
          linked from your profile.
        </p>
      </section>
    </>
  );
}
