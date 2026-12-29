/**
 * Public types for `createFlowState` — the single user-facing entry point
 * that assembles a flow-state runtime from declarative configuration.
 *
 * `CreateFlowStateOptions` is the config object; `FlowState` is the returned
 * handle (lazy router, eager warmup, disposal, diagnostics). The factory and
 * its internal class live in `createFlowState.ts`.
 */
import type {
  CreateModelResolverOptions,
  FlowInstance,
  FlowStateSettings,
  InstanceOwnerPin,
  KitInstance,
  VoiceProvider
} from "@flow-state-dev/core";
import type { CreateFlowApiRouterOptions, FlowApiRouter } from "../routes/createFlowApiRouter";
import type { FlowRunner } from "../transports/runner";
import type { ConcurrencyLeaseBackend } from "../transports/concurrency/lease-backend";
import type {
  InProcessPrincipal,
  InProcessPrincipalQuestion
} from "../transports/host/createInboundTransportHost";
import type { CapabilitySlot, StoreAdapter, StoresConfig } from "../stores/store-adapter";
import type { FlowRegistry } from "../registry/flow-registry";
import type { StoreRegistry } from "../stores/types";
import type { RuntimeConfig } from "../runtime-config";
import type { ScheduleTickReport } from "../execution/schedule-tick";
import type { FolderSources, InstallReport } from "../folder/fill";

export type { ScheduleTickReport } from "../execution/schedule-tick";

/** Model-resolver config, re-shaped for the FlowState surface. */
export interface FlowStateModelsConfig {
  /** Concrete fallback model when an `intent/<name>` string can't resolve. */
  default?: string;
  /** Named intent ladders — each is an ordered list of candidate model ids. */
  intents?: Record<string, string[]>;
  gateways?: CreateModelResolverOptions["gateways"];
  retryPolicy?: CreateModelResolverOptions["retryPolicy"];
  providers?: CreateModelResolverOptions["providers"];
  providerPreference?: CreateModelResolverOptions["providerPreference"];
  keys?: CreateModelResolverOptions["keys"];
  /** Who is asked to serve a model, in order: `"direct"` (the maker's own key) and gateway names. */
  routeOrder?: CreateModelResolverOptions["routeOrder"];
  /** Models to answer with when nobody in `routeOrder` can serve the one asked for. */
  backupModels?: CreateModelResolverOptions["backupModels"];
  /** A model's own first account, by model: its calls start there, then go through the rest of `routeOrder`. */
  routeFirst?: CreateModelResolverOptions["routeFirst"];
  /** The only models the app calls, as `maker/model`. Any other is refused by name. Omitted: any model. */
  allow?: CreateModelResolverOptions["allow"];
}

/**
 * Voice configuration for the runtime. The user instantiates a provider class
 * (e.g. `new OpenAIVoiceProvider({ apiKey })`) and passes the instance; the
 * router and TTS pipeline dispatch through it.
 */
export interface FlowStateVoiceConfig {
  /** Voice provider for TTS and STT. */
  provider?: VoiceProvider;
}

/**
 * Which sides of a job queue this process runs.
 *
 * - `"colocated"` — enqueue and process in one process. The local-dev
 *   default: actions route through the queue and are processed in the
 *   same process against the same resolved runtime.
 * - `"enqueue-only"` — enqueue only (the web process in a separated
 *   deployment). A dedicated processing process consumes the queue.
 * - `"process-only"` — process only (a dedicated processing container). Build
 *   the same `createFlowState(...)` from shared config and call `ready()`;
 *   no runner is installed and the router is typically never served.
 */
export type JobQueueMode = "colocated" | "enqueue-only" | "process-only";

/** Handle for a started processing side; `close()` drains and stops it. */
export interface ProcessingHandle {
  close(): Promise<void>;
}

/**
 * A job queue adapter for the `jobQueue` option of `createFlowState`.
 *
 * Adapter packages (e.g. `@flow-state-dev/bullmq`) return an object whose
 * shape satisfies this interface. `createFlowState` resolves the runtime
 * once and hands the SAME `{ registry, stores, runtimeConfig }` to both
 * sides, so the enqueue path and the processing side can never disagree on
 * stores — the invariant that makes streaming, refresh, and the devtool read
 * what processed jobs write.
 */
