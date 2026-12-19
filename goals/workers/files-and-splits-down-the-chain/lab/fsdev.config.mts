/**
 * The goal's Lab: a goal-local worker tree on the real engine and a SQLite
 * store, served by Shift Manager's own command over HTTP, the way DevTeam is.
 * Two people sign in, each with their own verified bearer (`people.mts`); a
 * request with no bearer, or one nobody recognises, is refused.
 *
 * The tree (`../fixtures/workforce/`), on four flows: the built-in `agent`
 * flow and the coordinator, and two goal-local ones. `foreman` is an app's own
 * worker flow holding a task board (`workerFlow`'s): the task tools on its
 * model block, their actions, and the board's entries. `poster` takes
 * no task: its workers answer a person, and none can be a delegate.
 *
 * - `crew.planner` (`agent`) splits for `crew.one` and `crew.two`; `crew.solo`
 *   has no delegates.
 * - `desk.poster`, which takes no task. Leg c hires Alice's own coordinator
 *   listing it as its one delegate: a standard worker listing only delegates
 *   that take no task is refused when the tree registers.
 * - `shop.foreman`, on `foreman`, files for `crew.one`.
 * - `deep.d0` to `deep.d6`, each handing on to the next.
 * - `wide.top` hands to `wide.fan`, which fans out for two delegates.
 * - `real.lead`, on a real model, files for `crew.one` and `crew.two`.
 *
 * No real model but `real.lead`'s: every other turn is scripted by marks in
 * what it reads (`[file:<worker>]`, `[split:<a>,<b>]`, `[fan:<n>]`,
 * `[try-file]`, `[tools]`), and a task's notice is noted and files nothing.
 * The scripted model files through the tools the engine handed its turn, and
 * says which tools those were, so the check reads the turn's tool list off
 * the session, never the prompt.
 *
 * Read from the environment: `GOAL_STORE` (the store file), `GOAL_CHAIN_LIMIT`
 * (the app's chain cap, the workforce kit's `taskChainLimit`; unset, the
 * default) and `GOAL_REAL_MODEL` (the model `real.lead`'s `goal/real` names).
 *
 * Nothing here writes a row, a session or a notice: every change is an action
 * a person sends, or what the system does with it. Against another commit,
 * `run.mts` copies this folder and `fixtures/` into that checkout's `goals/`,
 * so every import resolves to that commit's packages.
 */
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as core from "@flow-state-dev/core";
import * as engine from "@flow-state-dev/engine";
import { sqliteStores } from "@flow-state-dev/store-sqlite";
import * as workforce from "@flow-state-dev/workforce";
import { workforce as workforceKit } from "@flow-state-dev/workforce/kit";
import { z } from "zod";
import { ORG, PEOPLE } from "./people.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const STORE = process.env.GOAL_STORE ?? "";
if (STORE === "") throw new Error("GOAL_STORE names no store file");
const CHAIN_LIMIT = process.env.GOAL_CHAIN_LIMIT === undefined || process.env.GOAL_CHAIN_LIMIT === "" ? undefined : Number(process.env.GOAL_CHAIN_LIMIT);
const REAL_MODEL = process.env.GOAL_REAL_MODEL ?? "";

const wf = workforce as unknown as Record<string, any>;
/** Whether `workerFlow` installs a definition's task board: it exports the entry points a definition declares. */
const BUILDER_BOARD = Array.isArray(wf.WORKER_ENTRY_POINTS);
const missing = ["workerFlow", "workerConfigSchema"].filter(
  (name) => typeof wf[name] !== "function",
);
if (missing.length > 0) throw new Error(`this commit's @flow-state-dev/workforce exports no ${missing.join(", ")}`);

/** The goal-local tree: the workforce kit reads it, and refuses on a file it can't load. */
const TREE = join(HERE, "..", "fixtures", "workforce");

// ---- the scripted model -------------------------------------------------------

type Message = { role?: string; content?: unknown };

/** A message's text, whatever shape its content takes. */
function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part) => (typeof part?.text === "string" ? part.text : JSON.stringify(part?.output ?? part ?? ""))).join("");
  return JSON.stringify(content ?? "");
}

/** The last thing a person (or a notice) said in this turn, and the tool results since. */
function lastAsk(messages: Message[]): { asked: string; results: Message[] } {
  let at = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]!.role === "user") {
      at = i;
      break;
    }
  }
  return { asked: at < 0 ? "" : textOf(messages[at]!.content), results: messages.slice(at + 1).filter((m) => m.role === "tool") };
}

