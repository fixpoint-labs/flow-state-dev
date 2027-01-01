// FIX-3493.
/**
 * `currentTime`: the server's clock, to the second, for a worker that has to
 * record when it looked (a routine's "checked through" mark). The date block
 * every worker is told holds the day only, so the prompt stays the same all
 * day; a worker that needs the time asks this tool.
 */
import { handler } from "@flow-state-dev/core";
import { z } from "zod";
import { serverTimeZone } from "./worker-default-layer";

/** Build the `currentTime` tool. `now` stands in for the clock in a test. */
export function currentTimeTool(now: () => Date = () => new Date()) {
  return handler({
    name: "currentTime",
    description: "The exact current time by the server's clock: UTC as ISO 8601, and the same moment in the server's time zone.",
    inputSchema: z.object({}),
    outputSchema: z.object({
      utc: z.string().describe("ISO 8601 in UTC, such as 2026-12-30T17:04:05.123Z"),
      local: z.string().describe("The same moment in the server's time zone, as YYYY-MM-DD HH:MM:SS"),
      timeZone: z.string().describe("The server's time zone, by its IANA name"),
    }),
    execute: async () => {
      const at = now();
      const timeZone = serverTimeZone();
      const local = new Intl.DateTimeFormat("sv-SE", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(at);
      return { utc: at.toISOString(), local, timeZone };
    },
  });
}