export interface JobQueueAdapter {
  /** Which sides this process runs. Default `"colocated"`. */
  readonly mode?: JobQueueMode;
  /**
   * Build the enqueue side (enqueue + live-event bridge). Installed as the
   * router's `FlowRunner` unless mode is `"process-only"`.
   */
  createRunner(runtime: FlowStateRuntime): FlowRunner;
  /**
   * Start the processing side against the resolved runtime. Called during
   * runtime init unless mode is `"enqueue-only"`. The returned handle is
   * closed by `FlowState.dispose()` before store adapters are disposed, so
   * in-flight jobs drain against open stores.
   */
  startProcessing(runtime: FlowStateRuntime): ProcessingHandle;
  /** Release backend resources (queues, connections). Called by `dispose()`. */
  close?(): Promise<void>;
  /**
   * An ordered-lease backend shared by every process of the deployment, for
   * the engine's concurrency arbiter to keep its lines in.
   *
   * Supplied by an adapter whose runs land in several processes, so a
   * session's `queue` / `reject` / `hold` / `defer` policy holds across all of them. The
   * arbiter keeps the policy; the backend only orders places on a key. With
   * one, a delivery into an existing session is accepted and carries its
   * place on the job (`DispatchEnvelope.leasePlace`), which the adapter's
   * processing side waits on and gives back.
   *
   * Absent → each process arbitrates only its own in-process runs, work handed
   * to the queue is not arbitrated, and a delivery into an existing session is
   * refused `external-flow-runner`.
   */
  readonly leaseBackend?: ConcurrencyLeaseBackend;
}

// FIX-2752.
/**
 * Fires what is due: the app's one schedule tick, handed to a
 * {@link SchedulerAdapter}. Every caller (the built-in local cron, a host's
 * cron route) goes through it, and it is the one writer of the last-tick record.
 */
export interface ScheduleTicker {
  /**
   * Fire what is due now, static and dynamic, every flow, each for its latest
   * due time. Builds the runtime when it hasn't been, so a cold function's
   * first request can be the tick. `baseUrl`: dispatch over the network to
   * this deployment (each fire its own request) instead of through the
   * app's router in this process. `secret`: the bearer each fire carries
   * (default `process.env.CRON_SECRET`), so an adapter that authenticates its
   * own caller with a configured secret sends that same secret on. Rejects
   * when a schedule index's claim does, after firing everything else.
   */
  tick(options?: { baseUrl?: string; secret?: string }): Promise<ScheduleTickReport>;
}

/**
 * Decides when the app's schedule tick runs. `createFlowState` calls `start`
 * once, at construction; `dispose()` calls the handle's `stop` before the
 * stores close.
 */
export interface SchedulerAdapter {
  /** Run `ticker.tick()` when the schedules should be checked. */
  start(ticker: ScheduleTicker): { stop(): Promise<void> };
}

export interface CreateFlowStateOptions<
  TSettings extends object = FlowStateSettings
