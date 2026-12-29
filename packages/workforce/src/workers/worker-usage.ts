// FIX-2145.
/**
 * `worker-usage/**` — what each worker spent of a user's subscriptions and
 * keys, by UTC day, and the one query everything reads it through.
 *
 * Every request a worker's session runs hands its spend to a request-end hook
 * {@link workerSpendHook} builds, which `installation.session()` puts on every
 * worker flow: its model calls by model, and each harness run a harness
 * reported through `reportHarnessSpend`. {@link recordWorkerSpend} adds it to
 * the user's record for that worker and day, and the roster flow's
 * `workerUsage` view ({@link defineWorkerUsageView}) reads a period of
 * records back, one row per worker and one per account, with no session.
 *
 * A request no worker's session ran (a helper's, a plugin's flow's) is counted
 * in a record of its own, with `worker` empty: {@link countingSpend} puts the
 * hook on every flow the app's kits serve. Its spend is in the accounts' rows
 * and in no worker's.
 *
 * ## One writer, one reader
 *
 * - **Per user.** The collection is `user`-scoped, so a reader sees only the
 *   spend of requests they made. The view takes no user argument.
 * - **Writes add, atomically.** Two requests ending at once for one worker and
 *   day both land. A failed write is logged and never fails the request.
 * - **A dollar figure only where one was billed.** A source's `costUsd` sums
 *   only the costs a harness reported on an `api-key` run. Everything else
 *   carries tokens, and `costUsd: null`, which a reader shows as not reported.
 * - **A run that reported nothing is counted, not zeroed.** It adds one to
 *   `runs` and to `unreported`, and no tokens.
 * - **Kept, never deleted.** A worker gone from the roster keeps its records
 *   and is read back marked `gone`.
 *
 * ## The record
 *
 * Key `<YYYY-MM-DD>/<worker>`, so a period is read as one prefix per day and
 * touches at most days × workers records. One entry per source: a model id
 * (`kind: "model"`, `runs` counts request endings that called it: a
 * request that suspends and resumes counts once per ending) or a harness name
 * with its billing (`kind: "harness"`, `runs` counts runs), split by the
 * account it was paid from: `provider` and the last four characters of the key.
 */
import { defineMixin, defineResourceCollection, defineView, handler, type ViewDefinition } from "@flow-state-dev/core";
import { updateStateWith, errorText } from "@flow-state-dev/core/helpers";
import { addRequestSpendSource, requestSpendByAccount, SESSION_REQUEST_END_HOOK, type RequestSpendAccountSource } from "@flow-state-dev/core/internal";
import type { BlockContext, BlockDefinition, FlowInstance } from "@flow-state-dev/core/types";
import type { RequestEndHook, RequestSpend, SessionRequestEndHook } from "@flow-state-dev/core/internal";
import { taskSpendSourceSchema } from "@flow-state-dev/orchestration/tasks";
import { z } from "zod";
import { WORKER_ID_STATE_KEY } from "./keys";
import type { WorkerInstallation, WorkerTurnContext } from "./installation";

/** Accessor key and storage prefix for the usage records. */
export const WORKER_USAGE_RESOURCE = "worker-usage" as const;

/** The longest period the query reads, in days. */
export const WORKER_USAGE_MAX_DAYS = 90;

/** The period the query reads when none is asked for, in days. */
export const WORKER_USAGE_DEFAULT_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

/** One source's spend, as a record and a query row carry it: the shape a task's spend counts by. */
export type WorkerSourceSpend = z.infer<typeof taskSpendSourceSchema>;

// FIX-3430.
/** One source's spend on one account, as a record stores it. A record made before accounts were kept has `null` for both. */
const accountSpendSchema = taskSpendSourceSchema.extend({
  /** Who served a model's calls: its maker, or a gateway. `null` when not known, and for a harness, which `source` names. */
  provider: z.string().nullable().default(null),
  /** The last four characters of the key used, or `null` when none is known. */
  key: z.string().nullable().default(null)
});

// BP-023.
/** One worker's record for one UTC day, or, with `worker` empty, that of the requests no worker's session ran. Every field defaults. */
export const workerUsageStateSchema = z.object({
  worker: z.string().default(""),
  day: z.string().default(""),
  sources: z.array(accountSpendSchema).default([])
});

export type WorkerUsageState = z.infer<typeof workerUsageStateSchema>;

