# Resources and Client Data

Resources are **concrete persisted data** attached to a scope. Client data entries are a scope's state fields named in `expose`, carried in the session snapshot. A value computed for a screen is a view ([Views](./flows-and-actions.md#views)), which runs at the scope its data lives in, with no session at user or org scope. The target model is [Reading, Writing and Installing](../internal/design/reading-writing-installing.md).

## Resources

A resource carries an intrinsic `scope` (`"session"`, `"user"`, or `"org"`) and lives in a single flat `resources` map on a flow, block, or mixin. The resource's scope routes its storage to the right layer; consumers reach for it via `ctx.resources.<accessor>` regardless of where it lives.

```ts
import { defineResource } from "@flow-state-dev/core";

const planResource = defineResource({
  ref: "plan",
  scope: "session",
  stateSchema: z.object({
    steps: z.array(z.string()).default([]),
    status: z.enum(["draft", "active", "complete"]).default("draft"),
  }),
  writable: true,
});

defineFlow({
  kind: "my-app",
  resources: { plan: planResource },
  // session.stateSchema, user.stateSchema, etc. unchanged
});
```

The accessor key (`plan`) is purely a typed read handle for `ctx.resources.<name>`. Persistence is keyed by ref identity: two blocks that declare the **same** `DefinedResource` reference under different accessor names see the same storage slot. Two blocks that declare **different** `DefinedResource` references under the same accessor name still conflict at flow-build time.

When a resource is declared **without** an explicit `ref`, the canonical storage key falls back to the first accessor encountered in declaration order. That's fine for single-accessor resources, but for dual-registered user/org-scoped resources it makes the storage key sensitive to declaration order. **Set `ref` explicitly on any non-session resource you plan to register under multiple accessor names** so persisted data survives reordering, refactors, or moves between block- and flow-level declarations.

### Resource Config

```ts
type ResourceConfig = {
  ref?: string;                 // Storage namespace identifier (combined with scope/flowIsolation)
  scope: "session" | "user" | "org"; // Required — intrinsic to the definition
  flowIsolation?: boolean;      // Default false. When true at user/org, namespaces by flow instance id
  stateSchema: ZodTypeAny;     // Required: defines the data shape
  default?: JsonValue;          // Default initial value
  content?: string;             // Optional definition-time content body
  contentFile?: string;         // Optional path to initial content template
  render?: (content: string, state: JsonObject) => string | Promise<string>; // Optional renderer
  userVisible?: boolean;        // Default false (internal). Users may be offered it in a list or a search
  llmReadable?: boolean;        // Allows read tool access when readResourceContentTool is installed
  llmWritable?: boolean;        // Allows write tool access when writeResourceContentTool is installed
  writable?: boolean;           // Allow mutation from blocks
  allowedExtensions?: string[]; // Content type restrictions
  metadata?: Record<string, unknown>;
};
```

### `userVisible`

Marks a resource or a collection as one that users may be offered, such as notes or documents. Default `false`: it is internal, such as memory, an index or a log, so a forgotten mark hides something and never shows it. It grants nothing. `client` decides what a screen can read, `llmReadable` and the flow's `resourceVisibility` what a model can, and `secret` what never leaves the server.

An app that offers items checks the mark itself. Workstation's `mentions` slot names the views that find and read a plugin's items, and a view can read every resource of its flow, so its start refuses a fill whose flow holds a resource without the mark.

`GET /debug/resources` reports it for each stored resource, and a session's debug manifest for each of its own, which the DevTool marks *internal* without it. Where flows share one stored resource, it is `true` only when every one that the caller may use marks it. A flow that refuses the caller isn't counted, here or in `declaredBy`, because the list says nothing about such a flow.

### `flowIsolation`

User- and org-scoped resources default to **shared** storage across every flow that touches the same cell: `orgId` at org scope, and at user scope the user's cell in the org, `(userId:~org:orgId, ref)` ([the per-org user cell](./state-and-scopes.md#the-per-org-user-cell), FIX-1790). Set `flowIsolation: true` on a definition that should be flow-private — its data lives at `(scopeId, flowInstanceId, ref)` instead of `(scopeId, ref)`. The coordinate is the resolved **instance** id, not the kind (FIX-1323): two registered copies of one `collection` definition each get their own cell, and a singleton's instance id is its kind, so its existing keys are unchanged.

`flowIsolation: true` on a session-scoped resource is a build-time error: sessions are intrinsically flow-bound, so the field has no semantic meaning there. The flow-level `isolateUserState` / `isolateOrgState` flags from FIX-431 remain as defaults for resources at the relevant scope that don't declare `flowIsolation` themselves; resource-level declarations always win.

| `scope` | `flowIsolation` | Storage key |
| -- | -- | -- |
| `session` | (n/a) | `(sessionId, ref)` |
| `user` | `false` (default) | `(userId:~org:orgId, ref)` |
| `user` | `true` | `(userId:~org:orgId, flowInstanceId, ref)` |
| `org` | `false` (default) | `(orgId, ref)` |
| `org` | `true` | `(orgId, flowInstanceId, ref)` |

A resource's **state and its content share the instance coordinate** — they are the same cell in two stores, and a read or a migration that moved one without the other would split a resource in half. Session-scoped rows (and the lineage address a `sharedToLineage` resource resolves to) are unchanged by instance isolation: a session is already bound to one instance through its owner record. See `docs/architecture/state-and-scopes.md` → "Cross-Flow State: Shared vs Isolated".


### Resource Content

Resources can also carry file-like text content. Use `content` for inline templates or `contentFile` to load at startup (mutually exclusive). A bare-string `contentFile` resolves relative to `process.cwd()`; for cwd-independent resolution pass an anchored path — `contentFile: { path: "./doc.md", importerUrl: import.meta.url }` — which resolves relative to the declaring module first and falls back to the working directory (the same candidate semantics as prompt-file loading).

- `readContent()` returns rendered content (`string`) or `null` if no content exists.
- `readContentRaw()` returns the stored raw body (`string`) or `null`.
- Empty content (`""`) is valid and distinct from `null`.
- Rendering is **opt-in**, one of two ways. `render` is a function you supply, `(content, state) => string`, handed the raw content and the resource's state. `contentTemplate` is a role-tagged Markdown template (`parseResourceTemplate` from `@flow-state-dev/core/resource-template`, or a path the server loads at start through `loadResourceTemplate`), rendered against the resource's state by LiquidJS with strict variables; templates longer than 512 KB are rejected. `render` and `contentTemplate` are mutually exclusive.
- LLM content access is **tool-driven and opt-in**. Add `readResourceContentTool()` / `writeResourceContentTool()` to a generator's `tools` list when you want these mixins available.

```ts
const soul = defineResource({
  stateSchema: z.object({ values: z.array(z.string()), tone: z.string() }),
  content: "## Values\n{{values}}\nTone: {{tone}}",
  render: (content, state) =>
    content
      .replace("{{values}}", (state.values as string[]).map((v) => `- ${v}`).join("\n"))
      .replace("{{tone}}", String(state.tone)),
  llmReadable: true,
  llmWritable: false,
});
```

### A File as Content

