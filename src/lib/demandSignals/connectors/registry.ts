/**
 * 235 — which connectors exist on this server.
 *
 * Adding a connector is implementing `DemandConnector` and registering it;
 * nothing in matching or ranking changes, because every post a connector
 * returns goes through the same `prepareSignal` as a pasted one (owner's
 * #39). Only the fake provider ships, and only where it cannot mislead
 * anybody: local drivers, or a lower environment that opts in with
 * `DEMAND_SIGNALS_FAKE_CONNECTOR=1`.
 */
import { fakeConnector } from "./fake";
import type { DemandConnector } from "./types";

const registered = new Map<string, DemandConnector>();

function fakeAllowed(): boolean {
  const driver = process.env.DB_DRIVER ?? "mock";
  return driver === "mock" || driver === "pglite" || process.env.DEMAND_SIGNALS_FAKE_CONNECTOR === "1";
}

export function demandConnectors(): DemandConnector[] {
  const out = [...registered.values()];
  if (fakeAllowed() && !registered.has(fakeConnector.key)) out.unshift(fakeConnector);
  return out;
}

export function demandConnector(key: string): DemandConnector | null {
  return demandConnectors().find((c) => c.key === key) ?? null;
}

/** Register a connector at runtime — the seam a real official-API adapter plugs into. */
export function registerDemandConnector(connector: DemandConnector): void {
  registered.set(connector.key, connector);
}

/** For tests: forget every registered connector. Signals already stored are untouched. */
export function unregisterDemandConnector(key: string): void {
  registered.delete(key);
}
