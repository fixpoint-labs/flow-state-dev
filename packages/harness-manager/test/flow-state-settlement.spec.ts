// FIX-3177: epic FIX-3165 D6, as amended.
/**
 * A run's branch settles only when none of its own commits touches
 * `.flow-state/`, read once every completion command has run, each commit on
 * its own, and never counting a change the base made. On the manager's own
 * path, a real checkout and a scripted harness.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ASK_MARKER_DIR } from "../src/ask";
import { decidedSchema, refuseUncheckedDecision } from "../src/manager";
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
    expect(task.status).not.toBe("completed");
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
    expect(task.status).not.toBe("completed");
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
    expect(task.status).not.toBe("completed");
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
    expect(task.status).not.toBe("completed");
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
    expect(task.status).toBe("completed");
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
    expect(task.status).toBe("completed");
  }, 60_000);
});

// BP-034: a decision stored before the check is refused by name, never landed unchecked, and never breaks the task.
describe("a decision stored before the settlement check", () => {
  it("still parses, and landing it is refused, saying it must be decided again", () => {
    const stored = {
      settle: "complete",
      output: { issue: "FIX-1", phase: "implement", sessionId: "s1", answer: "done", branch: "fsd/run-1", commits: 1 },
    };
    const decision = decidedSchema.parse(stored);
    expect(decision.checked).toBeNull();
    expect(() => refuseUncheckedDecision(decision)).toThrow(expect.objectContaining({ reason: "decided-before-check", message: expect.stringContaining("decided again") }));
    expect(() => refuseUncheckedDecision({ checked: "abc123" })).not.toThrow();
  });
});

/** A teammate commits `path` on the upstream's `main`; the run's branch never merges it. */
function pushToBase(upstream: string, path: string, text: string): void {
  const elsewhere = mkdtempSync(join(tmpdir(), "harness-manager-base-"));
  gitIn(elsewhere, "clone", "-q", upstream, "work");
  const work = join(elsewhere, "work");
  commitFile(work, path, text, "the base's own settings change");
  gitIn(work, "push", "-q", "origin", "HEAD:main");
}
