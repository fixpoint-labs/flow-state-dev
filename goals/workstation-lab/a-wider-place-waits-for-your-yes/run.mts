/**
 * Goal check: in the Workstation lab, a coding task a teammate files for a wider place than the
 * folder's own waits for the user's yes, and one that isn't wider, or that the user files, starts
 * at once. What this run proves is `goal.md` beside it.
 *
 * Model-free: the lab's own host in a child process (`host.mts`), its model scripted to file what
 * it is told on the teammate's own turn, every coding run on the scripted coder, and the GitHub
 * stand-in (`goals/lib/github-stub`). Two hosts, one per `codingLandOn`.
 *
 * Run:     pnpm tsx goals/workstation-lab/a-wider-place-waits-for-your-yes/run.mts
 * Control: GOAL_CONTROL=no-hold  the board drops what the coder asks to confirm: must FAIL a and b
 */
import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient, type ViewValueOf } from "@flow-state-dev/client";
import { taskActionName, taskListViewRef } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { REPO_ROOT, intentFreeEnv, loadFixture, startHost } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { githubStub } from "../../lib/github-stub.mts";
import { sleep } from "../lab.mts";

const HOST = fileURLToPath(new URL("./host.mts", import.meta.url));
const fixture = loadFixture<{ filer: string; coder: string; goal: string; you: string; someone: string }>(import.meta.url);
const USER = "u_goal";
const BOARD = "tasks";
const YOURS = 11;
const THEIRS = 12;
/** How long a task that waits is watched for a run it must not start. */
const QUIET_MS = 5_000;

type Row = ViewValueOf<ReturnType<typeof taskListViewRef>>[number];
type Place = Record<string, unknown> | undefined;

const approvalOf = (row: Row | undefined) => (row?.holds ?? []).find((hold) => hold.source.kind === "task" && hold.ask.kind === "approval");

/** One Workstation on a repository of its own, whose finished tasks go to `landOn`. */
async function workstation(root: string, landOn: "pull-request" | "local-branch", defer: (teardown: () => unknown) => void) {
  mkdirSync(root, { recursive: true });
  const github = githubStub(root);
  const workdir = github.checkout(join(root, "workdir"), { "NOTES.md": "# Notes\n" });
  github.signIn(fixture.you);
  github.open(YOURS, { branch: "yours", author: fixture.you });
  github.open(THEIRS, { branch: "theirs", author: fixture.someone });
  const port = 47_000 + randomInt(0, 9_000);
  let log = "";
  const host = await startHost({
    name: `setup: the host (${landOn})`,
    command: "npx",
    args: ["tsx", HOST],
    cwd: REPO_ROOT,
    env: intentFreeEnv(process.env, {
      ...github.env,
      GOAL_CONTROL: "",
      GOAL_PORT: String(port),
      GOAL_USER: USER,
      GOAL_LAND_ON: landOn,
      GOAL_STORE: join(root, "workstation.sqlite"),
      GOAL_WORKDIR: workdir,
      GOAL_RUNS: join(root, "runs"),
    }),
    port,
    readyLog: /ready on/,
    ready: "/api/flows",
    onOutput: (chunk) => writeFileSync(join(root, "server.log"), (log += chunk)),
  });
  defer(() => host.stop("SIGKILL"));
  const fsd = createClient({ userId: USER, baseUrl: host.origin });
  const session = await createWorkforceClient(fsd).ensureWorkerSession({ worker: fixture.filer });
  const flow = session.flowId ?? session.flowKind;
  const rows = async () => (await fsd.view(taskListViewRef(flow, BOARD), {}, { sessionId: session.id })).value;
  const titled = async (title: string) => (await rows()).find((row) => row.title === title);
  const send = async (action: string, input: unknown) => {
    const sent = await fsd.flow(flow).send(action, input as never, { sessionId: session.id });
    const end = await sent.wait({ timeoutMs: 60_000 });
    if (end.status !== "completed") throw new Error(`${action} ended ${end.status}`);
  };
  const task = (title: string, input: Place) => ({ title, goal: `${title}: ${fixture.goal}`, assignee: fixture.coder, ...(input === undefined ? {} : { input }) });
  return {
    github,
    workdir,
    titled,
    /** Have the teammate file it, on a turn of its own. */
    asTeammate: async (title: string, input: Place) => {
      await send("respond", { message: `FILE ${JSON.stringify(task(title, input))}` });
      const row = await titled(title);
      if (row === undefined) throw new Error(`the teammate's "${title}" isn't on the board`);
      return row;
    },
    /** File it as the user, through the board's own action. */
    asUser: async (title: string, input: Place) => {
      await send(taskActionName("createTask", BOARD), task(title, input));
      return (await titled(title))!;
    },
    answer: async (row: Row, done: boolean) => send(taskActionName("updateTask", BOARD), { id: row.id, answers: approvalOf(row)!.id, done }),
    /** The row once its first run is over, or `undefined` when none ever was. */
    ran: async (title: string) => {
      for (const end = Date.now() + 60_000; Date.now() < end; await sleep(500)) {
        const row = await titled(title);
        if (row !== undefined && (["done", "failed", "errored", "cancelled"].includes(row.status) || (row.status === "waiting" && row.run != null))) return row;
      }
      return titled(title);
    },
    commitsOn: (branch: string) => execFileSync("git", ["log", "--format=%s", branch], { cwd: workdir, encoding: "utf8" }).trim().split("\n"),
  };
}

