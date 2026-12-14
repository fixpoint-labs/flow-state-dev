/**
 * Goal check: the coder a person picks in *Code with* is the coder their
 * conversation's coding tasks run on (FIX-2879). Against the Teammates lab
 * over HTTP, through the public client; the coders are scripted, Lead answers
 * on a real model. See goal.md for the contract.
 *
 * Each grade reads the stored task (`getTask`), the run's record (the run
 * session's `codingRun`) and the scripted coder's own answer, which names the
 * harness id, model and access it ran with. Never Lead's reply.
 *
 * Run:      pnpm tsx goals/teammates-lab/code-with-reaches-the-task/run.mts
 * Controls: GOAL_CONTROL=text-line | no-fill | use-carried | drop-ancestry | follow-pick, same command (goal.md → Controls).
 * `--list` prints the controls and the tags each must turn red.
 */
import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ClientHttpError } from "@flow-state-dev/client";
import { harnessModelsViewRef } from "@flow-state-dev/harness-manager/browser";
import { taskListViewRef } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient, ROSTER_FLOW, ROUTINE_VERBS } from "@flow-state-dev/workforce/browser";
import { goalTmpDir, loadFixture, repoPath, stopProcessGroup, type ModulePatch } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { itemsOf, signedInClient, sleep, startTeammates, type Fsd } from "../lab.mts";

const fixture = loadFixture<{ lead: string; coder: string; researcher: string; default: string; pick: string; other: string; planner: string; asks: string[]; again: string[]; named: string[]; routines: string[]; delegated: string[] }>(import.meta.url);
const RUNS = Number(process.env.GOAL_RUNS ?? 3);
const USER = "u_goal";
const INTRUDER = "u_other";
const CONFIG = repoPath("goals", "teammates-lab", "code-with-reaches-the-task", "lab.config.mts");
const BOARD = "tasks";
/** A request in one of these has ended; any other is still owed. */
const ENDED = new Set(["completed", "failed", "incomplete", "aborted", "interrupted", "cancelled"]);
const FILL = "packages/harness-manager/src/kit/code-with.ts";
const STAMP = "packages/workforce/src/conversation-board/held-task.ts";
const TASK_INPUT = "packages/harness-manager/src/kit/coding-task-input.ts";
/** What the plan run's task names, so the lab's plan harness knows the run that files below itself. */
const DELEGATE_MARK = "[hand-on]";
const PICK_READ = String.raw`codeWithSchema\.safeParse\(trace\.state\[CODE_WITH_FIELD\]\)`;

// The filler ignores the conversation's pick.
const NO_FILL: ModulePatch[] = [{ module: FILL, from: PICK_READ, to: "codeWithSchema.safeParse(undefined)" }];
// The filler reads the filing session's own copy, never the conversation's current pick.
const USE_CARRIED: ModulePatch[] = [{ module: FILL, from: PICK_READ, to: "codeWithSchema.safeParse((trace.through[0] ?? trace.state)[CODE_WITH_FIELD])" }];
// A task filed below a coding run carries none of the run's settings.
const DROP_ANCESTRY: ModulePatch[] = [{ module: STAMP, from: String.raw`if \(value !== undefined\) values\[name\] = value;`, to: "" }];
// A follow-up stores what any other filing would: the conversation's pick, whatever run it continues.
const FOLLOW_PICK: ModulePatch[] = [{ module: TASK_INPUT, from: String.raw`return \{ \.\.\.\(chain \?\? own\) \};`, to: "return { ...own };" }];

type Pick = { harness: string; model?: string };
type Row = { id: string; assignee?: string; status: string; run?: { sessionId: string } | null };
/** One coding task as the three reads show it: what the server stored on it, what its run froze, and what the scripted coder says it ran with. */
type Ran = { id: string; stored: Pick; record: Pick | undefined; report: Pick | undefined; plan: { stored: unknown; record: unknown; access: string | undefined } };
type Session = { id: string; flowKind: string; flowId?: string; state?: Record<string, unknown> };

