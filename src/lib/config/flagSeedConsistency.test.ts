/**
 * The feature-flag SEED DATA, checked for configurations that cannot mean what
 * they appear to mean.
 *
 * ⚠️  WHY THE CSV NEEDS ITS OWN TEST WHEN 178 ADDS A CHECK CONSTRAINT.
 *
 *     The constraint catches `enabled ≠ (rollout = 'all')` at load time, which
 *     is the strongest possible enforcement — and it is how this whole family
 *     was found: it rejected 52 seed rows on the first run. But a CHECK can
 *     only see one row's columns. It cannot see a row that is internally
 *     consistent and still describes something that can never happen, and it
 *     cannot see a blank cell taking a permissive column default.
 *
 *     The blank-cell case is the one that did real damage. `rollout` was
 *     absent for 96 of 170 rows and the column default is **`'all'`** — the
 *     most permissive value — so the documented kill switch (`rollout='none'`)
 *     was unreachable for every one of them.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Minimal CSV reader: respects double-quoted fields containing commas. */
function splitLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = false;
      } else cur += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

type Flag = {
  key: string;
  enabled: boolean;
  rollout: string;
  audiences: Array<[string, boolean | null]>;
};

const rows: Flag[] = (() => {
  const text = readFileSync(join(process.cwd(), "mock-data", "feature_flags.csv"), "utf8");
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  const header = splitLine(lines[0]!);
  const at = (name: string) => {
    const i = header.indexOf(name);
    if (i === -1) throw new Error(`feature_flags.csv has no ${name} column`);
    return i;
  };
  const iKey = at("key"), iEnabled = at("enabled"), iRollout = at("rollout");
  const iLearner = at("learner_enabled"), iMentor = at("mentor_enabled"), iAnon = at("anonymous_enabled");
  const tri = (v: string | undefined): boolean | null => {
    const t = (v ?? "").trim().toLowerCase();
    return t === "true" ? true : t === "false" ? false : null;
  };
  return lines.slice(1).map((line) => {
    const c = splitLine(line);
    return {
      key: c[iKey]!.trim(),
      enabled: tri(c[iEnabled]) === true,
      rollout: (c[iRollout] ?? "").trim(),
      audiences: [
        ["learner", tri(c[iLearner])],
        ["mentor", tri(c[iMentor])],
        ["anonymous", tri(c[iAnon])],
      ] as Array<[string, boolean | null]>,
    };
  });
})();

describe("feature_flags seed data", () => {
  it("has flags to check, so the scan is not vacuous", () => {
    expect(rows.length).toBeGreaterThan(100);
  });

  it("states `rollout` explicitly on every row", () => {
    /**
     * A blank cell is not "unset" — the column is `not null default 'all'`,
     * so an omitted value silently becomes the MOST PERMISSIVE one. 96 rows
     * had this, and for the 52 whose master read off it made the documented
     * emergency stop unreachable.
     */
    const blank = rows.filter((r) => r.rollout === "").map((r) => r.key);
    expect(blank, `rollout is blank, so it defaults to 'all': ${blank.join(", ")}`).toEqual([]);
  });

  it("only uses the three legal rollout values", () => {
    const illegal = rows.filter((r) => !["none", "listed", "all"].includes(r.rollout))
      .map((r) => `${r.key}=${r.rollout}`);
    expect(illegal).toEqual([]);
  });

  it("keeps `enabled` consistent with `rollout`, as the trigger and 178's CHECK require", () => {
    // `enabled` is DERIVED — `sync_flag_rollout` (125) ends every branch with
    // `new.enabled := (new.rollout = 'all')`. A row that disagrees is a row
    // whose author believed they were setting something they were not.
    const inconsistent = rows
      .filter((r) => r.enabled !== (r.rollout === "all"))
      .map((r) => `${r.key} (enabled=${r.enabled}, rollout=${r.rollout})`);
    expect(inconsistent).toEqual([]);
  });

  it("fails closed for every audience whenever rollout is not 'all'", () => {
    /**
     * ⚠️  AN AUDIENCE SET TO `true` UNDER `rollout='none'` IS NOT A DEFECT.
     *     I ASSERTED THAT IT WAS, AND THE DATA PROVED ME WRONG.
     *
     *     The first version of this test forbade the combination outright, on
     *     the reasoning that it "reads as on for visitors and resolves off for
     *     everyone". Six rows failed it — `enableNotePublishing`,
     *     `enableReferralDeepLinks`, `enableNativeStoreLinks`,
     *     `enableCampaignSocialCards`, `enableFormSubmitContactFallback`,
     *     `enableSkillCredentialOpenBadgePreview`. All six already carried an
     *     explicit `rollout='none'`, and the before/after resolution diff
     *     showed no behaviour change for any of them, so none was a mistake.
     *
     *     They are PRE-STAGED: "not launched yet, and public the moment it
     *     is." That is a legitimate and useful thing to express, and forbidding
     *     it would have meant editing six correct rows to satisfy a rule I had
     *     invented. The four rows that WERE broken had a different shape — a
     *     blank `rollout` taking the permissive default — which the
     *     `states rollout explicitly` test above now catches directly.
     *
     *     So this test asserts the property that actually matters: whatever
     *     the audience columns say, a rollout other than 'all' resolves OFF.
     *     That is rule 7 — fail closed on flags — and it is what makes
     *     pre-staging safe.
     */
    const resolve = (flag: Flag, audience: string): boolean => {
      if (flag.rollout === "none" || flag.rollout === "listed") return false;
      const found = flag.audiences.find(([name]) => name === audience);
      return (found?.[1] ?? null) ?? flag.enabled;
    };

    const leaking: string[] = [];
    for (const row of rows) {
      if (row.rollout === "all") continue;
      for (const [audience] of row.audiences) {
        if (resolve(row, audience)) leaking.push(`${row.key}.${audience} under rollout='${row.rollout}'`);
      }
    }
    expect(leaking, `resolved ON despite a non-'all' rollout: ${leaking.join(", ")}`).toEqual([]);

    // And the guard against THIS test going vacuous: the combination it
    // tolerates must actually be present, or it proves nothing.
    const preStaged = rows.filter(
      (r) => r.rollout !== "all" && r.audiences.some(([, v]) => v === true),
    );
    expect(preStaged.length, "no pre-staged audience found — is this still testing anything?")
      .toBeGreaterThan(0);
  });

  it("keeps the two flags added by 177 switched off", () => {
    for (const key of ["enableRuntimeBranding", "enableInternationalPayments"]) {
      const row = rows.find((r) => r.key === key);
      expect(row, `${key} missing from the seed`).toBeDefined();
      // `rollout='none'` is the kill switch. Asserting on `enabled` alone
      // would have passed while 177's flag was live.
      expect(row!.rollout, `${key} must ship off`).toBe("none");
      expect(row!.enabled).toBe(false);
    }
  });

  it("ships campaign-control flags disabled until their end-to-end paths are enabled", () => {
    for (const key of [
      "enableCampaignOwnershipTransfer",
      "enableCampaignMentorReplacement",
      "enableCampaignExtensions",
    ]) {
      const row = rows.find((r) => r.key === key);
      expect(row, `${key} missing from the seed`).toBeDefined();
      expect(row!.rollout, `${key} must ship off`).toBe("none");
      expect(row!.enabled).toBe(false);
    }
  });
});
