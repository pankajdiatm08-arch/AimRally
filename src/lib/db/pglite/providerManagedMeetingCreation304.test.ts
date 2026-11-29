import { describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

const service: SessionContext = { role: "service_role", userId: null };
const BOOT_MS = 300_000;

describe("304 - provider-managed meeting creation truth alignment", () => {
  it("keeps the unimplemented provider workflow disabled and disconnected", async () => {
    const { rows } = await withSession(service, async (sql) => {
      await sql.exec("reset role");
      return sql.query<{
        enabled: boolean;
        rollout: string;
        lifecycle: string;
        is_connected: boolean;
        parent_key: string | null;
      }>(`
        select enabled, rollout, lifecycle, is_connected, parent_key
          from public.feature_flags
         where key = 'enableProviderManagedMeetingCreation'
      `);
    });

    expect(rows).toEqual([{
      enabled: false,
      rollout: "none",
      lifecycle: "planned",
      is_connected: false,
      parent_key: "enableExternalMeetingHandoff",
    }]);
  }, BOOT_MS);
});