/**
 * The collection, which every worker flow installs through
 * `installation.resources`. `llmWritable: false`: {@link recordWorkerSpend} is
 * its only writer. Not client-readable: the query is the read path.
 */
export const workerUsageCollection = defineResourceCollection({
  pattern: `${WORKER_USAGE_RESOURCE}/**`,
  // A user's own requests, at the request's principal (D1).
  scope: "user",
  // BP-027: a user-scoped collection defaults to shared across flows.
  flowIsolation: false,
  // Never loaded on a run that doesn't read it.
  prefetchMode: "lazy",
  stateSchema: workerUsageStateSchema,
  llmWritable: false
});

/** The collection, installed on the query action. */
const workerUsageMixin = defineMixin({
  name: "workforce:worker-usage",
  resources: { [WORKER_USAGE_RESOURCE]: workerUsageCollection }
});

/** One worker's usage for a period, as the `workerUsage` view answers it. */
export type WorkerUsageView = z.infer<typeof workerUsageViewSchema>;

/** The UTC day `at` falls on, as `YYYY-MM-DD`. */
function dayOf(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

/** The key segment of what no worker spent. An encoded worker id never holds an `@`. */
const NO_WORKER = "@none";

/** The record key for one worker and day. A worker id is one key segment. */
function keyOf(day: string, worker: string): string {
  return `${day}/${worker === "" ? NO_WORKER : encodeURIComponent(worker)}`;
}

/** Add one source on one account into a record's sources, matched on the account too. */
function addAccountSpend(sources: readonly RequestSpendAccountSource[], add: RequestSpendAccountSource): RequestSpendAccountSource[] {
  const onAccount = (s: RequestSpendAccountSource) => s.provider === add.provider && s.key === add.key;
  const [added] = addRequestSpendSource(sources.filter((s) => onAccount(s) && sameSource(s, add)), add);
  const at = sources.findIndex((s) => onAccount(s) && sameSource(s, add));
  const merged = { ...added!, provider: add.provider, key: add.key };
  return at < 0 ? [...sources, merged] : sources.map((s, i) => (i === at ? merged : s));
}

const sameSource = (a: RequestSpendAccountSource, b: RequestSpendAccountSource) => a.source === b.source && a.kind === b.kind && a.billing === b.billing;

/** The slice of a record ref this module uses. Structural. */
interface UsageRef {
  path: string;
  state: unknown;
  updateState(updater: (current: Record<string, unknown>) => Record<string, unknown>): Promise<void>;
}

/** The slice of the collection this module uses. Structural. */
interface UsageCollectionRef {
  getOptional(key: string): Promise<UsageRef | undefined>;
  upsert(key: string, update: Record<string, unknown>, createOnly?: Record<string, unknown>): Promise<unknown>;
  list(prefix?: string): Promise<UsageRef[]>;
}

/** The collection on `ctx`, or `undefined` when the flow doesn't install it. */
function collectionOn(ctx: { readonly resources?: unknown }): UsageCollectionRef | undefined {
  const ref = (ctx.resources as Record<string, unknown> | undefined)?.[WORKER_USAGE_RESOURCE];
  return ref !== undefined && typeof (ref as UsageCollectionRef).upsert === "function" ? (ref as UsageCollectionRef) : undefined;
}

/** A missing collection, named for the developer who has to install it. */
function missingCollection(): Error {
  return new Error(
    `[workforce] the "${WORKER_USAGE_RESOURCE}" collection is not registered on this flow; ` +
      "spread `installation.resources` into the worker flow's `resources`."
  );
}

/**
 * Add what one request spent to `worker`'s record for the UTC day `at` falls
 * on, each source by the account it was paid from. `worker` is empty for a
 * request no worker's session ran. The only writer of `worker-usage/**`. Atomic: concurrent writes for one
 * record both land. Writes nothing when the request spent nothing.
 */
export async function recordWorkerSpend(
  ctx: { readonly resources?: unknown },
  worker: string,
  spend: RequestSpend,
  at: number = Date.now()
): Promise<void> {
  const added = requestSpendByAccount(spend);
  if (added.length === 0) return;
  const collection = collectionOn(ctx);
  if (collection === undefined) throw missingCollection();
  const day = dayOf(at);
  const key = keyOf(day, worker);
  await collection.upsert(key, {}, { worker, day });
  const ref = await collection.getOptional(key);
  if (ref === undefined) throw new Error(`[workforce] the usage record "${key}" was not created`);
  await updateStateWith<Record<string, unknown>, void>(ref, (current) => {
    const stored = workerUsageStateSchema.parse(current ?? {});
    const sources = added.reduce(addAccountSpend, stored.sources);
    return { state: { ...current, worker, day, sources }, result: undefined };
  });
}

/**
 * The request-end hook a worker flow's session installs: when a request
 * ends, its spend is added to the record of the worker its session names, or
 * to the record of no worker when it names none. A failed write is logged
 * and never fails the request. A flow without the collection fails loudly
 * in development and warns in production.
 */
export const workerSpendHook: SessionRequestEndHook = (ctx) => {
  const hook: RequestEndHook = async (ending) => {
    const named = ctx.session?.state?.[WORKER_ID_STATE_KEY];
    const worker = typeof named === "string" ? named : "";
    if (collectionOn(ctx) === undefined && requestSpendByAccount(ending.spend).length > 0) {
      // Only a worker's flow must install it: the rest get it from the kit (`countingSpend`).
      if (worker === "") return;
      if (process.env.NODE_ENV !== "production") return { fail: missingCollection() };
      console.warn(missingCollection().message);
      return;
    }
    try {
      await recordWorkerSpend(ctx, worker, ending.spend);
    } catch (error) {
      console.warn(`[workforce] could not record ${worker === "" ? "a request" : `worker "${worker}"`}'s usage: ${errorText(error)}`);
    }
  };
  return hook;
};

/**
 * `flow`, counting what each of its requests spends: the hook and the
 * collection are added, so a plugin's model calls count too. A flow whose
 * session already holds a request-end hook (every flow built on the
 * installation's) is returned as it is, and so is one that runs for no user:
 * there is no one to count for.
 */
export function countingSpend(flow: FlowInstance<any, any>): FlowInstance<any, any> {
  if (flow.requireUser === false || flow.session?.[SESSION_REQUEST_END_HOOK] !== undefined) return flow;
  return {
    ...flow,
    session: { ...flow.session, [SESSION_REQUEST_END_HOOK]: workerSpendHook },
    resources: { ...flow.resources, [WORKER_USAGE_RESOURCE]: workerUsageCollection }
  };
}

/**
 * Read `days` UTC days of the caller's records, ending today: one row per
 * worker, marked `gone` when it is not in `onRoster`, and one row per account
 * across every record, those no worker spent included.
 */
export async function readWorkerUsage(
  ctx: { readonly resources?: unknown },
  days: number,
  onRoster: ReadonlySet<string>,
  now: number = Date.now()
): Promise<{ workers: WorkerUsageView[]; accounts: AccountUsage[] }> {
  const collection = collectionOn(ctx);
  if (collection === undefined) throw missingCollection();
  const byWorker = new Map<string, readonly WorkerSourceSpend[]>();
  const byAccount = new Map<string, AccountUsage>();
  const listed = await Promise.all(
    Array.from({ length: days }, (_, back) => collection.list(`${dayOf(now - back * DAY_MS)}/`))
  );
  for (const refs of listed) {
    for (const ref of refs) {
      const state = workerUsageStateSchema.parse(ref.state ?? {});
      for (const source of state.sources) {
        const harness = source.kind === "harness" ? source.source : null;
        const at = JSON.stringify([source.provider, harness, source.key, source.billing]);
        const was = byAccount.get(at) ?? { provider: source.provider, harness, key: source.key, billing: source.billing, tokens: { input: 0, output: 0 }, unreported: 0 };
        byAccount.set(at, {
          ...was,
          tokens: { input: was.tokens.input + source.inputTokens, output: was.tokens.output + source.outputTokens },
          unreported: was.unreported + source.unreported
        });
      }
      if (state.worker === "") continue;
      const sources = state.sources.map(({ provider: _provider, key: _key, ...source }) => source);
      byWorker.set(state.worker, sources.reduce(addRequestSpendSource, byWorker.get(state.worker) ?? []));
    }
  }
  const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const workers = [...byWorker.entries()]
    .sort(([a], [b]) => order(a, b))
    .map(([worker, sources]) => {
      const bySource = [...sources].sort((a, b) => order(a.source, b.source) || order(a.billing ?? "", b.billing ?? ""));
      const costs = bySource.filter((s) => s.costUsd !== null);
      return {
        worker,
        gone: !onRoster.has(worker),
        tokens: {
          input: bySource.reduce((sum, s) => sum + s.inputTokens, 0),
          output: bySource.reduce((sum, s) => sum + s.outputTokens, 0)
        },
        costUsd: costs.length === 0 ? null : costs.reduce((sum, s) => sum + s.costUsd!, 0),
        bySource
      };
    });
  const accounts = [...byAccount.values()].sort(
    (a, b) =>
      order(a.harness ?? "", b.harness ?? "") || order(a.provider ?? "", b.provider ?? "") || order(a.key ?? "", b.key ?? "") || order(a.billing ?? "", b.billing ?? "")
  );
  return { workers, accounts };
}

const workerUsageViewSchema = z.object({
  /** The worker's id. */
  worker: z.string(),
  /** `true` when the worker is no longer on the reader's roster. */
  gone: z.boolean(),
  /** Tokens across every source. */
  tokens: z.object({ input: z.number(), output: z.number() }),
  /** Billed cost across every source, or `null` when no source reported one. */
  costUsd: z.number().nullable(),
  /** Each source's spend, ordered by source, then billing. */
  bySource: z.array(taskSpendSourceSchema)
});

// FIX-3430.
const accountUsageSchema = z.object({
  /** Who served the model calls: a maker on your own key (`anthropic`), or a gateway (`vercel`, `openrouter`). `null` when not known, and for a harness. */
  provider: z.string().nullable(),
  /** The coding harness that ran, or `null` for model calls. */
  harness: z.string().nullable(),
  /** The last four characters of the key used, or `null` when none is known: a harness on a sign-in, or a call that named no account. */
  key: z.string().nullable(),
  /** How a harness's runs were paid for, or `null` for model calls and when the harness can't tell. */
  billing: accountSpendSchema.shape.billing.removeDefault(),
  /** Tokens across every model and run. */
  tokens: z.object({ input: z.number(), output: z.number() }),
  /** Harness runs that reported no tokens. */
  unreported: z.number()
});

/** What one account was used for over a period, across every worker and what none of them ran. */
export type AccountUsage = z.infer<typeof accountUsageSchema>;

const workerUsageInputSchema = z.object({ days: z.number().int().min(1).max(WORKER_USAGE_MAX_DAYS).default(WORKER_USAGE_DEFAULT_DAYS) });
const workerUsageOutputSchema = z.object({ workers: z.array(workerUsageViewSchema), accounts: z.array(accountUsageSchema) });

/** The worker usage view, as {@link defineWorkerUsageView} builds it. Import as a type in client code. */
export type WorkerUsageViewDefinition = ViewDefinition<
  BlockDefinition<typeof workerUsageInputSchema, typeof workerUsageOutputSchema>,
  "user"
>;

// FIX-2624.
/**
 * The `workerUsage` view, which the roster flow serves at user scope with no
 * session (`workerUsageView` is the client's handle).
 *
 * Input `{ days?: number }`, 1 to {@link WORKER_USAGE_MAX_DAYS}, default
 * {@link WORKER_USAGE_DEFAULT_DAYS}: today and the days before it, in UTC.
 * Answers `{ workers, accounts }`: `workers`, one {@link WorkerUsageView} per worker that spent in
 * the period, ordered by id, and `accounts`, one {@link AccountUsage} per
 * provider and key, and per harness. A pure read of the caller's own records; zero-model.
 */
export function defineWorkerUsageView(installation: WorkerInstallation): WorkerUsageViewDefinition {
  return defineView({
    scope: "user",
    description:
      "How many tokens each of your workers used, by model and coding harness, and each account's, by provider and key, over the last `days` UTC days " +
      `(default ${WORKER_USAGE_DEFAULT_DAYS}). A cost appears only where a harness reported one on an API key.`,
    block: handler({
      name: "worker-usage",
      inputSchema: workerUsageInputSchema,
      outputSchema: workerUsageOutputSchema,
      uses: [workerUsageMixin],
      resources: { ...installation.resources },
      execute: async (input, ctx: BlockContext) => {
        const onRoster = new Set((await installation.roster(ctx as unknown as WorkerTurnContext)).map((w) => w.id));
        return readWorkerUsage(ctx, input.days, onRoster);
      }
    })
  }) as WorkerUsageViewDefinition;
}
