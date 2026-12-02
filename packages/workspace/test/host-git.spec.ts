/**
 * `hostGit`, the one way the host runs its own git: whatever the repository's
 * config or hooks directory names, no program of theirs runs. A run can write
 * both, and every local git call the host makes goes through here.
 */
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { hostGit } from "../src/worktree";
import { git, tempDir } from "./git-fixtures";

it("runs no planted hook and no planted fsmonitor program", async () => {
  const repo = tempDir("host-git");
  git(repo, "init", "-q");
  const marker = join(tempDir("marker"), "ran");
  git(repo, "config", "core.fsmonitor", `sh -c 'touch ${marker}'`);
  writeFileSync(join(repo, ".git", "hooks", "pre-commit"), `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 });
  writeFileSync(join(repo, "file.txt"), "x\n");

  await hostGit(["status", "--porcelain"], { cwd: repo, timeoutMs: 10_000 });
  await hostGit(["add", "file.txt"], { cwd: repo, timeoutMs: 10_000 });
  await hostGit(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "x"], { cwd: repo, timeoutMs: 10_000 });

  expect(git(repo, "log", "--format=%s")).toBe("x");
  expect(existsSync(marker)).toBe(false);
});
