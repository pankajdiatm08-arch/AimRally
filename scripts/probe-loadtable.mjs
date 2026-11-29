#!/usr/bin/env node
/** Why does `loadTable("sessions")` return nothing when the CSV has 16 rows? */
process.env.MOCK_DATA_DIR = process.argv[2] ?? "mock-data";

const { TABLE_SCHEMAS } = await import("../src/lib/db/mock/store.ts");
const { loadTable } = await import("../src/lib/db/mock/persist.ts");

for (const t of ["profiles", "sessions", "campaigns", "published_notes", "payment_orders"]) {
  const schema = TABLE_SCHEMAS[t];
  console.log(`  ${t.padEnd(18)} inSchemas=${Boolean(schema)}  declaredCols=${schema?.length ?? 0}`);
  if (!schema) continue;
  const rows = loadTable(t, schema);
  console.log(`      loadTable -> ${rows === null ? "null (file missing)" : `${rows.length} row(s)`}`);
  if (rows && rows.length > 0) {
    console.log(`      first id  -> ${JSON.stringify(rows[0].id)}`);
  }
  if (rows && rows.length === 0) {
    // The header the reader saw versus the columns the schema declares.
    const { readFileSync } = await import("node:fs");
    const header = readFileSync(`${process.env.MOCK_DATA_DIR}/${t}.csv`, "utf8").split(/\r?\n/)[0];
    const csvCols = header.split(",").map((h) => h.trim());
    const declared = schema.map((c) => c.name);
    console.log(`      csv header (${csvCols.length}): ${csvCols.slice(0, 8).join(", ")}…`);
    console.log(`      declared   (${declared.length}): ${declared.slice(0, 8).join(", ")}…`);
    console.log(`      in csv not declared: ${csvCols.filter((c) => !declared.includes(c)).join(", ") || "(none)"}`);
    console.log(`      declared not in csv: ${declared.filter((c) => !csvCols.includes(c)).join(", ") || "(none)"}`);
  }
}
