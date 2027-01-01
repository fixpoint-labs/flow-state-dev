/**
 * Which program a coding agent runs as: the user's own install only when it is
 * newer than the copy carried, so an old or broken install never takes a
 * working copy's place.
 */
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { newerInstalledProgram } from "../src/installed-program";

/** A folder holding an `agent` that prints `says` for its version, and counts its starts. */
function install(says: string, dir = mkdtempSync(join(tmpdir(), "installed-"))): { dir: string; path: string; starts: () => number } {
  const path = join(dir, "agent");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path, `#!/bin/sh\necho x >> "${dir}/starts"\n${says}\n`);
  chmodSync(path, 0o755);
  return { dir, path, starts: () => readFileSync(join(dir, "starts"), "utf8").trim().split("\n").length };
}
const env = (...dirs: string[]) => ({ PATH: [...dirs, "/usr/bin", "/bin"].join(":") });

describe.skipIf(process.platform === "win32")("newerInstalledProgram", () => {
  it.each([
    ["2.1.400 (Claude Code)", "2.1.358"],
    ["codex-cli 0.181.0", "0.180.0"],
  ])("is the install that says %s over a carried %s", async (says, bundled) => {
    const { dir, path } = install(`echo "${says}"`);
    expect(await newerInstalledProgram("agent", bundled, env(dir))).toBe(path);
  });

  it.each([
    ["the same version", "echo 2.1.358"],
    ["an older one", "echo 2.1.99"],
    ["another major version", "echo 3.0.0"],
    ["a prerelease", "echo 2.1.400-beta.1"],
    ["no version", "echo hello"],
    ["a failure", "echo 2.1.400; exit 1"],
  ])("keeps the carried copy over an install that says %s", async (_what, says) => {
    expect(await newerInstalledProgram("agent", "2.1.358", env(install(says).dir))).toBeNull();
  });

  it("keeps the carried copy with no install, and when its own version can't be told", async () => {
    expect(await newerInstalledProgram("agent", "2.1.358", env())).toBeNull();
    expect(await newerInstalledProgram("agent", null, env(install("echo 2.1.400").dir))).toBeNull();
  });

  // The one a terminal runs is the user's choice; a newer one further along is not.
  it("asks the first install on the PATH alone", async () => {
    const [old, newer] = [install("echo 2.1.99"), install("echo 2.1.400")];
    expect(await newerInstalledProgram("agent", "2.1.358", env(old.dir, newer.dir))).toBeNull();
  });

  it("finds one in ~/.local/bin that the PATH leaves out", async () => {
    const home = mkdtempSync(join(tmpdir(), "installed-home-"));
    const { path } = install("echo 2.1.400", join(home, ".local", "bin"));
    expect(await newerInstalledProgram("agent", "2.1.358", { ...env(), HOME: home })).toBe(path);
  });

  it("starts an install once, and again when it is updated", async () => {
    const first = install("echo 2.1.99");
    await newerInstalledProgram("agent", "2.1.358", env(first.dir));
    await newerInstalledProgram("agent", "2.1.358", env(first.dir));
    expect(first.starts()).toBe(1);
    install("echo 2.1.400", first.dir);
    utimesSync(first.path, new Date(), new Date(Date.now() + 5_000));
    expect(await newerInstalledProgram("agent", "2.1.358", env(first.dir))).toBe(first.path);
  });

  // It is started before anything is known about it, even when it is then turned down.
  it("gives an install no credential when it asks its version", async () => {
    const { dir, path } = install('env > "$(dirname "$0")/env"; echo 2.1.400');
    const said = await newerInstalledProgram("agent", "2.1.358", { ...env(dir), HOME: dir, GH_TOKEN: "gh-secret", CLAUDE_CODE_API_KEY: "key-secret", LINEAR_API_KEY: "pass-secret" });
    expect(said).toBe(path);
    const seen = readFileSync(join(dir, "env"), "utf8");
    expect(seen).toContain(`HOME=${dir}`);
    expect(seen).not.toMatch(/secret/);
  });
});
