/**
 * `createFlowState` — the single user-facing factory that assembles a
 * flow-state runtime from declarative config. It composes the flow registry,
 * model + voice resolvers, store-profile resolution, and instance settings,
 * then wraps `createFlowApiRouter`. Deployment glue (pool tuning, lazy init,
 * platform hooks) lives behind store adapters and platform handler packages,
 * not in user code.
 *
 * Construction is synchronous; store init is lazy and memoized on first
 * `ready()` / `getRouter()` (Prisma's sync-construct / async-connect model),
 * so the same instance works in Next.js Route Handlers without top-level await.
 */
import { createModelResolver, type CreateModelResolverOptions, type FlowStateSettings } from "@flow-state-dev/core";
import { firstInProcess } from "@flow-state-dev/core/internal";
import type { FlowInstance, InstanceOwnerPin } from "@flow-state-dev/core/types";
import { createFlowRegistry, registryHasViews, type FlowRegistry } from "../registry/flow-registry";
import {
  createFlowApiRouter,
  disposeFlowApiRouter,
  type FlowApiRouter
} from "../routes/createFlowApiRouter";
import { createRuntimeConfig, resolveStaleSweep, type RuntimeConfig } from "../runtime-config";
import {
  DEFAULT_RUNTIME_LOGGER,
  logRuntimeEvent,
  type RuntimeLogger,
  type RuntimeLoggerLevel
} from "../execution/logging";
import { abortRequest } from "../execution/abort-registry";
import { detectInterruptedRequests, internalEntriesFrom } from "../execution/request-recovery";
import { continueWithoutReader } from "../execution/request-continuation";
import { resolveDurabilityProvider } from "../durability/default-durability";
import { FlowStateConfigError, FlowStateDisposedError } from "../errors/flow-error";
import { warnOnce } from "@flow-state-dev/core/internal";
import type { CapabilitySlot, StoreAdapter, StoresConfig } from "../stores/store-adapter";
import { inMemoryStores } from "../stores";
import { resolveProfileStores } from "./resolve-slots";
import { defaultDataRoot } from "@flow-state-dev/core/flow-state-dir";
import { installKits, kitStartedHost, planKits, type InstalledKits, type KitPlan } from "./kits";
import type { FlowRunner } from "../transports/runner";
import { refuseRetiredDispatcherOption } from "../transports/runner";
import {
  createDispatchOperation,
  type DispatchOperation,
  type DispatchedRun
} from "../context/dispatch-operation";
import { createServiceRouteOperation } from "../durability/owner-runs";
import type { InboundTransportHost } from "../transports/types";
import type { StoreRegistry } from "../stores/types";
import { withResourceIndexWriter } from "../resources/resource-indexes";
import {
  createInboundTransportHost,
  resolveInProcessPrincipal,
  type InProcessPrincipal,
  type InProcessPrincipalQuestion
} from "../transports/host/createInboundTransportHost";
import { isInProcessRunner } from "../transports/host/in-process-runner";
import { createWaitResumeOperation, type WaitResumeOperation } from "../context/wait-resume-operation";
import { createParkedStopDeps } from "../durability/stop-suspended";
import { installWaitSweeperFact } from "../durability/wait-deadlines";
import { installWakes, probeWakes } from "../durability/request-wakes";
import { installWaits } from "../durability/wait-chain";
import {
  createConcurrencyArbiter,
  type ConcurrencyArbiter
} from "../transports/concurrency/arbiter";
import { defaultBodyUserIdPrincipalResolver } from "../transports/auth/defaultBodyUserIdPrincipalResolver";
import { InMemoryLeaseStore } from "../stores/memory/lease-store";
import { FilesystemLeaseStore } from "../stores/filesystem/lease-store";
import { createLocalScheduler, type LocalScheduler } from "../execution/local-scheduler";
import {
  declaresTickedSchedules,
  runScheduleTick,
  scheduleDispatchRequest,
  type ScheduleDispatch,
  type ScheduleTickReport
} from "../execution/schedule-tick";
import type {
  CreateFlowStateOptions,
  FlowState,
  FlowStateModelsConfig,
  FlowStateRuntime,
  ProcessingHandle,
  JobQueueMode,
  ScheduleTicker
} from "./types";
import { errorText } from "@flow-state-dev/core/helpers";

/**
 * How many times `dispose()` re-checks for detached work before giving up.
 *
 * Each round exists only because the previous one's children started more, so
 * reaching the bound means a flow is spawning without end rather than that the
 * work is slow. High enough that legitimate nesting never hits it.
 */
const MAX_DETACHED_DRAIN_ROUNDS = 32;

/** Every `JobQueueAdapter.mode` `createFlowState` accepts. */
const JOB_QUEUE_MODES: readonly JobQueueMode[] = ["colocated", "enqueue-only", "process-only"];

/** How many outstanding children the truncation warning names before eliding. */
const MAX_NAMED_TRUNCATED_CHILDREN = 5;

/**
 * Most time a cancelled child gets to unwind before the stores close.
 *
 * An aborted run throws at its next await and writes a terminal record, and that
 * write needs the adapters still open — cancelling and closing in the same tick
 * would trade a run that never finished for one that half-wrote.
 *
 * A **cap on a slice of the drain budget**, not an addition to it: the reserve
 * is carved out of `dispatchDrainTimeoutMs` so the option stays a true ceiling.
 */
const DETACHED_ABORT_UNWIND_MS = 2_000;

/**
 * Fraction of the drain budget reserved for unwinding cancelled children.
 *
 * A quarter: waiting for work to finish is the point and unwinding is its tail,
 * so the reserve must never dominate. It matters most on a small budget, where a
 * flat 2s reserve would leave no time to wait at all — at 1.5s it reserves
 * 375ms and still spends 1.125s waiting.
 */
const DETACHED_UNWIND_BUDGET_SHARE = 4;

/**
 * Default ceiling on how long `dispose()` waits for in-process detached work.
 *
 * 30s, chosen against the two callers rather than picked for roundness:
 *
 * - **Production shutdown.** `dispose()` runs under a termination signal inside
 *   a platform grace period — 30s is Kubernetes' default
 *   `terminationGracePeriodSeconds`, after which the process is killed anyway.
 *   A longer default could not be honoured, so it would be a promise the
 *   platform breaks rather than one we keep.
 * - **`fsdev run` verifying a flow.** Measured against the harness this was
 *   built with, an in-process detached child settles in ~85ms with no model call
 *   and ~880ms behind a 750ms sleep; 30s leaves room for a real agent turn with
 *   several model calls, which is the case a verification run actually cares
 *   about.
 *
 * It is a **ceiling on the wait, not a target** — work that finishes sooner is
 * never delayed, and this only decides when to stop waiting and say so.
 *
 * Deliberately the same order as the sibling budgets in this runtime
 * (`QUEUE_WAIT_TIMEOUT_MS`, the 30s stale-request default), so a deployment
 * tuning one is not surprised by another on a different scale.
 */
const DEFAULT_DETACHED_DRAIN_TIMEOUT_MS = 30_000;

/**
 * How long `dispose()` gives the startup recovery sweep and kit hooks to finish before it
 * closes the stores out from under it.
 *
 * Bounded rather than awaited outright, for the same reason the detached drain
 * is: a store that has stopped answering must not be able to wedge shutdown.
 * Fixed rather than configurable: startup work is best-effort and can run again
 * at the next start; it must not hold shutdown indefinitely.
 */
const STARTUP_WORK_DRAIN_MS = 5_000;

/**
 * Resolve the drain budget, rejecting values that cannot bound anything.
 *
 * `NaN` is what `Number(process.env.X)` yields from a typo, and every comparison
 * against it is false — the deadline would never be considered reached, which is
 * precisely the hang this bound exists to remove. A negative or zero budget is
 * honoured as "do not wait": that is a legitimate choice for a host that wants
 * shutdown to be immediate, and it still reports what it left behind.
 */
function resolveDispatchDrainTimeout(configured: number | undefined): number {
  if (configured === undefined || !Number.isFinite(configured)) {
    return DEFAULT_DETACHED_DRAIN_TIMEOUT_MS;
  }
  return Math.max(0, configured);
}

