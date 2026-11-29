"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, CheckCircle2, ListChecks, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import SessionTime from "@/components/common/SessionTime";
import SectionPanel from "@/components/layout/SectionPanel";
import SheetSelect from "@/components/ui/SheetSelect";
import type { Milestone, PaymentStageAuthoring } from "@/lib/db";
import { DELIVERY_BLOCKED_REASON, type DeliveryAvailability } from "@/lib/sessions/deliveryAvailability";

export type Deliverable = {
  id: string;
  label: string;
  completedAt: string | null;
  /**
   * Whether the database would accept a mark NOW (`deliveryAvailability`,
   * computed on the server). Optional so an old caller keeps today's
   * behaviour — the database still refuses an early mark either way.
   */
  availability?: DeliveryAvailability;
  /** 258/266: the part this stage covers, or null for the whole class. */
  chapterId?: string | null;
};

/**
 * 266. Present only while `enablePaymentStageAuthoring` is on for this
 * partner — the page passes null otherwise, and then nothing new renders.
 */
export type StageAuthoring = {
  /** What the database says may still change (`payment_stage_locks`). */
  locks: PaymentStageAuthoring;
  /** The class's parts, for "covers part"; empty when it has none. */
  parts: { id: string; title: string; startsAt: string }[];
  /** For a new stage's "You can mark this once it starts". */
  classStartsAt: string;
};

/** What every authoring route answers: the stages and the locks. */
type StageSnapshot = { stages: Milestone[]; authoring: PaymentStageAuthoring };

/** One line naming what is settled, and what is still possible. */
function lockedLine(locks: PaymentStageAuthoring): string | null {
  switch (locks.lockedBy) {
    case "class_begun":
      return "This class has begun, so its payment stages are settled.";
    case "stage_settled":
      return "A stage has been delivered or disputed, so the payment stages are settled.";
    case "money_held":
      return "A learner has paid for this class with these stages, so you can add a stage or say which part one covers, but not rename, move or remove one. To change one, ask support.";
    case "stage_limit":
      return `This class has the most payment stages it can have (${locks.maxStages}).`;
    default:
      return null;
  }
}

/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  The deliverables, and the only way to mark one delivered.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️  THIS DID NOT EXIST, AND NEITHER DID ANY OTHER WAY TO SET `completedAt`.
 *
 *     Everything underneath was already built: `mark_milestone_complete`
 *     (migration 020) with its own ownership check, audit row and
 *     idempotency; the mock RPC; `disputes.markComplete`; and
 *     `markMilestoneComplete` in `lib/disputes/service.ts`.
 *
 *     Nothing called any of it. There was no API route and no control, so no
 *     milestone could ever be marked delivered — while the page above
 *     rendered "{delivered} of {n} milestones delivered", a number that could
 *     only ever be whatever the seed data said. `/admin/payouts` is real,
 *     reachable and correctly scoped to `finance`, and had no organic way to
 *     receive anything to release. Milestone payouts were a complete dead
 *     end, not a partial one.
 *
 * ⚠️  DELIVERABLES ARE NOT CHAPTERS, AND THE PAGE CALLS BOTH "MILESTONES".
 *
 *     `session_deliverables` (018) is this; `session_chapters` (029) is the
 *     pricing/duration plan in `MilestonePanel`. Two tables, one word. A
 *     first attempt put this control in the chapter panel and would have
 *     passed a chapter id to a deliverable parameter.
 *
 * ⚠️  266: AND NOTHING COULD DECLARE ONE. Stages existed in seed data only.
 *     With `authoring` present the panel adds, renames, reorders and removes
 *     stages and says which part each covers. The database decides what is
 *     still allowed (`payment_stage_locks`) and every answer carries the new
 *     locks, so a control is offered only where it would be accepted.
 *
 * The wording says what marking does — it starts the dispute window, after
 * which that tranche releases to the partner. A bare tick would hide that
 * this is the action that moves money.
 */