> {
  /**
   * Flows to register, as a list. Each is served under its own `flow.id`
   * (its `kind` unless the instance was given another); two with one id are
   * refused.
   */
  flows?: readonly FlowInstance<any, any>[];

  /**
   * Kits to install, each a kit's factory called with its config, in any
   * order: `kits: [harnesses({}), workforce({ model })]`. They install in
   * `requires` order, each slot filled once from the kits that require its
   * owner; their flows are served beside `flows`.
   *
   * An order nobody can satisfy, a slot filled twice under one key, a fill by
   * a kit that doesn't require the slot's owner and an entry its slot's schema
   * refuses throw here. At start-up the slots that name `files` are filled
   * from `folders`: a file no slot reads is a line in the install report and
   * the app still starts, while a reader that rejects a file, a link, or a
   * `required` slot nothing fills rejects `ready()` and every request, naming
   * each.
   */
  kits?: readonly KitInstance[];

  /**
   * The app's own entries for the kits' slots, by slot key:
   * `fill: { [harnesses.slots.harnesses]: [codexHarness(), cursorHarness()] }`.
   * A keyed slot takes a record, or a list of entries each keyed by its `id`;
   * a list slot gets the app's entries last.
   */
  fill?: Readonly<Record<string, unknown>>;

  /**
   * The app's data root, one folder per app: `dataDir(workingRoot, app)` from
   * `@flow-state-dev/app/host`, which `createAppCli` and fsdev pass. A
   * durable profile that names no `blobs` keeps its attachments under it.
   * Omitted (an embedder's own host): `<cwd>/.flow-state/data/app/`, through
   * core's `flowStateDataPath`.
   */
  dataRoot?: string;

  /**
   * The folders the kits' slots are filled from: the host's scopes, lowest
   * first (the user's `.flow-state/`, then the working root's), and its
   * answers about them, read from its own records, never a request.
   *
   * At start-up one walk per scope matches every slot's `files` pattern
   * across the scope's folder and its enabled plugins, and hands each file to
   * its slot's reader. A folder scope is read only when `trusted` says so (so
   * with `trusted` omitted, none is); a plugin only when its tree hash equals
   * the one `enables` recorded and `plugin` accepts its manifest. A file no
   * slot reads, a folder not trusted and a plugin not enabled are listed in
   * the install report, printed to stderr and on `getRuntime().installReport`.
   * Omitted: no slot is filled from files.
   */
  folders?: FolderSources;

  /** Model resolver config. Auto-wires AI Gateway via `AI_GATEWAY_API_KEY`. */
  models?: FlowStateModelsConfig;

  /**
   * Escape hatch: a pre-built model resolver. When provided, it is used
   * instead of building one from `models` — for test mocks
   * (`createMockModelResolver`) or fully custom resolvers.
   */
  modelResolver?: CreateFlowApiRouterOptions["modelResolver"];

  /** Voice providers (speech / transcription). */
  voice?: FlowStateVoiceConfig;

  /**
   * Where the app keeps its data. Three shapes:
   *
   * - omitted: in memory, as the `default` profile. Nothing persists across a
   *   restart; startup says so, and production warns.
   * - one adapter (`sqliteStores({ filename })`): the `default` profile's
   *   `primary`, exactly `{ default: { primary: adapter } }`.
   * - named profiles, each a map of capability slots, for an app that picks a
   *   store per environment (`defaultProfile`, `FSD_ENV`). At least one.
   */
  stores?: StoreAdapter | StoresConfig;

  /**
   * Which profile is active at runtime. Resolution chain (first match wins):
   * `process.env.FSD_ENV` → this value → first declared profile. `NODE_ENV`
   * is intentionally not consulted.
   */
  defaultProfile?: string;

  /**
   * Instance-level configuration read inside blocks via `ctx.settings`.
   * Typed via the `TSettings` generic (declaration-merged in user code into
   * the `FlowStateSettings` interface).
   */
  settings?: TSettings;

  /** HTTP-level error sink. Receives `{ method, path }` context. */
  onError?: CreateFlowApiRouterOptions["onError"];

  // FIX-724.
  /**
   * Opt-in error-capture sink. Routes runtime block failures (tool
   * errors, generator failures, handler exceptions) to an external
   * observability service. Distinct from `onError`, which is an HTTP-level sink:
   * `errorCapture` is block-aware and receives the failing block's identity plus
   * the flow / request / session / user IDs. Provider-neutral — the operator
   * writes the adapter; the framework ships no provider SDK. Off by default.
   */
  errorCapture?: CreateFlowApiRouterOptions["errorCapture"];

  /**
   * Background-work keep-alive hook. On serverless platforms that freeze the
   * function after the response (Vercel), pass the platform's post-response
   * primitive — e.g. `(p) => after(() => p)` from `next/server` — so
   * fire-and-forget work (scheduled dispatches, post-202 action execution)
   * isn't killed mid-flight. Platform-agnostic, so it's a `createFlowState`
   * option rather than baked into an adapter: the router is built here, and a
   * downstream handler can't inject it after construction.
   */
  onBackgroundWork?: CreateFlowApiRouterOptions["onBackgroundWork"];

  /**
   * Whether to detect interrupted requests from previous runs on startup.
   * Disable on serverless (background queries on cold start can exhaust the
   * pool before real requests are served). Default: true.
   */
  detectInterruptedOnStartup?: boolean;

  /**
   * How long `dispose()` waits for detached work running IN THIS PROCESS before
   * shutting down anyway. Default: 30000 (30s). Queue-backed work is never
   * waited for and this does not apply to it.
   *
   * A ceiling, not a target: work that finishes sooner is never delayed. When it
   * expires, shutdown proceeds and reports the request and session ids it did
   * not wait out, so abandoned work is named rather than silently dropped.
   *
   * Configurable because the two callers have genuinely different tolerances and
   * no single number serves both well. A server disposing under a termination
   * signal lives inside a platform grace period (commonly 30s) and cannot
   * usefully exceed it — the process is killed regardless. A `fsdev run`
   * verifying a slow flow has no such ceiling and may reasonably wait longer for
   * an agent turn to finish, since watching that finish is the point of the run.
   * The default is set for the first, because exceeding it there is futile;
   * raise it for the second.
   *
   * `0` disables waiting entirely — a legitimate choice for a host that wants
   * immediate shutdown, and it still reports what it left behind.
   */
  dispatchDrainTimeoutMs?: number;

  /** Forwarded to `createFlowApiRouter` for power users (custom transports). */
  adapters?: CreateFlowApiRouterOptions["adapters"];

  /**
   * Host-level fallback principal resolver, used when an inbound flow has no
   * `authentication.resolvePrincipal` of its own. Per-flow auth always wins.
   */
  resolvePrincipal?: CreateFlowApiRouterOptions["resolvePrincipal"];

  debugEndpointsEnabled?: boolean;
  /**
   * Forwarded to `createFlowApiRouter`. Admit Origin-less requests to the
   * debug endpoints. Default `false` (falls back to
   * `FSDEV_DEBUG_ALLOW_ANONYMOUS_LOCAL=1`); only for a loopback-bound server.
   */
  debugAllowAnonymousLocal?: boolean;
  defaultSseHeartbeatMs?: number;

  /** Stale-request sweeper cadence (ms). 0 disables. Default 30000. */
  staleSweepIntervalMs?: number;
  /** Heartbeat-age threshold (ms) for the stale-request sweeper. Default 60000. */
  staleSweepThresholdMs?: number;
  /**
   * How long an externally-queued request may sit unclaimed before a sweep
   * treats it as lost (ms). A queued request has no heartbeat, so
   * `staleSweepThresholdMs` cannot answer for it. Raise this when a legitimate
   * backlog can outlast the default. Must be finite and non-negative — it is the
   * only bound on a queued entry, so a value nothing can exceed would leave a
   * lost job reported live indefinitely. Default 600000 (10 minutes).
   */
  queuedGraceMs?: number;

  /**
   * Transport sources this deployment adds to the public re-entry allow-list
   * for `retry`, `continue` and `resume`.
   *
   * Name the sources your own out-of-tree `InboundTransportAdapter`s stamp —
   * without this they are refused with a not-found, because a source the
   * framework cannot enumerate is refused by default. `webhook` and the
   * detached-dispatch source are refused: neither is caller-addressed, so
   * re-entering one from a public route would run it with caller-supplied
   * input. Default: only the built-in sources.
   */
  publicReentrySources?: readonly string[];

  /**
   * Largest `limit` the child-session listing route accepts. Default 100.
   *
   * Raise it for deployments whose conversations start more child sessions
   * than that: the list a client reads is all-time history, so any fixed
   * ceiling eventually hides the oldest finished work. Raise it deliberately —
   * each row resolves its status from the request store and clients re-read
   * the list on every interaction, so a larger ceiling costs more per turn.
   */
  maxChildSessionListLimit?: number;

  // FIX-2063.
  /**
   * Durable execution for this host. On by default when the
   * resolved stores persist (filesystem, SQLite, Postgres): `createFlowState`
   * builds the default `createCheckpointDurabilityProvider` from its own
   * resolved stores, so sequencers checkpoint, a crashed request resumes, and
   * `ctx.suspend()` holds a request until it is answered. Off by default over
   * in-memory stores, where a suspension would be lost with the process.
   * `false` opts out; `true` forces it on over in-memory stores too (tests).
   * The rule is `resolveDurabilityProvider`.
   *
   * Power users needing a custom `DurabilityProvider` should use the
   * lower-level `createFlowApiRouter` (which accepts one via `runtimeConfig`).
   */
  durable?: boolean;

  // FIX-141.
  /**
   * Retention policy for the durability sweeper. Takes effect
   * wherever durable execution is on: by default over persisting stores, or
   * with `durable: true`. Enforces
   * suspension expiry and prunes aged-out suspensions, leases, and orphaned
   * checkpoints on a cadence.
   */
  durabilityRetention?: RuntimeConfig["durabilityRetention"];

  // FIX-2078.
  /**
   * How long past its due time a debt may stay outstanding before a pass
   * ends it, settled undeliverable and logged. Only takes effect
   * with durable execution and a store that keeps wakes. Default 24 hours.
   */
  maxDebtAgeMs?: RuntimeConfig["maxDebtAgeMs"];

  // FIX-2082.
  /**
   * A wait's deadline bounds: the deadline a wait that names none
   * gets (default five minutes), and the shortest and longest one may name
   * (default one second and 24 hours). Only takes effect with durable
   * execution and a store that keeps wakes.
   */
  waitDeadlines?: RuntimeConfig["waitDeadlines"];

  // FIX-2129.
  /**
   * The deadline a stop that waits for a user gets when it names none:
   * every `ctx.suspendForUser` without a `deadline`, and every held
   * question. Unset by default, so such a stop waits until it is answered,
   * stopped or cancelled. One second to 365 days.
   */
  userDeadlineMs?: RuntimeConfig["userDeadlineMs"];

  // FIX-2625 D2.
  /**
   * Which topic scopes' change notices may name what changed (a task, an
   * entry, a session). On by default; `{ org: false }` sends no org notice to
   * a browser with ids or a collection entry's key, where even an org's change
   * timing is sensitive. Read by every push edge of the app.
   */
  noticeIds?: RuntimeConfig["noticeIds"];
  
  /**
   * Low-level escape hatch: a pre-built FlowRunner controlling where
   * flow actions execute. Default: in-process (runAction called directly).
   * Most deployments should use `jobQueue` instead — it wires the runner
   * AND the processing side from one adapter. Mutually exclusive with
   * `jobQueue`.
   */
  runner?: FlowRunner;

  /**
   * Job queue adapter (e.g. `bullmqJobQueue(...)` from
   * `@flow-state-dev/bullmq`). Wires the enqueue side and/or the processing
   * side per the adapter's `mode`, both against the same resolved runtime.
   * Processing starts on first `ready()` / `getRouter()` /
   * `getRuntime()` — call `ready()` eagerly in processes that must consume
   * the queue from boot. Mutually exclusive with `runner`.
   */
  jobQueue?: JobQueueAdapter;

  // FIX-2752.
  /**
   * When the app's schedules fire. Omitted: the built-in local cron, which
   * ticks each minute in a process that builds the router (`ready()`,
   * `getRouter()`, a server) or starts a job queue's processing, when a
   * registered flow declares static schedules or a schedule index. A lease in
   * `stores.leases` elects one process to tick across a deployment that
   * shares its store. `false`: nothing fires the tick. An adapter (a host's
   * cron route) fires it itself.
   */
  scheduler?: SchedulerAdapter | false;

  /**
   * Interactive-harness defaults. `chat.default` is the target `fsdev chat`
   * binds when started with no positional flow — `"<flowKind>"` (its sole
   * action) or `"<flowKind>.<action>"`. A host-level default target for the
   * CLI, not a flow-level option.
   */
  chat?: { default?: string };

  /**
   * How a page served with this app calls it: `userId` is the identity the
   * page acts as, and `bearerToken` is sent as `Authorization: Bearer` on every
   * flow request. `fsdev dev` and an app kit's `start` write it into the pages
   * they serve, so a secured flow works without hand-editing DevTool settings.
   * On loopback a page gets both. On a network host it gets the `userId` only,
   * and only when the host signs callers in. A deploy of your own ignores it.
   */
  devtool?: DevToolConnectionConfig;
}

