import { fail, failFromError,failDisabled } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

const cell = (value: unknown): string => {
  const text = value == null ? "" : String(value);
  return `"${text.replaceAll('"', '""')}"`;
};

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getIdentity())) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (!(await isEnabled("enableLmsConnectors"))) return failDisabled();
  const { id } = await params;
  try {
    const data = store();
    const institution = (await data.cohorts.myInstitutions()).find((row) => row.institutionId === id);
    if (!institution) return fail("NOT_FOUND", "Institution not found.", 404);
    const cohorts = (await data.cohorts.myCohorts()).filter((row) => row.institutionId === id);
    const lines = [["record_type", "cohort_id", "cohort_name", "subject_id", "role_or_status", "scheduled_at"]];
    for (const cohort of cohorts) {
      const [roster, sessions] = await Promise.all([
        data.cohorts.roster(cohort.cohortId),
        data.cohorts.sessions(cohort.cohortId),
      ]);
      for (const member of roster) {
        lines.push(["member", cohort.cohortId, cohort.name ?? "", member.userId, `${member.memberRole}:${member.status}`, member.joinedAt ?? ""]);
      }
      for (const session of sessions) {
        lines.push(["session", cohort.cohortId, cohort.name ?? "", session.sessionId, session.status ?? "", session.scheduledAt ?? ""]);
      }
    }
    const csv = lines.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
    const fileName = `${(institution.name ?? "institution").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "institution"}-mentorpool-export.csv`;
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return failFromError(error);
  }
}
