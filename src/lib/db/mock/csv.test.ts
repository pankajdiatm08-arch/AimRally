/**
 * CSV round-trip for the mock store.
 *
 * The case that mattered: a note body typed on two lines. `escapeCell` quotes
 * any value containing a newline, so the writer had always emitted multi-line
 * records — but the reader split the file on every newline before parsing
 * quotes, so it tore those records in half. The visible result was a note
 * rendering "Invalid Date" (every column after `body` was lost, so
 * `created_at` read as null) plus a phantom row whose id was the second line
 * of somebody's prose.
 *
 * These assert the round trip, not the internals: whatever a user can type
 * must survive being written and read back.
 */
import { describe, expect, it } from "vitest";
import { fromCsv, toCsv } from "./csv";
import type { ColumnSchema, Row } from "./store";

const col = (name: string, type: ColumnSchema["type"] = "string"): ColumnSchema => ({ name, type });

const NOTES: ColumnSchema[] = [
  col("id"), col("title"), col("body"), col("status"),
  col("created_at"), col("updated_at"),
];

const roundTrip = (rows: Row[], schema = NOTES): Row[] => fromCsv(toCsv(rows, schema), schema);

describe("mock CSV round trip", () => {
  it("keeps a multi-line body intact, and keeps the columns after it", () => {
    const row: Row = {
      id: "da595c1c", title: "abut this project",
      body: "this project is excellent.\n234ty",
      status: "published",
      created_at: "2026-08-13T16:17:00.131Z", updated_at: "2026-08-13T16:18:41.888Z",
    };

    const [back, ...rest] = roundTrip([row]);

    // One record, not two: the body's second line is not its own row.
    expect(rest).toEqual([]);
    expect(back).toEqual(row);
    // The regression was visible here first — a lost created_at renders as
    // "Invalid Date" in the note view.
    expect(new Date(String(back!.created_at)).toString()).not.toBe("Invalid Date");
  });

  it("keeps a CRLF inside a value, and does not turn it into two records", () => {
    const rows: Row[] = [
      { id: "a", title: "t", body: "line one\r\nline two", status: "published", created_at: "x", updated_at: "y" },
    ];
    expect(roundTrip(rows)).toEqual(rows);
  });

  it("survives commas, quotes and a quoted newline together", () => {
    const rows: Row[] = [{
      id: "b", title: 'He said "hello", loudly',
      body: 'First, with a comma.\nSecond: a "quoted" word.',
      status: "published", created_at: "x", updated_at: "y",
    }];
    expect(roundTrip(rows)).toEqual(rows);
  });

  it("reads every row when one row in the middle is multi-line", () => {
    const rows: Row[] = [
      { id: "1", title: "one", body: "single", status: "published", created_at: "x", updated_at: "y" },
      { id: "2", title: "two", body: "a\nb\nc", status: "published", created_at: "x", updated_at: "y" },
      { id: "3", title: "three", body: "single", status: "hidden", created_at: "x", updated_at: "y" },
    ];
    const back = roundTrip(rows);
    expect(back).toHaveLength(3);
    expect(back.map((r) => r.id)).toEqual(["1", "2", "3"]);
    expect(back[2]!.status).toBe("hidden");
  });

  it("reads by column NAME, so a file written before a column existed still loads", () => {
    // A file from before `updated_at` was added.
    const text = "id,title,body,status,created_at\r\n1,one,text,published,2026-01-01T00:00:00.000Z\r\n";
    const [row] = fromCsv(text, NOTES);
    expect(row!.id).toBe("1");
    expect(row!.created_at).toBe("2026-01-01T00:00:00.000Z");
    // A column the file predates is null, not a value shifted from its left.
    expect(row!.updated_at).toBeNull();
  });

  it("ignores blank lines and a trailing terminator", () => {
    const text = "id,title,body,status,created_at,updated_at\r\n1,one,t,published,x,y\r\n\r\n";
    expect(fromCsv(text, NOTES)).toHaveLength(1);
  });

  it("returns nothing for a header-only file", () => {
    expect(fromCsv("id,title,body,status,created_at,updated_at\r\n", NOTES)).toEqual([]);
  });

  it("round-trips typed columns", () => {
    const schema: ColumnSchema[] = [col("id"), col("n", "number"), col("ok", "boolean"), col("meta", "json")];
    const rows: Row[] = [{ id: "1", n: 42, ok: true, meta: { note: "has, a comma\nand a newline" } }];
    expect(roundTrip(rows, schema)).toEqual(rows);
  });
});