/**
 * Resolve `true` when `pending` settles within `ms`, `false` when the budget runs
 * out first. Never rejects — the caller passes an `allSettled`, and a timeout is
 * an answer rather than an error.
 *
 * The timer is deliberately **referenced**, and that is load-bearing rather than
 * incidental. Unref'ing it to avoid "holding the process open" inverts the
 * whole mechanism: a child that never settles usually owns no referenced
 * handle either, an awaited promise keeps nothing alive on its own, so Node
 * would drain the loop and exit *immediately* — before the timeout fired,
 * before the truncation was reported, and before the job processing and store
 * adapters were closed. The budget would exist and never be reached.
 *
 * Keeping it referenced is safe because every exit from this function goes
 * through `finish`, which clears the timer, so a drain that completes early
 * leaves nothing armed to hold the process past its work.
 */
function settledWithin(pending: Promise<unknown>, ms: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let done = false;
    const finish = (value: boolean): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(false), ms);
    void pending.then(
      () => finish(true),
      () => finish(true)
    );
  });
}

function toModelResolverOptions(
  models: FlowStateModelsConfig | undefined
): CreateModelResolverOptions {
  return {
    defaultModel: models?.default,
    intents: models?.intents,
    gateways: models?.gateways,
    retryPolicy: models?.retryPolicy,
    providers: models?.providers,
    providerPreference: models?.providerPreference,
    keys: models?.keys,
    routeOrder: models?.routeOrder,
    backupModels: models?.backupModels,
    routeFirst: models?.routeFirst,
    allow: models?.allow
  };
}

/** Distinct adapters across all declared profiles, for `dispose()`. */
function collectAdapters(stores: StoresConfig): StoreAdapter[] {
  const seen = new Set<StoreAdapter>();
  for (const profile of Object.values(stores)) {
    for (const adapter of Object.values(profile)) {
      if (adapter !== undefined) seen.add(adapter);
    }
  }
  return [...seen];
}

/**
 * The one point `stores` is normalised: nothing becomes an in-memory primary
 * and a bare adapter becomes the primary, each as the `default` profile, so
 * every reader below sees one profile map. An adapter is told from a profile
 * map by its `resolve` function and `capabilities` array; a slot map has
 * neither.
 */
function normaliseStores(stores: StoreAdapter | StoresConfig | undefined): StoresConfig {
  if (stores === undefined) return { default: { primary: inMemoryStores() } };
  if (isStoreAdapter(stores)) return { default: { primary: stores } };
  return stores;
}

function isStoreAdapter(value: StoreAdapter | StoresConfig): value is StoreAdapter {
  const candidate = value as Partial<StoreAdapter>;
  return typeof candidate.resolve === "function" && Array.isArray(candidate.capabilities);
}

function declaredSlots(stores: StoresConfig): Record<string, CapabilitySlot[]> {
  const out: Record<string, CapabilitySlot[]> = {};
  for (const [name, profile] of Object.entries(stores)) {
    out[name] = Object.keys(profile) as CapabilitySlot[];
  }
  return out;
}

