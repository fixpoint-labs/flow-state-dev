/**
 * A manager that reads its board from the claim: one manager, many
 * conversations' boards, each run kept to the board and partition its claim
 * names.
 *
 * The manager is given a resolver instead of one fixed board. The claim gate
 * verifies a dispatch against the row it names; the entry adapter (played here
 * by the test) hands the gate's ledger id and partition to the manager on its
 * input. The manager trusts neither: every read and write goes through the
 * attempt fence against the row at that ledger and partition.
 */
import { execFileSync } from "node:child_process";
import { basename, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { BlockContext } from "@flow-state-dev/core/types";
import { codingBrief, runTopic } from "../src";
import { runTaskBoardSegment, taskIssueSegment } from "../src/workspace";
import { CONVERSATIONS, FIXED_BOARD, PHASE, claimHost, cleanUpHosts, messageOf } from "./claim-host";

afterAll(cleanUpHosts);

/** The host's read of a task's issue: its input's `issue`, as the harness kit's coding flow reads it. */
const trackerIssueOf = (input: unknown) => (input as { issue?: string } | undefined)?.issue;

describe("a manager reading its board from the claim", () => {
  it("runs each conversation's row on its own board, and settles only that row", async () => {
    const lab = claimHost({ mode: "claim", script: [{ answer: "answer for A" }, { answer: "answer for B" }] });
    for (const partition of ["conv-a", "conv-b"]) {
      await lab.seed({ ledgerId: CONVERSATIONS, partition, id: "t1", goal: `look at the repo for ${partition}`, input: {} });
    }

    const first = await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    expect(first.result.error, messageOf(first.result.error)).toBeUndefined();
    expect((await lab.row(CONVERSATIONS, "t1", "conv-a")).status).toBe("done");
    expect((await lab.row(CONVERSATIONS, "t1", "conv-b")).status).toBe("queued");

    const second = await lab.runAttempt(CONVERSATIONS, "t1", "conv-b");
    expect(second.result.error, messageOf(second.result.error)).toBeUndefined();
    expect((await lab.row(CONVERSATIONS, "t1", "conv-b")).status).toBe("done");
    expect(lab.seen).toHaveLength(2);
    expect(lab.seen[0]!.prompt).toContain("look at the repo for conv-a");
    expect(lab.seen[1]!.prompt).toContain("look at the repo for conv-b");
  }, 60_000);

  it("keeps two conversations' runs of one task id apart: checkout, branch and run record", async () => {
    const lab = claimHost({ mode: "claim" });
    for (const partition of ["conv-a", "conv-b"]) {
      await lab.seed({ ledgerId: CONVERSATIONS, partition, id: "t1", goal: "the same ask", input: {} });
      const { result } = await lab.runAttempt(CONVERSATIONS, "t1", partition);
      expect(result.error, messageOf(result.error)).toBeUndefined();
    }
    const [a, b] = await Promise.all(
      ["conv-a", "conv-b"].map((partition) => lab.record(runTopic(runTaskBoardSegment(CONVERSATIONS, partition), "t1", PHASE))),
    );
    expect(a?.outcome).toBe("succeeded");
    expect(b?.outcome).toBe("succeeded");
    expect(lab.seen[0]!.cwd).not.toBe(lab.seen[1]!.cwd);
    expect(a!.workspacePath).toBe(lab.seen[0]!.cwd);
    expect(b!.workspacePath).toBe(lab.seen[1]!.cwd);
    expect(a!.branch).not.toBe(b!.branch);
    // Nothing was written under the bare ledger id, the key a fixed board of that name would use.
    expect(await lab.record(runTopic(CONVERSATIONS, "t1", PHASE))).toBeNull();
  }, 60_000);

  // FIX-2657: the branch was built from three full digests and the board's, so
  // a task filed from a conversation pushed a 262-byte ref and GitHub refused it.
  it("names a conversation's run after its task: a short branch, and a folder of the same name", async () => {
    const lab = claimHost({ mode: "claim", manager: { trackerIssueOf } });
    await lab.seed({
      ledgerId: CONVERSATIONS,
      partition: "conv-a",
      id: "task_62b5f71c45ac40a8b049",
      title: "Cap Failed at five, and let failed tasks be cleared",
      goal: "the change",
      input: { issue: "FIX-2657" },
    });
    const { result } = await lab.runAttempt(CONVERSATIONS, "task_62b5f71c45ac40a8b049", "conv-a");
    expect(result.error, messageOf(result.error)).toBeUndefined();
    const record = await lab.record(runTopic(runTaskBoardSegment(CONVERSATIONS, "conv-a"), "task_62b5f71c45ac40a8b049", PHASE));
    expect(record!.branch).toMatch(/^fsd\/fix-2657-cap-failed-at-five-and-[0-9a-f]{6}$/);
    expect(Buffer.byteLength(`refs/heads/${record!.branch}`)).toBeLessThan(100);
    expect(basename(lab.seen[0]!.cwd)).toBe(record!.branch!.slice("fsd/".length));
    // Its entry in the worktrees resource reads the same.
    const entries = await lab.worktrees();
    expect(entries.map((entry) => entry.name)).toEqual([basename(lab.seen[0]!.cwd)]);
    expect(entries[0]!.branch).toBe(record!.branch);
  }, 60_000);

  // FIX-2857: a branch says which app cut it, never the retired `conductor/`.
  it("cuts the run's branch under the app's own prefix, with the same name and folder", async () => {
    const seed = { ledgerId: CONVERSATIONS, partition: "conv-a", id: "t1", title: "Fix the thing", goal: "the change", input: {} };
    const topic = runTopic(runTaskBoardSegment(CONVERSATIONS, "conv-a"), "t1", PHASE);
    const plain = claimHost({ mode: "claim" });
    await plain.seed(seed);
    await plain.runAttempt(CONVERSATIONS, "t1", "conv-a");
    const derived = (await plain.record(topic))!.branch!;

    const lab = claimHost({ mode: "claim", manager: { branchPrefix: "workstation/" } });
    await lab.seed(seed);
    const { result } = await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    expect(result.error, messageOf(result.error)).toBeUndefined();
    const branch = (await lab.record(topic))!.branch!;
    expect(branch).toBe(`workstation/${derived.slice("fsd/".length)}`);
    expect(basename(lab.seen[0]!.cwd)).toBe(branch.slice("workstation/".length));
    expect(execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: lab.seen[0]!.cwd, encoding: "utf8" }).trim()).toBe(branch);
  }, 60_000);

  it("refuses at construction a prefix that can't lead a branch", () => {
    for (const bad of ["workstation", "Workstation/", "a b/", "../x/", "a//", `${"x".repeat(40)}/`]) {
      expect(() => claimHost({ mode: "claim", manager: { branchPrefix: bad } }), bad).toThrow(/branchPrefix/);
    }
  });

  it("takes the next spelling of its name when a branch here already has it", async () => {
    const seed = {
      ledgerId: CONVERSATIONS,
      partition: "conv-a",
      id: "t1",
      title: "Fix the thing",
      goal: "the change",
      input: {},
    };
    const topic = runTopic(runTaskBoardSegment(CONVERSATIONS, "conv-a"), "t1", PHASE);
    // The name this run derives, from a host of its own: it depends on the
    // task and its principal, never on the folder the host keeps.
    const elsewhere = claimHost({ mode: "claim" });
    await elsewhere.seed(seed);
    await elsewhere.runAttempt(CONVERSATIONS, "t1", "conv-a");
    const derived = (await elsewhere.record(topic))!.branch!;

    // Here, another run's branch already has that name.
    const lab = claimHost({ mode: "claim" });
    execFileSync("git", ["branch", derived], { cwd: join(lab.dir, "repo"), stdio: "pipe" });
    await lab.seed(seed);
    const { result } = await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    expect(result.error, messageOf(result.error)).toBeUndefined();
    const record = (await lab.record(topic))!;
    expect(record.branch).toBe(`${derived}-2`);
    expect(basename(lab.seen[0]!.cwd)).toBe(`${derived.slice("fsd/".length)}-2`);
  }, 60_000);

  // A conversation's board mints its task ids (`createTask` takes none), so a
  // worker filing feature work there can never write the id the payload
  // derives. If this refused, no feature task filed from a conversation could
  // ever run, and the commit rule that comes with naming an issue and a phase
  // would be unreachable off the fixed board.
  it("runs a feature row under the id its board minted, keyed by that task id in the row's phase", async () => {
    const lab = claimHost({ mode: "claim", manager: { trackerIssueOf } });
    await lab.seed({
      ledgerId: CONVERSATIONS,
      partition: "conv-a",
      id: "task_minted",
      goal: "the feature",
      input: { issue: "FIX-1" },
    });
    const { result } = await lab.runAttempt(CONVERSATIONS, "task_minted", "conv-a");
    expect(result.error, messageOf(result.error)).toBeUndefined();
    expect(lab.seen).toHaveLength(1);
    expect((await lab.row(CONVERSATIONS, "task_minted", "conv-a")).status).toBe("done");
    const segment = runTaskBoardSegment(CONVERSATIONS, "conv-a");
    expect((await lab.record(runTopic(segment, "task_minted", PHASE)))?.outcome).toBe("succeeded");
    // Not under the issue: two tasks naming it would share that key.
    expect(await lab.record(runTopic(segment, "FIX-1", PHASE))).toBeNull();
  }, 60_000);

  // A model filing from a conversation writes its own field names. `issue` here
  // means "the problem", not a feature: feature work is named only by the
  // host's `trackerIssueOf`, so this row runs as the manager's phase like any ask.
  it("runs a row whose own fields happen to include `issue` as an ask, not as half a feature", async () => {
    const lab = claimHost({ mode: "claim" });
    const input = { file: "README.md", location: "line 1", issue: "Typo in first line", requestedChange: "Fix the typo" };
    await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-a", id: "task_typo", goal: "fix the README typo", input });
    const { result } = await lab.runAttempt(CONVERSATIONS, "task_typo", "conv-a");
    expect(result.error, messageOf(result.error)).toBeUndefined();
    expect(lab.seen).toHaveLength(1);
    expect((await lab.row(CONVERSATIONS, "task_typo", "conv-a")).status).toBe("done");
    expect((await lab.record(runTopic(runTaskBoardSegment(CONVERSATIONS, "conv-a"), "task_typo", PHASE)))?.outcome).toBe("succeeded");
  }, 60_000);

  // The coordinator mints a routed task's id as `routed:<request>:<round>:<delegate>`.
  // No checkout path, branch or run topic can carry that, so before the issue
  // was derived through `taskIssueSegment` every routed task failed at once.
  it("runs a row whose board-minted id the segment grammar refuses, as a routed task's is", async () => {
    const lab = claimHost({ mode: "claim" });
    const routed = "routed:req_01J9.x%2Fy:0:eng.coder";
    await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-a", id: routed, goal: "answer the routed message", input: {} });
    const { result } = await lab.runAttempt(CONVERSATIONS, routed, "conv-a");
    expect(result.error, messageOf(result.error)).toBeUndefined();
    expect((await lab.row(CONVERSATIONS, routed, "conv-a")).status).toBe("done");
    const record = await lab.record(runTopic(runTaskBoardSegment(CONVERSATIONS, "conv-a"), taskIssueSegment(routed), PHASE));
    expect(record?.outcome).toBe("succeeded");
    expect(record!.workspacePath).toBe(lab.seen[0]!.cwd);
  }, 60_000);

  // What the derived-id check guards on a fixed board, held here by the task id.
  it("keeps two feature rows naming one issue in one conversation apart: checkout, branch and run record", async () => {
    const lab = claimHost({ mode: "claim", manager: { trackerIssueOf } });
    for (const id of ["task_first", "task_second"]) {
      await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-a", id, goal: "the feature", input: { issue: "FIX-1" } });
      const { result } = await lab.runAttempt(CONVERSATIONS, id, "conv-a");
      expect(result.error, messageOf(result.error)).toBeUndefined();
    }
    const segment = runTaskBoardSegment(CONVERSATIONS, "conv-a");
    const [a, b] = await Promise.all(["task_first", "task_second"].map((id) => lab.record(runTopic(segment, id, PHASE))));
    expect(lab.seen[0]!.cwd).not.toBe(lab.seen[1]!.cwd);
    expect(a!.workspacePath).toBe(lab.seen[0]!.cwd);
    expect(b!.workspacePath).toBe(lab.seen[1]!.cwd);
    expect(a!.branch).not.toBe(b!.branch);
  }, 60_000);
});

