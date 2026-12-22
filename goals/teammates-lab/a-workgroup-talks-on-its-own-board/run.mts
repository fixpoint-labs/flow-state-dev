/**
 * Goal check for FIX-3311: in Teammates, on a real model, a workstream's act opens a workgroup of
 * writer, researcher and reviewer, and its members talk on one message board of their own, each
 * in a session of its own for it, and none of their long sessions gains any of it. See goal.md for
 * the contract.
 *
 * The lab serves its own config (`lab.config.mts`): the workstreams kit with one fixture
 * workstream, whose act opens the workgroup and starts it with a task for writer, filed by chief of
 * staff; and a flow whose `open` opens that workstream by key. Writer's task tells researcher a
 * launch date drawn per run and files reviewer a task naming the workgroup; researcher, woken in
 * its workgroup session, asks reviewer for a budget drawn per run. Graded on the message log, the
 * sessions on the board, each session's requests and the worker sessions view, never a tool's
 * return.
 *
 * Control (same command): `GOAL_CONTROL=no-workgroup`, a tell or ask to a member by id goes on the
 * pair's board, as before workgroups. Must FAIL *one board with three members*.
 *
 * Run: pnpm tsx goals/teammates-lab/a-workgroup-talks-on-its-own-board/run.mts
 */
import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, readEveryCollectionPage } from "@flow-state-dev/client";
import { createWorkforceClient, WORKER_MESSAGES_RESOURCE, workerMessageResourceStateSchema, workerSessionsViewRef } from "@flow-state-dev/workforce/browser";
import { assertPatched, describePatches, goalTmpDir, loadFixture, modulePatchEnv, REPO_ROOT, repoPath, runGoal, stopProcessGroup, type ModulePatch } from "../../lib/index.mts";
import { serveTeammatesFolder, sleep, teammatesFolder, type Fsd } from "../lab.mts";

const fixture = loadFixture<{
  writer: string;
  researcher: string;
  reviewer: string;
  lead: string;
  months: string[];
  vendors: string[];
  budgets: number[];
  kickoff: string;
  reviewerWorker: string;
}>(import.meta.url);

const CONTROL = process.env.GOAL_CONTROL ?? "";
const USER = "u_goal";
const CONFIG = repoPath("goals", "teammates-lab", "a-workgroup-talks-on-its-own-board", "lab.config.mts");
const LAB = repoPath("packages", "teammates");
const SETTLED = new Set(["completed", "failed", "incomplete", "aborted", "interrupted", "cancelled", "suspended"]);
const QUIET_MS = 15_000;
const STEP_MS = 10 * 60_000;
const MEMBERS = [fixture.writer, fixture.researcher, fixture.reviewer];

const SEND = "packages/workforce/src/messages/send-message.ts";
const CONTROLS: Record<string, ModulePatch[]> = {
  // Inside a workgroup's session, a tell or ask to a member by id goes on the pair's board, as before.
  "no-workgroup": [{ module: SEND, from: String.raw`const group = await workgroupWith\(ctx, to\);`, to: "const group = undefined;" }],
};
if (CONTROL !== "" && CONTROLS[CONTROL] === undefined) throw new Error(`unknown GOAL_CONTROL "${CONTROL}"; known: ${Object.keys(CONTROLS).join(", ")}`);
const patches = CONTROLS[CONTROL] ?? [];

const pick = <T,>(list: readonly T[]): T => list[randomInt(0, list.length)]!;
const short = (text: string) => JSON.stringify(text.length > 120 ? `${text.slice(0, 119)}…` : text);

/** Every request in any of the user's sessions has ended or waits on the user. */
async function settled(fsd: Fsd): Promise<boolean> {
  const all = (await fsd.sessions.list({ userId: USER })) as Array<{ id: string }>;
  for (const { id } of all) {
    const listed = await fsd.sessions.requests(id, { limit: 50 });
    if (listed.some((request) => !SETTLED.has(String(request.status)))) return false;
  }
  return true;
}

/** Wait until nothing has run for {@link QUIET_MS}; `false` when {@link STEP_MS} passed first. */
async function quiet(fsd: Fsd): Promise<boolean> {
  for (let waited = 0, still = 0; waited < STEP_MS; waited += 2_000) {
    still = (await settled(fsd)) ? still + 2_000 : 0;
    if (still >= QUIET_MS) return true;
    await sleep(2_000);
  }
  return false;
}

async function logRows(fsd: Fsd, sessionId: string) {
  return (await readEveryCollectionPage(fsd.resources, sessionId, WORKER_MESSAGES_RESOURCE))
    .flatMap((row) => {
      const parsed = workerMessageResourceStateSchema.safeParse(row.clientData);
      return parsed.success ? [parsed.data] : [];
    })
    .sort((a, b) => a.at - b.at);
}

