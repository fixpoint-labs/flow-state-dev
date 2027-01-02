import type { ZodTypeAny } from "zod";
import type { JsonObject, JsonValue } from "../schema/common";
import type { ScopeType } from "./scope";
import type { AnchoredPath, ResourceRef, CollectionClientConfig, ResourceRunBy, StateOf } from "./resource";
import { validateRunBy } from "./resource";
import type { ResourceTemplate } from "../resource-template/resource-template";
import type { EdgeSlotConfig } from "../graph";
import type { ProjectedClient } from "../helpers/client-projection";
import type { ReactiveBindings } from "./resource-change";
import type { ResourceIndexDeclaration, ResourceIndexValue } from "./resource-index";
import { isZodObject } from "../helpers/zod-introspect";

// ---------------------------------------------------------------------------
// Config & Definition
// ---------------------------------------------------------------------------

export type EvictionPolicy = "none" | "lru" | "oldest";

/** Context provided to per-instance lifecycle hooks. */
export type CollectionHookContext = {
  /** Log a message associated with this hook invocation. */
  log: (message: string) => void;
  /** The scope type this collection belongs to (session, user, org). */
  scopeType: ScopeType;
  /**
   * The identifier of the concrete scope instance the hook fired in:
   * `userId` for `scope:"user"`, `orgId` for `scope:"org"`,
   * `sessionId` for `scope:"session"`. Lets hooks correlate collection
   * mutations back to the entity that owns them. Not where the row is
   * stored — see `cell` for that.
   */
  scopeId: string;
  /**
   * The storage cell this instance is persisted under: the exact scope key
   * the engine writes the instance at. Resolved per instance key, so when a
   * narrower overlapping collection owns the key, it is that collection's cell
   * even if a broader handle did the write. It differs from `scopeId`
   * whenever storage is partitioned below the bare identity — a flow-isolated
   * collection (`<id>:<flow>`), an owner-pinned instance's per-(org, user)
   * cell (`<user>:~org:<org>`), or an identity whose id needs escaping. Two
   * instances with the same key are the same row exactly when they share a
   * cell, so a hook mirroring rows elsewhere (a schedule index) keys on
   * `cell` + key. Opaque: store and compare it, never parse it.
   */
  cell: string;
  // FIX-1442.
  /**
   * The organization the execution that fired this hook was admitted under.
   * Server-derived, never the caller's — a hook that persists a
   * binding for later trusted use (a dynamic schedule's target organization)
   * takes it from here rather than from the state it was handed, which the
   * caller wrote.
   */
  orgId: string;
};