// A follow-up is "now also handle X" on work its root already did. Keyed by its
// own id, it got a new checkout, a new branch and a new coding session, and
// started from scratch on a fresh base.
describe("a follow-up of a finished coding task", () => {
  it("continues its root's run: the same checkout and branch with the root's commits, and the root's coding session", async () => {
    const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
    const logs: string[] = [];
    const logged = async () => {
      logs.push(git(lab.seen.at(-1)!.cwd, "log", "--format=%s"));
    };
    const lab = claimHost({ mode: "claim", script: [{ commits: 1 }, { commits: 1, during: logged }, { during: logged }] });
    const at = { ledgerId: CONVERSATIONS, partition: "conv-a" };
    const segment = runTaskBoardSegment(CONVERSATIONS, "conv-a");
    const ran = async (id: string) => {
      const { result } = await lab.runAttempt(CONVERSATIONS, id, "conv-a");
      expect(result.error, messageOf(result.error)).toBeUndefined();
    };

    await lab.seed({ ...at, id: "t-root", goal: "add the feature", input: {} });
    await ran("t-root");
    expect((await lab.row(CONVERSATIONS, "t-root", "conv-a")).status).toBe("done");
    const rooted = (await lab.record(runTopic(segment, "t-root", PHASE)))!;

    // A follow-up of the root, then a follow-up of that follow-up: both continue the root.
    await lab.seed({ ...at, id: "t-more", goal: "now also handle X", input: {}, followUpOf: "t-root" });
    await ran("t-more");
    await lab.seed({ ...at, id: "t-again", goal: "and Y", input: {}, followUpOf: "t-more" });
    await ran("t-again");
    expect((await lab.row(CONVERSATIONS, "t-again", "conv-a")).status).toBe("done");

    const root = lab.seen[0]!;
    expect(lab.seen.map((run) => run.cwd)).toEqual([root.cwd, root.cwd, root.cwd]);
    // The root's coding session, resumed by each follow-up.
    expect(lab.seen.map((run) => run.resume)).toEqual([null, "sess_1", "sess_1"]);
    // On the root's branch, with the root's commit in place when the follow-up worked.
    expect(git(root.cwd, "rev-parse", "--abbrev-ref", "HEAD")).toBe(rooted.branch);
    expect(logs[0]).toContain("call1 commit 0");
    expect(logs[1]).toContain("call1 commit 0");
    expect(logs[1]).toContain("call2 commit 0");
    // One run record, the root's, now naming the last follow-up; none under a follow-up's own id.
    const record = (await lab.record(runTopic(segment, "t-root", PHASE)))!;
    expect(record).toMatchObject({ taskId: "t-again", branch: rooted.branch, workspacePath: root.cwd, outcome: "succeeded" });
    expect(await lab.record(runTopic(segment, "t-more", PHASE))).toBeNull();
    expect(await lab.record(runTopic(segment, "t-again", PHASE))).toBeNull();
  }, 60_000);

  // A record that names no incarnation reads as any task's, so a root's later attempt
  // must not fence its follow-up's first.
  it("continues a root whose record names no incarnation and a later attempt than the follow-up's", async () => {
    const lab = claimHost({ mode: "claim" });
    const at = { ledgerId: CONVERSATIONS, partition: "conv-a" };
    const topic = runTopic(runTaskBoardSegment(CONVERSATIONS, "conv-a"), "t-root", PHASE);
    await lab.seed({ ...at, id: "t-root", goal: "add the feature", input: {} });
    expect((await lab.runAttempt(CONVERSATIONS, "t-root", "conv-a")).result.error).toBeUndefined();
    await lab.putRecord(topic, { incarnationId: null, attempt: 3 });

    await lab.seed({ ...at, id: "t-more", goal: "now also handle X", input: {}, followUpOf: "t-root" });
    const { result } = await lab.runAttempt(CONVERSATIONS, "t-more", "conv-a");
    expect(result.error, messageOf(result.error)).toBeUndefined();
    expect((await lab.row(CONVERSATIONS, "t-more", "conv-a")).status).toBe("done");
    expect(lab.seen.map((run) => run.cwd)).toEqual([lab.seen[0]!.cwd, lab.seen[0]!.cwd]);
    expect(await lab.record(topic)).toMatchObject({ taskId: "t-more", attempt: 1, outcome: "succeeded" });
  }, 60_000);

  // A record that names no task reads as no task's. Under the root's key it is the root's, so its later
  // attempt fences the follow-up's first no more than a record naming the root does.
  it("continues a root whose record names no task and a later attempt than the follow-up's", async () => {
    const lab = claimHost({ mode: "claim" });
    const at = { ledgerId: CONVERSATIONS, partition: "conv-a" };
    const topic = runTopic(runTaskBoardSegment(CONVERSATIONS, "conv-a"), "t-root", PHASE);
    await lab.seed({ ...at, id: "t-root", goal: "add the feature", input: {} });
    expect((await lab.runAttempt(CONVERSATIONS, "t-root", "conv-a")).result.error).toBeUndefined();
    await lab.putRecord(topic, { taskId: null, incarnationId: null, attempt: 3 });

    await lab.seed({ ...at, id: "t-more", goal: "now also handle X", input: {}, followUpOf: "t-root" });
    const { result } = await lab.runAttempt(CONVERSATIONS, "t-more", "conv-a");
    expect(result.error, messageOf(result.error)).toBeUndefined();
    expect((await lab.row(CONVERSATIONS, "t-more", "conv-a")).status).toBe("done");
    expect(lab.seen.map((run) => run.cwd)).toEqual([lab.seen[0]!.cwd, lab.seen[0]!.cwd]);
    expect(await lab.record(topic)).toMatchObject({ taskId: "t-more", attempt: 1, outcome: "succeeded" });
  }, 60_000);

  // The follow-up works on the root's branch, so the pull request a user's accept on the root landed on is
  // open from the follow-up's branch too. It is the work's, not someone else's: the follow-up's commits go there
  // unasked. Forgotten, the user would be asked about their own pull request again, or a second one opened.
  it("keeps the pull request the root's accept landed on, and puts the follow-up's work there unasked", async () => {
    const PR_URL = "https://github.com/acme/widgets/pull/42";
    const KEY = "github.com/acme/widgets/42";
    const landings: string[] = [];
    const lab = claimHost({
      mode: "claim",
      durable: true,
      manager: { reviewChanges: true },
      // The root changes nothing, so it completes with no review; the follow-up commits.
      script: [{}, { commits: 1 }],
      // #42 is open from whatever branch is asked about, and a landing on it pushes there.
      workspace: (host) => ({
        ...host,
        landWays: async () => ["pull-request"],
        existingPullRequest: async (target) => ({ url: PR_URL, number: 42, branch: target.branch }),
        land: async (target) => {
          landings.push(target.branch);
          return { kind: "pull-request", url: PR_URL, number: 42, branch: target.branch, base: "main", remote: "origin", existing: true };
        },
      }),
    });
    const at = { ledgerId: CONVERSATIONS, partition: "conv-a" };
    const topic = runTopic(runTaskBoardSegment(CONVERSATIONS, "conv-a"), "t-root", PHASE);
    await lab.seed({ ...at, id: "t-root", goal: "add the feature", input: {} });
    expect((await lab.runAttempt(CONVERSATIONS, "t-root", "conv-a")).result.error).toBeUndefined();
    // As the root's record stands once a user's accept on it landed on #42.
    await lab.putRecord(topic, { ...(await lab.record(topic)), landedPullRequests: [KEY] });

    await lab.seed({ ...at, id: "t-more", goal: "now also handle X", input: {}, followUpOf: "t-root" });
    const { result } = await lab.runAttempt(CONVERSATIONS, "t-more", "conv-a");
    expect(result.error, messageOf(result.error)).toBeUndefined();
    const followUp = await lab.row(CONVERSATIONS, "t-more", "conv-a");
    expect(followUp.status, JSON.stringify(followUp.holds)).toBe("done");
    expect(followUp.output).toMatchObject({ landed: { kind: "pull-request", number: 42, existing: true } });
    expect(landings).toHaveLength(1);
    expect(await lab.record(topic)).toMatchObject({ taskId: "t-more", landedPullRequests: [KEY] });
  }, 60_000);

  // Without its branch, a task told to finish a pull request starts from main and opens a second one beside it.
  it("starts a task that names an open pull request at that pull request's head, and tells the run", async () => {
    const BRANCH = "workstation/earlier-work";
    const asked: Array<number | null | undefined> = [];
    const started: number[] = [];
    let repo = "";
    const lab = claimHost({
      mode: "claim",
      durable: true,
      upstream: true,
      manager: {
        reviewChanges: true,
        pullRequestOf: (input: unknown) => (input as { pullRequest?: number } | undefined)?.pullRequest,
        mode: {
          name: PHASE,
          instructions: async (run: Parameters<typeof codingBrief>[0]) => codingBrief(run, {}),
          doneWhen: { check: () => true },
        },
      },
      script: [{ commits: 1 }, {}],
      workspace: (host) => ({
        ...host,
        pullRequestStart: async (at, number) => {
          repo = at;
          started.push(number);
          const git = (...args: string[]) => execFileSync("git", ["-c", "user.email=me@example.test", "-c", "user.name=Me", ...args], { cwd: at, encoding: "utf8" }).trim();
          // The pull request's branch, still checked out in the person's repository.
          git("checkout", "-q", "-b", BRANCH);
          git("commit", "-q", "--allow-empty", "-m", "earlier work");
          git("push", "-q", "origin", BRANCH);
          return { number, url: "https://github.com/acme/widgets/pull/42", branch: BRANCH, baseRef: `origin/${BRANCH}` };
        },
        landWays: async (target) => {
          asked.push(target.pullRequest);
          return [];
        },
      }),
    });
    const at = { ledgerId: CONVERSATIONS, partition: "conv-a" };
    const topic = runTopic(runTaskBoardSegment(CONVERSATIONS, "conv-a"), "t-root", PHASE);
    await lab.seed({ ...at, id: "t-root", goal: "finish #42", input: { pullRequest: 42 } });
    await lab.runAttempt(CONVERSATIONS, "t-root", "conv-a");

    const head = execFileSync("git", ["rev-parse", BRANCH], { cwd: repo, encoding: "utf8" }).trim();
    const record = await lab.record(topic);
    expect(record).toMatchObject({ baseRef: `origin/${BRANCH}`, baseCommit: head, pullRequest: { number: 42, branch: BRANCH } });
    // A branch of its own: the pull request's is checked out elsewhere, which git allows once.
    expect(record!.branch).not.toBe(BRANCH);
    expect(lab.seen[0]!.prompt).toContain("This task works on pull request #42");
    expect(lab.seen[0]!.prompt).toContain(`git push origin HEAD:${BRANCH}`);
    // The landing is told, so it pushes there instead of opening another.
    expect(asked).toEqual([42]);
    expect(started).toEqual([42]);
  }, 60_000);

  it("refuses a follow-up that names another pull request than its task's run works on", async () => {
    const lab = claimHost({
      mode: "claim",
      manager: { pullRequestOf: (input: unknown) => (input as { pullRequest?: number } | undefined)?.pullRequest },
      script: [{}, {}],
    });
    const at = { ledgerId: CONVERSATIONS, partition: "conv-a" };
    await lab.seed({ ...at, id: "t-root", goal: "add the feature", input: {} });
    expect((await lab.runAttempt(CONVERSATIONS, "t-root", "conv-a")).result.error).toBeUndefined();
    await lab.seed({ ...at, id: "t-more", goal: "finish #42", input: { pullRequest: 42 }, followUpOf: "t-root" });
    await lab.runAttempt(CONVERSATIONS, "t-more", "conv-a");
    const refused = await lab.row(CONVERSATIONS, "t-more", "conv-a");
    expect(refused.status).toBe("failed");
    expect(JSON.stringify(refused)).toContain("can't work on pull request #42");
    expect(lab.seen).toHaveLength(1);
  }, 60_000);

  // A follow-up continues its root's checkout and coding session, so the two must never run at once. A board's
  // one-open-task start test keeps a follow-up waiting while its root runs; a board without it hands the manager
  // both, and the follow-up would open the root's record under it and resume the session the root is still in.
  it("refuses to start while another task of its chain still runs: it never shares the root's live checkout or session", async () => {
    let rootStarted!: () => void;
    const started = new Promise<void>((resolve) => (rootStarted = resolve));
    let finishRoot!: () => void;
    const finished = new Promise<void>((resolve) => (finishRoot = resolve));
    const lab = claimHost({ mode: "claim", script: [{ during: async () => { rootStarted(); await finished; } }, {}] });
    const at = { ledgerId: CONVERSATIONS, partition: "conv-a" };
    const topic = runTopic(runTaskBoardSegment(CONVERSATIONS, "conv-a"), "t-root", PHASE);
    await lab.seed({ ...at, id: "t-root", goal: "add the feature", input: {} });
    const rootRun = lab.runAttempt(CONVERSATIONS, "t-root", "conv-a");
    await started;

    await lab.seed({ ...at, id: "t-more", goal: "now also handle X", input: {}, followUpOf: "t-root" });
    // Bounded, so a follow-up that waits on the checkout shows as a second run rather than a hang.
    const bound = setTimeout(finishRoot, 1_000);
    const { result } = await lab.runAttempt(CONVERSATIONS, "t-more", "conv-a");
    clearTimeout(bound);
    const runsWhileRootRan = lab.seen.length;
    const recordWhileRootRan = await lab.record(topic);
    finishRoot();

    expect(runsWhileRootRan).toBe(1);
    expect(recordWhileRootRan).toMatchObject({ taskId: "t-root" });
    const followUp = await lab.row(CONVERSATIONS, "t-more", "conv-a");
    expect(`${followUp.feedback} ${messageOf(result.error)}`).toContain("t-root is still running");
    expect((await rootRun).result.error).toBeUndefined();
    expect((await lab.row(CONVERSATIONS, "t-root", "conv-a")).status).toBe("done");
  }, 60_000);
});

