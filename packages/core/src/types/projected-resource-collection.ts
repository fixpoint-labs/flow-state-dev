// FIX-858.
/**
 * Projected resource collections.
 *
 * A read-only collection whose instances are resolved from an app-owned store
 * (a SQL table, an HTTP API) instead of the framework's `ResourceStateStore`.
 * It shares the collection runtime core — `ResourceCollectionRef` addressing,
 * agent tools, client projection, template-rendered content, `reactTo` — but is
 * **read-only and lazy by construction**: the caveats are typed into the config
 * (the fields that would be invalid simply don't exist), not policed with
 * build-time guards.
 *
 * `defineProjectedResourceCollection` returns a {@link DefinedResourceCollection}
 * branded `projected: true`, so the existing flow-merge / addressing / tool /
 * projection machinery treats it as a collection, while the resource-inference
 * conditionals resolve it to the read-only {@link ProjectedResourceCollectionRef}
 * (no mutators) rather than the mutable `ResourceCollectionRef`.
 *
 * Scope this slice (PR1): the definer, its types, and read projection through
 * `read`. `search` / `list` pushdown and the change-signal helper land in later
 * PRs; the config declares `read` / `search` as required members now so the
 * backing contract is stable.
 */

import type { ZodTypeAny } from "zod";
import { z } from "zod";
import type { JsonObject, JsonValue } from "../schema/common";
import type { ResourceScope } from "./resource";
import type { AnchoredPath, CollectionClientConfig } from "./resource";
import type { ResourceTemplate } from "../resource-template/resource-template";
import type { DefinedResourceCollection } from "./resource-collection";
import { isParameterizedPattern, resolveCollectionKey, validatePattern } from "./collection-patterns";
import { validateClientProjection } from "../helpers/client-projection";
import type { ProjectedClient } from "../helpers/client-projection";
import { validateReactTo, type ReactiveBinding } from "./resource-change";

// ---------------------------------------------------------------------------
// Query / hit / result shapes
// ---------------------------------------------------------------------------

// FIX-833 / FIX-142.
/**
 * Minimal portable query pushed down to a projected collection's `search`. The
 * app engine runs it (never enumerate-in-memory). Deliberately closed this
 * slice; a richer filter AST and semantic search extend this type
 * later.
 */
export type ResourceQuery = {
  /** Free-text relevance (lexical now; semantic later). Maps to `searchResources`' query. */
  search?: string;
  /** Path-boundary prefix — same semantics as the store-backed search tools. */
  prefix?: string;
  /** Equality map — the only structured predicate this slice. */
  filter?: Record<string, JsonValue>;
  /** Page size hint. */
  limit?: number;
  /** Opaque pagination cursor, echoed back by the app from a prior page. */
  cursor?: string;
};

// Tenet 3; FIX-142 / FIX-833.
/**
 * One hit returned by a projected collection's `search`. `key` is the within-scope
 * row key/path — the framework normalizes it through the collection pattern
 * (`resolveCollectionKey`) to the canonical storage path before building URIs or
 * emitting change events.
 *
 * Ranking is the hook's RETURN ORDER (the framework preserves it); the snippet is
 * derived framework-side from rendered content. App-supplied `score` / `snippet`
 * overrides are deferred until a consumer needs them — they land with
 * semantic-search ranking, where an app score is no longer
 * redundant with hook order. Re-add the two optional fields here + prefer them in
 * `searchProjectedRecords` when that consumer arrives.
 */
export type ProjectedRecordHit<TState extends JsonObject = JsonObject> = {
  /** Within-scope key/path; normalized through the pattern → instance path/uri. */
  key: string;
  /** The record state (validated through `stateSchema` before any consumer sees it). */
  state: TState;
};

/** A page of hits plus the app's opaque cursor for the next page. */
export type ResourceSearchResult<TState extends JsonObject = JsonObject> = {
  hits: ProjectedRecordHit<TState>[];
  /** Omit when the result set is exhausted. */
  nextCursor?: string;
};

// BP-031.
/**
 * Trusted, server-derived context handed to `read` / `search` (never
 * caller-controllable). The framework populates every field from a trusted
 * source (the loaded session / scope identity), so the hook can safely scope its
 * own query to the same owner/tenant namespace the framework uses.
 */
