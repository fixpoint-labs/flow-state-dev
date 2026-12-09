/** The `teammates` command, run as a person runs it. */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const BIN = fileURLToPath(new URL("../../bin/teammates.mjs", import.meta.url));

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("teammates init", () => {
  // Run through npx, nothing is installed in or above the new folder, so the next step has to name
  // the package npx fetches: an unscoped `npx teammates start` asks npm for another package.
  it("says how to start the app with the package's own name, which works with nothing installed", () => {
    const parent = mkdtempSync(join(tmpdir(), "teammates-cli-"));
    dirs.push(parent);
    const run = spawnSync(process.execPath, [BIN, "init", join(parent, "my-team"), "--yes"], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, NO_COLOR: "1" },
    });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toContain("npx @flow-state-dev/teammates start");
    expect(run.stdout).not.toMatch(/npx teammates/);
  }, 60_000);
});