describe("a fixed board's feature rows", () => {
  it("still refuses a row whose id is not the one its payload derives, and runs nothing", async () => {
    const lab = claimHost({ mode: "fixed" });
    await lab.seed({ ledgerId: FIXED_BOARD, id: "not-the-canonical-id", goal: "the feature", input: { issue: "FIX-1", phase: PHASE } });
    const { result } = await lab.runAttempt(FIXED_BOARD, "not-the-canonical-id");
    expect(lab.seen).toHaveLength(0);
    const row = await lab.row(FIXED_BOARD, "not-the-canonical-id");
    expect(`${row.feedback} ${messageOf(result.error)}`).toContain("carries the payload for fix-1--implement");
  }, 60_000);
});

describe("no manager carries a message door (FIX-2086)", () => {
  it("is absent on a manager with a fixed board and on one that reads its board from the claim", () => {
    // A person's words reach a run as steers on its task; a coding flow's own
    // door (`harnessSessionDoor`) writes them. No manager parks or re-queues a row for a line.
    expect("messageDoor" in claimHost({ mode: "claim" }).manager).toBe(false); // retired-name-refusal: refusal test
    expect("messageDoor" in claimHost({ mode: "fixed" }).manager).toBe(false); // retired-name-refusal: refusal test
  });
});

