/** Reading the process table for the host's process tests: never the host's own registry. */
import { execFileSync } from "node:child_process";

/**
 * The members of group `pgid` still running: a zombie has ended, and a
 * container whose first process reaps nothing keeps one listed.
 */
export function runningIn(pgid: number): number {
  const table = execFileSync("ps", ["-eo", "pgid=,stat="], { encoding: "utf8" });
  return table.split("\n").filter((line) => {
    const [group, stat] = line.trim().split(/\s+/);
    return Number(group) === pgid && stat !== undefined && !stat.startsWith("Z");
  }).length;
}