await runGoal(async (failures, tell) => {
  const dir = goalTmpDir(`a-workgroup-talks-on-its-own-board-${CONTROL || "change"}`);
  const workdir = join(dir, "workdir");
  mkdirSync(join(workdir, "notes"), { recursive: true });
  execFileSync("git", ["init", "-q", workdir]);
  // Three facts drawn per run, one for each member to read.
  const day = 2 + randomInt(0, 26);
  const month = pick(fixture.months);
  const vendor = pick(fixture.vendors);
  const budget = pick(fixture.budgets);
  writeFileSync(join(workdir, "notes", "launch.md"), `# Launch\n\n- Launch date: ${day} ${month}\n`);
  writeFileSync(join(workdir, "notes", "vendor.md"), `# Packaging\n\n- Packaging vendor: ${vendor}\n`);
  writeFileSync(join(workdir, "notes", "budget.md"), `# Budget\n\n- Packaging budget: $${budget}\n`);
  const statesDate = (text: string) => new RegExp(`\\b${day}(st|nd|rd|th)?\\b`).test(text) && text.toLowerCase().includes(month.slice(0, 3).toLowerCase());
  const statesBudget = (text: string) => text.replace(/[,\s]/g, "").includes(String(budget));
  const statesVendor = (text: string) => text.toLowerCase().includes(vendor.split(" ")[0]!.toLowerCase());
  console.error(`goal: date ${day} ${month}; vendor ${vendor}; budget ${budget}; scratch ${dir}`);

  // The workers' tree, with a reviewer added and writer able to file on it.
  const tree = join(dir, "workforce");
  cpSync(join(LAB, "workforce"), tree, { recursive: true });
  const workers = join(tree, "teams", "teammates", "workers");
  mkdirSync(join(workers, "reviewer"), { recursive: true });
  writeFileSync(join(workers, "reviewer", "WORKER.md"), fixture.reviewerWorker);
  const writerFile = join(workers, "writer", "WORKER.md");
  const writerText = readFileSync(writerFile, "utf8");
  const withDelegate = writerText.replace(/^---\n/, `---\ndelegates: [${fixture.reviewer}]\n`);
  if (withDelegate === writerText) throw new Error("setup: writer's file has no frontmatter to add a delegate to");
  writeFileSync(writerFile, withDelegate);

  const fill = (text: string) => text.replaceAll("{researcher}", fixture.researcher).replaceAll("{reviewer}", fixture.reviewer);
  const mark = join(dir, "patched.txt");
  if (patches.length > 0) console.error(`GOAL_CONTROL=${CONTROL} patches:\n${describePatches(patches, REPO_ROOT)}`);
  const env = teammatesFolder(workdir, join(dir, "home"), {
    TEAMMATES_USER: USER,
    GOAL_WORKERS_TREE: tree,
    GOAL_MEMBERS: MEMBERS.join(","),
    GOAL_LEAD: fixture.lead,
    GOAL_KICKOFF: fill(fixture.kickoff),
    ...(patches.length > 0 ? modulePatchEnv(patches, REPO_ROOT, mark) : {}),
  });
  execFileSync("git", ["-C", workdir, "add", "notes"]);
  execFileSync("git", ["-C", workdir, "-c", "user.name=goal", "-c", "user.email=goal@example.com", "commit", "-qm", "notes"]);
  const lab = await serveTeammatesFolder({ workdir, env, port: 46_000 + randomInt(0, 9_000), config: CONFIG, log: join(dir, "server.log") });
  if (lab.exited !== undefined) throw new Error(`setup: Teammates exited (${lab.exited}); log tail:\n${lab.log().slice(-2000)}`);
  const evidence: string[] = [];
  try {
    const me = createClient({ userId: USER, baseUrl: lab.origin });
    const team = createWorkforceClient(me);
    const longs = new Map<string, string>();
    for (const worker of MEMBERS) longs.set(worker, (await team.ensureWorkerSession({ worker })).id);

    // ---- the app's event opens the workstream; its act opens the workgroup ----------------------
    const opener = (await me.flow("goal-launch").createSession({})) as { id: string };
    await me.flow("goal-launch").send("open", { key: `launch-${randomInt(0, 1e9)}` }, { sessionId: opener.id });
    if (!(await quiet(me))) failures.push(`still working after ${STEP_MS / 60_000} minutes`);

    // The log is user-scoped and declared on the workers' flows, so it reads through a long session.
    const rows = await logRows(me, longs.get(fixture.writer)!);
    console.error(`messages:\n  ${rows.map((row) => `${row.from}>${row.to} [${row.messageBoardId ?? "no board"} ${row.status}] ${short(row.text)}`).join("\n  ")}`);
    const between = rows.filter((row) => MEMBERS.includes(row.from) && MEMBERS.includes(row.to));
    tell.over("messages between the members", between);
    evidence.push(...between.map((row) => `${row.from}>${row.to} [${row.messageBoardId ?? "no board"}] ${short(row.text)}`));

    // ---- one board with three members ----------------------------------------------------------
    const boards = [...new Set(between.map((row) => row.messageBoardId ?? "no board"))];
    const board = boards.find((id) => id.startsWith("workgroup:"));
    if (board === undefined || boards.length !== 1) failures.push(`one board with three members · the members' messages are on ${boards.join(", ") || "nothing"}`);
    const on = new Map<string, string>();
    if (board !== undefined) {
      for (const worker of MEMBERS) {
        const session = await team.findWorkerSession({ worker, messageBoardId: board });
        if (session === undefined) failures.push(`one board with three members · ${worker} has no session on ${board}`);
        else on.set(worker, session.id);
      }
    }

    // ---- the tell, the question from researcher's workgroup session, and its answer -------------
    const told = between.find((row) => row.from === fixture.writer && row.to === fixture.researcher && row.inReplyTo === undefined && statesDate(row.text));
    if (told === undefined) failures.push(`writer's tell · no message from writer to researcher states the date (${day} ${month})`);
    const asked = between.find((row) => row.from === fixture.researcher && row.to === fixture.reviewer && row.deadlineAt !== undefined);
    if (asked === undefined) failures.push("researcher's ask · researcher put no question to reviewer");
    else if (on.get(fixture.researcher) !== undefined && asked.fromSession !== on.get(fixture.researcher)) {
      failures.push(`researcher's ask · it came from ${asked.fromSession}, not researcher's workgroup session`);
    }
    const answered = asked === undefined ? undefined : between.find((row) => row.from === fixture.reviewer && row.inReplyTo === asked.id);
    if (asked !== undefined && answered === undefined) failures.push("reviewer's answer · no answer to researcher's question");
    if (answered !== undefined && !statesBudget(answered.text)) failures.push(`reviewer's answer · it doesn't state the budget (${budget}): ${short(answered.text)}`);
    for (const [what, row] of [["writer's tell", told], ["researcher's ask", asked], ["reviewer's answer", answered]] as const) {
      if (row !== undefined && board !== undefined && row.messageBoardId !== board) failures.push(`${what} · on ${row.messageBoardId ?? "no board"}, not ${board}`);
    }
    // Researcher's turn there states a fact another member posted.
    if (told !== undefined && !between.some((row) => row.from === fixture.researcher && row.at > told.at && (statesDate(row.text) || statesBudget(row.text)))) {
      failures.push("researcher's turn on the board stated neither writer's date nor reviewer's budget");
    }

    // ---- the task for reviewer ran in reviewer's workgroup session ------------------------------
    const reviewerOn = on.get(fixture.reviewer);
    const writerOn = on.get(fixture.writer);
    if (writerOn !== undefined) {
      const ran = (await me.sessions.requests(writerOn, { limit: 50 })).filter((request) => request.actionName === "onTaskReceived");
      if (ran.length === 0) failures.push("the workgroup's first task · writer's workgroup session ran no task");
      const turns = await me.sessions.requests(writerOn, { limit: 50 });
      evidence.push(`writer's workgroup session: ${turns.map((request) => request.actionName).join(", ")}`);
    }
    if (reviewerOn !== undefined) {
      const ran = (await me.sessions.requests(reviewerOn, { limit: 50 })).filter((request) => request.actionName === "onTaskReceived");
      if (ran.length === 0) failures.push("the task for reviewer · reviewer's workgroup session ran no task");
      const result = JSON.stringify(ran.map((request) => (request as { output?: unknown }).output ?? null));
      evidence.push(`reviewer's task requests: ${ran.length}${statesVendor(result) ? " (names the vendor)" : ""}`);
    }

    // ---- no long session gains a message or a turn ----------------------------------------------
    for (const [worker, long] of longs) {
      const turns = (await me.sessions.requests(long, { limit: 50 })) as Array<{ actionName?: string }>;
      if (turns.length > 0) failures.push(`no long session gains a turn · ${worker}'s long session ran ${turns.map((t) => t.actionName).join(", ")}`);
    }
    // ---- the worker sessions view lists none of the three -------------------------------------
    for (const [worker, session] of on) {
      const listed = (await me.view(workerSessionsViewRef(), { worker })).value as Array<{ id: string }>;
      if (listed.some((entry) => entry.id === session)) failures.push(`the worker sessions view lists ${worker}'s workgroup session`);
    }
  } finally {
    stopProcessGroup(lab.child);
  }
  if (patches.length > 0) assertPatched(patches, REPO_ROOT, mark);
  return { failures, evidence: `${CONTROL === "" ? "" : `control ${CONTROL}: `}${evidence.join(" | ")}` };
});
