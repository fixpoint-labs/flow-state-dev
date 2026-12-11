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

describe("teammates start", () => {
  // A network bind needs a sign-in in front of it; `teammates serve` is the command that puts one
  // there. `start` binds loopback only, so a host flag is refused before any server process starts.
  it("refuses --host, so it never serves the app on the network without a sign-in", () => {
    const parent = mkdtempSync(join(tmpdir(), "teammates-cli-"));
    dirs.push(parent);
    const appDir = join(parent, "my-team");
    const env = { PATH: process.env.PATH, NO_COLOR: "1" };
    expect(spawnSync(process.execPath, [BIN, "init", appDir, "--yes"], { encoding: "utf8", env }).status).toBe(0);
    const run = spawnSync(process.execPath, [BIN, "start", appDir, "--host", "0.0.0.0", "--no-open"], { encoding: "utf8", env, timeout: 20_000 });
    expect(run.signal, "it started a server instead of refusing").toBeNull();
    expect(run.status).not.toBe(0);
    expect(run.stderr).toMatch(/--host/);
  }, 60_000);
});

describe("teammates serve", () => {
  // A host or a compose file can set PORT to nothing; that means "no port given", so the person
  // hears what actually stops the start (no password), not a port error they never typed.
  it("reads an empty PORT as unset, so the missing password is what it reports", () => {
    const parent = mkdtempSync(join(tmpdir(), "teammates-cli-"));
    dirs.push(parent);
    const appDir = join(parent, "my-team");
    const env = { PATH: process.env.PATH, NO_COLOR: "1" };
    expect(spawnSync(process.execPath, [BIN, "init", appDir, "--yes"], { encoding: "utf8", env }).status).toBe(0);
    const run = spawnSync(process.execPath, [BIN, "serve", appDir], { encoding: "utf8", env: { ...env, PORT: "" }, timeout: 20_000 });
    expect(run.signal, "it started a server instead of refusing").toBeNull();
    expect(run.status).not.toBe(0);
    expect(run.stderr).toMatch(/TEAMMATES_PASSWORD/);
    expect(run.stderr).not.toMatch(/--port/);
  }, 60_000);
});
