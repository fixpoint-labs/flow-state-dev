/**
 * Goal check: in the Workstation lab, a coding task you accept with **Open a PR**
 * stays open until that pull request merges (FIX-2578). The accept pushes the
 * run's branch and opens the pull request; the task then waits on it. A steer
 * from its popup's box is one more run on the same attempt and session, whose
 * commit is pushed to that same pull request with no review asked (FIX-2781),
 * and the task waits again. Once GitHub says merged, a steer completes
 * it with no run.
 * What this run proves is `goal.md` beside it.
 *
 * Model-free: `fsdev dev --app @flow-state-dev/workstation/app`, every coding run on
 * harness-manager's scripted coder (`GOAL_HARNESS=stub`), no model
 * credential, and the GitHub stand-in
 * (`goals/lib/github-stub`): the working folder's `origin` is GitHub-shaped, a
 * stub `ssh` takes the push to a local bare repository, and a stub `gh` opens
 * and reads the pull request.
 *
 * Control (`GOAL_CONTROL=no-wait`, same command): the coder flow built without
 * `awaitPullRequests`, a scratch patch applied as the server loads. Must FAIL
 * a:open (the accept completes the task).
 *
 * Setup files the task and waits for its review; legs a to c follow it, each
 * reading what the leg before left (`b:reached` and `c:reached` say when it
 * left nothing to follow).
 *
 * Run: pnpm tsx goals/workstation-lab/a-pr-task-waits-for-its-merge/run.mts
 */
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createClient } from "@flow-state-dev/client";
import { reviewDetail } from "@flow-state-dev/harness-manager/browser";
import { createInboxClient, inboxItems, taskActionName, taskListViewRef, type InboxHold, type InboxTaskInput } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { loadFixture, stopProcessGroup } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { githubStub, stubPullRequestUrl } from "../../lib/github-stub.mts";
import { itemsOf, sleep, startWorkstation } from "../lab.mts";

const fixture = loadFixture<{ filer: string; coder: string; task: { title: string; goal: string }; steer: string; merged: string }>(import.meta.url);
const USER = "u_goal";
const BOARD = "tasks";
const CREATE_TASK = taskActionName("createTask", BOARD);
const GET_TASK = taskActionName("getTask", BOARD);
const UPDATE_TASK = taskActionName("updateTask", BOARD);
/** The scripted coder's pause before each of its five steps. */
const STEP_MS = 300;
/** How long a run and its settle have to land a row where a leg looks. */
const SETTLE_MS = 120_000;
/** The scripted coder's first step: one per harness run, in the run session's items. */
const FIRST_STEP = "Reading the worker's instructions, brief and conventions.";

type Row = InboxTaskInput & { attempts?: number; output?: Record<string, any> | null; error?: string | null; run?: { sessionId: string } | null };

const externalOf = (row: Row | undefined) => (row?.holds ?? []).find((h: any) => h.actor === "system" && h.ask?.kind === "external") as any;
const reviewOf = (row: Row | undefined) => (row?.holds ?? []).find((h) => h.source.kind === "suspension" && h.ask.kind === "review");

