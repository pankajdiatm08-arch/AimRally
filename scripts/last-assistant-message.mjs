#!/usr/bin/env node
/**
 * Print the last few assistant messages from a Claude Code transcript.
 *
 * Streams from the end rather than parsing the whole file: these transcripts
 * run to tens of megabytes and JSON.parse on the lot is both slow and
 * pointless when only the tail is wanted.
 */
import { createReadStream, statSync } from "node:fs";

const file = process.argv[2];
const want = Number(process.argv[3] ?? 3);
if (!file) { console.error("usage: last-assistant-message.mjs <transcript.jsonl> [count]"); process.exit(1); }

const size = statSync(file).size;
const CHUNK = 4 * 1024 * 1024;
const start = Math.max(0, size - CHUNK);

let buffer = "";
const stream = createReadStream(file, { start, encoding: "utf8" });
for await (const piece of stream) buffer += piece;

// The first line is probably a fragment — drop it.
const lines = buffer.split("\n").slice(1).filter((l) => l.trim().startsWith("{"));

const found = [];
for (let i = lines.length - 1; i >= 0 && found.length < want; i--) {
  let row;
  try { row = JSON.parse(lines[i]); } catch { continue; }
  if (row?.type !== "assistant") continue;

  const content = row.message?.content;
  if (!Array.isArray(content)) continue;

  const text = content.filter((c) => c.type === "text").map((c) => c.text).join("\n").trim();
  const tools = content.filter((c) => c.type === "tool_use").map((c) => c.name);
  if (!text && !tools.length) continue;

  found.push({ at: row.timestamp ?? "(no timestamp)", text, tools });
}

for (const entry of found.reverse()) {
  console.log(`\n${"═".repeat(70)}\n${entry.at}${entry.tools.length ? `   [tools: ${entry.tools.join(", ")}]` : ""}\n${"═".repeat(70)}`);
  console.log(entry.text || "(no prose — tool calls only)");
}