describe("the claim on the manager's input is checked, never trusted", () => {
  it("refuses a claim naming another conversation's row, and runs nothing", async () => {
    const lab = claimHost({ mode: "claim" });
    await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-a", id: "t1", goal: "A's ask", input: {} });
    await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-b", id: "t1", goal: "B's ask", input: {} });
    // B's row is claimed too, on the same attempt number, so only the
    // incarnation tells the two apart.
    await lab.act("claim", { ledgerId: CONVERSATIONS, partition: "conv-b", id: "t1" });
    const rowA = await lab.row(CONVERSATIONS, "t1", "conv-a");

    // The gate verified A's dispatch; the input's claim says B.
    await lab.runAttempt(CONVERSATIONS, "t1", "conv-a", {
      collectionId: CONVERSATIONS,
      session: "conv-b",
      incarnationId: rowA.incarnationId!,
    });
    expect(lab.seen).toHaveLength(0);
    const rowB = await lab.row(CONVERSATIONS, "t1", "conv-b");
    expect(rowB.status).toBe("running");
    expect(rowB.metadata ?? {}).toEqual({});
    expect(await lab.record(runTopic(runTaskBoardSegment(CONVERSATIONS, "conv-b"), "t1", PHASE))).toBeNull();
  }, 60_000);

  it("fences a stale attempt: a row cancelled mid-run takes no verdict, and the other conversation's run is untouched", async () => {
    // B's row is cancelled while its harness is still working, in the run's
    // own request, so the request's view of the board has moved too.
    const cancelB = async (ctx: BlockContext) =>
      (await scripted.ledgerAt(ctx, CONVERSATIONS, "conv-b"))!.cancel("t1", "withdrawn mid-run");
    const scripted = claimHost({
      mode: "claim",
      script: [{ answer: "A's answer" }, { answer: "B's answer", during: cancelB }],
    });
    for (const partition of ["conv-a", "conv-b"]) {
      await scripted.seed({ ledgerId: CONVERSATIONS, partition, id: "t1", goal: `ask ${partition}`, input: {} });
    }
    expect((await scripted.runAttempt(CONVERSATIONS, "t1", "conv-a")).result.error).toBeUndefined();
    await scripted.runAttempt(CONVERSATIONS, "t1", "conv-b");
    expect((await scripted.row(CONVERSATIONS, "t1", "conv-b")).status).toBe("cancelled");
    expect((await scripted.row(CONVERSATIONS, "t1", "conv-a")).status).toBe("done");
    const recordB = await scripted.record(runTopic(runTaskBoardSegment(CONVERSATIONS, "conv-b"), "t1", PHASE));
    expect(recordB?.outcome).toBe("running");
    expect(recordB?.finalMessage).toBeNull();
    const recordA = await scripted.record(runTopic(runTaskBoardSegment(CONVERSATIONS, "conv-a"), "t1", PHASE));
    expect(recordA?.outcome).toBe("succeeded");
  }, 60_000);
});