await goal("workstation-lab › a PR task waits for its merge", { model: "n/a", issue: "FIX-2578" })
  // The accept completes the task, so b and c have no wait to follow.
  .control("no-wait", {
    patches: [{ module: "packages/harness-manager/src/kit/coder-flow.ts", from: "awaitPullRequests: options.pullRequests !== false,", to: "awaitPullRequests: false," }],
    mustFail: ["a:open"],
    alsoRed: ["b:reached", "c:reached"],
  })
  .setup(async ({ scratch, defer }) => {
    const github = githubStub(scratch);
    const workdir = github.checkout(join(scratch, "workdir"), { "NOTES.md": "# Notes\n" });
    const lab = await startWorkstation(
      scratch,
      USER,
      {
        GOAL_HARNESS: "stub",
        GOAL_HARNESS_STEP_MS: String(STEP_MS),
        ...github.env,
        AI_GATEWAY_API_KEY: "",
        OPENAI_API_KEY: "",
        ANTHROPIC_API_KEY: "",
        OPENROUTER_API_KEY: "",
      },
      workdir,
    );
    defer(() => stopProcessGroup(lab.child));
    const fsd = createClient({ userId: USER, baseUrl: lab.origin });
    const session = await createWorkforceClient(fsd).ensureWorkerSession({ worker: fixture.filer });
    const flow = session.flowId ?? session.flowKind;
    const act = async (action: string, input: unknown): Promise<any> => {
      const sent = await fsd.flow(flow).send(action, input, { sessionId: session.id });
      const ended = (await sent.wait()) as { id?: string };
      const requests = await fsd.sessions.requests(session.id, { limit: 50, includeResultOutput: true });
      return requests.find((request) => request.id === ended.id)?.result?.output;
    };
    const rowOf = async (id: string): Promise<Row | undefined> => {
      const listed = (await fsd.view(taskListViewRef(flow, BOARD), {}, { sessionId: session.id })).value as Row[];
      return listed.find((row) => row.id === id);
    };
    const until = async (id: string, done: (row: Row) => boolean, ms = SETTLE_MS) => {
      let row: Row | undefined;
      for (const end = Date.now() + ms; Date.now() < end; await sleep(1_000)) {
        row = await rowOf(id);
        if (row !== undefined && done(row)) return row;
      }
      return row;
    };
    const inbox = createInboxClient(fsd);
    const board = inbox.board({ flowId: flow, sessionId: session.id, board: BOARD });

    // File the task; its scripted run commits and waits for your review.
    const filed = await act(CREATE_TASK, { assignee: fixture.coder, ...fixture.task });
    if (filed?.ok !== true || typeof filed.taskId !== "string") throw new Error(`setup: createTask refused: ${JSON.stringify(filed)}`);
    const id: string = filed.taskId;
    const held = await until(id, (r) => reviewOf(r) !== undefined || !["queued", "running", "waiting"].includes(r.status));
    if (held === undefined || reviewOf(held) === undefined) throw new Error(`setup: the task never waited for its review: ${JSON.stringify({ status: held?.status, error: held?.error })}`);
    const runSession = held.run!.sessionId;
    const stops = (await itemsOf(fsd, runSession)).filter((item) => item.type === "suspension" && (item as { kind?: string }).kind === "review");
    const review = reviewDetail((stops.at(-1) as { data?: unknown } | undefined)?.data);
    const offered: string[] = review?.lands ?? [];
    // A precondition, not a leg: without it the accept below can't open a pull request.
    if (!offered.includes("pull-request")) throw new Error(`setup: the review offers ${JSON.stringify(offered)}, not Open a PR; the GitHub-shaped origin wasn't pinned`);
    const runFlow = (await fsd.sessions.get(runSession)).flowId ?? (await fsd.sessions.get(runSession)).flowKind ?? null;

    /** Accept the row's open review with Open a PR, as the popup's button answers it, and read the row once it moved on. */
    const openAPr = async (row: Row) => {
      const [item] = inboxItems({ rows: [{ ...row, board: session.id, holder: { sessionId: session.id, action: UPDATE_TASK } }], suspensions: [], flowOf: (s) => (s === session.id ? flow : runFlow) });
      const hold = item?.holds.find((h) => h.ask.kind === "review") as InboxHold | undefined;
      if (hold === undefined) throw new Error(`the Inbox reads no review on ${row.id}`);
      await inbox.answerOne(hold, { value: { verdict: "accepted", land: "pull-request" } });
      return await until(id, (r) => externalOf(r) !== undefined || !["queued", "running", "waiting"].includes(r.status) || (reviewOf(r) !== undefined && reviewOf(r)!.id !== hold.id));
    };
    const runsIn = async (s: string) => (await itemsOf(fsd, s)).filter((item) => JSON.stringify(item).includes(FIRST_STEP)).length;
    /** What leg a leaves for b and c: whether the task waits on PR 7, the hold it waits on, and the row then. */
    const state: { waiting: boolean; wait?: any; accepted?: Row } = { waiting: false };
    return { github, workdir, act, until, board, id, held, runSession, openAPr, runsIn, state };
  })
  .leg("a", "Accept with Open a PR: the branch is pushed, PR 7 opened, and the task waits on it", async ({ github, act, held, id, openAPr, state, fail, over, evidence }) => {
    const accepted = await openAPr(held);
    state.accepted = accepted;
    const pr = github.pullRequest(7);
    const pushed = execFileSync("git", ["branch", "--list"], { cwd: github.bare }).toString();
    over("ssh · the stub ssh's calls", github.sshCalls());
    if (pr === undefined || !pushed.includes(pr.branch ?? "\0")) fail("pushed", `no pull request 7 opened from a branch pushed to the remote (stub: ${JSON.stringify(github.pullRequests())}; remote branches: ${pushed.trim()})`);
    const wait = externalOf(accepted);
    if (accepted?.status !== "waiting" || wait === undefined) {
      fail("open", `after Open a PR the row reads ${accepted?.status}${wait === undefined ? ", with no external hold" : ""}, not waiting on its pull request`);
    } else if (!(wait.source?.closedBy ?? []).some((r: any) => r.by === "event" && r.event === "pull-request" && String(r.key).endsWith("/7"))) {
      fail("open", `the wait names no pull request 7: ${JSON.stringify(wait.source)}`);
    } else {
      state.waiting = true;
      state.wait = wait;
      evidence(`Open a PR pushed ${pr?.branch} and opened #7; waiting on attempt ${accepted.attempts}, hold ${wait.id}`);
    }
    const landed = (await act(GET_TASK, { id }))?.task?.output?.landed;
    if (state.waiting && landed !== undefined && landed !== null) evidence(`output.landed ${JSON.stringify(landed)}`);
  })
  // A steer, as the popup's Steer box sends it: one run on the same attempt and session, whose
  // commit is pushed to PR 7 with no review asked (FIX-2781), and the task waits on it again.
  .leg("b", "a steer runs once more on the same attempt and session, pushes to PR 7 with no review, and waits again", async ({ github, workdir, until, board, id, runSession, runsIn, state, fail, evidence }) => {
    if (!state.waiting) return void fail("reached", "not reached, the task never waited");
    const { wait, accepted } = state;
    const runsBefore = await runsIn(runSession);
    const branch = github.pullRequest(7)?.branch ?? "";
    const tipBefore = github.remoteTip(branch);
    await board.steer(id, fixture.steer);
    const again = await until(id, (r) => !["queued", "running", "waiting"].includes(r.status) || reviewOf(r) !== undefined || (externalOf(r) !== undefined && externalOf(r).id !== wait.id));
    const runs = (await runsIn(runSession)) - runsBefore;
    const hold = externalOf(again);
    const opened = Object.keys(github.pullRequests());
    if (reviewOf(again) !== undefined) {
      fail("no-review", `after the steer the run's commit came back for a review, though it is on open PR 7`);
      state.waiting = false;
    } else if (again?.status !== "waiting" || hold === undefined || !(hold.source?.closedBy ?? []).some((r: any) => String(r.key).endsWith("/7"))) {
      fail("waits-again", `after the steer the row reads ${again?.status}${hold === undefined ? " with no external hold" : ""}, not waiting on PR 7`);
      state.waiting = false;
    } else {
      if (runs !== 1) fail("one-run", `${runs} harness runs in the run session, not 1`);
      if (again.attempts !== accepted?.attempts) fail("same-attempt", `attempt ${again.attempts}, was ${accepted?.attempts}`);
      if (again.run?.sessionId !== runSession) fail("same-session", `the run moved to session ${again.run?.sessionId}`);
      const tipAfter = github.remoteTip(branch);
      const runTip = execFileSync("git", ["rev-parse", `refs/heads/${branch}`], { cwd: workdir, encoding: "utf8" }).trim();
      if (tipAfter !== runTip) {
        fail("on-pr", `PR 7's branch ${branch} on the remote is at ${tipAfter}, not the run's tip ${runTip} (was ${tipBefore})`);
      }
      if (opened.length !== 1) fail("one-pr", `the stub holds pull requests ${opened.join(", ")}, not PR 7 alone`);
      evidence(`${runs} run, attempt ${again.attempts}, session kept, no review; pushed ${branch} ${tipBefore.slice(0, 8)} → ${tipAfter.slice(0, 8)}, waiting on #7 (${hold.id}), ${opened.length} PR`);
    }
  })
  .leg("c", "once GitHub says merged, a steer is answered by one run, and the task completes with PR 7 on its output", async ({ github, act, until, board, id, runSession, runsIn, state, fail, evidence }) => {
    if (!state.waiting) return void fail("reached", "not reached, the task was not waiting");
    github.set(7, "merged");
    const runsBefore = await runsIn(runSession);
    await board.steer(id, fixture.merged);
    await until(id, (r) => !["running", "waiting"].includes(r.status));
    await sleep(2_000);
    const task = (await act(GET_TASK, { id }))?.task as Row | undefined;
    const runs = (await runsIn(runSession)) - runsBefore;
    if (task?.status !== "done") fail("completed", `the row reads ${task?.status}, not completed`);
    else if (!((task.output?.pullRequests ?? []) as any[]).some((p) => p.number === 7 && p.state === "merged" && p.url === stubPullRequestUrl(7))) {
      fail("completed", `the output names no merged PR 7: ${JSON.stringify(task.output?.pullRequests)}`);
    }
    // The message is a person's, so a run answers it (FIX-2884).
    if (runs !== 1) fail("one-answer", `${runs} harness runs after the merge, not the 1 that answers the steer`);
    if (task?.status === "done" && runs === 1) evidence(`completed with ${JSON.stringify(task.output?.pullRequests)}, one run answered the steer`);
    evidence(`gh: ${github.ghCalls().length} calls, ssh: ${github.sshCalls().length}`);
  })
  .run();
