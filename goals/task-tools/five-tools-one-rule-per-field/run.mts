/**
 * Goal check — a worker or a screen changes a task through five task tools;
 * every field of `updateTask` follows one rule, which a refusal names; and a
 * task reaches only a worker its filer may give work to (FIX-2081).
 *
 * **Model-free.** A real `createFlowState` host on a SQLite store, with
 * Workforce's real worker flows (the built-in `agent` flow and the
 * `coordinator`), and every model turn scripted: the scripted model reads the
 * tools it was offered off each model request, and makes the calls the
 * turn's message names. Callers act over the host's HTTP router, each as a
 * verified user. Every grade reads the tools as the model got them, the tool
 * results as the model got them, or the rows through the public read actions
 * (`getTask_tasks`, `listTasks_tasks`), never the collection.
 *
 * Legs (each failure is tagged `<leg>:<assertion>`):
 *   a  the tools each worker's model is offered: a coordinator's and an agent
 *      worker's turn get the filer's four and `listDelegates`,
 *      and none of the removed six nor `dispatchTask`; only a coordinator set
 *      to `editsOwnDelegates` gets `addDelegate`, `removeDelegate`,
 *      `setFallback`; `reportProgress` and `askUser` only on a task
 *      turn; a step for itself that calls `reportProgress({ output })`
 *      checkpoints its own row, and the task's result is still the answering
 *      turn's
 *   b  every `updateTask` field in every state (pending, held, pending after a
 *      retry, running, finished), by the tool and by `updateTask_tasks` as
 *      the user: an allowed write reads back changed, a refused one leaves the
 *      row unchanged and names the field and the state; a release with a
 *      reassign obeys the same table; a cancel with an edit is
 *      refused; a running task's reassign is refused and its first worker's
 *      result lands
 *   c  filing and delegates: a piece for a non-delegate is refused; under
 *      `delegates: all`, a worker hired mid-session is reachable; Bob's call
 *      to Alice's action is refused
 *
 * Controls (a scratch patch to the code under test as it loads;
 * `goals/lib/module-patch.mts`):
 *   GOAL_CONTROL=roster-reach    a task session reaches the whole roster
 *     again. Must FAIL leg c on "a piece for a non-delegate is refused".
 *   GOAL_CONTROL=edit-any-state  the field table's state rule is off. Must
 *     FAIL leg b on the running and finished columns.
 *
 * Run: pnpm tsx goals/task-tools/five-tools-one-rule-per-field/run.mts
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { createFlowState, runAction } from "@flow-state-dev/engine";
import { sqliteStores } from "@flow-state-dev/store-sqlite";
import { createMockModelResolver, type MockGeneratorInstance } from "@flow-state-dev/testing";
import {
  ROSTER_FLOW,
  defineAgentWorkerFlow,
  defineCoordinatorFlow,
  workerFlow,
  type WorkerManifest
} from "@flow-state-dev/workforce";
import { workforce } from "@flow-state-dev/workforce/kit";
import {
  RUN_STAMP,
  goalTmpDir,
  actingAs,
  silentLogger,
  untilIdle,
  type ModulePatch,
  workforceTree,
  workforceFolders,
} from "../../lib/index.mts";
import { sleep } from "../../lib/time.mts";
import { goal } from "../../lib/goal.mts";
import { errorText } from "@flow-state-dev/core/helpers";

const ALICE = "u_tools_alice";
const BOB = "u_tools_bob";
const ORG = "org_tools";
const SCRATCH = goalTmpDir("five-tools-one-rule-per-field");

const PATCHES: Record<string, ModulePatch[]> = {
  // A task session's delegates are the whole roster again, as before FIX-2081.
  "roster-reach": [
    {
      module: "packages/workforce/src/delegates/worker-delegates.ts",
      from: String.raw`    const listed = currentDelegates\(ctx\.session\.state, await turnDefaults\(ctx\)\);`,
      to:
        "    const listed = typeof (ctx.session.state as Record<string, unknown> | undefined)?.taskId === \"string\"" +
        " ? { delegates: (await installation.roster(ctx as never)).map((worker) => ({ worker: worker.id })), fallback: null }" +
        " : currentDelegates(ctx.session.state, await turnDefaults(ctx));"
    }
  ],
  // The field table's state rule off: in the tool's pre-check and inside the guarded write.
  "edit-any-state": [
    {
      module: "packages/orchestration/src/skills/task-tools-mixin.ts",
      from: String.raw`      const locked = ownRule \? \[\] : lockedFields\(current, edits\);`,
      to: "      const locked: TaskEditField[] = []; void ownRule;"
    },
    {
      module: "packages/orchestration/src/tasks/collection/internal.ts",
      from: String.raw`  const locked = lockedFields\(task, patchFields\(patch\)\);\n  if \(locked\.length > 0\) return \{ decline: "started" \};\n  const declined = settingsDecline\(task\);\n  if \(declined !== undefined\) return \{ decline: declined \};`,
      to: "  void lockedFields; void settingsDecline;"
    },
    {
      module: "packages/orchestration/src/tasks/collection/method-table.ts",
      from: String.raw`(\(task, view\) => decided\(settingsWrite\(task, settings, view\.row, now\(\)\)\),\n      )\{ declineOnTerminal: true \}`,
      to: "$1{ declineOnTerminal: false }"
    }
  ]
};

const show = (value: unknown) => JSON.stringify(value);

/** Leg b's tag for each `updateTask` field, by the tool and by the action, in each named state's column. */
const columnTags = (states: string[]) =>
  states.flatMap((name) => FIELDS.flatMap((field) => (["tool", "action"] as const).map((path) => `b:${name}:${field} by ${path}`)));

