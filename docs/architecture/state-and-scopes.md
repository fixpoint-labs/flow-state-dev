# State and Scopes

Flow State Dev manages state across four hierarchical scopes, each with typed state operations. Concurrency control is compare-and-swap on most writes and deliberately absent on a set of blind ones, not all of which compose — [Atomicity Guarantees](#atomicity-guarantees) is the single statement of which is which.

## Scope Hierarchy

```
request → session → user → org
  (per request)  (per session)  (per user)  (shared)
```

- **Request**: Ephemeral, exists for one action execution
- **Session**: Persisted, user-bound, carries conversation history
- **User**: Persisted, spans sessions, holds user preferences/resources
- **Org**: Persisted, shared across users

**Phase 1 policy:** User context is required for all flow execution, and every request names its session from the first write of its record. A caller that knows its conversation passes its id; one that names none is refused before anything is written (`400 session-required` over HTTP, `SessionRequiredError` from `runAction` and `host.dispatch`). A one-shot send passes `oneOffSessionId()` (`@flow-state-dev/core/helpers`), the only place a one-off `ephemeral_` id is made; the webhook route, the scheduled endpoint (`per-fire`) and the MCP adapter call it themselves for a run with no session. The prefix is for display only (the navigator folds one-off sessions by it).

**Requests recorded with no session.** Records written before this rule may have no `sessionId`. They stay readable and stoppable: a stop finds their gates and settles a parked one `aborted` without running it. Running one again is refused by name with `LegacySessionlessRequestError` (`legacy-sessionless-request`, a `409` over HTTP): a resume, a continuation, a recovery retry, a wake and the retry route. A queued BullMQ job with no session is settled failed under that name and not retried. Read types keep `sessionId` optional for these rows (`context/record-session.ts`).

## State Operations

**Scope state reads with its schema's defaults.** `ctx.session/user/org.state` is typed `z.infer` of the flow's scope `stateSchema`, so the runtime fills in a default for every defaulted field the stored record lacks (`context/scope-state-defaults.ts`). It runs on every read of a stored record: the load at request start, the record a delta write or a CAS conflict hands back (`createScopePersist`, `createScopeReread`), the `/state` projection's `clientData`, and the session listing's exposed fields. It only fills, with one exception: a present value that fits its schema is kept as stored (no transform or coercion on read), and keys the schema does not declare, at the top or inside a declared object, are kept, because a user or org record is one blob shared across flows (see [Cross-Flow State](#cross-flow-state-shared-vs-isolated)). A strip-mode parse would delete another flow's keys on the next save. Each top-level field is parsed on its own, so one field that fails its schema does not stop the others getting their defaults. The exception: a present top-level value that fails its schema (a record older than the schema) is abandoned. It reads as its field's static default, or as no value when the field has none, and the next full-record write drops it. Inside a declared object only the failing children are abandoned, each the same way, so its valid siblings and undeclared keys stay, and inside a declared array only the failing elements go, so a stored list never reads as unset, unless what survives breaks the array's own rules (a length rule), when it goes whole; a refined or strict object that fails goes whole. Old shapes are not migrated or tolerated before 1.0, and only the field goes, never the whole record. An absent field that fails (a session created half-filled on purpose) stays absent, and a field that declares a factory or a `z.lazy` is never parsed, so it can't be shown to fail and reads as stored. A filled value never comes from a transform's output: the fill walks the declared schemas (objects by key, arrays by element, records by value, through `.optional()` / `.nullable()` / `.readonly()` / `.default()`, and a transform through its input schema only), and leaves a union, intersection or other composition as stored, so a default inside one may stay unfilled but is never wrong. Defaults are not written back on their own; they reach the store with the next full-record write. The schema a read fills from is the flow's merged one: at `defineFlow`, the flow's own `stateSchema` for each scope is merged with every `sessionStateSchema` / `userStateSchema` / `orgStateSchema` its reachable blocks (tool edge included) and their mixins declare (`helpers/scope-state-merge.ts` in core, kept on the instance as `scopeStateSchemas`), so a field only a block declares reads its default with no restating on the flow. Which schema each operation uses: writes (a new session's initial state included) validate against the flow's own `stateSchema`; reads fill defaults from, and readonly fields are read off, the merged one (`scopeStateSchema(flow, scope)` in the engine). The merge never rebuilds a leaf field and never calls a default factory: a field it can't compare by structure (a constrained or refined type, a default factory) agrees only with the same schema object. A read fills static defaults only and never runs a default factory, so one stored record always reads one value: a field a factory would fill stays missing on read. A top-level field whose schema declares a factory default or a `z.lazy` anywhere is read exactly as stored, never parsed, so a static default nested inside it does not fill; a `z.lazy` in a block, mixin or user/org declaration is refused at `defineFlow`. A factory default runs in one place, a new session's birth, which parses the flow's own session schema. So a factory a block or mixin declares, unless it restates one of the flow's own session factories, would never take effect, and `defineFlow` refuses it by name; in user and org scope every factory is refused, the flow's own included, since nothing ever runs one there. Static defaults are allowed everywhere. The merged schema's root is always the bare object: a root `.default()` or `.optional()` on a state schema means nothing to a scope record, and `getReadonlyStateKeys` reads through one, so a wrapper never hides a readonly key. Two declarations of one field that differ in type (`.nullable()` included) or in default refuse the flow at `defineFlow`, naming the field and both declarers; identical declarations, new fields at any depth, and a default on one side only merge quietly. At server registration the flows' merged user and org schemas are held to the same rule against each other ([Cross-flow schema registry](#cross-flow-schema-registry-default)); session schemas are never compared across flows.

Each scope provides the same set of atomic operations via `ScopeStateOps<TState>`:

```ts
// Merge partial updates into state
await ctx.session.patchState({ messageCount: count + 1 });

// Replace entire state
await ctx.session.setState({ mode: "edit", messageCount: 0 });

// Atomic increment (safe for concurrent writes)
await ctx.session.incState({ messageCount: 1 });

// Push to an array field
await ctx.session.pushState("tags", "new-tag");

// Set a key in a record field
await ctx.session.setStateRecord("preferences", "theme", "dark");

// Delete a key from a record field
await ctx.session.deleteStateRecord("preferences", "theme");

// Custom atomic transform (CAS-guarded)
await ctx.session.atomicState((state) => ({
  ...state,
  messageCount: state.messageCount + 1,
}));
```

### Atomicity Guarantees

The verbs do not share one guarantee, and the split is by **hint shape and adapter capability**, not
by verb name. `createScopePersist` computes `expectedVersion: "any"` from the commutative hint alone,
before any store lookup, and only when the adapter advertises the matching delta verb; otherwise it
falls through to a full-record `set` at the **held** version.

Every unchecked verb applies store-side against the record as found rather than against a snapshot
the caller is holding, so **writes to unrelated paths all survive** — no writer clobbers a field it
did not name, which a stale full-record `set` would. That is the shared guarantee, and it is
narrower than "no lost updates". On the **same** path the unchecked set splits in two, and what
separates them is whether the hint carries a *delta* or an *absolute* value.

- **Unchecked and genuinely commutative, so both writers land** (on an adapter advertising the
  verb): `pushState`, and
  `incState` given a **single** field. The hint carries the delta itself — `hint.delta` for
  `incField`, `hint.values` for `pushToArray` — so the store adds to, or appends to, whatever it
  finds. Two concurrent writers to the same field both survive; for an append, order affects
  position only. A field holding the wrong kind of value is refused, not coerced: `incField` throws
  unless the field is a number, absent or `null` (the last two start from `0`), `pushToArray`
  unless it is an array or absent, and the record is left untouched. The container's own mutator
  applies the same `incState` and `pushState` refusals, so a multi-field call or a scope with no
  store refuses too.
- **Unchecked but *not* commutative** (same adapter condition): `setStateRecord` and
  `deleteStateRecord` always, and `patchState` given exactly one **literal** field. The hint carries
  no delta — `createScopePersist` reads an *absolute* value out of the mutator's `nextState` to send
  with `patchField`, and `deleteField` sends the path alone — so on the same key the store
  overwrites rather than composes. **Last write wins, the first value is gone, and both calls return
  `true`**: neither writer is told a race happened. Use `atomicState`, or the `patchState` updater
  form, when a same-path update has to read what is already there.
- **Version-checked:** multi-field `incState`, multi-field `patchState`, the `patchState` updater
  form, `setState`, and `atomicState`. These can raise `ConcurrentModificationError` on retry
  exhaustion. **The version check is not the safety property** — it decides whether a race can be
  reported, not whether you keep the other writer's update. What the mutator does on retry decides
  that, and the five do not agree. `setState`'s mutator is a constant, so its retry re-applies the
  **same whole state** and discards the winner's change outright — checked, the most destructive
  verb here, and the one whose name most invites reaching for it. Multi-field
  `patchState` merges its fixed values onto the refreshed state, so unnamed fields survive and named
  ones overwrite. Multi-field `incState`, the updater form and `atomicState` **re-run** against the
  winner's state, so they genuinely merge.
- **Adapter capability decides the first two bullets, and it varies by scope as well as by adapter.**
  For **session / user / org**, the memory, SQLite and Postgres stores advertise all four delta
  verbs; the **filesystem** stores advertise `patchField` / `incField` / `pushToArray` but **not**
  `deleteField`, so `deleteStateRecord` alone falls back there. For **request** scope no shipped
  adapter advertises `deleteField` at all — memory, filesystem, SQLite and Postgres each expose only
  the other three on their request store — so `ctx.request.deleteStateRecord` takes the fallback on
  every adapter we ship.
- **The fallback is not the version-checked path, and it fails silently.** It does send the **held**
  version, but nothing retries it: `runDurableMutation` branches to `runCommutative` on the hint
  *before* any store call, and `runCommutative` calls persist exactly once. On a version mismatch
  the store returns a conflict, `runCommutative` returns a bare `false`, and that is the whole
  outcome — **no retry, and never `ConcurrentModificationError`**. The `false` is also
  indistinguishable from the one the [no-op guard](#no-op-guard) returns when the write matched
  current state. So a `setStateRecord` or `deleteStateRecord` that quietly fails to land is the
  symptom to recognise: check whether that scope's adapter implements the verb before hunting for a
  race.
- **Unchecked is not immune.** Every shipped delta store refuses a **missing record** before it
  compares versions, `"any"` included — so a commutative write racing a record delete is still
  refused. Skipping the version check buys freedom from *concurrent state writes*, not from
  deletion.

`patchState`/`setState` are not automatically commutative in their general form — reach for
`atomicState` for a custom concurrent transform over multiple fields.

### No-op guard

Every write helper compares the proposed next state against the current state via structural equality. When the mutation produces a value deep-equal to the current state, the framework suppresses the persist call and the corresponding `state_change` SSE emission, and the helper resolves to `false` instead of `true`. CAS retry semantics are preserved — only the commit phase is short-circuited.

On the CAS path (`runWithCAS`) "current state" is the container's cached read, which another writer may have replaced, so the skip is verified first: the scope's `reread` loads the stored record, and the write is skipped only when the stored version is still the one the container holds. If it moved, the container is refreshed and the mutator re-runs against the stored value, as after a conflict — a deliberate write that only equals a stale cache lands. The commutative path (`runCommutative`) still compares against the cached read alone.

Comparison rules: `Object.is` for primitives (NaN equals NaN; +0 != -0), recursive structural equality for plain objects/arrays, `Date.getTime()` for dates. Non-JSON shapes (Map, Set, RegExp, functions) raise `TypeError` — state must be JSON-shaped.

### Transient state slots

A sequencer's `stateSchema` can mark individual top-level fields with `transientSlot()` from `@flow-state-dev/core`. Transient slots:

- Hold their value in memory across the sequencer's run (readable via `ctx.sequencer.state` from later steps).
- Do **not** emit `state_change` items on the SSE stream.
- Do **not** appear in `state_snapshot` payloads, so they never enter the durable checkpoint store and reset to their schema default on resume.

Apply `transientSlot()` last in the schema chain — after `.optional()`, `.default()`, etc. — so the marker sits on the outermost schema instance referenced by the parent ZodObject's shape. Mixed patches (transient + non-transient) emit a `state_change` whose delta carries only the non-transient keys.

## CAS and Concurrency

Every persisted scope state is versioned. Writes provide an expected version; mismatches trigger optimistic retry.

**Scope stores can also require a record to be absent.** `set(id, record, "absent")` writes only when nothing exists at that id, and returns the ordinary conflict — carrying the winner's record — when something does. It exists because a `get`-then-`set` cannot decide a create race: nothing stops a second writer landing between the two calls, and `set` is an upsert, so both writers won and the second silently overwrote the first. Deriving an id from the work it belongs to does not help; two requests deriving the same id is exactly the case.

The sentinel is a word rather than a number because **`0` was already taken here.** Scope records are created *at* version `0`, so a v0 record is live, and `expectedVersion: 0` means "stored at version 0" — the first CAS write of every new session, user and org depends on it. That is the opposite of resource state below, which starts its versions at `1` and spends its `0` on create-if-absent.

`ResourceStateStore.set` honours `"absent"` too, with the same meaning — "no record exists" — but it is **not** an alias for that store's `0`. A tombstone is a record, so `"absent"` refuses one where `0` admits it, and that gap is what lets the resource side tell a never-written key from a deleted one. `delete` still rejects the word, since `0` already answers "no live row, so the terminal state holds."

Scope `delete` is a hard delete with no tombstone, so a recreated id may reuse versions — stated rather than defended. The scope store's versions detect concurrent modification; they are not an identity, and nothing in the framework treats them as one.

**Resource state is versioned too.** The four scopes above hold one state record each; resource state lives in `ResourceStateStore`, keyed per resource, and was originally modelled on `ContentStore` as plain last-write-wins. That model is wrong for structured state concurrent workers read-modify-write, so the store contract is now compare-and-swap: `set` and `delete` take an `ExpectedVersion` and return a `SetResult`, and the three reads carry the version alongside the state.

`0` means *no live row*, so it is create-if-absent and a tombstone satisfies it — that is what explicit recreation after a delete rides on. `"absent"` is the stricter form: no row **at all**, so a tombstone conflicts. A numeric expected version must be a non-negative integer; anything else throws, since the union admits values the contract has no meaning for, and a mistake at the call site is not a lost race to report as a conflict. Deletes mark a `lifecycle` column rather than removing the row, retain the version, and drop the payload; `deleteAll` bulk-marks the scope. Reads filter to `live`, so a tombstone is indistinguishable from an absent key to callers.

Which of the two a write asks for is decided by intent, not by the caller: an explicit `create()` writes at `0`, and a `patchState` / `setState` / `updateState` writes at the version its context observed — or at `"absent"` when it observed none. Reads cannot make that distinction (both a tombstone and a never-written key read as absent), which is exactly why it has to be made inside the atomic compare-and-swap rather than by looking first.

**Retention is the guarantee.** Versions are never reused, and a tombstone keeps its version, so an observer from before a delete can never match the row that replaces it — at key altitude and at scope altitude alike. Nothing ages a tombstone out: no sweep, no timer, no retention window. The cost is one row per deleted key, in every scope.

**A scope's re-creation is where that stops applying.** The two stores disagree about a reused id on purpose, and the disagreement has to be resolved somewhere. Scope `delete` is a hard delete, so a session id is genuinely free the moment its record is gone; resource state tombstones, so the same id still carries refusals. Left alone, those refusals outlive the session that earned them, and the next session under `chat-42` finds every **static** resource permanently unwritable — a static reference has no create-if-absent verb to fall back on the way a collection instance does. So `purgeTombstones` clears them, and the engine calls it at exactly one kind of moment: when a session record is *created* under that id — never when one is deleted. Three paths create one (the create-session route, a first action reaching `ensureSessionRecord`, and a child session the dispatch seam mints), and each reclaims **immediately before** its create-if-absent, having first checked that no record exists. While a session is merely gone, its tombstones are still doing their job.

The ordering carries the weight, because there is no transaction across the two stores. Creating first and reclaiming second would leave a committed session record sitting on intact tombstones whenever the reclamation failed or the process died between the two — and nothing retries it, since a second create answers 409 and an action-driven create adopts the record without reaching the reclamation. That session's static resources would be bricked for its whole life, which is the original defect made permanent. Reclaiming first commits nothing until it has succeeded, so a failure at either step leaves no record and the retry starts clean.

**Known limit: the reclamation is not fenced against a concurrent creator.** Two creators can both read the id and both find nothing; the winner creates the session, its request deletes resource `R`, and the delayed loser then reclaims — removing the winner's tombstone before losing the session CAS itself. The next ordinary `patchState` on `R` holds no version, writes at `"absent"`, finds no row, and brings `R` back. That last step is not a rare actor: every fresh request legitimately holds no version, so the exposure is a deleted resource returning on the next normal write. The existence check narrows this to a genuine create race but cannot close it, because there is no cross-store transaction.

Closing it needs a **scope generation**, which is already tracked and specced as FIX-1000 ("A create racing session deletion lands in a purged, caller-reusable scope — fence the scope generation"). That is the one remedy: don't reach for a second primitive, and in particular not for `lineageId`, which is a lineage address (FIX-1068) answering a different question. Until that lands, both orderings have a door, and reclaim-first is the one whose door is recoverable.

It removes tombstones only, never a live row — state written under a scope id before that scope's record exists is a real pattern, and a blanket purge would silently delete it. What it does give up is the ABA guarantee *across* incarnations: a reclaimed key's version restarts at `1`, so a straggler from the previous session holding version `N` can match a row in the new one. That window opens only after a deliberate re-create under a reused id, and closing it is the same open problem `deleteAll` already has with a create of a never-existed key — both need a scope generation rather than a per-key predicate.

Resource state does **not** reuse `runWithCAS`, and the reason is policy rather than shape. It has its own driver (`stores/resource-cas.ts`), placed at the registry's read/mutate seam rather than at the persister: the persister is value-only, and by the time a write reaches it the caller's intent has already been materialized into an object, so a retry there could only overwrite a concurrent writer's field. The driver takes each write op's real mutator and re-runs it against refreshed state.

Five of `runWithCAS`'s decisions do not transfer: a conflict against a tombstone and a losing create-if-absent are **terminal** here rather than retryable, cancellation is honoured, and nothing on the commutative path is inherited. One that does: both drivers suppress a no-op only against a re-read version. **The policy table lives in one place — the `stores/resource-cas.ts` module header** — beside the code it governs and with the source citations that go stale the moment `cas.ts` is edited. Read it there rather than a copy; `cas.ts` carries the matching pointer back, so a reader arriving at either driver can see there are two and why.

The trap worth knowing at this altitude: `createScopeStateOps` lives in `state-container.ts`, and four of its seven ops — `patchState` / `setState` / `incState` / `pushState` — carry exactly the names the registry's resource ops carry. Reaching for the scope ones is the natural move and the wrong one, because the shared name is not a shared guarantee: for `incState` / `pushState` the two sides disagree about whether the write is version-checked at all, which the split below works through. The same goes for `createScopePersist`, which downgrades `expectedVersion` to `"any"` for commutative hints on adapters advertising a delta verb.

**How the seven bag ops line up against the resource handles.** They are not seven ops with no resource counterpart; they split three ways:

- **Shared** — `patchState` / `setState` / `incState` / `pushState`, declared on both `ResourceContext` and `ResourceRef`.
- **Analogue, not equivalent** — `atomicState` corresponds to `updateState`, and the two are *not* interchangeable. `atomicState` returns a partial that is shallow-merged; `updateState` returns the whole next state, which is re-parsed against the resource's `stateSchema`, so a field the callback omits does not survive.
- **Deliberately absent** — `setStateRecord` / `deleteStateRecord`, because a resource *is* the per-key row and the storage key already does that addressing.

A shared name is not a shared guarantee, and `incState` / `pushState` are where that bites. On a scope bag they are the unchecked commutative path: the delta itself goes to the store, so both writers land and neither can be told a race happened. On a resource handle they carry a version like every other state mutator there — the driver re-runs the delta against refreshed state, so both writers still land, but the write can exhaust the retry budget and raise, and it is refused outright against a tombstone. Every resource *state* mutator is version-checked; `writeContent` is the exception, and it carries no version predicate at all.

**Error taxonomy — the write path reports what actually happened**, which is this epic's whole thesis pointed at its own store. Three distinct states must not collapse into one error:

| Situation | Reported as |
|---|---|
| No live row (a declared resource living on its schema default, or a deleted one), mutator asks for no change | **Not an error** — a verified no-op. Nothing was written, so nothing can have been revived |
| A mutation reaches a tombstone — whether it held a live version and lost it, or never held one at all | `ResourceDeletedError`, terminal |
| A create-if-absent lost its race | `ResourceAlreadyExistsError`, terminal, **carrying the winner's row** so the first-touch APIs can finish as a read |
| A delete's version check failed against a **live** row (deleted and recreated under us) | `ConcurrentModificationError` — nothing was deleted, so a deletion error would report the opposite |
| Retry budget exhausted | `ConcurrentModificationError` |

**Which writers carry a version, and which deliberately do not.** The list is a search result rather than a judgement — the store's mutating surface is three methods on one named field, so `grep -a "resourceState[?.]*\.\(set\|delete\|deleteAll\)(" packages/*/src` decides it. (The `-a` matters: `resource-registry.ts` carries a NUL byte, so plain `grep` reports it binary and prints nothing.)

Version-checked, through the driver above:

- every registry write op — single-resource and collection-instance `patchState` / `setState` / `updateState` / `incState` / `pushState`, plus `upsert`'s patch path
- `create()` at `expectedVersion: 0`, terminal on conflict
- both delete writers, `collection.delete()` and `evictInstance`, at the version the context observed

Deliberately unconditional, each for a stated reason rather than because it was missed:

- **`create({ replace: true })`** writes at `"any"` on a writable collection. It is an explicit overwrite of a key the caller has decided it owns; opting out of the version check is the posture being requested. A `writable: false` collection does not take this path: replace there is create-if-absent, so a missing key creates and a live row is the read-only refusal, including when this context's cache still shows the key after another context deleted it
- **`deleteAll`** takes no expected version at all. It is a scope operation, not a key operation — a bulk lifecycle mark over every live key
- **the two seed helpers in `@flow-state-dev/testing`** pass `"any"` when priming a fresh scope, where no concurrent writer exists by construction
- **scope state** — `session` / `user` / `org` drive `runWithCAS` directly. Request scope runs that same driver under `withScopeLock` (`serialize: true`), so a same-process fan-out serializes rather than exhausting the retry budget, and the budget stays for a writer the queue cannot see. `createScopePersist` still downgrades to `"any"` for commutative hints on adapters advertising a delta verb, as described above

The collection-resource HTTP routes write this store directly, outside the registry and its queue, so they carry their own versions and surface a conflict to the client rather than retrying it. Their request/response contract — including when a caller sees a 409 — is [the resource client reference](./resources-and-client-data.md)'s, not this document's.

Cancellation uses the request's **background** abort signal, not the transport signal. The transport signal fires on client disconnect, which must not abandon the writes of a `.sideChain()` task the request is still running; and there is no per-scope signal available at this seam anyway, since persisters and `ResourceRef`s are built once per context while `ctx.signal` is per execution scope.

Two orderings are load-bearing and quiet when regressed. `create()` defers its `maxInstances` eviction until **after** the CAS write commits — evicting first lets a create that loses its race still tombstone an unrelated instance, so the caller gets an exception *and* a net loss. And the first-touch APIs translate a terminal already-exists into their own contract rather than surfacing it: `getOrCreate` returns the winner's instance, `upsert` applies its update as a patch.

**What per-key CAS honestly does not close**, recorded so this is not read as full coverage: a create of a *previously-absent* key racing `deleteAll` still lands, because `expectedVersion: 0` is satisfied by a key that never existed and a bulk mark only touches rows that already exist. That is a cross-key invariant, and no per-key predicate expresses one. The `maxInstances` cap is the same shape — a read-then-act on a set.

Per-adapter guarantee: real CAS on memory, SQLite and Postgres; the filesystem adapter compares under a per-key mutex on the store instance, which closes the in-process race and not a cross-process one.

```ts
// The framework handles CAS internally. You just use the ops.
await ctx.session.patchState({ count: newCount });
// If another concurrent write bumped the version, the framework retries with bounded retries.
```

On retry exhaustion, a `ConcurrentModificationError` is thrown.

### Container contract

- The per-request `MemoryStateContainer` returns its internal state reference from `read()` without copying — callers MUST treat the result as immutable.
- All in-tree scope ops respect this by spreading into a fresh object (`{...state, foo: bar}`) before mutating.
- This was previously a deep clone on every read; FIX-405 removed the clone from the CAS hot path. The size-estimate warning that surfaced 10KB+ payloads was also removed — it ran inside the CAS loop on every attempt.

**Concurrency guidance:**
- Avoid read-modify-write patterns inside `parallel`/`forEach` unless using atomic ops
- Prefer `incState` and `pushState` for concurrent counters and appends — those compose store-side
  even against the same field. `setStateRecord` is safe across **distinct** keys and last-writer-wins
  on the same key. Which forms skip the version check, and on which adapters and scopes, is
  [Atomicity Guarantees](#atomicity-guarantees) — read it before relying on any of them. None of
  them survives a concurrent record **delete**: a missing record is refused before versions are
  compared, so these verbs protect against competing writers, not against the record going away
- Use `maxConcurrency` on `parallel`/`forEach` when shared state writes are unavoidable
- Resource-collection instance writes (`create` / `setState` / `patchState` / `updateState` /
  `incState` / `pushState` / `getOrPatchState` / `writeContent`) commit per key and update the
  per-scope cache in place
  (FIX-744), so distinct-key writes from concurrent `parallel`/`forEach` branches all survive into
  the same-request view — a convergence `.list()` after a fan-out sees every instance. **Same-key
  concurrent writes do not share one rule, and what the writer supplies decides which one it gets.**
  The state mutators run through the version-checked driver, which refreshes and re-runs the op's
  real mutator on conflict: a writer supplying a **whole value** is last-writer-wins on the fields
  it names, while one supplying a **derivation or a delta** is re-run against the row it commits
  against, so both writers land. `updateState`, `incState` and `pushState` are the second kind —
  the callback derives the next state from the current one, and the two delta verbs re-apply their
  delta to it, so two concurrent increments or appends both land. `setState` and `patchState`
  supply fixed values, so the fields they name are last-writer-wins. `getOrPatchState` is a
  first-touch memoize rather than an updater — it patches a single key only when that key is absent
  — so it follows `patchState`, not `updateState`; concurrent callers for one key inside a request
  are single-flighted. `writeContent` carries no version predicate at all — `ContentStore.set`
  creates or overwrites — so it is last-writer-wins outright. It also has no no-op skip: every call
  writes, even when the body equals what this request last read or wrote, because that copy may
  already be stale. A `writeContent` that resolves means the store held that body at commit.

### Delta verb routing (FIX-405)

The framework routes scope-state ops through the cheapest available write path on each adapter. Single-field patches map to native atomic ops (Postgres `jsonb_set`, future Upstash `HINCRBY`, future Mongo `$inc` / `$push`); multi-field patches fall back to a full-record `set`.

| Scope op | Shape | Routes to | Version check |
| -- | -- | -- | -- |
| `patchState({ foo: value })` | Single own-property, non-function value | `patchField` | skipped (`"any"`) |
| `patchState(key, updater)` | Keyed-updater form | `patchField` | **checked** |
| `patchState({ foo, bar })` | Multi-field | `set` | checked |
| `patchState({ foo: () => ... })` | Function value | `set` | checked |
| `setState(value)` | Full replacement | `set` | checked |
| `incState({ field: delta })` | Single numeric field | `incField` | skipped (`"any"`) |
| `incState({ a: 1, b: 1 })` | Multi-field | `set` | checked |
| `pushState(field, value)` | Always | `pushToArray` | skipped (`"any"`) |
| `setStateRecord(field, key, value)` | Depth-2 path | `patchField` | skipped (`"any"`) |
| `deleteStateRecord(field, key)` | Depth-2 path | `deleteField` | skipped (`"any"`) |
| `atomicState(mutator)` | Any | `set` | checked |

**The storage verb and the version check are two decisions, not one.** `patchState(key, updater)` is
the row that makes the difference visible: it routes to `patchField` exactly like a literal
single-field patch, but it reads the current value to compute the next one, so it keeps the held
version and can be refused. A row marked *skipped* also falls back to `set` at the held version
wherever the adapter does not advertise its verb — see [Atomicity Guarantees](#atomicity-guarantees)
for which those are.

**Why multi-field patches stay on `set`:** decomposing `{ a: 1, b: 2 }` into N `patchField` calls would bump the version counter per field, multiply CAS-retry exposure under contention, and make intermediate states visible to concurrent readers. A single `set` preserves single-version semantics for one logical mutation. The cost (whole-record UPDATE) is identical to today's behavior — no regression.

**Capability advertisement:** the delta verbs are optional on the `Store` interface. `createScopePersist` feature-detects per call, so a store that does not implement the verb a hint names receives a full-record `set` at the held version instead, transparently. Every adapter that ships today — in-memory, filesystem, SQLite, Postgres — implements `patchField` / `incField` / `pushToArray`. `deleteField` is the uneven one; [Atomicity Guarantees](#atomicity-guarantees) above records which stores carry it. Future Upstash and Mongo adapters ship the verbs as required.

**Resource content writes do not bump scope record version.** Resource content is persisted via `ContentStore`, separate from the scope record. Content writes do not update the scope record's `version` or `updatedAt` fields. The scope record version reflects state and metadata changes only.

## Scope Handles

Each scope is accessed through a typed handle on `BlockContext`:

```ts
// Request scope (always available)
ctx.request.state          // Readonly<TRequestState>
ctx.request.patchState()   // + all ScopeStateOps

// Session scope (always available in Phase 1)
ctx.session.state          // Readonly<TSessionState>
ctx.session.metadata       // Readonly<SessionMetadata> (title, description, tags)
ctx.session.items          // SessionItemViews (client/llm views)
ctx.session.getJournal()
ctx.session.setMetadata()

// User scope (always available in Phase 1)
ctx.user.state             // Readonly<TUserState>

// Org scope (optional)
ctx.org?.state             // Readonly<TOrgState>

// Flat resource registry (every declared resource, any scope)
ctx.resources              // ResourceRegistry — keyed by accessor, routed by resource.scope
```

### Partial State Schemas

Blocks declare only the state fields they need — not the full flow-level schema:

```ts
const incrementCounter = handler({
  name: "increment-counter",
  sessionStateSchema: z.object({ messageCount: z.number().default(0) }),
  // This block only sees/types messageCount, even if session has more fields
  execute: async (input, ctx) => {
    await ctx.session.patchState({ messageCount: ctx.session.state.messageCount + 1 });
    return input;
  },
});
```

This keeps blocks portable and self-documenting about their state dependencies.

## Session Items and Messages

Sessions provide two audience-specific views on accumulated request items:

```ts
// Client view: items visible to the UI
ctx.session.items.client()
ctx.session.items.client({ limit: 50 })

// LLM view: messages suitable for model context (async)
await ctx.session.items.history()
await ctx.session.items.history({ limit: 20 })
await ctx.session.items.history({ limit: { tokens: 20_000 } })
```

The history view converts the items of completed requests with `history: true` into `{ role, content }` message pairs for model context assembly. A request its host died in (`interrupted`) counts too, with only its settled items: the message that started it and the tool calls that finished are part of the conversation, a call the kill cut off is not. Two interrupted requests are left out: one still parked on a gate that drives it again (pending, or resolved and owed a re-drive), as with a `suspended` one, and one a `/retry` re-ran under a new id (`metadata.retryOf`), since the retry is the turn. Session retention reads the same statuses and the same parked rule (`execution/past-turns.ts`), but not `retryOf`.

A request waiting on a call is the exception to "still parked is left out". A call is a wait gate bound to a request it started (`dispatcher({ wait: true })`, or a Workforce worker's wait on a message's answer). A request parked on one gives its session back, so another turn can run there first, such as a message from a task it filed. That turn reads the waiting request as far as it got: its settled items (the message that started it, the tool calls that finished), then a line the read builds, never stored, saying what it still waits on: its parked tool calls that history shows, or just "a call". The parked call and its failed-looking result are dropped together, so every tool call a model reads still has its result. This holds whether the waiting request is `suspended` or `interrupted` with that gate still pending. Any other open request stays out: a stop for the user, whose answer resumes the turn reading the session as it left it, a wait on a task, and a request still running. `items.turns()` lists a waiting request as not settled, so a history summary keeps it pending instead of folding it, and once a summary's mark has moved past it, `history({ afterRequestId })` leaves it out until it settles. The rule is one read, `context/settled-turns.ts`, which the history window, `items.turns()` and another session's `RequestSessions.history` all go through.

## Session Journal

Append-only log for session-level notes:

```ts
await ctx.session.appendJournal({
  text: "User switched to edit mode",
  source: "mode-router",
  tags: ["mode-change"],
});

const entries = await ctx.session.getJournal({ limit: 10 });
```

## Session Metadata

Sessions carry first-class `title`, `description`, and `tags` fields alongside the free-form `metadata` bag. These fields are mutable after creation, enabling richer session management UIs without polluting workflow state.

### Creating sessions with metadata

```ts
// Via the client (`fsd` from createClient; the user is the client's)
const session = await fsd.flow("my-flow").createSession({
  title: "Planning session",
  description: "Sprint 12 work breakdown",
  tags: ["planning", "sprint-12"]
});
```

### Reading metadata from a block

```ts
const { title, description, tags } = ctx.session.metadata;
```

`ctx.session.metadata` is a live getter backed by the in-memory session record — no database round-trip. It reflects any `setMetadata` calls made earlier in the same request.

`SessionMetadata` exposes the three first-class fields (`title`, `description`, `tags`). The free-form `metadata` bag is write-only via `setMetadata` and is not exposed on the read property to avoid `ctx.session.metadata.metadata` confusion.

### Updating metadata from a block

```ts
await ctx.session.setMetadata({
  title: "Updated title",
  description: "New description",
  tags: ["updated"],
  metadata: { custom: "value" }   // merges with existing metadata bag
});
```

`setMetadata` persists the changes to the session store and emits a `session.metadata.changed` event on the request SSE stream. Connected clients see updates in real-time.

### Updating metadata externally

```
PATCH /api/flows/sessions/:sessionId/metadata
Content-Type: application/json

{ "title": "New title", "tags": ["tag-a", "tag-b"] }
```

Fields are merged (last-write-wins). Only the fields you include in the body are updated.

### Auto-generating session titles

The `sessionTitleGenerator` utility block reads recent conversation messages and asks the LLM for a short title. It is designed for use as a `.sideChain()` background block:

```ts
import { utility, sequencer } from "@flow-state-dev/core";

const autoTitle = utility.sessionTitleGenerator({
  name: "auto-title",
  model: "openai/gpt-6-luna"
});

const pipeline = sequencer({ name: "chat", inputSchema })
  .step(mainGenerator)
  .sideChain(autoTitle);     // runs in background, sets session title
```

Internally it is a sequencer with two steps: a generator that produces the title, and a handler that calls `setMetadata` only if the title has changed. The whole block is marked `transient: true` so it produces no visible items in the stream.

`ctx.session.items.history()` includes items from the current in-flight request, so the title generator sees the just-completed generator output even on the first message of a session.

## Persistence Adapters

Adapters that ship today:

- **In-memory** (zero-config default): Fast, isolated, no persistence. Used when `createFlowApiRouter` is called without a `stores` option, and for tests.
- **Filesystem** (local development only): Durable and human-inspectable, but its event persistence is O(N²) per request and collapses under real load. Constructing it without `developmentOnly: true` logs a one-time warning steering you to SQLite (FIX-406).
- **SQLite** (recommended for a single server): Durable across restart for every store — scope records, request items and events, resource state, and resource content alike — single-file, indexed. `createSQLiteStores` lives in `@flow-state-dev/store-sqlite`. This is the default store for `fsdev dev`.
- **Postgres** (recommended for production / multi-instance): Shared, concurrency-safe store with cross-process live tail via `LISTEN/NOTIFY`. `postgresStores` lives in `@flow-state-dev/store-postgres`; `vercelPostgresStores` (`@flow-state-dev/vercel/store`) bakes in serverless pool tuning.

```ts
import { createInMemoryStores } from "@flow-state-dev/engine";
import { createSQLiteStores } from "@flow-state-dev/store-sqlite";

// Recommended for anything that needs to survive a restart:
const stores = createSQLiteStores({ filename: "./data/app.db" });

// Filesystem is local-dev only; acknowledge it explicitly:
import { createFilesystemStores } from "@flow-state-dev/engine";
const devStores = createFilesystemStores({ rootDir: "./data", developmentOnly: true });
```

## Block-Level State (FIX-914)

The per-execution-scope state container — originally gated to `kind === "sequencer"` — is generalized to any block that declares an own-state `stateSchema`. `config.stateSchema` already meant "this block's own state"; the change lifts the container-creation gate at four call sites (`createExecutionContext.ts`'s `_withExecutionScope`, `sequencer.ts`'s in-flow child dispatch, `executeBlock.ts`'s root dispatch, `tool-executor.ts`'s tool `ExecutionParent`) from `kind === "sequencer"` to "effective `stateSchema` present."

**One runtime primitive, four addressing modes**, all resolving over the same per-scope-node container:

- `ctx.self` — the current block's own container. Bound directly to the current scope node (not via `getTarget`, which resolves by name and can throw `AmbiguousBlockNameError` — `ctx.self` never needs a name).
- `ctx.parent` — the immediate parent's container, present when the parent has `stateSchema` (checked via `parentChain.previous.parentStateContainer`) — regardless of whether the child declares `parentStateSchema`. `parentStateSchema` is compile-time only today (typing `ctx.parent`'s state ops), mirroring the existing `parentInputSchema`; it doesn't gate runtime access. A child reaches its owner without naming it — the tool → generator write for skill activation is `ctx.parent`, not a new resolver.
- `ctx.sequencer` — nearest sequencer ancestor (unchanged; already implemented as `getTarget(nearestSequencerName)`).
- `ctx.targets.<name>` / `getTarget` — a named ancestor (unchanged); a named non-sequencer target now has state if it declared `stateSchema`.

**Fan-out / loop contract:** each `forEach`/`parallel` iteration and each `loopBack`-re-executed body is a fresh scope node → a fresh container → private state per iteration. A loop-owning sequencer keeps its own container across passes, so its `ctx.self` (or a step's `ctx.sequencer`) accumulates. This is emergent from the existing per-scope-node model, not new machinery.

**Router purity:** a router's `execute` can read `ctx.self`/`ctx.parent` but must not write to them — the suspendable-router purity contract (`execution-and-errors.md`) requires resume to re-run `execute` as a pure, read-only function. A preceding `.tap(handler)` performs any write a router-adjacent flow needs recorded.

**Durability boundary (PR1 scope):** block state is in-memory only. Durable checkpoint + suspend/resume persistence for non-sequencer block state is an explicit follow-up — the checkpoint store keys on `provenance.blockInstanceId` (not `item.key`), and retry-stable durability for an arbitrary block needs a path-based storage key, a new `emitStateSnapshot` call site, and suspension stamping/restore on the block's own path. Sequencer checkpoints are unchanged. `state_change` items for non-sequencer containers reuse the existing `scope: "block_instance"` emit path and are transient-by-default in production (`shouldPersistScopeChange`) — not a client-visible projection.

**Mixin-contributed own state (FIX-914 PR2):** a mixin can contribute to a block's own-state `stateSchema` — the seam a generator mixin needs to give its host generator a working `ctx.self` container without the block author declaring `stateSchema` directly (the skills mixin's `activeSkills` field, for example). Declared via `defineMixin({ stateSchema: z.object({...}) })` or the same field on a preset; valid on any block kind, since any block can hold state. Mixins merge together and then with the block's own `stateSchema` via `mergeMixinOwnStateWithBlock` (`mixin/merge.ts`), which is stricter than `sequencerStateSchema`'s merge (an `.extend()` that refuses only a field of a different kind): a field declared by two sources must be the same schema reference or the build throws — the same reference-equality rule the sibling `mergeTargetsInto`/`mergeResourcesInto` use, and no silent last-wins. (Reference-equality rather than a structural comparison, so a nested-object or parse-mode difference can't slip past a shallow check and diverge from the intersected `ctx.self` type.) `resolveMixins`'s `mergedSurface.stateSchema` is wired into the block's effective `config.stateSchema` at each factory (`handler`, `generator`, `router`, `sequencer`); type inference (`InferMixinOwnState`) intersects into `TSelfState` for handler/generator/router — sequencer mixins stay runtime-only, matching `SequencerCtx`'s existing untyped `ctx.fns`. Removing the legacy `targetStateSchemas`/`sequencerStateSchema`/`parentStateSchema` declaration-key fragmentation in favor of one consolidated key is a later audit-then-remove issue — the *runtime* unifies onto one container now; the *config surface* still has four schema keys.

## State Schema Bubbling

Block-level state declarations bubble upward for compatibility checking. This enables:
- Early detection of schema conflicts in nested compositions
- Type safety preservation across sequencer steps
- Recursive shadowing rules for nested sequencers

For sequencer state, see [Sequencer state schema bubbling](./blocks.md#sequencer-state-schema-bubbling).

## Resource Declaration Bubbling

Block-level resource declarations live in a single flat `resources` map (FIX-435). Each resource carries its intrinsic `scope` and `flowIsolation`, so the framework routes its storage automatically. Sequencers collect `declaredResources` from all child blocks, and `defineFlow` merges them into the flow's flat `resources` map at the top level. A flow-level entry under a block's accessor must be the same reference, or the build errors; effective-storage-key collisions across distinct accessor keys are caught at flow-build time. See [Resources and Client Data](./resources-and-client-data.md) for the full collection, merge, and storage-key model.

## Tenant Identity

Every scope identity (`request`, `session`, `user`, `org`) carries an optional `tenantId`. The HTTP transport reads it from a configurable header — `x-tenant-id` by default, overridable via `createFlowApiRouter({ tenantIdHeader })` — and threads it onto the context, so handlers and lifecycle hooks can read `ctx.request.identity.tenantId` (or `ctx.session.identity.tenantId`) and branch on it.

```ts
const router = createFlowApiRouter({
  registry,
  stores,
  tenantIdHeader: "x-tenant-id" // default
});
```

The axis is optional. Single-tenant apps never send the header and `tenantId` stays `undefined`.

### Store-key isolation

When a `tenantId` is present, it namespaces session storage so two tenants sharing a session id never share data:

- The **session record** key and the **session-scoped** content / resource-state `scopeId` become `${tenantId}:${sessionId}` (via `resolveSessionStorageKey`). The session store is fetched by primary key, so the tenant lives in the key.
- **Request records** keep a bare `sessionId` and carry a separate `tenantId` field. Cross-turn history isolates by filtering `request.list` on the session's request scope (`sessionRequestScope`: bare `sessionId`, `tenantId`, and the session's owner, organization and flow, the same filter the session's reads use), not by namespacing the field — which keeps request recovery a clean pass-through (recovery re-derives the key from the bare `sessionId` + `tenantId`). The `tenantId` list filter exact-matches when present (an explicit `undefined` matches only no-tenant records) and is skipped when absent.
- **User and org** scopes stay shared across tenants by design — org-level policy and quota, and user preferences, are meant to span tenants.

The public session id stays bare everywhere it surfaces: `ctx.session.identity.id`, emitted events, and HTTP responses all return `sessionId`, never the namespaced key.

Single-tenant apps are unaffected: `resolveSessionStorageKey(sessionId, undefined) === sessionId`, so every key is byte-identical to a deployment without the axis. There is no migration for the common case. Persistence adapters add a nullable `tenant_id` column (SQLite/Postgres) via an idempotent `ADD COLUMN` migration; existing rows read back as no-tenant.

### Key ambiguity and the binding check

The `${tenantId}:${sessionId}` scheme is ambiguous because session ids may themselves contain `:` (chat ids like `slack:C123:...`) and both the tenant header and the session id are caller-supplied — tenant `acme` + session `chat-1` resolves to the same key as a *no-tenant* request using session id `acme:chat-1`. The key alone therefore can't isolate. Every load-and-act path closes this with a **tenant-binding check** (`tenantMatches`): the loaded record's stored `tenantId` must equal the request's, or the operation is rejected (`createExecutionContext` throws `TenantBindingMismatchError`; routes return 404; `session.create` keeps a raw existence check so a colliding id 409s rather than overwriting). To remove the ambiguity at the source, tenant ids themselves may not contain `:` (rejected with 400 at header extraction); session ids still may.

### A session id is an address, not an ownership

The session key carries the tenant and no user, so two users in one tenant address one key with one session id. What keeps the users apart is the stored record's `userId`, compared with the caller's on every path, and a session that is not the caller's answers exactly as an id with no session behind it (except on create, below):

- **Session routes.** In an app that authenticates, the route guard answers another user's session with the not-found the route gives an unused id (`unknownSessionResponse`, or the debug routes' `session_not_found` after their own enablement and origin gate), never a 403 that says the id is in use (`routes/route-auth.ts`). It comes before a legacy session's `409 migration-required`, which is the owner's to hear. The organization check beside it answers 403: that caller is the session's own user, acting for another organization.
- **Dispatch.** `runAction`, and the transport host for a queued or external run, refuse another user's session at admission with `UserBindingMismatchError`, before anything is registered, written or acknowledged, and before the flow-instance check, so the caller learns nothing of which flow holds it. The HTTP action route answers that as the same `404 Unknown session`. `createExecutionContext` repeats the check for a session created after admission read none. The error's message names the session, never its owner, because it reaches the caller as the run's error item.

`session.create` answers `409` for an id already in use, whoever holds it. Nothing of that session reaches the caller, but the status shows the id is taken.

### A `requestId` is an address, not an ownership

A request id is not a secret. A caller may choose its own (`body.requestId` on an action call) so a retry reaches the same request, and every id travels in the `x-request-id` header, the 202 body, URLs and logs. Nothing relies on it being unguessable. What keeps users apart is the stored record, checked on every path that writes a request, attaches to its stream or resumes it:

- **Writing or adopting a record.** A dispatch touches a request record only when the record is its own principal's: the same user, the same tenant, and the same organization when the record carries one (`context/request-principal.ts`). A fresh id is claimed create-if-absent (`claimRequestRecord`) by the host's enqueue-time stub, by `runAction` before it registers or acknowledges the run, and by `createExecutionContext`'s create race, so of two callers racing on one unused id only one is acknowledged. Each check refuses a record another principal holds with `RequestOwnerMismatchError` before writing, and a run's setup-failure settlement never marks another principal's record failed. That sits beside the flow-instance check in `context/record-owner.ts`; both must pass.
- **Reusing another principal's id.** The HTTP action route resolves a caller-supplied id first. When another principal holds it, the caller gets its own request under an id derived from the caller and the id it sent, so its own retries still land on one request, and the other principal's record is never touched. A race the route cannot see (the other record created between its read and the dispatch's write) meets the refusal above and answers `409 request-id-in-use`; the same call retried resolves to the caller's own id.
- **Attach and resume.** Authorized on the stored record, not on knowing the id. The addressed flow instance must own it, and in an app that authenticates, the route guard compares the caller's principal with the record's `userId` and `orgId` (`routes/route-auth.ts`, [Authentication](./authentication.md)). Another user's request gets, on every request route, the answer that route gives an unused id (`unknownRequestResponse`; the stream's `unknownRequestStreamResponse`, an empty 200 when the caller sent a resume cursor). A stream whose record is gone (its event log outlived it) is answered the same way in an app that authenticates, since no owner is left to check. They are not re-checked against the tenant header: the record carries its tenant, and resume re-dispatches under the stored `tenantId`, so a resumed run lands in the right tenant's session. An app with no principal resolver has no identity to compare; the bind rail is what protects it.

Records written before this rule attach, resume and are retried by their owner exactly as before: every check reads fields those records already carry. Two kinds are too old for that. A record with no organization is refused to its owner with `409 migration-required` ([Authentication](./authentication.md)), and one with no `source` is never retried, continued or resumed from a public route, and `ctx.sessions.turns` leaves it out. Session, state, and resource reads, addressed by the caller-supplied `sessionId`, enforce the tenant binding as well.

### A request id names one request only while its record exists

The binding above is to the record, and retention deletes records. Once one is gone its id is free: the next request under it, from anyone, is a new request that no check refuses. State keyed on the id alone that outlives the record, such as a local `scope: "run"` bash workspace directory, would pass to that new request. So every request record carries an **incarnation** (`RequestRecord.incarnation`), a random token minted once by `createInitialRequestRecord` and never rewritten: `claimRequestRecord`'s same-owner hand-off keeps the stored value and returns the record as written, and every context (a retry, a queued run adopting its host's stub, a resume) reads it from the record it claimed or adopted. It reaches blocks as `ctx.request.incarnation`. A record written before the field existed answers to a value derived from its `createdAt` under a `legacy_` prefix no minted token uses (`resolveRequestIncarnation`). `isSameRequest` compares incarnations, so two records under one id created in the same millisecond are still two requests.

The workspace package's request scope identity is `[tenant, requestId, incarnation]` (`packages/workspace/src/scope-identity.ts`), and the bash run workspace key and directory derive from it. Anything newly keyed on a request id that can outlive the request keys on that identity, not on the id. The cancel route's conditional write is fenced the same way: `setFieldsIfStatus` takes the incarnation the route's owner check read, and every store compares it with the stored record's, so a cancel never lands on a later request under the id and never misses its own request after a same-owner hand-off. The route's in-process fire checks the same incarnation: each registered abort controller carries the incarnation of the request it belongs to, and a fenced fire acts only on a match.

## Cross-Flow State: Shared vs Isolated

User- and org-scope records are not session-like — by default they are shared across every flow registered on a server. An org record is keyed by its `orgId`; a user record by the user **and** the org, one cell per (user, org), described under [The per-org user cell](#the-per-org-user-cell). A user has one `UserRecord` per organization; every flow operating for that user in that organization reads and writes the same record. That is desirable when two flows genuinely share an identity concept (preferences, profile, quotas). It is a data-loss bug when two flows declare incompatible schemas over the same key.

Wave 1 (FIX-431) introduces two coexisting mechanisms.

### Cross-flow schema registry (default)

`FlowRegistry.register` collects each flow's merged user and org state schemas (its own `stateSchema` plus what its blocks and mixins declare, see the scope-state defaults paragraph above), and its user, org and session resource schemas, from every registered flow. At registration time, each new flow's schemas are compared against every other flow's schemas using a conservative Zod structural check:

| Scenario | Outcome |
|----------|---------|
| Same Zod reference | Merge (identical). |
| Object shapes with overlapping keys whose types agree | Merge. Disjoint fields or compatible extensions emit a `console.warn`. |
| Shared required field whose types disagree | Throw `CrossFlowSchemaConflictError`. |
| Non-object schemas of different kinds | Throw `CrossFlowSchemaConflictError`. |
| A state field the two flows default differently, or one declares `.nullable()` | Throw `CrossFlowSchemaConflictError` (`incompatible-default` / `incompatible-types`), naming the field path (`stateSchema.<field>`). |
| Two shared resources in one scope whose names meet (the same `ref`, or a key or pattern that reaches the other's) with incompatible `stateSchema` | Throw `CrossFlowSchemaConflictError`. |
| Two shared user/org resources at one address (the same `ref`, or the same collection `pattern`) whose client projection, owner rules, `secret`, `runBy` or `canWrite` differ | Throw `CrossFlowSchemaConflictError` (`client-config-mismatch`). `sameClientConfig`, the comparison the address path answers 409 with, so start-up and the address path hold one definition. `canWrite` and `client.data` compare by identity: share the one definition. |

The error names both flow kinds, the scope (`user`, `org` or `session`), the field path (`stateSchema` or `resources.<ref>`), and a reason. Resolution is reconciling the schemas, opting into isolation, or (at session scope, where there is no isolation) giving one declaration a distinct name.

**One definition per name, in every scope.** A flow reaches a definition by declaring it, which it does by including a block that uses it; reach into another session's resources (`ctx.resources.at({ session })`) works the same way. So two flows that declare one name read and write the same rows, at session scope too, and the check holds every scope to one shape per name. Session state records are not compared: a session's record belongs to its own flow. There is no way to reach a definition a flow does not declare.

**What each half compares.** The two halves of the check follow the two storage-key rules below, so they drop out of the shared view at different granularities:

- The **scope record's `stateSchema`** is one blob per scope, so it follows the flow-level `isolateUserState` / `isolateOrgState` flag. A flow that isolates a scope contributes no `stateSchema` to it.
- **Resources** are compared when two flows declare shared resources whose names meet in one scope: the same `ref`, or a collection `pattern` that reaches the other's key or pattern (`patternsReach`), so a collection at `files/*` meets a resource at `files/a` — never by the accessor name they hang off `ctx.resources.<key>`, which is a naming choice rather than a storage identity. Effective `flowIsolation` decides *participation* rather than forming part of that key: an isolated resource is flow-namespaced and so cannot collide, and it is dropped before any comparison. Each resource is judged on its own `flowIsolation`, independently of the flow-level flag — a flow that isolates a scope still participates for a resource declaring `flowIsolation: false`, and a shared flow does not participate for a resource declaring `flowIsolation: true`.

The checker is coarse by design — Wave 1 accepts false-positive conflicts (ask the developer to reconcile or isolate) over false negatives (silent data loss). One overlap is the exception, and is **not** detected today:

- **Two instances of one flow kind whose `resources` overrides disagree.** Participants are retained per `flowKind` and same-kind pairs are skipped, so per-instance overrides are never compared against each other.

### Per-flow isolation (opt-in)

Isolation promotes a user/org-scope storage cell to an **instance**-namespaced key (the shared cell plus `:${flow.id}`) so it can't be read or overwritten by another flow — including another copy of the same definition (FIX-1323). Two layers decide it, at two different granularities (FIX-735):

- **Flow-level**: `isolateUserState: true` / `isolateOrgState: true` on the `FlowDefinition`. Two roles: (1) it keys the **scope record** — the scope's single `state` blob (`ctx.user.state` / `ctx.org.state`) — and (2) it is the default `flowIsolation` for resources at that scope that don't declare their own. A flow that isolates a scope contributes no `stateSchema` to the registry schema merge for it, but still participates for any resource that opts back out.
- **Resource-level** (FIX-435): `defineResource({ scope: "user", flowIsolation: true })`. Decides **that resource's** storage key, and always wins over the flow default — in both directions. A library can ship a flow-private user-scoped resource without consumers flipping the flow flag, and a resource declared `flowIsolation: false` stays shared even when a sibling on the same flow is isolated.

Resources key **per resource**, not per flow. A flow may hold both shared and isolated user-scoped resources at once: each `flowIsolation: false` resource lives in the shared cell (`{orgId}` at org scope, `{userId}:~org:{orgId}` at user scope), each `flowIsolation: true` resource in that cell plus `:{flow.id}`. The scope record's own `state` keys independently, on the flow-level flag alone.

**The isolation coordinate is the instance, not the kind** (FIX-1323). A singleton's `id` is its `kind`, so its org keys are byte-identical to what it wrote before. Two registered copies of a `collection` definition occupy two buckets, which is the point: they are two flows for every purpose except their shared schema, and a kind coordinate made what each called private a cell they both wrote. There is no kind fallback on read — a runtime cannot discover which copy owned a legacy key from the key alone. A collection deployment with pre-instance history is attributed by the one offline cutover in `apps/docs/docs/persistence/overview.md`, whose stop condition is the same named `migration-required` outcome the runtime raises on a record with no owner. The cutover moves records and org-scoped cells only: user data is keyed per (user, org) since FIX-1790, an older user key is read by nothing, and nothing copies it (epic FIX-1786 D9).

Use isolation for internal-only flows, background jobs, library-private state, or domain-specific data that should not leak into shared surfaces.

<a name="the-owner-pinned-cell"></a>

### The per-org user cell

Every flow keys a user's **shared** data — the scope record and every user-scoped resource that is not flow-isolated — at `<user>:~org:<org>`, and their flow-isolated data at `<user>:~org:<org>:<flow id>` (FIX-1790). The org is the admitted run's, or the stored session's on a read-side view, never a header or body (BP-031). So a user's flows in one org share one cell, the same user in another org starts empty, and another user reads their own cell. An owner-pinned instance is no exception: admission already checked that the run's org is the pin's, so a hired worker shares the user's cell with the app's other flows in its org, under the registry's schema check like any two flows. The pin chooses no key (`IsolationFlow.ownerPin` is accepted and ignored until FIX-1798 removes pins).

The org is a required argument with no default: a missing, blank or malformed one throws `OrgRequiredError`, because a default would be the cross-org cell under a new name. Org-scoped and session-scoped keys are unchanged.

The `~org` marker and per-component escaping keep every (user, org) and (user, org, flow) key distinct from each other and from the one- and two-part user keys older releases wrote, so an older cell is unreachable by construction: nothing reads it, not even to check whether it exists, and nothing copies it (epic FIX-1786 D9). A user starts empty in each org.

A run refused at the pin writes no user record: `createExecutionContext` creates the record only after every binding check and the pin refusal.

The `UserRecord.id` / `OrgRecord.id` field holds the scope-record's key so lookups by record id are consistent. The `userId` / `orgId` fields remain the bare identity — list APIs that filter by `userId` continue to return every record for a given user, which is useful for admin and devtool views. Read the user from `ctx.user.identity.userId`; `identity.id` is the storage key.

### Storage-key derivation

Key resolution is centralized in `packages/engine/src/stores/scope-keys.ts`. The **scope record** keys on the flow-level flag:

```ts
export function resolveUserStorageKey(userId, orgId, flow): string {
  if (!isValidOrgId(orgId)) throw new OrgRequiredError(/* … */);
  const cell = `${userId}:~org:${orgId}`;
  return flow.isolateUserState ? `${cell}:${flow.id}` : cell;
}
```

The sketch omits escaping: every real component goes through `encodeScopeKeyComponent` (the user cell through `userCellKey`), so don't reimplement keys from it.

The exported helpers take an instance-bearing shape, `{ id: flow.id, isolateUserState }`. Each component is escaped before the parts are joined, so the parts are recoverable from the key — instance ids are arbitrary caller-supplied strings, and concatenating them raw let two different tuples name one cell. A component carrying neither `:` nor `\` encodes to itself.

Every read-side projection goes through one persisted-read function, `getPersistedData` — the `/state` route, the resource routes, the debug snapshot and sibling transports alike — so no two of them can derive different keys for one request. It keys user data by the session's stored org, and a session with no org reads no user data. `toIsolationFlow` in `scope-keys.ts` is the single coercion that function applies. The one reader outside the engine, the scheduled transport's dynamic-schedule resolver, derives its key through `resolveUserStorageKey` with the org its dispatch id names, and dispatches only a row naming the same org.

**Resources** resolve a `scopeId` per resource from their effective isolation (the resource's `flowIsolation` if set, else the flow default):

```ts
const isolated = resolveResourceIsolation(resource.flowIsolation, flow, "user");
const scopeId = resolveResourceScopeId({ userId, orgId }, flow, "user", isolated); // the user's cell, or that cell plus `:${flowId}`
```

`createExecutionContext` routes every per-resource `resourceState` / `content` read and write through the per-resource resolution; read-side projections (`/state`, the resource routes, sibling MCP adapters) resolve the record's owning instance first, then enumerate the buckets that flow declares via `resourceScopeIds` and merge — one owner resolution per request, reused for the scope records and both resource stores. Session and request scopes are unaffected — sessions and requests carry their owning instance (`flowId`, beside the definition's `flowKind`), and every route, transport and direct `runAction` admits the owner before any effect, so a session is reachable only through the instance that created it. Note that `flowKind` alone does not isolate sessions: two instances of one collection share a kind and are still two owners.

An instance id is a storage coordinate, not an authorization: the existing user, org and tenant checks still run before any of this data is exposed.

### Non-goals

- **Schema versioning / migration.** Flipping `isolateUserState` (or a resource's `flowIsolation`) on an existing flow/resource is a data-affecting change — existing shared records become invisible; new isolated records start fresh. Renaming a collection instance moves where its private data lives, for the same reason: stable instance ids are a persistence commitment. No automatic migration in either case; the single offline procedure is in `apps/docs/docs/persistence/overview.md`.
- **Cross-flow read validation.** The registry prevents incompatible writes; it does not re-parse stored state on every read.

## Child sessions and scope

Dispatched work runs in a **child session**, not a new scope level. The hierarchy stays `request → session → user → org`; a child session occupies a different `session` cell and inherits the rest of its identity from the request that dispatched it.

This section covers what a child session *addresses*. For what happens to it over its lifetime — where it runs per topology, whether it survives the process, what `dispose()` settles, and what recovers an abandoned run — see [Dispatched Work](./dispatched-work.md).

The dispatch seam derives the child's session id rather than accepting one (`deriveDispatchRunSessionId`, `packages/engine/src/context/dispatch-run.ts`). The key material is the running request's `tenantId`, `userId`, `parentSessionId` and `lineageId`, the `dispatch` namespace, and the session key — a `dispatcher()`'s `{ key }` result, or the key a task dispatcher's `session` policy composed — each length-framed, hashed to `dsx_<sha256[0:32]>`. The caller supplies the *target* of the operation and never the *authority* for it. The derivation is deterministic, which is what makes "adopt if it already exists" the ordinary retry path rather than a conflict.

A same-instance child inherits `flowId` and `flowKind`, `userId`, `tenantId`, `orgId` and `lineageId`, and records `parentSessionId`; a cross-instance child carries the target instance's `flowId`/`flowKind` and roots its own lineage. `evaluateAdoption` re-checks the owning instance (`flowId`, with kind and cardinality standing in for a pre-ownership record), principal, tenant, org, parent and lineage before adopting a record found at the derived key — the public session-create route lets a same-principal caller pre-create a record sitting at that deterministic id. `createExecutionContext` admits the session's and request's owner first, then validates user, tenant and org bindings; it does not check `parentSessionId`.

### What each scope resolves to inside a child session

| Scope | In the child |
|---|---|
| `request` | Fresh — the child's own dispatch |
| `session` | **A separate cell.** Own state blob, own items and history, own journal, own metadata, own session-scoped resources — except a resource declared `sharedToLineage` (below) |
| `user` | `userId` and `orgId` are inherited, so a **shared** cell (`${userId}:~org:${orgId}` — the default) is always the record the parent reads, on any flow, pinned or not. An **isolated** cell adds `:${flow.id}`, and `flow.id` is the *running* instance: a same-instance child inherits it and so reads the parent's cell, but a **cross-instance** child carries the target instance's id and reads that instance's cell, not its parent's |
| `org` | The same, on the bound `orgId` and `isolateOrgState` |

Tenant follows identity: the child's session storage key is `${tenantId}:dsx_...` under `resolveSessionStorageKey`, exactly as for any other session.

**Do not rely on an isolated user/org cell being shared with the parent across a cross-instance dispatch** (FIX-1323). Before the isolation coordinate became the instance, every child of every dispatch resolved its parent's isolated cell, because the kind was the same or inherited. It no longer is. Work that has to reach the dispatching side's data either leaves it shared (the default) or passes it in the dispatch payload; a resource that has to follow the conversation rather than the principal is `sharedToLineage` at session scope (below).

### What connects a child to its parent today

Four channels, and none of them is shared session state:

1. **User and org scope** — live and shared, but keyed to the *principal*, not to the parent session. Two unrelated conversations belonging to the same user read the same cell.
2. **The payload at dispatch** — a one-shot value handed to the dispatched request, frozen at dispatch. For a task dispatch it is the worker input the drain packed at claim time, inside the `task` envelope.
3. **Provenance labels** — `topic` and `coordinate` on the child session record, and `metadata.dispatch` on the child's request record. Server-assembled, frozen, and display-only.
4. **`parentTask()` / `settleParentTask()`** — one board task, server-stamped at dispatch and closed over. Deliberately not a cross-session browser: one coordinate, one row.

**There is no live read or write of the parent session's STATE from inside a child**, and none is planned. The request host passes behaviour rather than handles — no type on it names a store, a session record or a task. Its reads of another session answer only a session of the same principal: `sessions.read` its flow, its lineage id (server only, the key a partition is derived from) and the state fields its flow declares readonly, never the rest of its state; `sessions.history` its settled turns; `sessions.list` its top-level sessions, at most 100; `sessions.turns` its requests' statuses, never their words (FIX-2725 D1). `sessions.userSuspensions({ flowKinds })` reads the principal's pending suspensions that wait on them, across every session and none, on 0 to 50 flow kinds the caller names (more throws): one store query joins each suspension to its request with every scope predicate inside it (`SuspensionStore.listPendingForUser`), and each row is a projection, never the run's payload. Pages are 200 rows oldest first, with a `(createdAt, requestId, suspensionId)` cursor (a suspension id is unique only within its request). A view that reads it hears only `suspension` on the user topic, which the suspension store's wrapper publishes when a suspension that waits on a person is written, or a request's suspensions are deleted while the read lists one of them, or a session is deleted (the read answers a suspension in a session only while the session exists); never on a wait gate or outside event's stop, nor a turn starting or finishing (FIX-2770). A user view may make them too, admitted as the HTTP session list admits each row (a pending suspension passes the same rule judged on its request, with or without a session: its instance's own resolver, else an owner that resolves, an organization and, when the view's flow signs callers in itself, the host's resolver naming the same owner); an org view may not.

### Resources shared to the lineage (FIX-1068)

Resources close the gap that state does not, and they close it without a cross-session seam. A session-scoped resource or collection declaring `sharedToLineage: true` resolves against the **lineage root** rather than the running session, so a parent and every descendant address one storage cell through the ordinary resource API. There is no new verb, no direction, and no cross-session read path: whether a resource is shared changes only where it stores.

**The lineage identity is minted, not derived.** A root session mints
`SessionRecord.lineageId` when its record is created; every descendant inherits
that same literal value at spawn, and the storage address *is* that id. Nothing
is reconstructed at read time, so there is nothing for a parent and a descendant
to compute their way to differently.

That is the whole reason the hard cases need no handling. A session id can be
deleted and recreated by anyone, but a recreate produces a new record and
therefore a new lineage — so a surviving descendant of the old one keeps its own
address, with neither the owner nor an incarnation nonce conjoined in to tell
them apart. An earlier design derived the address from `(tenant, user, root
session id)` and had to keep growing to stay ahead of the ways session identity
is not stable; each component it grew added a seam — inheritance, adoption,
legacy fallback, concurrent minting — that then had to be kept consistent. The
minted id is the same guarantee without any of them.

A record written before the field existed has no `lineageId` and falls back to a
value derived from its session storage key, prefixed so it can never *equal* that
key. This is defensive hygiene for records left by earlier commits in
development, **not** an upgrade path from a released version — no version of this
package has been published, so no deployed store holds session records or
child-session addresses predating any of this. The prefix is load-bearing: the storage scope is decided by
comparing a resolved address against the lineage id, and if the fallback were the
session key itself, an unstamped session's shared and unshared buckets would be
indistinguishable — routing unshared resources into the lineage namespace.

**Where the id comes from, and where it must not come from.** Two invariants
hold for every creator on the production path, however it writes: the record is
stamped with a `lineageId` before it lands, and it lands through
create-if-absent rather than `get`-then-`set`. Both halves are the point. A creator that omits the id leaves
a session on the derived fallback, where delete-and-recreate lands on the same
address again; and `get`-then-`set` lets a concurrent first action's loser
overwrite the winner with a *different* id, stranding its shared writes at an
address nothing reads.

Every creator goes through one function, `birthSession`
(`context/session-birth.ts`). It parses the session's initial state through the
flow's session `stateSchema` (on a flow that binds its sessions, with a
`.readonly()` field or a `createCheck`, a state the schema refuses is refused;
any other flow keeps it as sent, so a flow can create sessions half-filled
on purpose), runs the `serverOwned` refusal for caller-seeded state and the
flow's `session.createCheck` on the parsed state (writing over it any fields
the check derived and returned as `state`, such as a display name from the
record it read), reclaims the id's resource-state tombstones (FIX-1258),
mints the lineage id unless the caller derives one, and writes `"absent"`. The
caller describes the record it wants and chooses only what a lost race means:

- **`routes/session-routes.ts`** (the public create-session route) answers
  `409`, because it owes the caller that answer rather than an adoption.
- **`ensureSessionRecord`** (the action path in `createExecutionContext`, the
  CLI's `run`, and the webhook session resolver) adopts the winner and must use
  the record that comes back, not its own.
- **`context/create-request-host.ts`** (the child-session path) supplies the
  child's lineage itself, because a same-flow child inherits its parent's
  **verbatim** rather than minting one, and runs `evaluateAdoption` on an
  existing or racing record.

A check wired per call site would be open at the next path someone adds, so the
check lives in the birth and the callers cannot skip it. The check runs on a
miss only: a turn on an existing session, and a loser adopting a race's winner,
never call it. A test in `session-birth.test.ts` fails if any other engine
source writes a session record at `"absent"`.

The lineage rule binds a new creator on the child side: **reaching for
`ensureSessionRecord` there mints a fresh lineage for a session that should
have inherited one**, which silently splits a child session's shared resources
away from the conversation that owns them. Pass the inherited `lineageId` in
the seed instead.

**What a session is born with, it keeps, for its readonly fields.** A top-level
session `stateSchema` field declared `.readonly()` (`getReadonlyStateKeys` in
core's `helpers/zod-introspect.ts`, which reads zod 3 and zod 4 alike and finds
none under a root that isn't a plain object) is fixed at birth. The session's
state operations in `createExecutionContext` carry a guard that refuses any
mutation changing one (`ReadonlySessionStateError`), so every block write path
goes through it; `fsdev run --seed-session` refuses the same change before it
writes. Because these fields cannot move, they are the only ones the list
route filters on (`?state.<field>=<value>`), and each store filters in its
query.

**The testing helpers are outside this contract, and that costs coverage rather
than correctness.** `createTestContext` and `testFlow` seed a session record
directly — no `lineageId`, written `"any"` — so a session either one creates
lands on the derived fallback instead of a minted lineage. The consequence is
not a broken invariant in production but an unguarded one: a test whose session
comes from a helper exercises the fallback, and the lineage tests that do exist
hand-seed a `lineageId` themselves, so nothing in the suite drives the minting
path. Removing the mint from `ensureSessionRecord` entirely leaves both the
engine and integration suites green. FIX-1132 tracks closing that.

Descendants get the id from the dispatch seam in `createRequestHost`, copied
verbatim. It is also part of the derived child session id, because otherwise a
recreated session dispatching the same key derives the same child and *adopts*
the previous lineage's child, silently inheriting a dead conversation's address.

**The lineage is its own storage scope.** `StorageScopeType` adds `lineage`
alongside the three declared scopes, so a lineage bucket is not addressable from
the session namespace at all. Session scope ids are caller-chosen and nothing
validates them, so a lineage bucket sharing that space would be one a caller
could occupy by picking the right session id — unguessable is a weaker property
than unaddressable. Adapters treat the value as opaque (a plain `TEXT` column,
no constraint), so this needed no schema change and no migration.

**Where resolution happens.** One session routing index (`sessionRoutingIndex`) in `packages/engine/src/resources/lineage-scope.ts` walks a flow's session-scoped declarations once: singles by canonical storage key, collection instances by pattern prefix, each carrying its `sharedToLineage` flag. Both paths read it. On the execution path, `createExecutionContext` builds its session buckets from the index and refuses, at context construction, collections that share a storage prefix but disagree on the flag, like the `flowIsolation` case. User and org buckets are still built in `createExecutionContext`.

The HTTP read/write routes need the same answer and derive it from `packages/engine/src/resources/lineage-scope.ts`. **Which helper depends on what the route holds, and getting that wrong is a cross-session read:**

- `sessionKeyScopeId` for a concrete storage key — the collection CRUD routes. A route names a collection by ref, and a broad pattern accepts keys a narrower sibling owns (`tasks/**` accepts `tasks/meta/a`), so the addressed *declaration's* flag is not the key's owner.
- `readSessionScopeWithLineage` for anything spanning a prefix or a whole scope — `getPersistedData`, the state route, and collection listing. It drops shared keys from the session's own rows before folding in the lineage's, so a child's view is exactly what a block resolves rather than a union of two sessions' resources.
- `sessionStorageScope` for the scope kind that goes with a resolved address. It and
  `createExecutionContext`'s `storageScopeOf` answer one question, and they have already
  disagreed once about which namespace an unstamped session's shared bucket lives in.

The module also exports `sessionResourceScopeId`, which answers from a
declaration rather than a key. **It has no callers.** Every route that looked
like its case turned out to hold a key, not a declaration — which is the
distinction the first bullet exists for — so reach for it only if a caller
genuinely arrives holding the declaration and nothing else, and read
`sessionKeyScopeId`'s contract first to be sure that is what you have.

**Ownership is one rule, in one place.** `resolveOwnershipFlag` (`resources/lineage-scope.ts`), fed by the session routing index, decides which declaration owns a storage key: **an exact single wins outright, then the longest matching collection prefix.** Both `createExecutionContext`'s bucket resolution and the whole-scope reads call it, because two implementations of "longest prefix wins" is how the execution view and the HTTP view drift into disagreeing about which session holds a key.

Two shapes make that precedence load-bearing rather than cosmetic:

- A shared collection with an **empty storage prefix** — any parameterized pattern, e.g. `[topic]/observations` — matches every key in the scope. Treating "matches a shared prefix" as "is shared" hands the whole scope to the root and discards the child's private rows.
- A **private prefix nested under a shared one** (`tasks/meta/*` under `tasks/**`) is owned by the longer prefix. A collection is loaded by prefix, so the broad scan sweeps up keys the narrow sibling owns; every prefix scan (the eager waves and the lazy `getByPrefix` alike) therefore re-checks each returned key against per-key routing and keeps only what that bucket is the address for. Without it, which copy survives depends on declaration order.

**Filtering a scan changes what it covers.** `loadedCollectionPrefixes` records coverage per `(scopeId, prefix)`, not per prefix, because a filtered scan read one bucket and may legitimately have returned nothing for keys another bucket owns. Recording the bare prefix would claim coverage the scan never had, and `isMissAuthoritative` would then answer "absent" for a row that exists — the read suppressed by its own correctness.

**Sharing does not imply serialization.** Two child sessions writing one shared resource is ordinary same-resource contention, governed by the `expectedVersion` + `SetResult` contract every `ResourceStateStore` adapter implements (FIX-992). Nothing queues, locks or orders those writes.

## Reaching another session's resources

A scope decides who shares a resource: each session has its own, each user, or the whole org. The owner decides who may look. A block reaches another session's resources by naming that session:

```ts
ctx.resources.notes                                // this session's notes
ctx.resources.at({ session: launchChatId }).notes  // the launch chat's notes, read and write
```

`at({ session })` returns the session-scoped, stored collections and single resources this flow declares, read through **this flow's definitions** at the named session's address. List, count, `get`, `findBy` and every write act on that one session's entries and nothing else: no verb sweeps every session. A `sharedToLineage` collection or single resource addresses the named session's lineage root, as it would in that session's own run. Projected collections are not reachable this way; naming one throws, and `at()`'s type leaves them out, with user- and org-scoped collections. `at` is a reserved accessor name.

**A single resource there is an async handle** (`NamedSessionResourceRef`). In the run's own session a single resource's state is a property, read synchronously from what the run loaded. Another session's can't be: every verb waits on that session's admission first, and its key is loaded on first use. So the handle has the own-session verbs (`patchState`, `setState`, `updateState`, `incState`, `pushState`, `getOrPatchState`, `readContent`, `readContentRaw`, `writeContent`), each returning a Promise, and the state is read with `readState()`. Naming the run's own session hands out the same async handle, over the run's own ref and the one cache it holds, so code that names a session it was handed meets one shape whichever session it is; it is built on each call over the run's registry, so its collections, and anything else the registry holds, are the run's own. A `contentTemplateRef` read through a named session's handle resolves in that session first (loading the template's key there), then in the run's user and org, as the run's own resolves in its own session first. A single resource's handle type doesn't carry its scope, so `at()`'s type keeps a user- or org-scoped single resource, which throws when named.

**Admission is the routes'.** Every verb waits on one admission per named session per run, `admitNamedSession` (`context/named-session.ts`): the routes' own admission (`admitSession`), fed the run's principal instead of HTTP credentials. The owner (user, org and tenant) is the only boundary: a run in a session a host opened, or a schedule's fire, reaches what its owner reaches, and schedules on the gateway principal share one owner. A session another user, org or tenant holds, a session with no org, one an own-resolver flow refuses (its resolver is not the principal's `resolvedBy`), and an id no one holds all answer every verb the same way: rejected with `SessionNotFoundError`, whose message names neither the id nor why. The run's own session, named, is its own. Each later verb re-reads the session record, and one deleted and taken again (another incarnation or owner) is admitted again from scratch. An incarnation is told apart by the random `incarnationToken` each birth mints (`birthSession`), which every session store keeps write-once; a record from before the token is compared by its birth time and lineage.

**Writes are versioned, not locked.** The named session's resources get their own cache, filled lazily, and their writes go through the same per-key CAS as the run's own (`ResourceCell` in `context/named-session-resources.ts`). Two sessions writing one entry conflict as two local writers do, and the definition's checks arbitrate. Nothing serializes them across sessions.

**The session written hears it.** A write publishes on the named session's change-bus topics (and its owner's user topic for a lineage-shared key), exactly as a write in that session would, and never on the caller's stream or topics. Whether it starts a turn there is the definition's call: a collection or single resource that declares `wakeEntry` owes a wake on that session and entry **before** the write, fenced by the writing request's lease (`landBy`), so no crash or store error between the two loses the turn. An owe that fails stops the write, which rejects; a write that fails after its owe leaves a turn that finds nothing new. Deleting an entry that has content owes once, before either half, and that one debt covers both, so a failed owe deletes neither. A turn that runs before the lease and finds nothing new holds its wake to the lease, in case the write is still landing, so a burst costs one more, empty turn there. The write is refused, naming the entry, when the named session's flow declares no internal entry by that name, and `defineFlow` refuses two session collections whose patterns overlap with different entries. It also refuses a waking single resource whose key a waking collection matches with a different entry, since a write at a single resource's key wakes that resource's entry and never the collection's. A single resource that names no `wakeEntry` at such a key owes the collection's entry, as a write through the collection does. Wakes coalesce per tenant, session, entry and resolver identity (`resolvedBy`, with none a key value of its own), and the wake waits two seconds, so a burst of writes under one resolver starts one turn, which reads what changed rather than one event, and settles its wake as every wake's entry does (`requestHost.wakes.read` / `settle`). Writers under different resolvers never share a wake, so a burst from principals of two resolvers starts two turns, each carrying its own row's `resolvedBy`. The named session's `reactTo` blocks never run inside the writer's turn; `reactTo` answers a session's own writes. Because `resolvedBy` is part of the key, a wake's resolver never changes while it is kept: the fire dispatches the row's `resolvedBy`, and the turn reads and settles that row (the request's own resolver identity keys every wake verb in `durability/request-wakes.ts`). Only that resolver's writers can owe it, so nothing that happens to the session's wakes while the turn runs changes what the turn may reach. A wake stored before the field carries none and reaches no own-resolver session. Recovery of an interrupted request brings forward its session's wakes under the request's own resolver and under none. On a host that keeps no wakes, a write is heard on the bus and starts no turn.

**A webhook turn reaches nothing but its own session.** A turn a webhook delivery started, or a run that delivery fired (its routing and owner runs, which carry the delivery's origin, `readDeliveryOrigin`), is refused on every verb with `UntrustedReachError` (exported from `@flow-state-dev/engine` beside `SessionNotFoundError`), which names the rule and not the target, before anything is looked up. The fence lives in one function, `fenceNamedReach`, so widening it to every untrusted turn changes one place. It is the door's mark tenet 8 describes (`docs/philosophy.md`): untrusted input is held back by the door it came through, not by a rule on the owner check. The mark follows dispatches and the wakes such a run owes (a wake's `origin`, in all four stores). It doesn't follow data by itself: Workforce writes its own mark on a message or a task whose text came from outside, by webhook or poll, and the run it starts is stamped from that record (`DispatchSpec.outside`, FIX-2686). A task board's reads and settles on its claimed task's sessions, and a subscription delivery, don't name a session: they take it from a server-held record (`heldSessionReach`, `@flow-state-dev/core/internal`) and keep every other check.

**When to use `ctx.sessions` instead.** `ctx.resources.at` is for another session's *resources*. For what isn't a resource (another session's flow, its readable state fields, its history and turns, the owner's session list) use `ctx.sessions`, which reaches no resources.

**In a view, `at` reads and writes nothing.** A session, user or org view may name another session and read its resources through `at`, admitted exactly as above; a user or org view has no session of its own, so it is admitted by its principal alone (`namedRecordAdmission`), and keeps the session declarations `at` reaches by although it installs none of its own. Each verb records its read once the session is admitted (`recordNamedRead` in `context/named-session-resources.ts`, through `ViewDependencies.sessionResource` in `context/view-reads.ts`): heard on the named session's topic under the resource's storage root, and for a lineage-shared reach also on the owner's user topic, which are the topics a write there publishes on. A session refused, or one no one holds, is never named in the answer. A write through the handle meets the view's read-only stores and refuses `read_only`, as every write in a view does.

## Looking across sessions

A screen of every task in a user's sessions reads one collection across all of them, in one call:

```ts
const page = await ctx.resources.acrossSessions().notes.list({ after })
// page.entries: [{ session, key, value }] · page.next: a cursor, while more may remain
```

`acrossSessions()` returns the same session-scoped, stored collections `at()` does (not its single resources: it pages rows across sessions), each with one verb, `list`. `acrossSessions` is a reserved accessor name, like `at`, and the registry `at()` returns has no `acrossSessions`: the owner is the caller's either way. Each entry carries the bare id of the session it belongs to (what `at({ session })` takes) and its storage path there (`key`, as `ResourceRef.path` names it). It is callable from any block, a view's included; a turn a webhook delivery started is refused with `UntrustedReachError`, as `at` is. The module is `context/across-sessions.ts`.

**One query a page, split owner rule.** The store answers a page with `ResourceStateStore.listAcrossSessions`: the collection's live rows under its prefix, in every session the owner holds (any parentage), joined to the sessions table on user, tenant and organization, ordered by the session's storage key and then the row's key, both in byte order. SQLite and Postgres answer it in one statement over an owner index on `sessions` (`idx_sessions_owner`, plus `idx_sessions_tenant_owner` on Postgres, where `IS NULL` is no equality for sort order) and the primary key's range on `resource_state`. Memory and filesystem walk the owner's sessions instead: they list every session of the owner and read each one's entries in turn, so they don't have SQL's one-statement cost per page, and are for development and tests. The rows also carry each session's owner and flow columns, and the engine then admits every session the page holds with the very admission `at` makes (`namedRecordAdmission` in `named-session.ts`), on those columns, so a page costs no session read. A session it refuses is left out exactly as one holding nothing. A view's run has no session of its own; its principal's resolver comes from the view route's door, as an action's does.

**Paging is the pending-suspensions read's.** A page reads one row past its 50, and `next` marks the last row the store returned, never the last one shown. A page can be short, even empty, while `next` is set; a listing ends only when `next` is absent. `next` is plain: the last row read, `[session, key]` as base64url JSON with the session's bare id (resolved again in the caller's tenant), bound to nothing. It needs no seal, because every page is joined on the run's own owner and admitted per session: an edited cursor can only skip or repeat the caller's own entries. It can name the session and key of an entry the admission dropped, a session of the same owner the read refuses. An `after` that doesn't decode is refused with `AcrossSessionsCursorError` (on the engine root), which the view route answers as `400 invalid_cursor`: the client starts the listing again.

**A filter is the entry's key, a declared index, or one session.** `where: { key }` reads one entry a session by the primary key; `where: { index, value }` reads a declared index's entries in the same statement. `where: { session }` narrows either, or the whole collection, to the one session it names (a bare id, as `at({ session })` takes), in the store's query on the sessions join; a session the caller can't reach answers an empty page, never an error (FIX-2946). A screen of one conversation's board reads it this way, since a view can't use `at`. A field with no declared index is refused, naming it, never filtered after the read. Every entry an index filter returns is re-checked against the index, as `findBy` re-checks its hits. The index answers only in a session where it is built, so the index writer (`withResourceIndexWriter`) builds a session's declared indexes at that session's first write that carries them, fenced as a lookup's build is (begun before the write, completed after a scan of the collection, and dropped if a write that doesn't know the index cleared the marker meanwhile). A session whose index is not built answers every entry as a candidate, and the re-check keeps the right ones. The read builds nothing: such a session (one written before the index writer built indexes) costs that scan on every filtered read until a write or an in-session lookup (`findBy`) builds its index. A collection whose entries are lineage-shared can't be read this way and throws.

**The change topic.** A view's read is heard on one change topic per collection pattern per owner (`bus/owner-topic.ts`). Every write to any session's resources publishes one owner notice, through the one session publish surface (`publishSessionResourceChange`), once the host has a view, so the view hears an entry filed in a session made after it ran. The writer can't know which patterns a reader declares (a writer's `notes/**` against a reader's `notes/shared/*`), so the notice carries the written storage key, on the bus only, and the socket delivers it to each change topic whose pattern covers that key. On the wire a change topic is the user topic narrowed to `/sessions/<view flow>/<pattern>`; a storage path never begins with `/`. The mint grants it from the verified principal's user and organization. On the bus it has its own scope, `owner`, whose id names the user and the organization, so the user topic, which spans the user's organizations, never carries it. Each owner notice is narrowed to the flow instance of the session written. The mint resolves the caller at the view's flow, as the view route resolved the view's principal, and grants the change topic only for the instances the read's own admission admits for that principal (`namedRecordAdmission`), so a session the read leaves out never wakes the view either. A session's delete publishes one owner notice for the whole session, naming no key, which every change topic of its flow instance hears, so a view drops a deleted session's entries. A notice reaches a client on the subscription's own topic with no ids and no origin (a request id could be fetched to tell a session that exists from one that doesn't), and names the session only as its `partition`, which the socket sends as a keyed digest: a view reads again rather than learning which session or entry changed.

## Streaming Integration

State and resource mutations emit streaming events:

- `state_change` items track each scope operation
- `resource_change` items track resource mutations. Content writes (`writeContent`) emit on both single resources and collection instances (FIX-756 parity) — always without a delta, since content carries no state projection; clients take the batched-refetch path for content. A content `resource_change` signals that a write was made, not that the stored body differs from before — rewriting the same body still emits one
- `state_snapshot` items capture the full sequencer state at each step boundary (initial + after every step)
- `state_change` and `resource_change` items are **invalidation signals** — clients should refetch snapshots for source-of-truth reads
- In production mode, these items are transient (stream-only, not persisted)
- Set `persistStateChanges: true` on the flow to persist them (useful for devtools state timeline)
- Sequencer state snapshots are always trace-only and transient. The DevTool uses them to show state evolution across steps and loopBack iterations

## Canonical Authority

This document is authoritative for state and scope semantics. For full type signatures and resource/clientData details, refer to the published types in `@flow-state-dev/core`.


### Token-aware MessageLimit

`session.items.history({ limit: { tokens: N } })` now performs token-aware packing from newest to oldest using the configured flow `tokenCounter` and the active resolved model ID from generator execution.

