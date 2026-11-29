#!/usr/bin/env node
/**
 * Find assistant prose in a transcript that mentions every one of a set of
 * terms. Streams line by line — these files run to tens of megabytes.
 *
 * usage: find-in-transcript.mjs <file.jsonl> term1 term2 ...
 */
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

const [file, ...terms] = process.argv.slice(2);
if (!file || !terms.length) {
  console.error("usage: find-in-transcript.mjs <file.jsonl> term1 [term2 ...]");
  process.exit(1);
}

const rl = createInterface({ input: createReadStream(file, { encoding: "utf8" }), crlfDelay: Infinity });

const hits = [];
for await (const line of rl) {
  if (!line.startsWith("{")) continue;
  let row;
  try { row = JSON.parse(line); } catch { continue; }
  if (row?.type !== "assistant") continue;

  const content = row.message?.content;
  if (!Array.isArray(content)) continue;
  const text = content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
  if (!text.trim()) continue;

  const lower = text.toLowerCase();
  if (!terms.every((t) => lower.includes(t.toLowerCase()))) continue;

  hits.push({ at: row.timestamp ?? "?", text });
}

console.log(`${hits.length} assistant message(s) mentioning: ${terms.join(" + ")}\n`);
for (const h of hits.slice(-6)) {
  console.log(`${"═".repeat(70)}\n${h.at}\n${"═".repeat(70)}`);
  console.log(h.text.length > 2600 ? `${h.text.slice(0, 2600)}\n…[truncated]` : h.text);
  console.log();
}
