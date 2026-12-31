/**
 * The workforce kit: workforce installed into an app with one config object.
 *
 * `createFlowState({ kits: [workforce({ agent: { model } })], folders })`
 * reads the `workforce/` folder in every folder the app names as a scope (its
 * own, the repo's `.flow-state/`, the user's, and each enabled plugin), builds
 * the worker model over the workers they declare, and serves one copy of each
 * worker flow and the roster flow. The host never builds the installation or
 * hires: those are this kit's install.
 *
 * One slot per file convention is filled from those folders by the engine's
 * shared walk (`workforceFileSlots`): `workers` (each `WORKER.md`), `teams`,
 * `skills`, `packages`, `resources`, `references`, `instructionFills` (lines
 * a kit or plugin adds to a slot a worker's `instructionSlots:` declares, each
 * drawn after its instructions with who gave it; a file at
 * `<worker folder>/slots/<slot>.md`, or `{ worker, slot, text }` in code, at
 * most 250 characters), and `code`, the files `fsdev gen` registers, checked
 * against `generated`. On one worker id, a
 * later scope's file wins, so the repo's folder wins over the user's. A file
 * under `workforce/` none of them reads is a line in the install report.
 *
 * These slots take what other kits and the app add:
 *
 * - `workerFlows` (keyed by flow name): worker flows beside the built-in
 *   `agent`, each an entry as `workerFlow(…)` builds one, so a flow that needs
 *   the installation receives it rather than closing over a variable filled
 *   later. An entry keyed `agent` or `coordinator` replaces the kit's own,
 *   which is then not configured here.
 * - `uses` (a list): mixins added to the agent and coordinator flows
 *   this kit builds, as the harness kit adds its readiness.
 * - `flows` (keyed): flows that aren't worker flows but are built on the
 *   installation (an app's projects flow, say). Each entry is
 *   a builder handed the installation; the kit serves what it returns beside
 *   its worker flows. Workforce ships none of its own.
 * - `sessionFields` (keyed by field name): values on every worker session
 *   that only the server writes, each `{ schema }`: written once, when the
 *   user's conversation opens (`setSessionFields`), and carried down each
 *   hand-over. A create that seeds one is refused, naming it, and the client
 *   reads it off the session. Every field is visible to the session's
 *   browser: never put a secret here.
 * - `hooks` (one key per point): blocks to run at `requestStarted`,
 *   `requestFinished` and `taskSettled` (`orchestration.taskSettled`) on
 *   every worker flow, built-in or the app's: `[workforce.slots.hooks.taskSettled]: [notify]`.
 *   `.at("<block>")` before the point fills only the one declaring block with
 *   that name. They run after Workforce's own fills on the same point (the
 *   user-turn mark, the routine seed, a failure's report and a failed task's
 *   subscriptions ending), other kits' in install order, the app's last.
 *   An answer point is not here: a kit that wants one adds a mixin to `uses`.
 *
 * The kit adds four mixins of workforce's own to those flows, over its
 * installation: consulting another conversation (`consultSessions`), the
 * routine tools, hiring and firing on the user's approval (`hireWorkers`),
 * and writing skills and giving them to workers on the user's approval
 * (`writeSkills`). A worker gets each only by picking it in its file, or by
 * naming its tools in its `tools:` line.
 */