/** The ask with its marks taken out. */
const plain = (asked: string) => asked.replace(/\[(?:file|split|fan):[^\]]*\]|\[try-file\]|\[tools\]/g, "").replace(/\s+/g, " ").trim();

/**
 * One turn's script, read from the marks in what it was asked:
 *
 * - a task's notice (`Task "…`, or its ending read as a `getTask` call) is noted, and files nothing;
 * - `[file:<worker>]` (the first one) files the ask, less that mark, for that worker;
 * - `[split:<a>,<b>]` files one piece for each;
 * - `[fan:<n>]` files `n` unassigned pieces;
 * - `[try-file]` files the ask with no assignee;
 * - `[tools]` says which tools the turn was handed.
 *
 * Every filing is a call of the turn's own task tools: `createTask` for a piece with an owner, `createTask` with `held` for an unassigned one, which stays held. After the calls,
 * the turn says what they answered.
 */
const scripted = {
  modelId: "scripted/worker",
  async generate() {
    throw new Error("the owned tool loop calls generateStep");
  },
  async generateStep(options: { messages?: Message[]; tools?: Array<{ name?: string }> }) {
    const { asked, results } = lastAsk(options.messages ?? []);
    const tools = (options.tools ?? []).map((tool) => String(tool.name ?? "")).sort();
    const toolsLine = asked.includes("[tools]") ? ` tools=${JSON.stringify(tools)}` : "";
    // A turn a task's ending woke: the notice's line, or the ending read as a getTask call in its place.
    const last = (options.messages ?? []).at(-1);
    const endingRead = last?.role === "tool" && JSON.stringify(last.content).includes('"toolCallId":"task-ending-');
    if (asked.startsWith('Task "') || endingRead) return { text: "Noted.", finishReason: "stop" };
    if (results.length > 0) {
      const answered = results.map((r) => textOf(r.content).slice(0, 300)).join(" | ");
      return { text: `The filings answered: ${answered}${toolsLine}`, finishReason: "stop" };
    }
    const calls: Array<{ toolCallId: string; toolName: string; args: Record<string, unknown> }> = [];
    const file = /\[file:([a-z0-9.-]+)\]/.exec(asked);
    const split = /\[split:([a-z0-9.,-]+)\]/.exec(asked);
    const fan = /\[fan:(\d+)\]/.exec(asked);
    if (file !== null) {
      calls.push({ toolCallId: "file-0", toolName: "createTask", args: { goal: asked.replace(file[0], "").replace(/\s+/g, " ").trim(), assignee: file[1]! } });
    } else if (split !== null) {
      split[1]!.split(",").forEach((assignee, i) => calls.push({ toolCallId: `split-${i}`, toolName: "createTask", args: { goal: `part ${i + 1} of: ${plain(asked)}`, assignee } }));
    } else if (fan !== null) {
      for (let i = 0; i < Number(fan[1]); i += 1) calls.push({ toolCallId: `fan-${i}`, toolName: "createTask", args: { held: true, goal: `piece ${i + 1} of: ${plain(asked)}` } });
    } else if (asked.includes("[try-file]")) {
      calls.push({ toolCallId: "try-0", toolName: "createTask", args: { held: true, goal: plain(asked) } });
    }
    if (calls.length > 0) return { toolCalls: calls, finishReason: "tool-calls" };
    return { text: `Done: ${plain(asked).slice(0, 200)}${toolsLine}`, finishReason: "stop" };
  },
};

const real = core.createModelResolver();
const modelResolver = Object.assign(
  (id: string, block?: string) => {
    if (id === "goal/real" || (REAL_MODEL !== "" && id === REAL_MODEL)) {
      if (REAL_MODEL === "") throw new Error("GOAL_REAL_MODEL names no model for real.lead");
      return (real as any)(REAL_MODEL, block);
    }
    if (block?.startsWith("coordinator-route")) throw new Error(`the goal scripts no routing evaluation (block "${block}")`);
    return scripted;
  },
  { resolveId: (id: string) => id },
);

// ---- the app ------------------------------------------------------------------

const doorInput = z.object({ message: z.string() });

/**
 * `poster`: a worker flow that takes no task. Before FIX-2083 it took a
 * delegated post; a delegate is now a worker whose flow takes tasks, so a
 * worker on it is listed by leg c's hired router and reaches no work.
 */
