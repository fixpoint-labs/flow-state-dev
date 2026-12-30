/**
 * Goal check: a worker asks the person with one tool, `askUser`, and the
 * person gets exactly one Inbox card per question, whichever way the worker
 * waited: a stop in a turn with no task, a task's own hold midway, or a
 * question put on a task as it is filed. Each answer reaches a turn that
 * states it. And a worker puts a quick question to a teammate with
 * `askSession`: the answer comes back to the asking turn through the pair's
 * message board, neither long session gains the exchange, and the Inbox
 * gains nothing. See goal.md for the contract.
 *
 * Over the Workstation lab's HTTP API, one long conversation with the chief of
 * staff. Graded on the Inbox (Workforce's inbox view), the board and each
 * session's items, never on a prompt or a tool's return.
 *
 * Legs 1–4, one per way of asking; `GOAL_LEGS=1,4` runs a subset. Each
 * failure is tagged `<leg>:<what>` (`1:one-card`, `4:no-card`, …).
 *
 * Controls (same command): `GOAL_CONTROL=no-ask-user`, no turn is offered
 * `askUser` and a filing drops its `askUser` field, as on `main`;
 * `GOAL_CONTROL=session-on-user-stop`, `askSession` stops for the user
 * (`ctx.suspendForUser`) before it waits. `--list` prints the tags each must
 * turn red.
 *
 * Run: pnpm tsx goals/task-board/one-ask-to-a-person-or-a-session/run.mts
 */
import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, readEveryCollectionPage } from "@flow-state-dev/client";
import { createInboxClient, type InboxHold } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient, inboxViewRef, WORKER_MESSAGES_RESOURCE, workerMessageResourceStateSchema } from "@flow-state-dev/workforce/browser";
import { loadFixture, pairBoard, stopProcessGroup } from "../../lib/index.mts";
import { goal, type LegContext } from "../../lib/goal.mts";
import { sleep } from "../../lib/time.mts";
import { itemsOf, serveWorkstationFolder, workstationFolder, type Fsd } from "../../workstation-lab/lab.mts";

const fixture = loadFixture<{
  lead: string;
  writer: string;
  researcher: string;
  cities: string[];
  tones: string[];
  regions: string[];
  months: string[];
  noTask: string;
  taskTurn: string;
  filing: string;
  quickFact: string;
}>(import.meta.url);

const USER = "u_goal";
/** A request in one of these has ended, or waits on the user; any other is still working. */
const SETTLED = new Set(["completed", "failed", "incomplete", "aborted", "interrupted", "cancelled", "suspended"]);
const QUIET_MS = 15_000;
const STEP_MS = 6 * 60_000;

const pick = <T,>(list: readonly T[]): T => list[randomInt(0, list.length)]!;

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

type Card = InboxHold<unknown> & { task: { taskId: string; assignee: string | null } | null };
type BoardTask = { id: string; status: string; assignee: string | null; startedAt: number | null; run: { sessionId: string } | null };

/** The Inbox as the user sees it: one card per open hold, each with the task it holds; and every board task. */
async function inbox(fsd: Fsd): Promise<{ cards: Card[]; tasks: BoardTask[] }> {
  const view = (await fsd.view(inboxViewRef, { done: true })).value as unknown as {
    items: Array<{ task: Card["task"]; holds: InboxHold<unknown>[] }>;
    tasks: BoardTask[];
  };
  return { cards: view.items.flatMap((item) => item.holds.map((hold) => ({ ...hold, task: item.task }))), tasks: view.tasks };
}

/** The message log, as the user reads it, oldest first. */
async function logRows(fsd: Fsd, sessionId: string) {
  return (await readEveryCollectionPage(fsd.resources, sessionId, WORKER_MESSAGES_RESOURCE))
    .flatMap((row) => {
      const parsed = workerMessageResourceStateSchema.safeParse(row.clientData);
      return parsed.success ? [parsed.data] : [];
    })
    .sort((a, b) => a.at - b.at);
}

