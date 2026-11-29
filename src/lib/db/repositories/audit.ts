/**
 * Audit trail. Append-only — the database trigger refuses updates and
 * deletes, so there is deliberately no update or delete method here.
 */
import type { AuditRow } from "../rows";
import type { AuditEntry } from "../types";
import { asRows, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

const toEntry = (r: AuditRow): AuditEntry => ({
  id: r.id,
  actorId: r.actor_id,
  actorLabel: r.actor_label ?? null,
  actorRole: r.actor_role,
  action: r.action,
  entityType: r.entity_type,
  entityId: r.entity_id,
  reason: r.reason,
  metadata: r.metadata ?? {},
  createdAt: r.created_at,
});

export function auditRepo(client: ClientGetter) {
  return {
    /**
     * Never throws: an audit write must not break the user's action. The
     * append-only trigger means a MISSING row is the only failure mode, and
     * it is surfaced to the error tracker rather than to the user.
     */
    async write(entry: {
      actorId: string | null;
      actorRole?: string | null;
      action: string;
      entityType?: string | null;
      entityId?: string | null;
      reason?: string | null;
      metadata?: Record<string, unknown>;
    }): Promise<void> {
      try {
        const sb = await client();
        await sb.from("audit_log").insert({
          actor_id: entry.actorId,
          actor_role: entry.actorRole ?? null,
          action: entry.action,
          entity_type: entry.entityType ?? null,
          entity_id: entry.entityId ?? null,
          reason: entry.reason ?? null,
          metadata: entry.metadata ?? {},
        });
      } catch (e) {
        console.error("[audit] failed to write audit row", entry.action, e);
      }
    },

    async list(opts: { action?: string | null; page: number; pageSize: number }): Promise<{
      entries: AuditEntry[];
      total: number;
    }> {
      const sb = await client();
      let q = sb
        .from("audit_log")
        .select("*", { count: "exact" })
        .order("created_at", { ascending: false })
        .range((opts.page - 1) * opts.pageSize, opts.page * opts.pageSize - 1);
      if (opts.action) q = q.eq("action", opts.action);

      const { data, count } = await q;
      return { entries: asRows<AuditRow>(data).map(toEntry), total: count ?? 0 };
    },
  };
}

export type AuditRepo = ReturnType<typeof auditRepo>;
