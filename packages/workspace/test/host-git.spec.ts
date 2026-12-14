/**
 * `hostGit`, the one way the host runs its own git locally: whatever the
 * repository's config or hooks directory names, no program of theirs runs. A
 * run can write both. Lint keeps every local `run("git", …)` going through here.
 */
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { authorEnv, hostGit } from "../src/host-git";
import type { Git } from "../src/land";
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

/** A `Git` whose `git config <key>` answers from `config`, failing as git does (exit 1) for a key it lacks. */
const configGit = (config: Record<string, string>): Git => async (_cwd, args) => {
  const value = args[0] === "config" ? config[args[1] ?? ""] : undefined;
  if (value === undefined) throw Object.assign(new Error(`git ${args.join(" ")} failed`), { code: 1 });
  return value;
};

const HOST_AUTHOR_ENV = {
  GIT_AUTHOR_NAME: "fsdev host",
  GIT_AUTHOR_EMAIL: "host@fsdev.invalid",
  GIT_COMMITTER_NAME: "fsdev host",
  GIT_COMMITTER_EMAIL: "host@fsdev.invalid",
};

it("authorEnv leaves the commit to the host's identity only when its git names both user.name and user.email", async () => {
  expect(await authorEnv(configGit({ "user.name": "Ada", "user.email": "ada@example.com" }), "/repo")).toEqual({});
  // An email alone would leave git to make up a name, or fail on an empty one.
  expect(await authorEnv(configGit({ "user.email": "ada@example.com" }), "/repo")).toEqual(HOST_AUTHOR_ENV);
  expect(await authorEnv(configGit({ "user.name": "Ada" }), "/repo")).toEqual(HOST_AUTHOR_ENV);
  expect(await authorEnv(configGit({}), "/repo")).toEqual(HOST_AUTHOR_ENV);
});

it("authorEnv fails when git can't read its config, rather than reading that as no identity", async () => {
  const broken: Git = async () => {
    throw Object.assign(new Error("fatal: bad config line 1"), { code: 128 });
  };
  await expect(authorEnv(broken, "/repo")).rejects.toThrow(/bad config/);
});
