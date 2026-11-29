import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import {
  DOCUMENT_NUMBER_MAX_LENGTH, LEARNER_REFUND_DEFAULT_REASON, documentNumber, learnerRefundReason,
} from "./documents";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  263 — THE MOCK'S DOCUMENT RULES, AND THAT THEY ARE THE SQL'S
 * ═══════════════════════════════════════════════════════════════════════
 *  The parity half reads migration 263 rather than restating it: the cases
 *  in its own PROOF 1 and the three sentences in `request_refund`'s CASE.
 *  211 is why — the mock's list was right, Postgres's was wrong, and every
 *  mock test agreed with the mock.
 */

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const m263 = (() => {
  const file = readdirSync(MIGRATIONS).find((f) => f.startsWith("263_"));
  if (!file) throw new Error("migration 263 is missing");
  return readFileSync(join(MIGRATIONS, file), "utf8");
})();

/** The body of one `create or replace function public.<name>(` in 263. */
function sqlFunction(name: string): string {
  const start = m263.indexOf(`create or replace function public.${name}(`);
  if (start < 0) throw new Error(`263 does not define ${name}`);
  const open = m263.indexOf("$$", start);
  const close = m263.indexOf("$$", open + 2);
  return m263.slice(open + 2, close);
}

describe("documentNumber — the format", () => {
  it("numbers an invoice and a credit note brand-neutrally, in 15 characters", () => {
    expect(documentNumber("invoice", "2026-27", 1)).toBe("IN/2627/0000001");
    expect(documentNumber("credit_note", "2026-27", 1)).toBe("CN/2627/0000001");
    expect(documentNumber("invoice", "2026-27", 1)).toHaveLength(15);
  });

  it("never carries the old brand's letters", () => {
    for (const kind of ["invoice", "credit_note"] as const) {
      expect(documentNumber(kind, "2026-27", 41)).not.toMatch(/MP/);
    }
  });

  it("widens past seven digits instead of truncating, and stays within 16", () => {
    expect(documentNumber("invoice", "2026-27", 9_999_999)).toBe("IN/2627/9999999");
    const eight = documentNumber("credit_note", "2026-27", 10_000_000);
    expect(eight).toBe("CN/2627/10000000");
    expect(eight).toHaveLength(DOCUMENT_NUMBER_MAX_LENGTH);
    // The old lpad(n, 6) turned 1,000,000 into "100000" — a duplicate.
    expect(documentNumber("invoice", "2026-27", 1_000_000)).not.toBe(documentNumber("invoice", "2026-27", 100_000));
  });

  it("only ever uses the characters GST rule 46(b) allows", () => {
    for (const n of [1, 42, 9_999_999, 10_000_000]) {
      expect(documentNumber("invoice", "2026-27", n)).toMatch(/^[A-Za-z0-9/-]{1,16}$/);
    }
  });

  it("turns at 1 April, not 1 January, and survives the century", () => {
    expect(documentNumber("invoice", "2026-27", 1)).toBe("IN/2627/0000001");
    expect(documentNumber("invoice", "2027-28", 1)).toBe("IN/2728/0000001");
    expect(documentNumber("credit_note", "2099-00", 1)).toBe("CN/9900/0000001");
    expect(documentNumber("credit_note", "2100-01", 1)).toBe("CN/0001/0000001");
  });

  it("refuses what the SQL refuses, as VALIDATION_FAILED", () => {
    const refused: [string, string, number][] = [
      ["receipt", "2026-27", 1],
      ["invoice", "2026-2027", 1],
      ["invoice", "2026-28", 1],
      ["invoice", "2026-27", 0],
      ["invoice", "2026-27", 1.5],
      ["invoice", "2026-27", 100_000_000], // 17 characters
    ];
    for (const [kind, fy, n] of refused) {
      expect(() => documentNumber(kind as "invoice", fy, n), `${kind} ${fy} ${n}`)
        .toThrow(/^VALIDATION_FAILED/);
    }
  });
});

describe("documentNumber — pinned to migration 263", () => {
  /** Every `('kind', 'fy', n, 'expected')` row in 263's PROOF 1. */
  const sqlCases = [...m263.matchAll(
    /\('(invoice|credit_note)',\s*'(\d{4}-\d{2})',\s*(\d+),\s*'([A-Z]{2}\/\d{4}\/\d+)'\)/g,
  )].map((m) => ({ kind: m[1] as "invoice" | "credit_note", fy: m[2]!, n: Number(m[3]), expected: m[4]! }));

  it("finds the SQL's own cases, so this parity check is not vacuous", () => {
    expect(sqlCases.length).toBeGreaterThanOrEqual(6);
  });

  it("gives exactly the label the SQL proof expects for every one of them", () => {
    for (const c of sqlCases) {
      expect(documentNumber(c.kind, c.fy, c.n), `${c.kind} ${c.fy} ${c.n}`).toBe(c.expected);
    }
  });

  it("the SQL's label builders call the helper and no longer spell MP/", () => {
    for (const fn of ["issue_invoice", "queue_refund_intent_internal"]) {
      const body = sqlFunction(fn);
      expect(body, fn).toMatch(/public\.document_number\(/);
      expect(body, fn).not.toMatch(/'MP\//);
    }
  });
});

describe("learnerRefundReason — the learner may leave without explaining", () => {
  it("fills a missing, blank or too-short reason for the order's own learner or payer", () => {
    for (const given of ["", "   ", "no"]) {
      expect(learnerRefundReason(given, "policy_withdrawal", true)).toBe("Withdrawn from the class");
    }
    expect(learnerRefundReason("", "non_delivery", true))
      .toBe("Refund requested: the class did not go ahead as booked");
    expect(learnerRefundReason("", "partial_delivery", true))
      .toBe("Refund requested: part of the class was not delivered");
  });

  it("keeps a reason that was given", () => {
    expect(learnerRefundReason("The date no longer works for me", "policy_withdrawal", true))
      .toBe("The date no longer works for me");
  });

  it("gives staff, and a call with no user, nothing — so REASON_REQUIRED still fires", () => {
    expect(learnerRefundReason("", "policy_withdrawal", false)).toBe("");
    expect(learnerRefundReason(" ", "non_delivery", false)).toBe(" ");
  });

  it("gives no default under a staff or unknown code, even to the learner", () => {
    for (const code of ["admin_discretion", "chargeback", "mentor_goodwill", "institution_discretion", null]) {
      expect(learnerRefundReason("", code, true), String(code)).toBe("");
    }
  });

  it("holds exactly the three sentences migration 263's request_refund stores", () => {
    const body = sqlFunction("request_refund");
    const sql = new Map(
      [...body.matchAll(/when '([a-z_]+)'\s+then '([^']+)'/g)].map((m): [string, string] => [m[1]!, m[2]!]),
    );
    expect(sql.size).toBe(3);
    expect(new Map(LEARNER_REFUND_DEFAULT_REASON)).toEqual(sql);
    // And each satisfies refunds.reason's CHECK (length(trim(reason)) >= 3).
    for (const text of sql.values()) expect(text.trim().length).toBeGreaterThanOrEqual(3);
  });
});
