// FIX-3177: epic FIX-3165 D6, as amended.
/**
 * What a run's own history changes under a folder, read with no history
 * simplification: the settlement check that keeps a run's question, its
 * replies and the repository's settings out of a branch reads this. Each case
 * is one a cleverer read missed.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { pathsCommittedUnder } from "../src/run-commits";
import { tempDir } from "./git-fixtures";

const DIR = ".flow-state";

function repository() {
  const cwd = tempDir("paths-committed");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  git("init", "-q", "-b", "main");
  const commit = (path: string, text: string | null, message: string) => {
    if (text === null) git("rm", "-q", "--", path);
    else {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), text);
      git("add", "-f", "--", path);
    }
    git("commit", "-q", "--allow-empty", "-m", message);
    return git("rev-parse", "HEAD");
  };
  const cut = commit("README.md", "base\n", "base");
  return { cwd, git, commit, cut };
}

describe("pathsCommittedUnder", () => {
  it("names a file the run added in one commit and deleted in the next", async () => {
    const { cwd, git, commit, cut } = repository();
    git("checkout", "-q", "-b", "run");
    commit(".flow-state/data/harness-manager/ask/1-1.md", "q\n", "ask");
    const head = commit(".flow-state/data/harness-manager/ask/1-1.md", null, "tidy");
    expect(await pathsCommittedUnder(cwd, head, [cut], DIR)).toEqual([".flow-state/data/harness-manager/ask/1-1.md"]);
  });

  it("doesn't count a change the base made, merged or not", async () => {
    const { cwd, git, commit, cut } = repository();
    git("checkout", "-q", "-b", "run");
    const runOnly = commit("src.txt", "x\n", "source");
    git("checkout", "-q", "main");
    const tip = commit(".flow-state/settings.json", "{}\n", "base settings");
    expect(await pathsCommittedUnder(cwd, runOnly, [cut, tip], DIR)).toEqual([]);
    git("checkout", "-q", "run");
    git("merge", "-q", "--no-edit", "main");
    expect(await pathsCommittedUnder(cwd, git("rev-parse", "HEAD"), [cut, tip], DIR)).toEqual([]);
  });

  it("names a question on a side branch the run merged while keeping its own tree", async () => {
    const { cwd, git, commit, cut } = repository();
    git("checkout", "-q", "-b", "run");
    commit("src.txt", "x\n", "source");
    git("checkout", "-q", "-b", "side");
    commit(".flow-state/data/harness-manager/ask/1-1.md", "q\n", "ask");
    git("checkout", "-q", "run");
    git("merge", "-q", "-s", "ours", "--no-edit", "side");
    expect(await pathsCommittedUnder(cwd, git("rev-parse", "HEAD"), [cut], DIR)).toEqual([".flow-state/data/harness-manager/ask/1-1.md"]);
  });

  it("names the base's settings a merge resolved away", async () => {
    const { cwd, git, commit, cut } = repository();
    git("checkout", "-q", "-b", "run");
    commit("src.txt", "x\n", "source");
    git("checkout", "-q", "main");
    const tip = commit(".flow-state/settings.json", "{}\n", "base settings");
    git("checkout", "-q", "run");
    git("merge", "-q", "--no-commit", "--no-ff", "main");
    git("rm", "-q", "-f", "--", ".flow-state/settings.json");
    git("commit", "-q", "--no-edit");
    expect(await pathsCommittedUnder(cwd, git("rev-parse", "HEAD"), [cut, tip], DIR)).toEqual([".flow-state/settings.json"]);
  });

  it("reads a run cut from a branch of its own that merged a base on another line as the pull request would", async () => {
    // A cut on a local-only preview branch, and the remote's tip it merged: neither contains the other.
    const { cwd, git, commit } = repository();
    git("checkout", "-q", "-b", "preview");
    const cut = commit("preview.txt", "p\n", "preview's own");
    git("checkout", "-q", "main");
    const tip = commit(".flow-state/settings.json", "{}\n", "base settings");
    git("checkout", "-q", "-b", "run", cut);
    commit("src.txt", "x\n", "source");
    git("merge", "-q", "--no-edit", "main");
    expect(await pathsCommittedUnder(cwd, git("rev-parse", "HEAD"), [cut, tip], DIR)).toEqual([]);
    commit(".flow-state/settings.json", "{\"run\":1}\n", "the run's own settings");
    expect(await pathsCommittedUnder(cwd, git("rev-parse", "HEAD"), [cut, tip], DIR)).toEqual([".flow-state/settings.json"]);
  });
});