await goal("workstation-lab › a wider place waits for your yes", { model: "n/a (scripted)", issue: "FIX-3462" })
  .control("no-hold", {
    patches: [{ module: "packages/workforce/src/conversation-board/board.ts", from: "waitingOnYes\\(pinned, checked\\?\\.confirm\\)", to: "waitingOnYes(pinned, undefined)" }],
    mustFail: ["a:waits", "a:untouched", "b:waits"],
    legs: ["a", "b"],
  })
  .setup(async ({ scratch, defer }) => {
    const [open, local] = await Promise.all([workstation(join(scratch, "open"), "pull-request", defer), workstation(join(scratch, "local"), "local-branch", defer)]);
    return { open, local };
  })
  .leg("a", "a teammate's task for a wider place waits on an approval that names the place, and nothing runs", async ({ open, local, over, check, equal, evidence }) => {
    const filed = [
      { at: open, title: "On my branch", input: { workIn: "current-branch" }, names: "your current branch" },
      { at: open, title: "On their PR", input: { pullRequest: THEIRS }, names: `#${THEIRS}` },
      { at: local, title: "A new PR", input: { landOn: "pull-request" }, names: "open a pull request" },
      { at: local, title: "On my PR", input: { pullRequest: YOURS }, names: `#${YOURS}` },
    ];
    for (const { at, title, input } of filed) await at.asTeammate(title, input);
    await sleep(QUIET_MS);
    const read = await Promise.all(filed.map(async (task) => ({ ...task, row: await task.at.titled(task.title) })));
    over("tasks filed for a wider place", read);
    for (const { title, names, row } of read) {
      const prompt = approvalOf(row)?.ask.prompt ?? "";
      if (check("waits", row?.status === "waiting" && row.run == null && prompt.includes(names), `"${title}" reads ${row?.status}, run ${JSON.stringify(row?.run ?? null)}, asking ${JSON.stringify(prompt)}`)) evidence(`"${title}" waits: ${prompt}`);
    }
    equal("untouched", [open.commitsOn("main"), local.commitsOn("main"), Object.keys(open.github.pullRequests()), Object.keys(local.github.pullRequests())], [["start"], ["start"], [String(YOURS), String(THEIRS)], [String(YOURS), String(THEIRS)]], "the user's branches and the pull requests");
  })
  .leg("b", "a yes starts it in the place it asked for, and a no ends it unrun", async ({ open, local, check, equal }) => {
    const mine = (await open.titled("On my branch"))!;
    const pr = (await local.titled("A new PR"))!;
    if (!check("waits", approvalOf(mine) !== undefined && approvalOf(pr) !== undefined, "leg a left no approval to answer")) return;
    await open.answer(mine, true);
    const ended = await open.ran("On my branch");
    check("runs", ended?.run != null && open.commitsOn("main").length === 2, `after the yes it reads ${ended?.status} (${ended?.error ?? "no error"}), main holds ${JSON.stringify(open.commitsOn("main"))}`);
    await local.answer(pr, false);
    const refused = await local.titled("A new PR");
    check("refused", refused?.status === "cancelled" && refused.run == null, `after the no it reads ${refused?.status}, run ${JSON.stringify(refused?.run ?? null)}`);
    equal("refused", Object.keys(local.github.pullRequests()), [String(YOURS), String(THEIRS)], "the pull requests after the no");
  })
  .leg("c", "a teammate's task for the folder's own place, a local branch, or the user's own pull request starts at once", async ({ open, over, check, evidence }) => {
    const filed: { title: string; input: Place }[] = [
      { title: "Anywhere", input: undefined },
      { title: "Kept local", input: { landOn: "local-branch" } },
      { title: "On your own PR", input: { pullRequest: YOURS } },
    ];
    for (const { title, input } of over("tasks filed for a place that isn't wider", filed)) {
      const row = await open.asTeammate(title, input);
      const ran = await open.ran(title);
      if (check("starts", approvalOf(row) === undefined && ran?.run != null, `"${title}" asked ${JSON.stringify(approvalOf(row)?.ask.prompt ?? null)} and reads ${ran?.status}, error ${ran?.error ?? "none"}`)) evidence(`"${title}" ran, unasked: ${ran?.status}`);
    }
  })
  .leg("d", "the user's own filing for a wider place starts with nothing asked", async ({ local, check }) => {
    const row = await local.asUser("Mine, on my branch", { workIn: "current-branch" });
    const ran = await local.ran("Mine, on my branch");
    check("starts", approvalOf(row) === undefined && ran?.run != null && local.commitsOn("main").length === 2, `it asked ${JSON.stringify(approvalOf(row)?.ask.prompt ?? null)} and reads ${ran?.status}, error ${ran?.error ?? "none"}`);
  })
  .run();