function posterFlow(installation: any) {
  const door = core.handler({
    name: "poster-run",
    inputSchema: z.unknown(),
    resources: { ...installation.resources },
    execute: async (_input: unknown, ctx: any) => `${(await installation.resolveWorker(ctx, "poster")).id} heard the post.`,
  });
  return core.defineFlow({
    kind: "poster",
    configSchema: wf.workerConfigSchema(),
    session: installation.session(),
    resources: { ...installation.resources, ...(wf.workerMessagesResources ?? {}) },
    actions: { respond: { inputSchema: doorInput, block: door, userMessage: (i: { message: string }) => i.message } },
    // Every worker flow hears messages (FIX-2238); an older commit has no entry to build.
    ...(typeof wf.messageReceivedEntry === "function"
      ? { internal: { actions: { onMessageReceived: wf.messageReceivedEntry({ installation, flowKind: "poster" }) } } }
      : {}),
  } as never);
}

/**
 * `foreman`: an app's own worker flow, holding a task board as an app does.
 * Its turn is one model block with the task tools in its `uses`.
 */
function foremanFlow(installation: any, taskBoard?: any) {
  // From the release whose `workerFlow` installs the task board (FIX-3303), the flow
  // returns its definition with its entry points. Before it, an app spread
  // `defineSessionBoard`'s pieces; a commit with neither builds the flow with no
  // board, and its worker files nothing.
  const built = BUILDER_BOARD ? undefined : typeof wf.defineSessionBoard === "function" ? wf.defineSessionBoard({ installation, flowKind: "foreman" }) : undefined;
  const tools = BUILDER_BOARD ? taskBoard.tools : built?.tools;
  const resolveWorker = core.handler({
    name: "foreman-resolve-worker",
    inputSchema: z.unknown(),
    outputSchema: z.object({ worker: z.string() }),
    resources: { ...installation.resources },
    execute: async (_input: unknown, ctx: any) => ({ worker: (await installation.resolveWorker(ctx, "foreman")).id }),
  });
  const answer = core.generator({
    name: "foreman-answer",
    model: "scripted/foreman",
    inputSchema: doorInput,
    ...(tools === undefined ? {} : { uses: [tools] }),
    user: (input: { message: string }) => input.message,
  } as never);
  const definition = {
    kind: "foreman",
    configSchema: wf.workerConfigSchema(),
    session: built === undefined ? installation.session() : { ...installation.session(built.sessionStateShape), serverOwned: [...built.serverOwned] },
    resources: { ...installation.resources, ...(built?.resources ?? {}) },
    request: { hooks: { requestStarted: [resolveWorker] } },
    actions: {
      respond: { inputSchema: doorInput.strict(), block: answer, userMessage: (input: { message: string }) => input.message },
      ...(built?.actions ?? {}),
    },
  };
  if (BUILDER_BOARD) return { ...definition, onMessageReceived: answer, onTaskSettled: answer };
  return core.defineFlow({ ...definition, internal: { actions: built === undefined ? {} : built.entries(answer) } } as never);
}

/**
 * The workforce kit over the tree: its built-in `agent` and coordinator, and
 * the two goal-local flows, each built on the installation the kit hires.
 * The foreman files its delegates' tasks.
 */
const kit = workforceKit({
  agent: {},
  coordinator: { routeModel: "scripted/route" },
  ...(CHAIN_LIMIT === undefined ? {} : { taskChainLimit: CHAIN_LIMIT }),
});
const workerFlows = {
  poster: wf.workerFlow(posterFlow),
  // A definition's roles are read from its entry points; a defined flow names them.
  foreman: wf.workerFlow(foremanFlow, BUILDER_BOARD ? {} : { roles: ["manager"] }),
};

const bearers = Object.values(PEOPLE).map((person) =>
  engine.createBearerSecretPrincipalResolver({ secret: person.bearer, principal: { userId: person.userId, orgId: ORG } }),
);
/** One secret per person; a request with none, or one nobody recognises, is refused. */
const resolvePrincipal = async (context: unknown) => {
  for (const verify of bearers) {
    try {
      const principal = await verify(context as never);
      if (principal !== null) return principal;
      break;
    } catch (error) {
      if (!(error instanceof engine.PrincipalResolutionError)) throw error;
    }
  }
  throw new engine.PrincipalResolutionError("no verified bearer");
};

export default engine.createFlowState({
  kits: [kit],
  folders: { scopes: [{ path: dirname(TREE), scope: "folder" }], trusted: (root: string) => root === dirname(TREE) },
  fill: { [workforceKit.slots.workerFlows]: workerFlows },
  stores: { default: { primary: sqliteStores({ filename: STORE }) } },
  modelResolver,
  resolvePrincipal,
} as never);