import { defineKit, slot, type MixinRef, type HookSlotFill, type UsesEntry } from "@flow-state-dev/core";
import { WORKFORCE_HOOK_POINTS } from "../workers/own-fills";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { z } from "zod";
import { sessionFieldSchema, type SessionField } from "../workers/session-fields";
import { AGENT_FLOW, defineAgentWorkerFlow, type AgentWorkerFlowOptions } from "../agent-worker-flow";
import { COORDINATOR_FLOW } from "../coordinator/coordinator-keys";
import { defineCoordinatorFlow, type CoordinatorFlowOptions } from "../coordinator/coordinator-flow";
import type { WorkerFlowEntry } from "../hire";
import type { BlockDefinition } from "@flow-state-dev/core/types";
import { assembleRoster, type WorkforceFills } from "../loader/roster";
import { ungeneratedCode, workforceFileSlots } from "../loader/slots";
import { consultSessionsMixin, type ConsultSessionsOptions } from "../messages/consult";
import type { MessageLimits } from "../messages/message-limits";
import { referencesFromDocs } from "../references-from-docs";
import type { ResourceModules } from "../resource-modules";
import { resourcesFromDocs } from "../resources-from-docs";
import { splitResourceModules } from "../split-resource-modules";
import { createRoutinesMixin, type RoutinesOptions } from "../routines/routines";
import { githubServiceFlow, type GitHubServiceFlowOptions } from "../service-flows/github/service-flow";
import { internalServiceFlow, type InternalServiceFlow, type InternalServiceFlowOptions } from "../service-flows/internal-events/service-flow";
import type { HireChecks } from "../workers/hire-blocks";
import { hireWorkersMixin } from "../workers/roster-tools";
import { writeSkillsMixin } from "../workers/skill-tools";
import { createWorkerInstallation, type WorkerInstallation } from "../workers/installation";
import { reassertRoutineIndexes } from "../routines/reassert-indexes";
import { hireWorkforce } from "../workers/register";
import { countingSpend } from "../workers/worker-usage";
import { workerFlow, type RetiredSetting } from "../workers/worker-flow";

/** The built-in agent flow's options, as the kit's config takes them. */
export type WorkforceAgentOptions = Omit<AgentWorkerFlowOptions, "installation"> & {
  /** The settings a user sees on a worker's roster row (`icon`, `color`). */
  showSettings?: readonly string[];
  /** Settings the app no longer takes: a stored worker that set one reads without it, and a hire or an edit naming one is refused. A {@link RetiredSetting} retires only the values it `drops`. */
  retiredSettings?: readonly (string | RetiredSetting)[];
};

/** The coordinator flow's options, as the kit's config takes them. */
export type WorkforceCoordinatorOptions = Omit<CoordinatorFlowOptions, "installation">;

/** What `fsdev gen` renders into `workforce/workforce.gen.ts`: the app imports it and hands it over whole. */
export interface GeneratedWorkforce {
  /** One worker flow per file under `flows/workers/`. One named `agent` or `coordinator` replaces the kit's own. */
  readonly workerFlows?: Readonly<Record<string, WorkerFlowEntry>>;
  /** One block per file under `blocks/`: the agent flow's tool catalog, when its config names none. */
  readonly blocks?: Readonly<Record<string, BlockDefinition<any, any>>>;
  /**
   * One export per TypeScript file in a `resources/` folder: its mixins
   * go in the `uses` of the agent and coordinator flows the kit builds, and
   * its resources beside the folder's documents, for a worker to be granted.
   */
  readonly resourceModules?: ResourceModules;
  /** The blocks each standard worker's own folders register. */
  readonly workerBlocks?: Readonly<Record<string, Readonly<Record<string, BlockDefinition<any, any>>>>>;
  /** The blocks each package carries. */
  readonly packageBlocks?: Readonly<Record<string, Readonly<Record<string, BlockDefinition<any, any>>>>>;
}

