/**
 * A host running the worker model on the real engine, for the worker-model
 * tests: two worker flows registered once each, the roster flow with the
 * hire, fork, edit, fire and reset blocks, and an HTTP router whose caller is the
 * verified user in an `x-user` header. Two hosts built over one store are two
 * processes of one app.
 *
 * `fixture-worker`'s door answers with what the turn ran as: the worker, its
 * instructions and settings as its flow parsed them, its skills, and which of
 * the two documents it reaches. Given `share:<key>`, it also writes a shared
 * entry through `writeShared`. Given `roster`, it also answers the session
 * user's roster as the turn reads it (the list the identity line names from).
 */
import {
  defineFlow,
  defineResource,
  dispatcher,
  handler,
  taskDispatchInputSchema
} from "@flow-state-dev/core";
import type { FlowInstance, InitialSkill } from "@flow-state-dev/core/types";
import {
  createFlowApiRouter,
  createFlowRegistry,
  createInProcessFetch,
  runAction,
  type StoreRegistry
} from "@flow-state-dev/engine";
import { createClient } from "@flow-state-dev/client";
import { workerMessagesResources } from "../src/messages/message-log";
import { ROUTINES_MARK } from "../src/routines/keys";
import { messageReceivedEntry } from "../src/messages/message-received-entry";
import { createWorkforceClient } from "../src/workers/client";
import { createWorkerHireBlocks } from "../src/workers/hire-blocks";
import { createWorkerInstallation, type WorkerInstallation } from "../src/workers/installation";
import { defineWorkerRosterFlow } from "../src/workers/roster-flow";
import { sharedResource, writeShared } from "../src/shared-resource";
import { createWorkerLookup } from "../src/worker-lookup";
import { workerConfigSchema } from "../src/worker-config";
import type { WorkerManifest } from "../src/manifest";
import { z } from "zod";

/** The organization a caller is in unless a test names another. */
export const ORG = "acme";

export const FIXTURE = "fixture-worker";
export const OTHER = "other-worker";

/** A document, the shape `resourcesFromDocs` produces: org-scoped, body as content. */
function document(ref: string) {
  return defineResource({
    ref,
    scope: "org",
    stateSchema: z.object({}).passthrough(),
    default: {},
    content: `# ${ref}`,
    llmReadable: true,
    llmWritable: true
  });
}

/** Two documents a worker may be granted. */
export const handbook = document("handbook");
export const ledger = document("ledger");

/** A shared resource every entry of which names who wrote it. */
export const teamNotes = sharedResource("team-notes/*", { text: z.string() });

/** Two standard workers, one per worker flow, the way the loader reads them. */
export function standardWorkers(
  overrides: { researcherBody?: string; researcherMixins?: Record<string, string[]>; plannerTools?: string[] } = {}
): WorkerManifest[] {
  return [
    {
      id: "researcher",
      declared: {
        flow: FIXTURE,
        description: "Finds things out.",
        tone: "formal",
        mixins: overrides.researcherMixins ?? { routines: ["tools"] }
      },
      body: overrides.researcherBody ?? "Research carefully.",
      teamInstructions: "We cite sources.",
      skills: [skill("cite")]
    },
    { id: "planner", declared: { flow: OTHER, description: "Plans.", tools: overrides.plannerTools ?? ["search"] }, body: "Plan the week.", skills: [] }
  ];
}

export function skill(name: string): InitialSkill {
  return { name, skillMd: `---\nname: ${name}\ndescription: ${name}\n---\n${name}` };
}

/** What `fixture-worker`'s door answers. */
export type TurnAnswer = {
  worker: string;
  standard: boolean;
  instructions: string | null;
  teamInstructions: string | null;
  tone: string;
  /** The mixins and presets the worker picks, as its flow parsed them. */
  mixins: Record<string, string[]>;
  /** The worker's `tools:` line, or `null` when it writes none. */
  tools: string[] | null;
  skills: string[];
  /** Each skill's `SKILL.md`, in the order of `skills`. */
  skillMds: string[];
  handbook: boolean;
  ledger: boolean;
  /** Only when the message is `roster`: the turn's roster, by id, name and whether it is standard. */
  roster?: { id: string; name: string | null; standard: boolean }[];
};

export type HostOptions = {
  standard?: WorkerManifest[];
  /** Keep `fixture-worker` for standard workers. */
  standardOnly?: boolean;
  /** The skills a user's own worker may name; omitted, the standard workers'. */
  skills?: InitialSkill[];
  /** The settings of `fixture-worker` a user may see on the roster. */
  showSettings?: string[];
  /** `fixture-worker` declares no `tone`: a host older (or newer) than the rows it reads. */
  withoutTone?: boolean;
  /** `OTHER` answers only inside a task, as a coder's flow does. */
  taskSessionsOnly?: boolean;
};

