/**
 * The `flow-state` command (`bin/flow-state.mjs`): the one way to start Flow State. Bare, it opens
 * the app (`start`); with a command, it is the `teammates` command; and before either, it refuses a
 * Node older than the supported one with a line naming it, since on an older Node the app fails
 * later inside its SQLite module instead.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const BIN = fileURLToPath(new URL("../../bin/flow-state.mjs", import.meta.url));
const home = mkdtempSync(join(tmpdir(), "flow-state-command-"));
const ENV: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home };
delete ENV.FSDEV_DEFAULT_MODEL;

afterAll(() => rmSync(home, { recursive: true, force: true }));

/**
 * Run the command with `args` as a Node reporting `version` would. Every case fakes the version,
 * so the suite means the same on the Node CI tests on (22) as on the supported one.
 */
function runOn(version: string, args: string[]) {
  const fake = `Object.defineProperty(process, "versions", { value: { ...process.versions, node: ${JSON.stringify(version)} } });`;
  // Under `-e`, process.argv is `[node, ...args]` (the args after `--`); splicing BIN in makes it
  // what a real run sees, `[node, BIN, ...args]`, so no args leaves length 2: the bare command.
  return spawnSync(process.execPath, ["--input-type=module", "-e", `${fake} process.argv.splice(1, 0, ${JSON.stringify(BIN)}); await import(${JSON.stringify(BIN)});`, "--", ...args], {
    cwd: home,
    env: ENV,
    encoding: "utf8",
    timeout: 60_000,
  });
}

describe("the flow-state command", () => {
  it("refuses a Node older than 24 by name, before the app loads", () => {
    const run = runOn("22.18.0", ["--version"]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("Flow State needs Node 24; this is Node 22.18.0");
    // Nothing of the app ran: `--version` would have printed the package's version.
    expect(run.stdout).toBe("");
  });

  it("warns on a newer Node and still runs", () => {
    const run = runOn("26.1.0", ["--version"]);
    expect(run.status).toBe(0);
    expect(run.stderr).toContain("Flow State is tested on Node 24; this is Node 26.1.0");
    expect(run.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("with no command opens the app, as start does", () => {
    // With no folder and none here, `start` opens ~/Teammates, which isn't made yet: its refusal
    // shows the bare command reached `start` rather than printing the help.
    const run = runOn("24.0.0", []);
    expect(run.stdout + run.stderr).toContain(`${join(home, "Teammates")} is not an teammates folder yet`);
    expect(run.stdout).not.toContain("Usage:");
  });

  it("with a command is the teammates command", () => {
    const run = runOn("24.0.0", ["help"]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("Usage:");
  });
});