export type ProjectedResourceContext = {
  /** session | user | org — never the transient "request" scope. */
  scope: ResourceScope;
  /** The resolved sessionId / userId / orgId for `scope`. */
  scopeId: string;
  /** Always populated — the server-derived owner. Never caller input. */
  userId: string;
  orgId?: string;
  /** Trusted tenant coordinate (ScopeIdentity) for multi-tenant queries. */
  tenantId?: string;
  /** The flow kind this read runs under. */
  flowKind: string;
  /** Request abort propagation — the hook should honor it. */
  signal?: AbortSignal;
};

// ---------------------------------------------------------------------------
// Reactive bindings (external — no content axis)
// ---------------------------------------------------------------------------

/**
 * Per-reactive-kind bindings for a projected collection. Only the three state
 * kinds are available: a read-only projected collection has no content-write
 * seam, so `contentUpdated` is omitted — it could be declared but would never
 * fire. Change-awareness itself (path B) lands in a later PR; the config field
 * is authored now so the backing contract is stable.
 */
export interface ProjectedReactiveBindings<TState extends JsonObject = JsonObject> {
  /** Runs when the app reports a record was created. */
  created?: ReactiveBinding<TState>;
  /** Runs when the app reports a record's state was updated. */
  stateUpdated?: ReactiveBinding<TState>;
  /** Runs when the app reports a record was deleted. */
  deleted?: ReactiveBinding<TState>;
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

/**
 * Config for {@link defineProjectedResourceCollection}. `read` / `search` are
 * first-class required members — the config *is* the backing. There is no
 * `writable` / `llmWritable` / `edges` / `prefetchMode` / `maxInstances` /
 * `eviction`: read-only, lazy, and unbounded are structural, not flags.
 */
export type ProjectedResourceCollectionConfig<TStateSchema extends ZodTypeAny = ZodTypeAny> = {
  /**
   * WILDCARD-ONLY pattern: `"positions/*"` or `"positions/**"`. Parameterized
   * `[name]` patterns are rejected at build time — they need an object key,
   * incompatible with the string hit key a projected `read` / `search` returns.
   */
  pattern: string;
  /** session | user | org — routes scopeId into the read/search context. */
  scope: ResourceScope;
  /** The shape of one record (every instance shares it). */
  stateSchema: TStateSchema;

  /** Resolve one record by its within-scope key. `null` = no such record. REQUIRED. */
  read(args: { key: string; ctx: ProjectedResourceContext }): Promise<z.infer<TStateSchema> | null>;
  /**
   * Resolve a filtered/searched page, pushing the query DOWN to the app engine
   * (never enumerate-in-memory). REQUIRED. `list`, `searchResources`, and the
   * read tool's discovery route here; `globResources` / `grepResourceContent`
   * do NOT (they skip projected collections — a lexical search can't honor their
   * deterministic contract).
   */
  search(args: { query: ResourceQuery; ctx: ProjectedResourceContext }): Promise<ResourceSearchResult<z.infer<TStateSchema>>>;

  /** A role-tagged Markdown template rendered against each record's state. */
  contentTemplate?: ResourceTemplate | string | AnchoredPath;
  /** Path of another resource whose raw content is a template for each instance. */
  contentTemplateRef?: string;
  /**
   * Users may be offered this collection's instances, in a list or a search an app draws. Default
   * `false`: they are internal, such as memory, an index or a log. It grants
   * nothing: `client` decides what a screen can read, `llmReadable` what a
   * model can.
   */
  userVisible?: boolean;
  /** Gate the read/search tools (default off). */
  llmReadable?: boolean;
  /**
   * The COLLECTION client config (per-item state + content). Its
   * `content.create` / `update` / `delete` flags are rejected at build time —
   * a projected collection is read-only.
   */
  client?: CollectionClientConfig<z.infer<TStateSchema>>;
  /** created / stateUpdated / deleted only — no content-write seam exists. */
  reactTo?: ProjectedReactiveBindings<z.infer<TStateSchema>>;
  metadata?: Record<string, unknown>;
};

// ---------------------------------------------------------------------------
// Read-only runtime refs
// ---------------------------------------------------------------------------

/**
 * A read-only resource instance ref resolved from a projected collection. The
 * read subset of `ResourceRef` only — `state` (synchronous, resolved against the
 * filled read-through cache), `readContent()` / `readContentRaw()`, and identity
 * fields. No `patchState` / `setState` / `updateState` / `writeContent`: a
 * projected record is a read-through view, never written through the resource
 * surface.
 */
export interface ProjectedResourceRef<TState extends JsonObject = JsonObject> {
  /** Canonical within-scope storage path (pattern-normalized), e.g. `"positions/AAPL"`. */
  readonly path: string;
  readonly scope: ResourceScope;
  /** Fully qualified identifier — `${scope}/${path}`. */
  readonly uri: string;
  /** The owning collection's read flag, as a store-backed instance ref carries its collection's config. */
  readonly config?: Readonly<{ llmReadable?: boolean }>;
  /** The record state (validated through `stateSchema`). Synchronous. */
  readonly state: Readonly<TState>;
  /** Rendered content (template applied to state), or `null` when none. */
  readContent(): Promise<string | null>;
  /** Un-rendered content source, or `null` when none. */
  readContentRaw(): Promise<string | null>;
}

/**
 * Runtime ref for a projected collection — the read subset of the collection API.
 * `defineProjectedResourceCollection` resolves to this (not the mutable
 * `ResourceCollectionRef`) through the resource-inference conditionals.
 *
 * Exposes `get` / `getOptional`, the paged `list`, and the identity/config
 * fields. There is deliberately no `count()` — an exact count would need
 * forbidden enumeration of the app store (§3.3).
 */
export interface ProjectedResourceCollectionRef<TState extends JsonObject = JsonObject> {
  /** The collection's declared pattern. */
  readonly pattern: string;
  /** Scope this collection is registered in. */
  readonly scope: ResourceScope;
  /** The brand the tool/inference layers classify on. */
  readonly projected: true;
  /** The resolved projected config (minus the backing hooks). */
  readonly config: Readonly<{ llmReadable?: boolean; pattern: string; scope: ResourceScope }>;

