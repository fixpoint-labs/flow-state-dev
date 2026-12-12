/**
 * `doctor`'s git row asks the app kit's repository check, which runs the host git (an allowlisted
 * environment: no `LD_PRELOAD` or `GIT_DIR` a trusted folder's `.env` put in `process.env` reaches
 * it) and owns the message every app gives when git is missing. The row giving that message is
 * what shows it goes through the kit's check.
 */
import { describe, expect, it } from "vitest";
import { teammatesReadiness } from "../../server/readiness.ts";

describe("doctor's git row", () => {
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