// ---- the scripted model -----------------------------------------------------------

/** One model request as the scripted model saw it. */
type Seen = { block: string | undefined; tag: string | undefined; tools: string[]; message: string };
/** One tool call the scripted model made, and what the tool answered it. */
type Answered = { tag: string | undefined; toolName: string; args: unknown; result: unknown };

const seen: Seen[] = [];
const answered: Answered[] = [];

/** A turn's calls, carried in its message so a task's goal can carry them too: `<<CALLS:base64(json)>>`. */
const calls = (list: Array<{ toolName: string; args: unknown }>) => `<<CALLS:${Buffer.from(JSON.stringify(list)).toString("base64")}>>`;
/** A step's calls, acted on only in the step's own turn. */
const stepCalls = (list: Array<{ toolName: string; args: unknown }>) => `<<STEP:${Buffer.from(JSON.stringify(list)).toString("base64")}>>`;

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part) => (typeof part === "string" ? part : String((part as { text?: unknown }).text ?? ""))).join("");
  return "";
}

/** The last user message of a model request. */
function lastUser(messages: unknown): string {
  const list = Array.isArray(messages) ? (messages as Array<{ role?: string; content?: unknown }>) : [];
  for (let i = list.length - 1; i >= 0; i -= 1) if (list[i]!.role === "user") return textOf(list[i]!.content);
  return "";
}

/** A request whose last message is a tool result its turn did not call: an ending read standing in for the message. */
function woken(messages: unknown): boolean {
  const list = Array.isArray(messages) ? (messages as Array<{ role?: string }>) : [];
  return list.at(-1)?.role === "tool";
}

const tagOf = (text: string) => /#([a-z0-9-]+)#/i.exec(text)?.[1]?.toLowerCase();

function decode(text: string, kind: "CALLS" | "STEP"): Array<{ toolName: string; args: unknown }> {
  const found = new RegExp(`<<${kind}:([A-Za-z0-9+/=]+)>>`).exec(text);
  return found === null ? [] : (JSON.parse(Buffer.from(found[1]!, "base64").toString("utf8")) as Array<{ toolName: string; args: unknown }>);
}

/** The one scripted model every turn runs on. */
function scriptedModel(): MockGeneratorInstance {
  const instance: MockGeneratorInstance = {
    name: "scripted",
    calls: [],
    next(input, context) {
      const message = lastUser(input);
      const tag = tagOf(message);
      const results = context?.toolResults ?? [];
      const wokenTurn = results.length === 0 && woken(input);
      if (results.length === 0 && !wokenTurn) {
        // Calls are made only on the turn the message was written for: a message
        // that opens with its tag, a step's own turn among them. A notice that
        // quotes a task's goal makes none.
        const list = message.startsWith("#") ? [...decode(message, "CALLS"), ...decode(message, "STEP")] : [];
        if (list.length > 0) return { toolCalls: list.map((call, i) => ({ toolCallId: `call-${i}`, toolName: call.toolName, args: call.args })) };
      }
      // A turn an ending woke, as a task's turn resumed once its steps end, reads the
      // ending as a getTask result and has no message of its own: its answer is its result.
      return { text: wokenTurn ? `FINAL ${tag ?? ""}` : `done ${tag ?? ""}` };
    },
    reset() {}
  };
  return instance;
}

