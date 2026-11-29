/**
 * Why are there so few Live Track cards? Reported as "earlier it was more
 * and scrollable".
 *
 * Reads the database directly. An earlier `.mjs` version went through
 * `/api/dev/arrange`, which allowlists eleven tables and does NOT include
 * `sessions` — so it 422'd, the script defaulted to `[]`, and reported "0
 * sessions" while the page rendered three cards. A probe that can report an
 * impossible answer is worse than no probe.
 */
import { pglite, withSession, type SessionContext } from "../src/lib/db/pglite/instance";

const service: SessionContext = { role: "service_role", userId: null };

type Row = {
  id: string;
  title: string;
  status: string;
  scheduled_at: string | Date;
  visibility: string | null;
  vertical_key: string | null;
};

async function main(): Promise<void> {
  const previousSeed = process.env.PGLITE_SEED_CSV;
  const previousDir = process.env.MOCK_DATA_DIR;
  process.env.PGLITE_SEED_CSV = "1";
  process.env.MOCK_DATA_DIR = "mock-data";
  try {
    await pglite();
  } finally {
    if (previousSeed === undefined) delete process.env.PGLITE_SEED_CSV;
    else process.env.PGLITE_SEED_CSV = previousSeed;
    if (previousDir === undefined) delete process.env.MOCK_DATA_DIR;
    else process.env.MOCK_DATA_DIR = previousDir;
  }

  const rows = await withSession(service, async (sql) => {
    const r = await sql.query<Row>(
      `select id, title, status, scheduled_at, visibility, vertical_key
         from public.sessions order by scheduled_at`,
    );
    return r.rows;
  });

  const now = Date.now();
  const at = (v: string | Date) => new Date(v).getTime();

  const scheduled = rows.filter((s) => s.status === "scheduled");
  const future = scheduled.filter((s) => at(s.scheduled_at) > now);
  const publicFuture = future.filter((s) => s.visibility === "public");

  console.log(`\n  sessions loaded                 ${rows.length}`);
  console.log(`  status = 'scheduled'            ${scheduled.length}`);
  console.log(`  ...scheduled_at in the future   ${future.length}`);
  console.log(`  ...and visibility = 'public'    ${publicFuture.length}`);

  const byStatus = new Map<string, number>();
  for (const s of rows) byStatus.set(s.status, (byStatus.get(s.status) ?? 0) + 1);
  console.log(`\n  by status:`);
  for (const [k, v] of [...byStatus].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${String(v).padStart(3)}  ${k}`);
  }

  console.log(`\n  every scheduled session, and whether it is still ahead:`);
  for (const s of scheduled) {
    const when = new Date(s.scheduled_at);
    console.log(
      `    ${at(s.scheduled_at) > now ? "AHEAD " : "past  "} ${when.toISOString().slice(0, 16)}  ` +
        `${String(s.visibility ?? "-").padEnd(8)} ${String(s.vertical_key ?? "-").padEnd(12)} ${String(s.title).slice(0, 40)}`,
    );
  }

  console.log(
    `\n  /discover asks buildLiveTrack for up to 14, so the shelf size is the` +
      `\n  supply above, not a cap. "now" for this run is ${new Date(now).toISOString().slice(0, 16)}.`,
  );
  process.exit(0);
}

void main();
