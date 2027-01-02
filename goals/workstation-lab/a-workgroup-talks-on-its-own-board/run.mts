/**
 * Goal check for FIX-3311: in Workstation, on a real model, a work item's act opens a workgroup of
 * writer, researcher and reviewer, and its members talk on one message board of their own, each
 * in a session of its own for it, and none of their long sessions gains any of it. See goal.md for
 * the contract.
 *
 * The lab serves its own config (`lab.config.mts`): a work item type whose one milestone opens the
 * workgroup and starts it with a task for writer, filed by chief of staff. Writer's task tells researcher a
 * launch date drawn per run and files reviewer a task naming the workgroup; researcher, woken in
 * its workgroup session, asks reviewer for a budget drawn per run. Graded on the message log, the
 * sessions on the board, each session's requests and the worker sessions view, never a tool's
 * return.
 *
 * Control (same command): `GOAL_CONTROL=no-workgroup`, a tell or ask to a member by id goes on the
 * pair's board, as before workgroups. Must fail `board`.
 *
 * Run: pnpm tsx goals/workstation-lab/a-workgroup-talks-on-its-own-board/run.mts
 */
import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, readEveryCollectionPage } from "@flow-state-dev/client";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import { workItemView } from "@flow-state-dev/work-items/browser";
import { createWorkforceClient, WORKER_MESSAGES_RESOURCE, workerMessageResourceStateSchema, workerSessionsViewRef } from "@flow-state-dev/workforce/browser";
import { goal } from "../../lib/goal.mts";
import { loadFixture, repoPath, stopProcessGroup } from "../../lib/index.mts";
import { serveWorkstationFolder, sleep, workstationFolder, type Fsd } from "../lab.mts";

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

const USER = "u_goal";
const CONFIG = repoPath("goals", "workstation-lab", "a-workgroup-talks-on-its-own-board", "lab.config.mts");
const LAB = repoPath("packages", "workstation");
const SETTLED = new Set(["completed", "failed", "incomplete", "aborted", "interrupted", "cancelled", "suspended"]);
const QUIET_MS = 15_000;
const STEP_MS = 10 * 60_000;
const MEMBERS = [fixture.writer, fixture.researcher, fixture.reviewer];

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