export default function DeliverableList({
  sessionId,
  initial,
  timezone = null,
  authoring = null,
}: {
  sessionId: string;
  initial: Deliverable[];
  /** The class's IANA zone, for "You can mark this from …". */
  timezone?: string | null;
  /** 266. Null while the flag is off: nothing new renders. */
  authoring?: StageAuthoring | null;
}) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [locks, setLocks] = useState<PaymentStageAuthoring | null>(authoring?.locks ?? null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newLabel, setNewLabel] = useState("");
  const [newPart, setNewPart] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState("");

  /*
   * After `router.refresh()` the server sends fresh props; take them, so the
   * list and its locks are the database's again rather than this tab's.
   */
  useEffect(() => { setItems(initial); }, [initial]);
  useEffect(() => { setLocks(authoring?.locks ?? null); }, [authoring]);

  const parts = authoring?.parts ?? [];
  // Null whenever the page passed no authoring: every 266 control keys off it.
  const activeLocks: PaymentStageAuthoring | null = authoring ? locks : null;
  const authoringOn = activeLocks !== null;

  // Unchanged when authoring is off: no stages, no panel.
  if (items.length === 0 && !authoringOn) return null;

  /** A stage changed here can only be one the class has not reached yet. */
  const notStartedFor = (chapterId: string | null | undefined): DeliveryAvailability => ({
    state: "not_started",
    startsAt: parts.find((p) => p.id === chapterId)?.startsAt ?? authoring?.classStartsAt ?? new Date().toISOString(),
  });

  function apply(snapshot: StageSnapshot) {
    setLocks(snapshot.authoring);
    setItems((prev) =>
      snapshot.stages.map((s) => {
        const before = prev.find((p) => p.id === s.id);
        // The same part as before keeps the server's verdict; anything new or
        // re-linked is a stage the class has not reached (authoring closes at
        // the start), so it waits for its own start.
        const keep = before !== undefined && (before.chapterId ?? null) === (s.chapterId ?? null);
        return {
          id: s.id,
          label: s.label,
          completedAt: s.completedAt,
          chapterId: s.chapterId,
          availability: s.completedAt ? undefined : keep ? before?.availability : notStartedFor(s.chapterId),
        };
      })
    );
  }

  async function send(url: string, init: RequestInit, what: string): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(url, {
        ...init,
        headers: init.body ? { "Content-Type": "application/json" } : undefined,
      });
      // `.catch(() => null)`: an error page is not JSON, and must not throw
      // past this handler and leave the panel silent.
      const json = await res.json().catch(() => null);
      if (!json || !json.ok) {
        setError(json?.error?.message ?? `Could not ${what} (HTTP ${res.status}). Nothing has changed.`);
        return false;
      }
      apply(json.data as StageSnapshot);
      router.refresh();
      return true;
    } catch {
      setError("Could not reach the server. Nothing has changed.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  const stageUrl = (id: string) => `/api/sessions/${sessionId}/payment-stages/${id}`;

  async function addStage(e: React.FormEvent) {
    e.preventDefault();
    const done = await send(`/api/sessions/${sessionId}/payment-stages`, {
      method: "POST",
      body: JSON.stringify({ label: newLabel.trim(), chapterId: newPart || null }),
    }, "add that stage");
    if (done) { setNewLabel(""); setNewPart(""); }
  }

  async function saveRename(id: string) {
    const done = await send(stageUrl(id), {
      method: "PATCH",
      body: JSON.stringify({ action: "rename", label: editLabel.trim() }),
    }, "rename that stage");
    if (done) setEditingId(null);
  }

  const move = (id: string, position: number) =>
    void send(stageUrl(id), { method: "PATCH", body: JSON.stringify({ action: "move", position }) }, "move that stage");

  const link = (id: string, chapterId: string | null) =>
    void send(stageUrl(id), { method: "PATCH", body: JSON.stringify({ action: "link", chapterId }) }, "change the part that stage covers");

  const remove = (id: string) => void send(stageUrl(id), { method: "DELETE" }, "remove that stage");

  async function markDelivered(id: string) {
    setBusyId(id);
    setError(null);
    try {
      const res = await fetch(`/api/sessions/${sessionId}/milestones/${id}/complete`, {
        method: "POST",
      });
      /**
       * `.catch(() => null)` because a non-JSON body — an error page — would
       * otherwise throw past this handler and leave the panel silent. That is
       * exactly how the verification upload hid a 500 for weeks.
       */
      const json = await res.json().catch(() => null);
      if (!json || !json.ok) {
        setError(
          json?.error?.message ??
          `Could not mark that delivered (HTTP ${res.status}). Nothing has changed.`
        );
        return;
      }
      setItems((prev) =>
        prev.map((d) => (d.id === id ? { ...d, completedAt: new Date().toISOString(), availability: undefined } : d))
      );
      router.refresh();
    } catch {
      setError("Could not reach the server. Nothing has changed.");
    } finally {
      setBusyId(null);
    }
  }

  const partOptions = [
    { value: "", label: "The whole class" },
    ...parts.map((p) => ({ value: p.id, label: p.title })),
  ];
  const partTitle = (chapterId: string | null | undefined) =>
    chapterId ? parts.find((p) => p.id === chapterId)?.title ?? null : null;
  const canRestructure = activeLocks?.canRestructure === true;
  const canLink = activeLocks?.canLink === true && parts.length > 0;
  const canAdd = activeLocks?.canAdd === true;
  const lockLine = activeLocks ? lockedLine(activeLocks) : null;

  /*
   * ⚠️  FLAG OFF: THE PRE-266 PANEL, VERBATIM. Kept as its own branch rather
   *     than threaded through the authoring markup, so switching
   *     `enablePaymentStageAuthoring` off renders exactly what it did before —
   *     same structure, same classes, same data-* hooks — and no probe,
   *     journey or screenshot taken with the flag off can tell 266 happened.
   */
  if (!authoringOn) {
    return (
      <SectionPanel
        tone="brand"
        icon={ListChecks}
        // "Payment stages": the one name for deliverables everywhere (the
        // learner's instalments page uses it too). Parts are the other panel.
        title="Payment stages"
        description="Mark each stage delivered once you have taught it in the live room. Each stage pays out after its own review window, not in one lump at the end."
        className="mt-6"
      >
        <ul className="space-y-2">
          {items.map((d) => {
            const blocked = d.availability && d.availability.state !== "ready" ? d.availability : null;
            return (
            <li
              key={d.id}
              data-deliverable-id={d.id}
              data-delivered={d.completedAt ? "true" : "false"}
              data-delivery-availability={d.completedAt ? undefined : d.availability?.state}
              className={d.completedAt
                ? "flex items-center justify-between gap-3 rounded-xl border border-l-4 border-success/40 border-l-success bg-card p-3"
                : "flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-3"}
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-bold">{d.label}</p>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  {d.completedAt ? (
                    <span className="chip-success">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                      Delivered
                    </span>
                  ) : blocked?.state === "not_started" ? (
                    <span id={`deliver-why-${d.id}`}>
                      You can mark this once it starts:{" "}
                      {timezone ? <SessionTime utc={blocked.startsAt} canonicalTz={timezone} /> : "after it begins"}
                    </span>
                  ) : blocked ? (
                    <span id={`deliver-why-${d.id}`}>{DELIVERY_BLOCKED_REASON[blocked.state]}</span>
                  ) : (
                    "Not yet delivered"
                  )}
                </p>
              </div>

              {!d.completedAt && (
                <button
                  type="button"
                  onClick={() => void markDelivered(d.id)}
                  // Disabled, not hidden, while the database would refuse: the
                  // partner sees the control and, beside it, exactly when or
                  // how it becomes available.
                  disabled={busyId !== null || blocked !== null}
                  aria-label={`Mark ${d.label} delivered`}
                  aria-describedby={blocked ? `deliver-why-${d.id}` : undefined}
                  className="btn-ghost inline-flex shrink-0 items-center gap-1.5 text-xs"
                >
                  {busyId === d.id
                    ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    : <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />}
                  {busyId === d.id ? "Marking…" : "Mark delivered"}
                </button>
              )}
            </li>
            );
          })}
        </ul>

        {error && (
          <p role="alert" className="mt-3 text-sm font-semibold text-destructive">{error}</p>
        )}
      </SectionPanel>
    );
  }

  return (
    <SectionPanel
      tone="brand"
      icon={ListChecks}
      // "Payment stages": the one name for deliverables everywhere (the
      // learner's instalments page uses it too). Parts are the other panel.
      title="Payment stages"
      // 266: the one line that says what a stage DOES, then how to mark it.
      description="Each stage releases its share of your payment after its review window. Mark each one delivered once you have taught it in the live room."
      className="mt-6"
    >
      {lockLine && (
        <p className="card mb-3 p-3 text-sm text-foreground" data-payment-stage-lock={activeLocks?.lockedBy ?? undefined}>
          {lockLine}
        </p>
      )}

      {authoringOn && items.length === 0 && (
        <p className="card mb-3 p-3 text-sm text-foreground">
          No payment stages yet, so your share is released in one payment after the class. Add a stage for each piece of work you will deliver.
        </p>
      )}

      {items.length > 0 && (
      <ul className="space-y-2">
        {items.map((d, i) => {
          const blocked = d.availability && d.availability.state !== "ready" ? d.availability : null;
          const covers = partTitle(d.chapterId);
          const editing = editingId === d.id;
          return (
          <li
            key={d.id}
            /*
              A stable hook for automation. The id is otherwise only in a JS
              closure, so a probe or journey has no way to name one specific
              milestone — which is exactly the class of problem that made an
              audit script hit an ambiguous locator elsewhere on this page.
              `data-*` costs nothing and is not a styling or a11y concern.
            */
            data-deliverable-id={d.id}
            data-delivered={d.completedAt ? "true" : "false"}
            data-delivery-availability={d.completedAt ? undefined : d.availability?.state}
            /*
              White rows on the brand panel; a delivered one gains the leaf
              edge, and the state is carried by the WORD "Delivered" as well.
              Colour alone excludes roughly one man in twelve, and this is a
              money-bearing state.
            */
            className={d.completedAt
              ? "rounded-xl border border-l-4 border-success/40 border-l-success bg-card p-3"
              : "rounded-xl border border-border bg-card p-3"}
          >
            <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              {/* 266: the stage's number IS its tranche — the Parts panel's step idiom. */}
              {authoringOn && (
                <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                  {i + 1}
                </span>
              )}
            <div className="min-w-0">
              {editing ? (
                <form
                  onSubmit={(e) => { e.preventDefault(); void saveRename(d.id); }}
                  className="flex flex-wrap items-center gap-2"
                >
                  <label className="sr-only" htmlFor={`stage-rename-${d.id}`}>New name for {d.label}</label>
                  <input
                    id={`stage-rename-${d.id}`}
                    className="input"
                    value={editLabel}
                    required
                    minLength={3}
                    maxLength={120}
                    autoFocus
                    onChange={(e) => setEditLabel(e.target.value)}
                  />
                  <button type="submit" className="btn-primary btn-sm" disabled={busy || editLabel.trim().length < 3}>
                    {busy ? "Saving…" : "Save"}
                  </button>
                  <button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={() => setEditingId(null)}>
                    Cancel
                  </button>
                </form>
              ) : (
                <p className="truncate text-sm font-bold">
                  {authoringOn && <span className="sr-only">Stage {i + 1}. </span>}{d.label}
                </p>
              )}
              <p className="mt-0.5 text-sm text-muted-foreground">
                {d.completedAt ? (
                  <span className="chip-success">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                    Delivered
                  </span>
                ) : blocked?.state === "not_started" ? (
                  <span id={`deliver-why-${d.id}`}>
                    You can mark this once it starts:{" "}
                    {timezone ? <SessionTime utc={blocked.startsAt} canonicalTz={timezone} /> : "after it begins"}
                  </span>
                ) : blocked ? (
                  <span id={`deliver-why-${d.id}`}>{DELIVERY_BLOCKED_REASON[blocked.state]}</span>
                ) : (
                  "Not yet delivered"
                )}
              </p>
              {authoringOn && covers && !canLink && (
                <p className="mt-0.5 text-sm text-foreground">Covers {covers}</p>
              )}
            </div>
            </div>

            {!d.completedAt && (
              <button
                type="button"
                onClick={() => void markDelivered(d.id)}
                // Disabled, not hidden, while the database would refuse: the
                // partner sees the control and, beside it, exactly when or
                // how it becomes available.
                disabled={busyId !== null || busy || blocked !== null}
                aria-label={`Mark ${d.label} delivered`}
                aria-describedby={blocked ? `deliver-why-${d.id}` : undefined}
                className="btn-ghost inline-flex shrink-0 items-center gap-1.5 text-xs"
              >
                {busyId === d.id
                  ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                  : <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />}
                {busyId === d.id ? "Marking…" : "Mark delivered"}
              </button>
            )}
            </div>

            {/* 266: the stage's own controls, only where the database would accept them. */}
            {authoringOn && !editing && (canRestructure || canLink) && (
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
                {canLink && (
                  <div className="w-full sm:w-auto">
                    <SheetSelect
                      id={`stage-part-${d.id}`}
                      label="Covers part"
                      ariaLabel={`Part ${d.label} covers`}
                      groups={[{ options: partOptions }]}
                      value={d.chapterId ?? ""}
                      onValueChange={(v) => link(d.id, v || null)}
                      disabled={busy}
                      className="w-full sm:w-56"
                    />
                  </div>
                )}
                {canRestructure && (
                  <>
                    <button
                      type="button"
                      className="btn-ghost inline-flex items-center gap-1 text-xs"
                      disabled={busy || i === 0}
                      aria-label={`Move ${d.label} earlier`}
                      onClick={() => move(d.id, i)}
                    >
                      <ArrowUp className="h-3.5 w-3.5" aria-hidden />
                      Earlier
                    </button>
                    <button
                      type="button"
                      className="btn-ghost inline-flex items-center gap-1 text-xs"
                      disabled={busy || i === items.length - 1}
                      aria-label={`Move ${d.label} later`}
                      onClick={() => move(d.id, i + 2)}
                    >
                      <ArrowDown className="h-3.5 w-3.5" aria-hidden />
                      Later
                    </button>
                    <button
                      type="button"
                      className="btn-ghost inline-flex items-center gap-1 text-xs"
                      disabled={busy}
                      aria-label={`Rename ${d.label}`}
                      onClick={() => { setEditingId(d.id); setEditLabel(d.label); setError(null); }}
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden />
                      Rename
                    </button>
                    <button
                      type="button"
                      className="btn-ghost inline-flex items-center gap-1 text-xs"
                      disabled={busy}
                      aria-label={`Remove ${d.label}`}
                      onClick={() => remove(d.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      Remove
                    </button>
                  </>
                )}
              </div>
            )}
          </li>
          );
        })}
      </ul>
      )}

      {/* 266: add a stage — at the end; reorder after. */}
      {canAdd && (
        <form
          onSubmit={addStage}
          className={`card grid gap-2 p-4 ${parts.length > 0 ? "sm:grid-cols-[1fr_14rem_auto]" : "sm:grid-cols-[1fr_auto]"} ${items.length > 0 ? "mt-4" : ""}`}
          data-payment-stage-add
        >
          <div>
            <label className="label" htmlFor="stage-new-label">Add a stage</label>
            <input
              id="stage-new-label"
              className="input"
              value={newLabel}
              required
              minLength={3}
              maxLength={120}
              placeholder="Two marked practice answers"
              onChange={(e) => setNewLabel(e.target.value)}
            />
          </div>
          {parts.length > 0 && (
            <div>
              <label className="label" htmlFor="stage-new-part">Covers part</label>
              <SheetSelect
                id="stage-new-part"
                label="Covers part"
                groups={[{ options: partOptions }]}
                value={newPart}
                onValueChange={setNewPart}
                disabled={busy}
                className="w-full"
              />
            </div>
          )}
          <div className="flex items-end">
            <button type="submit" className="btn-primary inline-flex w-full items-center justify-center gap-1.5 sm:w-auto" disabled={busy || newLabel.trim().length < 3}>
              <Plus className="h-4 w-4" aria-hidden />
              {busy ? "Saving…" : "Add stage"}
            </button>
          </div>
        </form>
      )}

      {error && (
        <p role="alert" className="mt-3 text-sm font-semibold text-destructive">{error}</p>
      )}
    </SectionPanel>
  );
}