/** The workforce kit's config. */
export interface WorkforceConfig {
  /** The built-in `agent` flow's options. Omitted: its defaults, unless `workerFlows` holds an `agent`. */
  agent?: WorkforceAgentOptions;
  /** The `coordinator` flow's options. Omitted: no coordinator flow, unless `workerFlows` holds one. */
  coordinator?: WorkforceCoordinatorOptions;
  /** Consulting another of the user's conversations: the model and budget it reads on. */
  consult?: ConsultSessionsOptions;
  /** Routines: the schedule index, the providers an event routine follows, polling, the app's declared ones. */
  routines?: RoutinesOptions;
  /** What every hire and edit of a user's worker is checked against, on the roster and from a conversation alike: `models`, the models a worker may run on. Omitted: any the flow takes. */
  hire?: HireChecks;
  /** GitHub's service flow, which delivers GitHub's events to the conversations that follow them. Omitted: none. */
  github?: Omit<GitHubServiceFlowOptions, "installation">;
  /**
   * Internal events: the topics a session may publish on and a routine may
   * follow. The kit serves the internal service flow, adds its provider to
   * routines, and a worker flow built on the installation reaches its
   * publish through {@link internalEventsOf}. Omitted: none.
   */
  internalEvents?: Omit<InternalServiceFlowOptions, "installation">;
  /** The app's generated `workforce.gen.ts`, imported whole. */
  generated?: GeneratedWorkforce;
  /** The most tasks one top task may have under it. Omitted: 100. */
  taskChainLimit?: number;
  /** The limits on worker messages. */
  messages?: MessageLimits;
}

/** Accepts any object: what the field holds is checked where it is used. */
const object = <T>() => z.custom<T>((value) => typeof value === "object" && value !== null);

/** A generated map: a plain record. */
const generatedMap = z.record(z.unknown());

/** The generated module's maps, and no other: a misspelled one is refused rather than dropped. */
const generatedSchema = object<GeneratedWorkforce>().pipe(
  z
    .object({
      workerFlows: generatedMap.optional(),
      blocks: generatedMap.optional(),
      resourceModules: generatedMap.optional(),
      workerBlocks: z.record(generatedMap).optional(),
      packageBlocks: z.record(generatedMap).optional(),
    })
    .strict() as never,
) as unknown as z.ZodType<GeneratedWorkforce, z.ZodTypeDef, GeneratedWorkforce>;

const configSchema: z.ZodType<WorkforceConfig, z.ZodTypeDef, WorkforceConfig> = z
  .object({
    agent: object<WorkforceAgentOptions>().optional(),
    coordinator: object<WorkforceCoordinatorOptions>().optional(),
    consult: object<ConsultSessionsOptions>().optional(),
    routines: object<RoutinesOptions>().optional(),
    hire: object<HireChecks>().optional(),
    github: object<Omit<GitHubServiceFlowOptions, "installation">>().optional(),
    internalEvents: object<Omit<InternalServiceFlowOptions, "installation">>().optional(),
    generated: generatedSchema.optional(),
    taskChainLimit: z.number().int().positive().optional(),
    messages: object<MessageLimits>().optional(),
    // A dead key is refused by name (BP-034): the project coordinator is gone.
    projectCoordinator: z
      .undefined({
        invalid_type_error:
          "`projectCoordinator` is gone: a worker with the project tools (`projectTools`) and `setWorkProject` works in a project from any conversation",
      })
      .optional(),
  })
  .strict();

/** A `workerFlows` entry: a flow, `{ flow, … }`, or a `workerFlow(…)` builder. */
const workerFlowEntrySchema = z.custom<WorkerFlowEntry>(
  (value) => typeof value === "function" || (typeof value === "object" && value !== null),
  { message: "a worker flow entry is a flow, `{ flow }`, or `workerFlow(…)`" },
);

/** A `flows` entry: builds flows on the installation the kit hired. */
export type WorkforceFlowsBuilder = (installation: WorkerInstallation) => readonly FlowInstance<any, any>[];

const flowsBuilderSchema = z.custom<WorkforceFlowsBuilder>((value) => typeof value === "function", {
  message: "a `flows` entry is a function that builds flows on the installation",
});

/** A `uses` entry: a mixin, or a function choosing them per turn. */
const usesEntrySchema = z.custom<UsesEntry>(
  (value) => typeof value === "function" || (typeof value === "object" && value !== null),
  { message: "a `uses` entry is a mixin" },
);

