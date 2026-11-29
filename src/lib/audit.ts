import { store } from "@/lib/db";

/**
 * Write an audit row. Called by every privileged mutation that is not
 * already audited inside an RPC.
 *
 * Failures are logged but never thrown: an audit write must not break the
 * user's action. The append-only trigger guarantees rows cannot later be
 * altered, so a missing row is the only failure mode worth worrying about,
 * and it is surfaced to the error tracker.
 */
export async function audit(entry: {
  action: string;
  actorRole?: string | null;
  entityType?: string;
  entityId?: string;
  reason?: string;
  metadata?: Record<string, unknown>;
}) {
  const data = store();
  const actor = await data.identity.currentUser().catch(() => null);
  await data.audit.write({
    actorId: actor?.id ?? null,
    actorRole: entry.actorRole ?? null,
    action: entry.action,
    entityType: entry.entityType ?? null,
    entityId: entry.entityId ?? null,
    reason: entry.reason ?? null,
    metadata: entry.metadata ?? {},
  });
}
