/**
 * The lab imports the UI registry's components from `@flow-state-dev/ui`
 * instead of holding copies: its registry folder holds only the `tokens`
 * item's installed stylesheet. Red: a component copied back into the folder.
 */
import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("registry components", () => {
  it("are imported from the package, not copied into the lab", () => {
    expect(readdirSync(new URL("../src/components/flow-state/", import.meta.url))).toEqual(["tokens.css"]);
  });
});
