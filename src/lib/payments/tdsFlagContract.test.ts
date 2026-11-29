import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

describe("TDS is dormant and independently controlled", () => {
  const service = read("src/lib/payments/service.ts");
  const earnings = read("src/app/mentor/earnings/page.tsx");
  const migration = read("supabase/migrations/203_tds_is_a_separate_dormant_control.sql");
  const mockRpc = read("src/lib/db/mock/rpc.ts");
  const errorCodes = read("src/lib/api/codes.ts");
  const errorResponses = read("src/lib/api/response.ts");
  const seed = read("mock-data/feature_flags.csv");

  it("does not couple partner withholding to the invoice GST flag", () => {
    const start = service.indexOf("export async function releasePayout");
    const end = service.indexOf("\n/**", start + 10);
    const releasePayout = service.slice(start, end === -1 ? undefined : end);

    expect(start).toBeGreaterThan(-1);
    expect(releasePayout).toContain('isEnabled("enableTdsDeductions")');
    expect(releasePayout).not.toContain('isEnabled("enableTaxOnInvoices")');
  });

  it("ships the admin control fully off and under the payout parent", () => {
    expect(migration).toContain("'enableTdsDeductions'");
    expect(migration).toContain("'none', false, false, false");
    expect(migration).toContain("false, true, 'enablePayouts'");
    expect(migration).toContain("TDS must ship off");

    const row = seed.split(/\r?\n/).find((line) => line.startsWith("enableTdsDeductions,"));
    expect(row).toBeDefined();
    expect(row).toContain("enableTdsDeductions,false");
    expect(row).toMatch(/,true,enablePayouts,none$/);
  });

  it("keeps the normal earnings UI free of TDS and TAN while the flag is off", () => {
    expect(earnings).toContain('isEnabled("enableTdsDeductions")');
    expect(earnings).toContain("const showTds = tdsEnabled || Boolean(");
    expect(earnings).toContain("{showTds && (");
    expect(earnings).toContain("showTds && statement.tan");
  });
  it("enforces the dormant switch and finance readiness at the database boundary", () => {
    expect(migration).toContain("perform public.require_scope('finance')");
    expect(migration).toContain("feature_flags_for_current_user('admin')");
    expect(migration).toContain("FEATURE_DISABLED: TDS deductions are switched off");
    expect(migration).toContain("set the platform TAN before enabling TDS deductions");
    expect(migration).toContain("replace the placeholder TDS rate before enabling deductions");
    expect(migration).toContain("revoke all on function public.apply_payout_tds(uuid) from public");
    expect(migration).toContain("grant execute on function public.apply_payout_tds(uuid) to authenticated");

    expect(mockRpc).toContain('requireScope(store, uid, "finance")');
    expect(mockRpc).toContain('flagOnForMe(store, "enableTdsDeductions", uid)');
    expect(mockRpc).toContain('action: "payout.tds_applied"');
    expect(errorCodes).toContain("CONFIGURATION_REQUIRED: 409");
    expect(errorResponses).toContain('case "CONFIGURATION_REQUIRED"');
  });

});
