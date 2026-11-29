/**
 * Assessment share links (121) — "here is the link, anyone can take it".
 *
 * The preview is deliberately reachable without a session: a visitor has to
 * see what they are being asked to sit before being told to sign in. It
 * returns null for a bad, revoked, expired or exhausted token, never a
 * distinct error, because a distinct error confirms which tokens exist.
 */
import { assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

export type ShareLinkPreview = {
  runId: string;
  title: string;
  description: string | null;
  language: string;
  durationMinutes: number;
  questionCount: number;
  maxAttempts: number;
  opensAt: string;
  closesAt: string;
  openNow: boolean;
};

export type ShareLink = {
  id: string;
  token: string;
  label: string | null;
  enabled: boolean;
  expiresAt: string | null;
  maxUses: number | null;
  uses: number;
  createdAt: string;
};

const num = (v: unknown): number => (typeof v === "number" ? v : Number(v ?? 0));

export function assessmentLinksRepo(client: ClientGetter) {
  return {
    async preview(token: string): Promise<ShareLinkPreview | null> {
      const sb = await client();
      const { data, error } = await sb.rpc("assessment_share_link_preview", { p_token: token });
      assertOk(error);
      const r = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
      if (!r) return null;
      return {
        runId: String(r.run_id ?? ""),
        title: String(r.title ?? ""),
        description: r.description == null ? null : String(r.description),
        language: String(r.language ?? "en"),
        durationMinutes: num(r.duration_minutes),
        questionCount: num(r.question_count),
        maxAttempts: num(r.max_attempts),
        opensAt: String(r.opens_at ?? ""),
        closesAt: String(r.closes_at ?? ""),
        openNow: r.open_now === true,
      };
    },

    /** Grants eligibility by creating an ordinary assignment row. Idempotent. */
    async redeem(token: string): Promise<{ runId: string; alreadyRedeemed: boolean }> {
      const sb = await client();
      const { data, error } = await sb.rpc("redeem_assessment_share_link", { p_token: token });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return { runId: String(r.run_id ?? ""), alreadyRedeemed: r.already_redeemed === true };
    },

    async create(input: {
      runId: string; label?: string | null; expiresAt?: string | null; maxUses?: number | null;
    }): Promise<{ id: string; token: string }> {
      const sb = await client();
      const { data, error } = await sb.rpc("create_assessment_share_link", {
        p_run_id: input.runId,
        p_label: input.label ?? null,
        p_expires_at: input.expiresAt ?? null,
        p_max_uses: input.maxUses ?? null,
      });
      assertOk(error);
      const r = (data ?? {}) as Record<string, unknown>;
      return { id: String(r.id ?? ""), token: String(r.token ?? "") };
    },

    /** Revoking is a flag, not a delete: a shut link stays auditable. */
    async setEnabled(linkId: string, enabled: boolean): Promise<void> {
      const sb = await client();
      const { error } = await sb.rpc("set_assessment_share_link_enabled", {
        p_link_id: linkId, p_enabled: enabled,
      });
      assertOk(error);
    },

    async forRun(runId: string): Promise<ShareLink[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("assessment_share_links_for_run", { p_run_id: runId });
      assertOk(error);
      const rows = Array.isArray(data) ? data as Record<string, unknown>[] : [];
      return rows.map((r) => ({
        id: String(r.id ?? ""),
        token: String(r.token ?? ""),
        label: r.label == null ? null : String(r.label),
        enabled: r.enabled === true,
        expiresAt: r.expires_at == null ? null : String(r.expires_at),
        maxUses: r.max_uses == null ? null : num(r.max_uses),
        uses: num(r.uses),
        createdAt: String(r.created_at ?? ""),
      }));
    },
  };
}

export type AssessmentLinksRepo = ReturnType<typeof assessmentLinksRepo>;
