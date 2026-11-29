/**
 * 235 — reading a staff import: a CSV or JSON export a platform gave us.
 *
 * Columns (CSV header, or JSON keys): url, platform, text, posted_at. Any
 * other column — an author name, a handle, a phone — is IGNORED, never read:
 * the parser only picks up the four it knows. Every row then goes through
 * the same pipeline as a pasted post.
 */
import type { SignalInput } from "./pipeline";
import { DEMAND_LIMITS } from "./vocabulary";

export type ParsedImport = { rows: SignalInput[]; problems: string[] };

/** RFC 4180-ish: quoted fields, doubled quotes, CRLF or LF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (c !== "\r") field += c;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

function pick(record: Record<string, unknown>): SignalInput {
  const s = (k: string) => (typeof record[k] === "string" ? (record[k] as string).trim() : "");
  return {
    url: s("url") || null,
    platform: s("platform") || null,
    text: s("text"),
    postedAt: s("posted_at") || s("postedAt") || null,
  };
}

export function parseImport(format: "csv" | "json", content: string): ParsedImport {
  const problems: string[] = [];
  let records: Record<string, unknown>[] = [];
  if (format === "json") {
    try {
      const data: unknown = JSON.parse(content);
      if (!Array.isArray(data)) return { rows: [], problems: ["The JSON must be a list of posts."] };
      records = data.filter((d): d is Record<string, unknown> => Boolean(d) && typeof d === "object" && !Array.isArray(d));
    } catch {
      return { rows: [], problems: ["That is not valid JSON."] };
    }
  } else {
    const table = parseCsv(content);
    const header = (table[0] ?? []).map((h) => h.trim().toLowerCase());
    if (!header.includes("text")) return { rows: [], problems: ["The CSV needs a header row with at least a text column."] };
    records = table.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])));
  }
  if (records.length > DEMAND_LIMITS.importMaxRows) {
    problems.push(`Only the first ${DEMAND_LIMITS.importMaxRows} posts are read; the file has ${records.length}.`);
    records = records.slice(0, DEMAND_LIMITS.importMaxRows);
  }
  return { rows: records.map(pick).filter((r) => r.text), problems };
}
