/**
 * A GitHub stand-in for goal checks that land a run's work as a pull request
 * (an accept's **Open a PR**), with no network and no account.
 *
 * - {@link REMOTE} is a GitHub-shaped `origin`, so a host's `landWays`
 *   offers `pull-request` and pins it at start.
 * - `bin/ssh`, first on the server's `PATH`, takes a push or fetch to that
 *   remote to a bare repository under the scratch folder, so the push a
 *   landing makes succeeds.
 * - `bin/gh` answers `gh pr list` and `gh pr create` (the landing), the
 *   branch listing a run's end makes, and one pull request's state, from a
 *   state file {@link githubStub}'s `set` writes, logging every call.
 *
 * A host starts git and gh with a filtered environment, so each stub's own
 * settings are written into the program on `PATH`, not the environment.
 *
 * ```ts
 * const github = githubStub(scratch);
 * const repo = github.checkout(join(scratch, "repo"), { "NOTES.md": "# Notes\n" });
 * const host = await start({ env: github.env, workdir: repo });
 * // … accept with Open a PR, then:
 * github.set(7, "merged");
 * ```
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The `origin` every stubbed checkout names: `acme/app` on github.com, over ssh. */
export const REMOTE = "git@github.com:acme/app.git";

/** The link the stub gives pull request `n`. */
export const stubPullRequestUrl = (n: number): string => `https://github.com/acme/app/pull/${n}`;

/** One pull request as the stub holds it. */
export interface StubPullRequest {
  /** The branch it was opened from (`gh pr create --head`). */
  branch?: string;
  /** The branch it asks to merge into (`gh pr create --base`). Absent: `main`. */
  base?: string;
  /** Text the run's branch or checkout path contains, for a pull request the run itself opened. */
  match?: string;
  state: "open" | "merged" | "closed";
  title?: string | null;
  /** The login that opened it. */
  author?: string;
}

const BIN = fileURLToPath(new URL("./github-stub/bin", import.meta.url));

/** The GitHub stand-in under `scratch`: its environment for the server, a checkout maker, and its state. */
export function githubStub(scratch: string) {
  const stateFile = join(scratch, "gh-state.json");
  const ghLog = join(scratch, "gh-calls.log");
  const sshLog = join(scratch, "ssh-calls.log");
  const sshRoot = join(scratch, "github");
  const bare = join(sshRoot, "acme", "app.git");
  mkdirSync(join(sshRoot, "acme"), { recursive: true });
  if (!existsSync(bare)) execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  writeFileSync(ghLog, "");
  writeFileSync(sshLog, "");
  writeFileSync(stateFile, JSON.stringify({ prs: {} }));

  const bin = join(scratch, "github-stub-bin");
  mkdirSync(bin, { recursive: true });
  const quoted = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
  const program = (name: "ssh" | "gh", settings: Record<string, string>) =>
    writeFileSync(join(bin, name), `#!/bin/sh\n${Object.entries(settings).map(([key, value]) => `${key}=${quoted(value)} `).join("")}exec ${quoted(join(BIN, name))} "$@"\n`, { mode: 0o755 });
  program("ssh", { GOAL_SSH_ROOT: sshRoot, GOAL_SSH_LOG: sshLog });
  program("gh", { GOAL_GH_STATE: stateFile, GOAL_GH_LOG: ghLog, GOAL_GH_REMOTE: bare });

  const read = (): { prs: Record<string, StubPullRequest>; next?: number; fail?: boolean; login?: string } => JSON.parse(readFileSync(stateFile, "utf8"));
  const write = (state: ReturnType<typeof read>) => writeFileSync(stateFile, JSON.stringify(state));
  const lines = (file: string) =>
    readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as { args: string[]; code: number });

  return {
    /** The server's environment: the stubs first on `PATH`. */
    env: {
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      // No `url.*.insteadOf` from the environment (a sandbox may rewrite github.com to https): the push must reach the stub ssh.
      GIT_CONFIG_COUNT: "0",
    } as Record<string, string>,
    /** The bare repository `REMOTE` reaches. */
    bare,
    /** `branch`'s tip on the remote, or `""` when the remote has no such branch. */
    remoteTip(branch: string): string {
      try {
        return execFileSync("git", ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], { cwd: bare, encoding: "utf8" }).trim();
      } catch {
        return "";
      }
    },
    /**
     * A git checkout at `dir` on `main`, one commit of `files` (and a
     * `.gitignore` of `.flow-state/data/`), its `origin` {@link REMOTE}, `main` pushed
     * there and tracked, so a run's branch has a base on the remote.
     */
    checkout(dir: string, files: Record<string, string> = {}): string {
      mkdirSync(dir, { recursive: true });
      const git = (...args: string[]) =>
        execFileSync("git", ["-c", "user.email=goal@example.com", "-c", "user.name=goal", ...args], { cwd: dir, stdio: "pipe" });
      git("init", "-q", "-b", "main");
      writeFileSync(join(dir, ".gitignore"), ".flow-state/data/\n");
      for (const [name, text] of Object.entries({ "README.md": "# App\n", ...files })) writeFileSync(join(dir, name), text);
      git("add", ".");
      git("commit", "-q", "-m", "start");
      git("remote", "add", "origin", REMOTE);
      // Straight to the bare repository: the stub ssh is only on the server's PATH.
      git("push", "-q", bare, "main:main");
      git("fetch", "-q", bare, "+refs/heads/main:refs/remotes/origin/main");
      git("branch", "-q", "--set-upstream-to=origin/main", "main");
      return dir;
    },
    /** Pull request `n` as the stub has it, or `undefined`. */
    pullRequest: (n: number): StubPullRequest | undefined => read().prs[n],
    /** Every pull request the stub holds, by number. */
    pullRequests: () => read().prs,
    /** Hold pull request `n` as already open, from a branch cut from `main` on the remote. */
    open(n: number, pr: { branch: string; author: string }) {
      execFileSync("git", ["branch", "-q", pr.branch, "main"], { cwd: bare });
      const now = read();
      now.prs[n] = { ...pr, state: "open" };
      write(now);
    },
    /** The login `gh` is signed in as; until it is set, `gh` can't say. */
    signIn(login: string) {
      write({ ...read(), login });
    },
    /** Set pull request `n`'s state, as GitHub would after a merge or a close. */
    set(n: number, state: StubPullRequest["state"]) {
      const now = read();
      const pr = now.prs[n];
      if (pr === undefined) throw new Error(`the stub holds no pull request ${n}`);
      now.prs[n] = { ...pr, state };
      write(now);
    },
    /** While on, every read of one pull request fails, as gh does signed out. */
    failReads(on: boolean) {
      write({ ...read(), fail: on });
    },
    /** Every `gh` call, in order. */
    ghCalls: () => lines(ghLog),
    /** Every `ssh` call, in order. */
    sshCalls: () => lines(sshLog),
  };
}
