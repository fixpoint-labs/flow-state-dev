/**
 * The Docker image's entrypoint makes its folder on the first start, and touches no repository it
 * didn't make: a `/data/app` that already holds a `.git` gets no commit (so none of its hooks run)
 * and no `safe.directory` entry, and every git it runs ignores hooks and fsmonitor.
 *
 * Run with `/data` pointed at a temp folder and a stand-in `teammates` on PATH.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const ENTRYPOINT = fileURLToPath(new URL("../../deploy/docker-entrypoint.sh", import.meta.url));
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** The entrypoint over `<root>/data`, with a stand-in `teammates` that makes the folder's settings on `init`. */
function entrypoint(root: string) {
  const data = join(root, "data");
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(
    join(bin, "teammates"),
    `#!/bin/sh\ncase "$1" in\n  init) mkdir -p "$2/.flow-state" && echo '{}' > "$2/.flow-state/settings.json" ;;\n  hash-password) cat >/dev/null; echo scrypt:stand-in ;;\n  serve) exit 0 ;;\nesac\n`,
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
  it("makes a fresh folder a repository whose first commit holds its settings", () => {
    const { data, run } = entrypoint(temp());
    const ran = run();
    expect(ran.status, ran.stdout + ran.stderr).toBe(0);
    expect(execFileSync("git", ["-C", join(data, "app"), "log", "--format=%s", "--name-only"], { encoding: "utf8" })).toContain(".flow-state/settings.json");
  });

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
  });
});
