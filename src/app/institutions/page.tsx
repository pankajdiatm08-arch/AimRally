import Link from "next/link";
import { Building2, CalendarCheck, CheckCircle2, Hourglass, MailCheck, Sparkles, Users } from "lucide-react";
import BackLink from "@/components/common/BackLink";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const metadata = { title: "Institutions and cohorts" };
export const dynamic = "force-dynamic";

export default async function InstitutionsPage() {
  const runtimeTerms = await getRuntimeTerms();
  const [identity, enabled] = await Promise.all([
    getIdentity(),
    isEnabled("enableCohorts"),
  ]);

  // Reached from the landing page's "institutions and cohorts" link, so back
  // goes there rather than into the signed-in app — a college administrator
  // reading this may not have an account yet. "Back to home", matching the
  // other uses of this destination.
  const back = <BackLink href="/" label="Back to home" />;

  /*
   * ⚠️  OFF FOR THIS VIEWER: DO NOT SELL IT. (Owner spec A10, 9 Oct.)
   *
   *     Every institution and cohort page refuses on `enableCohorts`, read
   *     exactly this way. This page used to pitch the feature regardless and
   *     only hid its call to action — a pitch for a door that is shut. With
   *     the flag off it says "not open yet" and links nowhere that is closed.
   *
   *     Not a 404, unlike `/institutions/[id]`: the landing page links here
   *     unconditionally, and a home-page link that 404s reads as broken. This
   *     is the `/topics` and `/referrals` pattern for a linked page that is
   *     not open yet.
   */
  if (!enabled) {
    return (
      <div className="mx-auto max-w-2xl py-8">
        <PageHeader
          back={back}
          tone="calm"
          icon={Hourglass}
          eyebrow="Coming soon"
          title="Institutions and cohorts are not open yet"
          description="In the meantime, browse the classes already forming."
          actions={<Link href="/discover" className="btn-primary">Browse classes</Link>}
        />
      </div>
    );
  }

  /**
   * Only asked for when there is somebody to ask about. `myInstitutions` is
   * scoped by `auth.uid()` inside Postgres, so this cannot return an
   * institution the viewer does not administer.
   */
  const mine = identity
    ? await store().cohorts.myInstitutions().catch(() => [])
    : [];

  return (
    <div className="mx-auto max-w-4xl py-8">
      {/* 9 Oct colour pass: the system's brand band, same words, same h1. */}
      <PageHeader
        back={back}
        tone="brand"
        icon={Building2}
        eyebrow="Institutions and communities"
        title="Run focused live learning for a group you already know."
        description="Private cohorts for colleges, coaching centres and communities. Joining never enrols or charges anyone automatically."
      />

      <SectionPanel tone="brand" icon={Sparkles} title="What an institution can do">
        <div className="grid gap-4 md:grid-cols-3">
          {([
            [Users, "Create a cohort", "Keep a batch, club or community together, privately."],
            [MailCheck, "Invite deliberately", "Members choose whether to join. An invitation never reserves a paid seat."],
            [CalendarCheck, "Attach real classes", `Verified ${runtimeTerms.partnersLower}, with the same attendance, support and refund protections.`],
          ] as const).map(([Icon, title, body]) => (
            <section key={title} className="card p-5">
              {/* A SOLID indigo icon chip on the white card: the pale accent
                  chip vanished against the panel's tint. */}
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden>
                <Icon className="h-5 w-5" />
              </span>
              <h3 className="mt-3 font-bold">{title}</h3>
              <p className="mt-2 text-sm text-foreground">{body}</p>
            </section>
          ))}
        </div>
      </SectionPanel>

      {/*
        ⚠️  NAME THE INSTITUTIONS THEY ADMINISTER, RATHER THAN OFFERING A
            GENERIC DOOR.

            Found while driving this page as a real institution owner:
            Ishani, who owns Kolkata Coaching Centre, landed on three
            cards of marketing copy and a button labelled "View cohorts".
            Her own centre was never named. `/api/institutions` had been
            returning it the whole time with `adminRole: "owner"` — the
            page simply never asked.

            It cost twenty minutes of believing her row was missing from
            the fixtures, and it is worse for a real registrar: the one
            page called "Institutions" does not mention theirs.

            Server-rendered from `store()`, not client-fetched, so it is
            in the HTML rather than appearing a beat later. `.catch` to an
            empty list because a description page must still render if
            the lookup fails — the copy above is useful to a visitor with
            no account at all.
      */}
      {mine.length > 0 ? (
        <SectionPanel tone="brand" icon={Building2} title={mine.length === 1 ? "Your institution" : "Your institutions"}>
          <ul className="space-y-2">
            {mine.map((row) => (
              <li key={row.institutionId}>
                <Link
                  href={`/institutions/${row.institutionId}`}
                  className="card-interactive flex flex-wrap items-center justify-between gap-2 p-4"
                >
                  <span className="min-w-0">
                    <span className="block font-bold">{row.name}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                      {(row.city || row.state) && <span>{[row.city, row.state].filter(Boolean).join(", ")}</span>}
                      {/* A word and a tick on a solid chip, not " · verified"
                          trailing the city. */}
                      {row.verified && (
                        <span className="chip-success">
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                          Verified
                        </span>
                      )}
                    </span>
                  </span>
                  <span className="chip-brand shrink-0 capitalize">
                    {row.adminRole}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <Link href="/cohorts" className="btn-ghost mt-4 inline-flex">
            All cohorts
          </Link>
        </SectionPanel>
      ) : (
        <SectionPanel
          tone="brand"
          icon={Building2}
          title="Open your institution workspace"
          description="Rosters are private, so you need an account to view or manage them."
        >
          <Link
            href={identity ? "/cohorts" : "/login?next=%2Fcohorts"}
            className="btn-primary inline-flex"
          >
            {identity ? "View cohorts" : "Sign in to continue"}
          </Link>
        </SectionPanel>
      )}
    </div>
  );
}