  /** Resolve one instance by its within-scope key. Rejects if the app has no such record. */
  get(key: string): Promise<ProjectedResourceRef<TState>>;
  /** Resolve one instance, or `undefined` when the app has no such record. */
  getOptional(key: string): Promise<ProjectedResourceRef<TState> | undefined>;
  // BP-033.
  /**
   * List a page of instances by pushing the query DOWN to the app's `search`
   * hook (never enumerate-in-memory). A bare string is shorthand for
   * `{ search }`. Returns app-ranked hits resolved to read-only refs plus the
   * app's opaque `nextCursor` (absent when the result set is exhausted); pass it
   * back as `query.cursor` for the next page.
   */
  list(query?: string | ResourceQuery): Promise<{ items: ProjectedResourceRef<TState>[]; nextCursor?: string }>;
}

// ---------------------------------------------------------------------------
// Brand
// ---------------------------------------------------------------------------

/**
 * The runtime + type brand a `defineProjectedResourceCollection` result carries
 * ON TOP of the `DefinedResourceCollection` shape. `__brand: "ResourceCollection"`
 * is retained so flow-merge, addressing, and collision detection treat it as a
 * collection unchanged; `projected: true` plus the `read` / `search` hooks let the
 * inference conditionals and the engine classify it as read-through.
 */
export type ProjectedCollectionBrand<TStateSchema extends ZodTypeAny = ZodTypeAny> = {
  readonly projected: true;
  read: ProjectedResourceCollectionConfig<TStateSchema>["read"];
  search: ProjectedResourceCollectionConfig<TStateSchema>["search"];
};

/**
 * The definition returned by {@link defineProjectedResourceCollection} — a
 * `DefinedResourceCollection` intersected with the projected brand, so the
 * inference conditionals (which test `& { projected: true }` first) resolve it to
 * the read-only ref.
 */
export type DefinedProjectedResourceCollection<
  TState extends JsonObject = JsonObject,
  TStateSchema extends ZodTypeAny = ZodTypeAny,
  TClient = JsonValue,
> = DefinedResourceCollection<TState, TClient> & ProjectedCollectionBrand<TStateSchema>;

// ---------------------------------------------------------------------------
// defineProjectedResourceCollection()
// ---------------------------------------------------------------------------

type AsStateObject<T> = T extends JsonObject ? T : JsonObject;

/**
 * Define a read-only collection whose instances are resolved from an app-owned
 * store. Shares the collection runtime core; read-only and lazy by type.
 */
export function defineProjectedResourceCollection<
  const TStateSchema extends ZodTypeAny,
  const TConfig extends ProjectedResourceCollectionConfig<TStateSchema> & { stateSchema: TStateSchema },
>(
  config: TConfig
): DefinedProjectedResourceCollection<
  AsStateObject<TConfig["stateSchema"]["_output"]>,
  TConfig["stateSchema"],
  ProjectedClient<AsStateObject<TConfig["stateSchema"]["_output"]>, TConfig["client"]>
> {
  validatePattern(config.pattern);

  // Wildcard-only: a parameterized `[name]` pattern needs an object key, which
  // the string hit key a projected read/search returns can't carry through
  // `resolveCollectionKey`. Reject at build time (§4.5).
  if (isParameterizedPattern(config.pattern)) {
    throw new Error(
      `defineProjectedResourceCollection() requires a wildcard pattern ("positions/*" or "positions/**"); ` +
        `parameterized [name] patterns are not supported (got "${config.pattern}"). ` +
        `Encode the discriminator into a wildcard segment instead.`
    );
  }

  if (config.scope !== "session" && config.scope !== "user" && config.scope !== "org") {
    throw new Error(
      `defineProjectedResourceCollection() requires an explicit scope of "session", "user", or "org" (got ${JSON.stringify(config.scope)})`
    );
  }

  if (typeof config.read !== "function" || typeof config.search !== "function") {
    throw new Error(
      "defineProjectedResourceCollection() requires both `read` and `search` backing functions"
    );
  }

  if (config.contentTemplate !== undefined && config.contentTemplateRef !== undefined) {
    throw new Error(
      "defineProjectedResourceCollection() accepts at most one template source: contentTemplate or contentTemplateRef, not both"
    );
  }

  // Read-only across every surface: client CRUD flags have no meaning on a
  // read-through view and would otherwise let a client write rows into FSD
  // storage. Reject them at build time (§4.2 read-only).
  const content = config.client?.content;
  if (content?.create === true || content?.update === true || content?.delete === true) {
    const set = [
      content?.create === true && "create",
      content?.update === true && "update",
      content?.delete === true && "delete",
    ].filter(Boolean);
    throw new Error(
      `defineProjectedResourceCollection() rejects client.content.${set.join("/")} — ` +
        `projected collections are read-only; writes go through handlers, not the resource surface.`
    );
  }

  validateClientProjection({
    definer: "defineProjectedResourceCollection()",
    ref: config.pattern,
    kind: "collection",
    stateSchema: config.stateSchema,
    client: config.client as Parameters<typeof validateClientProjection>[0]["client"],
  });

  // Only the three state kinds are valid — a read-only projected collection has
  // no content-write seam, so `contentUpdated` could be declared but never fire.
  validateReactTo(
    "defineProjectedResourceCollection()",
    config.reactTo as Parameters<typeof validateReactTo>[1],
    ["created", "stateUpdated", "deleted"]
  );

  return Object.assign({}, config, {
    __brand: "ResourceCollection" as const,
    projected: true as const,
  }) as unknown as DefinedProjectedResourceCollection<
    AsStateObject<TConfig["stateSchema"]["_output"]>,
    TConfig["stateSchema"],
    ProjectedClient<AsStateObject<TConfig["stateSchema"]["_output"]>, TConfig["client"]>
  >;
}

// ---------------------------------------------------------------------------
// Shared read-through resolution
// ---------------------------------------------------------------------------

// BP-031.
/**
 * Invoke a projected collection's `read` backing and validate the result through
 * its `stateSchema`. Returns the parsed record, or `undefined` when the app has
 * no such record (`read` resolved `null`). A record that fails `stateSchema`
 * throws — never feed unvalidated app data into projection/render (§4.5).
 *
 * The single source of truth for the read+validate contract, shared by the
 * engine's resource registry (which wraps it with a per-request cache +
 * single-flight) and the client route read helpers (which call it directly).
 * `key` is the within-scope row key the app resolves against.
 *
 * An org-scoped read for a session with no org binding has no trusted
 * org coordinate (`scopeId` would be `""`), so treat it as absent rather than
 * let the hook query an empty/unscoped org bucket. Enforced here — the one
 * place all three call sites (registry handle, scope `client.data` handle, and
 * the item-state/content routes) funnel through — so the guard can't drift out
 * of any single caller.
 */
export async function readProjectedRecord<TState extends JsonObject>(
  config: Pick<ProjectedResourceCollectionConfig, "read" | "stateSchema" | "pattern">,
  key: string,
  ctx: ProjectedResourceContext
): Promise<TState | undefined> {
  if (ctx.scope === "org" && (ctx.orgId === undefined || ctx.scopeId === "")) {
    return undefined;
  }
  const raw = await config.read({ key, ctx });
  if (raw === null || raw === undefined) return undefined;
  const parsed = config.stateSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `Projected collection "${config.pattern}" read for "${key}" returned a record that failed stateSchema: ${parsed.error.message}`
    );
  }
  return parsed.data as TState;
}

