import Link from "next/link";
import { notFound } from "next/navigation";
import { rupees } from "@/lib/format/money";
import { myScopes, requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import ItemActions from "./ItemActions";

export const metadata = { title: "Queue item" };
export const dynamic = "force-dynamic";

const KINDS = ["dispute", "chargeback", "recovery_case", "discrepancy"] as const;
type Kind = (typeof KINDS)[number];

/**
 * F6 — per-item detail for the admin queue.
 *
 * ⚠️  EVIDENCE FIRST, ACTIONS LAST, AND ONLY THE ONE OR TWO ACTIONS THAT
 *     APPLY. An admin deciding who keeps money should be reading what
 *     happened before they see a button, and a screen offering six buttons
 *     invites the wrong one.
 *
 * ⚠️  THE EVIDENCE WAS ASSEMBLED AT INTAKE, not gathered here. Attendance,
 *     session state and declared-versus-delivered milestones are captured
 *     when a chargeback or dispute opens, while they still exist — a
 *     participant can withdraw and a mentor can edit afterwards, and a
 *     screen that re-derived them would show a different case from the one
 *     that was opened.
 */
export default async function QueueItemPage({
  params,
}: {
  params: Promise<{ kind: string; id: string }>;
}) {
  const { kind, id } = await params;

  if (!KINDS.includes(kind as Kind)) notFound();
  const itemKind = kind as Kind;

  // Every kind here is a money decision, so the scope is `finance` rather
  // than "admin". A verification reviewer has no business resolving a
  // dispute, and the RPCs refuse them regardless of this page.
  const guard = await requireRole(["admin"]);
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Admin access needed</h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  // `myScopes()` reads the caller's own scopes and takes no argument —
  // "whose scopes" is never a parameter an admin gets to choose.
  const scopes = await myScopes();
  const hasFinance = scopes.includes("finance");

  return (
    <div className="mx-auto max-w-2xl py-6">
      <Link href="/admin/queue" className="btn-ghost text-sm">← The queue</Link>

      {/* ⚠️  A refusal NAMES the missing permission. "Forbidden" sends
          somebody to the wrong person; "you need the finance scope" tells
          them who to ask. */}
      {!hasFinance && (
        <p className="mt-4 rounded-xl border border-urgent/30 bg-urgent/10 p-4 text-sm text-urgent">
          You can read this, but resolving it needs the <strong>finance</strong>{" "}
          scope. Ask a platform admin — the actions below are hidden rather than
          shown-and-refused.
        </p>
      )}

      {itemKind === "dispute" && (
        <DisputeDetail id={id} canAct={hasFinance} adminId={guard.identity.userId} />
      )}
      {itemKind === "chargeback" && <ChargebackDetail id={id} canAct={hasFinance} />}
      {itemKind === "recovery_case" && <RecoveryDetail id={id} canAct={hasFinance} />}
      {itemKind === "discrepancy" && <DiscrepancyDetail id={id} canAct={hasFinance} />}
    </div>
  );
}

// ── Dispute ─────────────────────────────────────────────────────────────

async function DisputeDetail({
  id, canAct, adminId,
}: {
  id: string; canAct: boolean; adminId: string;
}) {
  const data = store();
  const dispute = await data.disputes.byId(id);
  if (!dispute) notFound();

  const [session, votes, milestones, settings] = await Promise.all([
    data.sessions.summary(dispute.sessionId),
    data.disputes.votes(id).catch(() => []),
    data.disputes.milestones(dispute.sessionId).catch(() => []),
    data.disputes.settings().catch(() => ({ windowHours: 72, majorityBps: 5000 })),
  ]);

  /**
   * ⚠️  SEPARATION OF DUTIES, checked here so the button is absent rather
   *     than refused. The RPC raises `SEPARATION_OF_DUTIES` regardless — this
   *     is the courtesy, not the enforcement.
   */
  const participants = session
    ? await data.sessions.participants(dispute.sessionId).catch(() => [])
    : [];
  const isParty =
    session?.mentorId === adminId || participants.some((p) => p.userId === adminId);

  const contested = milestones.find((m) => (m.tranche ?? m.sortOrder) === dispute.tranche);

  return (
    <>
      <p className="eyebrow mt-4">Dispute</p>
      <h1 className="mt-2 text-2xl font-bold leading-tight">
        {session?.title ?? "A class"} — milestone {dispute.tranche}
      </h1>

      <dl className="mt-4 grid gap-3 sm:grid-cols-3">
        <Stat label="Votes" value={`${dispute.votes} of ${dispute.paidLearners}`}
          note={`majority needs ${dispute.votesNeeded}`} />
        <Stat label="Status" value={dispute.status.replace(/_/g, " ")}
          note={`${settings.windowHours}h window`} />
        <Stat label="Milestone" value={contested?.completedAt ? "delivered" : "not delivered"}
          note={contested?.label ?? "—"} />
      </dl>

      {/* The electorate is snapshotted, and saying so matters: an admin
          counting heads on the session today would get a different number. */}
      <p className="mt-4 rounded-xl border border-border p-4 text-sm text-muted-foreground">
        {dispute.paidLearners} learners had paid when this opened, and that
        number is <strong>fixed</strong> — a later withdrawal cannot turn a
        minority into a majority.
      </p>

      <section className="mt-6">
        <h2 className="font-bold">What the learners said</h2>
        {votes.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">No reasons recorded.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {votes.map((v, i) => (
              <li key={i} className="card p-4 text-sm">
                <p className="break-words">{v.reason}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {new Date(v.createdAt).toLocaleString("en-IN", {
                    dateStyle: "medium", timeStyle: "short",
                  })}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-6">
        <h2 className="font-bold">Declared versus delivered</h2>
        <ul className="mt-2 space-y-1 text-sm">
          {milestones.map((m) => (
            <li key={m.id} className="flex flex-wrap justify-between gap-2">
              <span>{m.label}</span>
              <span className={m.completedAt ? "text-success" : "text-urgent"}>
                {m.completedAt ? "delivered" : "outstanding"}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {isParty ? (
        <p className="mt-6 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
          <strong>You are a party to this class</strong>, so you cannot decide
          its dispute. Ask another admin — this is enforced in the database, not
          just hidden here.
        </p>
      ) : (
        canAct &&
        (dispute.status === "gathering" || dispute.status === "open") && (
          <ItemActions
            kind="dispute"
            id={id}
            // Two actions, not six. Either the mentor delivered or they did
            // not; anything else is a different conversation.
            actions={[
              { value: "mentor", label: "For the mentor — release the tranche" },
              { value: "learners", label: "For the learners — refund the tranche" },
            ]}
            reasonMinLength={10}
            reasonHint="Both sides are shown this. It is the record if it is queried later."
          />
        )
      )}
    </>
  );
}

// ── Chargeback ──────────────────────────────────────────────────────────

async function ChargebackDetail({ id, canAct }: { id: string; canAct: boolean }) {
  const data = store();
  const cb = await data.finance.chargeback(id);
  if (!cb) notFound();

  return (
    <>
      <p className="eyebrow mt-4">Chargeback</p>
      <h1 className="mt-2 text-2xl font-bold leading-tight">
        {rupees(cb.amountPaise)} pulled back
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {cb.afterRelease
          ? "After the payout was released — a recovery case is open against the mentor."
          : "Before release, so the order was reversed and the seat freed."}
      </p>

      <dl className="mt-4 grid gap-3 sm:grid-cols-3">
        <Stat label="Status" value={cb.status.replace(/_/g, " ")} note={cb.reason} />
        <Stat label="Gateway id" value={cb.gatewayChargebackId.slice(0, 14)} note="from the aggregator" />
        <Stat label="Received" value={new Date(cb.receivedAt).toLocaleDateString("en-IN", {
          day: "numeric", month: "short",
        })} note={cb.afterRelease ? "after release" : "before release"} />
      </dl>

      {/* Assembled at intake. Re-deriving it now would show a different case
          from the one that was opened. */}
      <section className="mt-6">
        <h2 className="font-bold">Evidence captured when this opened</h2>
        {cb.evidence ? (
          <pre className="mt-2 overflow-x-auto rounded-xl border border-border p-4 text-xs">
            {JSON.stringify(cb.evidence, null, 2)}
          </pre>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">
            No evidence snapshot was recorded — this chargeback predates the
            intake capture.
          </p>
        )}
      </section>

      {/* `received` or `representing` only. A chargeback the gateway has
          already decided (`won` / `lost`) has nothing left to submit. */}
      {canAct && (cb.status === "received" || cb.status === "representing") && (
        <ItemActions
          kind="chargeback"
          id={id}
          actions={[{ value: "submit_evidence", label: "Mark evidence submitted to the gateway" }]}
          reasonMinLength={5}
          reasonHint="What was sent, and when. The gateway's own decision arrives separately."
        />
      )}
    </>
  );
}

// ── Recovery case ───────────────────────────────────────────────────────

async function RecoveryDetail({ id, canAct }: { id: string; canAct: boolean }) {
  const data = store();
  const cases = await data.finance.recoveryCases().catch(() => []);
  const item = cases.find((c) => c.id === id);
  if (!item) notFound();

  return (
    <>
      <p className="eyebrow mt-4">Recovery case</p>
      <h1 className="mt-2 text-2xl font-bold leading-tight">
        {rupees(item.amountPaise)} to recover
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">
        A payout was released and then charged back. The mentor&apos;s payouts are
        held until this closes.
      </p>

      <dl className="mt-4 grid gap-3 sm:grid-cols-2">
        <Stat label="Status" value={item.status.replace(/_/g, " ")} note="open cases hold payouts" />
        <Stat label="Opened" value={new Date(item.createdAt).toLocaleDateString("en-IN", {
          day: "numeric", month: "short",
        })} note="exposure recorded from here" />
      </dl>

      <p className="mt-4 rounded-xl border border-urgent/30 bg-urgent/10 p-4 text-sm text-urgent">
        <strong>This mentor cannot be paid while this is open.</strong> An
        unbounded hold is a de-facto refusal to pay, so closing it — either way
        — is time-sensitive.
      </p>

      {canAct && item.status === "open" && (
        <ItemActions
          kind="recovery_case"
          id={id}
          actions={[
            { value: "recovered", label: "Recovered — the money came back" },
            { value: "written_off", label: "Written off — we absorb it" },
            { value: "waived", label: "Waived — not the mentor's fault" },
          ]}
          reasonMinLength={5}
          reasonHint="What was agreed with the mentor. Recorded against their account."
        />
      )}
    </>
  );
}

// ── Reconciliation discrepancy ──────────────────────────────────────────

async function DiscrepancyDetail({ id, canAct }: { id: string; canAct: boolean }) {
  const data = store();
  const open = await data.finance.openDiscrepancies().catch(() => []);
  const item = open.find((d) => d.id === id);
  if (!item) notFound();

  return (
    <>
      <p className="eyebrow mt-4">Reconciliation</p>
      <h1 className="mt-2 text-2xl font-bold leading-tight">
        {item.kind.replace(/_/g, " ")}
      </h1>

      <dl className="mt-4 grid gap-3 sm:grid-cols-2">
        <Stat
          label="Ours"
          value={item.ourState ?? "—"}
          note={item.ourAmountPaise === null ? "what our ledger says" : rupees(item.ourAmountPaise)}
        />
        <Stat
          label="Theirs"
          value={item.theirState ?? "—"}
          note={
            item.theirAmountPaise === null
              ? "what the aggregator says"
              : rupees(item.theirAmountPaise)
          }
        />
      </dl>

      {/* The absence of a "fix it" button is the design, and it is worth
          stating so nobody adds one. */}
      <p className="mt-4 rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-900">
        <strong>There is no automatic correction, deliberately.</strong> A
        correction in the wrong direction turns a reporting problem into a
        financial one, silently and at scale — and the direction is exactly what
        you are least sure of when you find a mismatch. Resolving this records
        what you <em>checked</em>; any money movement is a separate, explicit act.
      </p>

      {canAct && (
        <ItemActions
          kind="discrepancy"
          id={id}
          actions={[{ value: "resolve", label: "Record what I checked" }]}
          reasonMinLength={10}
          reasonHint="What you actually verified — not what you decided. This is the audit trail."
        />
      )}
    </>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="card p-4">
      <dt className="eyebrow">{label}</dt>
      <dd className="mt-1 text-lg font-bold capitalize">{value}</dd>
      <p className="truncate text-xs text-muted-foreground">{note}</p>
    </div>
  );
}