export type ResourceCollectionConfig<TState extends JsonObject = JsonObject> = {
  /** Glob-style pattern: `files/*`, `files/**`, or `[topic]/observations`. */
  pattern: string;
  /**
   * Make each row readable and writable only by the user it belongs to.
   * `param` names the pattern parameter that holds the owner; key it with
   * `ownerSegment(userId)`. A row is served only to the user its owner segment
   * names, and no other collection in the app reads or writes it. The pattern
   * must declare `param` exactly once and must not use `**`, and the collection
   * has no browser read.
   */
  ownerPrivate?: { param: string };
  /**
   * Make each row readable by everyone the scope serves and writable only by
   * the user it belongs to. `param` names the pattern parameter that holds the
   * owner; key it with `ownerSegment(userId)`. Every read path serves the row,
   * the browser routes included. A create, update or delete is refused unless
   * the session's user is the one the owner segment names, and no other
   * collection in the app reads or writes the rows. The pattern must declare
   * `param` exactly once and must not use `**`. Not with `ownerPrivate`, and
   * not with an `eviction` policy other than `"none"`.
   */
  ownerWrites?: { param: string };
  /**
   * Intrinsic scope this collection lives in. Required for new collections —
   * mirrors `defineResource({ scope })`.
   */
  scope: ScopeType;
  /**
   * Cross-flow sharing intent. Default `false`. Same semantics as
   * `ResourceConfig.flowIsolation`. Rejected at session scope.
   */
  flowIsolation?: boolean;
  // FIX-1068.
  /**
   * Give this session-scoped collection ONE identity across the whole session
   * lineage. Same semantics as `ResourceConfig.sharedToLineage`,
   * applied to every instance: a session and the background child sessions it
   * spawns resolve the collection against the lineage root, so they read and
   * write one instance set. Session-scope only; rejected at user/org scope.
   */
  sharedToLineage?: boolean;
  /**
   * The internal entry a write from another session starts a turn of, in the
   * session written (`ctx.resources.at({ session })`). The turn is a wake on
   * that session and entry, so writes that land before it runs fold into one
   * turn: the entry reads what changed, not one event, and settles its wake
   * (`requestHost.wakes`) as every wake's entry does. Absent, a write from
   * another session is heard on the change bus and starts no turn. A write
   * from the session itself never starts one; `reactTo` answers those.
   * Session-scope only.
   */
  wakeEntry?: string;
  stateSchema: ZodTypeAny;
  maxInstances?: number;
  eviction?: EvictionPolicy;
  // FIX-688.
  /**
   * When this collection's instances are loaded relative to a request.
   * `'eager'` (default when omitted) loads the full instance set
   * when the scope's resource registry is constructed, giving the collection
   * ref synchronous `get`/`list`/`count`. `'lazy'` defers loading: the ref's
   * read methods become async and the collection holds only a partial cache.
   * Because a lazy collection never sees its full set, it cannot support a
   * non-`'none'` eviction policy — `defineResourceCollection` throws on that
   * combination.
   */
  prefetchMode?: "eager" | "lazy";

  /** A role-tagged Markdown template applied to each instance. Accepts a parsed `ResourceTemplate` or a file path resolved at server startup — bare string from the working directory, `AnchoredPath` relative to the declaring module first. */
  contentTemplate?: ResourceTemplate | string | AnchoredPath;
  /** Path of another resource whose raw content is a template for each instance. */
  contentTemplateRef?: string;

  /** Client visibility configuration. Omit to keep the collection invisible to clients. */
  client?: CollectionClientConfig<TState>;

  /**
   * Users may be offered this collection's instances, in a list or a search an app draws. Default
   * `false`: they are internal, such as memory, an index or a log. It grants
   * nothing: `client` decides what a screen can read, `llmReadable` what a
   * model can.
   */
  userVisible?: boolean;
  /**
   * Expose this collection's instance content to the LLM via the generic content
   * tools (`readResourceContentTool`), content search (`grepResourceContent` /
   * `searchResources`), and instance state via `resourceTools()`'s
   * `readResource`, which also leaves out `secret` fields. Collection-wide — applies to every instance, the same way
   * `client` is declared once at the collection level. Default `false`: a
   * collection that doesn't opt in stays invisible to those tools.
   */
  llmReadable?: boolean;
  /**
   * Allow the LLM to overwrite instance content via `writeResourceContentTool`.
   * Collection-wide. Default `false`. Independent of `llmReadable`, matching the
   * single-resource contract (the write tool gates on `llmWritable` alone).
   */
  llmWritable?: boolean;
  /**
   * State fields that never leave the server. Every read the engine serves
   * omits them: the client snapshot, the list and get-state routes, live
   * deltas, and the debug routes, which otherwise return full state. A
   * `client.data` function sees the full state, but a secret field in what it
   * returns is dropped. Blocks on the server read them through the handle.
   * A field named here cannot also be named in `client.expose`.
   */
  secret?: ReadonlyArray<keyof TState & string>;
  /**
   * Allow blocks to mutate instance state (`patchState` / `setState` /
   * `updateState` / `upsert` patch) and instance content (`writeContent`),
   * and to overwrite or remove an existing instance (`create` with
   * `{ replace: true }`, `delete`). Collection-wide. Default `true` when
   * omitted — same as a single resource. Set `false` to refuse those writes.
   * `create` / `getOrCreate` of a key that does not exist stay open.
   */
  writable?: boolean;

  /**
   * Declare a typed-edge graph on each instance of this collection. `true` =
   * defaults; object = curated vocabulary / size cap. Attaches an `.edges` API
   * to each live instance ref backed by that instance's own state.
   * `defineResourceCollection` injects an `edges` field into the instance
   * `stateSchema` (the same way `defineResource` does for single resources), so
   * callers do not declare it themselves.
   */
  edges?: boolean | EdgeSlotConfig;

  /**
   * Number of items to inline in the snapshot's `prefetched` window for this
   * collection. Default `0` (lazy — clients fetch items via the list endpoint
   * or `useResourceCollectionList`). Items are selected in lexicographic
   * storage-key order, not by recency. Per-item `clientData` is included only
   * when `client.state.read` is also `true`; otherwise prefetched entries
   * carry just the `topic`.
   */
  prefetchWindow?: number;

  /**
   * Record which organization created each instance. When `true`, `create`
   * (and the create branch of `getOrCreate` / `upsert`) writes the organization
   * the execution was admitted under into the new instance's `orgId` field
   * when the caller's initial state names none — so the stored row carries a
   * server-derived org without the caller passing one. A create whose initial
   * state names a different `orgId` than the execution's throws; restating the
   * execution's own is accepted. On an update (every instance write, and
   * `create(..., { replace: true })` of a live instance) the stored `orgId`
   * stands: omitting it keeps it, restating it is accepted, and naming another
   * throws without writing. A row with no stored `orgId` stays without one
   * unless the update names the executing run's own; any other throws. The
   * `stateSchema` must declare `orgId`, or the parse strips it. Default `false`.
   */
  stampOrgId?: boolean;

  /** Fires when a specific instance is created (e.g., files/utils.ts). */
  onInstanceCreated?: (key: string, state: JsonObject, ctx: CollectionHookContext) => void | Promise<void>;
  /** Fires when a specific instance's state is updated. */
  onInstanceUpdated?: (
    key: string,
    state: JsonObject,
    prevState: JsonObject,
    ctx: CollectionHookContext
  ) => void | Promise<void>;
  /** Fires when a specific instance is deleted (including eviction). */
  onInstanceDeleted?: (key: string, ctx: CollectionHookContext) => void | Promise<void>;

  // FIX-751, FIX-843.
  /**
   * Bind blocks to this collection's instance mutations. Each
   * present entry names a block — bare, or `{ block, when }` with an optional
   * gate — that the server dispatcher runs when that mutation fires. The state
   * kinds (`created` / `stateUpdated` / `deleted`) get a `ResourceChange`
   * payload; `contentUpdated` (a content-body write) gets a
   * `ResourceContentChange`. Coexists with the `onInstance*` callbacks above and
   * supersedes them for the block case: prefer `reactTo` when the reaction is
   * itself a block to run, not just a side effect.
   */
  reactTo?: ReactiveBindings<TState>;

  /**
   * Fields this collection's rows can be looked up by with
   * `findBy(name, value)`. Each entry is an index function of the row's key
   * and state (version 1), or `{ version, value }`. The function must answer
   * from `key` and `state` alone. Bump `version` when it changes what it
   * returns for existing rows: the next lookup in each scope rebuilds the
   * index from the rows, as the first lookup after the index is added does.
   * Names must be non-empty and must not contain `@`.
   */
  indexes?: Record<string, ResourceIndexDeclaration<TState>>;
  // FIX-2624.
  /**
   * The flow a client's write of this user or org collection's entries runs
   * through: `"default"` (the framework's default write flow) or `{ flow }`.
   * Omit it and a client can't write an entry. User or org scope only, not
   * with `flowIsolation: true`, and with `client.state.read: true`, since a
   * client writes an entry at the version it read. With `"default"`, no
   * computed `client.data`, no `writable: false` and no eviction.
   */
  runBy?: ResourceRunBy;
  /**
   * The default write flow's rule for one entry, run after the schema and
   * owner checks; `false` refuses the write. Requires `runBy: "default"`.
   * Required for an org collection on the default write flow: without it
   * every member of the org could write every entry. Declare
   * `canWrite: () => true` when that is what you want.
   */
  canWrite?: CollectionCanWrite<TState>;
};

