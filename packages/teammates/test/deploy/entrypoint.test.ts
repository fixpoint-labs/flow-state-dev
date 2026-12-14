/**
 * The Docker image's entrypoint makes its folder on the first start with the real `teammates init
 * --trust`, which makes it a git repository; it touches no repository it didn't make: a `/data/app`
 * that already holds a `.git` gets no commit (so none of its hooks run) and no `safe.directory` entry.
 *
 * Run with `/data` pointed at a temp folder, and on PATH a `teammates` that is the real command
 * for `init` and a stand-in for the rest (`hash-password`, `serve`).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const ENTRYPOINT = fileURLToPath(new URL("../../deploy/docker-entrypoint.sh", import.meta.url));
const BIN = fileURLToPath(new URL("../../bin/teammates.mjs", import.meta.url));
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** The entrypoint over `<root>/data`, with the real `teammates init` and a stand-in for the rest. */
function entrypoint(root: string) {
  const data = join(root, "data");
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(
    join(bin, "teammates"),
    `#!/bin/sh\ncase "$1" in\n  init) exec ${JSON.stringify(process.execPath)} ${JSON.stringify(BIN)} "$@" ;;\n  hash-password) cat >/dev/null; echo scrypt:stand-in ;;\n  serve) exit 0 ;;\nesac\n`,
  );
  chmodSync(join(bin, "teammates"), 0o755);
  const script = join(root, "entrypoint.sh");
  writeFileSync(script, readFileSync(ENTRYPOINT, "utf8").replaceAll("/data", data));
  mkdirSync(data, { recursive: true });
  return {
    data,
    run: () => spawnSync("sh", [script], { env: { PATH: `${bin}:${process.env.PATH}`, HOME: join(data, "home") }, encoding: "utf8", timeout: 60_000 }),
  };
}

const temp = () => {
  const root = mkdtempSync(join(tmpdir(), "teammates-entrypoint-"));
  roots.push(root);
  return root;
};

describe("the image's entrypoint", () => {
  // `init` makes the repository and its first commit; what that commit holds is the kit's `init` test's.
  it("makes a fresh folder a git repository with a HEAD", () => {
    const { data, run } = entrypoint(temp());
    const ran = run();
    expect(ran.status, ran.stdout + ran.stderr).toBe(0);
    expect(spawnSync("git", ["-C", join(data, "app"), "rev-parse", "--verify", "HEAD"]).status).toBe(0);
  }, 60_000);

  it("commits nothing to a .git it didn't make, runs none of its hooks, and records no safe.directory", () => {
    const { data, run } = entrypoint(temp());
    const app = join(data, "app");
    execFileSync("git", ["init", "-q", app]);
    const marker = join(data, "hook-ran");
    writeFileSync(join(app, ".git", "hooks", "pre-commit"), `#!/bin/sh\ntouch ${marker}\n`);
    chmodSync(join(app, ".git", "hooks", "pre-commit"), 0o755);
    const ran = run();
    expect(ran.status, ran.stdout + ran.stderr).toBe(0);
    expect(existsSync(marker)).toBe(false);
    expect(spawnSync("git", ["-C", app, "rev-parse", "--verify", "HEAD"]).status).not.toBe(0);
    const gitconfig = join(data, "home", ".gitconfig");
    expect(existsSync(gitconfig) ? readFileSync(gitconfig, "utf8") : "").not.toContain("safe");
  }, 60_000);
});
