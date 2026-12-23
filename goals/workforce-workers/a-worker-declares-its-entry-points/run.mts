/**
 * Goal check: a worker flow declares its three entry points, and nothing
 * else of its task board. See goal.md for the contract.
 *
 *   a  the worker flows (`flows.mts`) compile against the packages' public
 *      exports, as an app compiles them
 *   b  for each team shape in the fixture, on a real engine: a message to the
 *      lead files a task on its task board, the delegate's `onTaskReceived`
 *      takes it, and the lead's `onTaskSettled` hears it end
 *   c  a worker on a flow with a task board whose `delegates:` names no
 *      worker that takes tasks is refused at registration, by name
 *   d  a task's turn splits it: its pieces sit under it, each is taken by
 *      its delegate, the splitter hears each end, and the task ends after them
 *   e  on a real model, a worker asks the person with `askUser` with no task
 *      and on a task, and a teammate with `askSession`
 *
 * Legs d and e are the epic's closure (FIX-3317, leg b). Built on the goal
 * DSL: each is its own leg, tagged `<leg>:<assertion>`; `GOAL_LEGS=a,b,c`
 * runs some legs.
 * `GOAL_COMMIT=<rev>` runs leg a in that commit's own tree and install (the
 * control: before this change the declaration doesn't compile). Legs b and c
 * run on this checkout only.
 *
 * Run: pnpm tsx goals/workforce-workers/a-worker-declares-its-entry-points/run.mts
 */
import { spawnSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createFlowState, inMemoryStores, runAction } from "@flow-state-dev/engine";
import { defineFlow } from "@flow-state-dev/core";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { inventoryWorkers, inventoryWriterActions, openInventory, type InventoryActionRequest, type WorkerInstallation } from "@flow-state-dev/workforce";
import { readEveryCollectionPage } from "@flow-state-dev/client";
import { createInboxClient, type InboxHold } from "@flow-state-dev/orchestration/inbox";
import { sqliteStores } from "@flow-state-dev/store-sqlite";
import { inboxViewRef, WORKER_MESSAGES_RESOURCE, workerMessageResourceStateSchema } from "@flow-state-dev/workforce/browser";
import { workforce } from "@flow-state-dev/workforce/kit";
import { errorText } from "@flow-state-dev/core/helpers";
import { goalModel } from "../../lib/model.mts";
import { REPO_ROOT, RUN_STAMP, actingAs, goalTmpDir, installWorkers, keysServing, loadFixture, pairBoard, silentLogger, untilIdle, workforceFolders, workforceTree } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { checkoutFor } from "../../lib/checkout.mts";

type FixtureWorker = { id: string; flow: string; description: string; delegates?: string[] };
type Team = { name: string; workers: FixtureWorker[]; lead: string; filings: Array<{ for: string; goal: string }> };
type Fixture = {
  teams: Team[];
  noTaker: { workers: FixtureWorker[]; lead: string };
  split: { workers: FixtureWorker[]; lead: string; filing: { for: string; pieces: string[]; goal: string } };
  asks: { workers: FixtureWorker[]; lead: string; asker: string; mate: string; colours: string[]; cities: string[]; noTask: string; onTask: string; session: string };
};

