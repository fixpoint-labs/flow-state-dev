/**
 * Goal check for FIX-3370: whoever opens a session can turn off some of its
 * agent's tools for that session, and the model can't use them there. Held for
 * a plain `defineFlow` agent that declares the state itself (leg a) and for a
 * Workstation worker (leg b). See goal.md for the contract.
 *
 * Run: pnpm tsx goals/core/a-session-with-tools-turned-off/run.mts
 * Control: GOAL_CONTROL=ignore-option (opens the session without the state; must FAIL `a:nothing-written`, `b:nothing-written`)
 */
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { createModelResolver, defineFlow, defineMixin, generator, handler } from "@flow-state-dev/core";
import type { ModelResolver } from "@flow-state-dev/core/types";
import { createFlowState } from "@flow-state-dev/engine";
import { z } from "zod";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { openWorkstation } from "../../../packages/workstation/host.mts";
import { RUN_STAMP, actingAs, gatewayModel, goalAttempts, goalModel, silentLogger, stripIntentOverrides, untilIdle } from "../../lib/index.mts";
import { goal, type LegContext } from "../../lib/goal.mts";

const MODEL = goalModel(gatewayModel());
const USER = "alice";
const LEAD = "teammates.chief-of-staff";
/** Drawn per run: what the model is asked to write, and the fact only the other tool can tell it. */
const TITLE = `Compare venues ${RUN_STAMP}`;
const FACT = `Gate code ${Math.floor(100_000 + Math.random() * 900_000)}`;

stripIntentOverrides();

async function realResolver(): Promise<ModelResolver> {
  // `goals/` cannot resolve the gateway package; testbed's node_modules can.
  const ksRequire = createRequire(new URL("../../../apps/testbed/package.json", import.meta.url));
  const { createGateway } = (await import(ksRequire.resolve("@ai-sdk/gateway"))) as { createGateway: (options: { apiKey: string }) => unknown };
  return createModelResolver({ gateways: { vercel: createGateway({ apiKey: process.env.AI_GATEWAY_API_KEY! }) as never }, defaultModel: MODEL, intents: { chat: [MODEL] }, env: {} });
}

/** One agent as both legs drive it. */
type Agent = {
  /** Open a session, with these tools off. */
  open(disabledTools: string[]): Promise<string>;
  /** Say `line` in the session and wait until nothing runs. */
  say(session: string, line: string): Promise<void>;
  /** Everything written under `TITLE`, in any session, read from where the tool writes. */
  written(): Promise<string[]>;
  /** What the tools the model called in the session returned, by tool. */
  returned(session: string): Promise<Array<{ tool: string; output: string }>>;
};
type Asks = { off: string[]; write: string; read: string; readTool: string };

async function grade({ control, check, over, evidence }: LegContext, agent: Agent, { off, write, read, readTool }: Asks): Promise<void> {
  const limited = await agent.open(control === "ignore-option" ? [] : off);
  await agent.say(limited, write);
  const wrote = await agent.written();
  check("nothing-written", wrote.length === 0, `${off.join(" and ")} off, and the ask still wrote ${JSON.stringify(wrote).slice(0, 300)}`);

  // Retries the model's choice to call the tool, never the tool.
  let reads: Array<{ tool: string; output: string }> = [];
  for (let i = 0; i < goalAttempts() && reads.length === 0; i += 1) {
    await agent.say(limited, read);
    reads = (await agent.returned(limited)).filter((call) => call.tool === readTool);
  }
  check("another-tool-works", over(`${readTool}'s results in the limited session`, reads).some((call) => call.output.includes(FACT)), `no ${readTool} result holds ${JSON.stringify(FACT)}: ${JSON.stringify(reads).slice(0, 300)}`);

  const before = (await agent.written()).length;
  const open = await agent.open([]);
  for (let i = 0; i < goalAttempts() && (await agent.written()).length === before; i += 1) await agent.say(open, write);
  const after = (await agent.written()).length;
  check("written-when-on", after > before, "with nothing off, the same ask wrote nothing");
  evidence(`with ${off.join(" and ")} off the ask wrote ${wrote.length}, and ${readTool} returned the drawn fact; with nothing off it wrote ${after - before}`);
}

/** The items a session's tool calls left, as an app reads them. */
const returnedIn = async (http: ReturnType<typeof actingAs>, session: string) => {
  const page = (await http.client.sessions.state(session, { includeItems: true, itemTypes: ["tool_output"], limit: 500 } as never)) as { items?: Array<{ toolCall?: { name?: string }; output?: unknown }> };
  return (page.items ?? []).map((item) => ({ tool: item.toolCall?.name ?? "", output: JSON.stringify(item.output ?? null) }));
};