A resource's content is text or one file, and the last write wins. `ref.writeFile({ bytes, mediaType, filename? })` saves a file and `ref.readFile()` gives the same three back, on a single resource and on a collection instance alike. Many files are a collection with one file per entry. A file is at most 20 MB (`ATTACHMENT_LIMITS.maxFileBytes`).

- `readContent()` and `readContentRaw()` answer `null` for a file. `readFile()` on text, or on nothing, throws `resource_has_no_file`.
- The bytes go to the profile's `blobs` slot. The `ContentStore` row holds a one-line marked reference (`fsd-file:` and its type, name, size and blob id), so listing a hundred pictures loads none. `writeContent` refuses text in that form (`resource_content_reserved`).
- **One writer and one reader** (`packages/engine/src/resources/resource-content.ts`). Every write and delete of content goes through `resourceContentWriter`: a run's writes, deletes and evictions, the browser routes, the default write flow, and a session's delete and rebirth. It saves the bytes, then the reference, then drops the file it replaced, so a crash can leave a file nothing names and never a reference to nothing. A save stands when that last drop fails; the resource's delete takes the file. A delete drops the files first and the content last, so one that fails can run again, also when the entry's state is already gone. Every reader goes through the same module, so none shows a reference as text. A script outside a run reads and deletes a user's or an org's content with `resourceContentOf(stores)` from `@flow-state-dev/engine/host`; `stores.content.delete` alone leaves the bytes stored.
- **A file belongs to its resource's storage address**, not to who saved it. Whoever can read the resource can read its file, and any flow that deletes the entry deletes the file. A session's own file also carries that session's incarnation token, and a write or delete of session content re-reads the session first: a run of a deleted session is refused (`session_not_found`), text or file. That is a check and then a write, not one conditional write, so a save already past the check when the session goes can still land. It is never read in the next session with that id, but it can replace what that session saved at the same key (the residual `ContentStore` has for text too, FIX-854). A `sharedToLineage` file belongs to the lineage.
- **A host that loses its disk refuses a file** (`attachments_unavailable`) when the blob store keeps bytes on that host. Uploads, resource files and `keepBytesForUser` ask the same check (`fileKeepingRefusal`). A queue worker has no host-disk record, so it can't refuse.
- A resource with a content template, or with `writable: false`, takes no file.
- Framework code that shows content asks `resourceFileInfo(ref)` (`@flow-state-dev/core/internal`) what file it is. `readResourceContentTool` answers with the file's type, name and size, and `writeResourceContentTool` refuses to write text over a file; the workspace projection never lays a file down and reports text written at its path as a conflict.

### Content Storage

Resource content is persisted separately from scope record metadata via `ContentStore`. This separation lets adapters use different backends for content and metadata — SQL for scope records, blob storage for content, for example.

**Two read paths:**
1. **Execution context** — content is eagerly loaded from `ContentStore` into an in-memory cache at context creation. All reads during block execution are synchronous from this cache.
2. **State routes** — `handleGetSessionState` loads content fresh from `ContentStore` before building the response.

**Migration from inline content:** Earlier versions stored content inline on scope records as `resourceContent`. That field has been removed — content now lives exclusively in `ContentStore`. Records persisted before the cutover that still carry a `resourceContent` blob will silently drop it on the next round-trip; any content that needs to survive must be copied into `ContentStore` before upgrading. The in-memory and filesystem stores hold no legacy data, and SQLite/Postgres serialize records as JSON, so the field simply disappears from the projected record. Operators with inline content already in production should run a one-shot script that reads each session/user/org record, walks its old `resourceContent` map, and calls `stores.content.set(scopeType, scopeId, key, value)` for each entry before deploying.

**Content writes do not bump scope record version.** Content is separate from state. The scope record's `version` and `updatedAt` reflect state/metadata changes only. Content writes persist per-key to `ContentStore` without touching the scope record.

**Scope deletion cascades:** When a session (or other scope) is deleted, `ContentStore.deleteAll()` is called before the scope record is removed. This prevents orphaned content. The content writer drops the scope's files first, so a delete that fails part way can run again.

See the [server README](../../packages/engine/README.md) for `ContentStore` interface details and custom adapter instructions.

### State Storage

Resource *state* (the structured `JsonObject` each resource carries, as opposed to its content body) is persisted the same way content is: per-resource in a dedicated `ResourceStateStore`, keyed by `(scopeType, scopeId, resourceKey)`, separate from the scope record. This covers both single resources and collection instances under one store.

The two stores are parallel but independent — a resource can have state with no content body, and vice versa — so they keep distinct payload types (`JsonObject` for state, `string` for content) and distinct adapters.

The lifecycle mirrors content exactly:

1. **Execution context** — declared resource state is eagerly loaded from `ResourceStateStore` into an in-memory cache at context creation. Reads during block execution are synchronous against the cache.
2. **State writes persist per-key.** A mutation to one resource writes only that resource's key via `ResourceStateStore.set` — it never loads or rewrites the whole scope record. This removes the write amplification a collection of N instances previously paid (the whole `resources` map was rewritten on every single-instance change).
3. **State routes / debug snapshot** — read resource state fresh from `ResourceStateStore`.

**Stored form.** Every adapter commits the JSON round-trip of the state it is handed (`JSON.parse(JSON.stringify(state))`), so one write leaves one stored value whichever adapter runs. The SQL adapters get this by stringifying; the memory and filesystem adapters snapshot through `toStoredState` (`stores/resource-state-predicate.ts`) instead of a structured clone. A value JSON flattens (`Date`, `Map`, `Set`, `Infinity`, `-0`, an `undefined` field, a function) is committed flattened; a value JSON cannot serialize (`bigint`, a cycle) makes `set` throw a `TypeError` with nothing stored. The shared `ResourceStateStore` conformance suite pins this per value kind on all four adapters (FIX-1266). The execution context's cache keeps the value the mutator returned, so within the writing request `ref.state` still shows the unflattened value; the stored form appears on the next load from the store.

**Index entries.** A store may also keep *index entries*: `(collection, index, value) → key` rows that answer "which keys of this collection have this field value" without reading the collection. They are optional on the contract — `set` takes `{ indexEntries }` as a sixth argument and the store exposes an `indexes` member (`state` / `beginBuild` / `completeBuild` / `findKeys`) — and only the SQL adapters implement them (`resource_index` + `resource_index_built`). The invariant is **superset, never missing**: a reader re-checks every hit against its row, so a stale entry is harmless and a missing one is unrecoverable. Every successful write therefore makes the key's entries exactly what it lists in the row's own commit (one SQLite transaction; data-modifying CTEs in the Postgres write statement), and clears the build marker of any covering index it did not list, so a writer that does not know an index costs a rebuild rather than a miss. A build only adds entries and marks itself built only if its `building` marker survived the scan. The full rule is on `ResourceStateIndexes` (`stores/types.ts`); `createResourceStateStoreConformanceTests({ indexes: true })` pins it. On Postgres a write's statement snapshot cannot see a marker that a `beginBuild` committed after the statement began (under `READ COMMITTED`, while the write waited on the row lock, say), and that build may scan before the write commits and mark itself built without the row. So a landed `set` runs a second statement after its write that clears the same markers again under a fresh snapshot: every marker committed before the write is visible to it, and a build that begins after it scans the committed row. Known residual on Postgres: the sweep is not in the write's commit, so if the process dies or the connection drops between the two statements, and a build raced the write as above, the index stays built without that row until the row is rewritten, another write that does not list the index clears the marker, or the index's version is bumped. A `set` whose sweep fails rejects even though its write committed, as a lost commit acknowledgement already can. It needs a writer that does not declare the index (a rolling deploy) racing a first build and a failure in that window. SQLite's single writer closes it.

