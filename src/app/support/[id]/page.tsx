import Link from "next/link";
import { notFound } from "next/navigation";
import { LifeBuoy, MessagesSquare, Paperclip } from "lucide-react";
import BackLink from "@/components/common/BackLink";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { getIdentity, myScopes } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import Thread from "./Thread";

export const metadata = { title: "Support conversation" };
export const dynamic = "force-dynamic";

const STATUS_COPY: Record<string, string> = {
  open: "Open",
  waiting_on_support: "We are looking at it",
  waiting_on_user: "Waiting for your reply",
  closed: "Closed",
};

/* The same chips as the help page's list: waiting on you needs action,
   being looked at stays green, a new thread is solid brand indigo (a tint
   chip all but vanished on the calm band), closed is neutral. */
const STATUS_CHIP: Record<string, string> = {
  open: "chip-brand-solid",
  waiting_on_support: "chip-success",
  waiting_on_user: "chip-urgent",
  closed: "chip",
};

/**
 * One support conversation.
 *
 * ⚠️  NOT FOUND, NOT FORBIDDEN, for a conversation that is not yours. A 403
 *     confirms it exists — which is itself information about somebody else's
 *     problem, and support threads carry payment details and safety reports.
 */
export default async function SupportThreadPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const identity = await getIdentity();

  if (!identity) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Sign in required</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          If you wrote in as a guest, we reply by email — there is no thread to
          open without an account.
        </p>
        <Link href="/support" className="btn-primary mt-5 inline-flex">Back to help</Link>
      </div>
    );
  }

  const data = store();
  const conversation = await data.support.byId(id);
  if (!conversation) notFound();

  // `platform` only — matches migration 035's RLS and RPCs exactly. See
  // /admin/support and /api/support/[id] for the same fix and why.
  const scopes = await myScopes();
  const isOwner = conversation.userId === identity.userId;
  const isSupport = scopes.includes("platform");
  if (!isOwner && !isSupport) notFound();

  const messages = await data.support.messages(id).catch(() => []);

  return (
    <div className="mx-auto max-w-2xl py-6">
      {/* The calm band (9 Oct): the category as its eyebrow, the subject as
          the h1, the status chip in the band so it is read with the title. */}
      <PageHeader
        back={
          <BackLink
            href={isSupport && !isOwner ? "/admin/support" : "/support"}
            label={isSupport && !isOwner ? "Back to the support queue" : "Back to help"}
          />
        }
        tone="calm"
        icon={LifeBuoy}
        eyebrow={<span className="inline-block first-letter:uppercase">{conversation.category.replace(/_/g, " ")}</span>}
        title={conversation.subject}
        description={
          <>
            {"Opened "}
            {new Date(conversation.createdAt).toLocaleDateString("en-IN", {
              day: "numeric", month: "long", year: "numeric",
            })}
            {conversation.priority !== "normal" && `, ${conversation.priority} priority`}
          </>
        }
      >
        <span className={STATUS_CHIP[conversation.status] ?? "chip"}>
          {STATUS_COPY[conversation.status] ?? conversation.status}
        </span>
      </PageHeader>

      {/* Context captured at intake, so support does not have to ask which
          session or order this is about. */}
      {Object.keys(conversation.context).length > 0 && (
        <SectionPanel tone="brand" icon={Paperclip} title="Attached automatically">
          <dl className="card space-y-1 p-4 text-sm">
            {Object.entries(conversation.context).map(([k, v]) => (
              <div key={k} className="flex flex-wrap justify-between gap-2">
                <dt className="text-muted-foreground">{k.replace(/_/g, " ")}</dt>
                <dd className="font-mono text-xs">{String(v)}</dd>
              </div>
            ))}
          </dl>
        </SectionPanel>
      )}

      <SectionPanel tone="brand" icon={MessagesSquare} title="Messages">
        <Thread
          conversationId={id}
          messages={messages}
          status={conversation.status}
          canClose={isOwner || isSupport}
          canManageEmail={isSupport}
        />
      </SectionPanel>
    </div>
  );
}