await goal("workstation-lab › a workgroup talks on its own board", { model: "the lab's default", issue: "FIX-3311", needs: ["AI_GATEWAY_API_KEY"] })
  // Inside a workgroup's session, a tell or ask to a member by id goes on the pair's board, as before.
  .control("no-workgroup", {
    patches: [{ module: "packages/workforce/src/messages/send-message.ts", from: String.raw`const group = await workgroupWith\(ctx, to\);`, to: "const group = undefined;" }],
    mustFail: ["board"],
    // Writer's tell leaves the workgroup, so researcher is never woken in a session there, and whatever
    // it then asks reviewer, and the answer, are off the workgroup's board too. With no `askSession` on a
    // pair's board the question goes unasked, so writer or chief of staff may chase it with a message
    // addressed to the one session of researcher's it is shown: the long one.
    alsoRed: ["sessions", "tell", "ask", "answer", "long-sessions"],
  })
  .setup(async ({ scratch: dir, say, defer }) => {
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
    say(`date ${day} ${month}; vendor ${vendor}; budget ${budget}; scratch ${dir}`);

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
    const env = workstationFolder(workdir, join(dir, "home"), {
      WORKSTATION_USER: USER,
      GOAL_WORKERS_TREE: tree,
      GOAL_MEMBERS: MEMBERS.join(","),
      GOAL_LEAD: fixture.lead,
      GOAL_KICKOFF: fill(fixture.kickoff),
    });
    execFileSync("git", ["-C", workdir, "add", "notes"]);
    execFileSync("git", ["-C", workdir, "-c", "user.name=goal", "-c", "user.email=goal@example.com", "commit", "-qm", "notes"]);
    const lab = await serveWorkstationFolder({ workdir, env, port: 46_000 + randomInt(0, 9_000), config: CONFIG, log: join(dir, "server.log") });
    defer(() => stopProcessGroup(lab.child));
    if (lab.exited !== undefined) throw new Error(`setup: Workstation exited (${lab.exited}); log tail:\n${lab.log().slice(-2000)}`);
    return { origin: lab.origin, day, month, budget, statesDate, statesBudget, statesVendor };
  })
  .it("the workgroup's members talk on its board, each in a session of its own", async ({ origin, day, month, budget, statesDate, statesBudget, statesVendor, check, fail, over, evidence, say }) => {
    const me = createClient({ userId: USER, baseUrl: origin });
    const team = createWorkforceClient(me);
    const longs = new Map<string, string>();
    for (const worker of MEMBERS) longs.set(worker, (await team.ensureWorkerSession({ worker })).id);

    // ---- the item is started; its orchestrator's act opens the workgroup ------------------------
    const act = async (action: string, input: unknown) => {
      const settled = await (await me.flow("work-item").send(action, input, { sessionId: oneOffSessionId() })).result({ timeoutMs: 60_000 });
      const output = settled.output as { item?: { key: string }; refused?: string };
      if (output?.item == null) throw new Error(`setup: ${action}: ${JSON.stringify(output?.refused ?? settled.error)}`);
      return output.item;
    };
    const { key } = await act("add", { type: "launch", title: "The launch" });
    await act("press", { type: "launch", key, press: "start" });
    check("settled", await quiet(me), `still working after ${STEP_MS / 60_000} minutes`);

    // The workgroup's board is named for the session that opened it, so it is known whatever the members did.
    const { value: item } = await me.view(workItemView(), { type: "launch", key });
    const board = item?.history.map(({ what }) => /opened (workgroup:\S+)/.exec(what)?.[1]).find((found) => found !== undefined);
    if (board === undefined) throw new Error(`setup: the item never opened its workgroup: ${JSON.stringify(item)}`);
    const on = new Map<string, string>();
    for (const worker of MEMBERS) {
      const session = await team.findWorkerSession({ worker, messageBoardId: board });
      if (session === undefined) fail("sessions", `${worker} has no session on ${board}`);
      else on.set(worker, session.id);
    }

    // The log is user-scoped and declared on the workers' flows, so it reads through a long session.
    const rows = await logRows(me, longs.get(fixture.writer)!);
    say(`messages:\n  ${rows.map((row) => `${row.from}>${row.to} [${row.messageBoardId ?? "no board"} ${row.status}] ${short(row.text)}`).join("\n  ")}`);
    const between = rows.filter((row) => MEMBERS.includes(row.from) && MEMBERS.includes(row.to));

    // ---- one board with three members ----------------------------------------------------------
    // Graded on what the members send from their workgroup sessions. Chief of staff filed the first
    // task from its own session, and hears it settle there: it may go on to message a member itself,
    // and what that member then sends belongs on a pair's board.
    const sent = over("messages sent from the workgroup's sessions", between.filter((row) => row.fromSession !== undefined && [...on.values()].includes(row.fromSession)));
    for (const row of sent) evidence(`${row.from}>${row.to} [${row.messageBoardId ?? "no board"}] ${short(row.text)}`);
    const boards = [...new Set(sent.map((row) => row.messageBoardId ?? "no board"))];
    check("board", boards.length === 1 && boards[0] === board, `the messages sent from the workgroup's sessions are on ${boards.join(", ")}, not ${board} alone`);

    // ---- the tell, the question from researcher's workgroup session, and its answer -------------
    const told = between.find((row) => row.from === fixture.writer && row.to === fixture.researcher && row.inReplyTo === undefined && statesDate(row.text));
    check("tell", told !== undefined, `no message from writer to researcher states the date (${day} ${month})`);
    const asked = between.find((row) => row.from === fixture.researcher && row.to === fixture.reviewer && row.deadlineAt !== undefined);
    if (asked === undefined) fail("ask", "researcher put no question to reviewer");
    else if (on.get(fixture.researcher) !== undefined && asked.fromSession !== on.get(fixture.researcher)) {
      fail("ask", `it came from ${asked.fromSession}, not researcher's workgroup session`);
    }
    const answered = asked === undefined ? undefined : between.find((row) => row.from === fixture.reviewer && row.inReplyTo === asked.id);
    check("answer", asked === undefined || answered !== undefined, "no answer to researcher's question");
    if (answered !== undefined) check("answer", statesBudget(answered.text), `it doesn't state the budget (${budget}): ${short(answered.text)}`);
    for (const [tag, row] of [["tell", told], ["ask", asked], ["answer", answered]] as const) {
      if (row !== undefined && row.messageBoardId !== board) fail(tag, `on ${row.messageBoardId ?? "no board"}, not ${board}`);
    }
    // Researcher's turn there states a fact another member posted.
    const researcherOn = on.get(fixture.researcher);
    if (researcherOn !== undefined) {
      const said = JSON.stringify((await me.sessions.requests(researcherOn, { limit: 50, includeResultOutput: true })).map((request) => (request as { result?: unknown }).result ?? null));
      check("turn", statesDate(said) || statesBudget(said), "researcher's turns in its workgroup session state neither writer's date nor reviewer's budget");
    }

    // ---- the task for reviewer ran in reviewer's workgroup session ------------------------------
    const reviewerOn = on.get(fixture.reviewer);
    const writerOn = on.get(fixture.writer);
    if (writerOn !== undefined) {
      const ran = (await me.sessions.requests(writerOn, { limit: 50 })).filter((request) => request.actionName === "onTaskReceived");
      if (ran.length === 0) fail("first-task", "writer's workgroup session ran no task");
      const turns = await me.sessions.requests(writerOn, { limit: 50 });
      evidence(`writer's workgroup session: ${turns.map((request) => request.actionName).join(", ")}`);
    }
    if (reviewerOn !== undefined) {
      const ran = (await me.sessions.requests(reviewerOn, { limit: 50, includeResultOutput: true })).filter((request) => request.actionName === "onTaskReceived");
      if (ran.length === 0) fail("reviewer-task", "reviewer's workgroup session ran no task");
      const result = JSON.stringify(ran.map((request) => (request as { result?: unknown }).result ?? null));
      evidence(`reviewer's task requests: ${ran.length}${statesVendor(result) ? " (names the vendor)" : ""}`);
    }

    // ---- no long session gains a message or a turn ----------------------------------------------
    for (const [worker, long] of longs) {
      const turns = (await me.sessions.requests(long, { limit: 50 })) as Array<{ actionName?: string }>;
      if (turns.length > 0) fail("long-sessions", `${worker}'s long session ran ${turns.map((t) => t.actionName).join(", ")}`);
    }
    // ---- the worker sessions view lists none of the three -------------------------------------
    for (const [worker, session] of on) {
      const listed = (await me.view(workerSessionsViewRef(), { worker })).value as Array<{ id: string }>;
      if (listed.some((entry) => entry.id === session)) fail("sessions-view", `the worker sessions view lists ${worker}'s workgroup session`);
    }
  })
  .run();