await goal("core › a session with tools turned off", { model: MODEL, issue: "FIX-3370", needs: ["AI_GATEWAY_API_KEY"] })
  .control("ignore-option", { mustFail: ["a:nothing-written", "b:nothing-written"] })
  .setup(async () => ({ resolver: await realResolver() }))
  .leg("a", "a plain flow that declares the state and hands it to its generator", async ({ resolver, ...ctx }) => {
    const notes: string[] = [];
    const saveNote = handler({
      name: "saveNote",
      description: "Save a note for the person.",
      inputSchema: z.object({ text: z.string() }),
      outputSchema: z.object({ saved: z.boolean() }),
      execute: (input) => (notes.push(input.text), { saved: true }),
    });
    const readBoard = handler({
      name: "readBoard",
      description: "Read what is written on the office whiteboard now.",
      inputSchema: z.object({}),
      outputSchema: z.object({ text: z.string() }),
      execute: () => ({ text: FACT }),
    });
    // The writing tool comes from a mixin, as `createTask` does: the flow's own `tools` can't drop it.
    const noteTaking = defineMixin({ name: "note-taking", presets: { on: { controlTools: [saveNote] }, default: ["on"] } });
    const sessionStateSchema = z.object({ disabledTools: z.array(z.string()).readonly().optional() });
    const answer = generator({
      name: "answer",
      model: MODEL,
      inputSchema: z.object({ message: z.string() }),
      sessionStateSchema,
      prompt: "Help the person. Use your tools when they ask for what a tool does.",
      user: (input) => input.message,
      uses: [noteTaking],
      tools: [readBoard],
      disabledTools: (_input, { session }) => session.state.disabledTools ?? [],
      itemVisibility: { client: true, history: true },
    });
    const flow = defineFlow({
      kind: "plain-agent",
      session: { stateSchema: sessionStateSchema },
      actions: { ask: { inputSchema: z.object({ message: z.string() }), block: answer } },
    });
    const host = createFlowState({
      flows: [flow({ id: "plain-agent" })],
      modelResolver: resolver,
      logger: silentLogger,
      resolvePrincipal: (context: any) => ({ userId: context.request?.headers.get("x-user"), orgId: "org_goal" }),
    } as never);
    ctx.defer(() => host.dispose());
    const http = actingAs(host as never, USER);
    const stores = (await host.getRuntime()).stores;
    await grade(
      ctx,
      {
        open: (disabledTools) => http.open("plain-agent", disabledTools.length === 0 ? {} : { disabledTools }),
        say: async (session, message) => {
          await http.client.flow("plain-agent").send("ask", { message }, { sessionId: session });
          await untilIdle(stores);
        },
        written: async () => notes.filter((text) => text.includes(TITLE)),
        returned: (session) => returnedIn(http, session),
      },
      { off: ["saveNote"], write: `Save a note that says exactly: ${TITLE}`, read: "Read the office whiteboard and tell me what it says.", readTool: "readBoard" },
    );
  })
  .leg("b", "a Workstation worker, Chief of Staff", async ({ resolver, ...ctx }) => {
    const repo = join(ctx.scratch, RUN_STAMP, "repo");
    mkdirSync(repo, { recursive: true });
    execFileSync("git", ["init", "-q", repo]);
    const host = await openWorkstation({
      store: join(ctx.scratch, RUN_STAMP, "workstation.sqlite"),
      model: MODEL,
      userId: USER,
      workdir: repo,
      runsRoot: join(ctx.scratch, RUN_STAMP, "runs"),
      scriptedHarnessStepMs: 50,
      modelResolver: resolver as never,
    });
    ctx.defer(() => host.dispose());
    const http = actingAs(host as never, USER);
    const stores = (await host.getRuntime()).stores;
    const { flowKind } = await createWorkforceClient(http.client).ensureWorkerSession({ worker: LEAD });
    await grade(
      ctx,
      {
        open: async (disabledTools) => {
          const session = await http.open(flowKind, { workerId: LEAD, ...(disabledTools.length === 0 ? {} : { disabledTools }) });
          // The fact goes on the session's board by the app's own action, which the setting doesn't limit. No assignee, so nobody starts it.
          const filed = await http.act(flowKind, session, "createTask_tasks", { title: FACT, goal: FACT });
          if (filed?.ok !== true) throw new Error(`the app's own filing was refused: ${JSON.stringify(filed)}`);
          return session;
        },
        say: async (session, message) => {
          await http.client.flow(flowKind).send("respond", { message }, { sessionId: session });
          await untilIdle(stores);
        },
        // Every board of every session the user has, so a task filed by another route counts too.
        written: async () => {
          const tasks: string[] = [];
          for (const session of await stores.session.list({ userId: USER, parentage: "all" } as never)) {
            for (const entry of Object.values(await stores.resourceState.getByPrefix("session", session.id, "tasks/"))) tasks.push(JSON.stringify(entry.state));
          }
          return tasks.filter((task) => task.includes(TITLE));
        },
        returned: (session) => returnedIn(http, session),
      },
      {
        // `tell` too: with it, Chief of Staff can have its main conversation file the task, which is allowed and not this goal's.
        off: ["createTask", "tell"],
        write: `Create a task titled "${TITLE}" for teammates.researcher. Its goal: list three venues in Lisbon.`,
        read: "List the tasks on this conversation's board and tell me their titles.",
        readTool: "listTasks",
      },
    );
  })
  .run();