/** The scripted model, with every request's tools and every tool's answer recorded. */
function modelResolver() {
  const brain = scriptedModel();
  const base = createMockModelResolver({
    generators: { "agent-answer": brain, "agent-answer-with-activate-tool": brain, "coordinator-judgment": brain },
    policy: "default",
    unmockedDefault: { text: "ok" }
  });
  const resolver = ((modelId: string, blockName?: string) => {
    const model = (base as any)(modelId, blockName);
    const record = (options: any) => {
      const message = lastUser(options.messages);
      seen.push({ block: blockName, tag: tagOf(message), tools: (options.tools ?? []).map((t: { name: string }) => t.name), message });
      // Only a turn whose message opens with its own tag sleeps, as only it makes
      // calls: a notice that quotes a task's goal neither calls nor sleeps.
      const slow = message.startsWith("#") ? /\[slow:(\d+)\]/.exec(message) : null;
      return slow === null ? undefined : sleep(Number(slow[1]));
    };
    const wrapTools = (options: any) => {
      const tag = tagOf(lastUser(options.messages));
      return {
        ...options,
        tools: (options.tools ?? []).map((tool: any) =>
          tool.execute === undefined
            ? tool
            : {
                ...tool,
                execute: async (args: unknown, ...rest: unknown[]) => {
                  const result = await tool.execute(args, ...rest);
                  answered.push({ tag, toolName: tool.name, args, result });
                  return result;
                }
              }
        )
      };
    };
    return {
      ...model,
      generate: async (options: any) => {
        await record(options);
        return model.generate(wrapTools(options));
      },
      ...(model.stream === undefined
        ? {}
        : {
            stream: async function* (options: any) {
              await record(options);
              yield* model.stream(wrapTools(options));
            }
          })
    };
  }) as ReturnType<typeof createMockModelResolver>;
  return Object.assign(resolver, base);
}

// ---- the host ----------------------------------------------------------------------

const worker = (id: string, declared: Record<string, unknown>): WorkerManifest => ({ id, declared: { description: `The ${id} worker.`, ...declared }, body: "", skills: [] });
const WORKERS: WorkerManifest[] = [
  worker("desk", { flow: "coordinator", delegates: ["eng.a", "eng.b"], description: "The person's desk." }),
  worker("chief", { flow: "coordinator", delegates: ["eng.a"], editsOwnDelegates: true, description: "Changes its own delegates." }),
  worker("fan", { flow: "agent", delegates: "all", description: "Reaches the whole roster." }),
  worker("eng.a", { flow: "agent", delegates: ["eng.b"], description: "Splits work." }),
  worker("eng.b", { flow: "agent", description: "Does work." }),
  worker("eng.c", { flow: "agent", description: "On the roster, nobody's delegate." })
];
/** The workers as the app's `workforce/` folder, which the kit reads. */
const TREE = workforceTree(WORKERS);

/** The fields `updateTask` edits, two values each: one for the tool, one for the action. */
const FIELDS = ["goal", "title", "context", "input", "deps", "priority", "labels", "metadata", "assignee", "maxAttempts"] as const;
type Field = (typeof FIELDS)[number];

function buildHost(filename: string) {
  // The agent and coordinator flows as the goal builds them, in place of the kit's own.
  const state = createFlowState({
    kits: [workforce()], folders: workforceFolders(TREE),
    fill: {
      [workforce.slots.workerFlows]: {
        agent: workerFlow((installation) => defineAgentWorkerFlow({ installation })),
        coordinator: workerFlow((installation) => defineCoordinatorFlow({ installation, routeModel: "typesafe-ai/jev" }))
      }
    },
    stores: { default: { primary: sqliteStores({ filename }) } },
    logger: silentLogger,
    modelResolver: modelResolver(),
    resolvePrincipal: (context: any) => {
      const user = context.request?.headers.get("x-user");
      return typeof user === "string" ? { userId: user, orgId: ORG } : null;
    }
  } as never);
  return { state };
}

// ---- the legs ----------------------------------------------------------------------

