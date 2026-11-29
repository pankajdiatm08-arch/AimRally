/**
 * PEOPLE, BY THE IDS THEY WERE SEEDED WITH.
 *
 * QA was loaded from the same `mock-data/` rows as the local drivers, so a
 * persona's id is the same on every target that has the seed: PGlite with
 * `DB_SEED=csv`, and the QA project. A scenario that names "rahul" means
 * `00000000-0000-0000-0000-00000000000d` everywhere — resolved from
 * `mock-data/profiles.csv`, never typed into a step.
 *
 * A person who exists only on QA (no CSV row) is resolved by `username` on
 * the target itself.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Rows } from "./targets/types";

export interface Persona {
  id: string;
  username: string;
  fullName: string;
}

/** Minimal RFC-4180 line splitter: quoted fields, doubled quotes, commas inside quotes. */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

let seeded: Map<string, Persona> | undefined;

/** username → persona, from `mock-data/profiles.csv`. Read once. */
export function seededPersonas(): Map<string, Persona> {
  if (seeded) return seeded;
  const text = readFileSync(join(process.cwd(), "mock-data", "profiles.csv"), "utf8");
  const [header = "", ...lines] = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  const cols = splitCsvLine(header);
  const at = (name: string) => {
    const i = cols.indexOf(name);
    if (i < 0) throw new Error(`mock-data/profiles.csv has no "${name}" column`);
    return i;
  };
  const [iId, iUser, iName] = [at("id"), at("username"), at("full_name")];
  seeded = new Map();
  for (const line of lines) {
    const f = splitCsvLine(line);
    const username = (f[iUser] ?? "").trim();
    if (username) seeded.set(username, { id: f[iId] ?? "", username, fullName: f[iName] ?? "" });
  }
  return seeded;
}

/**
 * The four people `rls-against-real-postgres.feature` calls for, cast from
 * QA's seeded personas. On PGlite (no seed) the same four are created fresh
 * per scenario instead — see the "the seeded people exist" step.
 *
 *   learner      rahul   an ordinary learner, no other role
 *   partner      sanjay  a verified partner holding a BPSC credential AND
 *                        spare capacity, so he may own the new BPSC class the
 *                        fixtures create. Not anita, the obvious choice: QA's
 *                        seed gives her 11 active classes against a
 *                        concurrent limit of 3, so the `sessions` trigger
 *                        (030) refuses her a twelfth — TOO_MANY_ACTIVE_SESSIONS.
 *   cohort_staff farida  a REAL cohort administrator (cohort_admins), which
 *                        is the person migration 162 was about — truer than
 *                        PGlite's stand-in, who is a learner with no cohort
 *   staff        pkumar  the seeded staff admin: internal, all four scopes
 *
 * Each is checked against the target in BeforeAll (`verifyQaCast`); a cast
 * that no longer fits QA's data fails the run rather than asserting on the
 * wrong person.
 */
export const QA_CAST = {
  learner: "rahul",
  partner: "sanjay",
  cohort_staff: "farida",
  staff: "pkumar",
} as const;

export type CastRole = keyof typeof QA_CAST;

export interface CastMember extends Persona {
  roles: string[];
}

type Query = (sql: string, params?: unknown[]) => Promise<Rows>;

/** Seeded id first; a QA-only person by username on the target. */
export async function resolvePersona(query: Query, username: string): Promise<Persona> {
  const fromCsv = seededPersonas().get(username);
  const [row] = fromCsv
    ? await query(`select id::text, username, full_name from public.profiles where id = $1`, [fromCsv.id])
    : await query(`select id::text, username, full_name from public.profiles where username = $1`, [username]);
  if (!row) {
    throw new Error(
      fromCsv
        ? `persona "${username}" (${fromCsv.id}) is in mock-data/ but not on this target`
        : `nobody with username "${username}" on this target, and no such persona in mock-data/`,
    );
  }
  return { id: String(row.id), username: String(row.username ?? username), fullName: String(row.full_name ?? "") };
}

/**
 * Resolve the cast and prove each member still is what the scenarios assume.
 * One query per person; runs once per process.
 */
export async function verifyQaCast(query: Query): Promise<Record<CastRole, CastMember>> {
  const out = {} as Record<CastRole, CastMember>;
  const problems: string[] = [];
  for (const [role, username] of Object.entries(QA_CAST) as [CastRole, string][]) {
    const p = await resolvePersona(query, username);
    const [facts] = await query(
      `select
         coalesce((select array_agg(m.role order by m.role) from public.role_memberships m
                    where m.user_id = $1 and m.status = 'active'), '{}')::text[] as roles,
         (select p.is_internal from public.profiles p where p.id = $1) as internal,
         exists (select 1 from public.admin_profiles a where a.user_id = $1
                  and a.scopes @> '{verification,finance,safety,platform}') as all_scopes,
         exists (select 1 from public.mentor_credentials c where c.user_id = $1 and c.domain = 'bpsc'
                  and c.revoked_at is null) as bpsc_credential,
         exists (select 1 from public.cohort_admins c where c.user_id = $1) as cohort_admin,
         (select count(*) from public.sessions s where s.mentor_id = $1
           and s.status in ('scheduled', 'confirmed', 'live'))::int as active_classes,
         public.concurrent_limit($1) as class_limit`,
      [p.id],
    );
    const roles = (facts?.roles as string[] | undefined) ?? [];
    const admin = roles.includes("admin");
    const why = (ok: boolean, msg: string) => { if (!ok) problems.push(`${role} = ${username}: ${msg}`); };
    switch (role) {
      case "learner":
        why(roles.includes("learner") && !admin && !roles.includes("mentor"), `expected an active learner only, has ${roles.join(",")}`);
        break;
      case "partner":
        why(roles.includes("mentor") && !admin, `expected an active mentor who is not staff, has ${roles.join(",")}`);
        why(facts?.bpsc_credential === true, "holds no unrevoked BPSC credential, so cannot own the BPSC fixture class");
        why(
          Number(facts?.active_classes) < Number(facts?.class_limit),
          `has ${facts?.active_classes} active class(es) against a concurrent limit of ${facts?.class_limit}, `
          + "so the sessions trigger would refuse the fixture class (TOO_MANY_ACTIVE_SESSIONS)",
        );
        break;
      case "cohort_staff":
        why(facts?.cohort_admin === true, "is not in cohort_admins");
        why(!admin, "is staff, so would read everything and prove nothing");
        break;
      case "staff":
        why(admin && facts?.internal === true, `expected an internal active admin, has ${roles.join(",")}`);
        why(facts?.all_scopes === true, "lacks one of the verification/finance/safety/platform scopes");
        break;
    }
    out[role] = { ...p, roles };
  }
  if (problems.length) {
    throw new Error(`[qa] the seeded cast no longer fits QA's data — refusing to assert on the wrong people:\n  ${problems.join("\n  ")}`);
  }
  return out;
}