const pick = <T,>(list: readonly T[]) => list[randomInt(0, list.length)]!;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const names = (ran: Ran) => `${ran.id} stored ${JSON.stringify(ran.stored)}, record ${JSON.stringify(ran.record)}, report ${JSON.stringify(ran.report)}, plan ${JSON.stringify(ran.plan)}`;
/** Whether all three reads of `ran` name `want`'s harness, and its model when it names one. */
const ranOn = (ran: Ran, want: Pick) =>
  [ran.stored, ran.record, ran.report].every((read) => read?.harness === want.harness && (want.model === undefined || read.model === want.model));

/** The lab's session `id`, read whole. */
const sessionOf = async (fsd: Fsd, id: string) => (await fsd.sessions.get(id)) as Session;
const flowOf = (session: Session) => session.flowId ?? session.flowKind;
/** The *Code with* pick session `id` holds, as the server stored it. */
const pickOn = async (fsd: Fsd, id: string) => (await sessionOf(fsd, id)).state?.codeWith as Pick | undefined;

/** Wait until none of the user's requests has been open for 20 s, eight minutes at most. */
async function quiet(fsd: Fsd): Promise<void> {
  for (let waited = 0, still = 0; waited < 8 * 60_000 && still < 20_000; waited += 2_000) {
    let running = 0;
    for (const { id } of (await fsd.sessions.list({ userId: USER })) as Array<{ id: string }>) {
      running += (await fsd.sessions.requests(id, { limit: 50 })).filter((request) => !ENDED.has(String(request.status))).length;
    }
    still = running === 0 ? still + 2_000 : 0;
    await sleep(2_000);
  }
}

/** One board action on `session`, and its output. */
async function act(fsd: Fsd, session: Session, action: string, input: unknown): Promise<any> {
  const sent = await fsd.flow(flowOf(session)).send(action, input, { sessionId: session.id });
  await sent.wait({ timeoutMs: 60_000 });
  const requests = await fsd.sessions.requests(session.id, { limit: 100, includeResultOutput: true });
  return requests.find((request) => request.id === sent.id)?.result?.output;
}

/** The coding tasks on `session`'s board, each read three ways. A task whose run hasn't answered yet is waited for, two minutes at most. */
async function codingTasks(fsd: Fsd, session: Session): Promise<Ran[]> {
  const rows = async () => {
    try {
      return ((await fsd.view(taskListViewRef(flowOf(session), BOARD), {}, { sessionId: session.id })).value as Row[]).filter((row) => row.assignee === fixture.coder);
    } catch (error) {
      // A session nothing was filed on has no board yet.
      if (error instanceof ClientHttpError && error.status === 422) return [];
      throw error;
    }
  };
  const read = async (row: Row): Promise<Ran> => {
    const whole = await act(fsd, session, `getTask_${BOARD}`, { id: row.id });
    const input = ((whole?.task ?? whole)?.input ?? {}) as { harness?: string; model?: unknown; plan?: unknown };
    const model = typeof input.model === "string" ? input.model : (input.model as { id?: string } | undefined)?.id;
    const runSession = row.run?.sessionId;
    const record = runSession === undefined ? undefined : ((await sessionOf(fsd, runSession)).state?.codingRun as (Pick & { plan?: unknown }) | undefined);
    const said = runSession === undefined ? "" : JSON.stringify(await itemsOf(fsd, runSession));
    const report = /Ran as (\S+), model (\S+), access (\S+?)\./.exec(said);
    return {
      id: row.id,
      stored: { harness: String(input.harness), ...(model === undefined ? {} : { model }) },
      record: record === undefined ? undefined : { harness: record.harness, ...(record.model === undefined ? {} : { model: typeof record.model === "string" ? record.model : (record.model as { id: string }).id }) },
      report: report === null ? undefined : { harness: report[1]!, ...(report[2] === "none" ? {} : { model: report[2]! }) },
      plan: { stored: input.plan, record: record?.plan, access: report?.[3] },
    };
  };
  let tasks: Ran[] = [];
  for (const until = Date.now() + 120_000; ; await sleep(2_000)) {
    tasks = await Promise.all((await rows()).map(read));
    if (tasks.every((task) => task.report !== undefined) || Date.now() > until) return tasks;
  }
}