/**
 * Workforce, as a kit. It reads `workforce/` in every folder the app names
 * as a scope.
 *
 * @example
 *   createFlowState({
 *     kits: [workforce({ agent: { model: "openai/gpt-6-luna" } })],
 *     folders: { scopes: [{ path: appRoot, scope: "folder" }], trusted: (root) => root === appRoot },
 *     stores,
 *   });
 */
export const workforce = defineKit({
  name: "workforce",
  config: configSchema,
  slots: {
    workerFlows: slot.keyed(workerFlowEntrySchema),
    uses: slot.list(usesEntrySchema),
    flows: slot.keyed(flowsBuilderSchema),
    sessionFields: slot.keyed(sessionFieldSchema as z.ZodType<SessionField, z.ZodTypeDef, unknown>),
    hooks: slot.hooks(WORKFORCE_HOOK_POINTS),
    ...workforceFileSlots,
  },
  install: ({ config, slots }) => ({
    flows: installWorkforce(config, slots),
    // Every kit's flows, so a plugin's model calls are counted beside the workers'.
    everyFlow: countingSpend,
    // A schedule index is mirrored only on write: one lost or reset while the app was down is put back once it serves.
    onStarted: async (host) => {
      const healed = await reassertRoutineIndexes(host, { index: config.routines?.index, pollIndex: config.routines?.poll?.index });
      if (healed.clock + healed.poll > 0) console.warn(`[workforce] schedule indexes checked at start: ${healed.clock} clock routines, ${healed.poll} polls`);
    },
  }),
});

