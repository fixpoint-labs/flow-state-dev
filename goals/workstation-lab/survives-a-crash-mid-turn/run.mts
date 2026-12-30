/**
 * Goal check, FIX-2407: the Workstation lab, crashed mid-turn and served again
 * on the same store, shows the conversation, the cut turn and the coding
 * task's next state, with no action from the person. See goal.md.
 *
 * `flow-state start` over a scratch repository as its folder (its store in
 * `.flow-state/data/workstation/`), its coding workers on the lab's scripted harness
 * (`GOAL_HARNESS=stub`) paced slow enough that the run is still going when
 * the host is killed. The person's turn before it is on the lab's own model.
 * Setup crashes and restarts the lab; the three checks read what the second
 * serve shows.
 *
 * Run:      pnpm tsx goals/workstation-lab/survives-a-crash-mid-turn/run.mts
 * Controls: GOAL_CONTROL=fresh-store (the folder's data is moved aside before the second serve; `conversation` must FAIL)
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@flow-state-dev/client";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { taskListViewRef } from "@flow-state-dev/orchestration/inbox";
import { crashAndRestart, sleep, stopProcessGroup } from "../../lib/index.mts";
import { readConversation, readCutTurn, readTaskAfterCrash, type CrashedRow } from "../../lib/crash-reads.mts";
import { goal } from "../../lib/goal.mts";
import { startWorkstation, type Fsd } from "../lab.mts";

const USER = "u_goal";
const FILER = "teammates.chief-of-staff";
const CODER = "teammates.cursor";
/** Each of the scripted run's five steps: long enough that the run is mid-way at the kill. */
const STEP_MS = 30_000;
/** The engine's stale threshold plus a sweep, and then some: when the cut turn must be listed. */
const CUT_TURN_MS = 150_000;
/** The task's lease (the board's two minutes) plus one sweep, and then some. */
const TASK_MS = 240_000;

await goal("workstation-lab › it survives a crash mid-turn", { model: "openai/gpt-6-luna (the turn), scripted harness", issue: "FIX-2407", needs: ["AI_GATEWAY_API_KEY"] })
  // On a fresh store the conversation is gone, so the cut turn and the task read nothing either.
  .control("fresh-store", { mustFail: ["conversation"], alsoRed: ["cut-turn", "task"] })
  .setup(async ({ scratch, control, say, defer }) => {
    // A checkout with one commit, so a run has a HEAD to cut its worktree from.
    const workdir = join(scratch, "workdir");
    mkdirSync(workdir, { recursive: true });
    writeFileSync(join(workdir, "README.md"), "# Team\n");
    writeFileSync(join(workdir, ".gitignore"), ".flow-state/data/\n");
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.com", ...args], { cwd: workdir });
    git("init", "-q", "-b", "main");
    git("add", ".");
    git("commit", "-q", "-m", "Start the README");
    const env = { GOAL_HARNESS: "stub", GOAL_HARNESS_STEP_MS: String(STEP_MS) };
    const serve = () => startWorkstation(scratch, USER, env, workdir);

    let lab = await serve();
    // Graded: nothing is left to keep. A graceful stop would wait out the re-claimed run's drain.
    defer(() => stopProcessGroup(lab.child, "SIGKILL"));
    let me: Fsd = createClient({ userId: USER, baseUrl: lab.origin });
    const conversation = await createWorkforceClient(me).ensureWorkerSession({ worker: FILER });
    const flow = conversation.flowId ?? conversation.flowKind;
    const said = `Reply with one short line. The code word is heron-${Date.now() % 100_000}.`;

    // An earlier turn, ended, on the lab's own model.
    const first = await me.flow(flow).send("respond", { message: said }, { sessionId: conversation.id });
    const firstEnd = await first.wait({ timeoutMs: 300_000 });
    if (firstEnd.status !== "completed") throw new Error(`setup: the person's turn ended ${firstEnd.status}`);

    // The coding task, filed as a screen files one; its run is the turn the crash cuts.
    const filed = await me.flow(flow).send("createTask_tasks", { assignee: CODER, title: "Opening hours", goal: "Add a line to README.md saying the office opens at nine, and commit it." }, { sessionId: conversation.id });
    await filed.wait({ timeoutMs: 60_000 });
    const sent = ((await me.sessions.requests(conversation.id, { limit: 50, includeResultOutput: true })) as Array<{ id: string; result?: { output?: { taskId?: string } } }>).find((r) => r.id === filed.id);
    const taskId = sent?.result?.output?.taskId;
    if (taskId === undefined) throw new Error(`setup: createTask_tasks filed nothing: ${JSON.stringify(sent?.result)}`);
    // Read through the board's view, never sent: a view stores nothing and touches no board, so the row moves on its own.
    const readRow = async (): Promise<CrashedRow & { run?: { sessionId?: string } | null }> => {
      const listed = (await me.view(taskListViewRef(flow, "tasks"), {}, { sessionId: conversation.id })).value;
      return listed.find((t) => t.id === taskId) as never;
    };

    // Kill only once the run is read as running: never on a timer.
    let cut: string | undefined;
    let cutSession: string | undefined;
    let before: Awaited<ReturnType<typeof readRow>>;
    for (const until = Date.now() + 120_000; cut === undefined && Date.now() < until; await sleep(1_000)) {
      before = await readRow();
      const runSession = before?.run?.sessionId;
      if (before?.status !== "running" || runSession == null) continue;
      const running = (await me.sessions.requests(runSession, { limit: 20 })).find((r) => r.status === "in_progress");
      cut = running?.id;
      cutSession = runSession;
    }
    if (cut === undefined) throw new Error(`setup: the coding run never read as running: ${JSON.stringify(before!)}`);
    const attempts = before!.attempts ?? 1;
    say(`before the kill: ${JSON.stringify({ conversation: conversation.id, ended: first.id, cut, taskId, attempts })}`);

    const fresh = control === "fresh-store";
    const data = join(workdir, ".flow-state", "data", "workstation");
    lab = await crashAndRestart(lab.child, () => {
      // The control: the store the first serve kept is moved aside, so the second starts on a new one.
      if (fresh) renameSync(data, `${data}-before`);
      return serve();
    });
    me = createClient({ userId: USER, baseUrl: lab.origin });
    say(`served again on ${fresh ? "a fresh store" : "the same store"}`);
    return { me, conversation: conversation.id, said, ended: [first.id, filed.id], cut, cutSession: cutSession!, taskId, attempts, readRow };
  })
  .it("the conversation still shows the person's turn and the filing", async ({ me, conversation, said, ended, check, evidence }) => {
    const lost = await readConversation(me, conversation, said, ended);
    if (check("conversation", lost === undefined, lost ?? "")) evidence(`crashed mid-run, served again; conversation ${conversation} kept`);
  })
  .it("the cut turn is listed interrupted, not running", async ({ me, cutSession, cut, check, evidence }) => {
    const cutTurn = await readCutTurn(me, cutSession, cut, CUT_TURN_MS);
    if (check("cut-turn", cutTurn === undefined, cutTurn ?? "")) evidence(`${cut} listed interrupted`);
  })
  .it("the coding task moves to its next state", async ({ readRow, attempts, taskId, check, evidence, say }) => {
    const task = await readTaskAfterCrash(readRow, attempts, TASK_MS);
    say(`after the restart: ${JSON.stringify({ status: task.row?.status, attempts: task.row?.attempts, error: task.row?.error })}`);
    if (check("task", task.failure === undefined, task.failure ?? "")) evidence(`task ${taskId} read ${task.row?.status} on attempt ${task.row?.attempts}`);
  })
  .run();