// FIX-2624.
/**
 * What {@link ResourceCollectionConfig.canWrite} decides on: the entry's
 * storage key, its stored state (none on a create), the state the write would
 * store (none on a delete), and who asks, from the verified sign-in.
 */
export type CollectionWriteCheck<TState extends JsonObject = JsonObject> = {
  key: string;
  prev: Readonly<TState> | undefined;
  next: Readonly<TState> | undefined;
  userId: string;
  orgId: string;
};

/** The default write flow's rule for one collection entry: `true` admits the write. */
export type CollectionCanWrite<TState extends JsonObject = JsonObject> = (
  check: CollectionWriteCheck<TState>
) => boolean | Promise<boolean>;

type AsStateObject<T> = T extends JsonObject ? T : JsonObject;

// FIX-741; FIX-700.
/**
 * Branded type returned by `defineResourceCollection()`.
 * Carries phantom `StateType` for downstream type inference, and `ClientType`
 * — the projected client-data shape derived from the `client` config
 * (`expose`/`exclude`/`data`/identity). `ClientType` is a pure type-level brand;
 * the runtime `clientData` payload stays `JsonValue`. Extract it with
 * `ClientDataOf<typeof collection>`. The `prefetchMode` config field still exists
 * (it controls server-side loading behaviour), but it no longer affects the
 * ref's read-method signatures — both eager and lazy collections expose the same
 * async `ResourceCollectionRef` interface.
 */