/**
 * DevTool connection config declared in `fsdev.config.ts` (see
 * {@link CreateFlowStateOptions.devtool}). Both fields are optional so an app
 * can set just the identity, just the token, or both.
 */
export interface DevToolConnectionConfig {
  /** Identity DevTool creates sessions and dispatches actions as. */
  userId?: string;
  /**
   * Bearer token DevTool sends as `Authorization: Bearer <token>` on flow
   * requests — the credential a bearer-gated flow's resolver validates. Read a
   * secret from the environment here (e.g. `process.env.KH_MCP_SECRET`); it is
   * written only into a page served on loopback.
   */
  bearerToken?: string;
}

/**
 * The runtime internals of a {@link FlowState}, resolved alongside the router.
 * Off-transport consumers — background workers, queue processors, scripts —
 * need these directly rather than reaching through the HTTP router. The shape
 * is exactly what a job queue runtime's `createJobProcessor(deps)` consumes.
 */
export interface FlowStateRuntime {
  /** The flow registry built from the configured `flows`. */
  registry: FlowRegistry;
  /** The resolved store registry for the active profile; stores are open. */
  stores: StoreRegistry;
  /** The forwarded instance-level runtime configuration bundle. */
  runtimeConfig: RuntimeConfig;
  /** Interactive-harness defaults forwarded from `createFlowState` options. */
  chat?: { default?: string };
  // FIX-2624.
  /**
   * The host-level resolver the router's host is given (`createFlowState`'s
   * `resolvePrincipal`, else the development resolver). A worker hands it to
   * the built-in flows it holds, so the default write flow decides whether
   * two declarations agree exactly as the host does.
   */
  resolvePrincipal: NonNullable<CreateFlowApiRouterOptions["resolvePrincipal"]>;
  /** What the shared walk filled and skipped at start-up; empty when `folders` was not given. */
  installReport: InstallReport;
}

