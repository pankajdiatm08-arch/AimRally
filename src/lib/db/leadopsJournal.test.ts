/**
 * The journal's only claim is "the CSV can be rebuilt". A journal nobody
 * has ever replayed is a comment, so this file truncates a real file on
 * disk and rebuilds it.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildJournalEntry,
  digestOf,
  journalPathFor,
  journalPendingWrite,
  readJournalEntries,
  rebuildCsvFromJournal,
  splitCsvRecords,
} from "./leadopsJournal";
import { saveTable } from "./mock/persist";
import { TABLE_SCHEMAS } from "./mock/store";

/** Same shape as `toCsv`: CRLF separators, trailing CRLF. */
const csv = (...lines: string[]) => lines.join("\r\n") + "\r\n";

describe("splitCsvRecords", () => {
  it("keeps a newline inside a quoted field as data", () => {
    // The CRLF is preserved verbatim, matching `mock/csv.ts`'s reader,
    // which also treats every byte inside quotes as data. Round-tripping
    // depends on the two agreeing.
    const text = csv("id,note", 'l1,"line one\r\nline two"', "l2,plain");
    expect(splitCsvRecords(text)).toEqual([
      "id,note",
      'l1,"line one\r\nline two"',
      "l2,plain",
    ]);
  });

  it("returns just the header for an empty table", () => {
    expect(splitCsvRecords(csv("id,note"))).toEqual(["id,note"]);
  });
});

describe("buildJournalEntry", () => {
  it("is a snapshot when there is nothing to diff against", () => {
    const entry = buildJournalEntry("crm_leads", null, csv("id,name", "l1,Asha"));
    expect(entry.op).toBe("snapshot");
    expect(entry.added).toEqual(["l1,Asha"]);
    expect(entry.removed).toEqual([]);
    expect(entry.rows).toBe(1);
  });

  it("records only the appended row when a lead is added", () => {
    const before = csv("id,name", "l1,Asha", "l2,Bimal", "l3,Chandan", "l4,Divya");
    const after = csv("id,name", "l1,Asha", "l2,Bimal", "l3,Chandan", "l4,Divya", "l5,Esha");
    const entry = buildJournalEntry("crm_leads", before, after);
    expect(entry.op).toBe("delta");
    expect(entry.added).toEqual(["l5,Esha"]);
    expect(entry.removed).toEqual([]);
  });

  it("records a field change as the whole row, before and after", () => {
    const before = csv("id,stage", "l1,new", "l2,new", "l3,new", "l4,new");
    const after = csv("id,stage", "l1,contacted", "l2,new", "l3,new", "l4,new");
    const entry = buildJournalEntry("crm_leads", before, after);
    expect(entry.op).toBe("delta");
    expect(entry.added).toEqual(["l1,contacted"]);
    expect(entry.removed).toEqual(["l1,new"]);
  });

  it("falls back to a snapshot when the header changes", () => {
    // A migration adding a column must not produce a delta against rows
    // with a different arity — replay would splice mismatched lines.
    const before = csv("id,name", "l1,Asha");
    const after = csv("id,name,phone", "l1,Asha,9000000000");
    const entry = buildJournalEntry("crm_leads", before, after);
    expect(entry.op).toBe("snapshot");
    expect(entry.header).toBe("id,name,phone");
  });

  it("falls back to a snapshot when the delta is as big as the table", () => {
    const before = csv("id,name", "l1,Asha", "l2,Bimal");
    const after = csv("id,name", "l3,Chandan", "l4,Divya");
    expect(buildJournalEntry("crm_leads", before, after).op).toBe("snapshot");
  });

  it("counts duplicate rows as a multiset, not a set", () => {
    const before = csv("id,note", "a,x", "a,x", "b,y", "c,z");
    const after = csv("id,note", "a,x", "b,y", "c,z");
    const entry = buildJournalEntry("lead_activities", before, after);
    expect(entry.removed).toEqual(["a,x"]);
    expect(entry.added).toEqual([]);
  });

  it("refuses a CSV with not even a header", () => {
    expect(() => buildJournalEntry("crm_leads", null, "")).toThrow(/empty CSV/);
  });
});

