// FIX-3177: epic FIX-3165 D6, as amended.
/**
 * A run's branch settles only when none of its own commits touches
 * `.flow-state/`, read once every completion command has run, each commit on
 * its own, and never counting a change the base made. On the manager's own
 * path, a real checkout and a scripted harness.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { WorkspaceHost } from "@flow-state-dev/workspace";
import { afterAll, describe, expect, it } from "vitest";
import { ASK_MARKER_DIR } from "../src/ask";
import { CONVERSATIONS, claimHost, cleanUpHosts } from "./claim-host";

afterAll(cleanUpHosts);

const gitIn = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.email=run@example.test", "-c", "user.name=Run", ...args], { cwd, stdio: "pipe", encoding: "utf8" });

/** Commit `path` with `text` in `cwd`, forced past any ignore rule, as a run that rewrote them would. */
function commitFile(cwd: string, path: string, text: string, message: string): void {
  mkdirSync(dirname(join(cwd, path)), { recursive: true });
  writeFileSync(join(cwd, path), text);
  gitIn(cwd, "add", "-f", "--", path);
  gitIn(cwd, "commit", "-q", "-m", message);
}

/** The run's row once its one attempt ended. */
async function settle(lab: ReturnType<typeof claimHost>) {
  await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-a", id: "t1", goal: "make the change", input: {} });
  await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
  return (await lab.row(CONVERSATIONS, "t1", "conv-a")) as { status: string; feedback?: string };
}

const question = `${ASK_MARKER_DIR.split(/[\\/]/).join("/")}/1-1.md`;

