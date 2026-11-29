import Link from "next/link";
import { BookOpen, LifeBuoy, MessagesSquare, PenLine } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { brand } from "@/config/brand";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import ContactForm from "./ContactForm";
import { changeRequestPrefill, parseChangeRequest } from "@/lib/support/changeRequest";

export const metadata = { title: "Help and support" };
export const dynamic = "force-dynamic";

const STATUS_COPY: Record<string, string> = {
  open: "Open",
  waiting_on_support: "We are looking at it",
  waiting_on_user: "Waiting for you to reply",
  closed: "Closed",
};

/* Status by meaning, as a filled chip rather than coloured text, keeping the
   colours it had: waiting on YOU is the one that needs action (urgent);
   "we are looking at it" stays green; a new thread nobody has picked up yet
   is solid brand indigo rather than green, which would say "handled"; closed
   is neutral. The word is always there too. */
const STATUS_CHIP: Record<string, string> = {
  open: "chip-brand-solid",
  waiting_on_support: "chip-success",
  waiting_on_user: "chip-urgent",
  closed: "chip",
};

/**
 * The support centre (migration 035, app layer).
 *
 * ⚠️  READABLE WITHOUT AN ACCOUNT. Being unable to sign in is one of the
 *     commonest reasons to contact support, so a help page behind a login
 *     is a help page that fails the people who need it most. The FAQ and
 *     the form are both open; only the conversation list is private.
 */
export default async function SupportPage({
  searchParams,
}: {
  searchParams: Promise<{ change?: string | string[]; ref?: string | string[] }>;
}) {
  const enabled = await isEnabled("enableContactSupport");
  const fallbackEnabled = await isEnabled("enableFormSubmitContactFallback");
  const identity = await getIdentity();

  /*
   * 259: "Need to change something you can't edit here?" arrives pre-filled.
   * Only an id travels in the URL; the title is read through the VIEWER's own
   * RLS, so a crafted link names nothing they cannot already see. Any
   * failure is simply an empty form (cosmetic, rule 7).
   */
  const changeAsk = identity && (await isEnabled("enableChangeRequestLink"))
    ? parseChangeRequest(await searchParams)
    : null;
  const prefill = changeAsk
    ? await (async () => {
        const title = changeAsk.kind === "class"
          ? (await store().sessions.summary(changeAsk.id).catch(() => null))?.title
          : (await store().campaigns.summary(changeAsk.id).catch(() => null))?.title;
        return title ? changeRequestPrefill(changeAsk.kind, changeAsk.id, title) : null;
      })()
    : null;

  if (!enabled) {
    return (
      <div className="mx-auto max-w-3xl py-6">
        {/* ⚠️  STAYS A PAGE, NEVER A 404. Somebody with a payment problem
            has to land somewhere. It just no longer says "the routes exist,
            they are simply not public yet", which told a worried learner
            that help was being deliberately kept from them. */}
        <PageHeader
          tone="calm"
          icon={LifeBuoy}
          eyebrow="Help"
          title="Getting help"
          description="Something wrong with a payment or a class? Reply to any email or message from us and it will reach us."
          actions={<Link href="/discover" className="btn-primary">Back to classes</Link>}
        />
      </div>
    );
  }

  const data = store();
  // enableSupportBot gates the FAQ matcher specifically — the form and
  // conversation history above keep working regardless.
  const faqs = (await isEnabled("enableSupportBot"))
    ? await data.support.listFaqs().catch(() => [])
    : [];
  const conversations = identity
    ? await data.support.forUser(identity.userId).catch(() => [])
    : [];

  const byCategory = new Map<string, typeof faqs>();
  for (const f of faqs) {
    byCategory.set(f.category, [...(byCategory.get(f.category) ?? []), f]);
  }

  return (
    <div className="mx-auto max-w-3xl py-6">
      <PageHeader
        tone="calm"
        icon={LifeBuoy}
        eyebrow="Help"
        title="Something not right?"
        description="Most answers are below. If yours is not, write to us. A person reads every message."
      />

      {/* ── Your existing threads, first if you have any ─────────────── */}
      {conversations.length > 0 && (
        <SectionPanel tone="brand" icon={MessagesSquare} title="Your conversations">
          <ul className="space-y-2">
            {conversations.map((c) => (
              <li key={c.id} className="card p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <Link
                    href={`/support/${c.id}`}
                    className="rounded font-semibold hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                  >
                    {c.subject}
                  </Link>
                  <span className={`${STATUS_CHIP[c.status] ?? "chip"} shrink-0`}>
                    {STATUS_COPY[c.status] ?? c.status}
                  </span>
                </div>
                <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                  <span>
                    {new Date(c.lastMessageAt).toLocaleString("en-IN", {
                      dateStyle: "medium", timeStyle: "short",
                    })}
                  </span>
                  {c.priority !== "normal" && <span className="first-letter:uppercase">{c.priority} priority</span>}
                </p>
              </li>
            ))}
          </ul>
        </SectionPanel>
      )}

      {/* ── FAQ ──────────────────────────────────────────────────────── */}
      {faqs.length > 0 && (
        <SectionPanel tone="brand" icon={BookOpen} title="Common questions" className="mt-5">
          <div className="space-y-4">
            {[...byCategory.entries()].map(([cat, items]) => (
              <div key={cat}>
                {/* Sentence case, not spaced capitals. The key is a stored
                    value ("in_person_request"), so it is read as words. */}
                <h3 className="text-sm font-semibold text-accent-foreground first-letter:uppercase">
                  {cat.replace(/_/g, " ")}
                </h3>
                <div className="mt-2 space-y-2">
                  {items.map((f) => (
                    // <details> rather than JS state: it works before
                    // hydration and is keyboard-operable for free.
                    <details key={f.key} className="card p-4">
                      <summary className="cursor-pointer rounded font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
                        {f.question}
                      </summary>
                      <p className="mt-2 text-sm text-foreground">{f.answer}</p>
                      {f.href && (
                        <Link href={f.href} className="mt-2 inline-block rounded text-sm font-semibold text-primary underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
                          Take me there
                        </Link>
                      )}
                    </details>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </SectionPanel>
      )}

      {/* The form's white card on a brand panel; the panel carries the
          heading the form used to draw for itself. */}
      <SectionPanel tone="brand" icon={PenLine} title="Tell us what happened" description="Pick a topic, then describe it in your own words." className="mt-5">
        <ContactForm faqs={faqs} signedIn={Boolean(identity)} fallbackEnabled={fallbackEnabled} initial={prefill} />
      </SectionPanel>

      {/* A safety promise, so a notice in full ink rather than a grey footnote. */}
      <p className="notice-info mt-5">
        {brand.name} will never ask you for a password or a one-time code. If
        somebody does, it is not us. Report it here.
      </p>
    </div>
  );
}