describe("replay", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "leadops-journal-")); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  it("rebuilds the CSV after the file is truncated", () => {
    const path = join(dir, "crm_leads.csv");
    const writes = [
      csv("id,name,stage", "l1,Asha,new"),
      csv("id,name,stage", "l1,Asha,new", "l2,Bimal,new"),
      csv("id,name,stage", "l1,Asha,new", "l2,Bimal,new", "l3,Chandan,new"),
      csv("id,name,stage", "l1,Asha,contacted", "l2,Bimal,new", "l3,Chandan,new"),
    ];
    for (const next of writes) {
      const previous = (() => { try { return readFileSync(path, "utf8"); } catch { return null; } })();
      journalPendingWrite("crm_leads", dir, previous, next);
      writeFileSync(path, next, "utf8");
    }

    const live = readFileSync(path, "utf8");

    // The failure this exists for: a crash between truncate and the last
    // byte leaves a prefix on disk.
    writeFileSync(path, "id,name,st", "utf8");

    const replay = rebuildCsvFromJournal("crm_leads", dir);
    expect(replay).not.toBeNull();
    expect(replay!.entries).toBe(4);
    expect(replay!.corruptLines).toBe(0);
    expect(replay!.digestMatches).toBe(true);

    // Content, row for row. Order can differ by design (see the module
    // header), so both sides are compared as a sorted record set.
    const asSet = (text: string) => {
      const records = splitCsvRecords(text);
      return { header: records[0], rows: records.slice(1).sort() };
    };
    expect(asSet(replay!.csv)).toEqual(asSet(live));
    expect(digestOf(...(() => {
      const r = splitCsvRecords(replay!.csv);
      return [r[0]!, r.slice(1)] as const;
    })())).toBe(digestOf(...(() => {
      const r = splitCsvRecords(live);
      return [r[0]!, r.slice(1)] as const;
    })()));
  });

  it("replays from the LAST snapshot, so a header change is not re-applied", () => {
    const path = join(dir, "lead_scores.csv");
    const steps = [
      csv("id,score", "s1,10"),
      csv("id,score", "s1,10", "s2,20"),
      csv("id,score,reason", "s1,10,new", "s2,20,new"),
      csv("id,score,reason", "s1,10,new", "s2,20,new", "s3,0,suppressed"),
    ];
    for (const next of steps) {
      const previous = (() => { try { return readFileSync(path, "utf8"); } catch { return null; } })();
      journalPendingWrite("lead_scores", dir, previous, next);
      writeFileSync(path, next, "utf8");
    }
    const replay = rebuildCsvFromJournal("lead_scores", dir)!;
    expect(replay.digestMatches).toBe(true);
    expect(splitCsvRecords(replay.csv)[0]).toBe("id,score,reason");
    expect(splitCsvRecords(replay.csv)).toHaveLength(4);
  });

  it("survives a torn final line and reports it", () => {
    const path = join(dir, "lead_outreach.csv");
    journalPendingWrite("lead_outreach", dir, null, csv("id,channel", "o1,whatsapp"));
    writeFileSync(path, csv("id,channel", "o1,whatsapp"), "utf8");
    // A process killed mid-append leaves a prefix of a JSON object.
    writeFileSync(
      journalPathFor("lead_outreach", dir),
      readFileSync(journalPathFor("lead_outreach", dir), "utf8") + '{"ts":"2026-01-0',
      "utf8",
    );
    const replay = rebuildCsvFromJournal("lead_outreach", dir)!;
    expect(replay.corruptLines).toBe(1);
    expect(replay.digestMatches).toBe(true);
  });

  it("returns null when there is no journal", () => {
    expect(rebuildCsvFromJournal("crm_leads", dir)).toBeNull();
    expect(readJournalEntries("crm_leads", dir)).toEqual({ entries: [], corruptLines: 0 });
  });

  it("can fail — a journal missing an entry rebuilds the wrong content", () => {
    // Mutation control for `digestMatches`: drop a line and the check must
    // go false, otherwise it is not checking anything.
    const path = join(dir, "crm_leads.csv");
    const a = csv("id,name", "l1,Asha", "l2,Bimal", "l3,Chandan", "l4,Divya");
    const b = csv("id,name", "l1,Asha", "l2,Bimal", "l3,Chandan", "l4,Divya", "l5,Esha");
    journalPendingWrite("crm_leads", dir, null, a);
    writeFileSync(path, a, "utf8");
    journalPendingWrite("crm_leads", dir, a, b);

    const jpath = journalPathFor("crm_leads", dir);
    const lines = readFileSync(jpath, "utf8").trim().split("\n");
    // Keep the LAST entry's digest but throw away the snapshot it builds on.
    writeFileSync(jpath, lines[1]! + "\n", "utf8");
    expect(rebuildCsvFromJournal("crm_leads", dir)!.digestMatches).toBe(false);
  });
});

describe("saveTable routes and journals the protected tables", () => {
  const cwd = process.cwd();
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "leadops-persist-"));
    process.env.LEADOPS_DATA_DIR = dir;
  });
  afterEach(() => {
    delete process.env.LEADOPS_DATA_DIR;
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes crm_leads to the protected directory, with a journal", () => {
    saveTable("crm_leads", TABLE_SCHEMAS.crm_leads, [
      { id: "11111111-1111-4111-8111-00000000aaaa", stage: "new" },
    ]);
    expect(readFileSync(join(dir, "crm_leads.csv"), "utf8")).toContain("00000000aaaa");
    const { entries } = readJournalEntries("crm_leads", dir);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.op).toBe("snapshot");
    // Not in mock-data, wherever that currently points.
    expect(
      (() => { try { readFileSync(join(cwd, "mock-data", "crm_leads.csv"), "utf8"); return true; } catch { return false; } })(),
    ).toBe(false);
  });

  it("does not journal an unprotected table", () => {
    saveTable("topics", TABLE_SCHEMAS.topics, []);
    expect(readJournalEntries("topics", dir).entries).toEqual([]);
  });

  it("appends a second journal line on the next write", () => {
    saveTable("lead_activities", TABLE_SCHEMAS.lead_activities, []);
    saveTable("lead_activities", TABLE_SCHEMAS.lead_activities, [
      { id: "22222222-2222-4222-8222-00000000bbbb", kind: "call" },
    ]);
    const { entries } = readJournalEntries("lead_activities", dir);
    expect(entries).toHaveLength(2);
    expect(entries[1]!.rows).toBe(1);
  });

  it("still writes a protected table when MOCK_DATA_READONLY is set", () => {
    // The read-only lock guards fixtures. Applying it here would silently
    // drop a real lead write on any box where somebody set the variable.
    process.env.MOCK_DATA_READONLY = "1";
    try {
      saveTable("lead_contacts", TABLE_SCHEMAS.lead_contacts, [
        { id: "33333333-3333-4333-8333-00000000cccc" },
      ]);
      expect(readFileSync(join(dir, "lead_contacts.csv"), "utf8")).toContain("00000000cccc");
    } finally {
      delete process.env.MOCK_DATA_READONLY;
    }
  });
});
