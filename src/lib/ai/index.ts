/**
 * ═══════════════════════════════════════════════════════════════════════
 *  `ai()` — THE ONLY WAY ANYTHING IN THE PRODUCT ASKS A MODEL
 * ═══════════════════════════════════════════════════════════════════════
 *  import { ai } from "@/lib/ai";
 *  import { AI_TASK_DEFINITIONS } from "@/lib/ai/tasks";
 *
 *  const def = AI_TASK_DEFINITIONS.expand_query;
 *  const answer = await ai().structured("expand_query", { system: def.system, user: query }, def.schema);
 *  if (!answer) return deterministicPath();          // ALWAYS have this
 *
 *  Never throws. Null when the task's switch is off, nothing is configured,
 *  every provider is failing or over quota, the scrub refuses the text, the
 *  daily budget is spent, the answer does not validate, or it is less sure
 *  than MIN_CONFIDENCE. Callers do not check flags: the task → flag mapping
 *  is inside (tasks.ts), and a switch that is off returns null before any
 *  read, write or network call.
 *
 *  ⚠️  A SEAM. No AI vendor SDK may be imported outside src/lib/ai
 *      (.eslintrc.json); this directory itself uses plain `fetch`.
 */
import { IS_PRODUCTION } from "@/lib/config/env";
import { serviceStore } from "@/lib/db";
import type { AiTask, AiUnderstanding } from "./contract";
import { Circuits, createAiEngine, type AiDeps, type AiEngine, type AiStorePort } from "./engine";
import { aiMasterEnabled, aiTaskEnabled } from "./flags";
import { providerChain, type Env, type FetchLike, type FetchResponse, type ProviderChain } from "./providers";

export type { AiProviderState, AiResult, AiTask, AiUnderstanding } from "./contract";

/** One set of breakers per process: Next dev gives route handlers and pages separate module copies. */
const shared = globalThis as typeof globalThis & { __aiCircuits?: Circuits };
export const aiCircuits: Circuits = (shared.__aiCircuits ??= new Circuits());

const store: AiStorePort = {
  lookup: (input) => serviceStore().ai.cacheLookup(input),
  reserve: (task) => serviceStore().ai.reserveCall(task),
  record: (input) => serviceStore().ai.recordOutcome(input),
};

let chainMemo: { raw: string; ollama: string; chain: ProviderChain } | null = null;
function chain(): ProviderChain {
  const raw = process.env.AI_PROVIDERS_JSON ?? "";
  const ollama = process.env.OLLAMA_BASE_URL ?? "";
  if (!chainMemo || chainMemo.raw !== raw || chainMemo.ollama !== ollama) {
    chainMemo = { raw, ollama, chain: providerChain(process.env as Env) };
  }
  return chainMemo.chain;
}

// Next patches `fetch` for caching; a model's answer must never come from it.
const noStoreFetch: FetchLike = (url, init) => fetch(url, { ...init, cache: "no-store" }) as Promise<FetchResponse>;

export function aiDeps(overrides: Partial<AiDeps> = {}): AiDeps {
  return {
    taskEnabled: aiTaskEnabled,
    masterEnabled: aiMasterEnabled,
    store,
    chain,
    env: () => process.env as Env,
    isProduction: IS_PRODUCTION,
    fetch: noStoreFetch,
    now: Date.now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    circuits: aiCircuits,
    log: (event, data) => console.warn(`[ai] ${event}`, data),
    ...overrides,
  };
}

let engine: AiEngine | null = null;

/** The understanding layer. Null on every "no" — see the header. */
export function ai(): AiUnderstanding {
  engine ??= createAiEngine(aiDeps());
  return engine;
}

/**
 * For the staff console only: the same engine with the switches resolved
 * for the signed-in staff member, so `rollout = listed` plus their own
 * override lets them try a key before anybody else gets AI.
 */
export function aiForStaff(viewerFlags: Readonly<Record<string, boolean | undefined>>, taskFlag: (task: AiTask) => string): AiEngine {
  return createAiEngine(aiDeps({
    taskEnabled: async (task) => viewerFlags[taskFlag(task)] === true,
    masterEnabled: async () => viewerFlags.enableAiUnderstanding === true,
  }));
}

/** The engine itself, for /admin/ai's provider table. */
export function aiEngine(): AiEngine {
  engine ??= createAiEngine(aiDeps());
  return engine;
}
