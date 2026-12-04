/**
 * `continuesAtExpiry`: whether an expired suspension carries its turn on. One
 * that isn't a user's continues when a person could have rejected it (an
 * expiry reads as a no). That answer comes from the record's `allow`, never
 * from a default: a record stored without `allow` is refused, so an old
 * record is never guessed to be an approval.
 */
import { describe, expect, it } from "vitest";
import { continuesAtExpiry } from "../src/internal";

describe("continuesAtExpiry", () => {
  it("continues an expired suspension a person could have rejected", () => {
    expect(continuesAtExpiry({ reason: "external_event", status: "expired", allow: ["approve", "reject"] })).toBe(true);
  });

  it("only expires a suspension whose allow has no reject", () => {
    expect(continuesAtExpiry({ reason: "external_event", status: "expired", allow: ["approve"] })).toBe(false);
  });

  it("refuses a record stored without allow instead of reading it as approve/reject", () => {
    const old = { reason: "external_event", status: "expired" } as unknown as Parameters<typeof continuesAtExpiry>[0];
    expect(() => continuesAtExpiry(old)).toThrow(/stored without `allow`/);
  });
});