/**
 * One validated, key-normalized search hit. `storageKey` is the pattern-
 * canonical instance path (`positions/AAPL`) used to build refs/URIs; `key` is
 * the bare key the app returned. Hits are in the hook's return order — the rank.
 */
export type ValidatedProjectedHit<TState extends JsonObject = JsonObject> = {
  storageKey: string;
  key: string;
  state: TState;
};

// BP-031.
/**
 * Invoke a projected collection's `search` backing, validate every hit's state
 * through `stateSchema`, and normalize each hit key to its canonical storage
 * path. The search-side twin of {@link readProjectedRecord} — the single source
 * of truth for the search+validate contract, shared by the engine's resource
 * registry (`list`/`search` ref methods), the `searchResources` tool pushdown,
 * and the cursor list route.
 *
 * Unlike a single read, a hit that fails `stateSchema` is DROPPED and logged
 * (not thrown) — one bad row must not sink a whole page (§4.3). The app's
 * `nextCursor` is passed straight through for opaque pagination. The
 * same org-binding guard as the read path — an org read with no org coordinate
 * returns an empty page rather than querying an unscoped bucket.
 */
export async function searchProjectedRecords<TState extends JsonObject>(
  config: Pick<ProjectedResourceCollectionConfig, "search" | "stateSchema" | "pattern">,
  query: ResourceQuery,
  ctx: ProjectedResourceContext
): Promise<{ hits: ValidatedProjectedHit<TState>[]; nextCursor?: string }> {
  if (ctx.scope === "org" && (ctx.orgId === undefined || ctx.scopeId === "")) {
    return { hits: [] };
  }
  const result = await config.search({ query, ctx });
  const hits: ValidatedProjectedHit<TState>[] = [];
  for (const hit of result.hits) {
    const parsed = config.stateSchema.safeParse(hit.state);
    if (!parsed.success) {
      // eslint-disable-next-line no-console
      console.warn(
        `[flow-state] Projected collection "${config.pattern}" search hit "${hit.key}" failed stateSchema and was dropped: ${parsed.error.message}`
      );
      continue;
    }
    hits.push({
      storageKey: resolveCollectionKey(config.pattern, hit.key),
      key: hit.key,
      state: parsed.data as TState,
    });
  }
  return { hits, nextCursor: result.nextCursor };
}

// ---------------------------------------------------------------------------
// Type guard
// ---------------------------------------------------------------------------

/**
 * True when a value is a projected resource collection definition (carries the
 * `projected: true` brand alongside `__brand: "ResourceCollection"`). Used by the
 * engine to route reads through the backing hooks and by the tool layer to keep
 * projected collections out of the CRUD / deterministic-match paths.
 */
export function isProjectedResourceCollection(
  value: unknown
): value is DefinedProjectedResourceCollection {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { __brand?: unknown }).__brand === "ResourceCollection" &&
    (value as { projected?: unknown }).projected === true
  );
}