class InternalFlowState<TSettings extends object>
  implements FlowState<TSettings>
{
  readonly #options: CreateFlowStateOptions<TSettings>;
  /** `options.stores`, normalised to a profile map; the only `stores` anything reads. */
  readonly #stores: StoresConfig;
  /** No `stores` was given: the app runs in memory, and startup says so. */
  readonly #inMemoryByOmission: boolean;
  readonly #registry: FlowRegistry;
  /** What construction settled about `kits`; installed at start-up. */
  readonly #kitPlan: KitPlan;
  /** Each installed kit's `onStarted`, run once when the app first serves (`#startKits`); emptied as it runs. */
  #kitStarts: InstalledKits["started"] = [];
  /** In-flight start-up hooks use the stores too; drain them before the adapters close. */
  #kitStartWork: Promise<void> | undefined;
  /** The kits' `host.signal`: aborted as `dispose()` begins, so start-up work that runs a process ends it. */
  readonly #kitStop = new AbortController();
  readonly #profileKeys: string[];
  readonly #allAdapters: StoreAdapter[];
  #resolvedProfile: string | undefined;
  #runtimePromise: Promise<FlowStateRuntime> | null = null;
  #initPromise: Promise<FlowApiRouter> | null = null;
  #disposed = false;
  // FIX-999.
  /**
   * Whether a router — and therefore a stale-request sweeper — has been asked
   * for. Set by `#init()` BEFORE it awaits the runtime, so
   * `#buildRuntime` can stamp the sweep cadence onto the shared config it is
   * about to hand `jobQueue.startProcessing`. A colocated job queue starts consuming the
   * moment it is started, and the host a job builds is built once, so a job
   * claimed before that stamp lands would carry `sweeper-not-running` for its
   * whole life — after `ready()` started the very sweeper it was refusing on
   * behalf of.
   */
  #routerRequested = false;
  /** Runner built by the job queue adapter during runtime init. */
  #jobQueueRunner: FlowRunner | undefined;
  /** Started processing side, closed by dispose() before store adapters. */
  #processingHandle: ProcessingHandle | undefined;
  /**
   * In-process dispatched children still running, drained by `dispose()`.
   *
   * Only ever populated by the operation `#installDispatchOperation` installs
   * — a queue-backed child runs in another process and is not this one's to wait
   * for. Entries remove themselves when they settle, so a long-lived server does
   * not accumulate them.
   */
  readonly #dispatchedRuns = new Set<DispatchedRun>();
  /**
   * The host the request-host operations dispatch through, built on first use
   * and shared by the detached start and the dispatch seam — see
   * `#hostForRequestHostOperations`.
   */
  #requestHostOperationsHost: InboundTransportHost | undefined;
  /**
   * The resolved runtime config, kept so `dispose()` can read the logger a host
   * configured. Held as the object rather than the logger value: a host may
   * install one after `getRuntime()` returns.
   */
  #resolvedRuntimeConfig: RuntimeConfig | undefined;
  /**
   * The in-flight startup recovery sweep, held so `dispose()` can let it finish
   * before the adapters it is writing through are closed. Never rejects — the
   * sweep owns its own failure reporting.
   */
  #recoverySweep: Promise<void> | undefined;
  // FIX-1077; FIX-1634.
  /**
   * The one concurrency arbiter every host in this process shares.
   *
   * Two hosts exist in a router deployment — the one the dispatch operation
   * is built over, and the router's. Each would otherwise own a private keyed
   * gate, so a child session dispatched by an HTTP request could start
   * under a `user`/`session` key its own parent still held: a declared `queue`
   * policy silently not serialising, or a `reject` policy silently admitting.
   * Policy is a property of the flow, not of whichever host took the dispatch.
   *
   * Built over the job queue adapter's `leaseBackend` when it supplies one, so
   * every process of the deployment lines up on the same keys.
   */
  readonly #arbiter: ConcurrencyArbiter;
  // FIX-2752.
  /** The built-in local cron, when `scheduler` is omitted; armed once a router or job processing starts. */
  readonly #localScheduler: LocalScheduler | undefined;
  /** The stores the local cron arms on, once this process may tick: a flow registered later arms it too. */
  #tickStores: StoreRegistry | undefined;
  /** What `dispose()` stops: the local cron, or an adapter's handle. */
  readonly #schedulerHandle: { stop(): Promise<void> } | undefined;

  constructor(options: CreateFlowStateOptions<TSettings>) {

    this.#options = options;
    this.#arbiter = createConcurrencyArbiter(
      options.jobQueue?.leaseBackend !== undefined
        ? {
            backend: options.jobQueue.leaseBackend,
            logger: { warn: (message, context) => this.#logVia("warn", message, context) }
          }
        : {}
    );
    this.#stores = normaliseStores(options.stores);
    this.#inMemoryByOmission = options.stores === undefined;
    this.#profileKeys = Object.keys(this.#stores);

    if (this.#profileKeys.length === 0) {
      throw new FlowStateConfigError(
        "createFlowState: stores must declare at least one profile"
      );
    }

    refuseRetiredDispatcherOption(options, "createFlowState");
    // An older config's `worker` key would otherwise be dropped, and its work
    // run in process instead of on the queue.
    if ((options as { worker?: unknown }).worker !== undefined) {
      throw new FlowStateConfigError(
        "createFlowState: the `worker` option is now `jobQueue`. Pass the same adapter as `jobQueue`."
      );
    }
    // `root` only told a kit's own folder where to resolve. No kit owns one now,
    // so a config still passing it would have it silently ignored.
    if ((options as { root?: unknown }).root !== undefined) {
      throw new FlowStateConfigError(
        "createFlowState: the `root` option is gone: no kit reads files by it. Name the folders kits read in `folders` (`{ scopes, trusted }`)."
      );
    }
    const jobQueueMode = options.jobQueue?.mode;
    if (jobQueueMode !== undefined && !JOB_QUEUE_MODES.includes(jobQueueMode)) {
      throw new FlowStateConfigError(
        `createFlowState: unknown job queue mode "${String(jobQueueMode)}". ` +
          `Use one of ${JOB_QUEUE_MODES.map((m) => `"${m}"`).join(", ")}.`
      );
    }
    if (options.jobQueue !== undefined && options.runner !== undefined) {
      throw new FlowStateConfigError(
        "createFlowState: `jobQueue` and `runner` are mutually exclusive. " +
          "The job queue adapter provides its own runner; pass one or the other."
      );
    }

    if (
      options.defaultProfile !== undefined &&
      !(options.defaultProfile in this.#stores)
    ) {
      throw new FlowStateConfigError(
        `createFlowState: defaultProfile "${options.defaultProfile}" but no such profile is declared. ` +
          `Declared profiles: ${this.#profileKeys.join(", ")}`
      );
    }

    // Build the registry synchronously so a duplicate flow kind/id surfaces
    // at construction rather than on the first request.
    // The keyed record this option used to take is refused by name: a caller
    // still passing it (from JavaScript, or through a cast) would otherwise
    // fail as "not iterable" with nothing saying what changed.
    if (options.flows !== undefined && !Array.isArray(options.flows)) {
      throw new FlowStateConfigError(
        "createFlowState: `flows` is a list of flows, each served under its own id: " +
          "`flows: [readiness, context]`. The keyed record form was removed."
      );
    }
    this.#registry = createFlowRegistry();
    for (const flow of options.flows ?? []) {
      this.#registry.register(flow);
    }
    // Kits: ordered and their slots merged now, so a
    // list nobody can install throws here. Their files are read and their
    // flows registered at start-up (`#buildRuntime`).
    this.#kitPlan = planKits(options.kits ?? [], options.fill);

    this.#allAdapters = collectAdapters(this.#stores);

    // The schedule tick's one entry point, handed to whichever scheduler runs it.
    const ticker: ScheduleTicker = { tick: (tickOptions) => this.#tick(tickOptions?.baseUrl, undefined, tickOptions?.secret) };
    if (options.scheduler === undefined) {
      this.#localScheduler = createLocalScheduler({
        tick: (signal) => this.#tick(undefined, signal),
        logger: this.#deferredLogger
      });
      this.#schedulerHandle = this.#localScheduler;
    } else if (options.scheduler !== false) {
      this.#schedulerHandle = options.scheduler.start(ticker);
    }
  }

  get activeProfile(): string {
    return this.#resolveProfileName();
  }

  get settings(): TSettings {
    return this.#options.settings ?? ({} as TSettings);
  }

  register(flow: FlowInstance, options?: { pin?: InstanceOwnerPin }): void {
    this.#registry.register(flow, options);
    if (this.#tickStores !== undefined) this.#armLocalScheduler(this.#tickStores);
  }

  unregister(id: string): boolean {
    return this.#registry.unregister(id);
  }

  get meta(): FlowState<TSettings>["meta"] {
    return {
      // The REGISTRY, not the construction options. `flowKeys` is a
      // diagnostic answer to "what does this app serve", and the options map
      // stopped being that the moment `register` existed: a flow registered at
      // runtime would be served and absent from this list, and a flow that was
      // unregistered would be listed and unreachable. The strings are
      // instance ids, which is what a caller puts on a URL.
      flowKeys: this.#registry.list().map((flow) => flow.id),
      profileKeys: this.#profileKeys,
      declaredSlots: declaredSlots(this.#stores),
      devtool: this.#options.devtool
    };
  }

  ready(): Promise<void> {
    return this.#init().then(() => undefined);
  }

  getRouter(): Promise<FlowApiRouter> {
    return this.#init();
  }

  getRuntime(): Promise<FlowStateRuntime> {
    return this.#runtime();
  }

  resolveInProcessPrincipal(question: InProcessPrincipalQuestion): Promise<InProcessPrincipal> {
    // The same registry and host resolver the router's host is built from
    // (`#doInit`), so the answer is the one an HTTP request would get.
    return resolveInProcessPrincipal(
      { registry: this.#registry, resolvePrincipal: this.#options.resolvePrincipal },
      question
    );
  }

  async dispose(): Promise<void> {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#kitStop.abort();

    // The schedule tick dispatches through the router and writes the stores:
    // stop it, and let a running tick settle, before either closes.
    try {
      await this.#schedulerHandle?.stop();
    } catch (err) {
      console.error("[flowstate] scheduler stop failed", err);
    }

    // Let an in-flight init settle so adapters that opened pools mid-init
    // still get a clean dispose. Either surface (getRuntime / getRouter) can
    // be the one that opened the pools. A failed init is swallowed here —
    // disposal must proceed regardless.
    try {
      await this.#runtimePromise;
    } catch {
      // init failed; adapters may still hold partially-opened resources.
    }
    let router: FlowApiRouter | undefined;
    try {
      router = (await this.#initPromise) ?? undefined;
    } catch {
      // init failed before a router (and its sweepers) existed.
    }

    // The router this handle built (`ready()` / `getRouter()`) runs a periodic
    // stale-request sweep, and a durability sweep when retention is configured,
    // against these same stores. Stop them before anything below closes the
    // stores, or the next tick reads a closed connection and logs a failure on
    // an ordinary shutdown. Idempotent, so a host that already disposed the
    // router (`createServerApp`) is unaffected.
    if (router !== undefined) await disposeFlowApiRouter(router);

    // Detached children first, for the same reason job processing is stopped before
    // the stores: they are still writing. See `#drainDetachedChildren`.
    //
    // Guarded, and the guard is not defensive padding: the drain calls a
    // HOST-SUPPLIED `RuntimeLogger`, and a logger that throws would otherwise
    // reject `dispose()` here — before job processing closes and before a single
    // store adapter is released. Diagnostics must never be able to strand the
    // backend they are describing. Reported through `console.error` for the
    // same reason the give-up report is: the logger is the thing that just
    // failed.
    try {
      await this.#drainDetachedChildren();
    } catch (err) {
      console.error("[flowstate] detached drain failed", err);
    }

    // The startup recovery sweep and kit hooks write through these same adapters, and on a
    // short-lived process it is entirely normal for shutdown to arrive while it
    // is still running. Bounded, so a store that has stopped answering cannot
    // wedge shutdown — the sweep is best-effort by design, and a later start
    // sweeps whatever this one did not reach.
    if (this.#recoverySweep !== undefined || this.#kitStartWork !== undefined) {
      await settledWithin(Promise.all([this.#recoverySweep, this.#kitStartWork]), STARTUP_WORK_DRAIN_MS);
    }

    // Stop the execution backend before the stores close: job processing drains
    // in-flight jobs (which write to the stores), then the adapter releases
    // its queue/connections.
    try {
      await this.#processingHandle?.close();
    } catch (err) {
      console.error("[flowstate] job processing close failed", err);
    }
    try {
      await this.#options.jobQueue?.close?.();
    } catch (err) {
      console.error("[flowstate] job queue adapter close failed", err);
    }

    for (const adapter of this.#allAdapters) {
      try {
        await adapter.dispose?.();
      } catch (err) {
        console.error("[flowstate] adapter dispose failed", err);
      }
    }
  }

  // FIX-1077.
  /**
   * Wait for in-process detached work before anything it writes to is closed.
   *
   * Detachment means the launching *request* does not wait. It cannot mean the
   * *process* does not wait, because in a one-shot process — `fsdev run`, a
   * script, a test — outliving the request would mean outliving the process, and
   * that is not on offer. The only two options there are draining and silently
   * truncating, and truncating is how a `fsdev run` of a detached board left its
   * task stranded `in_progress` with the child failing on a closed store.
   * For the tool `AGENTS.md` names as the default way to verify a
   * flow change, that is the worse answer.
   *
   * A long-lived server is unaffected in practice: it disposes at shutdown, when
   * waiting for background work to finish is what you want anyway.
   *
   * Rounds, not one pass: detached work may itself detach, and a grandchild
   * registered while we await belongs to this drain too.
   *
   * ## Bounded, because "unbounded" is not patience
   *
   * Every wait here races a deadline. A round cap alone bounded the number of
   * batches and not the wait inside one, so a single child that never settles —
   * a child blocked on an external call — meant the `await` never returned,
   * the cap was never reached, and `dispose()` hung forever, taking `fsdev run`
   * and any production shutdown with it.
   *
   * The principle was never "wait forever", it was **don't truncate silently**,
   * and a bounded wait that names what it abandoned satisfies that completely. A
   * hang does not, and is strictly worse than the truncation it was avoiding: a
   * stranded row at least leaves a record someone can find, where a wedged
   * process leaves nothing.
   */
  async #drainDetachedChildren(): Promise<void> {
    if (this.#dispatchedRuns.size === 0) return;

    const budgetMs = resolveDispatchDrainTimeout(this.#options.dispatchDrainTimeoutMs);
    const startedAt = Date.now();
    // ONE deadline for the whole drain, not one per round. A per-round budget
    // multiplies by the round cap, so a slow-but-progressing spawn chain could
    // still hold shutdown for many minutes.
    const deadline = startedAt + budgetMs;
    // Cancellation needs time INSIDE the budget, not after it. An aborted run
    // throws at its next await and writes a terminal record, and that write
    // needs the adapters still open — so the unwind is carved out of the
    // deadline rather than added to it. Added, the option stopped being a
    // ceiling: `0` (documented as immediate shutdown) still waited the full
    // unwind, and the 30s default ran to ~32s before any cleanup began.
    //
    // A fraction, capped: the wait is the point and the unwind is its tail, so
    // reserving a quarter keeps the reserve from ever dominating a small budget
    // while the cap keeps a large one from reserving absurdly long. At `0` both
    // terms are `0`, so nothing waits and nothing unwinds — which is what the
    // option says it does.
    const unwindMs = Math.min(
      DETACHED_ABORT_UNWIND_MS,
      Math.floor(budgetMs / DETACHED_UNWIND_BUDGET_SHARE)
    );
    const waitDeadline = deadline - unwindMs;

    for (
      let round = 0;
      this.#dispatchedRuns.size > 0 && round < MAX_DETACHED_DRAIN_ROUNDS;
      round += 1
    ) {
      const remainingMs = waitDeadline - Date.now();
      if (remainingMs <= 0) break;

      const pending = [...this.#dispatchedRuns];
      // Printed because an unexplained pause at exit reads as a hang — this says
      // what is being waited for.
      //
      // Through the configured logger, not `console` directly: `fsdev run
      // --quiet` promises to suppress runtime logs on stderr, and a host that
      // installed a silent logger meant it. This line is NARRATION — progress
      // toward a normal outcome — and narration is exactly what the flag exists
      // to switch off. (The give-up warning below is a different kind of thing
      // and is treated differently; see there.)
      //
      // `warn`, not `info`, and that is about the SINK rather than the severity:
      // `DEFAULT_RUNTIME_LOGGER.info` writes to `console.info` — stdout — which
      // would corrupt the NDJSON stream `fsdev run` puts there. `warn` lands on
      // stderr, where every other diagnostic in this file already goes.
      this.#logShutdown(
        "warn",
        `[flowstate] waiting for ${pending.length} dispatched request(s) to finish before shutdown`,
        { pending: pending.length, budgetMs }
      );

      // Settled, not all: a child that threw has already surfaced its own error,
      // and one failure must not abandon the rest of the drain.
      const finishedInTime = await settledWithin(
        Promise.allSettled(pending.map((child) => child.finished)),
        remainingMs
      );
      if (!finishedInTime) break;
    }

    if (this.#dispatchedRuns.size > 0) {
      await this.#cancelOutstandingChildren(deadline, startedAt, budgetMs);
    }
  }

  /**
   * Cancel detached work the budget ran out on, then let it unwind.
   *
   * Reporting alone was not enough, and the gap was the dangerous kind. The
   * budget expired, the warning printed, and `dispose()` went on to close the
   * job processing and every store adapter — while the child kept running. Two things
   * followed: the process could stay alive well past the timeout it advertised
   * (the run's own heartbeat timer is a referenced handle), and the child went
   * on writing **through disposed adapters**, which is worse than either a hang
   * or a stranded row because the write goes somewhere undefined.
   *
   * `abortRequest` is the framework's own teardown seam — the single point both
   * the abort route and `runAction`'s cross-process heartbeat poll converge on —
   * so a shutdown cancel is indistinguishable downstream from a user's. Every
   * child here is in-process by construction (the locality gate), so its
   * controller is in this process's registry.
   *
   * The brief unwind wait afterwards is what makes the cancel worth doing: an
   * aborted run throws at its next await and writes a terminal record, and that
   * write needs the stores still open. It runs against the SAME deadline the
   * wait phase did, so the whole drain — waiting, cancelling and unwinding —
   * fits inside `dispatchDrainTimeoutMs` rather than overrunning it by a
   * constant. A child that ignores its abort signal therefore cannot re-open the
   * hang this method exists to close, and a `0` budget cancels and returns
   * without waiting at all.
   */
  async #cancelOutstandingChildren(
    deadline: number,
    startedAt: number,
    budgetMs: number
  ): Promise<void> {
    const abandoned = [...this.#dispatchedRuns];

    for (const child of abandoned) {
      // Best-effort by contract: `false` means the run already deregistered,
      // which is a race we win by doing nothing.
      //
      // Guarded per child, and not defensively: `abortRequest` fires the run's
      // own abort listeners SYNCHRONOUSLY, and `runAction`'s listener logs
      // through the host-supplied logger. A logger that throws therefore throws
      // out of `abortRequest` — and out of this loop, leaving every child after
      // the first one running. Cancelling the rest matters more than reporting
      // that one of them complained.
      try {
        abortRequest(child.requestId);
      } catch (err) {
        console.error("[flowstate] cancelling a detached request failed", err);
      }
    }

    // NOT terminalized here, deliberately — this drain does not write terminal
    // status on a child's behalf.
    //
    // Writing it here, to stop an abandoned row reading `in_progress`
    // forever, is one mistake with three faces: the write races the child's
    // own (overwriting a real `completed` with `aborted`), it mislabels the
    // event (`runAction` writes the resumable `interrupted` for a signal with
    // no persisted intent, and the drain's `aborted` would fight it), and
    // store I/O inside a bounded shutdown makes the bound unenforceable.
    //
    // The substrate already answers this, and answers it better. A detached
    // child outliving its parent process is the NORMAL case for durable work,
    // not an anomaly to tidy up:
    //
    // - **The task** recovers by lease. `isClaimable` admits a row whose
    //   lease has lapsed even though its status is `in_progress`, and
    //   `claimDisposition` either re-claims it or settles it `errored` once
    //   `maxAbandonments` is exhausted — inside the atomic claim write. A
    //   lapsed row does not block quiescence either: `runsElsewhere` counts it
    //   as in-flight only while the lease is live.
    // - **The request record** recovers on the next start.
    //   `detectInterruptedRequests` marks an abandoned `in_progress` record
    //   `interrupted`, which is the resumable status and exactly what a run
    //   stopped by its process going away should read as.
    //
    // This is the same conclusion the epic reached when it removed the
    // `started` milestone: lease lapse plus reclaim is the designed recovery
    // path, and a parent asserting things about a child's row was the error.
    // Aborting is ours to do; settling is not.

    // Whatever is left of the budget, which is the slice reserved for exactly
    // this. Never negative — `settledWithin` treats `0` as "one tick, then give
    // up", so an exhausted budget still yields to let a just-aborted run reach
    // its rejection rather than skipping the unwind entirely.
    const unwindMs = Math.max(0, deadline - Date.now());
    await settledWithin(
      Promise.allSettled(abandoned.map((child) => child.finished)),
      unwindMs
    );

    this.#reportTruncatedChildren(abandoned, Date.now() - startedAt, budgetMs);
  }

  /**
   * Report detached work shutdown did not wait out — loudly, and by name.
   *
   * **Deliberately not routed through the configured logger**, which is the one
   * place in this file that bypasses it. The waiting notice is narration and
   * `--quiet` silences it; this is an *outcome*: work was started and may not
   * have finished. Nothing else reports it — the launching request already
   * returned successfully, so the process exit code is a success — which means
   * suppressing this is silent truncation, the exact failure the drain exists to
   * prevent. Quiet means "don't narrate", not "don't tell me something went
   * wrong".
   *
   * `console.error` rather than `console.warn` for the same sink reasoning as
   * the notice: both are stderr, and error is the honest level for "this may not
   * have completed". A structured-logging deployment loses structure on this one
   * exceptional line and never loses the line itself.
   *
   * The ids are the point. "Gave up on 3 requests" is barely better than
   * silence; the request and session ids are what someone reads the rows back
   * with afterwards.
   */
  #reportTruncatedChildren(
    abandoned: readonly DispatchedRun[],
    elapsedMs: number,
    budgetMs: number
  ): void {
    const named = abandoned
      .slice(0, MAX_NAMED_TRUNCATED_CHILDREN)
      .map((child) => `${child.requestId} (session ${child.sessionId})`)
      .join(", ");
    const overflow = abandoned.length - MAX_NAMED_TRUNCATED_CHILDREN;

    console.error(
      `[flowstate] shutdown cancelled ${abandoned.length} dispatched request(s) ` +
        `after ${elapsedMs}ms (budget ${budgetMs}ms); they may not have completed: ` +
        `${named}${overflow > 0 ? `, and ${overflow} more` : ""}`
    );
  }

  /** Emit a shutdown diagnostic through the runtime's configured logger. */
  #logShutdown(
    level: "warn",
    message: string,
    context: Record<string, unknown>
  ): void {
    this.#logVia(level, message, context);
  }

  /**
   * A `RuntimeLogger` that forwards to whichever logger is configured AT CALL
   * TIME, falling back to the framework default.
   *
   * Exists because the host may install its logger after the runtime resolves —
   * the CLI does, which is how `--quiet` reaches output produced by work that
   * started during initialization.
   */
  readonly #deferredLogger: RuntimeLogger = {
    debug: (m, c) => this.#logVia("debug", m, c),
    info: (m, c) => this.#logVia("info", m, c),
    warn: (m, c) => this.#logVia("warn", m, c),
    error: (m, c) => this.#logVia("error", m, c)
  };

  /**
   * Route one line through the configured logger, resolved at call time.
   *
   * Read from the runtime config rather than captured, because a host may
   * install its logger after resolving the runtime — the CLI does exactly that,
   * which is how `--quiet` reaches a line written during `dispose()`. Falls back
   * to the framework default so a deployment that configures nothing still sees
   * it.
   *
   * A host-supplied logger is arbitrary code, and every caller of this is either
   * shutdown or a fire-and-forget recovery sweep — paths where a throw costs far
   * more than the line was worth. Unguarded, the drain would lose its cancel and
   * its unwind, and `dispose()` would reject before a single store adapter was
   * released. The guard in `dispose()` catches whatever else the drain can
   * throw; this one keeps a failed diagnostic from being that thing.
   */
  #logVia(
    level: RuntimeLoggerLevel,
    message: string,
    context: Record<string, unknown>
  ): void {
    try {
      logRuntimeEvent(
        this.#resolvedRuntimeConfig?.logger ?? DEFAULT_RUNTIME_LOGGER,
        level,
        message,
        context
      );
    } catch (err) {
      console.error("[flowstate] runtime logger failed", err);
    }
  }

  /**
   * Sweep requests a previous process abandoned, on EVERY initialization.
   *
   * Reachable only through `createFlowRouteHandlers`, it would run for a
   * deployment that built a router and for nobody else. Every other producer
   * of the `interrupted` status sits behind that same door — the periodic
   * sweeper and the recovery route — which would leave the router-less
   * topologies (`fsdev run`, `fsdev chat`) with no way for an abandoned record
   * to ever be reclassified: a run cut short there would stay `in_progress`
   * forever.
   *
   * That is the exact topology detached work runs in, and shutdown
   * deliberately does not settle a child's record — it aborts and leaves the
   * substrate to recover. That division only holds if something recovers, so
   * this is a required half rather than an extra safety net.
   *
   * Cost is one `listStale` against the active-request registry, which holds
   * IN-FLIGHT requests only — bounded by concurrency, not by history — plus a
   * read and a write per genuinely stale entry. Fire-and-forget, so it never
   * delays startup, and on a clean store it is a single empty query. It honours
   * the `detectInterruptedOnStartup` option.
   *
   * A router deployment sweeps twice at startup, once here and once in
   * `createFlowRouteHandlers`. That is deliberate and costs an empty scan: the
   * detection is idempotent (only a still-`in_progress` record is touched), so
   * the second pass finds the first pass's work already done. The alternative
   * was a flag threaded into the route handlers to suppress theirs, which buys
   * a no-op query at the price of a new option on a public surface — and the
   * handlers must keep their own call regardless, for the same reason they keep
   * their own dispatch-operation installer: a caller mounting the router without
   * a `FlowState` has no other owner.
   *
   * Both bounds come off the SAME `resolveStaleSweep` values the request host
   * was stamped with, so a sweep here cannot reap on a different clock than the
   * liveness gate in this very process reads on.
   */
  #detectInterruptedOnStartup(
    stores: StoreRegistry,
    staleThresholdMs: number | undefined,
    queuedGraceMs: number | undefined
  ): void {
    if (this.#options.detectInterruptedOnStartup === false) return;

    // RETAINED, not fire-and-forget. `dispose()` waits on this before it closes
    // any adapter, because the two race on a short-lived process and the sweep
    // loses: `fsdev run` can resolve its runtime, do its work and start
    // shutting down while the sweep is still mid-query. The store closes, the
    // sweep's write throws, the `catch` below swallows it, and the abandoned
    // row stays `in_progress` — which is the precise outcome this sweep exists
    // to prevent, arrived at through the fix for it.
    //
    // Invisible on the in-memory store, whose reads and writes settle in the
    // same microtask. It is the durable adapters — the ones that make an
    // abandoned row matter at all — where the gap is wide enough to lose.
    this.#recoverySweep = detectInterruptedRequests({
      stores,
      staleThresholdMs,
      queuedGraceMs,
      // A request reaped here owes its session's passes now (FIX-2166).
      wakeEntriesOf: internalEntriesFrom(this.#registry),
      // Resolved per call rather than captured, for the same reason
      // `#logShutdown` does it: the CLI installs its logger onto the resolved
      // config AFTER `getRuntime()` returns, and this sweep is already running
      // by then. Captured, `--quiet` would be bypassed by the one log line a
      // recovering run emits — which is exactly the flag's job to suppress,
      // since a swept row is narration about the past, not this run's outcome.
      logger: this.#deferredLogger
    })
      .then(() => undefined)
      .catch((err: unknown) => {
        // Never fails initialization: recovery is a courtesy pass over old rows,
        // and a store that cannot answer it can still serve the run being
        // started.
        console.error("[flowstate] interrupted-request detection failed", err);
      });
  }

  #init(): Promise<FlowApiRouter> {
    if (this.#disposed) {
      throw new FlowStateDisposedError(
        "FlowState.getRouter()/ready() called after dispose()"
      );
    }
    if (this.#initPromise === null) {
      // Before `#doInit()` is invoked, because it reaches `#buildRuntime` —
      // and therefore `jobQueue.startProcessing` — inside its first await. See
      // `#routerRequested`.
      this.#routerRequested = true;
      this.#initPromise = this.#doInit();
    }
    return this.#initPromise;
  }

  #runtime(): Promise<FlowStateRuntime> {
    if (this.#disposed) {
      throw new FlowStateDisposedError(
        "FlowState.getRuntime() called after dispose()"
      );
    }
    if (this.#runtimePromise === null) {
      this.#runtimePromise = this.#buildRuntime();
    }
    return this.#runtimePromise;
  }

  #resolvedDataRoot: string | undefined;

  /**
   * The app's data root, resolved once: the host names it; only an embedder
   * that names none reaches the fallback, which refuses a working
   * directory still holding the old folder by name, as every host does.
   */
  #dataRoot(): string {
    return (this.#resolvedDataRoot ??= this.#options.dataRoot ?? fallbackDataRoot(process.cwd()));
  }

  #resolveProfileName(): string {
    if (this.#resolvedProfile !== undefined) return this.#resolvedProfile;

    const fromEnv = process.env.FSD_ENV;
    if (fromEnv !== undefined && fromEnv.length > 0) {
      if (!(fromEnv in this.#stores)) {
        throw new FlowStateConfigError(
          `FSD_ENV="${fromEnv}" but no profile "${fromEnv}" is declared. ` +
            `Declared profiles: ${this.#profileKeys.join(", ")}`
        );
      }
      this.#resolvedProfile = fromEnv;
      return fromEnv;
    }

    if (this.#options.defaultProfile !== undefined) {
      // Existence already validated in the constructor.
      this.#resolvedProfile = this.#options.defaultProfile;
      return this.#resolvedProfile;
    }

    this.#resolvedProfile = this.#profileKeys[0]!;
    return this.#resolvedProfile;
  }

  /**
   * Resolve the runtime internals once: open the active profile's stores and
   * assemble the forwarded runtime-config bundle. Both `getRouter()` and
   * `getRuntime()` share this memoized result, so they never double-init the
   * stores or diverge on which `StoreRegistry` they use.
   */
  async #buildRuntime(): Promise<FlowStateRuntime> {
    // Kits first: a file a slot's reader refuses fails the app before any
    // store opens (a file no slot reads is only a report line), and every
    // entry point that reaches the runtime gets the same refusal. Registered here, so `meta.flowKeys` lists a kit's flows
    // only after start-up.
    const kits = await installKits(this.#kitPlan, this.#options.folders);
    for (const flow of kits.flows) {
      this.#registry.register(flow);
    }
    this.#kitStarts = kits.started;
    const profileName = this.#resolveProfileName();
    const profile = this.#stores[profileName]!;
    const dataRoot = this.#dataRoot();
    const { stores: resolved } = await resolveProfileStores({ profileName, profile, dataRoot });
    // Every resource write keeps the app's declared indexes in step (FIX-2532
    // D2). Wrapped here, before the router, the job queue or `runtime.stores`
    // takes the registry, so every handle derived from it writes through the
    // index writer, host code that writes the store directly included.
    const stores = withResourceIndexWriter(resolved, () => this.#registry.indexedCollections());

    // Diagnostic on stderr (like the job queue/dispose logs below): stdout is
    // reserved for data streams such as `fsdev run`'s NDJSON, which a config
    // load must not corrupt. Once per process per profile (see `firstInProcess`).
    if (firstInProcess(`engine/active-profile/${profileName}`)) {
      // eslint-disable-next-line no-console
      console.error(
        this.#inMemoryByOmission
          ? `[flowstate] active profile: "${profileName}" (no \`stores\` set: the app runs in memory, ` +
              `and nothing persists across a restart)`
          : `[flowstate] active profile: "${profileName}"`
      );
    }
    // A deploy that forgot its store runs, and loses its data on restart:
    // the one place that is worth a warning. Once per process.
    if (this.#inMemoryByOmission && process.env.NODE_ENV === "production") {
      warnOnce(
        "engine/no-stores-in-production",
        "createFlowState has no `stores`, so this production app runs in memory and loses its " +
          "sessions and requests on every restart. Set `stores` to a persistent adapter, such as " +
          "`stores: postgresStores({ connectionString })`."
      );
    }

    const modelResolver =
      this.#options.modelResolver ??
      createModelResolver(toModelResolverOptions(this.#options.models));
    const voiceProvider = this.#options.voice?.provider;

    // Bundle the forwarded instance-level options here, at the public
    // boundary. The intermediate execution-chain layers take this bundle
    // verbatim — adding a new forwarded field means one line here, not a
    // per-layer signature change.
    // Durable execution: build the default checkpoint provider from the SAME
    // resolved stores the router and job queue use, so checkpoints, suspensions, and
    // leases all read/write the active profile. On by default wherever those
    // stores persist (FIX-2063 D2); `durable: false` turns it off.
    const durabilityProvider = resolveDurabilityProvider({ stores, durable: this.#options.durable });

    // The request-host seam (FIX-999) belongs on the SHARED config, not on the
    // router's copy of it. This config is handed to `jobQueue.startProcessing` below
    // and to `createFlowApiRouter` in `#doInit`, so a colocated or process-only
    // execution reaches `createExecutionContext` through the same construction
    // inputs an HTTP request does. Stamped only in the router, every
    // processing-side `runAction` would run without the seam, and
    // `requireRequestHost(ctx)` would throw there.
    //
    // The sweeper facts come from `resolveStaleSweep` — the same rule the
    // router applies to the pair it builds its own sweeper from — so the gate
    // and the sweeper cannot describe different cadences. The dispatch
    // operation is wired at the bottom of this method, once the runner it must go
    // through is resolved; `parentTask` stays unwired here, and that verb
    // refuses by name rather than pretending otherwise.
    //
    // Destructured rather than spread wholesale onto `requestHost`:
    // `queuedGraceMs` is a sweep bound, not a gate fact, and the liveness read
    // deliberately leaves queued entries unbounded so the sweep owns that
    // clock. It rides the config instead, which is what startup detection and
    // the `check-interrupted` route read.
    //
    // `staleSweepIntervalMs` is stamped here ONLY when a router has been asked
    // for, and its absence otherwise is the honest answer rather than an
    // omission. The sweeper is constructed by `createFlowApiRouter`, which only
    // `getRouter()` / `ready()` reach — a deployment that initializes solely
    // through `getRuntime()` (`fsdev run`, `fsdev chat`) has nothing sweeping at
    // all. Stamping unconditionally advertised a sweeper that does not exist,
    // and the gate's third arm — the one that refuses precisely because an
    // unswept shared registry reports a crashed process as live forever — was
    // then satisfied by a number rather than by a fact.
    //
    // `#routerRequested` is what separates the two cases, and it has to be read
    // HERE rather than after this method returns: `jobQueue.startProcessing` is called
    // a few lines below with this very config, a colocated job queue begins
    // consuming immediately, and the request host a job builds is built once. A
    // cadence recorded after this method returns therefore arrives too late for
    // every job claimed on the way up — each one carrying `sweeper-not-running`
    // for its whole life, after `ready()` started the sweeper it was refusing on
    // behalf of.
    //
    // The router restamps this pair from its own resolved options onto its own
    // copy of the config, so the HTTP path is unaffected either way.
    const { queuedGraceMs, staleThresholdMs, staleSweepIntervalMs } =
      resolveStaleSweep(this.#options);

    const runtimeConfig = createRuntimeConfig({
      modelResolver,
      voiceProvider,
      settings: this.#options.settings as FlowStateSettings | undefined,
      dataRoot: this.#dataRoot(),
      onBackgroundWork: this.#options.onBackgroundWork,
      defaultSseHeartbeatMs: this.#options.defaultSseHeartbeatMs,
      durabilityProvider,
      durabilityRetention: this.#options.durabilityRetention,
      maxDebtAgeMs: this.#options.maxDebtAgeMs,
      waitDeadlines: this.#options.waitDeadlines,
      userDeadlineMs: this.#options.userDeadlineMs,
      noticeIds: this.#options.noticeIds,
      errorCapture: this.#options.errorCapture,
      queuedGraceMs,
      publicReentrySources: this.#options.publicReentrySources,
      maxChildSessionListLimit: this.#options.maxChildSessionListLimit,
      requestHost: {
        staleThresholdMs,
        // The seam's flow lookup, for a cross-flow dispatch address. Stamped
        // here for the same reason `dispatchOperation` is installed below —
        // this config is the one a colocated job queue and the router both copy,
        // so wiring it anywhere later leaves one of them unable to resolve a
        // flow the process has plainly registered.
        resolveFlow: (address: string) => this.#registry.get(address),
        // what a block's named reach is admitted against.
        flows: this.#registry,
        // FIX-2623 D1: once any registered flow declares a view, every
        // resource write publishes. Read per request: a flow registered
        // later counts from its first request on.
        hostHasViews: () => registryHasViews(this.#registry),
        ...(this.#routerRequested ? { staleSweepIntervalMs } : {})
      }
    });

    this.#resolvedRuntimeConfig = runtimeConfig;

    // BEFORE the job queue wiring and before any router exists, so every later copy
    // of `requestHost` carries it. See `#installDispatchOperation`.
    this.#installDispatchOperation(runtimeConfig, stores);
    this.#installWaitResume(runtimeConfig, stores);
    // Before any router builds its sweeper: a wake store that can't be read
    // withdraws the verb, and the sweeper's wake step with it (FIX-2078).
    if (runtimeConfig.requestHost !== undefined) {
      await probeWakes(runtimeConfig.requestHost, stores, runtimeConfig.logger ?? DEFAULT_RUNTIME_LOGGER);
    }

    this.#detectInterruptedOnStartup(stores, staleThresholdMs, queuedGraceMs);

    const runtime: FlowStateRuntime = {
      registry: this.#registry,
      stores,
      runtimeConfig,
      resolvePrincipal: this.#options.resolvePrincipal ?? defaultBodyUserIdPrincipalResolver,
      installReport: kits.report,
      ...(this.#options.chat !== undefined ? { chat: this.#options.chat } : {})
    };

    // Execution-backend wiring: the adapter gets the SAME resolved runtime
    // the router uses, so the dispatch side and the processing side can never
    // disagree on stores. A failure here rejects runtime init on purpose —
    // a queue-routed deployment whose queue is unreachable should fail
    // loudly, not limp along half-wired.
    const jobQueue = this.#options.jobQueue;
    const mode = jobQueue?.mode ?? "colocated";
    if (jobQueue !== undefined) {
      if (mode !== "process-only") {
        this.#jobQueueRunner = jobQueue.createRunner(runtime);
      }
      if (mode !== "enqueue-only") {
        this.#processingHandle = jobQueue.startProcessing(runtime);
        // A job-queue worker ticks too (FIX-2752 D1): a web tier that can't is covered by its workers.
        // Only a process-only worker, which builds no router: a colocated process arms when its router
        // is built, so resolving the runtime alone (`fsdev run`, chat, block) never ticks.
        if (mode === "process-only") {
          this.#armLocalScheduler(stores);
          this.#startKits(stores);
        }
      }
    }

    return runtime;
  }

  /**
   * Install the dispatch seam's operation on the shared config, before any fork
   * of `requestHost` exists, because `createFlowApiRouter` rebuilds `requestHost` as a
   * fresh literal, so anything stamped there lands on a copy a colocated job queue
   * never sees.
   *
   * The disposal gate is applied at the instant `dispose()` begins: a
   * dispatched child runs here under the drain, so admission has to close
   * for it at that moment or the drain's snapshot is incomplete.
   */
  #installDispatchOperation(runtimeConfig: RuntimeConfig, stores: StoreRegistry): void {
    const requestHost = runtimeConfig.requestHost;
    if (requestHost === undefined) return;
    // FIX-2630: the seam's service route, over the same host, closed with admission as a dispatch is.
    requestHost.serviceRoute ??= (route) => {
      if (this.#disposed) return Promise.resolve({ ok: false, detail: "the runtime is shutting down and is no longer routing work" });
      return createServiceRouteOperation(this.#hostForRequestHostOperations(runtimeConfig, stores), {
        onRouting: (routing) => this.#trackDispatchedRun(routing)
      })(route);
    };
    if (requestHost.dispatchOperation !== undefined) return;

    let operation: DispatchOperation | undefined;
    // Read per request: the job queue's runner is wired after this.
    requestHost.dispatchRunsHere ??= () => isInProcessRunner(this.#options.runner ?? this.#jobQueueRunner);
    requestHost.dispatchOperation = (spec) => {
      if (this.#disposed) {
        return Promise.resolve({
          notStarted: true,
          reason: "the runtime is shutting down and is no longer dispatching work"
        });
      }
      operation ??= this.#buildDispatchOperation(runtimeConfig, stores);
      return operation(spec);
    };
  }

  /**
   * Install the wait resume (`RequestHost.resumeWait`) on the shared config, on
   * the same terms and for the same reason as the dispatch operation above.
   * Only with durable execution: without it nothing can park on a wait, and
   * the verb stays absent.
   */
  #installWaitResume(runtimeConfig: RuntimeConfig, stores: StoreRegistry): void {
    const requestHost = runtimeConfig.requestHost;
    const provider = runtimeConfig.durabilityProvider;
    // Debts' due times (FIX-2078 D1), checked once here: offered only with
    // durable execution and a store that keeps wakes, logged once otherwise.
    if (requestHost !== undefined) {
      installWakes(requestHost, {
        stores,
        durable: provider !== undefined,
        ...(runtimeConfig.maxDebtAgeMs !== undefined ? { maxDebtAgeMs: runtimeConfig.maxDebtAgeMs } : {}),
        logger: runtimeConfig.logger ?? DEFAULT_RUNTIME_LOGGER
      });
    }
    if (requestHost === undefined || provider === undefined) return;
    // Waits (FIX-2082): offered where the wakes are, since a deadline is one.
    installWaits(requestHost, provider, runtimeConfig.waitDeadlines);
    // How a block's `ctx.session.stopRequest` stops a parked request: the same
    // host, the same terms.
    // Whether a wait parked under this host is bounded: a durability sweeper
    // listens on this provider in this process (the router builds it).
    installWaitSweeperFact(requestHost, provider);
    requestHost.parkedStop ??= createParkedStopDeps({
      provider,
      stores,
      continueRequest: continueWithoutReader((options) =>
        this.#hostForRequestHostOperations(runtimeConfig, stores).continueRequest(options))
    });
    if (requestHost.waitResume !== undefined) return;

    let operation: WaitResumeOperation | undefined;
    requestHost.waitResume = (input) => {
      // Closed with admission when `dispose()` begins, as a dispatch is: the
      // gate stays pending, and the next touch after a restart resumes it.
      if (this.#disposed) {
        return Promise.resolve({
          ok: false,
          refused: "busy",
          detail: "the runtime is shutting down and is no longer resuming work"
        });
      }
      operation ??= createWaitResumeOperation({
        provider,
        stores,
        continueRequest: continueWithoutReader((options) =>
          this.#hostForRequestHostOperations(runtimeConfig, stores).continueRequest(options))
      });
      return operation(input);
    };
  }

  /**
   * The host the request-host operations dispatch through, built on first use
   * and shared between the detached start and the dispatch seam.
   *
   * Built lazily so everything it reads — the job queue's runner, the shared
   * arbiter — is resolved by the time it runs, rather than captured at a moment
   * when the job queue adapter has not been consulted yet.
   *
   * Shared rather than one per operation because a second host in this process
   * would be a second place the same questions get answered — which runner
   * is effective, whether it is external — and two answers to one question is
   * how a seam and a dispatch branch come to disagree. The arbiter is already
   * shared for exactly that reason.
   */
  #hostForRequestHostOperations(
    runtimeConfig: RuntimeConfig,
    stores: StoreRegistry
  ): InboundTransportHost {
    this.#requestHostOperationsHost ??= createInboundTransportHost({
      registry: this.#registry,
      stores,
      // Never consulted by `dispatch` — a detached or dispatched envelope
      // carries a server-derived principal — but it is what the router would
      // pass, so the host is not subtly different from the one HTTP gets.
      resolvePrincipal:
        this.#options.resolvePrincipal ?? defaultBodyUserIdPrincipalResolver,
      runtimeConfig,
      runner: this.#options.runner ?? this.#jobQueueRunner,
      // One arbiter across every host in the process — see `#arbiter`.
      arbiter: this.#arbiter
    });
    return this.#requestHostOperationsHost;
  }

  /**
   * Build the dispatch seam's operation, on first use. A dispatched child that
   * runs here is tracked for the shutdown drain, keyed on the effective
   * runner.
   */
  #buildDispatchOperation(runtimeConfig: RuntimeConfig, stores: StoreRegistry): DispatchOperation {
    const runner = this.#options.runner ?? this.#jobQueueRunner;
    const host = this.#hostForRequestHostOperations(runtimeConfig, stores);
    const runsHere = isInProcessRunner(runner);
    return createDispatchOperation({
      host,
      ...(runsHere
        ? { onDispatched: (child: DispatchedRun) => this.#trackDispatchedRun(child) }
        : {})
    });
  }

  /**
   * Hold a detached child's completion until it settles, so `dispose()` can wait
   * for it. Self-removing, so a long-lived server does not accumulate entries.
   *
   * The rejection is swallowed **on the tracking chain only** — the original
   * promise is what `dispose()` awaits, and the host has already marked it
   * handled. Without the `catch` here, the `finally` link would itself reject
   * and become the unhandled rejection this is meant to avoid.
   */
  #trackDispatchedRun(child: DispatchedRun): void {
    this.#dispatchedRuns.add(child);
    void child.finished
      .catch(() => undefined)
      .finally(() => this.#dispatchedRuns.delete(child));
  }

  // FIX-2752.
  /**
   * The schedule tick: fire what is due across every registered flow. Over the
   * network to `baseUrl` when given (each fire its own request to this
   * deployment), else through this app's own router, which it builds when no
   * one has. Bears `secretOverride` when the adapter passes one, else
   * `CRON_SECRET` when the environment sets it, as a host's cron would.
   */
  async #tick(
    baseUrl: string | undefined,
    signal: AbortSignal | undefined,
    secretOverride?: string
  ): Promise<ScheduleTickReport> {
    const runtime = await this.#runtime();
    const secret = secretOverride ?? process.env.CRON_SECRET;
    let send: (fire: ScheduleDispatch) => Promise<number>;
    if (baseUrl !== undefined) {
      send = async (fire) => {
        const { url, init } = scheduleDispatchRequest({ baseUrl, fire, secret });
        const response = await fetch(url, init);
        await response.body?.cancel();
        return response.status;
      };
    } else {
      const router = await this.#init();
      send = async (fire) => {
        const { url, path, init } = scheduleDispatchRequest({ baseUrl: "http://localhost", fire, secret });
        const response = await router.POST(new Request(url, init), { params: { path } });
        await response.body?.cancel();
        return response.status;
      };
    }
    return runScheduleTick({
      flows: runtime.registry.list(),
      resourceState: runtime.stores.resourceState,
      dispatch: send,
      ...(signal !== undefined ? { signal } : {}),
      logger: this.#deferredLogger
    });
  }

  // FIX-2752.
  /**
   * A `process-only` job-queue process's router has no runner: the router is
   * typically never served there, and its jobs arrive from the queue. When it
   * ticks schedules, a fire it claims dispatches through that router, so it is
   * given the queue's runner: a fire is enqueued as an action is on this
   * deployment, keeping the queue's retries and surviving a worker crash.
   */
  #tickRunner(runtime: FlowStateRuntime): FlowRunner | undefined {
    const jobQueue = this.#options.jobQueue;
    if (jobQueue === undefined || jobQueue.mode !== "process-only" || this.#options.scheduler === false) return undefined;
    if (!this.#registry.list().some(declaresTickedSchedules)) return undefined;
    return jobQueue.createRunner(runtime);
  }

  /**
   * Start the local cron, when it is the scheduler and a registered flow
   * declares a schedule it fires. Called once a router is built or job
   * processing starts: a process that only resolves the runtime (`fsdev run`)
   * never ticks. Called again by `register()` once a router or processing is
   * up, so a scheduled flow registered after start arms it.
   */
  #armLocalScheduler(stores: StoreRegistry): void {
    if (this.#localScheduler === undefined) return;
    this.#tickStores = stores;
    if (!this.#registry.list().some(declaresTickedSchedules)) return;
    // D2: a lease that lives in one process (memory) or can race (filesystem)
    // cannot keep a second server from ticking too. Warned, not refused: it is
    // what `fsdev dev` and tests run on.
    if (
      process.env.NODE_ENV === "production" &&
      (stores.leases instanceof InMemoryLeaseStore || stores.leases instanceof FilesystemLeaseStore)
    ) {
      warnOnce(
        "engine/local-cron-unelected-lease",
        "The local cron fires this app's schedules on in-memory or filesystem stores, whose lease can't keep a " +
          "second server from firing them too: run one server, or use SQLite or Postgres stores."
      );
    }
    if (process.env.VERCEL !== undefined && process.env.VERCEL.length > 0) {
      warnOnce(
        "engine/local-cron-on-vercel",
        "This app declares schedules and runs on Vercel, where nothing keeps the local cron running between " +
          "requests. Pass `scheduler: vercelScheduler()` (from `@flow-state-dev/vercel`) to createFlowState and export its `route` as the GET of the route one Vercel Cron entry calls."
      );
    }
    this.#localScheduler.arm(stores.leases);
  }

  async #doInit(): Promise<FlowApiRouter> {
    const runtime = await this.#runtime();
    const { registry, stores, runtimeConfig } = runtime;

    // The SECOND of the two places the sweep cadence reaches the shared config,
    // and the one that covers a caller who resolved the runtime first:
    // `getRuntime()` builds and memoizes it with `#routerRequested` still
    // false, so the stamp in `#buildRuntime` did not happen and this is the
    // only chance. When `ready()` / `getRouter()` is the entry point instead,
    // `#buildRuntime` already stamped the identical value and this is a no-op —
    // both sides resolve it from `this.#options` through `resolveStaleSweep`.
    //
    // Mutating the shared object rather than replacing it is what makes the
    // fact reach job processing at all: `jobQueue.startProcessing(runtime)` captured this
    // exact reference, and `createExecutionContext` reads the cadence per
    // request, so the next job processed sees it.
    //
    // A host that only ever calls `getRuntime()` never reaches this line and
    // keeps the named refusal (`runtime-only-liveness.test.ts`).
    if (runtimeConfig.requestHost !== undefined) {
      runtimeConfig.requestHost.staleSweepIntervalMs =
        resolveStaleSweep(this.#options).staleSweepIntervalMs;
    }

    const router = createFlowApiRouter({
      registry,
      stores,
      runtimeConfig,
      onError: this.#options.onError,
      detectInterruptedOnStartup: this.#options.detectInterruptedOnStartup,
      adapters: this.#options.adapters,
      resolvePrincipal: this.#options.resolvePrincipal,
      debugEndpointsEnabled: this.#options.debugEndpointsEnabled,
      debugAllowAnonymousLocal: this.#options.debugAllowAnonymousLocal,
      staleSweepIntervalMs: this.#options.staleSweepIntervalMs,
      staleSweepThresholdMs: this.#options.staleSweepThresholdMs,
      queuedGraceMs: this.#options.queuedGraceMs,
      runner: this.#options.runner ?? this.#jobQueueRunner ?? this.#tickRunner(runtime),
      // The same arbiter the dispatch operation uses, so one flow-level
      // concurrency policy is enforced once across the process — see `#arbiter`.
      arbiter: this.#arbiter
    });
    this.#armLocalScheduler(stores);
    this.#startKits(stores);
    return router;
  }

  /**
   * Run each kit's `onStarted` once, where the local cron arms: when the
   * router is built or a process-only worker starts processing, never on
   * `getRuntime()` alone. Not awaited; a hook that rejects is logged with its
   * kit's name and runs again on the next start.
   */
  #startKits(stores: StoreRegistry): void {
    const starts = this.#kitStarts;
    if (starts.length === 0) return;
    this.#kitStarts = [];
    const host = kitStartedHost(stores, this.#kitStop.signal);
    this.#kitStartWork = Promise.all(starts.map(({ kitName, onStarted }) =>
      Promise.resolve()
        .then(() => onStarted(host))
        .catch((err: unknown) => {
          this.#logVia("warn", `[flowstate] kit "${kitName}" failed its start-up work; the next start runs it again`, {
            error: errorText(err)
          });
        })
    )).then(() => undefined);
  }
}

/**
 * Assemble a flow-state runtime from declarative config. Returns a
 * {@link FlowState} handle whose router initializes lazily on first request.
 * Throws {@link FlowStateConfigError} synchronously for an empty `stores`
 * map or an unknown `defaultProfile`.
 */
export function createFlowState<
  TSettings extends object = FlowStateSettings
>(options: CreateFlowStateOptions<TSettings>): FlowState<TSettings> {
  return new InternalFlowState<TSettings>(options);
}

/**
 * Structural check for a {@link FlowState} handle. Deliberately structural
 * rather than `instanceof InternalFlowState`: a config file or consumer repo
 * may resolve `@flow-state-dev/engine` to a duplicated package instance
 * (workspace symlinks, double installs), so an identity check would reject a
 * valid handle built by a different copy of the class. Checks the four methods
 * that define the off-transport contract (`getRuntime`/`getRouter`) plus the
 * lifecycle pair (`ready`/`dispose`), which together separate a FlowState from
 * a raw `FlowApiRouter`.
 */
export function isFlowState(value: unknown): value is FlowState {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as FlowState).getRuntime === "function" &&
    typeof (value as FlowState).getRouter === "function" &&
    typeof (value as FlowState).ready === "function" &&
    typeof (value as FlowState).dispose === "function"
  );
}

/** {@link defaultDataRoot}, its refusal as the engine's config error. */
function fallbackDataRoot(cwd: string): string {
  try {
    return defaultDataRoot(cwd);
  } catch (error) {
    throw new FlowStateConfigError((error as Error).message);
  }
}
