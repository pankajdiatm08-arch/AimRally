import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { decomposeInclusive, formatRate } from "./tax";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE NO-LITERAL-TAX-VALUES GUARD
 * ═══════════════════════════════════════════════════════════════════════
 *  Sprint 5 §B2 asks for exactly this: "a unit test fails the build if any
 *  is a literal in application code."
 *
 *  A GST rate, SAC code, TDS section or threshold written into a .ts file
 *  is wrong the day the finance act changes — silently, and on every
 *  invoice issued between then and whenever somebody notices. These values
 *  belong in `tax_rates`, effective-dated, so last year's invoices keep
 *  last year's rate.
 *
 *  This follows the pattern established by codes.test.ts and seed.test.ts:
 *  SCAN THE SOURCE rather than keep a list. A hand-maintained list has to
 *  be updated by the same person who forgot to update the thing it guards.
 * ═══════════════════════════════════════════════════════════════════════
 */

/** Where a tax value would do damage: shipped application code. */
const ROOT = join(process.cwd(), "src");

/**
 * Deliberately NOT scanned:
 *
 *   · Test files. The spec asks for "a literal in application code", and a
 *     test fixture is not that. This is not a loophole worth worrying
 *     about — a hardcoded rate in a test cannot reach an invoice. It also
 *     avoids a genuine false positive: `999999` is a perfectly good OTP
 *     fixture and a perfectly good SAC-shaped number.
 *
 *   · The mock driver, which mirrors migration 021 on purpose so offline
 *     dev has real rates to render. seed.test.ts guards that mirror.
 */
function isExempt(path: string): boolean {
  const p = path.replace(/\\/g, "/");
  return /\.test\.tsx?$/.test(p) || p.includes("/lib/db/mock/");
}

function sourceFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!/\.tsx?$/.test(entry.name)) continue;
      if (isExempt(full)) continue;
      out.push(full);
    }
  };
  walk(ROOT);
  return out;
}

/**
 * Strip comments before matching. A comment explaining WHY a value lives
 * in configuration should not itself trip the guard — and migration 021's
 * numbers are quoted in several such comments on purpose.
 */
function stripComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

type Pattern = { name: string; re: RegExp; why: string };

const FORBIDDEN: Pattern[] = [
  {
    name: "TDS section",
    // 194J, 194C, 195 and friends. Distinctive enough not to collide with
    // ordinary numbers, because the letter suffix is part of the token.
    re: /\b19[0-9][A-Z]{1,2}\b/g,
    why: "TDS sections change with the finance act. Read tax_rates.code.",
  },
  {
    name: "SAC code",
    // Indian SAC codes for services are six digits beginning 99.
    re: /(?<![\d.])99\d{4}(?![\d.])/g,
    why: "The SAC code is configuration. Read tax_rates.code.",
  },
  {
    name: "hardcoded tax rate",
    // A gst/tds/tax/sac-named binding assigned a bare number.
    re: /\b(?:gst|tds|sac|taxRate|tax_rate)[A-Za-z_]*\s*[:=]\s*-?\d+(?:\.\d+)?/gi,
    why: "Rates are basis points in tax_rates, resolved via currentTaxRate().",
  },
  {
    name: "hardcoded TDS threshold",
    re: /\b(?:threshold|thresholdPaise|threshold_paise)\s*[:=]\s*\d{4,}/gi,
    why: "The annual threshold is configuration. Read tax_rates.threshold_paise.",
  },
];

describe("tax values are configuration, never literals", () => {
  const files = sourceFiles();

  it("scans a meaningful number of files, so the guard is not vacuous", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it("finds no tax rate, SAC code, TDS section or threshold in application code", () => {
    const offences: string[] = [];

    for (const file of files) {
      const text = stripComments(readFileSync(file, "utf8"));
      const rel = file.replace(process.cwd(), "").replace(/\\/g, "/");

      for (const pattern of FORBIDDEN) {
        for (const match of text.matchAll(pattern.re)) {
          const line = text.slice(0, match.index ?? 0).split("\n").length;
          offences.push(`${rel}:${line}  ${pattern.name} "${match[0]}" — ${pattern.why}`);
        }
      }
    }

    expect(
      offences,
      `Tax values must come from the tax_rates table, not from code:\n  ${offences.join("\n  ")}`
    ).toEqual([]);
  });

  it("proves the patterns actually match, so a regex typo cannot pass silently", () => {
    const bait = [
      'const section = "194J";',
      'const sac = "999293";',
      "const gstBps = 1800;",
      "const thresholdPaise = 3000000;",
    ].join("\n");

    const hits = FORBIDDEN.filter((p) => new RegExp(p.re.source, p.re.flags).test(bait));
    expect(hits.map((h) => h.name).sort()).toEqual([
      "SAC code", "TDS section", "hardcoded TDS threshold", "hardcoded tax rate",
    ]);
  });
});

/**
 * The arithmetic itself. Inclusive decomposition must be exact in integer
 * paise: a one-paise gap between the invoice total and the amount charged
 * is a reconciliation difference on every single order.
 */
describe("inclusive tax decomposition", () => {
  it("always adds back to the amount actually charged", () => {
    for (const amount of [1, 99, 100, 9900, 99900, 700000, 123457]) {
      for (const bps of [0, 500, 1200, 1800, 2800]) {
        const { taxableValuePaise, taxAmountPaise } = decomposeInclusive(amount, bps);
        expect(taxableValuePaise + taxAmountPaise, `${amount} @ ${bps}bps`).toBe(amount);
        expect(taxableValuePaise).toBeGreaterThanOrEqual(0);
        expect(taxAmountPaise).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("charges no tax when no rate is configured", () => {
    expect(decomposeInclusive(99900, 0)).toEqual({
      taxableValuePaise: 99900,
      taxAmountPaise: 0,
    });
  });

  it("reverses a partial refund PROPORTIONALLY, not in full", () => {
    // A ₹600 invoice, ₹200 refunded. The credit note must reverse roughly a
    // third of the tax, not all of it — reversing the whole tax overstates
    // it and is found at filing rather than by us.
    const bps = 1800;
    const invoice = decomposeInclusive(60000, bps);
    const note = decomposeInclusive(20000, bps);

    expect(note.taxAmountPaise).toBeLessThan(invoice.taxAmountPaise);
    // Within one paise of a third, which is all integer arithmetic allows.
    expect(Math.abs(note.taxAmountPaise - Math.floor(invoice.taxAmountPaise / 3)))
      .toBeLessThanOrEqual(1);
  });

  it("does not overflow on an amount larger than the int4 tax trap", () => {
    // amount * 10000 exceeds int4 above ~₹2,148 — the bug this mirrors in
    // SQL. JS has no such limit, but the fixture keeps the case named.
    const { taxableValuePaise, taxAmountPaise } = decomposeInclusive(700000, 1800);
    expect(taxableValuePaise + taxAmountPaise).toBe(700000);
  });
});

describe("formatRate", () => {
  it("renders whole and fractional basis points readably", () => {
    expect(formatRate(1800)).toBe("18%");
    expect(formatRate(1825)).toBe("18.25%");
    expect(formatRate(0)).toBe("0%");
  });
});
