import Link from "next/link";
import { Award, BadgeCheck, SearchCheck } from "lucide-react";
import BackLink from "@/components/common/BackLink";
import { domainStyle, inferDomainFamily } from "@/components/discovery/DomainArtwork";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { brand } from "@/config/brand";
import { getIdentity } from "@/lib/auth/guards";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import { store } from "@/lib/db";

export const metadata = { title: "Your certificates" };
export const dynamic = "force-dynamic";

/**
 * F43 — the learner's own certificates, and the public verifier.
 *
 * One page does both because they are the same object seen from two
 * sides: the holder needs the code to share, and whoever they share it
 * with needs somewhere to check it. Splitting them would mean the
 * verification URL is not the one printed on the certificate.
 */
export default async function CertificatesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const code = (Array.isArray(sp.code) ? sp.code[0] : sp.code) ?? "";

  const data = store();
  const identity = await getIdentity();
  const runtimeTerms = await getRuntimeTerms();

  // Verification runs for anyone, signed in or not — that is the point.
  const claim = code.trim() ? await data.discovery.verifyCertificate(code) : null;
  const mine = identity ? await data.discovery.myCertificates(identity.userId) : [];
  // Existing assessed credentials remain visible even if new issuance is
  // feature-killed later; a kill switch must not erase a factual claim.
  const skillCredentials = identity ? await data.skillCredentials.mine().catch(() => []) : [];

  /*
   * 9 Oct colour pass: a leaf band — certificates are things earned — then
   * the checker on an indigo panel (a working tool) and your own on leaf
   * panels once there is something in them. The h1 text is unchanged.
   */
  return (
    <div className="mx-auto max-w-2xl py-6">
      <PageHeader
        back={<BackLink href="/progress" label="Back to your progress" />}
        tone="success"
        icon={Award}
        title="Certificates"
        description="Check any certificate by its code, and keep the ones you have earned in one place."
      />

      <SectionPanel
        tone="brand"
        icon={SearchCheck}
        title="Check a certificate"
        description="Enter the code printed on it. Anyone can check one; you do not need an account."
      >
        <div className="card p-5">
          <form method="GET" className="flex flex-wrap gap-2">
            <input
              name="code"
              className="input flex-1"
              defaultValue={code}
              placeholder="A1B2C3D4E5"
              aria-label="Certificate code"
            />
            <button type="submit" className="btn-primary">Check</button>
          </form>

          {code.trim() && (
            <div className="mt-4" aria-live="polite">
              {claim ? (
                <div className="rounded-xl border border-l-4 border-success/30 border-l-success bg-success/10 p-4 text-success">
                  <p className="font-bold">This certificate is genuine.</p>
                  <dl className="mt-3 space-y-1 text-sm">
                    <div className="flex gap-2">
                      <dt className="text-success">Awarded to</dt>
                      <dd className="font-semibold">{claim.learnerName}</dd>
                    </div>
                    <div className="flex gap-2">
                      <dt className="text-success">For attending</dt>
                      <dd className="font-semibold">{claim.sessionTitle}</dd>
                    </div>
                    <div className="flex gap-2">
                      <dt className="text-success">Run by</dt>
                      <dd className="font-semibold">
                        {claim.mentorName} — {claim.mentorTitle}
                      </dd>
                    </div>
                    <div className="flex gap-2">
                      <dt className="text-success">On</dt>
                      <dd>
                        {new Date(claim.sessionDate).toLocaleDateString("en-IN", {
                          day: "numeric", month: "long", year: "numeric",
                        })}, {claim.durationMinutes} minutes
                      </dd>
                    </div>
                  </dl>
                  {/* Said plainly, because the reader is deciding what this is
                      worth. Attendance is a smaller claim than competence and
                      should not be allowed to read as one. */}
                  <p className="mt-3 text-xs">
                    {brand.name} certifies <strong>attendance</strong> at this
                    class. It is not an assessment of the holder&apos;s ability.
                  </p>
                </div>
              ) : (
                // Something to act on (check the code), so the orange notice.
                <p className="notice-warning p-4">
                  No certificate has that code. Check for a typo: codes are ten
                  characters, letters and digits.
                </p>
              )}
            </div>
          )}
        </div>
      </SectionPanel>

      {identity && (
        <SectionPanel tone={mine.length === 0 ? "brand" : "success"} icon={Award} title="Yours" className="mt-6">
          {mine.length === 0 ? (
            <div className="card p-5 text-sm text-foreground">
              <p>
                None yet. A certificate is issued after you <em>attend</em> a
                class, not when you book one.
              </p>
              <Link href="/discover" className="btn-ghost btn-sm mt-3 inline-flex">Find a class</Link>
            </div>
          ) : (
            <ul className="space-y-3">
              {/* Each certificate carries its track's hue, as the class it
                  came from did (`card-domain`, the progress page's cards). */}
              {mine.map((c) => (
                <li
                  key={c.id}
                  data-domain={inferDomainFamily({ key: c.verticalKey })}
                  style={domainStyle(inferDomainFamily({ key: c.verticalKey }), c.verticalKey)}
                  className="card-domain p-5"
                >
                  <h3 className="card-title">{c.sessionTitle}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {c.mentorName} — {c.mentorTitle}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {new Date(c.sessionDate).toLocaleDateString("en-IN", {
                      day: "numeric", month: "long", year: "numeric",
                    })}
                  </p>
                  <p className="mt-3 text-sm">
                    Code <code className="rounded bg-muted px-1.5 py-0.5 font-mono">{c.code}</code>{" "}
                    — share this so anyone can verify it.
                  </p>
                </li>
              ))}
            </ul>
          )}
        </SectionPanel>
      )}

      {identity && (
        <SectionPanel
          tone={skillCredentials.length === 0 ? "brand" : "success"}
          icon={BadgeCheck}
          title="Assessed skill credentials"
          description={`Stronger than attendance: each needs attendance, a passed assessment, evidence and a ${runtimeTerms.partner} endorsement.`}
          className="mt-6"
        >
          {skillCredentials.length === 0 ? (
            <p className="card p-4 text-sm text-foreground">None yet.</p>
          ) : (
            <ul className="space-y-3">
              {skillCredentials.map((c) => (
                <li
                  key={c.id}
                  data-domain={inferDomainFamily({ key: c.verticalKey })}
                  style={domainStyle(inferDomainFamily({ key: c.verticalKey }), c.verticalKey)}
                  className="card-domain p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0"><h3 className="card-title">{c.skillName}</h3><p className="mt-1 flex flex-wrap gap-x-3 text-sm text-muted-foreground"><span>{c.projectTitle}</span><span>Score {Math.round(c.scoreBps / 100)}%</span></p></div>
                    {/* Solid: the outcome is the point of the row. */}
                    <span className={c.revoked ? "chip border-transparent bg-destructive text-destructive-foreground" : "chip-success"}>{c.revoked ? "Revoked" : "Verified"}</span>
                  </div>
                  <Link href={`/credentials/skills/${c.code}`} className="btn-ghost btn-sm mt-3 inline-flex">Open verification</Link>
                </li>
              ))}
            </ul>
          )}
        </SectionPanel>
      )}

      {!identity && (
        <p className="mt-8 text-sm text-muted-foreground">
          <Link href="/login" className="font-semibold text-primary underline">Sign in</Link> to see your own
          certificates and assessed credentials.
        </p>
      )}
    </div>
  );
}
