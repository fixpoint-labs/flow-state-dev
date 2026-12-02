/**
 * `ensureTeammatesWorkdir` fills the operator-named path with a clone, or
 * fetches an existing checkout, and never writes TEAMMATES_WORKDIR itself.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { DEFAULT_REPO, ensureTeammatesWorkdir, resolveWorkdir } from "./workdir.mjs";

const trash = [];
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), "super-app-workdir-"));
  trash.push(dir);
  return dir;
};
after(() => {
  for (const dir of trash) rmSync(dir, { recursive: true, force: true });
});

function git(cwd, args) {
  execFileSync("git", ["-c", "user.email=dev@example.com", "-c", "user.name=dev", ...args], { cwd, stdio: "pipe" });
}

function originRepo() {
  const dir = tmp();
  git(dir, ["init", "-b", "main"]);
  writeFileSync(join(dir, "README.md"), "ok\n");
  git(dir, ["add", "README.md"]);
  git(dir, ["commit", "-m", "init"]);
  return dir;
}

describe("resolveWorkdir", () => {
  it("returns the absolute path the operator set, and nothing when the variable is missing or blank", () => {
    assert.equal(resolveWorkdir({ TEAMMATES_WORKDIR: "/fsdev/flow-state-dev" }), "/fsdev/flow-state-dev");
    assert.equal(resolveWorkdir({ TEAMMATES_WORKDIR: "  /data/repo  " }), "/data/repo");
    assert.equal(resolveWorkdir({}), undefined);
    assert.equal(resolveWorkdir({ TEAMMATES_WORKDIR: "  " }), undefined);
  });
});

describe("ensureTeammatesWorkdir", () => {
  it("skips when TEAMMATES_WORKDIR is unset, and does not invent a path", async () => {
    const calls = [];
    const result = await ensureTeammatesWorkdir({
      env: {},
      run: async (args) => {
        calls.push(args);
        return { code: 0, stdout: "", stderr: "" };
      },
    });
    assert.equal(result.status, "skipped");
    assert.equal(calls.length, 0);
    assert.equal(result.workdir, undefined);
  });

  it("clones the named repo into a missing folder, leaving TEAMMATES_WORKDIR unchanged", async () => {
    const remote = originRepo();
    const parent = tmp();
    const workdir = join(parent, "flow-state-dev");
    const env = { TEAMMATES_WORKDIR: workdir, SUPER_APP_TEAMMATES_REPO: remote };
    const logs = [];
    const result = await ensureTeammatesWorkdir({ env, log: (line) => logs.push(line) });
    assert.equal(result.status, "cloned");
    assert.equal(result.workdir, workdir);
    assert.equal(env.TEAMMATES_WORKDIR, workdir);
    git(workdir, ["rev-parse", "--is-inside-work-tree"]);
    assert.ok(logs.some((line) => line.includes(workdir)));
  });

  it("fetches an existing checkout rather than cloning again", async () => {
    const remote = originRepo();
    const workdir = join(tmp(), "checkout");
    git(tmpdir(), ["clone", remote, workdir]);
    writeFileSync(join(remote, "more.md"), "two\n");
    git(remote, ["add", "more.md"]);
    git(remote, ["commit", "-m", "second"]);
    const result = await ensureTeammatesWorkdir({
      env: { TEAMMATES_WORKDIR: workdir, SUPER_APP_TEAMMATES_REPO: remote },
    });
    assert.equal(result.status, "fetched");
    const count = execFileSync("git", ["rev-list", "--count", "origin/main"], { cwd: workdir, encoding: "utf8" }).trim();
    assert.equal(count, "2");
  });

  it("leaves a non-empty folder that is not a checkout alone", async () => {
    const workdir = tmp();
    writeFileSync(join(workdir, "keep.txt"), "stay\n");
    const warnings = [];
    const result = await ensureTeammatesWorkdir({
      env: { TEAMMATES_WORKDIR: workdir },
      run: async () => {
        throw new Error("must not run git");
      },
      warn: (line) => warnings.push(line),
    });
    assert.equal(result.status, "error");
    assert.match(result.reason, /already has files and is not a git checkout/);
    assert.equal(warnings.length, 1);
  });

  it("refuses a relative path", async () => {
    const result = await ensureTeammatesWorkdir({ env: { TEAMMATES_WORKDIR: "relative/repo" }, warn: () => {} });
    assert.equal(result.status, "error");
    assert.match(result.reason, /absolute path/);
  });

  it("defaults the remote to this repository", () => {
    assert.equal(DEFAULT_REPO, "https://github.com/fixpoint-labs/flow-state-dev.git");
  });
});
