/**
 * F35 — session materials.
 *
 * Had schema and RLS since migration 018 and no app layer at all, which is
 * why F35 sat at "partial" for four rounds.
 *
 * ⚠️  A MATERIAL IS ATTACHED TO A DELIVERABLE, and the join is the point.
 *     A declared milestone with no file against it is what makes a dispute
 *     answerable three weeks later — so `outstanding()` below is arguably
 *     more important than the download itself, and both sides see it.
 *
 * Storage PATHS only (rule 9). The storage seam signs a short-lived URL at
 * download time; nothing here ever holds one.
 */
import type { Milestone, SessionMaterial } from "../types";
import { asRows, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

type MaterialRow = {
  id: string;
  session_id: string;
  deliverable_id: string | null;
  title: string;
  storage_path: string;
  content_type: string | null;
  size_bytes: number | null;
  uploaded_by: string | null;
  created_at: string;
};

const toMaterial = (r: MaterialRow): SessionMaterial => ({
  id: r.id,
  sessionId: r.session_id,
  deliverableId: r.deliverable_id,
  title: r.title,
  storagePath: r.storage_path,
  contentType: r.content_type,
  sizeBytes: r.size_bytes ?? null,
  uploadedBy: r.uploaded_by,
  createdAt: r.created_at,
});

export function materialsRepo(client: ClientGetter) {
  return {
    /** RLS decides visibility: attendees and the mentor, nobody else. */
    async forSession(sessionId: string): Promise<SessionMaterial[]> {
      const sb = await client();
      const { data } = await sb
        .from("session_materials")
        .select("*")
        .eq("session_id", sessionId)
        .order("created_at");
      return asRows<MaterialRow>(data).map(toMaterial);
    },

    async attach(input: {
      sessionId: string;
      deliverableId: string | null;
      title: string;
      storagePath: string;
      contentType?: string | null;
      sizeBytes?: number | null;
    }): Promise<string> {
      const sb = await client();
      const { data, error } = await sb
        .from("session_materials")
        .insert({
          session_id: input.sessionId,
          deliverable_id: input.deliverableId,
          title: input.title,
          storage_path: input.storagePath,
          content_type: input.contentType ?? null,
          size_bytes: input.sizeBytes ?? null,
        })
        .select("*")
        .maybeSingle();
      assertOk(error);
      return String((data as { id?: string } | null)?.id ?? "");
    },

    async remove(materialId: string): Promise<void> {
      const sb = await client();
      const { error } = await sb.from("session_materials").delete().eq("id", materialId);
      assertOk(error);
    },

    /**
     * Milestones the mentor declared with nothing attached.
     *
     * ⚠️  SHOWN TO BOTH SIDES, and unflattering to the mentor on purpose.
     *     "You said you would send written feedback and there is no file"
     *     is the entire evidentiary basis of a dispute, and hiding it until
     *     somebody complains would mean the complaint arrives with nothing
     *     behind it.
     */
    outstanding(milestones: Milestone[], materials: SessionMaterial[]): Milestone[] {
      const covered = new Set(
        materials.map((m) => m.deliverableId).filter((id): id is string => id !== null)
      );
      // A milestone marked complete WITHOUT a file still counts as
      // outstanding here: marking it done is a claim, and a file is
      // evidence. They are not the same thing.
      return milestones.filter((m) => !covered.has(m.id));
    },
  };
}