await goal("task-tools › five task tools, one rule per field, and no reach past the delegates", { model: "n/a", issue: "FIX-2081" })
  .control("roster-reach", { patches: PATCHES["roster-reach"]!, mustFail: ["c:a piece for a non-delegate is refused"] })
  // Every field, by both paths, in the running and finished columns; the retried row's column, the
  // holds and releases there, and the running task's reassign (whose first result no longer lands) go red with them.
  .control("edit-any-state", {
    patches: PATCHES["edit-any-state"]!,
    mustFail: columnTags(["running", "finished"]),
    alsoRed: [
      ...columnTags(["pending after a retry"]),
      ...["running", "finished", "pending after a retry"].flatMap((name) => [
        `b:${name}:status waiting by tool`,
        `b:${name}:status waiting by action`,
        `b:${name}:release with a reassign`,
      ]),
      "b:a running task's reassign is refused by tool",
      "b:a running task's reassign is refused by action",
      "b:its first worker's result lands",
    ],
  })
  .it("a worker or a screen changes a task through five task tools, every updateTask field follows one rule, and a task reaches only a delegate", async ({ fail, evidence }) => {
  rmSync(join(SCRATCH, "main.sqlite"), { force: true });
  const { state } = buildHost(join(SCRATCH, "main.sqlite"));
  const notes: string[] = [];
  const leg = async (name: string, body: () => Promise<void>) => {
    try {
      await body();
    } catch (error) {
      fail(`${name}:threw`, `${errorText(error)}`);
    }
  };
  try {
    const runtime = await state.getRuntime();
    /** Every flow the host serves, by its id: the kit's copies and the roster flow. */
    const instances = Object.fromEntries(runtime.registry.list().map((copy) => [copy.id, copy]));
    const router = (await state.getRouter()) as never;
    const alice = actingAs(router, ALICE);
    const bob = actingAs(router, BOB);
    const idle = () => untilIdle(runtime.stores as never);
    const until = async (check: () => Promise<boolean>, ms: number) => {
      for (const deadline = Date.now() + ms; Date.now() < deadline; await sleep(50)) if (await check()) return true;
      return check();
    };
    const word = (name: string) => `${name} ${RUN_STAMP}`;

    const desk = await alice.open("coordinator", { workerId: "desk" });
    /** A desk turn: its message, scripted. */
    const deskTurn = (message: string) => alice.act("coordinator", desk, "respond", { message });
    /** A row on the desk's board, through the public read action. */
    const get = async (id: string) => ((await alice.act("coordinator", desk, "getTask_tasks", { id })) as { ok: boolean; task?: Record<string, any> }).task;
    const deskAct = (action: string, input: unknown) => alice.act("coordinator", desk, action, input);
    /** The task session a row's run names. */
    const sessionOf = async (id: string) => (await get(id))?.run?.sessionId as string | undefined;
    const results = (tag: string, toolName?: string) =>
      answered.filter((a) => a.tag === tag.toLowerCase() && (toolName === undefined || a.toolName === toolName));

    // ---- leg a: the tools each worker's model is offered -------------------------------
    await leg("a", async () => {
      // `answerTask` and `parkOnQuestion` joined the removed list with FIX-2131.
      const REMOVED = ["addTask", "assignTask", "completeTask", "failTask", "cancelTask", "readTask", "blockTask", "answerTask", "parkOnQuestion"];
      const FOUR = ["createTask", "getTask", "listTasks", "updateTask"];
      const OWN = ["addDelegate", "removeDelegate", "setFallback"];
      /** The model requests of `tag`'s own turn: the one its message opens, a step's among them. */
      const toolsAt = (tag: string) => seen.filter((s) => s.tag === tag && s.message.startsWith(`#${tag}#`));

      await deskTurn(`#a-desk# what is on the board?`);
      const chief = await alice.open("coordinator", { workerId: "chief" });
      await alice.act("coordinator", chief, "respond", { message: `#a-chief# who are my delegates?` });
      const conv = await alice.open("agent", { workerId: "eng.a" });
      await alice.act("agent", conv, "respond", { message: `#a-conv# hello` });

      // A task for eng.a whose turn plans a step; the step checkpoints its own row.
      const checkpoint = `STEP-CHECKPOINT ${RUN_STAMP}`;
      const goal =
        `#a-task# plan it ` +
        calls([
          {
            toolName: "createTask",
            args: { goal: `#a-step# do the step ${stepCalls([{ toolName: "reportProgress", args: { statusNote: "Halfway", output: checkpoint } }])}`, assignee: "self" }
          }
        ]);
      const filed = await deskAct("createTask_tasks", { goal, assignee: "eng.a" });
      if (filed?.ok !== true) throw new Error(`dispatching eng.a's task was refused: ${show(filed)}`);
      await until(async () => (await get(filed.taskId))?.status === "done", 30_000);
      await idle();

      const check = (tag: string, has: string[], hasNot: string[], what: string) => {
        const turns = toolsAt(tag);
        if (turns.length === 0) {
          fail(`a:${what}`, `no model request carried #${tag}#`);
          return;
        }
        for (const turn of turns) {
          const missing = has.filter((name) => !turn.tools.includes(name));
          const extra = hasNot.filter((name) => turn.tools.includes(name));
          if (missing.length > 0 || extra.length > 0) {
            fail(`a:${what}`, `${turn.block} at #${tag}# was offered ${show(turn.tools)}; missing ${show(missing)}, should not have ${show(extra)}`);
          }
        }
      };
      check("a-desk", [...FOUR, "listDelegates"], [...REMOVED, ...OWN, "dispatchTask", "reportProgress", "askUser"], "coordinator offered the four, not its own delegate tools");
      check("a-chief", [...FOUR, "listDelegates", ...OWN], [...REMOVED], "a coordinator set to manage its delegates gets addDelegate, removeDelegate, setFallback");
      check("a-conv", [...FOUR, "listDelegates"], [...REMOVED, ...OWN, "reportProgress", "askUser"], "no reportProgress off a task turn");
      check("a-task", [...FOUR, "listDelegates", "reportProgress", "askUser"], [...REMOVED, ...OWN], "a task turn offered reportProgress and askUser");
      check("a-step", ["reportProgress"], [...REMOVED, ...OWN], "a step turn offered reportProgress");

      // The step's own row holds the checkpoint; the task's result is the answering turn's.
      // The step is a task on the board, under the task that filed it.
      const steps = await deskAct("listTasks_tasks", { under: filed.taskId });
      const listed = (steps?.tasks ?? []).find((t: { goal?: string }) => t.goal?.startsWith("#a-step#") === true);
      // Read whole on the board it was filed on, the task's own session's: a listing carries no output.
      const filerSession = await sessionOf(filed.taskId);
      const step =
        listed === undefined || filerSession === undefined
          ? undefined
          : ((await alice.act("agent", filerSession, "getTask_tasks", { id: listed.id })) as { task?: Record<string, any> }).task;
      // Finished, so its run's note ("Halfway") went with the run; the checkpoint stays.
      if (step?.output !== checkpoint || step?.checkpoint !== true || step?.statusNote !== undefined) {
        fail(`a:the step checkpoints its own row`, `wanted the finished step's row to read output ${show(checkpoint)}, checkpoint, and no run note; read ${show(step)}; step turn's calls ${show(results("a-step"))}`);
      }
      const top = await get(filed.taskId);
      if (top?.status !== "done" || !String(show(top?.output)).includes("FINAL") || top?.checkpoint === true) {
        fail(`a:the task's result is the answering turn's`, `wanted eng.a's task completed with the answering turn's FINAL answer, no checkpoint; read ${show(top)}`);
      }
      notes.push(`a: step ${step?.id} read ${show({ output: step?.output, note: step?.statusNote })}; task ${show({ status: top?.status, output: top?.output })}`);
    });

    // ---- leg b: every updateTask field in every state ----------------------------------
    await leg("b", async () => {
      const file = async (input: Record<string, unknown>) => {
        const out = await deskAct("createTask_tasks", input);
        if (out?.ok !== true) throw new Error(`filing ${show(input)} was refused: ${show(out)}`);
        return out.taskId as string;
      };
      const anchor = await file({ goal: word("anchor"), assignee: "eng.b", held: true });
      const anchor2 = await file({ goal: word("anchor two"), assignee: "eng.b", held: true });
      const pending = await file({ goal: word("pending"), assignee: "eng.b", deps: [anchor] });
      const held = await file({ goal: word("held"), assignee: "eng.b", held: true });
      // Pending after a retry: stored as a failed first attempt leaves it, waiting on the held anchor.
      const retried = `retried-${RUN_STAMP}`;
      const now = Date.now();
      // Each session keeps its own board: the desk's is its session's.
      await runtime.stores.resourceState.set(
        "session",
        desk,
        `tasks/${retried}`,
        {
          id: retried,
          goal: word("retried"),
          status: "queued",
          attempts: 1,
          maxAttempts: 2,
          startedAt: now - 1000,
          assignee: "eng.b",
          deps: [anchor],
          feedback: "the first attempt failed",
          createdAt: now - 2000,
          updatedAt: now - 1000,
          revision: 1,
          writeLog: []
        } as never,
        "any" as never
      );
      const running = (await deskAct("createTask_tasks", { goal: `#b-running# ${word("running")} [slow:45000]`, assignee: "eng.b" })).taskId as string;
      const finished = (await deskAct("createTask_tasks", { goal: `#b-finished# ${word("finished")}`, assignee: "eng.b" })).taskId as string;
      await until(async () => (await get(running))?.status === "running", 20_000);
      await until(async () => (await get(finished))?.status === "done", 20_000);

      const states: Array<[name: string, id: string, allowed: boolean]> = [
        ["pending", pending, true],
        ["held", held, true],
        ["pending after a retry", retried, false],
        ["running", running, false],
        ["finished", finished, false]
      ];
      const value = (field: Field, path: "tool" | "action"): unknown => {
        const n = path === "tool" ? 1 : 2;
        switch (field) {
          case "goal":
            return word(`goal by ${path}`);
          case "title":
            return `Title by ${path}`;
          case "context":
            return `context by ${path}`;
          case "input":
            return { by: path };
          case "deps":
            return path === "tool" ? [anchor2] : [anchor, anchor2];
          case "priority":
            return n * 10;
          case "labels":
            return [`by-${path}`];
          case "metadata":
            return { [`by${path}`]: n };
          case "assignee":
            return path === "tool" ? "eng.a" : "eng.b";
          case "maxAttempts":
            return n + 2;
        }
      };
      /** What a read must show for `field` set to `v`. */
      const reads = (task: Record<string, any> | undefined, field: Field, v: unknown) =>
        field === "metadata" ? Object.entries(v as object).every(([k, x]) => task?.metadata?.[k] === x) : show(task?.[field]) === show(v);
      const stable = (task: Record<string, any> | undefined) => {
        if (task === undefined) return "missing";
        const { run: _run, statusNote: _note, ...rest } = task;
        return show(rest);
      };
      const STATE_WORD: Record<string, RegExp> = {
        pending: /queued/,
        held: /waiting/,
        "pending after a retry": /it is queued/,
        running: /it is running/,
        finished: /task_finished: task "[^"]+" is done/
      };

      for (const [name, id, allowed] of states) {
        for (const path of ["tool", "action"] as const) {
          for (const field of FIELDS) {
            const v = value(field, path);
            const before = await get(id);
            let out: any;
            if (path === "tool") {
              const tag = `b-${path}-${field}-${name.replaceAll(" ", "-")}`.toLowerCase();
              await deskTurn(`#${tag}# ${calls([{ toolName: "updateTask", args: { id, [field]: v } }])}`);
              out = results(tag, "updateTask")[0]?.result;
            } else {
              out = await deskAct("updateTask_tasks", { id, [field]: v });
            }
            const after = await get(id);
            if (allowed) {
              if (out?.ok !== true || !reads(after, field, v)) {
                fail(`b:${name}:${field} by ${path}`, `wanted the write to land and read back; answered ${show(out)}, read ${show(after?.[field])}`);
              }
              continue;
            }
            const error = String(out?.error ?? "");
            if (out?.ok !== false || !error.includes(field) || !STATE_WORD[name]!.test(error) || !error.includes(`task "${id}"`)) {
              fail(`b:${name}:${field} by ${path}`, `wanted a refusal naming ${field} and the ${name} state; answered ${show(out)}`);
            }
            if (stable(after) !== stable(before)) {
              fail(`b:${name}:${field} by ${path}`, `the refused write changed the row: ${stable(before)} → ${stable(after)}`);
            }
          }
          // A hold, and a release, by the same path.
          const status = name === "held" ? "queued" : "waiting";
          const before = await get(id);
          let out: any;
          if (path === "tool") {
            const tag = `b-${path}-status-${name.replaceAll(" ", "-")}`;
            await deskTurn(`#${tag}# ${calls([{ toolName: "updateTask", args: { id, status } }])}`);
            out = results(tag, "updateTask")[0]?.result;
          } else {
            out = await deskAct("updateTask_tasks", { id, status });
          }
          const after = await get(id);
          if (allowed) {
            // Put a released row back, so the next path finds it held.
            if (out?.ok !== true || after?.status !== status) fail(`b:${name}:status ${status} by ${path}`, `wanted it to land; answered ${show(out)}, status ${after?.status}`);
            if (name === "held" && after?.status === "queued" && path === "tool") await deskAct("updateTask_tasks", { id, status: "waiting" });
            if (name === "pending" && after?.status === "waiting") await deskAct("updateTask_tasks", { id, status: "queued" });
          } else if (out?.ok !== false || stable(after) !== stable(before)) {
            fail(`b:${name}:status ${status} by ${path}`, `wanted a refusal that writes nothing; answered ${show(out)}`);
          }
        }
        // A release with a reassign, in one write: only a held row, before it starts.
        if (!allowed) {
          const before = await get(id);
          const out = await deskAct("updateTask_tasks", { id, assignee: "eng.a", status: "queued" });
          const after = await get(id);
          if (out?.ok !== false || stable(after) !== stable(before)) {
            fail(`b:${name}:release with a reassign`, `wanted a refusal that writes nothing; answered ${show(out)}, ${stable(before)} → ${stable(after)}`);
          }
        }
      }
      // A held row is released and reassigned in one write, before it starts.
      const heldForDispatch = await file({ goal: `#b-dispatched# ${word("held for a release")}`, assignee: "eng.b", held: true });
      const dispatched = await deskAct("updateTask_tasks", { id: heldForDispatch, assignee: "eng.a", status: "queued" });
      await until(async () => (await get(heldForDispatch))?.status === "done", 20_000);
      const afterDispatch = await get(heldForDispatch);
      if (dispatched?.ok !== true || afterDispatch?.assignee !== "eng.a") {
        fail(`b:held:release with a reassign`, `wanted a held row released to eng.a; answered ${show(dispatched)}, read ${show(afterDispatch)}`);
      }

      // A cancel with an edit is refused, by tool and by action, and writes nothing.
      for (const path of ["tool", "action"] as const) {
        const before = await get(pending);
        let out: any;
        if (path === "tool") {
          await deskTurn(`#b-cancel-edit# ${calls([{ toolName: "updateTask", args: { id: pending, status: "cancelled", priority: 99 } }])}`);
          out = results("b-cancel-edit", "updateTask").at(-1)?.result;
        } else {
          out = await deskAct("updateTask_tasks", { id: pending, status: "cancelled", priority: 99 });
        }
        if (out?.ok !== false || !String(out?.error).startsWith("cancel_takes_no_edits") || stable(await get(pending)) !== stable(before)) {
          fail(`b:a cancel with an edit is refused by ${path}`, `answered ${show(out)}`);
        }
      }

      // A running task's reassign is refused, and its first worker's result lands.
      const swap = (await deskAct("createTask_tasks", { goal: `#b-swap# ${word("swap")} [slow:2500]`, assignee: "eng.b" })).taskId as string;
      await until(async () => (await get(swap))?.status === "running", 20_000);
      await deskTurn(`#b-swap-tool# ${calls([{ toolName: "updateTask", args: { id: swap, assignee: "eng.a" } }])}`);
      const byTool = results("b-swap-tool", "updateTask")[0]?.result as any;
      const byAction = await deskAct("updateTask_tasks", { id: swap, assignee: "eng.a" });
      await until(async () => (await get(swap))?.status === "done", 30_000);
      const swapped = await get(swap);
      for (const [path, out] of [["tool", byTool], ["action", byAction]] as const) {
        if (out?.ok !== false || !/one accountable worker/.test(String(out?.error))) {
          fail(`b:a running task's reassign is refused by ${path}`, `answered ${show(out)}`);
        }
      }
      const swapSession = swapped?.run?.sessionId as string | undefined;
      const swapWorker = swapSession === undefined ? undefined : (await runtime.stores.session.get(swapSession))?.state?.workerId;
      if (swapped?.status !== "done" || swapped?.assignee !== "eng.b" || swapWorker !== "eng.b" || !String(show(swapped?.output)).includes("b-swap")) {
        fail(`b:its first worker's result lands`, `wanted the row completed by eng.b with its answer; read ${show({ status: swapped?.status, assignee: swapped?.assignee, worker: swapWorker, output: swapped?.output })}`);
      }

      // A cancel lands until a task finishes, and records that a public action made it.
      const cancelled = await deskAct("updateTask_tasks", { id: running, status: "cancelled" });
      const afterCancel = await get(running);
      if (cancelled?.ok !== true || afterCancel?.status !== "cancelled") {
        fail(`b:a cancel lands on a running task`, `answered ${show(cancelled)}, read ${afterCancel?.status}`);
      }
      notes.push(`b: ${states.length} states × ${FIELDS.length} fields × 2 paths graded; the swap ran on ${swapWorker}`);
    });

    // ---- leg c: filing and delegates ---------------------------------------------------
    await leg("c", async () => {
      // A piece for a non-delegate, from eng.a's task session: refused; for its delegate: filed.
      const goal =
        `#c-piece# split it ` +
        calls([
          { toolName: "createTask", args: { goal: `#c-to-c# ${word("for a non-delegate")}`, assignee: "eng.c" } },
          { toolName: "createTask", args: { goal: `#c-to-c2# ${word("for a non-delegate, filed")}`, assignee: "eng.c" } },
          { toolName: "createTask", args: { goal: `#c-to-b# ${word("for a delegate")}`, assignee: "eng.b" } }
        ]);
      const filed = await deskAct("createTask_tasks", { goal, assignee: "eng.a" });
      await until(async () => (await get(filed.taskId))?.status === "done", 40_000);
      await idle();
      const tried = results("c-piece");
      const toC = tried.filter((t) => (t.args as { assignee?: string }).assignee === "eng.c");
      const toB = tried.find((t) => (t.args as { assignee?: string }).assignee === "eng.b");
      const taskSession = await sessionOf(filed.taskId);
      const pieces = taskSession === undefined ? [] : ((await alice.act("agent", taskSession, "listTasks_tasks", {}))?.tasks ?? []);
      if (toC.length !== 2 || toC.some((t) => (t.result as any)?.ok !== false || !/^unknown_assignee: "eng\.c"/.test(String((t.result as any)?.error))) || pieces.some((p: { assignee?: string }) => p.assignee === "eng.c")) {
        fail(`c:a piece for a non-delegate is refused`, `eng.a's calls for eng.c answered ${show(toC.map((t) => t.result))}; pieces on its board ${show(pieces.map((p: any) => [p.assignee, p.status]))}`);
      }
      if ((toB?.result as any)?.ok !== true || !pieces.some((p: { assignee?: string }) => p.assignee === "eng.b")) {
        fail(`c:a piece for a delegate is filed`, `answered ${show(toB?.result)}; pieces ${show(pieces.map((p: any) => [p.assignee, p.status]))}`);
      }

      // Under delegates: all, a worker hired mid-session is reachable at once.
      const fan = await alice.open("agent", { workerId: "fan" });
      const hireId = `my.new${RUN_STAMP.replace(/[^a-z0-9]/gi, "").slice(-6).toLowerCase()}`;
      await alice.act("agent", fan, "respond", { message: `#c-fan-before# ${calls([{ toolName: "createTask", args: { goal: word("before the hire"), assignee: hireId } }])}` });
      const before = results("c-fan-before", "createTask")[0]?.result as any;
      const hired = (await runAction({
        orgId: ORG,
        flow: (instances as Record<string, any>)[ROSTER_FLOW],
        actionName: "hire",
        input: { id: hireId, flow: "agent", instructions: "Hired mid-session." },
        userId: ALICE,
        sessionId: `roster-${ALICE}`,
        stores: runtime.stores,
        runtimeConfig: { ...runtime.runtimeConfig }
      } as never)) as { error?: unknown };
      if (hired.error !== undefined) throw new Error(`hiring ${hireId} failed: ${show(hired.error)}`);
      await alice.act("agent", fan, "respond", { message: `#c-fan-after# ${calls([{ toolName: "createTask", args: { goal: `#c-hired# ${word("after the hire")}`, assignee: hireId } }])}` });
      const after = results("c-fan-after", "createTask")[0]?.result as any;
      await idle();
      const hiredRow = after?.taskId === undefined ? undefined : (await alice.act("agent", fan, "getTask_tasks", { id: after.taskId }))?.task;
      if (before?.ok !== false || after?.ok !== true || hiredRow?.assignee !== hireId) {
        fail(`c:under all, a worker hired mid-session is reachable`, `before the hire ${show(before)}, after ${show(after)}, row ${show(hiredRow)}`);
      }

      // Bob's call to Alice's action is refused, and writes nothing.
      const target = await deskAct("createTask_tasks", { goal: word("alice's"), assignee: "eng.b", held: true });
      const beforeBob = show(await get(target.taskId));
      let bobs: string;
      try {
        bobs = `answered ${show(await bob.act("coordinator", desk, "updateTask_tasks", { id: target.taskId, status: "cancelled" }))}`;
      } catch (error) {
        bobs = `refused: ${error instanceof Error ? error.message.slice(0, 160) : String(error)}`;
      }
      if (!bobs.startsWith("refused") || show(await get(target.taskId)) !== beforeBob) {
        fail(`c:Bob's call to Alice's action is refused`, `${bobs}`);
      }
      notes.push(`c: eng.c ${show(toC.map((t) => (t.result as any)?.error?.slice(0, 40)))}; ${hireId} ${show({ before: before?.error?.slice(0, 40), after: after?.ok })}; Bob ${bobs.slice(0, 60)}`);
    });

    // Removed tools are no action either.
    const actions = Object.keys((instances as Record<string, any>).coordinator?.actions ?? {});
    const stale = actions.filter((name) => /^(addTask|assignTask|completeTask|failTask|cancelTask|readTask|blockTask)_/.test(name));
    if (stale.length > 0) fail(`a:no removed tool's action`, `the coordinator flow still has ${show(stale)}`);

    evidence(notes.join(" | "));
  } finally {
    await state.dispose();
  }
}).run();
