import { describe, expect, it } from "vitest";
import { pullConnector } from "./registry";
import {
  IMPORT_CONNECTORS,
  LEAD_CONNECTORS,
  LISTENING_CONNECTORS,
  SEARCH_CONNECTORS,
  sourceCapability,
} from "./types";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE CAPABILITY LISTS AND THE REGISTRY MUST AGREE
 * ═══════════════════════════════════════════════════════════════════════
 *  `/sales` groups sources by what they can do, and only `search` sources
 *  are selectable for a run. That grouping lives in `types.ts` (no
 *  imports, so a page can use it) while the actual connectors live in
 *  `registry.ts`.
 *
 *  Two copies of "which platforms can be searched" is how one of them
 *  goes stale, and the failure is silent in both directions:
 *
 *   · a kind listed as `search` with no connector puts a chip in front of
 *     an operator that produces a run which searches nothing — the exact
 *     defect the grouping was added to fix;
 *   · a kind with a connector but NOT listed as `search` hides a working
 *     platform from the console, and nothing would report it.
 *
 *  So the agreement is asserted rather than maintained by care.
 */
describe("the connector capability lists", () => {
  it("partition LEAD_CONNECTORS exactly — no kind missing, none counted twice", () => {
    const grouped = [...SEARCH_CONNECTORS, ...LISTENING_CONNECTORS, ...IMPORT_CONNECTORS];
    expect(new Set(grouped).size).toBe(grouped.length);
    expect([...grouped].sort()).toEqual([...LEAD_CONNECTORS].sort());
  });

  /**
   * ⚠️  THE LOAD-BEARING ONE. `search` is a promise that a run using this
   *     kind will actually call something.
   */
  it("mark a kind as searchable if and only if the registry can pull it", () => {
    for (const kind of LEAD_CONNECTORS) {
      const canPull = pullConnector(kind) !== null;
      expect(
        sourceCapability(kind) === "search",
        `${kind}: capability says ${sourceCapability(kind)} but pullConnector ${
          canPull ? "CAN" : "cannot"
        } serve it`,
      ).toBe(canPull);
    }
  });

  it("classify an unrecognised kind as listening, never as searchable", () => {
    // Fail closed: a connector added without being classified must not
    // become selectable for a run it cannot serve.
    expect(sourceCapability("something_new")).toBe("listening");
  });
});