export type DefinedResourceCollection<
  TState extends JsonObject = JsonObject,
  TClient = JsonValue,
> =
  ResourceCollectionConfig & {
    readonly __brand: "ResourceCollection";
    /**
     * @internal The hook blocks this collection carries: every flow that
     * declares it places them (the flow's walk finds them here), each with no
     * placing block, so only a kit's fills reach them. The package that
     * defines the collection raises them where its writes run
     * (`raiseCarriedHook`). A task ledger's delivery points.
     */
    readonly __hookBlocks?: readonly import("./block").BlockDefinition<any, any>[];
    StateType: TState;
    ClientType: TClient;
  };

// ---------------------------------------------------------------------------
// Runtime Ref
// ---------------------------------------------------------------------------

// FIX-700.
/**
 * Runtime ref for accessing a collection's dynamic resource instances.
 *
 * All read methods (`get`/`getOptional`/`list`/`count`) are async regardless
 * of `prefetchMode` — the server implementation resolves immediately for eager
 * collections and performs a load for lazy ones, but callers always `await`.
 * Mutation methods (`create`/`getOrCreate`/`upsert`/`delete`) were
 * already async and are unchanged.
 *
 * `ResourceRef.state` is a synchronous getter on the ref itself — do NOT await it.
 */
export interface ResourceCollectionRef<TState extends JsonObject = JsonObject, TScope extends ScopeType = ScopeType> {
  /** The collection's declared pattern. */
  pattern: string;
  /** Scope this collection is registered in: its declaration's, when the declaration names one literally. */
  scope: TScope;

  /** Get an existing instance. Rejects if not found. */
  get(key: string | Record<string, string>): Promise<ResourceRef<TState>>;

  /** Get an existing instance, or `undefined` if not found. */
  getOptional(key: string | Record<string, string>): Promise<ResourceRef<TState> | undefined>;

  /**
   * Create a new instance.
   *
   * Default behavior: throws if already exists, or if creating would exceed
   * `maxInstances` (subject to the configured `eviction` policy).
   *
   * With `{ replace: true }`: overwrites the instance if it exists
   * (`setState` semantics — Zod `.default(null)` fills nullable fields the
   * caller doesn't supply); creates it if missing. Use for setup/reset
   * paths that want a known initial state regardless of whether the
   * instance was present before. On a `writable: false` collection,
   * replacing an existing instance throws the same read-only error as
   * `setState`; a missing key still creates.
   */
  create(
    key: string | Record<string, string>,
    initial?: Partial<TState>,
    options?: { replace?: boolean }
  ): Promise<ResourceRef<TState>>;

  /** Get or create — returns existing if present, creates if not. */
  getOrCreate(
    key: string | Record<string, string>,
    initial?: Partial<TState>
  ): Promise<ResourceRef<TState>>;

