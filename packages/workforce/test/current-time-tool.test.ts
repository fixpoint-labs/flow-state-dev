/** `currentTime` answers the exact moment, which the date block every worker is told leaves out. */
import { describe, expect, it } from "vitest";
import { testBlock } from "@flow-state-dev/testing";
import { currentTimeTool } from "../src/current-time-tool";

describe("currentTime", () => {
  it("answers the exact moment, to the second, which the date block every worker gets leaves out", async () => {
    const at = new Date("2026-12-30T17:04:05.123Z");
    const result = await testBlock(currentTimeTool(() => at), { input: {} });
    const output = result.output as { utc: string; local: string; timeZone: string };
    expect(output.utc).toBe("2026-12-30T17:04:05.123Z");
    expect(output.local).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:05$/);
    expect(output.timeZone.length).toBeGreaterThan(0);
  });
});
