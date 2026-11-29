import { describe, expect, it } from "vitest";
import { DataError } from "@/lib/db/types";
import { curatedConflict, failFromError } from "./response";

describe("264's refund refusals reach the learner as written sentences, never as driver text", () => {
  it("each known refusal maps to its sentence", () => {
    expect(curatedConflict("CONFLICT: no refund is due, and there is no seat to give up: class under way")).toMatch(/already begun or been taught/);
    expect(curatedConflict("CONFLICT: no refund is due: nothing is owed")).toBe("No refund is due for this class under the terms you agreed.");
    expect(curatedConflict("CONFLICT: a learner's refund is set by the policy, not chosen: 9900 paise is due here (tier), not 99900 paise")).toMatch(/worked out from the class's terms/);
    expect(curatedConflict("CONFLICT: this class has not been cancelled and its partner has not missed it, so it is not a class that did not happen")).toMatch(/not been cancelled/);
  });

  it("the amounts inside the database's message never reach the client", async () => {
    const res = failFromError(new DataError("CONFLICT", "CONFLICT: a learner's refund is set by the policy, not chosen: 9900 paise is due here (standard), not 99900 paise"));
    const body = await res.json();
    expect(res.status).toBe(409);
    expect(body.error.message).not.toMatch(/paise|standard|9900/);
  });

  // Found on Supabase QA, 10 Oct: a second checkout for a paid seat answered
  // "That conflicts with the current state", which reads as a failure.
  it("a second checkout for a seat already paid says so", async () => {
    const res = failFromError(new DataError("CONFLICT", "CONFLICT: this seat is already paid for"));
    const body = await res.json();
    expect(res.status).toBe(409);
    expect(body.error.message).toMatch(/^You have already paid for your place in this class/);
  });

  it("a refunded or charged-back order is SETTLED, never called paid", () => {
    const said = curatedConflict("CONFLICT: this order is settled and cannot be paid again");
    expect(said).toMatch(/already been settled/);
    expect(said).not.toMatch(/already paid/);
  });

  // The money-path review caught this: 267 raises "nothing left to pay for"
  // when every part picked is FREE. That learner paid nothing and holds no seat.
  it("267's ₹0 refusal never claims the learner has paid", () => {
    const said = curatedConflict("CONFLICT: there is nothing left to pay for");
    expect(said).toMatch(/free/);
    expect(said).not.toMatch(/already paid/);
  });

  it("an unknown CONFLICT keeps the generic copy (nothing passes through)", async () => {
    const res = failFromError(new DataError("CONFLICT", "CONFLICT: some internal constraint name_idx"));
    const body = await res.json();
    expect(body.error.message).not.toMatch(/name_idx/);
    expect(curatedConflict("CONFLICT: some internal constraint name_idx")).toBeNull();
  });
});