  /**
   * Upsert — patch the existing instance with `update` if it exists,
   * otherwise create with `{ ...createOnly, ...update }` (the create-only
   * extras provide the fields you only need to supply at creation time
   * — `update` wins on overlapping keys).
   *
   * Fires `onInstanceUpdated` on the patch branch, `onInstanceCreated`
   * on the create branch. The create branch honors `maxInstances` +
   * `eviction` like `create()`.
   *
   * Use for incremental-update paths that need to handle the
   * first-touch case in a single call.
   */
  upsert(
    key: string | Record<string, string>,
    update: Partial<TState>,
    createOnly?: Partial<TState>
  ): Promise<ResourceRef<TState>>;

  /** List all instances, optionally filtered by prefix. */
  list(prefix?: string): Promise<ResourceRef<TState>[]>;

  /**
   * The instances whose declared index `index` has `value`, in key order.
   * Reads the same rows `list()` does and passes the same owner fence. On a
   * store that keeps index entries (SQLite, Postgres) it reads the index, plus
   * one row read per hit; elsewhere it scans the collection. Every hit is
   * checked against its row, so a row whose value changed is never returned.
   * Equality only. Throws when the collection declares no index named
   * `index`.
   */
  findBy(index: string, value: ResourceIndexValue): Promise<ResourceRef<TState>[]>;

  /**
   * One page of {@link findBy}: at most `page.limit` instances, in key order
   * (`order: "desc"` from the last key back), past `page.after`. `next` is set
   * while more may remain: pass it back as `after`. A page can be short, even
   * empty, while `next` is set (a hit whose row changed is dropped). On a
   * store that keeps index entries a page reads only its own rows; elsewhere
   * it scans the collection, as `findBy` does.
   */
  findPage(index: string, value: ResourceIndexValue, page: ResourceFindPage): Promise<ResourceFoundPage<TState>>;

  /**
   * Delete an instance. No-op if the instance does not exist.
   * Throws the same read-only error as `setState` when the collection
   * is `writable: false`.
   */
  delete(key: string | Record<string, string>): Promise<void>;

  /** Current instance count. */
  count(): Promise<number>;

  /** The collection's config. */
  config: Readonly<ResourceCollectionConfig>;
}

/** What {@link ResourceCollectionRef.findPage} reads: how many, from where, which way. */
export type ResourceFindPage = {
  /** The most instances to answer. */
  limit: number;
  /** A previous page's `next`: this page starts past it. */
  after?: string;
  /** Key order. Default `"asc"`. */
  order?: "asc" | "desc";
};

/** One page of {@link ResourceCollectionRef.findPage}. */
export type ResourceFoundPage<TState extends JsonObject = JsonObject> = {
  readonly entries: ResourceRef<TState>[];
  /** The cursor for the next page, while more may remain. */
  readonly next?: string;
};

// ---------------------------------------------------------------------------
// defineResourceCollection()
// ---------------------------------------------------------------------------

import { extractPatternParams, validatePattern } from "./collection-patterns";
import { validateClientProjection } from "../helpers/client-projection";
import { validateReactTo } from "./resource-change";
import { validateIndexDeclarations } from "./resource-index";
import { edgeListSchema } from "../graph";

export function defineResourceCollection<
  const TStateSchema extends ZodTypeAny,
  const TConfig extends ResourceCollectionConfig<AsStateObject<TStateSchema["_output"]>> & { stateSchema: TStateSchema }
>(
  config: TConfig
): TConfig & DefinedResourceCollection<
  AsStateObject<StateOf<TConfig>>,
  ProjectedClient<AsStateObject<StateOf<TConfig>>, TConfig["client"]>
