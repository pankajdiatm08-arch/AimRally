/**
 * ═══════════════════════════════════════════════════════════════════════
 *  AN APPEND-ONLY JOURNAL BESIDE EACH PROTECTED CSV
 * ═══════════════════════════════════════════════════════════════════════
 *  A CSV store rewrites the WHOLE file on every mutation. That is fine
 *  until the process dies between `open(O_TRUNC)` and the last byte, and
 *  then the file on disk is a prefix of the new content — not the old
 *  rows, not the new ones. For a fixture that is a re-seed; for a lead
 *  database it is the loss of a commercial record nobody can reconstruct.
 *
 *  So every write is journalled FIRST, to `<table>.journal.jsonl`:
 *
 *    · write-ahead — the journal line lands before the CSV is touched, so
 *      a crash during the CSV write leaves the change already recorded
 *    · append-only — `appendFileSync`, never a rewrite, never a prune.
 *      Nothing in this repo deletes or compacts it.
 *    · replayable — `rebuildCsvFromJournal` reconstructs the file, and
 *      `leadopsJournal.test.ts` proves it by truncating a CSV and
 *      rebuilding it byte-for-byte.
 *
 *  ⚠️  THE JOURNAL GUARANTEES THE SET OF ROWS, NOT THEIR ORDER.
 *
 *      A delta is recorded as whole serialised CSV records added and
 *      removed, which needs no primary key and survives a schema change.
 *      Replay re-appends changed rows at the end, so a rebuilt file can
 *      order rows differently from the one that was lost. `digest` is
 *      therefore taken over the SORTED records: it verifies content, and
 *      deliberately does not claim to verify ordering. Row order in these
 *      files is not semantic — every reader sorts or filters.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface JournalEntry {
  /** When the write was recorded, ISO-8601 UTC. */
  ts: string;
  table: string;
  /** `snapshot` replaces the replay state; `delta` mutates it. */
  op: "snapshot" | "delta";
  /** The header line as written, so a schema change is replayable. */
  header: string;
  added: string[];
  removed: string[];
  /** Data-record count after this write. */
  rows: number;
  /** sha256 over the header and the SORTED data records. */
  digest: string;
}

export function journalPathFor(table: string, dir: string): string {
  return join(dir, `${table}.journal.jsonl`);
}

/**
 * Split a CSV into raw records, honouring quotes.
 *
 * A newline inside a quoted field is data, not a record break — the same
 * trap `mock/csv.ts` documents at length. This keeps each record's raw
 * text rather than its parsed cells, because the journal's unit of change
 * is the serialised line.
 */
export function splitCsvRecords(text: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;

  const push = () => {
    const record = cur.endsWith("\r") ? cur.slice(0, -1) : cur;
    if (record.length > 0) out.push(record);
    cur = "";
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      cur += ch;
      if (ch === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = false;
      }
      continue;
    }
    if (ch === '"') { inQuotes = true; cur += ch; continue; }
    if (ch === "\n") { push(); continue; }
    cur += ch;
  }
  push();
  return out;
}

interface Parts { header: string; records: string[] }

function partsOf(csv: string | null): Parts | null {
  if (csv === null) return null;
  const records = splitCsvRecords(csv);
  if (records.length === 0) return null;
  return { header: records[0]!, records: records.slice(1) };
}

export function digestOf(header: string, records: readonly string[]): string {
  const canonical = [header, ...[...records].sort()].join("\n");
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/** Multiset difference: every occurrence counted, so duplicates survive. */
function multisetDiff(from: readonly string[], to: readonly string[]): string[] {
  const counts = new Map<string, number>();
  for (const line of to) counts.set(line, (counts.get(line) ?? 0) + 1);
  const out: string[] = [];
  for (const line of from) {
    const left = counts.get(line) ?? 0;
    if (left > 0) counts.set(line, left - 1);
    else out.push(line);
  }
  return out;
}

/**
 * Build the entry for a pending write. Exported so the diffing can be
 * tested without touching a filesystem.
 *
 * A snapshot is emitted when there is nothing to diff against, when the
 * header changed (a migration added a column), or when the delta is no
 * smaller than the table itself — which bounds replay cost and means a
 * table rewritten wholesale never produces a journal larger than two
 * copies of it.
 */
export function buildJournalEntry(
  table: string,
  previousCsv: string | null,
  nextCsv: string,
  now: Date = new Date(),
): JournalEntry {
  const next = partsOf(nextCsv);
  if (!next) {
    throw new Error(`refusing to journal an empty CSV for ${table} — not even a header line`);
  }
  const prev = partsOf(previousCsv);

  const added = prev && prev.header === next.header
    ? multisetDiff(next.records, prev.records)
    : next.records;
  const removed = prev && prev.header === next.header
    ? multisetDiff(prev.records, next.records)
    : [];

  const wholesale = !prev || prev.header !== next.header
    || added.length + removed.length >= next.records.length;

  return {
    ts: now.toISOString(),
    table,
    op: wholesale ? "snapshot" : "delta",
    header: next.header,
    added: wholesale ? next.records : added,
    removed: wholesale ? [] : removed,
    rows: next.records.length,
    digest: digestOf(next.header, next.records),
  };
}

/**
 * Append one line. Throws on failure rather than warning: a silent
 * journal is worse than none, because it is trusted.
 */
export function appendJournalEntry(dir: string, entry: JournalEntry): void {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  appendFileSync(journalPathFor(entry.table, dir), JSON.stringify(entry) + "\n", "utf8");
}

/** Record a pending write before the CSV is overwritten. Write-ahead. */
export function journalPendingWrite(
  table: string,
  dir: string,
  previousCsv: string | null,
  nextCsv: string,
): void {
  appendJournalEntry(dir, buildJournalEntry(table, previousCsv, nextCsv));
}

export interface JournalReplay {
  csv: string;
  entries: number;
  /** Lines the parser could not read — a torn tail after a crash. */
  corruptLines: number;
  /** True when the replayed content matches the last entry's digest. */
  digestMatches: boolean;
}

export function readJournalEntries(table: string, dir: string): {
  entries: JournalEntry[];
  corruptLines: number;
} {
  const path = journalPathFor(table, dir);
  if (!existsSync(path)) return { entries: [], corruptLines: 0 };

  const entries: JournalEntry[] = [];
  let corruptLines = 0;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    try {
      entries.push(JSON.parse(line) as JournalEntry);
    } catch {
      // A partially written final line is the expected shape of a crash.
      corruptLines++;
    }
  }
  return { entries, corruptLines };
}

/**
 * Replay the journal into the CSV text the store would have written.
 * Returns null when there is nothing to replay.
 */
export function rebuildCsvFromJournal(table: string, dir: string): JournalReplay | null {
  const { entries, corruptLines } = readJournalEntries(table, dir);
  if (entries.length === 0) return null;

  let header = "";
  let records: string[] = [];
  for (const entry of entries) {
    if (entry.op === "snapshot") {
      header = entry.header;
      records = [...entry.added];
      continue;
    }
    header = entry.header;
    for (const line of entry.removed) {
      const at = records.indexOf(line);
      if (at >= 0) records.splice(at, 1);
    }
    records.push(...entry.added);
  }

  const last = entries[entries.length - 1]!;
  return {
    // Byte-identical to `toCsv`: CRLF between records, trailing CRLF.
    csv: [header, ...records].join("\r\n") + "\r\n",
    entries: entries.length,
    corruptLines,
    digestMatches: digestOf(header, records) === last.digest,
  };
}
