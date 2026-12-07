# Architecture Quick Reference

Compact reference for locked contracts and key decisions. For detailed explanations, see the full architecture docs in `docs/architecture/`.

## Authority Order

1. `docs/architecture/*` — Reference docs (authoritative)
2. `docs/contributing/best-practices.md` — Implementation standards
3. `AGENTS.md` — Process protocol

Conflict rule: more specific reference wins (e.g. `docs/architecture/streaming.md` over a general statement in `overview.md`).

## Locked Contracts (Phase 1)

- Block kinds only: `handler`, `generator`, `evaluator`, `sequencer`, `router` → [Blocks](../architecture/blocks.md)
- Actions are flow-level only (`defineFlow({ actions })`) → [Flows](../architecture/flows-and-actions.md)
- Required caller input: `userId`
- Stream model: item/content lifecycle; no part-envelope model → [Streaming](../architecture/streaming.md)
- Request-stream cursor: `${requestId}:${sequence_number}`
- Request-stream resume paths: both `Last-Event-ID` and `starting_after`
- Session-follow floor: the changes read's `at` (a server time), handed back as `?since=`; no sequence number → [Streaming](../architecture/streaming.md#following-a-session)
- Generator provider boundary: Vercel AI SDK in Phase 1
- `@flow-state-dev/client` required; `@flow-state-dev/react` wraps client (no transport logic)
- Inbound transport contract: `InboundTransportAdapter`, `InboundRequestEnvelope`, `RequestRecord.source`
  → [Inbound Transports](../architecture/inbound-transports.md)
- MCP transport routes: shared mode (default) uses `/api/flows/:kind/mcp`;
  `dedicatedBasePath: true` uses `<basePath>/:kind` with `/mcp` as its implicit
  base. An adapter registers one layout, and outer hosts must forward that
  prefix to the Flow State router.
  → [MCP Server Adapter](../architecture/mcp-server.md)
