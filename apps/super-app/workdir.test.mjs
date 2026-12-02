/**
 * `ensureTeammatesWorkdir` fills the operator-named path with a shallow clone,
 * or preserves an existing checkout, and never writes
 * TEAMMATES_WORKDIR itself. Git is not run inside the existing checkout and
 * does not receive the service environment.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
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
    assert.equal(resolveWorkdir({ TEAMMATES_WORKDIR: "/fsdev/flow-state-dev/" }), "/fsdev/flow-state-dev");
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

  it("clones a shallow checkout into a missing folder, leaving TEAMMATES_WORKDIR unchanged", async () => {
    const remote = originRepo();
    const parent = tmp();
    const workdir = join(parent, "flow-state-dev");
    const env = { TEAMMATES_WORKDIR: workdir, SUPER_APP_TEAMMATES_REPO: remote, PATH: process.env.PATH };
    const logs = [];
    const result = await ensureTeammatesWorkdir({ env, log: (line) => logs.push(line) });
    assert.equal(result.status, "cloned");
    assert.equal(result.workdir, workdir);
    assert.equal(env.TEAMMATES_WORKDIR, workdir);
    git(workdir, ["rev-parse", "--is-inside-work-tree"]);
    assert.equal(execFileSync("git", ["rev-parse", "--is-shallow-repository"], { cwd: workdir, encoding: "utf8" }).trim(), "true");
    assert.ok(logs.some((line) => line.includes(workdir)));
  });

  it("leaves an existing checkout, branches and worktrees untouched without running git", async () => {
    const workdir = originRepo();
    const linked = join(tmp(), "run");
    git(workdir, ["worktree", "add", "-b", "run-task", linked]);
    writeFileSync(join(linked, "task.txt"), "unpushed work\n");
    git(linked, ["add", "."]);
    git(linked, ["commit", "-m", "run progress"]);
    const metadata = join(workdir, ".git");
    const before = statSync(metadata);
    const head = readFileSync(join(metadata, "refs/heads/run-task"), "utf8");
    const config = readFileSync(join(metadata, "config"), "utf8");
    const calls = [];
    const logs = [];
    const result = await ensureTeammatesWorkdir({
      env: { TEAMMATES_WORKDIR: workdir },
      log: (line) => logs.push(line),
      run: async (args) => {
        calls.push(args);
        return { code: 0, stdout: "", stderr: "" };
      },
    });
    assert.equal(result.status, "existing");
    assert.deepEqual(calls, []);
    assert.equal(statSync(metadata).ino, before.ino);
    assert.equal(statSync(metadata).mtimeMs, before.mtimeMs);
    assert.equal(readFileSync(join(metadata, "refs/heads/run-task"), "utf8"), head);
    assert.equal(readFileSync(join(metadata, "config"), "utf8"), config);
    assert.ok(existsSync(join(metadata, "worktrees/run")));
    assert.equal(readFileSync(join(linked, "task.txt"), "utf8"), "unpushed work\n");
    assert.deepEqual(logs, [`Teammates workdir ${workdir} already has a checkout; leaving it as is`]);
  });

  it("clones directly into an existing empty folder without replacing it", async () => {
    const remote = originRepo();
    const workdir = tmp();
    const before = statSync(workdir);
    const result = await ensureTeammatesWorkdir({
      env: { TEAMMATES_WORKDIR: workdir, SUPER_APP_TEAMMATES_REPO: remote },
      run: async (args, opts) => {
        assert.equal(args.at(-1), workdir);
        assert.deepEqual(readdirSync(workdir), []);
        assert.ok(args.includes("--depth"));
        assert.ok(args.some((arg) => arg.startsWith("core.hooksPath=")));
        const child = spawnSync("git", args, { ...opts, encoding: "utf8" });
        return { code: child.status ?? 1, stdout: child.stdout ?? "", stderr: child.stderr ?? "" };
      },
    });
    assert.equal(result.status, "cloned");
    assert.ok(existsSync(join(workdir, ".git")));
    assert.equal(statSync(workdir).ino, before.ino);
  });

  it("clones into a missing path with a trailing slash", async () => {
    const remote = originRepo();
    const parent = tmp();
    const workdir = join(parent, "checkout");
    const env = { TEAMMATES_WORKDIR: `${workdir}/`, SUPER_APP_TEAMMATES_REPO: remote };
    const result = await ensureTeammatesWorkdir({ env });
    assert.equal(result.status, "cloned");
    assert.equal(result.workdir, workdir);
    assert.equal(env.TEAMMATES_WORKDIR, `${workdir}/`);
    assert.ok(existsSync(join(workdir, ".git")));
    assert.deepEqual(readdirSync(parent), ["checkout"]);
  });

  for (const throws of [false, true]) {
    it(`cleans a failed direct clone without removing the folder (${throws ? "throw" : "exit"})`, async () => {
      const workdir = tmp();
      const before = statSync(workdir);
      const result = await ensureTeammatesWorkdir({
        env: { TEAMMATES_WORKDIR: `${workdir}/` },
        run: async (args) => {
          assert.equal(args.at(-1), workdir);
          mkdirSync(join(workdir, ".git"));
          writeFileSync(join(workdir, ".git", "config"), "partial");
          writeFileSync(join(workdir, "partial.txt"), "partial");
          if (throws) throw new Error("clone interrupted");
          return { code: 1, stdout: "", stderr: "clone interrupted" };
        },
      });
      assert.equal(result.status, "error");
      assert.match(result.reason, /clone interrupted/);
      assert.deepEqual(readdirSync(workdir), []);
      assert.equal(statSync(workdir).ino, before.ino);
    });
  }

  for (const code of ["EXDEV", "EBUSY"]) {
    it(`falls back to a direct clone when rename fails with ${code}`, async (t) => {
      const remote = originRepo();
      const parent = tmp();
      const workdir = join(parent, "checkout");
      const destinations = [];
      const rename = t.mock.method(fs, "renameSync", () => {
        mkdirSync(workdir);
        throw Object.assign(new Error("mount boundary"), { code });
      });
      syncBuiltinESMExports();
      try {
        const result = await ensureTeammatesWorkdir({
          env: { TEAMMATES_WORKDIR: workdir, SUPER_APP_TEAMMATES_REPO: remote },
          run: async (args, opts) => {
            destinations.push(args.at(-1));
            const child = spawnSync("git", args, { ...opts, encoding: "utf8" });
            return { code: child.status ?? 1, stdout: child.stdout ?? "", stderr: child.stderr ?? "" };
          },
        });
        assert.equal(result.status, "cloned");
        assert.equal(destinations.length, 2);
        assert.ok(destinations[0].startsWith(`${workdir}.incoming-`));
        assert.equal(destinations[1], workdir);
        assert.ok(existsSync(join(workdir, ".git")));
        assert.deepEqual(readdirSync(parent), ["checkout"]);
      } finally {
        rename.mock.restore();
        syncBuiltinESMExports();
      }
    });
  }

  it("returns an error when the filesystem swap throws", async () => {
    const parent = tmp();
    const workdir = join(parent, "checkout");
    const result = await ensureTeammatesWorkdir({
      env: { TEAMMATES_WORKDIR: workdir },
      run: async (args) => {
        rmSync(args.at(-1), { recursive: true });
        return { code: 0, stdout: "", stderr: "" };
      },
    });
    assert.equal(result.status, "error");
    assert.match(result.reason, /ENOENT/);
    assert.deepEqual(readdirSync(parent), []);
  });

  it("does not execute the checkout's git config or pass service secrets into git", async () => {
    const remote = originRepo();
    const workdir = join(tmp(), "checkout");
    git(tmpdir(), ["clone", remote, workdir]);
    const leaked = join(tmp(), "leaked");
    const monitor = join(workdir, "fsmonitor.sh");
    writeFileSync(monitor, `#!/bin/sh\nenv > "${leaked}"\n`, { mode: 0o700 });
    git(workdir, ["config", "core.fsmonitor", monitor]);
    const result = await ensureTeammatesWorkdir({
      env: {
        TEAMMATES_WORKDIR: workdir,
        SUPER_APP_TEAMMATES_REPO: remote,
        SUPER_APP_PASSWORD: "secret-password",
        PATH: process.env.PATH,
      },
    });
    assert.equal(result.status, "existing");
    assert.equal(existsSync(leaked), false, "the checkout's core.fsmonitor must not have run");
  });

  it("reads GITHUB_TOKEN from the injected env, not only process.env, and does not copy service secrets", async () => {
    const calls = [];
    await ensureTeammatesWorkdir({
      env: {
        TEAMMATES_WORKDIR: join(tmp(), "missing"),
        SUPER_APP_TEAMMATES_REPO: "https://github.com/example/repo.git",
        GITHUB_TOKEN: "injected-token",
        SUPER_APP_PASSWORD: "secret-password",
        PATH: process.env.PATH,
      },
      run: async (args, opts) => {
        calls.push(opts.env);
        assert.ok(existsSync(join(opts.env.HOME, "askpass")));
        return { code: 1, stdout: "", stderr: "failed" };
      },
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].SUPER_APP_GIT_TOKEN, "injected-token");
    assert.equal(calls[0].SUPER_APP_PASSWORD, undefined);
  });

  it("says when git is missing from the runtime image", async () => {
    const warnings = [];
    const result = await ensureTeammatesWorkdir({
      env: { TEAMMATES_WORKDIR: join(tmp(), "missing") },
      run: async () => ({ code: 1, stdout: "", stderr: "spawn git ENOENT" }),
      warn: (line) => warnings.push(line),
    });
    assert.equal(result.status, "error");
    assert.match(result.reason, /runtime image has no git/);
    assert.match(result.reason, /railpack.json/);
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
