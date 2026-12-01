/**
 * Stopping a process group: SIGTERM first, then SIGKILL for a group that is
 * still there after the grace. Real processes, each leading its own group.
 */
import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import { stopProcessGroups } from "../src/process-group";
import { runningIn } from "./process-fixtures";

/** A shell in a group of its own that runs `script`, with a child it waits on. */
function group(script: string): number {
  const child = spawn("/bin/sh", ["-c", script], { detached: true, stdio: "ignore" });
  child.unref();
  return child.pid!;
}

describe("stopProcessGroups", () => {
  it("ends a group that ignores SIGTERM, by SIGKILL after the grace", async () => {
    const pgid = group(`trap '' TERM; sleep 60 & wait`);
    await new Promise((done) => setTimeout(done, 100));
    expect(runningIn(pgid)).toBe(2);

    await stopProcessGroups([pgid], { graceMs: 300 });

    expect(runningIn(pgid)).toBe(0);
  });

  it("ends a group that honours SIGTERM without waiting out the grace", async () => {
    const pgid = group(`sleep 60 & wait`);
    await new Promise((done) => setTimeout(done, 100));
    const started = Date.now();

    await stopProcessGroups([pgid], { graceMs: 10_000 });

    expect(runningIn(pgid)).toBe(0);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("does nothing for a group that is already gone", async () => {
    const pgid = group(`exit 0`);
    await new Promise((done) => setTimeout(done, 100));
    await expect(stopProcessGroups([pgid])).resolves.toBeUndefined();
  });
});