export type Host = ReturnType<typeof bootHost>;

/** A worker's `mixins:` pick and `tools:` line, as the agent flow takes them. */
const mixins = z.record(z.string(), z.array(z.string())).default({});
const tools = z.array(z.string()).optional();

const doorInput = z.object({ message: z.string() }).strict();

function workerFlow(flow: string, installation: WorkerInstallation, withoutTone = false, taskSessionsOnly = false, keepsRoutines = false) {
  const door = handler({
    name: `${flow}-run`,
    inputSchema: doorInput,
    // The documents stay on the flow: a block that declared one would hand it
    // back to every worker, past any grant.
    resources: { ...installation.resources, teamNotes },
    execute: async (input, ctx): Promise<TurnAnswer> => {
      const worker = await installation.resolveWorker(ctx, flow);
      // "wait" holds the turn until it is stopped, for a test of a running turn.
      if (input.message === "wait") {
        await new Promise((resolve) => (ctx.signal.aborted ? resolve(undefined) : ctx.signal.addEventListener("abort", resolve, { once: true })));
        throw new DOMException("The turn was stopped.", "AbortError");
      }
      if (input.message === "fail") throw new Error("The turn failed.");
      if (input.message.startsWith("share:")) {
        await writeShared(ctx as never, "teamNotes", input.message.slice("share:".length), { text: input.message });
      }
      const config = worker.config as Record<string, unknown>;
      return {
        worker: worker.id,
        standard: worker.standard,
        instructions: (config.instructions as string | undefined) ?? null,
        teamInstructions: (config.teamInstructions as string | undefined) ?? null,
        tone: String(config.tone),
        mixins: (config.mixins as Record<string, string[]> | undefined) ?? {},
        tools: (config.tools as string[] | undefined) ?? null,
        skills: ((config.workerSkills as InitialSkill[] | undefined) ?? []).map((s) => s.name),
        skillMds: ((config.workerSkills as InitialSkill[] | undefined) ?? []).map((s) => s.skillMd),
        handbook: worker.reaches("handbook"),
        ledger: worker.reaches("ledger"),
        ...(input.message === "roster"
          ? {
              roster: (await installation.roster(ctx)).map((row) => ({
                id: row.id,
                name: row.name,
                standard: row.standard
              }))
            }
          : {})
      };
    }
  });
  // A task's turn: runs as the session's worker, like the door.
  const work = handler({
    name: `${flow}-work`,
    resources: { ...installation.resources },
    execute: async (_input, ctx) => {
      const worker = await installation.resolveWorker(ctx, flow);
      return { worker: worker.id };
    }
  });
  return defineFlow({
    kind: flow,
    configSchema: withoutTone
      ? workerConfigSchema().extend({ apiToken: z.string().optional(), mixins, tools })
      : workerConfigSchema().extend({ tone: z.string().default("plain"), apiToken: z.string().optional(), mixins, tools }),
    session: installation.session(),
    resources: { ...installation.resources, handbook, ledger, teamNotes, ...(taskSessionsOnly ? workerMessagesResources : {}) },
    ...(taskSessionsOnly ? { internal: { actions: { onMessageReceived: messageReceivedEntry({ installation, flowKind: flow, hears: "task-sessions" }) } } } : {}),
    actions: {
      // `keepsRoutines`: the mark a worker flow whose turn carries the routines preset puts on its door.
      respond: { inputSchema: doorInput, block: door, userMessage: (i: { message: string }) => i.message, ...(keepsRoutines ? { [ROUTINES_MARK]: true } : {}) }
    },
    // The gate lets every task through: what is under test is the child's
    // birth, which happens before any gate runs.
    task: { actions: { onTaskReceived: { block: work, from: { boardId: "board", gate: (entry) => entry } } } }
  });
}

/**
 * A flow that hands a task to `fixture-worker`, naming the task's worker the
 * way a list's fallback does: `createWorkerLookup(...).state`.
 */
function filerFlow() {
  const lookup = createWorkerLookup({ instanceAt: () => undefined, declared: [] });
  return defineFlow({
    kind: "filer",
    actions: {
      send: {
        inputSchema: taskDispatchInputSchema,
        block: dispatcher({
          name: "filer-send",
          type: "task",
          action: "onTaskReceived",
          flowKind: FIXTURE,
          session: "per-task",
          state: lookup.state
        })
      }
    }
  });
}

