#!/usr/bin/env node
/**
 * Stop the dev server listening on ONE port, and nothing else.
 *
 *     node scripts/dev-stop.mjs [port]     # default 3000
 *
 * ⚠️  WHY THIS EXISTS: `Get-Process node | Stop-Process -Force` KILLS
 *     EVERYTHING.
 *
 *     That is the obvious way to restart a dev server on Windows and it is
 *     wrong the moment anyone else on the machine is running node — a second
 *     dev server on another port, a watch process, an editor's language
 *     server. It took down a colleague's server on :3003 repeatedly during a
 *     long test session, silently, while they were using it.
 *
 *     Port-scoped is the only safe form: find who is LISTENING on the port,
 *     stop that process, leave every other node process alone.
 */
import { execFileSync } from "node:child_process";

const port = Number(process.argv[2] ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`  not a port: ${process.argv[2]}`);
  process.exit(1);
}

/** PIDs listening on `port`, via netstat — available on every platform here. */
function listeners() {
  const out = process.platform === "win32"
    ? execFileSync("netstat", ["-ano", "-p", "TCP"], { encoding: "utf8" })
    : execFileSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" });

  const pids = new Set();
  for (const line of out.split(/\r?\n/)) {
    if (process.platform === "win32") {
      // "  TCP    0.0.0.0:3000    0.0.0.0:0    LISTENING       52976"
      const m = line.match(/^\s*TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)\s*$/);
      if (m && Number(m[1]) === port) pids.add(Number(m[2]));
    } else {
      const m = line.match(/^\S+\s+(\d+)\s/);
      if (m && !line.startsWith("COMMAND")) pids.add(Number(m[1]));
    }
  }
  return [...pids];
}

const pids = listeners();
if (pids.length === 0) {
  console.log(`  nothing listening on :${port}`);
  process.exit(0);
}

for (const pid of pids) {
  try {
    if (process.platform === "win32") {
      // /T also takes the child processes the npm wrapper spawned.
      execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      process.kill(pid, "SIGTERM");
    }
    console.log(`  stopped pid ${pid} on :${port}`);
  } catch (e) {
    console.error(`  could not stop pid ${pid}: ${e instanceof Error ? e.message : e}`);
  }
}