/**
 * The handle returned by `createFlowState`. The runtime router is built
 * lazily on first `getRouter()` / `ready()`; adapters open pools then.
 */
export interface FlowState<TSettings extends object = FlowStateSettings> {
  /** Resolve the lazy router. First call triggers async store init. */
  getRouter(): Promise<FlowApiRouter>;

  /**
   * Resolve the runtime internals for off-transport consumers (background
   * workers, queue processors, scripts). Triggers async store init like
   * `getRouter()` and is idempotent and memoized — it returns the same
   * `{ registry, stores, runtimeConfig }` instances the router uses.
   */
  getRuntime(): Promise<FlowStateRuntime>;

  /** Eager warmup. Idempotent. Useful in `instrumentation.ts` / tests. */
  ready(): Promise<void>;

  /**
   * Who an in-process caller is, answered the way this app's HTTP routes
   * answer a request: the flow's own `resolvePrincipal`, else the one passed
   * to `createFlowState`, held to the same organization rules. The resolver
   * sees `source: "cli"` and no request. `fsdev run` and `fsdev chat` ask this
   * before they write anything.
   *
   * In-process only — no route reaches it. Rejects with the resolver's own
   * refusal, exactly as the route would refuse a caller with no credential.
   */
  resolveInProcessPrincipal(question: InProcessPrincipalQuestion): Promise<InProcessPrincipal>;

