/** Why did slideSessionCalendar not move anything? */
import { pglite, withSession, type SessionContext } from "../src/lib/db/pglite/instance";

const service: SessionContext = { role: "service_role", userId: null };

async function main(): Promise<void> {
  const prevSeed = process.env.PGLITE_SEED_CSV;
  const prevDir = process.env.MOCK_DATA_DIR;
  process.env.PGLITE_SEED_CSV = "1";
  process.env.MOCK_DATA_DIR = "mock-data";
  let db;
  try {
    db = await pglite();
  } finally {
    if (prevSeed === undefined) delete process.env.PGLITE_SEED_CSV; else process.env.PGLITE_SEED_CSV = prevSeed;
    if (prevDir === undefined) delete process.env.MOCK_DATA_DIR; else process.env.MOCK_DATA_DIR = prevDir;
  }

  const info = await withSession(service, async (sql) => {
    const anchor = await sql.query<{ at: string | null }>(
      `select max(scheduled_at) as at from public.sessions
        where status in ('completed','cancelled','mentor_no_show','not_held','live')`,
    );
    const now = await sql.query<{ now: string }>(`select now() as now`);
    return { anchor: anchor.rows[0]?.at ?? null, now: now.rows[0]?.now };
  });

  console.log(`\n  now                        ${String(info.now).slice(0, 19)}`);
  console.log(`  anchor (latest past-ish)   ${String(info.anchor).slice(0, 19)}`);
  if (info.anchor) {
    const delta = (new Date(String(info.now)).getTime() - 86_400_000) - new Date(String(info.anchor)).getTime();
    console.log(`  computed shift             ${(delta / 86_400_000).toFixed(1)} day(s)`);
    console.log(`  -> ${delta > 0 ? "forward" : "BACKWARD, which would make it worse"}`);
  }

  console.log(`\n  the terminal-status sessions the anchor is drawn from:`);
  const past = await withSession(service, async (sql) => {
    const r = await sql.query<{ status: string; scheduled_at: string }>(
      `select status, scheduled_at from public.sessions
        where status in ('completed','cancelled','mentor_no_show','not_held','live')
        order by scheduled_at desc`,
    );
    return r.rows;
  });
  for (const p of past) {
    console.log(`    ${String(p.scheduled_at).slice(0, 16)}  ${p.status}`);
  }
  process.exit(0);
}

void main();
