import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Do the mock's flag defaults (`mock-data/feature_flags.csv`) agree with what
 * the migrations create? Shared by `scripts/verify-flag-parity.ts` (the CLI,
 * with `--fix`) and `flagParity.test.ts` (the permanent check, 14 Oct review:
 * "flag parity is still a script, not a test"). The database is the authority
 * — see the script's header for why that direction is not arbitrary.
 */
export type FlagShape = { rollout: string; learner: boolean | null; mentor: boolean | null; anonymous: boolean | null };

/** RFC-4180-ish: quoted fields may contain commas and doubled quotes. */
export function splitLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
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

export const tri = (v: string | boolean | undefined | null): boolean | null => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "boolean") return v;
  return String(v).toLowerCase() === "true";
};

export function csvFlags(root = process.cwd()): Map<string, FlagShape> {
  const text = readFileSync(join(root, "mock-data", "feature_flags.csv"), "utf8");
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  const header = splitLine(lines[0]!);
  const at = (name: string) => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`feature_flags.csv has no "${name}" column`);
    return i;
  };
  const iKey = at("key"), iRollout = at("rollout");
  const iLearner = at("learner_enabled"), iMentor = at("mentor_enabled"), iAnon = at("anonymous_enabled");
  const map = new Map<string, FlagShape>();
  for (const line of lines.slice(1)) {
    const c = splitLine(line);
    map.set(c[iKey]!, {
      // A BLANK `rollout` TAKES THE COLUMN DEFAULT, WHICH IS 'all' — the most
      // permissive value. Modelling it as anything else would hide the drift.
      rollout: (c[iRollout] ?? "").trim() || "all",
      learner: tri(c[iLearner]),
      mentor: tri(c[iMentor]),
      anonymous: tri(c[iAnon]),
    });
  }
  return map;
}

/** Divergences that are DELIBERATE, each with the reason it is deliberate. */
export const INTENTIONAL: Record<string, string> = {
  enableLowerEnvTestLab:
    "Lower-environment persona factory and guided journeys. ON in the mock is the " +
    "point of the mock; 044 deliberately omits it from the production backfill so a " +
    "console can never switch it on in prod.",
};

export type FlagParity = {
  dbCount: number; csvCount: number;
  liveButUntested: string[]; rolloutDrift: string[]; audienceDrift: string[];
  onlyInDb: string[]; onlyInCsv: string[];
};

export function diffFlagParity(dbFlags: Map<string, FlagShape>, csv: Map<string, FlagShape>): FlagParity {
  const liveButUntested: string[] = [], rolloutDrift: string[] = [], audienceDrift: string[] = [];
  for (const [key, row] of dbFlags) {
    if (key in INTENTIONAL) continue;
    const mock = csv.get(key);
    if (!mock) continue;
    if (mock.rollout !== row.rollout) {
      const line = `${key.padEnd(38)} mock=${mock.rollout.padEnd(6)} database=${row.rollout}`;
      if (mock.rollout === "none" && row.rollout === "all") liveButUntested.push(line);
      else rolloutDrift.push(line);
    }
    for (const aud of ["learner", "mentor", "anonymous"] as const) {
      if (mock[aud] !== row[aud]) audienceDrift.push(`${`${key}.${aud}`.padEnd(48)} mock=${String(mock[aud]).padEnd(5)} database=${String(row[aud])}`);
    }
  }
  return {
    dbCount: dbFlags.size, csvCount: csv.size, liveButUntested, rolloutDrift, audienceDrift,
    onlyInDb: [...dbFlags.keys()].filter((k) => !csv.has(k)),
    onlyInCsv: [...csv.keys()].filter((k) => !dbFlags.has(k)),
  };
}

/** The database side, from any client that can run one query. */
export async function dbFlagShapes(query: <T>(sql: string) => Promise<{ rows: T[] }>): Promise<Map<string, FlagShape>> {
  const res = await query<{ key: string; rollout: string; learner_enabled: boolean | null; mentor_enabled: boolean | null; anonymous_enabled: boolean | null }>(
    "select key, rollout, learner_enabled, mentor_enabled, anonymous_enabled from public.feature_flags");
  return new Map(res.rows.map((r) => [r.key, { rollout: r.rollout, learner: tri(r.learner_enabled), mentor: tri(r.mentor_enabled), anonymous: tri(r.anonymous_enabled) }]));
}