const fixture = loadFixture<Fixture>(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const USER_ID = "u_entry_points";
const ORG_ID = "org_entry_points";

/** The flow an app writes its worker inventory through, which its Inbox reads to know a worker's asks. Its one action is internal. */
const inventoryWriterFlow = defineFlow({ kind: "inventory-writer", internal: { actions: { ...inventoryWriterActions() } } } as never)() as unknown as FlowInstance;

/**
 * A host over `workers` and the goal's flows: in-memory, or (`durable`) on a SQLite file, which a
 * turn can stop on for the person, with its worker inventory open as an app opens it for its Inbox.
 */
async function hostFor(workers: readonly FixtureWorker[], flows: Record<string, unknown>, durable = false) {
  let installation: WorkerInstallation | undefined;
  const state = createFlowState({
    kits: [workforce()],
    folders: workforceFolders(workforceTree(manifests(workers))),
    fill: { [workforce.slots.workerFlows]: flows, ...(durable ? { [workforce.slots.flows]: { inventory: (on: WorkerInstallation) => ((installation = on), [inventoryWriterFlow]) } } : {}) },
    stores: { default: { primary: durable ? sqliteStores({ filename: join(goalTmpDir("entry-points-asks"), "store.sqlite") }) : inMemoryStores() } },
    ...(durable ? { durabilityRetention: { sweepIntervalMs: 250 } } : {}),
    logger: silentLogger,
    resolvePrincipal: (context: any) => {
      const user = context.request?.headers.get("x-user");
      return typeof user === "string" ? { userId: user, orgId: ORG_ID } : null;
    }
  } as never);
  if (!durable) return state;
  const runtime = await state.getRuntime();
  if (installation === undefined) throw new Error("setup: the workforce kit hired no workers");
  const run = async (request: InventoryActionRequest) => {
    const result = (await runAction({ flow: inventoryWriterFlow, actionName: request.action, input: request.input, userId: request.userId, orgId: request.orgId, sessionId: request.sessionId, source: request.source, stores: runtime.stores, runtimeConfig: runtime.runtimeConfig } as never)) as { error?: unknown };
    if (result?.error !== undefined) throw new Error(errorText(result.error));
    return result;
  };
  const opened = await openInventory({ workers: inventoryWorkers(installation) }, { run, workerWriter: { flowKind: inventoryWriterFlow.kind }, userId: "inventory-writer", orgId: ORG_ID });
  if (opened.problems.length > 0) throw new Error(`setup: the worker inventory did not open: ${opened.problems.join("; ")}`);
  return state;
}

/** Every task row on the user's sessions' task boards: each session keeps its own. */
async function taskRows(runtime: any): Promise<Array<{ id: string; goal: string; status: string; assignee?: string; parent?: string; output?: unknown }>> {
  const found = [];
  for (const session of (await runtime.stores.session.list({ userId: USER_ID, orgId: ORG_ID, parentage: "all" })) as Array<{ id: string }>) {
    for (const value of Object.values(await runtime.stores.resourceState.getByPrefix("session", session.id, "tasks/")) as Array<{ state: any }>) found.push(value.state);
  }
  return found;
}

const manifests = (workers: readonly FixtureWorker[]) =>
  workers.map((w) => ({ id: w.id, declared: { flow: w.flow, description: w.description, ...(w.delegates === undefined ? {} : { delegates: w.delegates }) }, body: w.description }));

/** Leg a: compile `flows.mts` in `root`'s tree. The errors in the goal's own files, and how many elsewhere. */
function compileIn(root: string): { own: string[]; elsewhere: number; status: number | null } {
  const at = join(root, relative(REPO_ROOT, HERE));
  if (root !== REPO_ROOT) {
    mkdirSync(at, { recursive: true });
    for (const file of ["flows.mts", "tsconfig.compile.json"]) copyFileSync(join(HERE, file), join(at, file));
  }
  const ran = spawnSync(join(root, "node_modules/.bin/tsc"), ["-p", join(at, "tsconfig.compile.json"), "--pretty", "false"], { cwd: root, encoding: "utf8", timeout: 600_000 });
  const lines = `${ran.stdout ?? ""}${ran.stderr ?? ""}`.split("\n").filter((line) => /error TS\d+/.test(line));
  const own = lines.filter((line) => line.includes("flows.mts"));
  return { own, elsewhere: lines.length - own.length, status: ran.status };
}

/** The flows, imported only once leg a has run: a tree they don't compile in has no legs b to e. */
let imported: Promise<typeof import("./flows.mts")> | undefined;
const loadFlows = async () => {
  const { askerFlow, crewFlow, handFlow, quietFlow } = await (imported ??= import("./flows.mts"));
  return { crew: crewFlow, hand: handFlow, quiet: quietFlow, asker: askerFlow };
};
const heardSoFar = async () => (await (imported ??= import("./flows.mts"))).heard;

await goal("workforce-workers › a worker declares its entry points", { model: `n/a for legs a to d; leg e on ${goalModel()}` })
  .setup(() => {
    const tree = checkoutFor(process.env.GOAL_COMMIT, "workers");
    if (tree.root !== REPO_ROOT && process.env.GOAL_LEGS !== undefined && !process.env.GOAL_LEGS.split(",").map((l) => l.trim()).includes("a")) {
      throw new Error("GOAL_COMMIT runs leg a only");
    }
    return { tree };
  })
  .leg("a", "the worker flows compile against the packages' public exports, as an app compiles them", ({ tree, fail, evidence }) => {
    const compiled = compileIn(tree.root);
    if (compiled.status !== 0 || compiled.own.length > 0) {
      fail("compiles", `on ${tree.describe}, flows.mts doesn't compile: ${compiled.own.slice(0, 6).join(" | ") || `tsc exited ${compiled.status} with ${compiled.elsewhere} errors elsewhere`}`);
    } else {
      evidence(`flows.mts compiles on ${tree.describe}`);
    }
  })
  .leg("b", "each team shape files a task, its delegate takes it, and the lead hears it end", async ({ tree, fail, over, evidence }) => {
    if (tree.root !== REPO_ROOT) return;
    const flows = await loadFlows();
    const heard = await heardSoFar();
    for (const team of over("team shapes", fixture.teams)) {
      const state = createFlowState({
        kits: [workforce()],
        folders: workforceFolders(workforceTree(manifests(team.workers))),
        fill: { [workforce.slots.workerFlows]: flows },
        stores: { default: { primary: inMemoryStores() } },
        logger: silentLogger,
        resolvePrincipal: (context: any) => {
          const user = context.request?.headers.get("x-user");
          return typeof user === "string" ? { userId: user, orgId: ORG_ID } : null;
        }
      } as never);
      try {
        const runtime = await state.getRuntime();
        const lead = team.workers.find((w) => w.id === team.lead)!;
        const { act, open } = actingAs(await state.getRouter(), USER_ID);
        const conversation = await open(lead.flow, { workerId: lead.id });
        const from = heard.length;
        for (const filing of over(`${team.name} · filings`, team.filings)) {
          await act(lead.flow, conversation, "respond", { message: `[file:${filing.for}] ${filing.goal} ${RUN_STAMP}` });
        }
        await untilIdle(runtime.stores);
        const ran = heard.slice(from);
        const requests = await runtime.stores.request.list({});
        for (const filing of team.filings) {
          const goal = `${filing.goal} ${RUN_STAMP}`;
          const filed = ran.find((h) => h.entry === "onMessageReceived" && h.worker === lead.id && h.message.includes(goal) && h.filed !== undefined);
          if (filed === undefined) {
            fail("files", `${team.name}: ${lead.id}'s message turn filed no task for "${filing.goal}"`);
            continue;
          }
          const took = ran.filter((h) => h.entry === "onTaskReceived" && h.message.includes(goal));
          if (took.length !== 1 || took[0]!.worker !== filing.for) {
            fail("takes", `${team.name}: "${filing.goal}" was taken by ${JSON.stringify(took.map((h) => h.worker))}, wanted ${filing.for} once`);
          }
          const settled = ran.filter((h) => h.entry === "onTaskSettled" && h.worker === lead.id && h.message.includes(filed.filed!));
          if (settled.length !== 1) {
            fail("hears", `${team.name}: ${lead.id}'s onTaskSettled heard task ${filed.filed} end ${settled.length} times, wanted once`);
          }
        }
        const inConversation = (name: string) => requests.filter((r: any) => r.sessionId === conversation && r.actionName === name && r.status === "completed").length;
        if (inConversation("onTaskSettled") < team.filings.length) {
          fail("hears", `${team.name}: ${inConversation("onTaskSettled")} completed onTaskSettled in the conversation, wanted ${team.filings.length}`);
        }
        const takenElsewhere = requests.filter((r: any) => r.actionName === "onTaskReceived" && r.status === "completed" && r.sessionId !== conversation).length;
        if (takenElsewhere !== team.filings.length) {
          fail("takes", `${team.name}: ${takenElsewhere} completed onTaskReceived in task sessions, wanted ${team.filings.length}`);
        }
        evidence(`${team.name}: ${team.filings.length} filed, taken on onTaskReceived, heard on onTaskSettled`);
      } finally {
        await state.dispose();
      }
    }
  })
  .leg("c", "a lead whose delegates take nothing is refused at registration, by name", async ({ tree, fail, evidence }) => {
    if (tree.root !== REPO_ROOT) return;
    const flows = await loadFlows();
    let refusal: string | undefined;
    try {
      await installWorkers(workforceTree(manifests(fixture.noTaker.workers)), flows);
    } catch (error) {
      refusal = errorText(error);
    }
    const lead = fixture.noTaker.workers.find((w) => w.id === fixture.noTaker.lead)!;
    if (refusal === undefined) {
      fail("refused", `${lead.id}, whose delegates take no task, registered`);
    } else {
      const missing = [`worker "${lead.id}"`, ...(lead.delegates ?? []).map((id) => `"${id}"`), "onTaskReceived"].filter((word) => !refusal!.includes(word));
      if (missing.length > 0) fail("names", `the refusal doesn't name ${missing.join(", ")}: ${refusal}`);
      else evidence(`${lead.id} refused at registration, naming its delegates`);
    }
  })
  .leg("d", "a task's turn splits it, and the task ends after its pieces", async ({ tree, fail, over, evidence }) => {
    if (tree.root !== REPO_ROOT) return;
    const flows = await loadFlows();
    const heard = await heardSoFar();
    const { workers, lead: leadId, filing } = fixture.split;
    const state = await hostFor(workers, flows);
    try {
      const runtime = await state.getRuntime();
      const lead = workers.find((w) => w.id === leadId)!;
      const { act, open } = actingAs(await state.getRouter(), USER_ID);
      const conversation = await open(lead.flow, { workerId: lead.id });
      const from = heard.length;
      const goal = `${filing.goal} ${RUN_STAMP}`;
      await act(lead.flow, conversation, "respond", { message: `[file:${filing.for}] [split:${filing.pieces.join(",")}] ${goal}` });
      await untilIdle(runtime.stores);
      const ran = heard.slice(from);
      const rows = await taskRows(runtime);
      const filed = ran.find((h) => h.entry === "onMessageReceived" && h.worker === leadId && h.filed !== undefined);
      const task = filed === undefined ? undefined : rows.find((row) => row.id === filed.filed);
      const split = ran.find((h) => h.entry === "onTaskReceived" && h.worker === filing.for && h.filed !== undefined);
      const pieceIds = split?.filed?.split(",") ?? [];
      const pieces = rows.filter((row) => pieceIds.includes(row.id));
      over("pieces", pieces);
      if (task === undefined) fail("splits", `${leadId} filed no task for ${filing.for}`);
      if (split === undefined || pieces.length !== filing.pieces.length) fail("splits", `${filing.for}'s task turn filed ${pieces.length} pieces, wanted ${filing.pieces.length}`);
      // Under the task: each piece's parent is the task the split worked.
      for (const piece of pieces) {
        if (task !== undefined && piece.parent !== task.id) fail("under", `piece ${piece.id} for ${piece.assignee} is under ${piece.parent ?? "nothing"}, not ${task.id}`);
        const took = ran.filter((h) => h.entry === "onTaskReceived" && h.worker === piece.assignee && h.message.includes(`a piece for ${piece.assignee}`));
        if (took.length !== 1) fail("pieces-taken", `${piece.assignee} took its piece ${took.length} times, wanted once`);
        if (piece.status !== "done") fail("pieces-taken", `piece ${piece.id} is ${piece.status}`);
        const endings = ran.filter((h) => h.entry === "onTaskSettled" && h.worker === filing.for && h.message.includes(piece.id));
        if (endings.length !== 1) fail("hears-pieces", `${filing.for} heard piece ${piece.id} end ${endings.length} times, wanted once`);
      }
      // The task ends after its pieces, and its filer hears it once, after both.
      if (task !== undefined) {
        if (task.status !== "done") fail("ends-after-pieces", `the split task is ${task.status}`);
        const at = (h: (typeof ran)[number]) => ran.indexOf(h);
        const leadHeard = ran.filter((h) => h.entry === "onTaskSettled" && h.worker === leadId && h.message.includes(task.id));
        const lastPiece = Math.max(...ran.filter((h) => h.entry === "onTaskSettled" && h.worker === filing.for).map(at));
        if (leadHeard.length !== 1) fail("ends-after-pieces", `${leadId} heard the split task end ${leadHeard.length} times, wanted once`);
        else if (at(leadHeard[0]!) < lastPiece) fail("ends-after-pieces", `${leadId} heard the split task end before its pieces did`);
      }
      evidence(`${filing.for} split its task ${task?.id ?? "?"} into ${pieces.map((p) => `${p.assignee} (${p.status}, under ${p.parent ?? "nothing"})`).join(", ")}; the task ${task?.status ?? "?"}`);
    } finally {
      await state.dispose();
    }
  })
  .leg("e", "on a real model, askUser with no task and on a task, and askSession", async ({ tree, fail, evidence }) => {
    if (tree.root !== REPO_ROOT) return;
    const flows = await loadFlows();
    const keys = keysServing(goalModel());
    if (!keys.some((key) => (process.env[key] ?? "") !== "")) throw new Error(`leg e needs a real model: set one of ${keys.join(", ")}`);
    const asks = fixture.asks;
    const colour = asks.colours[randomInt(0, asks.colours.length)]!;
    const city = asks.cities[randomInt(0, asks.cities.length)]!;
    const state = await hostFor(asks.workers, flows, true);
    try {
      const runtime = await state.getRuntime();
      const { client, act, open } = actingAs(await state.getRouter(), USER_ID);
      const inbox = createInboxClient(client);
      const holds = async () => (await client.view(inboxViewRef, { done: true })).value.items.flatMap((item) => (item.holds as InboxHold<unknown>[]).map((hold) => ({ hold, task: item.task?.taskId })));
      /** The conversation's items, as the client reads them. */
      const itemsIn = async (session: string) => {
        const items: Array<{ type?: string; role?: string; content?: Array<{ text?: string }> }> = [];
        for (let offset = 0; ; ) {
          const page = (await client.sessions.state(session, { includeItems: true, offset, limit: 100 })) as { items?: typeof items; pagination?: { hasMore: boolean; nextOffset: number } };
          items.push(...(page.items ?? []));
          if (page.pagination?.hasMore !== true) return items;
          offset = page.pagination.nextOffset;
        }
      };
      /** What the worker said in the conversation, from item `from` on: its assistant messages, as the person sees them. */
      const said = async (session: string, from: number) =>
        (await itemsIn(session))
          .slice(from)
          .filter((item) => item.type === "message" && item.role === "assistant")
          .map((item) => (item.content ?? []).map((part) => part.text ?? "").join(""))
          .join("\n");
      const asker = asks.workers.find((w) => w.id === asks.asker)!;
      const lead = asks.workers.find((w) => w.id === asks.lead)!;

      // 1 · askUser with no task: the turn stops; the Inbox gains one ask with no task; the answer resumes it.
      const talk = await open(asker.flow, { workerId: asker.id });
      const before1 = new Set((await holds()).map((h) => h.hold.id));
      await client.flow(asker.flow).send("respond", { message: asks.noTask }, { sessionId: talk });
      await untilIdle(runtime.stores);
      const got1 = (await holds()).filter((h) => !before1.has(h.hold.id));
      if (got1.length !== 1 || got1[0]!.task !== undefined) fail("asks-user-no-task", `the Inbox gained ${got1.length} asks (${got1.map((h) => h.task ?? "no task").join(", ")}), wanted one with no task`);
      const answeredAt = (await itemsIn(talk)).length;
      for (const { hold } of got1) await inbox.answerOne(hold, (hold.ask.kind === "question" ? { text: colour } : { value: colour }) as never);
      await untilIdle(runtime.stores);
      const shown = await said(talk, answeredAt);
      if (!shown.toLowerCase().includes(colour)) fail("asks-user-no-task", `after the answer, the conversation shows no reply stating "${colour}": ${JSON.stringify(shown.slice(0, 300))}`);

      // 2 · askUser on a task: the task waits on its own hold; the answer reaches its next turn, and it completes.
      const desk = await open(lead.flow, { workerId: lead.id });
      const before2 = new Set((await holds()).map((h) => h.hold.id));
      await act(lead.flow, desk, "respond", { message: `[file:${asker.id}] ${asks.onTask}` });
      await untilIdle(runtime.stores);
      const got2 = (await holds()).filter((h) => !before2.has(h.hold.id));
      const onTask = (await taskRows(runtime)).find((row) => row.assignee === asker.id);
      if (got2.length !== 1 || onTask === undefined || got2[0]!.task !== onTask.id) fail("asks-user-on-task", `the Inbox gained ${got2.length} asks (${got2.map((h) => h.task ?? "no task").join(", ")}), wanted one on ${asker.id}'s task ${onTask?.id ?? "(none filed)"}`);
      for (const { hold } of got2) await inbox.answerOne(hold, (hold.ask.kind === "question" ? { text: city } : { value: city }) as never);
      await untilIdle(runtime.stores);
      // The answer starts the task's next turn, which may still be running once the store reads idle: wait for the task to end.
      const read = async () => (onTask === undefined ? undefined : (await taskRows(runtime)).find((row) => row.id === onTask.id));
      let ended = await read();
      for (let waited = 0; waited < 120_000 && ended !== undefined && !["done", "failed", "cancelled"].includes(ended.status); waited += 500) {
        await new Promise((r) => setTimeout(r, 500));
        ended = await read();
      }
      if (ended?.status !== "done" || !JSON.stringify(ended.output ?? "").includes(city)) fail("asks-user-on-task", `the task is ${ended?.status ?? "missing"}, its result ${JSON.stringify(ended?.output ?? "").slice(0, 200)}; wanted done, stating "${city}"`);

      // 3 · askSession: one question to the mate on their message board, answered there; nothing in the Inbox, no task.
      const board = pairBoard(asker.id, asks.mate);
      const rowsOf = async () => (await readEveryCollectionPage(client.resources, talk, WORKER_MESSAGES_RESOURCE)).flatMap((row) => {
        const parsed = workerMessageResourceStateSchema.safeParse(row.clientData);
        return parsed.success ? [parsed.data] : [];
      });
      const rowsBefore = new Set((await rowsOf()).map((row) => row.id));
      const before3 = new Set((await holds()).map((h) => h.hold.id));
      const tasksBefore = (await taskRows(runtime)).length;
      // The asking turn parks on the wait gate while the mate answers: wait until it has ended.
      const sent = await client.flow(asker.flow).send("respond", { message: asks.session }, { sessionId: talk });
      for (let waited = 0; waited < 120_000 && (await runtime.stores.request.get(sent.id))?.status !== "completed"; waited += 500) await new Promise((r) => setTimeout(r, 500));
      await untilIdle(runtime.stores);
      const rows = (await rowsOf()).filter((row) => !rowsBefore.has(row.id));
      const question = rows.find((row) => row.from === asker.id && row.to === asks.mate && row.deadlineAt !== undefined);
      const answer = question === undefined ? undefined : rows.find((row) => row.inReplyTo === question.id && row.from === asks.mate);
      if (question === undefined || question.messageBoardId !== board) fail("asks-session", `no waited question from ${asker.id} to ${asks.mate} on ${board}: ${rows.map((row) => `${row.from}>${row.to} [${row.messageBoardId ?? "no board"}]`).join("; ") || "no rows"}`);
      else if (answer === undefined || answer.messageBoardId !== board) fail("asks-session", `${asks.mate} put no answer to it on ${board}`);
      if ((await holds()).some((h) => !before3.has(h.hold.id))) fail("asks-session", "the Inbox gained an ask");
      if ((await taskRows(runtime)).length !== tasksBefore) fail("asks-session", "a task was filed");
      evidence(`askUser with no task answered "${colour}"; on ${asker.id}'s task ${ended?.status ?? "?"} with "${city}"; askSession ${question === undefined ? "none" : `${question.from}>${question.to} on ${question.messageBoardId}, answered ${answer === undefined ? "no" : `"${answer.text.slice(0, 60)}"`}`}`);
    } finally {
      await state.dispose();
    }
  })
  .run();