/** One host of the app over `stores`. */
export function bootHost(stores: StoreRegistry, options: HostOptions = {}) {
  let flows: Record<string, unknown> = {};
  const installation = createWorkerInstallation({
    standardWorkers: options.standard ?? standardWorkers(),
    workerFlows: () => flows as never,
    documents: { handbook, ledger },
    ...(options.skills !== undefined ? { skills: options.skills } : {})
  });
  // The fixture flow keeps routines, as a flow with the routines mixin does; the other doesn't.
  const fixture = workerFlow(FIXTURE, installation, options.withoutTone === true, false, true);
  const other = workerFlow(OTHER, installation, false, options.taskSessionsOnly === true);
  flows = {
    [FIXTURE]:
      options.standardOnly === true || options.showSettings !== undefined
        ? {
            flow: fixture,
            standardOnly: options.standardOnly === true,
            ...(options.showSettings === undefined ? {} : { showSettings: options.showSettings })
          }
        : fixture,
    [OTHER]: other
  };

  const blocks = createWorkerHireBlocks(installation);
  const rosterFlow = defineWorkerRosterFlow(installation, {
    hire: { inputSchema: blocks.hire.inputSchema, block: blocks.hire },
    fork: { inputSchema: blocks.fork.inputSchema, block: blocks.fork },
    edit: { inputSchema: blocks.edit.inputSchema, block: blocks.edit },
    fire: { inputSchema: blocks.fire.inputSchema, block: blocks.fire },
    reset: { inputSchema: blocks.reset.inputSchema, block: blocks.reset }
  });

  const instances = {
    [FIXTURE]: fixture() as unknown as FlowInstance,
    [OTHER]: other() as unknown as FlowInstance,
    roster: rosterFlow() as unknown as FlowInstance,
    filer: filerFlow()() as unknown as FlowInstance
  };
  const registry = createFlowRegistry();
  for (const instance of Object.values(instances)) registry.register(instance);
  const router = createFlowApiRouter({
    registry,
    stores,
    staleSweepIntervalMs: 0,
    resolvePrincipal: (context: any) => {
      const user = context.request?.headers.get("x-user");
      return typeof user === "string" ? { userId: user, orgId: context.request.headers.get("x-org") ?? ORG } : null;
    }
  });

  const inProcess = createInProcessFetch(router);

  /** A fetch that hands a request to this host's router as `userId`. */
  const fetcherFor =
    (userId: string, orgId?: string) =>
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const headers = new Headers(init?.headers);
      headers.set("x-user", userId);
      if (orgId !== undefined) headers.set("x-org", orgId);
      return inProcess(input, { ...init, headers });
    };

  const client = (userId: string, orgId?: string) =>
    createWorkforceClient(createClient({ userId, fetcher: fetcherFor(userId, orgId) }));

  /** POST a session create as `userId`. */
  const create = async (userId: string, flow: string, body: Record<string, unknown>) => {
    const res = await fetcherFor(userId)(`/api/flows/${flow}/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId, ...body })
    });
    return { status: res.status, body: (await res.json()) as { session?: { id: string }; error?: string } };
  };

  /** One turn on `fixture-worker` (or `flow`) as `userId`, in process. */
  const turn = async (userId: string, sessionId: string, message = "hello", flow: string = FIXTURE, orgId = ORG) => {
    const result = await runAction({
      flow: instances[flow as keyof typeof instances],
      actionName: "respond",
      input: { message },
      userId,
      orgId,
      sessionId,
      stores,
      runtimeConfig: {}
    });
    return result as { output?: TurnAnswer; error?: { message?: string } | unknown };
  };

  /** Run a roster action as `userId`, in process, on their roster session. */
  const rosterAction = async (userId: string, action: "hire" | "fork" | "edit" | "fire" | "reset", input: unknown, orgId = ORG) => {
    const result = await runAction({
      flow: instances.roster,
      actionName: action,
      input,
      userId,
      orgId,
      sessionId: `roster-admin-${userId}-${orgId}`,
      stores,
      runtimeConfig: {}
    });
    return result as { output?: unknown; error?: unknown };
  };

  /** Every request on `sessionId`, once none is still running. */
  const settled = async (sessionId: string) => {
    const deadline = Date.now() + 5_000;
    while ((await stores.request.list({ sessionId })).some((r) => r.status === "in_progress")) {
      if (Date.now() > deadline) throw new Error(`a request on ${sessionId} never finished`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return stores.request.list({ sessionId, withItems: true });
  };

  return { installation, registry, router, instances, client, create, turn, rosterAction, fetcherFor, settled };
}

/** An error's message, whatever shape a run reported it in. */
export function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error !== null && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return String(error);
}