describe("the .flow-state/ settlement check", () => {
  it("refuses a commit adding .flow-state/ that a completion command made after the run", async () => {
    // A completion check may run the project's commands in the checkout; what they commit is the branch's too.
    const lab = claimHost({
      mode: "claim",
      script: [{ commits: 1 }],
      isDone: ({ workspacePath }) => {
        commitFile(workspacePath, ".flow-state/settings.json", "{}\n", "a check wrote settings");
        return true;
      },
    });
    const task = await settle(lab);
    expect(task.status).not.toBe("done");
    expect(task.feedback).toContain("changes .flow-state/ (.flow-state/settings.json)");
  }, 60_000);

  it("refuses a run that added its question in one commit and deleted it in the next", async () => {
    // The file is gone at the tip and still in the branch's history, which is what lands.
    const lab = claimHost({
      mode: "claim",
      script: [{ during: async () => {
        const cwd = lab.seen.at(-1)!.cwd;
        commitFile(cwd, question, "Which one?\n", "ask");
        gitIn(cwd, "rm", "-q", "--", question);
        gitIn(cwd, "commit", "-q", "-m", "tidy up");
      } }],
    });
    const task = await settle(lab);
    expect(task.status).not.toBe("done");
    expect(task.feedback).toContain(question);
  }, 60_000);

  it("refuses a question committed on a side branch the run merged while keeping its own tree", async () => {
    // A merge that matches one parent hides the other from a path-limited walk; its commits still land.
    const lab = claimHost({
      mode: "claim",
      script: [{ commits: 1, during: async () => {
        const cwd = lab.seen.at(-1)!.cwd;
        const run = gitIn(cwd, "rev-parse", "--abbrev-ref", "HEAD").trim();
        gitIn(cwd, "checkout", "-q", "-b", "side");
        commitFile(cwd, question, "Which one?\n", "ask on a side branch");
        gitIn(cwd, "checkout", "-q", run);
        gitIn(cwd, "merge", "-q", "-s", "ours", "--no-edit", "side");
      } }],
    });
    const task = await settle(lab);
    expect(task.status).not.toBe("done");
    expect(task.feedback).toContain(question);
  }, 60_000);

  it("refuses a run that merged the moved-on base but resolved its new settings away", async () => {
    // What lands deletes the base's settings: the merge's own resolution, which no commit of the run's names.
    const lab = claimHost({
      mode: "claim",
      upstream: true,
      script: [{ commits: 1, during: async () => {
        const cwd = lab.seen.at(-1)!.cwd;
        pushToBase(lab.upstream, ".flow-state/settings.json", "{\"a\":1}\n");
        gitIn(cwd, "fetch", "-q", lab.upstream, "main");
        gitIn(cwd, "merge", "-q", "--no-commit", "--no-ff", "FETCH_HEAD");
        gitIn(cwd, "rm", "-q", "--", ".flow-state/settings.json");
        gitIn(cwd, "commit", "-q", "--no-edit");
      } }],
    });
    const task = await settle(lab);
    expect(task.status).not.toBe("done");
    expect(task.feedback).toContain(".flow-state/settings.json");
  }, 60_000);

  it("settles a run that merged a base settings change mid-run, after which the base moved on again", async () => {
    // T1 brought the settings in; T2 came later and was never merged. Neither is the run's change.
    const lab = claimHost({
      mode: "claim",
      upstream: true,
      script: [{ commits: 1, during: async () => {
        const cwd = lab.seen.at(-1)!.cwd;
        pushToBase(lab.upstream, ".flow-state/settings.json", "{\"a\":1}\n");
        gitIn(cwd, "fetch", "-q", lab.upstream, "main");
        gitIn(cwd, "merge", "-q", "--no-edit", "FETCH_HEAD");
        pushToBase(lab.upstream, "later.txt", "later\n");
      } }],
    });
    const task = await settle(lab);
    expect(task.feedback).toBeUndefined();
    expect(task.status).toBe("done");
  }, 60_000);

  it("settles a run that touched only source while the base moved on with a .flow-state/ change it never merged", async () => {
    // The base's settings change is not the run's: the run's own commits are what is read.
    const lab = claimHost({
      mode: "claim",
      upstream: true,
      script: [{ commits: 1, during: async () => pushToBase(lab.upstream, ".flow-state/settings.json", "{\"a\":1}\n") }],
    });
    const task = await settle(lab);
    expect(task.feedback).toBeUndefined();
    expect(task.status).toBe("done");
  }, 60_000);

  it("says which branch a refused run's finished work is on", async () => {
    const lab = claimHost({
      mode: "claim",
      script: [{ commits: 1, during: async () => commitFile(lab.seen.at(-1)!.cwd, ".flow-state/settings.json", "{}\n", "settings") }],
    });
    const task = await settle(lab);
    const cwd = lab.seen.at(-1)!.cwd;
    expect(task.feedback).toContain(`its work is on branch ${gitIn(cwd, "branch", "--show-current").trim()}, in ${cwd}`);
  }, 60_000);

  // Either way the branch is made and the run's record never got its base, so only the branch itself says where it was cut.
  it.each([
    {
      name: "the first worktree add failed after cutting the branch",
      firstProvision: async (host: WorkspaceHost, args: Parameters<WorkspaceHost["provision"]>) => {
        const source = args[0] as { repo: string };
        // Git makes the branch first, then its folder for the worktree, which a file here refuses.
        const blocker = join(source.repo, ".git", "worktrees");
        writeFileSync(blocker, "");
        try {
          return await host.provision(...args);
        } finally {
          rmSync(blocker);
        }
      },
      because: "could not make the checkout at",
    },
    {
      name: "the first attempt died after its worktree was made",
      firstProvision: async (host: WorkspaceHost, args: Parameters<WorkspaceHost["provision"]>) => {
        await host.provision(...args);
        throw new Error("the host went away");
      },
      because: "the host went away",
    },
  ])("settles a retry's work when $name", async ({ firstProvision, because }) => {
    let provisions = 0;
    const lab = claimHost({
      mode: "claim",
      script: [{ commits: 1 }],
      workspace: (host) => ({ ...host, provision: (...args) => ((provisions += 1) === 1 ? firstProvision(host, args) : host.provision(...args)) }),
    });
    const first = await settle(lab);
    expect(first.feedback).toContain(because);
    expect(lab.seen).toHaveLength(0);

    await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    const retried = (await lab.row(CONVERSATIONS, "t1", "conv-a")) as { status: string; output?: { commits?: number; baseCommit?: string | null } };
    expect(retried.status).toBe("done");
    expect(retried.output).toMatchObject({ commits: 1, baseCommit: gitIn(join(lab.dir, "repo"), "rev-parse", "main").trim() });
  }, 60_000);
});

/** A teammate commits `path` on the upstream's `main`; the run's branch never merges it. */
function pushToBase(upstream: string, path: string, text: string): void {
  const elsewhere = mkdtempSync(join(tmpdir(), "harness-manager-base-"));
  gitIn(elsewhere, "clone", "-q", upstream, "work");
  const work = join(elsewhere, "work");
  commitFile(work, path, text, "the base's own settings change");
  gitIn(work, "push", "-q", "origin", "HEAD:main");
}