> {
  validatePattern(config.pattern);
  if (config.ownerPrivate !== undefined && config.ownerWrites !== undefined) {
    throw new Error(`Collection "${config.pattern}" declares both ownerPrivate and ownerWrites; choose one.`);
  }
  if (config.ownerPrivate !== undefined) assertOwnerPrivateShape(config);
  if (config.ownerWrites !== undefined) {
    const named = `Owner-writes collection "${config.pattern}"`;
    assertOwnerKeyShape(config.pattern, config.ownerWrites.param, named);
    // Every user's create sees every owner's rows, so its eviction would pick
    // a row its caller may not delete.
    if (config.eviction !== undefined && config.eviction !== "none") {
      throw new Error(`${named} must not evict: an eviction would delete another user's resource.`);
    }
  }

  if (config.contentTemplate !== undefined && config.contentTemplateRef !== undefined) {
    throw new Error(
      "defineResourceCollection() accepts at most one template source: contentTemplate or contentTemplateRef, not both"
    );
  }

  if (config.scope !== "session" && config.scope !== "user" && config.scope !== "org") {
    throw new Error(
      `defineResourceCollection() requires an explicit scope of "session", "user", or "org" (got ${JSON.stringify(config.scope)})`
    );
  }

  if (config.flowIsolation === true && config.scope === "session") {
    throw new Error(
      `defineResourceCollection() rejects flowIsolation:true on session-scoped collections — sessions are intrinsically flow-bound`
    );
  }

  if (config.sharedToLineage === true && config.scope !== "session") {
    throw new Error(
      `defineResourceCollection() rejects sharedToLineage:true on ${config.scope}-scoped collections — ` +
        `${config.scope} scope already spans every session in a lineage`
    );
  }

  if (config.wakeEntry !== undefined && (config.scope !== "session" || typeof config.wakeEntry !== "string" || config.wakeEntry.length === 0)) {
    throw new Error(
      `defineResourceCollection() takes wakeEntry only on a session-scoped collection, as the name of an internal entry (got ${JSON.stringify(config.wakeEntry)} at ${config.scope} scope)`
    );
  }

  if (config.maxInstances !== undefined && config.maxInstances < 1) {
    throw new Error("defineResourceCollection() maxInstances must be >= 1");
  }

  if (config.eviction !== undefined && config.eviction !== "none" && config.maxInstances === undefined) {
    throw new Error("defineResourceCollection() eviction requires maxInstances");
  }

  if (
    config.prefetchMode === "lazy" &&
    config.eviction !== undefined &&
    config.eviction !== "none"
  ) {
    throw new Error(
      `defineResourceCollection() does not support prefetchMode: 'lazy' with eviction '${config.eviction}' — lazy collections only hold a partial cache, so eviction cannot see the full set. Use eviction: 'none' with lazy.`
    );
  }

  if (config.prefetchWindow !== undefined) {
    if (!Number.isInteger(config.prefetchWindow) || config.prefetchWindow < 0) {
      throw new Error(
        `defineResourceCollection() prefetchWindow must be a non-negative integer (got ${JSON.stringify(config.prefetchWindow)})`
      );
    }
    if (config.prefetchWindow > 100) {
      // eslint-disable-next-line no-console
      console.warn(
        `defineResourceCollection(): prefetchWindow=${config.prefetchWindow} is large; prefetched items inflate every snapshot. Consider lazy reads via the list endpoint instead.`
      );
    }
  }

  validateClientProjection({
    definer: "defineResourceCollection()",
    ref: config.pattern,
    kind: "collection",
    stateSchema: config.stateSchema,
    client: config.client as Parameters<typeof validateClientProjection>[0]["client"],
    secret: config.secret
  });

  validateReactTo("defineResourceCollection()", config.reactTo);
  validateCollectionRunBy(config);
  validateIndexDeclarations(config.pattern, config.indexes);

  if (
    config.stampOrgId === true &&
    isZodObject(config.stateSchema) &&
    !("orgId" in config.stateSchema.shape)
  ) {
    throw new Error(
      `defineResourceCollection() stampOrgId on "${config.pattern}" requires the stateSchema to declare orgId — otherwise the stamp is stripped on write`
    );
  }

  // Edge slot injection (FIX-745): when a collection declares `edges`, extend
  // each instance's state schema with an `edges: Edge[]` field — the same way
  // `defineResource` does for single resources. Without this, Zod strips edge
  // writes on persist (the field isn't in the schema), silently discarding
  // them. Collections have no config-level `default`; the per-instance default
  // comes from parsing the schema, so the `.default([])` on the injected field
  // is enough to seed `edges: []` on every new instance.
  let stateSchema = config.stateSchema as ZodTypeAny;
  if (config.edges) {
    if (!isZodObject(stateSchema)) {
      throw new Error(
        `defineResourceCollection() with edges requires an object stateSchema (got ${stateSchema.constructor.name})`
      );
    }
    if (!("edges" in stateSchema.shape)) {
      stateSchema = stateSchema.extend({ edges: edgeListSchema.default([]) });
    }
  }

  return Object.assign({}, config, {
    stateSchema,
    __brand: "ResourceCollection" as const,
  }) as unknown as TConfig & DefinedResourceCollection<
    AsStateObject<StateOf<TConfig>>,
    ProjectedClient<AsStateObject<StateOf<TConfig>>, TConfig["client"]>
  >;
}