The `Resource*Ref` API is unchanged; this is an internal storage relocation. The scope record's former inline `resources` field is no longer read or written.

### Typed Edges (`edges` slot)

A resource (or collection) can opt into a typed-edge graph by declaring `edges: true | { vocabulary?, maxEdges? }` on `defineResource` / `defineResourceCollection`. This is part of the resource contract, not a separate store:

- **State field injection.** `defineResource` extends the resource's `stateSchema` (and default) with an `edges: Edge[]` field unless the schema already declares one; `defineResourceCollection` does the same for each instance schema. Edges therefore live *inside* the resource's own state `JsonObject` and persist through the same per-key `ResourceStateStore` path as any other state — no new storage key, no store-adapter change. The graph is opaque to the store (it's just an array in the value), so traversal is in-memory.
- **`.edges` ref API.** When `edges` is declared, the live `ResourceRef` / `ResourceContext` (and each collection-instance ref) gains an `.edges` accessor: `add`, `supersede` (bi-temporal close, never a hard delete), `remove`, `all({ at? })`, `neighbors`, `egoGraph`, `shortestPath`, and `pruneDangling`. Mutators route through the resource's existing `updateState`, so edge writes emit the same `resource_change` events as any state write. `add` of an active edge with the same `from`, `to` and `type` returns the one that's there and stores nothing; the check runs inside the write, so callers don't need their own. The edge schema and pure traversal helpers are the reusable `@flow-state-dev/core/graph` primitive; the slot is what wires them onto the resource.
- **Bounding.** `maxEdges` caps growth; the cull drops superseded tombstones first, then lowest-confidence active edges, and never evicts the edge just added (so `add()` always returns a stored edge).

The first consumer is the memory `relations` tier (see `apps/docs/docs/memory/relations.md`), which stores typed relationships between fact subjects on the semantic resource's edge slot.

### Three-Wave Loading

A request loads only the resources its dispatched action and blocks declare, partitioned into three waves. The partition is computed from where each resource is declared:

- **Flow-level** — declared in `defineFlow({ resources })`. Available to every action.
- **Action-tree** — declared anywhere inside the dispatched action's block tree, but not at flow level.
- **Per-block (lazy)** — `prefetchMode: 'lazy'` resources, which opt out of the action-tree burst.

Where each wave fires:

- **Wave 1 (flow-level, request start)** — `createExecutionContext` loads the flow-level eager subset when the context is created, before any action runs.
- **Wave 2 (action-tree, dispatch)** — also in `createExecutionContext`. A context is always bound to exactly one action, so the context loads that action's declared resources in one parallel burst at creation time. This lives in `createExecutionContext`, not in `runAction`, precisely because the binding is one-context-per-action — there's no separate point where the action "starts" that the context doesn't already know about. Sibling actions' resources never load.
- **Wave 3 (per-block dispatch)** — the block runtime's `run` loads a block's `prefetchMode: 'lazy'` single resources when that block dispatches, through `_loadDeclaredResources`. Lazy collections defer further: they load per access through the on-demand accessor (below) rather than at block dispatch.

**Per-scope cache and dedupe.** Each scope (session / user / org) keeps an in-memory state and content cache that the waves fill. A `loadedCollectionPrefixes` set per scope records which collection pattern-prefixes have already been bulk-loaded, seeded with the flow-level prefixes from Wave 1, so a re-dispatch never re-scans. Single resources are tracked implicitly by presence in the state cache. An `inflightLoads` single-flight map collapses concurrent loads of the same key or prefix across parallel block dispatch (for example a sequencer's `.sideChain()` fan-out), and clears its entry in `finally` so a failed load retries on the next attempt instead of poisoning the map.

**Concurrent writes to the cache.** Every write commits one key to the per-key store and then mutates the live per-scope cache in place at that key (`cache[key] = value`) rather than replacing the whole map (FIX-744). Because `.parallel`/`.forEach` branches share one execution context, this is what lets distinct-key collection writes from a fan-out coexist in the cache: a convergence read (`.list()`/`.count()`) after the fan-out sees every instance, not just the last branch's. Same-key concurrent writes are last-writer-wins where each writer supplies a whole value; `incState` / `pushState` supply a delta that is re-run against the row it commits against, so two branches accumulating on one key both land. See [State and Scopes — concurrency guidance](./state-and-scopes.md).

**Lazy collection reads.** `prefetchMode` is a loading-cost knob, not an API-shape one: a collection's `get`/`getOptional`/`list`/`count` are async in both modes. Eager just resolves them against a cache the waves prefilled, while lazy defers loading to the moment of access. A `prefetchMode: 'lazy'` collection reads through a per-scope on-demand accessor: `getInstance(storageKey)` and `getByPrefix(prefix)` fill the same per-scope cache and reuse the same single-flight map and `loadedCollectionPrefixes` set as the eager waves, so a key fetched on demand and one fetched by a wave dedupe against each other. The underlying reads go to the per-key `ResourceStateStore` (and `ContentStore` for content). See [Resource Collections — prefetch mode](./resource-collections.md#prefetch-mode).

**Validation.** `prefetchMode: 'lazy'` on a single resource declared at flow level throws at build time — a flow-level declaration has no per-block dispatch to act as a load trigger. `prefetchMode: 'lazy'` combined with a non-`'none'` eviction policy throws — a lazy cache is partial, so eviction can't see the full set to evict correctly. `maxInstances` and eviction are exact under eager and best-effort under lazy (they only see loaded instances).

### Accessing Resources

Resources are accessed through the flat `ctx.resources` registry — the resource's intrinsic `scope` routes reads and writes to the right storage layer.

```ts
// Read resource state — same shape regardless of scope
const plan = ctx.resources.plan;
const steps = plan.state.steps;

// Mutate resource state — these three take the resulting state
await plan.patchState({ status: "active" });
await plan.setState({ steps: ["step1", "step2"], status: "draft" });
await plan.updateState((current) => ({
  ...current,
  steps: [...current.steps, "new-step"],
}));

// ...these two take a delta
const usage = ctx.resources.usage; // { calls: number; errors: string[] }
await usage.incState({ calls: 1 });
await usage.pushState("errors", "rate_limited");
```

**The five state writers.** `patchState` / `setState` / `updateState` compute the next state; `incState` / `pushState` describe a change to it. All five resolve to `void` (read the result off the synchronous `ref.state` getter), all five exist on both ref factories — the single-resource handle and the collection-instance ref — and all five honor `writable: false`. `incState` and `pushState` are typed against `TState` on a `ResourceRef<TState>` / `ResourceContext<TState>` whose state type is written out; a handle read off `ctx.resources.<name>` is `ResourceRef<any>`, so on that path the wrong-kind check is the runtime one below.

**Atomicity, and where it stops.** Every one of the five is a single version-checked mutation through `runResourceCAS` (`packages/engine/src/stores/resource-cas.ts`). The mutator is the op's *intent*, not a finished value: it is re-run against refreshed state on each retry, so a writer that loses a race recomputes against the winner's row instead of committing a value derived from a snapshot that has since moved. For the delta verbs that is the entire point — two contexts incrementing one counter both land, where a hand-written read-modify-write lands on one. The guarantee is per storage key and is only as strong as the store's compare-and-swap: the memory, SQLite and Postgres adapters compare and swap inside the store; the filesystem store holds its guard per key on the **store instance**, which covers every execution context sharing that instance but does not coordinate two store instances pointed at one directory. Losers still retry, so a delta is not faster than the read-modify-write it replaces — it just does not lose the update.

**Refusal.** `incState` refuses a target field holding a non-number and `pushState` one holding a non-array, throwing `FlowError` with `code: "resource_delta_refused"` and `retryable: false`. `incState` additionally refuses a non-finite *result*: `z.number()` accepts `±Infinity` so the schema parse would let it through, and every adapter would then store `null` in its place (see the stored form under State Storage). The check is on the result rather than the delta because two finite operands can overflow into it. One `incState` call is one mutation: if any field of a multi-field call is wrong-typed, none of the call applies.

**A refusal is judged against a verified basis, and writes nothing.** `runResourceCAS` calls its mutator unguarded and only then persists, so a throw from inside the mutator propagates before any conflict is observed — no refresh, no re-run — and a caller whose cached row had since been replaced would fail terminally over a value the store no longer holds. So a refusing attempt returns a sentinel that the persist helpers turn back into the basis they were handed, **unparsed**: the CAS driver reads that as a deep-equal no-op and *verifies* it, either confirming the basis was the committed row (versions match, the refusal stands and is thrown to the caller) or discovering the key moved, refreshing, and re-running the mutator against the winner's state with the verdict reset. A schema rejection from the write-path parse is deferred the same way, so `incState({ calls: 1 })` computed off a stale `calls: 10` against a `.max(10)` field re-runs rather than failing over a ceiling the live row does not hit. Returning the basis unparsed is load-bearing: normalizing it (filling a `.default()` the stored row lacks, dropping a retired key) would make an untouched row look like a real write, and the driver would persist and version-bump it before the refusal was ever raised. A refused write therefore persists nothing, bumps no version, and emits no `resource_change`.

**Absent and `null` are empty states, not wrong kinds.** `incState` starts an absent or `null` field from `0`, `pushState` from `[]`. BP-023 declares state fields `.nullable().default(null)`, so an untouched counter reads as `null` — refusing there would refuse the most ordinary write there is. Presence is tested as an *own* property (`Object.hasOwn`) and the result written with `Object.defineProperty`, because a plain object inherits `constructor`, `toString` and the rest of `Object.prototype` (a bare lookup turns a first touch into a wrong-kind refusal) and `next["__proto__"] = value` sets a prototype instead of creating an own property. Field names reach these verbs from callers, so both are reachable. Note the ceiling above the verbs: zod rebuilds a `ZodObject`'s output with plain assignment, so a field literally named `__proto__` does not survive `parseResourceWriteState` on an object `stateSchema`.

A write whose result fails `stateSchema` throws `ValidationError` and leaves the stored state untouched. A whole-row `.catch()` fallback — including one sitting under `.nullable()`, `.default()`, or `.readonly()` — is not a write success: the write path peels those catch wrappers, and the candidate must satisfy the wrapped inner schema before any fallback-normalized output can be stored. Field-level `.catch()` remains ordinary Zod normalization. Schema-valid `null` on a `.nullable()` resource is the documented reset: the store holds JSON objects, so that write persists as `{}`. A read of a persisted single-resource value that no longer validates still falls back to the resource default — that is load-time recovery, not a write path. Collection-instance reads return the stored object as-is.

**A `stateSchema` must parse its own output back to the same value.** A *single* resource's state is parsed on the way out as well as on the way in — the read path normalizes the stored row into the request's cache, the updater builds on that cache, and the write parses the result — so anything the schema rewrites lands twice per read-modify-write cycle. A collection instance gets the schema on writes only: `createNamespaceInstanceRef` hands back the cached stored object as-is, and the loaders that fill that cache (the collection branch of `normalizeScopeResources`, and the lazy `getByPrefix` bulk load) copy store rows in without `normalizeResourceState` — so a rewrite lands once per write there, not twice. Either way it recurs, so it has to settle. A rewrite that settles is fine and is load-bearing: filling a `.default()`, stripping an undeclared key, or normalizing a retired enum value lands on the same value the second time, which is how a row written before its schema gained a field acquires that field. A rewrite that does not settle, such as `z.object({ n: z.number().transform((v) => v + 1) })`, moved the stored value on every write while reporting success, and on a single resource read back plausibly because the same shift re-applied on the way out.

Writes are therefore held to the parsed value being a **fixed point** of the schema, and a value that is not one is refused with `ValidationError` rather than stored ([FIX-1260](https://linear.app/fixpoint-labs/issue/FIX-1260)). The check runs in `parseResourceWriteState` (`packages/engine/src/resources/normalize-resource-state.ts`), which is the single parse path for every resource write: `setState` / `patchState` / `updateState` on singles and on collection instances, `collection.create()` and both of `upsert`'s branches, and the `POST` create route below. It short-circuits when the first parse changed nothing — the common case — which assumes a schema's parse is a pure function of its input; a schema for which that is false corrupts reads too and is out of this guard's scope. Rows written before the check may not satisfy it, and only some of them converge on their own. A row under a schema whose parse settles — one written before that schema gained a `.default()`, say — reads normally and converges on its next successful write. A row written by the kind of schema this guard targets has no next successful write: its parse does not settle, so `assertStableResourceState` refuses every mutation before persistence. Nothing converges until the schema's parse is made idempotent, and a value that already drifted keeps the value it drifted to until a write corrects it.

`ctx.session.state`, `ctx.user.state`, and `ctx.org.state` survive — state slices are namespaces that multiple unrelated blocks contribute keys into and need scope tagging at the install site. Resources have identity, so they carry their scope with them.

### Portable Resource Definitions

`defineResource` returns a definition stamped with `(scope, ref, flowIsolation)`:

```ts
import { defineResource } from "@flow-state-dev/core";

export const planResource = defineResource({
  ref: "plan",
  scope: "session",
  stateSchema: z.object({
    steps: z.array(z.string()).default([]),
    status: z.enum(["draft", "active", "complete"]).default("draft"),
  }),
  writable: true,
});

// Use in flow — single flat resources map
defineFlow({
  resources: { plan: planResource },
});
```

`defineResource` exposes `StateType` and `ContextType` helpers for typing shared helper functions:

```ts
type PlanState = typeof planResource.StateType;
type PlanContext = typeof planResource.ContextType;

async function addStep(ctx: PlanContext, step: string) {
  await ctx.updateState((plan) => ({
    ...plan,
    steps: [...plan.steps, step],
  }));
}
```

The updater above reports nothing, which is why a plain `updateState` is right for
it. As soon as a helper needs to tell its caller *what it did* — "yes, I removed
that step", "here are the three I dropped" — reaching outside the callback for a
variable is wrong: on the CAS path the updater can run more than once, and the
value left behind describes whichever attempt ran last rather than the one that
committed. Return the outcome through `updateStateWith` instead:

```ts
import { updateStateWith } from "@flow-state-dev/core/helpers";

async function removeStep(ctx: PlanContext, step: string): Promise<boolean> {
  return (await updateStateWith(ctx, (plan) => {
    if (!plan.steps.includes(step)) return { state: plan, result: false };
    return {
      state: { ...plan, steps: plan.steps.filter((s) => s !== step) },
      result: true,
    };
  })) ?? false;
}
```

See [State mutation model](https://flow-state.dev/docs/state/mutation-model) →
"Writing an updater that may run twice" for the full rule.

### Resource Collections

Static resources are declared by name at definition time. Resource collections let you create typed sets of resources dynamically at runtime — useful when the number of instances isn't known ahead of time (file collections, per-topic knowledge stores, dynamic workspaces).

See [Resource Collections](./resource-collections.md) for the full reference: patterns, runtime API, eviction, lifecycle hooks, and storage model.

#### Owner-private collections

A collection declaring `ownerPrivate: { param }` owns every key whose first segment beginning `~` sits at that parameter. Core validates the declaration's shape at definition (the parameter occurs exactly once, no `**`, no browser read of state or content). Engine enforces it in one module, with two fences:

- **The key fence, always on.** A key's first segment beginning `~` is its owner. A key with one is served only through an owner-keyed collection, and only when that segment sits at its owner parameter: by an owner-private collection only to the user `ownerSegment` encodes there, by an owner-writes collection (below) to every reader the scope serves. Later `~` segments are data. Every other collection lists without it, reads it as absent and is refused on write: through the resource handle, the request-start seed cache, projected collections, the browser resource routes, `/state` and the debug endpoints. It reads only the key, so it holds in every process over the store.
- **The startup fence, armed by a declaration.** Once `FlowRegistry` holds a flow declaring an owner-private or owner-writes collection, it refuses any flow declaring another collection in the same scope whose pattern can reach its keys, checking flows it already holds and every later one. It is never cleared, even across unregister, for the reason the participants map is kept: the rows outlive the registration.
- **Single resources, in every registry.** `FlowRegistry` refuses a flow declaring a single resource whose storage key (its `ref`, else its accessor) has a segment beginning `~`, armed or not. A single resource's key is the same for every caller, so it is never the owner's own, and the key fence reads only collections.

Workforce's private roster collection is the first consumer. Engine knows it only as an owner-private collection.

#### Owner-writes collections

A collection declaring `ownerWrites: { param }` takes the same key shape, the same definition checks except the browser-read one, and both fences. It differs in one rule: **every reader the scope serves reads the row, and only its owner writes it.**

- **Reads.** The key fence admits the resource to every read path listed above, for any caller, as long as its first `~` segment sits at the owner parameter. The request-start seed cache admits it too, judged against the run's declared collections, since those collections serve it from that cache.
- **Writes.** A create, update or delete is refused with its own message (`A resource in an owner-writes collection is written only by the user it belongs to.`) unless the session's user is the one the key's owner segment encodes. A reader holds refs it could write through, so the scope resource registry judges this where every write it makes meets the store (state mutate, state delete, content write, content delete), whichever handle, ref or eviction asked. The browser update and delete routes ask the same question before writing.
- **The startup fence** arms for either mode. An owner-private and an owner-writes declaration of one pattern are two declarations, and the second is refused.

It reads only the key and the declaring collection, so a second process declaring the same collection over one store refuses the same writes. A flow that declares the pattern without the mode gets the key fence's plain-collection answer: absent, and refused on write.

### Block-Level Resource Declarations

Blocks declare resource dependencies via a single `resources` field:

```ts
const planManager = handler({
  name: "plan-manager",
  resources: { plan: planResource },
  execute: async (input, ctx) => {
    await ctx.resources.plan.patchState({ status: "active" });
    return input;
  },
});
```

Declared resources surface on `BlockDefinition.declaredResources` as a flat `Record<string, DefinedResource | DefinedResourceCollection>`. Sequencers, routers, and mixin-merge utilities walk this metadata to bubble resource declarations up to the flow level.

#### Sequencer Resource Collection

Sequencers automatically collect `declaredResources` from all child blocks added through the DSL chain (`.step()`, `.parallel()`, `.rescue()`, etc.). Nested sequencers bubble their collected resources upward into the same flat map.

#### Flow-Level Resource Merge

`defineFlow` collects `declaredResources` from every block reachable from its action blocks — through composition and through a generator's static `tools` array, including when a `uses` mixin also contributes tools — and merges them into the flow's flat `resources` map. Tools returned by a function-valued `tools` slot are resolved per call, so their declarations are not collected; declare those resources on the flow. The merge errors at build time when two definitions share an accessor key but are different references, whether both come from blocks or one is the flow's own entry:

```ts
const myFlow = defineFlow({
  kind: "my-app",
  actions: { chat: { block: pipeline } },
  resources: {
    // Throws: a block in `pipeline` already declares `plan` with planResource
    plan: customPlanResource,
  },
});
```

#### Collision Detection

Two collision modes are checked at flow-build time:

1. **Same accessor key, different references** — same as before. Use the same `defineResource()` reference everywhere or pick distinct accessor keys.
2. **Different accessor keys, same effective storage key** — two definitions that resolve to the same `(scope, ref, flowIsolation, flowInstanceId?)` tuple would silently share storage. Hard error. The isolated coordinate is the resolved instance id, not the kind (FIX-1323). `ref` here is the cell the engine actually writes, resolved by the same rule the persistence path uses (`core/types/storage-identity.ts`): a collection keys on its `pattern` — and anything carrying a string `pattern` is a collection, whatever defined it — while a single resource keys on its `ref`, else the first accessor its definition appears under. A `ref` on a collection is never read, so two collections sharing a pattern collide whatever `ref` each carries (FIX-1257).

Identity-equal re-registration is always safe (diamond dependencies through mixins). Different accessor names pointing at the **same** `DefinedResource` reference share storage by design — the persisted slot is keyed by ref identity, not accessor name.

## Client Data

Scope state is private to the server by default. Each scope declares what crosses the boundary with a `client` block: **`expose`**, the names of top-level state fields, passed through verbatim under `clientData.<scope>.<name>` in the session snapshot.

```ts
session: {
  stateSchema: z.object({ messageCount: z.number().default(0) }),
  client: { expose: ["messageCount"] },
}
```

Everything named in `expose` is client-visible; there is no per-entry `client: true/false` toggle. A name not on the scope's state schema throws at `defineFlow`.

A value computed for a screen (a projection of state, a count over a collection, a join of resources) is a **view**, not client data: `defineView({ scope, block })` in the flow's `views`, read with `useView` or `client.view` ([Views](./flows-and-actions.md#views)). A scope's `client.derived`, which computed named projections into the snapshot, is removed: `defineFlow` refuses a `derived` key at any scope, naming views, so a flow written for it fails loudly rather than defining cleanly and sending nothing (BP-034).

## Context Functions

Generators use `contextFn()` to pull typed data from scopes into model context — replacing the old projection reference helpers:

```ts
import { contextFn } from "@flow-state-dev/core";

const myContext = contextFn(
  { session: z.object({ mode: z.string() }) },
  ({ session }, ctx) => {
    const steps = ctx.resources.plan?.state.steps ?? [];
    return `Current mode: ${session.mode}\nPlan steps: ${steps.join(", ")}`;
  },
);

const chatGenerator = generator({
  name: "chat",
  model: "openai/gpt-6-luna",
  prompt: "You are a helpful assistant.",
  context: [myContext],
  history: true,
  user: (input) => input.message,
});
```

### Prompt Formatters

The `@flow-state-dev/core/prompt` subpath provides utilities for formatting context data into LLM-friendly strings:

| Formatter | Purpose |
|-----------|---------|
| `section(title, content)` | Wrap content in a labeled section |
| `list(items)` | Bullet list |
| `keyValues(obj)` | Key-value pairs |
| `entries(items, fn)` | Map items through a formatter |
| `codeBlock(code, lang?)` | Fenced code block |
| `join(...parts)` | Concatenate with double newlines, filtering empties |
| `when(condition, content)` | Conditional inclusion |

## Type Helpers

The framework exports type utilities for working with resources and scopes:

```ts
import { StateOf, ContextOf, ResourceContext } from "@flow-state-dev/core";

// Extract state type from a schema or resource definition
type PlanState = StateOf<typeof planResource>;

// Get the context handle type for a scope/resource
type SessionCtx = ContextOf<typeof sessionStateSchema, "session">;
type PlanCtx = ContextOf<typeof planResource, "resource">;
```

`StateOf` and `ContextOf` work with both resource definitions and raw Zod schemas, so shared helper functions can use one consistent typing pattern.

## Client Visibility

Client-facing data reaches a client three ways: the first two through a session, a view at the scope its data lives in:

1. **Scope-level `client`** — `expose` for verbatim state fields, carried in the snapshot. Suits a small value a screen shows beside the conversation. A computed value is a view (below).
2. **Resource-level `client`** — per-resource visibility, data projection, and content access. `client.content` controls content endpoints. `client.data` derives metadata for the snapshot. Suits exposing resource data directly without manual projection.
3. **Views** — a block run on request, answered in the response and stored nowhere, refusing every write ([Views](./flows-and-actions.md#views)). Suits an answer computed across resources, such as a task list; the answer names the topics a screen's live read listens to.

A notice about a resource names its storage path, which a resource's key need not name (`roster` stores under `workforce/workers/…`); a collection entry's notice also names the entry's storage key in `ids` (FIX-2625; see [server-and-client.md](./server-and-client.md#change-notices)). Whether a path may belong to what a screen holds is the one path rule (`mayHold`, in `@flow-state-dev/contracts`, with the client's `storageRootsOf` reading a resource's roots off the flow's manifest): a path at or under one of the roots reads, and an unknown manifest or a pattern with no static prefix rules nothing out, since a false yes costs one read and a false no leaves a screen stale. `client.live` applies it to the `paths` it is given; React's resource hooks apply the same rule to the session follow's `resource_change` items.


### Scope-Level Client Data

A scope's `client` block names the state fields it exposes (`expose`), from that single scope. The result is served grouped by scope:

```
GET /api/flows/sessions/:sessionId/state
```

Returns scope-level client data grouped by scope:

```json
{
  "clientData": {
    "session": { "messageCount": 3 },
    "user": { "displayName": "User" }
  }
}
```

### Resource-Level Client Exposure

Resources declare a `client` config to control what's visible to clients. `client.content` controls content endpoint access. `client.data` derives metadata for the snapshot.

```ts
// Single resource — content readable, data exposes derived state
defineResource({
  ref: 'soul',
  stateSchema: z.object({ values: z.array(z.string()), tone: z.string() }),
  content: `## Values\n{{#each values}}- {{this}}\n{{/each}}`,
  client: {
    content: { read: true },              // lazy by default
    // content: { read: true, prefetch: true },  // opt-in eager load
    data: (state) => ({ displayTone: state.tone }),
  },
})

// Collection — content readable and mutable
defineResourceCollection({
  ref: 'files',
  stateSchema: z.object({ mimeType: z.string(), size: z.number() }),
  client: {
    content: { read: true, create: true, update: true, delete: false },
    data: (state) => ({ size: state.size, mimeType: state.mimeType }),
  },
})
```

**Key rules:**
- `client.content` governs access to the rendered content body
- `client.data` derives metadata visible in the snapshot
- `create`, `update`, `delete` are collection-only — declaring them on a single resource is a type error
- Omitting `client` entirely means the resource is invisible to clients (no change from current behavior)

**Client-projection output type (FIX-741).** `defineResource` / `defineResourceCollection` carry the projected client-data type as a phantom (`ClientType`) alongside `StateType`, derived from the `client` config: `Pick` from `expose`, `Omit` from `exclude`, the awaited return of `data`, or the full state for the identity default. `ClientDataOf<typeof def>` extracts it, and the React hooks accept it as a `TClient` type parameter so `clientData` is typed instead of `unknown`. This is a pure type-level brand — `resolveClientProjection` and the `JsonValue` wire contract are unchanged; the hook applies a single projection-backed cast at its boundary. The `data` branch depends on the projection function's return type, so annotating that return is what threads a precise shape (the function's `state` argument is not concretely typed at the definer's inference position).

### Snapshot Response with Resources

The snapshot includes a `resources` key with metadata and `clientData` only — no content (except `prefetch: true` resources):

```json
{
  "clientData": { "session": { "messageCount": 3 } },
  "resources": {
    "session": {
      "soul": { "clientData": { "displayTone": "Direct" } },
      "files": {
        "items": {
          "readme.md": { "clientData": { "size": 1240, "mimeType": "text/markdown" } },
          "notes.md": { "clientData": { "size": 430 } }
        }
      }
    }
  }
}
```

### Content Fetch Endpoints

Content is lazy-loaded via dedicated endpoints, gated by `client.content.read`:

```
GET /api/flows/sessions/:sessionId/resources/:ref/content          → single resource
GET /api/flows/sessions/:sessionId/resources/:ref/:topic/content   → collection resource
GET /api/flows/sessions/:sessionId/resources/:ref/file             → single resource's file, as bytes
GET /api/flows/sessions/:sessionId/resources/:ref/:topic/file      → collection resource's file, as bytes
```

When the content is a file, the content routes answer `content: null` and a `file` object with its `mediaType`, `filename` and `size`; the file routes answer the bytes, or `404` when the content is text. PNG, JPEG, WebP and GIF open in the browser. Every other type is a download with `nosniff`, because an SVG or HTML file opened in the app's origin would run there. Attachments at `/blobs/:blobId` follow the same rule. The client reads them as a `Blob` with `getResourceFile` and `getCollectionResourceFile`.

A single resource nothing has written yet returns the content its definition declares (`content` or `contentFile`), the same body a run's context starts from.

### Mutation Endpoints (Collections Only)

```
POST   /api/flows/sessions/:sessionId/resources/:ref               → create item
PATCH  /api/flows/sessions/:sessionId/resources/:ref/:topic/content → update content
DELETE /api/flows/sessions/:sessionId/resources/:ref/:topic         → delete item
```

Server enforces declared permissions and rejects operations that exceed them.

**A topic names a key of its own collection.** On every item route, reads and writes alike, a topic is a full storage key the collection's pattern matches (`files/readme.md`) or the key past the pattern's prefix (`readme.md`). It is normalized first, as a block's key is, so `files//readme.md` is the same key, and `..` or a control character is no key. One that matches neither way gets `400`: `secret/a` on `notes/*` is a key some other collection may hold, and this collection's grants do not cover it.

#### Write ordering and `409 Conflict`

Item state and item content live in two stores (`ResourceStateStore`, `ContentStore`). Both write routes therefore follow one rule: **settle the state key first, then touch content.** A request that loses the state race returns `409` and never reaches `ContentStore`.

- **`POST`** inserts the state row at `expectedVersion: 0` (create-if-absent) and writes content only after that commits. Two concurrent creates of one topic yield one `201` and one `409`, and the stored body always belongs to the winner. The conflict is terminal — a losing create is never retried into an overwrite.
- **`DELETE`** reads the row's version, deletes state conditionally on it, and deletes content only after that commits. Deleting an absent topic is still an idempotent `200`.

**The `POST`'s seed clears the same bar as every other write.** The route carries no initial state — it seeds the row from `stateSchema`'s parse of `{}` — and that seed goes through `parseResourceWriteState`, the same path `collection.create()` uses. A schema whose parse of `{}` fails, or whose parsed seed is not a fixed point, gets `400` with the resource-specific message rather than a `201` over a row every later mutation would reject. This route is the only place in the engine that writes resource state from outside the registry; before [FIX-1260](https://linear.app/fixpoint-labs/issue/FIX-1260) it parsed beside that guard rather than through it, so a collection the registry refused to create could still be seeded over HTTP.

**What the `DELETE` check covers.** The version is the one the *route* observes while serving the request, not one the caller supplied, so the window it closes is the route's own read→write window. A `DELETE` issued from a client view fetched earlier still reads the live row and removes it. A caller-supplied precondition is separate surface these routes do not accept ([FIX-1006](https://linear.app/fixpoint-labs/issue/FIX-1006)).

**Residuals, because a create is still two writes to two stores.** Between the `POST`'s state insert and its content write the item is *live but its content is not final*, and `ContentStore` is unversioned by decision, so no state predicate can fence a write to it:

| Window | Outcome |
| --- | --- |
| The content write fails | **The request fails, but the item exists anyway**, with **no content row**. The state row committed first and the `content.set` is a bare `await`, so the rejection propagates out of the handler — a failed `POST` is not a no-op. The item is live and listable, a retry of the topic gets an honest `409`, and repair is `PATCH` when the collection grants `client.content.update`. Applies to content-storing collections only — see the shape note below |
| A `DELETE` lands in the window | The create's body is orphaned behind the tombstone; a later create carrying no content revives the row over it, surfacing a deleted generation's content as current. **No error** |
| A `PATCH` lands in the window | It is acknowledged `200` and then overwritten by the in-flight create. **No error** |

**The shape of a missing body is `null`, not `""`.** A failed content write leaves no content row, and `renderContent` (`packages/engine/src/resources/internal.ts`) returns `null` when `rawContent === undefined`. `handleGetCollectionResourceContent` passes that straight through, so the item reads back as `{ content: null }`. Adapter and client code that branches on `content === ""` takes the wrong path — the distinction is between *absent* and *empty*, and only the former occurs here.

**A template-backed collection splits that row rather than escaping it.** `renderContent` checks `contentTemplate` and `contentTemplateRef` *before* it looks at `rawContent` and returns from the template branch without consulting it, so **readability** costs nothing — the item renders from state whether or not a content row exists, and there is nothing to repair with `PATCH`. But the create route writes content whenever the caller sends any, with **no template guard**, so the **partial commit** is exactly as real: the request still fails, the item is still live and listable, and a retry still gets a `409`. Read the first row as two claims — *the body is absent*, which a template answers, and *the create half-committed*, which it does not.

These are accepted, not oversights. A version cannot distinguish a create's own row after a state write (version 2) from a successor generation created after a delete (also version 2) — the counter is per key, not per generation — so no post-hoc fence closes them without a generation-owner token, and a token still cannot fence a write to an unversioned store. Closing them is cross-record atomicity ([FIX-854](https://linear.app/fixpoint-labs/issue/FIX-854)). All three are pinned by tests in `packages/engine/test/resource-collection-routes.test.ts`.

### User and org resources with no session

A user or org resource or collection can be read and written without a session (FIX-2624, epic FIX-2618 O3). Five routes, all under `/api/flows`:

```
GET  /resources/:scope/:key                      → direct read: { scope, key, value, version }
GET  /resources/:scope/:key/entries              → one page of entries ({ items: [{ topic, storageKey, value, version }], nextCursor }), or manifest=1 for keys and versions only. order=newest pages by at.
GET  /resources/:scope/:key/entries/:entry       → one entry, or null
POST /resources/:scope/:key/actions/:actionName  → a send through the flow the resource's runBy names
GET  /:flowKind/identity                         → { userId, orgId } under that flow's sign-in
```

- **Addressing.** `:scope` is `user` or `org`; `:key` is a single resource's storage key (its `ref`, else its accessor) or a collection's pattern. The registry finds every flow that declares it, shared (not flow-isolated). A collection is read by its entries (the single read answers `400`), gated by `client.state.read` as the session-addressed list is, each entry behind `ownerKeyAdmits` for the caller; `:entry` is a bare topic or a storage key, read by the same rule as a session route's topic (`entryStorageKey`). The list pages by keyset (`cursor` is the last storage key returned), or newest-first when `order=newest` (by each entry's `at`). `manifest=1` is the same list with no values and a page of up to 10,000, so a screen that already holds the entries can diff versions and read only the ones that changed. A projected collection reads through its app source with a context built from the caller; its manifest version is a hash of the projected state, because a projected entry has no stored version. `manifest` must be `1`; any other value is refused. `order=newest` is refused for a manifest and for a projected collection. Any other `order` is refused. Newest order uses the `at` the client sees, after `expose` and `exclude`. A newest page sorts the caller's entries in memory; a store index is the follow-up when a collection is larger than a few hundred entries. A projected entry's manifest version is a hash of that visible value, not of fields the client cannot read. Two declarations also disagree when one is a collection and the other isn't, or on `client.state` or the owner rule.
- **The caller** is resolved in one place, `resolveFlowCaller` (`scope-address.ts`), at the flow whose rules apply, never the host's fallback, the body, the query or a header (epic ER-3, BP-031): every declaring flow for a read or a default write, the writer for a send to `runBy: { flow }` (its resolver, `requireUser` and `defaultUserId`, as a direct POST to its action), the path's flow for the identity read. In open mode the development resolver takes the request's `userId`, as every route does there. Until the caller passes every declaring flow's resolver and at least one declaring instance's pin, every refusal is an unused key's `404`, naming no flow (`admitAddress`). Then every declaring flow must resolve the request to one user and org; if they differ (a resolver that answers per `envelope.flowKind`), the request is refused `500 resolver_disagreement`, so a read and a write of one address always land in one cell. A caller every declaring flow answered with its own default user (signed in nowhere) gets the unused key's answer for either refusal instead. The governing instance is the first shared declarer whose pin admits the caller, so instances pinned to different users each serve their own; a default write's session id records the instance that admitted its caller (`admittedBy`), and its records answer to that instance; a named writer's records answer to the writer. A default write session id with no `admittedBy` is no write session: its write is refused `not_writable` and its records have no governing flow. A send whose writer's pin refuses the caller gets the unused key's answer. After admission, two declarations that disagree on their resolver, their `requireUser`/`defaultUserId`, or their `client`, `runBy` or `canWrite` settings are refused per request (`409 declarations_disagree`, naming both flows unless one's pin hides it); registration still succeeds. A flow-isolated copy is refused (`400`): a scope and key don't name it. A write record no declaring flow governs now gets its route's ordinary unused-id answer.
- **A direct read** runs no block and touches no session or request: a store read of the caller's own cell (their user cell in their org, or their org) and the client projection, built by the session snapshot's own builder (`buildResourceSnapshot`), so a resource the snapshot projects no state for (no `expose`, `exclude` or `data`: content-only) is not served at all and answers as an unknown key; `runBy` of either kind on such a resource is a definition error. `version` is 0 when nothing is stored, with the schema's default as the value.
- **A write** goes only through a flow (epic ER-4). `runBy: "default"` names the default write flow (`default-write-flow.ts`); `runBy: { flow }` names one the app hosts, which must declare the resource. Either needs a `client` config: that is what exposes a resource to clients at all. With no `runBy`, a send is refused (`403 not_writable`). The route derives the writer's write session on the server from tenant, org, user, the writing flow and the resource, creates it if absent (a lost create race adopts the winner), and runs the action there as `execute_action` does, so it records a request naming its writer. A write session's id is computed from public values, so no client may name one: every parsed route passes `reservedAddressRefusal` (`reserved-addresses.ts`) before authorization, which answers a write session id as an unknown session and the default write flow as an unknown flow (its own request stream, status and abort excepted, so a writer hears its write settle); session create and the action route refuse one in the body; and the host refuses either on a dispatch from any transport unless it is the server's own resource send. A write record (its session, its requests, an in-flight entry) answers to the declaring flow's sign-in, read off the record's own session id (`writeRecordGovernor`), never to the host's fallback, and no listing shows one.
- **The default write flow's `set`** needs the resource to project its state (`client.expose` or `client.exclude`; `client: {}` with `runBy: "default"` is a definition error, since the client reads no state and the flow writes only what the client reads). It checks, in order: the session is this caller's for this target (it recomputes the id), the schema, `canWrite({ prev, next, userId, orgId })`, then the version the client read; it writes with that version as the store's `expectedVersion`. A stale version fails the request with `stale_version`; `client.resource(def).update` reads again and re-runs its updater, three times at most. Fields the client can't read (`expose`, `exclude`, `secret`) keep their stored values. It publishes the scope's change notice, narrowed to the key. It writes the store directly, as the resource routes do, so it runs no `reactTo` binding and streams no live delta. Every runtime entry that resolves flows from a registry holds it from the start as a built-in instance (`installBuiltIns`: the inbound host and the BullMQ worker): `get` finds it, `list` never shows it. Each passes the host-level resolver its host is given (the worker takes it as `deps.resolvePrincipal`), so the flow's agreement check (`declarationsAgree`, through `resolveAddress`) reaches the route's verdict.
- **A collection entry** is written by the same `set` with an `entry` in its input, and deleted by the default write flow's `delete` (`{ entry, version }`). Both check the entry matches the pattern, the owner rule (`ownerWriteRefusal`: an owner-writes entry is written only by its owner), then the collection's `canWrite({ key, prev, next, userId, orgId })` (no `prev` on a create, no `next` on a delete), at the version read; a create is version 0, and refused past `maxInstances`. A `stampOrgId` collection's `orgId` is the server's. One writer's entries share one write session per collection. Each publishes on the user or org topic, narrowed to the entry by `noticePathFor` (an owner-private entry's notice names no path).
- **Definition errors** (`defineResource`, `defineResourceCollection`): `runBy` at session scope, with `flowIsolation: true`, or with no `client` config; `runBy: "default"` with a computed `client.data`, `writable: false`, or no `expose`/`exclude`; `canWrite` without `runBy: "default"`; and an org resource on the default write flow with no `canWrite`, which the owner decided (2026-11-11) refuses to start rather than let every member of the org write it. A collection's `runBy` also needs `client: { state: { read: true } }`, and `runBy: "default"` refuses `writable: false` and an eviction policy.
- **`useResource(def, { session })`** (D2) reads a user or org resource or collection through `client.resource(def)` and the scope's live read (no poll of its own); a session one from that session's snapshot. A screen with no `useSession` view passes `{ sessionId }` (FIX-2772 D1): the session's state without its items (`client.sessions.state`), read again through the same live read on the session topic's `resource` notice for that resource. No new route, and no setters: a session resource is written by its flow's actions. `{ all: true }` reads every entry, and a later notice with no ids, a gap, or a failed entry read diffs the manifest instead of listing every value again. `{ newest: true }` reads the newest page and `loadOlder()` fetches the next older one; a notice that names entries merges those entries in.

### React Hooks

```ts
// Single resource — metadata from snapshot, content on demand
const { clientData, fetchContent } = useResource(session, 'soul')

// Convenience hook — fetches content immediately
const { clientData, content, isLoading } = useResourceContent(session, 'soul')

// Collection — metadata from snapshot, per-item content + CRUD actions
const { items, actions } = useResourceCollection(session, 'files')
await items['readme.md'].fetchContent()
await actions.create({ topic: 'spec.md', content: '# New Spec' })
await actions.update({ topic: 'readme.md', content: '# Updated' })
```

Mid-request, `state_change` and `resource_change` stream items signal invalidation — clients should refetch the snapshot on `request.completed`. The `resource_change` projection rides the registry's internal post-mutation seam (`onResourceChanged`); the same seam also drives in-session reactive blocks (`reactTo`) — see [Reactive blocks](../../apps/docs/docs/resources/reactive-blocks.md) and the seam contract in [Resource Collections](./resource-collections.md#reactive-blocks-reactto).

## Canonical Authority

This document is authoritative for resources and client data. See also [flows-and-actions.md](./flows-and-actions.md) and [state-and-scopes.md](./state-and-scopes.md). For full type signatures, refer to the published types in `@flow-state-dev/core`.
