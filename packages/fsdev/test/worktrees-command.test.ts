/**
 * `fsdev worktrees`: a person at a terminal sees the worktrees a host on a
 * root made, and removes one through the host's one removal path, which
 * refuses to lose work. Real git; the host is built as Testbed builds it,
 * a repository on this machine listed, so the command finds it from the pins
 * that host kept in the root.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { executeWorktreesCommand } from "../src/commands/worktrees";
import { EXIT_EXECUTION_ERROR, EXIT_INVALID_ARGS, EXIT_SUCCESS } from "../src/exit-codes";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { cwd, encoding: "utf8" }).trim();

let root: string;
let repo: string;
let out: string[];
let err: string[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "fsdev-worktrees-root-"));
  repo = mkdtempSync(join(tmpdir(), "fsdev-worktrees-repo-"));
  git(repo, "init", "-q", "-b", "main");
  git(repo, "commit", "-q", "--allow-empty", "-m", "first");
  out = [];
  err = [];
  vi.spyOn(console, "log").mockImplementation((line: unknown) => void out.push(String(line)));
  vi.spyOn(console, "error").mockImplementation((line: unknown) => void err.push(String(line)));
});

afterEach(() => vi.restoreAllMocks());

async function session(run = "s-1") {
  const host = localWorkspaceHost({
    root,
    remotes: { allow: [] },
    localRepositories: [repo],
    source: () => ({ kind: "refused", reason: "unused", message: "unused" }),
  });
  return await host.provision({ kind: "repo", repo }, { place: ["kind", run], branch: `sessions/${run}` });
}

describe("fsdev worktrees", () => {
  it("lists what a host on the root made, finding the repository from the root alone", async () => {
    const place = await session();
    writeFileSync(join(place.cwd, "notes.txt"), "unsaved");

    expect(await executeWorktreesCommand(root, {})).toBe(EXIT_SUCCESS);

    expect(out.join("\n")).toContain(`dirty  sessions/s-1  ${place.cwd}`);
  });

  it("refuses to remove a worktree with uncommitted work, and leaves it", async () => {
    const place = await session();
    writeFileSync(join(place.cwd, "notes.txt"), "unsaved");

    expect(await executeWorktreesCommand(root, { remove: place.cwd })).toBe(EXIT_EXECUTION_ERROR);

    expect(err.join("\n")).toContain("Refused (uncommitted-work)");
    expect(existsSync(join(place.cwd, "notes.txt"))).toBe(true);
  });

  it("removes a clean one and, asked, its branch", async () => {
    const place = await session();

    expect(await executeWorktreesCommand(root, { remove: place.cwd, deleteBranch: true })).toBe(EXIT_SUCCESS);

    expect(existsSync(place.cwd)).toBe(false);
    expect(git(repo, "branch", "--list", "sessions/s-1")).toBe("");
    out.length = 0;
    await executeWorktreesCommand(root, {});
    expect(out.join("\n")).toBe("No worktrees.");
  });

  describe("--serve and --stop", () => {
    const SERVER = `require("node:http").createServer((q, s) => s.end("up")).listen(Number(process.env.PORT), "127.0.0.1")`;
    /** A host on the root that declares a dev server, as an app does. */
    async function declared() {
      const host = localWorkspaceHost({
        root,
        remotes: { allow: [] },
        localRepositories: [repo],
        source: () => ({ kind: "refused", reason: "unused", message: "unused" }),
        processes: { dev: { command: [process.execPath, "-e", SERVER], port: true } },
      });
      return await host.provision({ kind: "repo", repo }, { place: ["kind", "s-1"], branch: "sessions/s-1" });
    }
    const answers = async (port: number) => {
      for (let i = 0; i < 100; i++) {
        const text = await fetch(`http://127.0.0.1:${port}/`).then((r) => r.text(), () => null);
        if (text !== null) return text;
        await new Promise((done) => setTimeout(done, 50));
      }
      return null;
    };

    it("starts the process a host on the root declared, lists it with its port and log, and stops it", async () => {
      const place = await declared();

      expect(await executeWorktreesCommand(root, { serve: place.cwd, name: "dev" })).toBe(EXIT_SUCCESS);
      const port = Number(/port (\d+)/.exec(out.join("\n"))?.[1]);
      expect(await answers(port)).toBe("up");

      out.length = 0;
      expect(await executeWorktreesCommand(root, {})).toBe(EXIT_SUCCESS);
      expect(out.join("\n")).toMatch(new RegExp(`  dev  port ${port}  log \\S+\\.log`));

      expect(await executeWorktreesCommand(root, { stop: place.cwd, name: "dev" })).toBe(EXIT_SUCCESS);
      expect(await fetch(`http://127.0.0.1:${port}/`).then(() => "answered", () => null)).toBeNull();
    });

    it("refuses a name no host on the root declared", async () => {
      const place = await session();

      expect(await executeWorktreesCommand(root, { serve: place.cwd, name: "dev" })).toBe(EXIT_EXECUTION_ERROR);
      expect(err.join("\n")).toContain("Refused (undeclared-process)");
    });

    it("wants a --name with --serve and --stop", async () => {
      const place = await session();

      expect(await executeWorktreesCommand(root, { serve: place.cwd })).toBe(EXIT_INVALID_ARGS);
    });
  });

  describe("--remove-merged", () => {
    /** A session whose branch has a commit, merged into main by a merge commit, as `origin/main` then says. */
    async function mergedSession(run: string) {
      const place = await session(run);
      writeFileSync(join(place.cwd, `${run}.txt`), run);
      git(place.cwd, "add", ".");
      git(place.cwd, "commit", "-q", "-m", run);
      git(repo, "merge", "-q", "--no-ff", "-m", `Merge ${run}`, `sessions/${run}`);
      git(repo, "update-ref", "refs/remotes/origin/main", "main");
      return place;
    }

    /** A `gh` that names `main` as GitHub's default-branch tip, and answers the pull-request listing with `pulls` (a shell line). */
    function stubGh(pulls: string): string {
      const gh = join(mkdtempSync(join(tmpdir(), "fsdev-gh-")), "gh");
      writeFileSync(
        gh,
        `#!/bin/sh\ncase "$*" in\n  *commits/HEAD*) printf '{"sha":"%s"}' "$(git -C '${repo}' rev-parse main)" ;;\n  *) ${pulls} ;;\nesac\n`,
      );
      chmodSync(gh, 0o755);
      return gh;
    }

    beforeEach(() => {
      // `.invalid` never resolves, so nothing here reaches the network.
      git(repo, "remote", "add", "origin", "https://github.invalid/acme/widgets.git");
      git(repo, "update-ref", "refs/remotes/origin/main", "main");
    });

    it("removes a merged worktree, keeps its branch and a fresh one, and names why", async () => {
      const merged = await mergedSession("s-1");
      const fresh = await session("s-2");
      const gh = stubGh("echo '[]'");

      expect(await executeWorktreesCommand(root, { removeMerged: true, gh })).toBe(EXIT_SUCCESS);

      expect(existsSync(merged.cwd)).toBe(false);
      expect(git(repo, "branch", "--list", "sessions/s-1")).not.toBe("");
      expect(existsSync(fresh.cwd)).toBe(true);
      const printed = out.join("\n");
      expect(printed).toMatch(new RegExp(`^removed +sessions/s-1  merged by [0-9a-f]{12}  ${merged.cwd}$`, "m"));
      expect(printed).toContain(`kept         sessions/s-2  no commit of its own since it was cut at`);
      expect(printed).toContain(
        `against github.invalid/acme/widgets's default branch at ${git(repo, "rev-parse", "main").slice(0, 12)} and GitHub github.invalid/acme/widgets.`,
      );
    });

    it("keeps a merged worktree that holds a mockup git ignores, and takes one holding only what something makes again", async () => {
      appendFileSync(join(repo, ".git", "info", "exclude"), "/ideas\nnode_modules\n/.flow-state/data\n");
      const mockup = await mergedSession("s-1");
      mkdirSync(join(mockup.cwd, "ideas"), { recursive: true });
      writeFileSync(join(mockup.cwd, "ideas", "home.html"), "<h1>idea</h1>");
      const built = await mergedSession("s-2");
      mkdirSync(join(built.cwd, "node_modules", "x"), { recursive: true });
      writeFileSync(join(built.cwd, "node_modules", "x", "i.js"), "1");
      // A run's own files, which the host reads while it runs and nobody reads after.
      mkdirSync(join(built.cwd, ".flow-state", "data", "harness-manager"), { recursive: true });
      writeFileSync(join(built.cwd, ".flow-state", "data", "harness-manager", "ask.json"), "{}");
      const gh = stubGh("echo '[]'");

      expect(await executeWorktreesCommand(root, { removeMerged: true, gh })).toBe(EXIT_SUCCESS);

      expect(readFileSync(join(mockup.cwd, "ideas", "home.html"), "utf8")).toBe("<h1>idea</h1>");
      expect(existsSync(built.cwd)).toBe(false);
      expect(out.join("\n")).toContain("it holds files git ignores that nothing rebuilds: ideas/");
    });

    it("removes nothing on a dry run, and says how many GitHub could not be read for", async () => {
      const merged = await mergedSession("s-1");
      const squashed = await session("s-2");
      writeFileSync(join(squashed.cwd, "s.txt"), "s");
      git(squashed.cwd, "add", ".");
      git(squashed.cwd, "commit", "-q", "-m", "s");
      const gh = stubGh("echo 'offline' >&2; exit 1");

      expect(await executeWorktreesCommand(root, { removeMerged: true, dryRun: true, gh })).toBe(EXIT_SUCCESS);

      expect(existsSync(merged.cwd) && existsSync(squashed.cwd)).toBe(true);
      expect(out.join("\n")).toContain("would remove sessions/s-1");
      expect(out.join("\n")).toContain("1 kept worktree could not be read on GitHub.");
    });

    it("refuses to mix with --remove, --delete-branch or --force, and --dry-run alone", async () => {
      expect(await executeWorktreesCommand(root, { removeMerged: true, deleteBranch: true })).toBe(EXIT_INVALID_ARGS);
      expect(await executeWorktreesCommand(root, { dryRun: true })).toBe(EXIT_INVALID_ARGS);
    });
  });
});

