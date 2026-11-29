/**
 * Safety reports and blocks.
 *
 * `isBlocked` exists so the REPOSITORY layer can filter. A block that only
 * hides cards in the UI is not a block — the enrolment trigger in migration
 * 017 refuses a blocked pair even by direct URL, and this predicate is what
 * lets the feed stop showing them in the first place.
 */
import type { SafetyReportRow, UserBlockRow } from "../rows";
import type { SafetyReport, UserBlock } from "../types";
import { asRow, asRows, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

const toReport = (r: SafetyReportRow): SafetyReport => ({
  id: r.id,
  reporterId: r.reporter_id,
  reportedId: r.reported_id,
  sessionId: r.session_id,
  category: r.category,
  detail: r.detail,
  status: r.status,
  resolution: r.resolution,
  resolvedAt: r.resolved_at,
  createdAt: r.created_at,
});

export function safetyRepo(client: ClientGetter) {
  return {
    async file(input: {
      reportedId: string;
      sessionId: string | null;
      category: SafetyReport["category"];
      detail: string;
    }): Promise<{ reportId: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("file_safety_report", {
        p_reported_id: input.reportedId,
        p_session_id: input.sessionId,
        p_category: input.category,
        p_detail: input.detail,
      });
      assertOk(error);
      return { reportId: ((data ?? {}) as { report_id?: string }).report_id ?? "" };
    },

    async queue(status: SafetyReport["status"] = "open"): Promise<SafetyReport[]> {
      const sb = await client();
      const { data } = await sb
        .from("safety_reports")
        .select("*")
        .eq("status", status)
        .order("created_at");
      return asRows<SafetyReportRow>(data).map(toReport);
    },

    async mine(reporterId: string): Promise<SafetyReport[]> {
      const sb = await client();
      const { data } = await sb
        .from("safety_reports")
        .select("*")
        .eq("reporter_id", reporterId)
        .order("created_at", { ascending: false });
      return asRows<SafetyReportRow>(data).map(toReport);
    },

    /** Three upheld inside 90 days suspends the mentor, inside the RPC. */
    async resolve(
      reportId: string,
      outcome: "upheld" | "dismissed",
      resolution: string
    ): Promise<{ status: string; mentorSuspended: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("resolve_safety_report", {
        p_report_id: reportId, p_outcome: outcome, p_resolution: resolution,
      });
      assertOk(error);
      const r = (data ?? {}) as { status?: string; mentor_suspended?: boolean };
      return { status: r.status ?? outcome, mentorSuspended: r.mentor_suspended === true };
    },

    // ── Blocks ──────────────────────────────────────────────────────────
    async block(blockedId: string, blockerId: string, reason: string | null): Promise<void> {
      const sb = await client();
      const { error } = await sb.from("user_blocks").insert({
        blocker_id: blockerId, blocked_id: blockedId, reason,
      });
      assertOk(error);
    },

    async unblock(blockedId: string, blockerId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb
        .from("user_blocks")
        .delete()
        .eq("blocker_id", blockerId)
        .eq("blocked_id", blockedId);
      assertOk(error);
    },

    async myBlocks(blockerId: string): Promise<UserBlock[]> {
      const sb = await client();
      const { data } = await sb.from("user_blocks").select("*").eq("blocker_id", blockerId);
      return asRows<UserBlockRow>(data).map((r) => ({
        blockerId: r.blocker_id,
        blockedId: r.blocked_id,
        reason: r.reason,
        createdAt: r.created_at,
      }));
    },

    /**
     * Either direction counts. If A blocked B, B must not reach A by being
     * the one who books — the point is keeping two people apart, not
     * enforcing a one-way preference.
     */
    async isBlocked(a: string, b: string): Promise<boolean> {
      const sb = await client();
      const { data } = await sb.rpc("is_blocked_between", { p_a: a, p_b: b });
      return asRow<boolean>(data) === true;
    },

    /** Everyone this user has blocked or been blocked by — for feed filtering. */
    async blockedCounterparties(userId: string): Promise<string[]> {
      const sb = await client();
      const [{ data: mine }, { data: theirs }] = await Promise.all([
        sb.from("user_blocks").select("blocker_id, blocked_id").eq("blocker_id", userId),
        sb.from("user_blocks").select("blocker_id, blocked_id").eq("blocked_id", userId),
      ]);
      return [
        ...asRows<UserBlockRow>(mine).map((r) => r.blocked_id),
        ...asRows<UserBlockRow>(theirs).map((r) => r.blocker_id),
      ];
    },
  };
}

export type SafetyRepo = ReturnType<typeof safetyRepo>;