// FIX-2624.
/**
 * The definition errors of `runBy` and `canWrite` on a collection: the single
 * resource's (the org rule among them), then what entries add. A client reads
 * an entry before it writes one, so the entries must be client-readable; and
 * the default write flow never evicts, since an eviction would delete an entry
 * the writer never named (`writable: false` is refused with the single
 * resource's errors).
 */
function validateCollectionRunBy(config: ResourceCollectionConfig & { client?: { state?: { read?: boolean } } }): void {
  validateRunBy("defineResourceCollection()", config);
  if (config.runBy === undefined) return;
  const named = `defineResourceCollection() collection "${config.pattern}"`;
  if (config.client?.state?.read !== true) {
    throw new Error(
      `${named} sets runBy without client: { state: { read: true } }: a client writes an entry at the version it read, ` +
        `so it must be able to read entries.`
    );
  }
  if (config.runBy !== "default") return;
  if (config.eviction !== undefined && config.eviction !== "none") {
    throw new Error(
      `${named} sets runBy: "default" with eviction "${config.eviction}": a client's create would evict an entry it never named.`
    );
  }
}

/**
 * The shape an owner-private declaration needs, checked when it is defined.
 *
 * The owner has to sit at one known segment, so the pattern names the
 * parameter exactly once, as a whole segment, and has no `**`. No browser read
 * of state or content: those routes would serve rows to every member of the
 * scope. Engine enforces who reads which row; this only refuses a declaration
 * that could not be enforced.
 */
function assertOwnerPrivateShape(
  config: Pick<ResourceCollectionConfig, "pattern" | "ownerPrivate"> & {
    client?: { state?: { read?: boolean }; content?: { read?: boolean; prefetch?: boolean } };
  }
): void {
  const { pattern, client } = config;
  const named = `Owner-private collection "${pattern}"`;
  if (
    client?.state?.read === true ||
    client?.content?.read === true ||
    client?.content?.prefetch === true
  ) {
    throw new Error(`${named} must not enable a browser read.`);
  }
  assertOwnerKeyShape(pattern, config.ownerPrivate?.param, named);
}

/**
 * The key shape both owner modes (`ownerPrivate`, `ownerWrites`) need: the
 * owner sits at one known segment, so the pattern names the parameter exactly
 * once, as a whole segment, and has no `**`. `named` opens each refusal.
 */
function assertOwnerKeyShape(pattern: string, param: unknown, named: string): void {
  const segments = pattern.split("/");
  if (
    typeof param !== "string" ||
    extractPatternParams(pattern).filter((name) => name === param).length !== 1 ||
    !segments.includes(`[${param}]`)
  ) {
    throw new Error(`${named} must declare parameter "${String(param)}" exactly once.`);
  }
  if (segments.includes("**")) {
    throw new Error(`${named} must not use "**": its owner sits at one segment.`);
  }
}

// ---------------------------------------------------------------------------
// Type guards
// ---------------------------------------------------------------------------

export function isDefinedResourceCollection(
  value: unknown
): value is DefinedResourceCollection {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as DefinedResourceCollection).__brand === "ResourceCollection"
  );
}