/** Say `line` in `session` with the turn's `fields`, wait for the lab to go quiet, and return the coding tasks filed since. */
async function say(fsd: Fsd, session: Session, line: string, fields?: Record<string, unknown>): Promise<Ran[]> {
  const before = new Set((await codingTasks(fsd, session)).map((task) => task.id));
  await createWorkforceClient(fsd).send(session.id, line, fields === undefined ? {} : { fields });
  await quiet(fsd);
  return (await codingTasks(fsd, session)).filter((task) => !before.has(task.id));
}

/** What a refused write left: the outcome of the post, as a line that names no session. */
async function posted(fsd: Fsd, flow: string, sessionId: string, fields: Record<string, unknown>, line: string): Promise<string> {
  try {
    const sent = await fsd.flow(flow).send("respond", { message: line, fields }, { sessionId });
    const settled = await sent.result();
    return `settled ${settled.status}: ${JSON.stringify(settled.error ?? null)}`.replaceAll(sessionId, "<session>");
  } catch (error) {
    const said = error instanceof ClientHttpError ? `${error.status} ${JSON.stringify((error as { body?: unknown }).body ?? error.message)}` : String(error);
    return said.replaceAll(sessionId, "<session>");
  }
}

await goal("teammates-lab › the coder picked in Code with is the coder the task runs on", { model: "openai/gpt-6-luna", issue: "FIX-2879", needs: ["AI_GATEWAY_API_KEY"] })
  // The composer's old line: the coder goes in the message's words, and no `fields` are sent. A switch this driver reads, where the send is.
  .control("text-line", { mustFail: ["pick", "reload"] })
  // Every task runs on the default coder, so Reload and Words go red with it whenever Lead files there.
  .control("no-fill", { patches: NO_FILL, mustFail: ["pick", "no-person", "filed-task", "delegated"], alsoRed: ["reload", "words"] })
  .control("use-carried", { patches: USE_CARRIED, mustFail: ["filed-task"] })
  .control("drop-ancestry", { patches: DROP_ANCESTRY, mustFail: ["delegated"] })
  .control("follow-pick", { patches: FOLLOW_PICK, mustFail: ["follow-up"] })
  .it("the coder picked in Code with is the coder each coding task runs on", async ({ control, fail, over, evidence }) => {
    const CONTROL = control;
    const notes: string[] = [];
    const picked: string[] = [];
    const pickFailures: string[] = [];
    for (let n = 1; n <= RUNS; n += 1) {
      const failAt = (tag: string, what: string) => fail(tag, `run ${n} · ${what}`);
      const dir = goalTmpDir(`code-with-reaches-the-task-${n}`);
      // A coding run's checkout is cut from a commit: the working folder holds one.
      const workdir = join(dir, "workdir");
      mkdirSync(workdir, { recursive: true });
      writeFileSync(join(workdir, "README.md"), "# The team\n");
      // A run writes the question it needs answered under `.flow-state/data/harness-manager/ask`, which a checkout must ignore.
      writeFileSync(join(workdir, ".gitignore"), ".flow-state/data/\n");
      // The lab's own workers, with one change: the researcher may file tasks, so a filing below the conversation exists to grade.
      const tree = join(dir, "workforce");
      cpSync(repoPath("labs", "teammates", "workforce"), tree, { recursive: true });
      const researcher = join(tree, "teams", "teammates", "workers", "researcher", "WORKER.md");
      const declared = readFileSync(researcher, "utf8");
      if (!declared.includes("\ncolor: teal\n") || declared.includes("delegates:")) throw new Error("setup: the researcher's WORKER.md no longer has the line this goal adds `delegates: all` under");
      writeFileSync(researcher, declared.replace("\ncolor: teal\n", "\ncolor: teal\ndelegates: all\n"));
      const git = (...args: string[]) => execFileSync("git", ["-c", "user.email=goal@example.test", "-c", "user.name=Goal", ...args], { cwd: workdir });
      git("init", "-q");
      git("add", "-A");
      git("commit", "-q", "-m", "start");
      const gate = join(dir, "delegate-gate");
      const lab = await startTeammates(dir, USER, { GOAL_WORKERS_TREE: tree, GOAL_DELEGATE_MARK: DELEGATE_MARK, GOAL_DELEGATE_GATE: gate, GOAL_DELEGATE_ASK: pick(fixture.delegated), GOAL_DELEGATE_TO: fixture.researcher }, workdir, undefined, undefined, CONFIG);
      try {
        const me = signedInClient(USER, lab.origin);
        const workforce = createWorkforceClient(me);
        const lead = (await workforce.ensureWorkerSession({ worker: fixture.lead })) as Session;
        const models = (await me.view(harnessModelsViewRef(), { harness: fixture.pick })).value;
        if (models.list.status !== "models" || models.list.models.length < 2) throw new Error(`setup: ${fixture.pick} lists no two models: ${JSON.stringify(models)}`);
        // The model that isn't the harness's default: a task that names it was told to.
        const want: Pick = { harness: fixture.pick, model: models.list.models.find((model) => !model.isDefault)!.id };

        // ---- Refused: nothing a refused write names is stored, field or line ------------------------
        const refusals: Array<[string, Record<string, unknown>]> = [
          ["a server-written field", { codingRun: { harness: fixture.pick } }],
          ["an undeclared field", { coder: fixture.pick }],
          ["a value that doesn't parse", { codeWith: { harness: 7 } }],
          ["a harness that isn't filled", { codeWith: { harness: "no-such-harness" } }],
          ["a model its harness didn't list", { codeWith: { harness: fixture.pick, model: "no-such-model" } }],
        ];
        for (const [what, fields] of refusals) {
          const line = `refused-line-${randomInt(1e9)}`;
          const outcome = await posted(me, flowOf(lead), lead.id, fields, line);
          await quiet(me);
          if (/^settled completed/.test(outcome)) failAt("refused", `a send naming ${what} was taken (${outcome})`);
          if ((await pickOn(me, lead.id)) !== undefined) failAt("refused", `a send naming ${what} stored a pick: ${JSON.stringify(await pickOn(me, lead.id))}`);
          if (JSON.stringify(await itemsOf(me, lead.id)).includes(line)) failAt("refused", `a send naming ${what} stored its line`);
        }
        // A second principal: the answer an unknown session id gets (a read of one that was never made), and nothing stored.
        const them = signedInClient(INTRUDER, lab.origin);
        const line = `intruder-line-${randomInt(1e9)}`;
        const onMine = await posted(them, flowOf(lead), lead.id, { codeWith: { harness: fixture.pick } }, line);
        const never = `wks_${"0".repeat(40)}`;
        const onNone = await them.sessions.get(never).then(
          () => "read",
          (error: unknown) => (error instanceof ClientHttpError ? `${error.status} ${JSON.stringify((error as { body?: unknown }).body ?? error.message)}` : String(error)).replaceAll(never, "<session>"),
        );
        if (onMine !== onNone || !onMine.startsWith("404 ")) failAt("refused", `a second principal's post answered ${JSON.stringify(onMine)}; an unknown session answers ${JSON.stringify(onNone)}`);
        if ((await pickOn(me, lead.id)) !== undefined || JSON.stringify(await itemsOf(me, lead.id)).includes(line)) failAt("refused", "a second principal's post stored its pick or its line");

        // ---- Pick: one send carries the pick, and the task it files runs on it ----------------------
        const ask = pick(fixture.asks);
        const typed = CONTROL === "text-line" ? `${ask}\n\nCoding harness: ${fixture.pick}` : ask;
        const first = await say(me, lead, typed, CONTROL === "text-line" ? undefined : { codeWith: want });
        const lines = (await itemsOf(me, lead.id)).filter((item) => item.type === "message" && item.role === "user").map((item) => (item.content ?? []).map((part) => part.text ?? "").join(""));
        const why: string[] = [];
        if (first.length !== 1) why.push(`${first.length} coding tasks were filed, not one`);
        else if (!ranOn(first[0]!, want)) why.push(`the task didn't run on ${JSON.stringify(want)}: ${names(first[0]!)}`);
        if (lines.some((text) => text.includes("Coding harness:"))) why.push("the stored message carries a `Coding harness:` line");
        if (!lines.includes(typed)) why.push(`the stored message isn't the line typed: ${JSON.stringify(lines)}`);
        if (why.length === 0) picked.push(`run ${n}`);
        else pickFailures.push(`run ${n} · ${why.join("; ")}`);

        // ---- Reload: a fresh client reads the pick off the session; a send with no fields keeps it --
        const fresh = signedInClient(USER, lab.origin);
        const held = await pickOn(fresh, lead.id);
        if (!same(held, want)) failAt("reload", `a fresh client reads the session's pick as ${JSON.stringify(held)}, not ${JSON.stringify(want)}`);
        const second = await say(fresh, lead, pick(fixture.again));
        if (second.length === 0) notes.push(`run ${n}: Lead filed nothing on the second send`);
        for (const task of second) if (!ranOn(task, want)) failAt("reload", `a task filed by a send with no fields didn't run on the held pick: ${names(task)}`);

        // ---- Words: with another coder picked, naming Codex in words runs nothing on Codex ----------
        const other: Pick = { harness: fixture.other };
        await workforce.setSessionFields(lead.id, { codeWith: other });
        const worded = await say(me, lead, pick(fixture.named));
        for (const task of worded) {
          if ([task.stored, task.record, task.report].some((read) => read?.harness === fixture.pick)) failAt("words", `a task ran on ${fixture.pick}, named only in words: ${names(task)}`);
          else if (!ranOn(task, other)) failAt("words", `a task filed with ${fixture.other} picked didn't run on it: ${names(task)}`);
        }

        // ---- No person: a routine files in the conversation, and its task runs on the pick ----------
        const otherModels = (await me.view(harnessModelsViewRef(), { harness: fixture.other })).value;
        if (otherModels.list.status !== "models") throw new Error(`setup: ${fixture.other} lists no models: ${JSON.stringify(otherModels)}`);
        const away: Pick = { harness: fixture.other, model: otherModels.list.models.find((model) => !model.isDefault)!.id };
        await workforce.setSessionFields(lead.id, { codeWith: away });
        const roster = { ...((await me.flow(ROSTER_FLOW).createSession({})) as Session), flowKind: ROSTER_FLOW };
        const known = new Set((await codingTasks(me, lead)).map((task) => task.id));
        const saved = await act(me, roster, ROUTINE_VERBS.save, {
          name: `goal-routine-${randomInt(1e9)}`,
          trigger: { clock: { cron: "* * * * *" } },
          task: { filer: fixture.lead, assignee: fixture.coder, goal: pick(fixture.routines) },
        });
        if (saved?.ok !== true) throw new Error(`setup: the routine wasn't saved: ${JSON.stringify(saved)}`);
        // The served app's own clock fires it: due every minute, so a fire is a tick or two away.
        const firedNow = async () => (await codingTasks(me, lead)).filter((task) => !known.has(task.id));
        for (const until = Date.now() + 200_000; (await firedNow()).length === 0 && Date.now() < until; ) await sleep(3_000);
        const removed = await act(me, roster, ROUTINE_VERBS.delete, { id: saved.routine.id });
        if (removed?.ok !== true) throw new Error(`setup: the routine wasn't deleted: ${JSON.stringify(removed)}`);
        await quiet(me);
        const fired = await firedNow();
        if (fired.length === 0) failAt("no-person", "the routine filed no coding task in the conversation");
        for (const task of fired) if (!ranOn(task, away)) failAt("no-person", `a task the routine filed didn't run on the conversation's pick ${JSON.stringify(away)}: ${names(task)}`);

        // ---- Filed task: a filing below the conversation reads its current pick, not a copy ---------
        await workforce.setSessionFields(lead.id, { codeWith: { harness: fixture.default } });
        const filed = await act(me, lead, `createTask_${BOARD}`, { assignee: fixture.researcher, title: "Stand by", goal: "Reply with the one word ready. File nothing and change nothing." });
        let below: Session | undefined;
        for (const until = Date.now() + 180_000; below === undefined && Date.now() < until; await sleep(2_000)) {
          const row = ((await me.view(taskListViewRef(flowOf(lead), BOARD), {}, { sessionId: lead.id })).value as Row[]).find((r) => r.id === filed?.taskId);
          if (row?.run?.sessionId != null) below = await sessionOf(me, row.run.sessionId);
        }
        if (below === undefined) throw new Error(`setup: the researcher's task never got a session: ${JSON.stringify(filed)}`);
        await quiet(me);
        const filing = async (title: string) => {
          const before = new Set((await codingTasks(me, below!)).map((task) => task.id));
          const output = await act(me, below!, `createTask_${BOARD}`, { assignee: fixture.coder, title, goal: `${title}, and commit it.` });
          if (output?.ok !== true) throw new Error(`setup: the filing below the conversation was refused: ${JSON.stringify(output)}`);
          await quiet(me);
          return (await codingTasks(me, below!)).filter((task) => !before.has(task.id));
        };
        const under = await filing(`Add a line to FIRST-${randomInt(1e6)}.md`);
        if (under.length !== 1 || !ranOn(under[0]!, { harness: fixture.default })) failAt("filed-task", `under a ${fixture.default} pick, the filing below ran ${under.map(names).join(" | ") || "nothing"}`);
        await workforce.setSessionFields(lead.id, { codeWith: { harness: fixture.pick } });
        const moved = await filing(`Add a line to SECOND-${randomInt(1e6)}.md`);
        if (moved.length !== 1 || !ranOn(moved[0]!, { harness: fixture.pick })) failAt("filed-task", `after the pick moved to ${fixture.pick}, the next filing below ran ${moved.map(names).join(" | ") || "nothing"}`);

        // ---- Delegated: coding work filed below a plan run is a plan run on that run's harness ------
        await workforce.setSessionFields(lead.id, { codeWith: { harness: fixture.planner } });
        const parent = await act(me, lead, `createTask_${BOARD}`, { assignee: fixture.coder, title: "Plan the hand-over", goal: `${DELEGATE_MARK} Plan how HANDOVER.md gets added. Change nothing.` });
        if (parent?.ok !== true) throw new Error(`setup: the plan task wasn't filed: ${JSON.stringify(parent)}`);
        const leadRows = async () => (await me.view(taskListViewRef(flowOf(lead), BOARD), {}, { sessionId: lead.id })).value as Row[];
        // The plan run has started once its session holds what it runs with.
        let running: (Pick & { plan?: unknown }) | undefined;
        for (const until = Date.now() + 120_000; running === undefined && Date.now() < until; await sleep(500)) {
          const session = (await leadRows()).find((row) => row.id === parent.taskId)?.run?.sessionId;
          if (session != null) running = (await sessionOf(me, session)).state?.codingRun as typeof running;
        }
        // A control that breaks the pick breaks the parent too; the leg ends there, and the run's other grades still land.
        let lower: Ran[] = [];
        let followed = "not run";
        if (running?.harness !== fixture.planner || running.plan !== true) failAt("delegated", `a task filed with ${fixture.planner} picked isn't a plan run on it: ${JSON.stringify(running)}`);
        else {
        // The conversation's pick moves to a coder that writes, and only then does the plan run file: nothing but the run's own settings keeps the work a plan run.
        await workforce.setSessionFields(lead.id, { codeWith: { harness: fixture.pick } });
        const before = new Set([...(await leadRows()).map((row) => row.id), ...(await codingTasks(me, below)).map((task) => task.id)]);
        writeFileSync(gate, "");
        let handed: Row | undefined;
        for (const until = Date.now() + 120_000; handed?.run?.sessionId == null && Date.now() < until; await sleep(1_000)) {
          handed = (await leadRows()).find((row) => !before.has(row.id) && row.assignee === fixture.researcher);
        }
        if (handed?.run?.sessionId == null) throw new Error(`setup: the plan run's task for ${fixture.researcher} never got a session: ${JSON.stringify(handed)}`);
        await quiet(me);
        const delegate = await sessionOf(me, handed.run.sessionId);
        if (delegate.id === lead.id) throw new Error(`setup: ${fixture.researcher}'s task ran in the conversation, not a session of its own`);
        // Only what was filed below the plan run: the researcher's own board. Lead, woken by a report, may file on its own board too, and that runs on the conversation's pick, as **Pick** grades.
        lower = (await codingTasks(me, delegate)).filter((task) => !before.has(task.id));
        const planRun = (task: Ran) => ranOn(task, { harness: fixture.planner }) && task.plan.stored === true && task.plan.record === true && task.plan.access === "read-only";
        if (lower.length === 0) failAt("delegated", `${fixture.researcher}, asked by a plan run to file coding work, filed none`);
        for (const task of lower) if (!planRun(task)) failAt("delegated", `coding work filed below a plan run on ${fixture.planner} isn't a plan run on it: ${names(task)}`);

        // ---- Follow-up: a follow-up of the plan task continues its run, and stores the coder it runs on ----
        // Filed on Lead's board with the pick still on a coder that writes: only the chain's own settings name the plan harness.
        const planSession = (await leadRows()).find((row) => row.id === parent.taskId)!.run!.sessionId;
        const reportsIn = async () => [...JSON.stringify(await itemsOf(me, planSession)).matchAll(/Ran as (\S+), model (\S+), access (\S+?)\./g)];
        const ranBefore = (await reportsIn()).length;
        const more = await act(me, lead, `createTask_${BOARD}`, { followUpOf: parent.taskId, title: "Plan the hand-over's check", goal: "Now also plan how HANDOVER.md gets checked. Change nothing." });
        if (more?.ok !== true) throw new Error(`setup: the follow-up of the plan task wasn't filed: ${JSON.stringify(more)}`);
        let reports = await reportsIn();
        for (const until = Date.now() + 180_000; reports.length <= ranBefore && Date.now() < until; await sleep(2_000)) reports = await reportsIn();
        await quiet(me);
        const whole = await act(me, lead, `getTask_${BOARD}`, { id: more.taskId });
        const stored = ((whole?.task ?? whole)?.input ?? {}) as { harness?: string };
        const row = (await leadRows()).find((r) => r.id === more.taskId);
        const record = row?.run?.sessionId == null ? undefined : ((await sessionOf(me, row.run.sessionId)).state?.codingRun as (Pick & { plan?: unknown }) | undefined);
        // The first answer since the filing is this task's: a chain runs one task at a time, in the order filed.
        const report = reports[ranBefore];
        followed = `stored ${stored.harness}, record ${record?.harness}/plan ${String(record?.plan)}, report ${report?.[1]}/${report?.[3]}`;
        if (row?.run?.sessionId !== planSession) failAt("follow-up", `a follow-up of the plan task didn't continue its run: ${JSON.stringify(row)}`);
        else if (stored.harness !== fixture.planner || record?.harness !== fixture.planner || record.plan !== true || report?.[1] !== fixture.planner || report[3] !== "read-only") {
          failAt("follow-up", `a follow-up of a plan run on ${fixture.planner}, filed with ${fixture.pick} picked, doesn't store the coder it ran on: ${followed}`);
        }
        }

        notes.push(`run ${n}: pick ${first.map(names).join(" | ") || "no task"}; reload read ${JSON.stringify(held)}, ${second.length} task(s); words ${worded.length} task(s) ${worded.map((t) => t.report?.harness).join(",")}; routine ${fired.map((t) => `${t.report?.harness}/${t.report?.model}`).join(",") || "no task"}; below ${under[0]?.report?.harness} then ${moved[0]?.report?.harness}; delegated ${lower.map((t) => `${t.report?.harness}/${t.plan.access}`).join(",") || "no task"}; follow-up ${followed}`);
      } finally {
        stopProcessGroup(lab.child);
      }
    }
    // Pick turns on a real model choosing to file: two runs of three.
    const need = Math.min(2, RUNS);
    over("Pick runs graded", [...picked, ...pickFailures]);
    if (picked.length < need) {
      for (const why of pickFailures) fail("pick", why);
      fail("pick", `${picked.length} of ${RUNS} runs passed, fewer than ${need}`);
    }
    evidence(`${RUNS} run(s), Pick in ${picked.length}: ${notes.join("; ")}`);
  })
  .run();
