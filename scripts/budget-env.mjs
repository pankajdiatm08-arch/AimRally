import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

export function argumentValue(args, name, fallback = undefined) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback;
}

export function hasArgument(args, name) {
  return args.includes(`--${name}`);
}

export function parseEnvText(text) {
  const values = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const equal = line.indexOf("=");
    if (equal < 1) continue;
    const key = line.slice(0, equal).trim();
    let value = line.slice(equal + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    values[key] = value.replaceAll("\\n", "\n");
  }
  return values;
}

export function loadBudgetEnv(path = ".env.budget.cloudflare.local") {
  if (!existsSync(path)) throw new Error(`Environment file not found: ${path}`);
  const fileValues = parseEnvText(readFileSync(path, "utf8"));
  const env = { ...process.env, ...fileValues };
  return { env, fileValues, path };
}

export function bool(value, fallback = false) {
  if (value === undefined || value === null || value === "") return fallback;
  return String(value).trim().toLowerCase() === "true";
}

export function positiveNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function run(command, args, { env = process.env, cwd = process.cwd(), capture = false, input } = {}) {
  if (!capture) console.log(`\n▸ ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, {
    cwd,
    env,
    input,
    shell: false,
    encoding: capture || input !== undefined ? "utf8" : undefined,
    stdio: capture ? "pipe" : input !== undefined ? ["pipe", "inherit", "inherit"] : "inherit",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = capture ? String(result.stderr || result.stdout || "").trim() : "";
    throw new Error(`${command} exited with ${result.status ?? "unknown"}${detail ? `: ${detail}` : ""}`);
  }
  return capture ? String(result.stdout || "") + String(result.stderr || "") : "";
}

export function assertHttpsUrl(value, name) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:") throw new Error();
    return parsed;
  } catch {
    throw new Error(`${name} must be a valid HTTPS URL.`);
  }
}

export function shellSafeEnvValue(value) {
  return JSON.stringify(String(value));
}