  /**
   * Admit one flow instance after construction — the door an app adds a flow
   * through while it is running, with or without an owner pin, and the same
   * door an app's boot-time reload of instances it stored comes through.
   *
   * Runs exactly the checks construction runs: a duplicate id is refused, so
   * is a singleton under a custom id, and so is a flow whose user- or
   * org-scoped schemas conflict with an already-registered kind's. **A refused
   * registration changes nothing** — it throws before any registry state is
   * touched.
   *
   * **One instance, never a batch.** Admitting a list would have to either
   * roll the whole list back on a refusal or leave the earlier entries
   * admitted, and a caller registering several almost always wants to know
   * which one was refused and keep the rest. Loop, and handle each refusal
   * where it happens.
   *
   * **What is served, and when.** The registry is read once per request, so
   * the flow answers from the next request onward — **in this process only**.
   * A sibling process picks it up when it next starts. If your app runs on
   * more than one instance, plan for a short window rather than an instant
   * one.
   *
   * @throws `FlowIdentityConflictError` or `CrossFlowSchemaConflictError`.
   * Also throws when `options.pin` disagrees with a pin already on the instance,
   * or, once this app holds an owner-private collection, when the instance
   * declares another collection in its scope that can reach that collection's rows.
   */
  register(flow: FlowInstance, options?: { pin?: InstanceOwnerPin }): void;

  /**
   * Release one address, so a request to it is answered the way a process that
   * never had the flow would answer it.
   *
   * @returns `true` when an instance was holding the address, `false` when
   * nothing was. An unknown id is an ordinary answer, not an error.
   *
   * **It cancels nothing.** A request already running holds the flow instance
   * it resolved, so unregistering does not abort it, truncate its stream, or
   * discard what it wrote — that run finishes and its items are persisted.
   * Only the next request is affected.
   *
   * **Nothing else is touched.** Sessions, scope state and resources the flow
   * wrote stay exactly as they are; removing those is a separate and
   * irreversible operation.
   *
   * The per-process window is the same one `register` has, and it is sharper
   * here: a sibling process serving this address keeps serving it until it
   * next starts.
   */
  unregister(id: string): boolean;

  /** Dispose pooled resources across every declared adapter. */
  dispose(): Promise<void>;

  /**
   * The active profile name. Resolved on first `ready()` / `getRouter()`.
   * Reading it earlier resolves the profile eagerly and throws
   * `FlowStateConfigError` if `FSD_ENV` names a profile that wasn't declared.
   */
  readonly activeProfile: string;

  /** The settings bag, typed via `TSettings`. Read-only at runtime. */
  readonly settings: TSettings;

  /** Diagnostic metadata. */
  readonly meta: {
    flowKeys: string[];
    profileKeys: string[];
    declaredSlots: Record<string, CapabilitySlot[]>;
    /** DevTool connection config, forwarded verbatim from the options. */
    devtool?: DevToolConnectionConfig;
  };
}
