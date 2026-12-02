/**
 * `hostGit`, the one way the host runs its own git locally: whatever the
 * repository's config or hooks directory names, no program of theirs runs. A
 * run can write both. Lint keeps every local `run("git", …)` going through here.
 */
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { hostGit } from "../src/host-git";
import { git, tempDir } from "./git-fixtures";

it("runs no planted hook and no planted fsmonitor program", async () => {
  const repo = tempDir("host-git");
  git(repo, "init", "-q");
  const markers = tempDir("marker");
  const hookRan = join(markers, "hook-ran");
  const fsmonitorRan = join(markers, "fsmonitor-ran");
  git(repo, "config", "core.fsmonitor", `sh -c 'touch ${fsmonitorRan}'`);
  writeFileSync(join(repo, ".git", "hooks", "pre-commit"), `#!/bin/sh\ntouch ${hookRan}\n`, { mode: 0o755 });
  writeFileSync(join(repo, "file.txt"), "x\n");

  await hostGit(["status", "--porcelain"], { cwd: repo, timeoutMs: 10_000 });
  await hostGit(["add", "file.txt"], { cwd: repo, timeoutMs: 10_000 });
  await hostGit(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "x"], { cwd: repo, timeoutMs: 10_000 });

  expect(git(repo, "log", "--format=%s")).toBe("x");
  expect(existsSync(hookRan), "a planted hook ran").toBe(false);
  expect(existsSync(fsmonitorRan), "a planted fsmonitor program ran").toBe(false);
});