/** Build the installation over the folders' workers and hire it. */
function installWorkforce(
  config: WorkforceConfig,
  slots: WorkforceFills & {
    readonly code: readonly string[];
    readonly workerFlows: Readonly<Record<string, WorkerFlowEntry>>;
    readonly uses: readonly UsesEntry[];
    readonly flows: Readonly<Record<string, WorkforceFlowsBuilder>>;
    readonly sessionFields: Readonly<Record<string, SessionField>>;
    readonly hooks: readonly HookSlotFill[];
  },
): FlowInstance[] {
  const generated = config.generated ?? {};
  // Checked against the generated module only when the app hands one over; an app that registers its
  // code by hand has none to check against. A worker flow filled into the slot is registered too.
  const ungenerated =
    config.generated === undefined
      ? []
      : ungeneratedCode(slots.code, { ...generated, workerFlows: { ...generated.workerFlows, ...slots.workerFlows } });
  if (ungenerated.length > 0) throw new Error(`workforce: ${ungenerated.join("\n  ")}`);
  const folder = assembleRoster(slots);
  // A worker flow is the generated module's or the slot's, never both; one
  // keyed `agent` or `coordinator` from either replaces the kit's own, which
  // is then not configured.
  const both = Object.keys(generated.workerFlows ?? {}).filter((name) => Object.hasOwn(slots.workerFlows, name));
  if (both.length > 0) {
    throw new Error(`workforce: the generated module and \`workerFlows\` both hold ${both.map((name) => `"${name}"`).join(", ")}. Keep one.`);
  }
  const filled: Record<string, WorkerFlowEntry> = { ...generated.workerFlows, ...slots.workerFlows };
  if (config.agent !== undefined && Object.hasOwn(filled, AGENT_FLOW)) {
    throw new Error(`workforce: \`agent\` is configured, and the app's worker flows hold an "${AGENT_FLOW}" flow too. Keep one.`);
  }
  if (config.coordinator !== undefined && Object.hasOwn(filled, COORDINATOR_FLOW)) {
    throw new Error(`workforce: \`coordinator\` is configured, and the app's worker flows hold a "${COORDINATOR_FLOW}" flow too. Keep one.`);
  }
  // The `resources/` folders' TypeScript modules: mixins for the flows, resources for the grants.
  const modules = splitResourceModules(generated.resourceModules ?? {});
  /** What every flow this kit builds adds: the slot's mixins and workforce's own four. */
  const added = (installation: WorkerInstallation): MixinRef[] =>
    [
      ...slots.uses,
      ...modules.mixins,
      consultSessionsMixin(installation, config.consult ?? {}),
      createRoutinesMixin(installation),
      hireWorkersMixin(installation, config.hire),
      writeSkillsMixin(installation, config.hire),
    ] as MixinRef[];

  const builtIn: Record<string, WorkerFlowEntry> = {};
  if (!Object.hasOwn(filled, AGENT_FLOW)) {
    const { showSettings, retiredSettings, ...agent } = config.agent ?? {};
    builtIn[AGENT_FLOW] = workerFlow(
      (installation) =>
        defineAgentWorkerFlow({
          ...(generated.blocks === undefined ? {} : { catalog: generated.blocks as never }),
          ...agent,
          installation,
          uses: [...(agent.uses ?? []), ...added(installation)],
        }),
      { showSettings: showSettings ?? [], retiredSettings: retiredSettings ?? [] },
    );
  }
  if (config.coordinator !== undefined) {
    const coordinator = config.coordinator;
    builtIn[COORDINATOR_FLOW] = workerFlow((installation) =>
      defineCoordinatorFlow({
        ...coordinator,
        installation,
        agent: { ...coordinator.agent, uses: [...(coordinator.agent?.uses ?? []), ...added(installation)] },
      }),
    );
  }

  const installation = createWorkerInstallation({
    standardWorkers: folder.workers,
    workerFlows: { ...filled, ...builtIn },
    ...(generated.workerBlocks === undefined ? {} : { workerBlocks: generated.workerBlocks as never }),
    ...(generated.packageBlocks === undefined ? {} : { packageBlocks: generated.packageBlocks as never }),
    documents: { ...resourcesFromDocs([...folder.documents]), ...modules.resources } as never,
    ...(folder.references.length === 0 ? {} : { references: referencesFromDocs([...folder.references]) as never }),
    sessionFields: slots.sessionFields,
    // After Workforce's own fills, which the installation puts first.
    hookFills: slots.hooks,
  });
  // Built before the hire: its provider joins routines, and the worker flows the hire builds reach its publish.
  const internal = config.internalEvents === undefined ? undefined : internalServiceFlow({ ...config.internalEvents, installation });
  if (internal !== undefined) internalEvents.set(installation, internal);
  const routines =
    internal === undefined ? config.routines : { ...config.routines, providers: [...(config.routines?.providers ?? []), internal.provider] };
  const copies = hireWorkforce(installation, {
    ...(config.taskChainLimit === undefined ? {} : { taskChainLimit: config.taskChainLimit }),
    ...(config.messages === undefined ? {} : { messages: config.messages }),
    ...(routines === undefined ? {} : { routines }),
    ...(config.hire === undefined ? {} : { hire: config.hire }),
  });
  const built = Object.values(slots.flows).flatMap((build) => build(installation) as FlowInstance[]);
  const github = config.github === undefined ? [] : [githubServiceFlow({ ...config.github, installation }) as unknown as FlowInstance];
  const service = internal === undefined ? [] : [internal.flow as unknown as FlowInstance];
  return [...copies, ...github, ...service, ...built];
}

/** The internal events each installation the kit hired serves, by installation. */
const internalEvents = new WeakMap<WorkerInstallation, InternalServiceFlow>();

/**
 * The internal events the workforce kit serves for `installation`: its
 * `publishEvent`, the resources a block that calls it declares, and its tool
 * as a mixin. Call it in a worker flow's builder, or a `flows` builder,
 * with the installation it is handed.
 *
 * @throws When the kit that hired `installation` has no `internalEvents` config.
 */
export function internalEventsOf(installation: WorkerInstallation): InternalServiceFlow {
  const internal = internalEvents.get(installation);
  if (internal === undefined) throw new Error("internalEventsOf: the workforce kit was given no `internalEvents`, so it serves none.");
  return internal;
}
