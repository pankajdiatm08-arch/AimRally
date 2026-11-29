/**
 * CSV round-trip for the mock store. Plain CSV rather than a real .xlsx so
 * no new npm dependency is needed — Excel opens .csv files natively.
 */
import type { ColumnSchema, Row } from "./store";

function escapeCell(raw: string): string {
  return /[",\r\n]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
}

function cellToText(value: unknown, type: ColumnSchema["type"]): string {
  if (value === null || value === undefined) return "";
  if (type === "json") return escapeCell(JSON.stringify(value));
  return escapeCell(String(value));
}

export function toCsv(rows: Row[], schema: ColumnSchema[]): string {
  const header = schema.map((c) => c.name).join(",");
  const lines = rows.map((row) => schema.map((c) => cellToText(row[c.name], c.type)).join(","));
  return [header, ...lines].join("\r\n") + "\r\n";
}

/**
 * Split the whole file into records, honouring quotes.
 *
 * ⚠️  A NEWLINE INSIDE A QUOTED FIELD IS PART OF THE VALUE, NOT A RECORD
 *     BREAK. This used to `split(/\r?\n/)` first and parse each line
 *     separately, which cannot work: `escapeCell` quotes any value
 *     containing a newline, so the writer emitted multi-line records the
 *     reader then tore in half. A note whose body was two lines came back
 *     with every column after `body` missing — `created_at` read as null and
 *     rendered "Invalid Date" — while the body's second line reappeared as a
 *     phantom row whose id was that line of prose.
 *
 *     Any user-typed text can contain a newline: a note body, a comment, a
 *     moderation reason. So this is scanned character by character over the
 *     entire file instead.
 */
function parseRecords(text: string): string[][] {
  const records: string[][] = [];
  let cells: string[] = [];
  let cur = "";
  let inQuotes = false;
  // Distinguishes a blank line (skipped) from a record of one empty cell.
  let sawContent = false;

  const endRecord = () => {
    if (!sawContent && cells.length === 0 && cur === "") return;
    cells.push(cur);
    records.push(cells);
    cells = [];
    cur = "";
    sawContent = false;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      // A doubled quote is one literal quote; a single one closes the field.
      if (ch === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = false;
      } else {
        // Newlines land here deliberately — inside quotes they are data.
        cur += ch;
      }
      continue;
    }
    if (ch === '"') { inQuotes = true; sawContent = true; }
    else if (ch === ",") { cells.push(cur); cur = ""; sawContent = true; }
    else if (ch === "\n") endRecord();
    else if (ch === "\r") continue; // half of a CRLF terminator
    else { cur += ch; sawContent = true; }
  }
  endRecord();

  return records;
}

function cellFromText(raw: string, type: ColumnSchema["type"]): unknown {
  if (raw === "") return null;
  if (type === "json") {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (type === "boolean") return raw === "true";
  if (type === "number") {
    const n = Number(raw);
    return Number.isNaN(n) ? null : n;
  }
  return raw;
}

/**
 * Read by COLUMN NAME, not by position.
 *
 * This used to index cells by their position in the schema, which is fine
 * right up until the schema changes — and it changes every time a migration
 * adds a column. A file written before the change would then be read with
 * every value one place to the left of where it belonged, silently, and the
 * corruption looked like bad data rather than a bad read.
 *
 * Reading by header also means a column reordered by hand in Excel still
 * loads correctly, which matters because these files exist to be edited by
 * hand in Excel.
 *
 * Positional reading is kept only for a headerless file, which should not
 * happen but is better than returning nothing.
 */
export function fromCsv(text: string, schema: ColumnSchema[]): Row[] {
  const records = parseRecords(text);
  if (records.length <= 1) return [];

  const header = records[0]!.map((h) => h.trim());
  const byName = new Map(header.map((name, i) => [name, i]));
  // A file whose header names none of our columns is almost certainly
  // headerless; fall back rather than return a table of nulls.
  const usable = schema.some((c) => byName.has(c.name));

  return records.slice(1).map((cells) => {
    const row: Row = {};
    schema.forEach((col, i) => {
      const at = usable ? byName.get(col.name) : i;
      // A column the file predates reads as null, which is what a newly
      // added nullable column should be.
      row[col.name] = at === undefined ? null : cellFromText(cells[at] ?? "", col.type);
    });
    return row;
  });
}