- MCP per-action session: `ActionMcpConfig.session?: string | { fromInput: string }` (`core`). Default (omitted) → stateless (fresh ephemeral session per `tools/call`). String = mint template (first `*` → random token, else appended); `{ fromInput }` = read the flow `sessionId` from that input field. The MCP adapter derives the dispatch `sessionId` from it (`deriveSessionId`). Flow session key, not protocol `Mcp-Session-Id`; principal still from `resolvePrincipal`. `fromInput` is caller-controlled → single-trusted-principal only until caller-supplied session keys are principal-namespaced (follow-up).
- Action forms: every action shares `ActionCore` (handler `block` + execution policy). Caller-addressed = `ActionConfig` in `flow.actions`; event-addressed (webhook/scheduled) carries the core inline on its transport map and has no HTTP/MCP caller surface (no `internal` flag — the structural fact is the boundary); dispatched (`source: "task"` / `"internal"`) resolves `flow.task.actions` / `flow.internal.actions` by name. Resolution seam: the engine's `resolveEntry(flow, actionName, source, metadata)` (`engine/execution/resolve-entry.ts`) maps every source to a dispatch type (`dispatchTypeOf`) and core's `resolveEntry` reads that type's one map — a namespaced coordinate (`metadata.webhook` / `metadata.schedule.scheduleId`) gated on `source` (set only by adapters) for the event forms, the name for the rest — with **no fallback into `flow.actions` from any type**; an unresolved coordinate is refused by name. Dynamic schedules carry the core on `InboundRequestEnvelope.resolvedActionCore` (transient — not persisted, so durable dynamic schedules don't recover). Dispatched forms: `flow.internal.actions` and `flow.task.actions` (nested under `actions`; the flat spelling is refused) are reached only by a `dispatcher()` block, resolved by `resolveEntry(flow, type, name, coordinate?)` (`core/flow/resolve-entry.ts`) as one `(type, name)` lookup with **no fallback for any type**. `dispatcher()` is a handler sending through the factory-only `DISPATCH_SEAM`; `{ key }` mints/adopts a derived child (`dispatch` namespace), `{ id }` delivers into an existing same-flow same-principal session (with `state`, an absent id is first created there through the same birth and `createCheck` (`via: "dispatch"`) as a `{ key }` child; `create-refused` otherwise), is refused under an external dispatcher unless its job queue adapter supplies a shared lease backend (`JobQueueAdapter.leaseBackend`; then the delivery takes its place on the session's key before enqueue and the job carries it), and is dropped by the incarnation guard if that session was recreated between acceptance and run. `{ from: true }` is the same existing-session delivery, addressed at the seam-stamped sender (`readDispatchStamp` → `from.sessionId`); a request the runtime did not dispatch refuses `no-sender` (a caller-written stamp is not a sender). `settleParentTask` stays the board task's close and is not this path. **Cross-flow:** an `internal` address may carry `flowKind` (`task` may not — `dispatcher()` throws), making it `(type, target, flowKind)`; `defineFlow`'s walk skips it (it holds one flow's maps) and the seam resolves it against the host registry (`RequestHostConstructionInputs.resolveFlow`) — `flow-not-found` for an unregistered flow, `no-entry` for a registered one with no such entry, never a fallback to the sender's map. A cross-flow `{ key }` child takes the **target** flow's `flowKind` and `stateSchema` defaults, roots its **own** lineage (the lineage bucket has no flow in its key, so inheriting would share a `sharedToLineage` cell across flows), and frames the target kind into the child-key material (appended only when cross-flow, so same-flow ids are unchanged). The stamp gains `flowKind` / `flowId` (the resolved instance; addressing is by kind). Not a descendant for `isDescendantSession` → `livenessOf` does not answer for one. `concurrency` lives on `ActionCore` (every entry); the entry a `per-worker` or `{ key }` task dispatcher dispatches to defaults to `queue`. A `task` dispatcher sits in a task board's `workers` under an assignee (`workers: { implement: dispatcher({ type: "task", target, session }) }`); the board binds its id and claim gate (`createTaskGate`) onto the dispatch, and `defineFlow` puts `flow.task.actions[target]` behind that gate and refuses an entry block that declares `sessionStateSchema`. The child settles its task through `ctx.requestHost.settleParentTask` — no `claim` parameter; the fence ticket is re-minted from the task the gate verified.
- Public re-entry: `isPublicReentryAllowed(source, additionalSources?)` (`engine/routes/public-reentry.ts`) is an **allow-list** — `http` / `mcp` / `scheduled` — routed through by retry, continue and resume via `isRequestPublicReentryAllowed`, which also refuses a request in a schedule's session and a dynamic schedule's fire (its handler isn't stored). Anything else gets the not-found shape. Replaces the three per-route webhook deny-lists, which admitted any source nobody named. A host extends it for its own out-of-tree transports with the `publicReentrySources` option on `createFlowState` / `createFlowApiRouter` (carried on `RuntimeConfig`); `webhook`, `task` and `internal` are never openable and `assertPublicReentrySources` throws at router construction if one is named.
  → [Action Forms](../architecture/action-forms.md)
- Scheduled actions: `schedules` config on `defineFlow` (`static` map + dynamic `resolve` hook). `ScheduleConfig = ActionCore & { cron; input?; principal?; ... }` — carries `block` inline (no `action: string`); `defineScheduleBinding` helper. Dynamic resolver via `createResourceCollectionScheduleResolver({ collection, blocks })` maps a persisted `kind` discriminator → block (`defineScheduleCollection` schema field renamed `action` → `kind`). Dispatch route `POST /api/flows/:kind/schedules/:scheduleId/dispatch`.
  → [Scheduled Actions](../architecture/scheduled-actions.md)
- Webhook receivers: `webhooks` config on `defineFlow` (`WebhookConfig` = per-provider `{ on }`, `WebhookSubscriptionConfig`, `WebhookEventBinding extends ActionCore` — the handler lives on `flow.webhooks`, never `flow.actions`), framework-owned `WebhookInboundEvent` (`core`), host-side `WebhookProviderDefinition` (`engine`, carries `verify` + crypto), route `POST /api/flows/:kind/webhooks/:provider`, `source: "webhook"`
  → [Webhook Transport](../architecture/webhook-transport.md)
- Concurrency policy: `concurrency` config on `ActionConfig` (per-action) and `RequestConfig` (flow default, `flow.request.concurrency`). `ConcurrencyConfig = "allow" | "queue" | "reject" | { policy; key? }` (`core`); `ConcurrencyKey = "session" | "user" | "none" | (ctx) => string | undefined`; `validateConcurrencyConfig` rejects reserved `debounce`/`restart` at definition time. v1 policy set is `allow` (default) / `queue` / `reject`. Resolution `action.concurrency ?? flow.request.concurrency ?? "allow"`; default key `"session"` (tenant-namespaced; every dispatch names a session, so a one-off run arbitrates on its own one-off session; a custom key returning `undefined` ⇒ no arbitration ⇒ runs as `allow`). Enforced once at the shared `host.dispatch` seam (every transport inherits it): `reject` claims the key and refuses with `ConcurrencyRejectedError` (409, in-flight `requestId`) before any record exists, through the handle's `accepted`/`finished` on every backend (every adapter also maps a synchronous throw); `queue` defers the run start FIFO behind the key (over-wait ⇒ `ConcurrencyQueueTimeoutError`, 503); the key is acquired+released within one `dispatch` lifecycle, or handed to the enqueued job over a shared backend. Lines live in a `ConcurrencyLeaseBackend` (`take` / `isMyTurn` / `giveBack` / `renew`): in memory by default (in-process / single-instance, external dispatch unarbitrated), or the one `JobQueueAdapter.leaseBackend` supplies, which every process shares; on every backend the place is taken only after the ownership read. Generalizes scheduled `onOverlap` (`skip` ≡ `reject`, `allow` ≡ `allow`).
  → [Concurrency Policies](../../apps/docs/docs/advanced/concurrency-policies.md)
- Default workforce agent kind: the built-in kind id is `agent`. It is on the roster without anyone registering it; a caller that passes `workerFlows: { agent: … }` replaces it outright, and that replacement must declare `kind: "agent"` **and** `cardinality: "collection"` (a plain `defineFlow` is a singleton, whose workers mint and are then refused at registration as `singleton-id-mismatch`).
- Workforce admission rule — one gate, the workforce kit's install (`hireWorkforce`, internal to it): **absent `flow:` means the default; a `flow:` naming an unregistered kind is refused by name, listing the worker flows that were passed.** Never a silent substitution, and adding the implicit default weakens no existing refusal (the mismatched-kind check still applies to `agent`). A worker's skills are stored per worker via `flowIsolation` on the worker's instance id, at user scope — isolation separates the drawers, and an instance-specific seeding path is required to fill them. The user is the session's identity, so a request sends `userId` and the drawer it reaches is that user's.
  → [Default Workforce Worker Kind](../architecture/workforce-default-worker-flow.md)

## Sequencer Surface (21 methods)

`step`, `stepIf`, `map`, `parallel`, `forEach`, `forEachSideChain`, `doUntil`, `doWhile`, `loopBack`, `sideChain`, `sideChainIf`, `waitForSideChain`, `tap`, `tapIf`, `rescue`, `branch`, `stepAll`, `stepAny`, `race`, `exitIf`

- `.stepAll([...blocks])`: run array of blocks concurrently, collect all results as ordered array (like `Promise.all`)
- `.stepAny([...blocks])`: try blocks sequentially in order, return first successful result; throws `AggregateError` if all fail
- `.race([...blocks])`: run blocks concurrently, return first successful result, abort the rest; throws `AggregateError` if all fail
- `.exitIf(condition)`: break out of sequencer chain early when condition is true; auto-await of background work still runs

- `.sideChain(...)`: non-aborting by default
- `.sideChainIf(condition, block)`: conditional variant of `.sideChain()` — dispatches sidechain only when condition is truthy; accepts static boolean or `(ctx) => boolean | Promise<boolean>`; complete no-op when falsy
- `.forEachSideChain(...)`: fire-and-forget fan-out; dispatches each iteration as background work with configurable concurrency (default 16)
- `.waitForSideChain({ failOnError: true })`: promote background failures to terminal request error

→ [Sequencer DSL](../architecture/sequencer-dsl.md)

## Scopes and State

- Hierarchy: `request → session → user → org` → [State and Scopes](../architecture/state-and-scopes.md)
- Bag state ops (all seven): `patchState`, `setState`, `incState`, `pushState`, `setStateRecord`, `deleteStateRecord`, `atomicState`
- Against the resource handles those seven split three ways — shared (`patchState` / `setState` / `incState` / `pushState`), analogue-but-not-equivalent (`atomicState` ↔ `updateState`), and deliberately absent (`setStateRecord` / `deleteStateRecord`). A shared name is not a shared guarantee: on a bag `incState` / `pushState` are the unchecked commutative path, on a resource handle they are version-checked like every other state mutator there → [State and Scopes](../architecture/state-and-scopes.md#cas-and-concurrency)
- Session metadata: `ctx.session.setMetadata({ title?, description?, tags?, metadata? })` — first-class fields, emits `session.metadata.changed` SSE event
- Concurrency: bounded retries on the **version-checked** path only. Bag writes split three ways by hint shape, adapter and scope — genuinely commutative (single-field `incState` / `pushState`; both writers land), unchecked but *not* commutative (single-field literal `patchState`, `setStateRecord`, `deleteStateRecord`; last write wins, both calls still return `true`), and version-checked. The version check is **not** the safety property: `setState` is checked and still discards the other writer's change, because its retry re-applies the same whole state; only multi-field `incState`, the `patchState` updater form and `atomicState` re-run against the winner → [Atomicity Guarantees](../architecture/state-and-scopes.md#atomicity-guarantees) is the canonical enumeration. Through the resource handles, the **state** mutators (`patchState` / `setState` / `updateState` / `incState` / `pushState`, `create` as **create-if-absent**, the delete writers) are version-checked and can be refused — except `create(key, initial, { replace: true })` on a writable collection, which writes at `"any"`, cannot conflict, and overwrites a concurrent writer. On a `writable: false` collection that call uses create-if-absent instead: a missing key creates, and a live row throws the same read-only error as `setState` rather than overwriting; `writeContent` is **not** checked either — `ContentStore.set` takes no version predicate and overwrites
- `getTarget(name)`: state-only escape hatch; resolves nearest-first across dispatched siblings at the current execution level, then falls back to the ancestor parent chain; may return `undefined` or throw `AmbiguousBlockNameError` when multiple ancestors share the same name
- `targetStateSchemas`: typed declaration surface for `ctx.targets.<name>` state handles
- `getBlockOutput(blockDef)`: returns completed output from already-dispatched sibling blocks at the current execution level, otherwise `undefined`
- `getBlockResult(blockDef)`: returns `{status: not_started|running|completed|failed}` for already-dispatched sibling blocks at the current execution level (not ancestor chain), with output/error payload on terminal states

## Dispatched work (child sessions)

- Dispatched work runs in a **child session** (`dsx_` prefix, derived from tenant + principal + parent session + lineage + the session key), not a new scope level; `sharedToLineage` is how a session-scoped resource spans parent and children
- `RequestHost` verbs: `parentTask`, `settleParentTask`, `livenessOf?` (absent when the liveness gate refused), `resumeWait?` (resumes a turn in this session parked on a wait gate; absent without durable execution; the public resume route never resumes a wait gate), `wakes?` (a session's due times, kept in the store), and `waits?` (FIX-2082: deadline bounds, the live depth of a chain of waits, and whether a request has ended; present only with durable execution and wakes). Beside them, the fact `hasWaitSweeper`. Identity is never a parameter
- One wait (FIX-2082): every wait parks on the one wait gate (`parkOnWait`) with a deadline that is a wake and cancels nothing; waits nest at most `MAX_WAIT_DEPTH` (5), counted live from the parked waits. A task is waited on with `getTask({ id, wait: true })`, a dispatched request with `dispatcher({ wait: true })`; `createTask` never waits
- Locality is decided by the effective flow runner (`isInProcessRunner`), **not** by `worker.mode`
- `process-only` constructs no dispatcher → dispatched work runs **in-process and is not durable**
- `dispose()`'s **drain** covers in-process dispatched children only, bounded by `dispatchDrainTimeoutMs` (the old `detachedDrainTimeoutMs` spelling is refused); a queued job is not drained — but closing job processing afterwards waits, unbounded, for any job this process has claimed (`colocated` and `process-only` both consume)
- Shutdown cancels rather than settling, with one exception today: a child still queued behind the concurrency gate is written `aborted` before it ever runs (FIX-1121)
- Recovery is by re-claim, not by lease expiry alone — the next claim takes a lapsed task back as a fresh attempt and the task stays `in_progress` (`errored` only past the abandonment allowance); a sweep marks the request `interrupted`

→ [Dispatched Work](../architecture/dispatched-work.md)

## Streaming

- SSE named events; a request stream orders deterministically by `sequence_number`
- Request-stream replay correctness: persisted items + sequence ordering
- Session stream: resumes from `at` with a read overlap, deduped by `(requestId, item.id)`; no sequence ordering
- Event categories: request/item/content lifecycle, optional `resource.changed`, debug

→ [Streaming](../architecture/streaming.md)

## Block interception (internal-only)

- There is **no** block-middleware system — no `middleware:` on
  `createFlowApiRouter`, `defineFlow`, or `BlockConfig`, no `Middleware`
  export, and no internal composition seam. The public contract was retracted
  and the dormant internal seam removed with it (zero consumers).
- Framework-internal interception flows through `InternalExecutionSeams`
  (`interceptBlockInput` / `interceptBlockOutput` / `interceptNormalizedError`
  / `onGeneratorLifecycle` / `onActionLifecycle`); production runs the no-op
  set. There are no streaming or route seams.
- App authors use lifecycle hooks, `.tap()`, capabilities, the trace system, or
  `errorCapture` instead. See
  [`../architecture/internal-execution-seams.md`](../architecture/internal-execution-seams.md).

→ [Internal Execution Seams](../architecture/internal-execution-seams.md)

## Lifecycle Hooks

Lifecycle points are hooks, each filled with an ordered list of blocks:

| Point | Filled through | When | A fill's failure |
|------|------|------|------|
| `requestStarted` | `request.hooks` | Request begins | Fails the request |
| `actionErrored` | an entry's `hooks` | Terminal failure only | Reported, next fill runs |
| `requestFinished` | `request.hooks` | Always | Reported, next fill runs |
| `blockCompleted` | a block's `hooks` | The block returned | Fails the block |
| `blockErrored` | a block's `hooks` | The block threw (never a suspension) | Reported, next fill runs |

The old `on*` fields and `middleware` are refused by name.

→ [Hooks](../architecture/hooks.md) · [Execution and Errors](../architecture/execution-and-errors.md)

## Package Boundaries

| Package | Role | Key constraint |
|---------|------|----------------|
| `contracts` | Zero-dep shared layer (item taxonomy + leaf types) | Imports no workspace package; declares no dependencies (guarded). `core` re-exports it |
| `core` | Isomorphic builders/types/items | No platform-specific code; value-imports `contracts` |
| `engine` | Execution/runtime/stores/streaming/routes | No dependency on react or client |
| `client` | Transport + session/request APIs | No dependency on engine or react |
| `react` | Hooks/renderers only | Wraps client; no transport logic |
| `testing` | Deterministic harnesses + mocks | Uses core + engine |
| `fsdev` | Run/inspect/scaffold flows | Uses core + engine + testing |
| `apps/devtool` | Inspector app | Public APIs only (client + react) |

→ [Architecture Overview](../architecture/overview.md)

## Utility Blocks

Eleven pre-built factories, exported from `packages/core/src/utility/index.ts`:

| Kind | Factories |
|------|-----------|
| generator | `contextReducer`, `memoryExtractor`, `decomposer`, `summarizer`, `analyzer`, `intentClassifier` |
| handler | `combiner`, `upsertResource` |
| sequencer | `intentRouter`, `sessionTitleGenerator` |
| router | `keyedRouter` |

- Access via `utility.<name>(config)` — returns a standard `BlockDefinition`
- All utilities accept an optional `outputSchema` override
- Handler- and router-based utilities take no `model` (deterministic, no LLM)

Purposes and default models live in the catalog — don't restate them here.

> [Utility Blocks](../architecture/utility-blocks.md) · [Core Utilities (user docs)](../../apps/docs/docs/patterns/utility-blocks/core.md)

## Resources and Client Data

- Concrete resources are persisted, attached to scopes
- Scope state is server-private by default; each scope's `client` block declares what crosses — `expose` (verbatim state fields), at `snapshot.clientData.<scope>.<name>`
- A computed value for a screen is a view (`defineView` in the flow's `views`); a scope's `client.derived` is removed and refused at `defineFlow`, naming views
- Generator context uses `contextFn()` for typed scope access, not raw state dumps
- `defineResource()` for portable resource declarations
- Blocks and flows declare resources via a flat `resources` map (using `defineResource()` values); each resource's `scope` (`"session"` | `"user"` | `"org"`) routes storage. Access at runtime is `ctx.resources.<key>`
- Sequencers collect `declaredResources` from all child blocks automatically
- `defineFlow` merges block-declared resources into the flow's `resources` map; a flow-level entry under a block's accessor must be the same reference, or the build errors
- Same `defineResource()` reference across blocks = no conflict; different references for same name = build-time error
- Collection snapshots emit `count` always and `prefetched` when `prefetchWindow > 0`; per-item `clientData` is gated by `client.state.read`. Lazy reads via `GET /sessions/:id/resources/:ref` and a flow-static manifest at `GET /sessions/:id/manifest` (FIX-427).
- A key segment beginning `~` belongs to an owner-keyed collection, in every app: no other collection reads or writes it, and a key's first one names its owner. An owner-private collection (`ownerPrivate: { param }`) serves the resource only to that owner; an owner-writes collection (`ownerWrites: { param }`) serves it to every reader the scope serves and lets only that owner write it, judged where the run's writes meet the store. A registry that has held either refuses, for good, any flow whose collection in the same scope can reach its keys, and every registry refuses a single resource whose key has a segment beginning `~` → [Resources and client data](../architecture/resources-and-client-data.md#owner-private-collections)

→ [Resources and Client Data](../architecture/resources-and-client-data.md)

## Definition of Done (Phase 1)

- All package contracts compile + match canonical docs
- Tests pass across packages
- Example flows run with item-first streams + explicit `userId`
- CLI commands work end-to-end
- Dev tool runs actions, streams live, replays with both resume modes
- No residual legacy part-model terminology
