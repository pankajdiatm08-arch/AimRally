/**
 * 299 on real Postgres: a dashboard connection may be UTC, but daily product
 * metrics must continue to use India calendar dates.
 */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 300_000;
const DOMAIN = "analytics299.test.invalid";

let platformAdmin = "";

async function owner(text: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const { rows } = await withSession(service, async (sql) => {
    await sql.exec("reset role");
    return sql.query<Record<string, unknown>>(text, params);
  });
  return rows;
}

function asObject(value: unknown): Record<string, unknown> {
  return (typeof value === "string" ? JSON.parse(value) : value) as Record<string, unknown>;
}

beforeAll(async () => {
  const granter = randomUUID();
  platformAdmin = randomUUID();
  for (const [id, label] of [[granter, "granter"], [platformAdmin, "platform admin"]] as const) {
    await owner(
      `insert into auth.users (id, email, raw_user_meta_data)
       values ($1::uuid, $2, jsonb_build_object('full_name', $3::text))`,
      [id, `${label.replace(" ", "-")}-${id.slice(0, 8)}@${DOMAIN}`, `299 ${label}`],
    );
  }
  await owner(
    `insert into public.admin_email_domains (domain, note)
     values ($1, '299 real-PGlite platform reporting') on conflict (domain) do nothing`,
    [DOMAIN],
  );
  await owner(`update public.profiles set is_internal = true where id = $1::uuid`, [platformAdmin]);
  await owner(
    `insert into public.role_memberships (user_id, role, status, granted_by)
     values ($1::uuid, 'admin', 'active', $2::uuid)`,
    [platformAdmin, granter],
  );
  await owner(
    `insert into public.admin_profiles (user_id, granted_by, scopes)
     values ($1::uuid, $2::uuid, array['platform']::text[])`,
    [platformAdmin, granter],
  );
}, BOOT_MS);

describe("299 - daily product analytics on real Postgres", () => {
  it("uses India days even when the caller's database timezone is UTC", async () => {
    const [days] = await owner(
      `select
         ((now() at time zone 'Asia/Kolkata')::date - 71)::text as previous_day,
         ((now() at time zone 'Asia/Kolkata')::date - 70)::text as current_day`,
    );
    await owner(
      `with india_midnight as (
         select (((now() at time zone 'Asia/Kolkata')::date - 70)::timestamp at time zone 'Asia/Kolkata') as at
       )
       insert into public.product_events (event_name, actor_id, entity_type, entity_id, properties, environment, occurred_at)
       select 'analytics299_before', null::uuid, null::text, null::text, '{}'::jsonb, 'development', at - interval '1 second' from india_midnight
       union all
       select 'analytics299_after', null::uuid, null::text, null::text, '{}'::jsonb, 'development', at from india_midnight`,
    );

    const { rows } = await withSession(as(platformAdmin), async (sql) => {
      await sql.exec("set local time zone 'UTC'");
      return sql.query<Record<string, unknown>>("select public.analytics_overview(90) as overview");
    });
    const overview = asObject(rows[0]?.overview);
    const daily = (overview.daily ?? []) as Array<{ day: string; count: number }>;

    expect(daily).toEqual(expect.arrayContaining([
      expect.objectContaining({ day: String(days?.previous_day) }),
      expect.objectContaining({ day: String(days?.current_day) }),
    ]));
  }, BOOT_MS);
});