/** The assistant's words in a session, from item `from` on. */
async function said(fsd: Fsd, sessionId: string, from = 0): Promise<string> {
  return (await itemsOf(fsd, sessionId))
    .slice(from)
    .filter((item) => item.type === "message" && item.role === "assistant")
    .map((item) => (item.content ?? []).map((part) => part.text ?? "").join(""))
    .join("\n");
}

const names = (text: string, word: string) => text.toLowerCase().includes(word.toLowerCase().replace(/^the /, ""));
const short = (text: string) => JSON.stringify(text.length > 160 ? `${text.slice(0, 159)}…` : text);

await goal("task-board › one ask to a person or a session", { model: "the lab's default", issue: "FIX-3300" })
  // Neither surface this change adds: no turn is offered askUser, and a filing's askUser is dropped.
  .control("no-ask-user", {
    patches: [
      { module: "packages/workforce/src/conversation-board/user-waits.ts", from: String.raw`return \(await ask\.offered\(ctx\)\) \? \[ask\.tool\] : \[\];`, to: "return [];" },
      {
        module: "packages/orchestration/src/skills/task-tools-mixin.ts",
        from: String.raw`\.\.\.\(input\.askUser !== (?:undefined|void 0) \? \{ askUser: ownQuestionsOf\(input\.askUser, (?:undefined|void 0)\) \} : \{\}\),`,
        to: "...({}),",
      },
    ],
    mustFail: ["1:one-card", "2:one-card", "3:one-card"],
    legs: ["1", "2", "3"],
  })
  // askSession stops for the user, as every ask did in the epic's first wording: a user stop the Inbox lists.
  .control("session-on-user-stop", {
    patches: [
      {
        module: "packages/workforce/src/messages/session-question.ts",
        from: String.raw`writeSentLine\(ctx, \{ \.\.\.line, wait: \{ status: "waiting" \} \}\);`,
        to: '$& await ctx.suspendForUser({ kind: "input", prompt: input.prompt });',
      },
    ],
    mustFail: ["4:no-card"],
    // Stopped for the user, the ask never reaches researcher as a waited-on question, so its answer never reaches the turn.
    alsoRed: ["4:one-ask", "4:states-fact"],
    legs: ["4"],
  })
  .setup(async ({ scratch: dir, defer, evidence }) => {
    const workdir = join(dir, "workdir");
    const city = pick(fixture.cities);
    const tone = pick(fixture.tones);
    const region = pick(fixture.regions);
    // Step 4's fact: in the working folder, which researcher reads and the chief of staff can't.
    const day = 2 + randomInt(0, 26);
    const month = pick(fixture.months);
    mkdirSync(join(workdir, "notes"), { recursive: true });
    execFileSync("git", ["init", "-q", workdir]);
    writeFileSync(join(workdir, "notes", "launch.md"), `# Launch\n\n- Launch date: ${day} ${month}\n- Owner: the launch team\n`);
    const statesDate = (text: string) => new RegExp(`\\b${day}(st|nd|rd|th)?\\b`).test(text) && text.toLowerCase().includes(month.slice(0, 3).toLowerCase());
    console.error(`goal: city ${city}; tone ${tone}; region ${region}; date ${day} ${month}; scratch ${dir}`);
    evidence(`city ${city}, tone ${tone}, region ${region}, date ${day} ${month}`);

    // A control's patches reach the server through the environment it inherits.
    const env = workstationFolder(workdir, join(dir, "home"), { WORKSTATION_USER: USER });
    // Committed, so the project source tools list it.
    execFileSync("git", ["-C", workdir, "add", "notes"]);
    execFileSync("git", ["-C", workdir, "-c", "user.name=goal", "-c", "user.email=goal@example.com", "commit", "-qm", "notes"]);
    const lab = await serveWorkstationFolder({ workdir, env, port: 46_000 + randomInt(0, 9_000), log: join(dir, "server.log") });
    defer(() => stopProcessGroup(lab.child));
    if (lab.exited !== undefined) throw new Error(`setup: Workstation exited (${lab.exited}); log tail:\n${lab.log().slice(-2000)}`);

    const me = createClient({ userId: USER, baseUrl: lab.origin });
    const answers = createInboxClient(me);
    const lead = await createWorkforceClient(me).ensureWorkerSession({ worker: fixture.lead });
    const flow = me.flow(lead.flowId ?? lead.flowKind);

    /** Send `line`, wait, and return the cards the Inbox gained. */
    const send = async ({ fail, evidence }: LegContext, line: string): Promise<Card[]> => {
      const before = new Set((await inbox(me)).cards.map((card) => card.id));
      await flow.send("respond", { message: line }, { sessionId: lead.id });
      if (!(await quiet(me))) fail("settled", `still working after ${STEP_MS / 60_000} minutes`);
      const gained = (await inbox(me)).cards.filter((card) => !before.has(card.id));
      const shown = gained.map((card) => `${card.task?.assignee ?? "no task"} · ${card.ask.kind}: ${short(card.ask.prompt)}`).join("; ") || "none";
      evidence(`cards: ${shown}`);
      console.error(`the Inbox gained ${shown}`);
      return gained;
    };
    /** Send `line`, wait, and return the one card it opened, or fail naming what the Inbox gained. */
    const ask = async (ctx: LegContext, line: string): Promise<Card | undefined> => {
      const gained = await send(ctx, line);
      const shown = gained.map((card) => `${card.task?.assignee ?? "no task"} · ${card.ask.kind}: ${short(card.ask.prompt)}`).join("; ") || "none";
      if (gained.length !== 1) {
        ctx.fail("one-card", `wanted exactly one Inbox card, the Inbox gained ${gained.length} (${shown})`);
        return undefined;
      }
      return gained[0];
    };
    /** Answer `card` from the Inbox, as the user, and wait. */
    const answer = async ({ fail }: LegContext, card: Card, value: string) => {
      const kind = card.ask.kind;
      const given = kind === "question" ? { text: value } : kind === "approval" ? { approved: true, note: value } : { value };
      await answers.answerOne(card, given as never);
      if (!(await quiet(me))) fail("settled", `still working ${STEP_MS / 60_000} minutes after the answer`);
    };
    /** The task a card holds, read again off the board. */
    const taskOf = async (card: Card) => (await inbox(me)).tasks.find((task) => task.id === card.task?.taskId);
    /** The task a card holds once it ends, or as it stands after {@link STEP_MS}: an answered hold's turn may start after the quiet. */
    const endedTaskOf = async (card: Card) => {
      for (let waited = 0; waited < STEP_MS; waited += 2_000) {
        const task = await taskOf(card);
        if (task === undefined || ["done", "failed", "cancelled"].includes(task.status)) return task;
        await sleep(2_000);
      }
      return taskOf(card);
    };
    return { me, lead, city, tone, region, day, month, statesDate, send, ask, answer, taskOf, endedTaskOf };
  })
  .leg("1", "no task: a stop the Inbox lists with no task; the answer resumes the turn in place", async ({ me, lead, city, ask, answer, check, evidence, ...ctx }) => {
    const from = (await itemsOf(me, lead.id)).length;
    const card = await ask({ ...ctx, check, evidence }, fixture.noTask);
    if (card === undefined) return;
    check("no-task", card.task === null, `the card holds ${card.task?.assignee}'s task ${card.task?.taskId}`);
    check("input", card.ask.kind === "input", `wanted a stop for input; the card is ${card.ask.kind}`);
    await answer({ ...ctx, check, evidence }, card, city);
    const reply = await said(me, lead.id, from);
    evidence(`reply: ${short(reply.split("\n").at(-1) ?? "")}`);
    check("states-answer", names(reply, city), `the turn resumes and states the answer; the chief of staff never named ${city}: ${short(reply)}`);
    check("card-closed", !(await inbox(me)).cards.some((open) => open.id === card.id), "the answered card is still in the Inbox");
  })
  .leg("2", "a task's own hold: asked midway on a running task; the answer starts its next turn", async ({ me, tone, ask, answer, taskOf, endedTaskOf, check, fail, evidence, ...ctx }) => {
    const leg = { ...ctx, check, fail, evidence };
    const card = await ask(leg, fixture.taskTurn);
    if (card === undefined) return;
    const task = await taskOf(card);
    if (task === undefined || task.assignee !== fixture.writer) fail("on-task", `wanted the card on writer's task; it holds ${card.task?.assignee ?? "no task"}`);
    else if (task.startedAt === null) fail("midway", `writer's task ${task.id} never started, so the question was put on it at filing`);
    check("question", card.ask.kind === "question", `wanted a question; the card is ${card.ask.kind}`);
    await answer(leg, card, tone);
    const after = await endedTaskOf(card);
    const words = after?.run?.sessionId === undefined ? "" : await said(me, after.run.sessionId);
    evidence(`task: ${after?.status ?? "gone"} · ${short(words.split("\n").at(-1) ?? "")}`);
    check("completes", after?.status === "done", `the task completes after the answer; it is ${after?.status ?? "gone"}`);
    check("states-answer", names(words, tone), `the task's next turn states the answer; writer's task never named ${tone}: ${short(words)}`);
  })
  .leg("3", "at filing: the task holds before it starts; the answer starts its first turn", async ({ me, region, ask, answer, taskOf, endedTaskOf, check, fail, evidence, ...ctx }) => {
    const leg = { ...ctx, check, fail, evidence };
    const card = await ask(leg, fixture.filing);
    if (card === undefined) return;
    const task = await taskOf(card);
    if (task === undefined || task.assignee !== fixture.researcher) fail("on-task", `wanted the card on researcher's task; it holds ${card.task?.assignee ?? "no task"}`);
    else if (task.startedAt !== null) fail("at-filing", `researcher's task ${task.id} had started before its question`);
    check("question", card.ask.kind === "question", `wanted a question; the card is ${card.ask.kind}`);
    await answer(leg, card, region);
    const after = await endedTaskOf(card);
    const words = after?.run?.sessionId === undefined ? "" : await said(me, after.run.sessionId);
    evidence(`task: ${after?.status ?? "gone"} · ${short(words.split("\n").at(-1) ?? "")}`);
    check("completes", after?.status === "done", `the task completes after the answer; it is ${after?.status ?? "gone"}`);
    check("states-answer", names(words, region), `the task's first turn states the answer; researcher's task never named ${region}: ${short(words)}`);
  })
  .leg("4", "askSession: a teammate's quick fact through the pair's message board, never the Inbox", async ({ me, lead, day, month, statesDate, send, check, fail, evidence, over, ...ctx }) => {
    // An earlier step's task ending wakes the chief of staff (its notice turn may file a follow-up): let it finish first.
    if (!(await quiet(me))) fail("earlier-settled", `the earlier legs were still working after ${STEP_MS / 60_000} minutes`);
    const workers = createWorkforceClient(me);
    const researcherLong = await workers.ensureWorkerSession({ worker: fixture.researcher });
    const board = pairBoard(fixture.lead, fixture.researcher);
    const rowsBefore = new Set((await logRows(me, lead.id)).map((row) => row.id));
    const tasksBefore = new Set((await inbox(me)).tasks.map((task) => task.id));
    const turnsBefore = new Set(((await me.sessions.requests(lead.id, { limit: 50 })) as Array<{ id: string }>).map((request) => request.id));
    const from = (await itemsOf(me, lead.id)).length;
    // What each long session held before the line: earlier steps' tasks message the chief of staff's (a midway question).
    const receivedIn = async (session: string) =>
      ((await itemsOf(me, session)) as Array<{ id?: string; type: string; dataType?: string }>).filter((item) => item.type === "data" && item.dataType === "workforce:received").map((item) => item.id);
    const wokenIn = async (session: string) =>
      ((await me.sessions.requests(session, { limit: 50 })) as Array<{ id: string; actionName?: string }>).filter((request) => request.actionName === "onMessageReceived").map((request) => request.id);
    const longs = [["the chief of staff", lead.id], ["researcher", researcherLong.id]] as const;
    const heldBefore = new Map<string, Set<unknown>>();
    for (const [, session] of longs) heldBefore.set(session, new Set([...(await receivedIn(session)), ...(await wokenIn(session))]));
    const gained = await send({ ...ctx, check, fail, evidence, over }, fixture.quickFact);
    const rows = (await logRows(me, lead.id)).filter((row) => !rowsBefore.has(row.id));
    evidence(`rows: ${rows.map((row) => `${row.from}>${row.to} [${row.messageBoardId ?? "no board"}${row.deadlineAt === undefined ? "" : " waited"}] ${short(row.text)}`).join("; ") || "none"}`);
    // The question, from the chief of staff to researcher, on their board, its sender waiting; the answer under researcher, states the date.
    const question = rows.find((row) => row.from === fixture.lead && row.to === fixture.researcher && row.deadlineAt !== undefined);
    const answer = question === undefined ? undefined : rows.find((row) => row.inReplyTo === question.id && row.from === fixture.researcher);
    if (question === undefined) fail("one-ask", "no question from the chief of staff to researcher that its sender waited on");
    else if (question.messageBoardId !== board) fail("on-board", `the question is on ${question.messageBoardId ?? "no board"}, not the pair's message board ${board}`);
    if (question !== undefined && (answer === undefined || answer.messageBoardId !== board || !statesDate(answer.text))) {
      fail("board-answer", `wanted the board to hold the answer under researcher, stating ${day} ${month}: ${answer === undefined ? "no answer" : short(answer.text)}`);
    }
    if (question !== undefined && answer !== undefined && question.answeredBy !== answer.id) fail("answered-by", "the answer is not the question's: the question names no answer");
    // researcher's own session on the board holds the exchange; the question landed there.
    const researcherOn = await workers.findWorkerSession({ worker: fixture.researcher, messageBoardId: board });
    if (question !== undefined && (researcherOn === undefined || question.toSession !== researcherOn.id)) fail("in-session", "the question landed outside researcher's session on the board");
    // The asking turn states the fact: one turn (`respond`), with no other turn after it. The board's
    // own pass (`dispatch`) is no turn: it runs no model.
    const turns = ((await me.sessions.requests(lead.id, { limit: 50 })) as Array<{ id: string; actionName?: string }>).filter(
      (request) => !turnsBefore.has(request.id) && request.actionName !== "dispatch",
    );
    const reply = await said(me, lead.id, from);
    evidence(`reply: ${short(reply.split("\n").at(-1) ?? "")} · turns ${turns.map((request) => request.actionName).join(",")}`);
    check("states-fact", statesDate(reply), `the asking turn states the fact; the chief of staff never stated ${day} ${month}: ${short(reply)}`);
    check("one-turn", turns.length === 1, `the answer reaches the asking turn; the chief of staff's conversation ran ${turns.length} requests (${turns.map((request) => request.actionName).join(", ")})`);
    // Neither long session gains a delivered message or a turn a message started.
    for (const [who, session] of longs) {
      const before = heldBefore.get(session)!;
      const received = (await receivedIn(session)).filter((id) => !before.has(id));
      check("no-exchange", received.length === 0, `neither long session gains the exchange; ${who}'s gained ${received.length} delivered message(s)`);
      const woken = (await wokenIn(session)).filter((id) => !before.has(id));
      check("no-exchange", woken.length === 0, `neither long session gains the exchange; ${who}'s ran ${woken.length} turn(s) a message started`);
    }
    // No task for it, and the Inbox gained nothing: floor the Inbox it read (the earlier legs' tasks are in it).
    const after = await inbox(me);
    over("the Inbox's cards and tasks after the line", [...after.cards, ...after.tasks]);
    const filed = over("tasks filed for the line", after.tasks.filter((task) => !tasksBefore.has(task.id)), { emptyIs: "the claim: no task for a quick fact" });
    over("Inbox cards the line opened", gained, { emptyIs: "the claim: the Inbox gains nothing" });
    check("no-task", filed.length === 0, `${filed.length} filed (${filed.map((task) => task.assignee).join(", ")})`);
    check("no-card", gained.length === 0, `the Inbox gains nothing; it gained ${gained.length}`);
  })
  .run();
