#!/usr/bin/env node
/**
 * Assistant prose from one calendar day, in IST.
 *
 * Transcripts stamp UTC; the person reading them is on IST (UTC+5:30), so a
 * "Thursday evening" message is stamped with Thursday's UTC afternoon. The
 * conversion happens here rather than in anybody's head.
 *
 * usage: messages-on-date.mjs <file.jsonl> <YYYY-MM-DD> [count]
 */
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

const [file, day, countArg] = process.argv.slice(2);
if (!file || !day) {
  console.error("usage: messages-on-date.mjs <file.jsonl> <YYYY-MM-DD> [count]");
  process.exit(1);
}
const want = Number(countArg ?? 3);

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const istDay = (iso) => new Date(Date.parse(iso) + IST_OFFSET_MS).toISOString().slice(0, 10);
const istTime = (iso) => new Date(Date.parse(iso) + IST_OFFSET_MS).toISOString().slice(11, 16);

const rl = createInterface({ input: createReadStream(file, { encoding: "utf8" }), crlfDelay: Infinity });

const hits = [];
for await (const line of rl) {
  if (!line.startsWith("{")) continue;
  let row;
  try { row = JSON.parse(line); } catch { continue; }
  if (row?.type !== "assistant" || !row.timestamp) continue;
  if (istDay(row.timestamp) !== day) continue;

  const content = row.message?.content;
  if (!Array.isArray(content)) continue;
  const text = content.filter((c) => c.type === "text").map((c) => c.text).join("\n").trim();
  if (!text) continue;

  hits.push({ at: `${istTime(row.timestamp)} IST`, text });
}

console.log(`${hits.length} assistant message(s) with prose on ${day} (IST)\n`);
for (const h of hits.slice(-want)) {
  console.log(`${"═".repeat(70)}\n${h.at}\n${"═".repeat(70)}`);
  console.log(h.text.length > 3000 ? `${h.text.slice(0, 3000)}\n…[truncated]` : h.text);
  console.log();
}
