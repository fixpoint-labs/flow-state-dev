/**
 * `doctor`'s git row: ready with git on the machine, and with none, the app kit's own message saying
 * git isn't installed and how to install it.
 */
import { describe, expect, it } from "vitest";
import { teammatesReadiness } from "../../server/readiness.ts";

describe("doctor's git row", () => {
  it("is ready with git on the machine", async () => {
    const git = (await teammatesReadiness().read()).find((check) => check.label === "git");
    expect(git?.ready).toBe(true);
  }, 60_000);

  it("says git isn't installed, and how to install it, with no git on the machine", async () => {
    const path = process.env.PATH;
    process.env.PATH = "";
    try {
      const git = (await teammatesReadiness().read()).find((check) => check.label === "git");
      expect(git?.ready).toBe(false);
      expect(git?.reason).toMatch(/git is not installed.*xcode-select --install/);
    } finally {
      process.env.PATH = path;
    }
  }, 60_000);
});
