# Dispatched Work

A request returns, and some of the work it started has to keep going: an
implementation that takes an hour, a research pass, a draft nobody is waiting
on. The framework runs that work in a **child session** of the session that
started it, on a request of its own, and calls it *dispatched*. A flow hands it
off in one of two ways: a `dispatcher()` block in a running request, or a task
board with a `dispatcher({ action, session })` in its `workers`, which hands each
task it claims for that assignee to an entry declared under `flow.task.actions`.

This document owns one question the other docs each answer a slice of: **what
happens to dispatched work over its lifetime**, per deployment topology. What
crosses into the child and what does not, what guards the task a dispatch
leaves behind, where the child actually runs, whether it survives the process,
what `dispose()` settles, and what brings an abandoned run back.

Related, and deliberately not restated here:

- [State and Scopes](./state-and-scopes.md) → *Child sessions and scope* — what
  a child session inherits, and where a `sharedToLineage` resource stores.
- [Inbound Transports](./inbound-transports.md) — the dispatch operation on the
  host, and why a per-request config stops at a queue.
- [Action Forms](./action-forms.md) → *Dispatched: `internal` and `task`
  entries* — how a `task` or `internal` dispatch resolves its entry, and why
  neither is re-enterable from a public route.
- `packages/orchestration/README.md` → *Dispatching tasks through a dispatcher
  assignee* — the task-board surface that is the ordinary way to start one.
- `apps/docs/docs/server/background-work.md` — the HTTP surface for reading a
  session's children afterwards.

## What crosses into the child, and what does not

A child session is a separate `session` cell: its own state, items, history,
journal, metadata and session-scoped resources. It inherits the parent's
principal, tenant, org and flow kind, records `parentSessionId`, and carries
the parent's `lineageId` verbatim so a `sharedToLineage` resource resolves to
the same storage in both. (A child of a **cross-flow** dispatch takes the
*addressed* flow's kind and roots its own lineage — see
[Dispatching into another flow](#dispatching-into-another-flow).) Nothing else
is shared. There is no handle to the
parent's state and no cross-session read path; what the child needs arrives
with the dispatch, and what the child produces lands on durable resources both can
address.

What crosses, exactly:

- **The payload.** A `dispatcher()` sends its `payload`; a board's dispatcher sends the
  `TaskDispatchInput` envelope — `{ boardId, assignee, taskId, attempt, createdAt,
  incarnationId?, session?, payload }`, where `payload` is the worker input the drain
  packed at claim time, and `session` is present when the board's ledger is
  session-scoped: it names the session whose board holds the task (see below). An
  envelope that names a `partition`, from a release that kept boards per partition,
  is refused by name. The dispatch round-trips it through JSON before
  sending, so the in-process and queued paths see the same value and a payload
  that cannot serialize fails the task in the drain rather than in the child.
- **Identity, server-derived.** The envelope's `source` is the dispatch type
  (`task` or `internal`) and its principal is the sending request's. A block
  supplies the *target* of a dispatch and never the *authority* for it.
- **Provenance.** The child session record carries `topic` (the key it was
  derived from) and `coordinate` (`<type>:<target>`) as display labels. The
  child request record carries `metadata.dispatch = { type, target, from,
  key?, recipientLineageId?, taskId? }`. Read that bag only through
  `readDispatchStamp`, which is gated on `source: "internal"` / `"task"`.
  `{ from: true }` routes on the stamped sender (`from.sessionId`, and
  `from.lineageId` when present). Everything else on the stamp is correlation.
  `from.requestId` names the request that sent the dispatch, which is how a
  reader of the sending session tells which of its requests did; a record
  stored before it was stamped has none and still reads.
  `settleParentTask` does not read it.
- **The sending request's runtime config**, in-process only. See
  [What cannot cross the queue](#what-cannot-cross-the-queue).

### Which child a task lands in

The dispatcher's `session` policy decides, per task. Every task dispatch gets a
request of its own; the policy decides what keys its session:

| `session` | Keyed on | Use it when |
|---|---|---|
| `"per-task"` | the task id, or for a task filed with `followUpOf` the task it follows, so it runs in that task's child | tasks are independent |
| `"per-worker"` | the assignee, one child per claiming session | the worker should remember what it already did |
| `{ key: fn }` | what the function returns from the worker input | one issue across spec, implement and review |

The presets frame the board id into the key (`taskSessionKeyFor`,
`core/types/dispatch.ts`), so two boards' children stay apart even when their
task ids coincide; a custom key is used as returned, so two dispatchers that return
the same string share one child. A shared child serialises its tasks:
`defineFlow` defaults the entry a `per-worker` or `key` dispatcher dispatches to
`queue` concurrency, and an explicit policy on the entry wins. The in-process
runner always enforces it. An external runner enforces it only when its
adapter supplies a shared lease backend (`JobQueueAdapter.leaseBackend`): the host
takes the run's place before enqueueing and the job carries it
(`DispatchEnvelope.leasePlace`). Without one the host skips arbitration
(`createInboundTransportHost.ts`), so tasks sharing a child can overlap there.

The child id is derived, never chosen (`deriveDispatchRunSessionId`,
`engine/src/context/dispatch-run.ts`): tenant, principal, parent session,
lineage, the `dispatch` namespace and the key, each length-framed, hashed to
`dsx_<sha256[0:32]>`. The parent session is in the key material because every
other verb authorises by descent, so a child is reachable only *through* the
parent that owns it. The derivation is deterministic, which is what makes
"adopt if it already exists" the ordinary retry path rather than a conflict —
and `evaluateAdoption` re-checks the owning flow instance (`flowId`, with
`flowKind` and cardinality standing in for a record written before owners were
stamped), principal, tenant, org, parent and lineage before adopting, because
the public session-create route lets a same-principal caller pre-create a
record at that deterministic id. Two instances of one collection are two
owners: the target instance's id is part of the key material for a cross-
instance child, so the same conversation dispatching to `review-east` and
`review-west` gets two children rather than one adopted twice.

### Dispatching into another flow

An `internal` or `task` dispatcher may name a different flow — `flowKind` on the block.
Nothing about the mechanism changes: one envelope, one door, one request
record, the same session policies, the same handle back. What changes is
*which flow's entry map the target resolves on*, and therefore *when*.

`defineFlow` resolves a same-flow address, because it holds that flow's maps.
It cannot resolve a cross-flow one — the flow named is registered
independently — so the walk skips it and the seam does the lookup instead,
against the flows this process registered. The rule is unchanged, one keyed
lookup with no fallback; only the moment moves, and so does the shape of a
miss: `flow-not-found` for a flow this process does not have, `no-entry` for
one that has no such entry, both reaching the sending block as
`DispatchRefusedError`. Neither retries, queues, nor resolves the sender's own
map. The seam's flow lookup is wired from the host's registry
(`RequestHostConstructionInputs.resolveFlow`); a process without one refuses
every cross-flow address as `flow-not-found`, which is what it can honestly
say. An owner-pinned instance whose pin (`{ orgId, userId? }`, see `context/instance-pin.ts`)
the sending request's principal is outside is refused the same way, with the
same sentence, before a child session is written — the dispatch-side twin of the
HTTP doors' `404 Unknown flow`. Refusing there rather than at the child's
admission is what lets a board dispatch put the claim back and fail the task,
instead of reporting an accepted dispatch whose child
`createExecutionContext` then refuses, leaving the task claimed until its lease
lapses.

Two things about the child differ from a same-flow one, and both follow from
the boundary being a **storage** boundary as much as a routing one:

- **It belongs to the addressed instance.** `flowKind` on the block is an
  instance id, resolved exactly (`spec.flowKind === flow.id` is the sender
  itself; anything else goes through the host's `resolveFlow`, and a
  collection's bare kind is `flow-not-found`). The child's record carries that
  instance as `flowId` and that definition's `flowKind`, and its session-state
  defaults come from that flow's `stateSchema`, not the sender's.
  `parentSessionId` still names the sender's session. "Cross-flow" means
  `targetFlow.id !== flow.id`, so a sibling member of the sender's own
  collection is cross-flow. A reply's `session-not-addressable` check, and an
  `{ id }` delivery's, use `ownsRecord` — instance equality, not kind. A queue
  worker accepts the job's `flowKind` as the same exact address; historical
  cross-flow children keyed before instance ids existed are re-keyed in the
  offline owner migration, never adopted under a legacy key.
- **It roots its own lineage** instead of inheriting the sender's. A
  `sharedToLineage` resource stores under `scopeType: "lineage"` at the lineage
  id, with no flow anywhere in the key — so handing a cross-flow child the
  sender's lineage would put two flows' declarations on one durable cell. The
  registry validates exactly that hazard at user and org scope, where it can
  see both schemas side by side; it cannot see it here. Data crosses in the
  payload, which the entry's own schema validates, and that is the whole of the
  channel.

The target flow kind also joins the child-key material, so one parent
dispatching the same key to two flows gets a child for each rather than a
`key-occupied` collision between two unrelated addresses. It is appended only
for a cross-flow address, so same-flow children keep the ids they already
derive.

Two consequences worth naming. **A cross-flow child is not a descendant for
the verbs that authorise by descent** — `isDescendantSession` re-checks the flow
kind at every hop, and the dispatch-run arm beside it conjoins the flow instance
too, so `livenessOf` will not answer for one from the sending flow. And **addressing is
by flow kind**: both flows must be registered in the same process, and the
resolved instance's `flow.id` is stamped onto `metadata.dispatch.flowId` as
provenance rather than being addressable.

**Replies work the same way across the boundary.** The recipient answers with
its own `{ from: true }` dispatcher pointed at the sender's `flowKind` — the
same three requests as within one flow. The stamp supplies the session id and
the address supplies the flow; a delivery happens only when they agree, and a
sender session on some other flow is `session-not-addressable`.

A `task` dispatcher may take `flowKind` the same way: `defineFlow` skips the
other-flow address and the seam resolves it, with the same named miss.

**A `task` dispatcher's `flowKind` may also be looked up per task**: a function
`(task, ctx) => flowId | undefined` (`TaskFlowTarget`), handed the task's
assignee, id and packed input. It is resolved once per hand-over, before
anything is dispatched (`resolveTaskFlowKind`), and an empty answer is refused
`flow-not-found` naming the assignee. Such an address is always cross-flow, so
the reachability walk skips it like any other and the graph can only show it
as looked up per task; the entry it names is still declared. A function target requires `session: "per-task"`: the entry it reaches may
keep session state, so two tasks never share its child session. Only `task`
dispatchers take a function — an `internal` address stays a string, refused at
construction otherwise. The board's fallback (`defaultWorker`) may hold such a
dispatcher: it hands every task its named assignees do not route over under the
assignee on the claim ticket, so the receiving gate's assignee arm holds, and
refuses a task with no assignee before releasing the claim. A uniform `workers`
dispatcher is still refused: it has no assignee to address the hand-over by.
Workforce's worker lookup is the one function shipped for this
(`createWorkerLookup(...).flowKind`); Core and the board see a task, a name and
a flow id, and nothing about workers.

### A run as a resource's owner, fired by the host

A block starts no request as anyone but its own request's principal. A
service flow (Workforce's subscriptions) runs as the service, and what it
decides must run as each subscriber. So the host starts those runs, not a
block: `fireOwnerRunThrough` (`engine/src/durability/owner-runs.ts`), the
sibling of `fireWakeThrough`. It is not a `RequestHost` verb, so nothing a
running request holds can call it.

A request reaches it in one way only: the seam's service route. An internal
entry marked `service: { provider }` (`InternalEntry.service`) is not started
as the caller in a child session. The seam hands the envelope to the host's
`serviceRoute` operation (`createServiceRouteOperation`), which stamps the
event's sender as the calling session (a member, named by the marker's
`senderName` from that session's stored state, else the calling flow's kind,
whatever the payload said) and its `owner` as the caller's user and tenant,
runs `routeServiceEvent` as `service:<provider>` in the caller's org, and
fires only that user's runs in that tenant. The routing entry reads `owner`
and nominates no one else, so another user's subscription is never screened
or counted against the cap; the host's check is the backstop: a run the
routing names for another user is refused `other_user`, for another tenant
`other_tenant`, and never fired. The caller learns only that the
routing was accepted, not who it fired: the operation answers on acceptance,
because the caller may hold a queue's only worker slot and the routing may need
it. The routing and the runs it fires go on detached, held by the host's
shutdown drain like any dispatched child. Workforce's `publishEvent` is the one
caller.

The nomination (a user, an org, an optional tenant, a resource key) only picks a
cell. The run starts only when that user's cell for collections shared across
flows (`resolveSharedUserCellKey`, the one the schedule resolver reads) holds
the resource, the resource's stored `orgId` and `tenantId` are the nominated ones, and
the resource is not `enabled: false`. A
nomination for a cell that holds no such resource refuses as `no_resource`, the same
answer whether the resource is another user's or nobody's. `routeServiceEvent`
runs the service's entry, then reads each run its output names at the fence
(a run of another flow, or of an owner in another org, fires nothing) and
fires the rest, a bounded number at once, each run's failure recorded on it
so the others still fire. Every run of one resource starts in one session, and
every routing of one service in another, so a busy thread stores no session
per event. The three host-side starts (a wake, an owner run, a routing) share
one dispatch, `dispatchInternalAs`.

## The claim gate and the fence ticket

A task dispatch leaves the task `running` in the parent's ledger, owned by
a child that has not started yet. Between the claim and the child's first
statement there is no request, so a cancel or a reclaim landing in that gap
would leave the child proceeding from a stale snapshot. Two things close it.

**The child cannot reach the bare worker.** The flow declares a task entry as
a plain block, `task: { actions: { implement: { block } } }`, and the board
binds its claim gate onto the dispatch it installs at each dispatcher
(`bindTaskDispatcher`). `defineFlow` rebuilds every entry a reachable dispatch
addresses as `gate(entry)` (`createTaskGate`, `task-board/task-entry.ts`), so a
`task` dispatch resolves the gate around the block and never the block. The
gate's `inputSchema` is the envelope narrowed to *this* board's id, so a
dispatch addressed to a board since removed or renamed is refused before a task
is read. It also refuses an entry block that declares `sessionStateSchema`, at
its root or in a composed child (`assertDispatchEntrySupported`): a worker's
state belongs on the task, not on a session that may run many of them.

**An entry may name where its tasks come from instead of being reached by one
board.** `task: { actions: { work: { block, from } } }`, where `from` is a
binding `taskLedgers({ name, resolve })` builds: `resolve(ledgerId, ctx,
session)` maps the id a dispatch carries (the sending board's `boardId`) to
that ledger, or to nothing. `session` is the envelope's, `undefined` for a
sender whose board is not session-scoped. It is the same gate with a second ledger source: the board-bound
gate reads its one ledger, this one reads the ledger the dispatch names. An id
`resolve` does not answer for is refused (`UnknownTaskLedgerError`) before any
task is read, which keeps what the board-scoped input schema protects; then the
arms below run on that ledger in the same order. The id travels on the
envelope, so `resolve` must answer only for ledgers the running context may
read — a source that resolves only declared, org-scoped lists in the run's
organization, say — and the task re-read there authorizes the
run. The gate records the ledger id beside the claim (`currentLedger` on the
worker-body state) so its recorders settle on the ledger they read from.
`defineFlow` gates such an entry with no board in the flow; one a same-flow
board also dispatches to is refused, since one entry runs behind one gate.
Because the sender picks the session policy, such an entry may opt out of the
`sessionStateSchema` refusal (`allowSessionState`) when its session state is
its own and the same shape for every task.

**A session's board crosses a flow and stays that session's.** A
`session`-scoped `defineTaskCollection({ scope: "session" })` keeps one board per
session (FIX-2946; `partitionBy` is refused by name). The drain's claim ticket
names the session whose board it claimed on and the dispatch puts it on the
envelope, so the child, on this flow or another, reads and settles the task
there through `ctx.fns.<name>.at({ session })` (the board's
`ctx.resources.at`), which admits only the running owner's sessions, and never
computes the session from its own context: a board's gate resolves its ledger
at the envelope's session, and a `taskLedgers` resolver gets it as its third
argument. The gate refuses a ledger resolved at any other session, before the
task is read and again before the recorders settle it. Inside the run,
`ctx.fns.<name>.task()` names the claimed task and its board's session.

**The gate re-reads the task and runs the worker only if the claim is still
current** — the task exists, `attempts` matches, `createdAt` and
`incarnationId` match (so a task deleted and recreated under the same id is
caught), the status is still `running`, and the task still routes to this
assignee. Any miss throws `StaleTaskClaimError` (`code: "stale-task-claim"`) and
writes nothing, so the task is left exactly as the gate found it. What that
leaves behind depends on which arm refused: a superseded attempt or a task
routed elsewhere is still a live `running` claim, and stays one until its
lease runs out and the next drain reclaims it; a task already settled or
deleted has nothing left to reclaim. Every one of those arms is an identity
check, decided by reading, and they run before the lease arm — which writes —
so a dispatch about to be refused never extends a lease on a task someone else
is entitled to.

A **lapsed lease is not one of those arms**. Nothing renews the task's lease
while the dispatch waits in the host's queue, so a child that starts more than
a lease later finds a task the queue already counts as free. It takes that task
back rather than refusing it: `adoptLapsedLease` renews on the same attempt,
and the run proceeds if that write lands. It refuses on three arms, which all
carry `stale-task-claim` because what the dispatch must do about each is the
same — stop, and write nothing: the renewal is declined, so a reclaim
genuinely won; the task carries no committed lease span to take it back for; or
the collection answers the renewal with no verdict at all. Adopted rather than
refused, because this claimant has run nothing yet, so there are no side
effects to double up; refusing here would strand dispatched work behind
nothing worse than a deep queue.

Past the gate, the same read does three more jobs: it marks the task scope so
the worker's items are attributed, it **re-mints the claim ticket** from the
task it just verified, and it starts lease renewal from the child's own async
chain. The ticket is the fence every settlement is checked against, and it is
server-derived at both ends: the parent's ticket lives in an
`AsyncLocalStorage` that cannot reach the child, and a ticket carried on a
payload would be forgeable. This is why `settleParentTask` takes **no `claim`
parameter** — every field of a ticket is readable off the task `parentTask()`
exposes, so an argument would let a displaced child read the successor's
attempt and settle over work it no longer owns. A settlement whose ticket no
longer matches the task refuses `fence-rejected`.

The request host the child sees is a closed set of verbs: `parentTask()`
reads the one task this request was dispatched for, `settleParentTask()`
settles it, `livenessOf?()` asks whether requests this session dispatched are
still running, `resumeWait?()` resumes a turn in this session parked on a wait
gate (present only with durable execution), `wakes?` keeps the session's due
times, and `waits?` (FIX-2082) holds a wait's deadline bounds, the live depth
of the chain a new wait would join, whether a request has ended, and
`userStop()` (FIX-2239), the request of this session parked for a person,
if any, and
`sessions?.read(id)` reads one session of the same user, tenant and
organization as the request (its flow and a frozen copy of its `.readonly()`
session fields), or `undefined` for any other. Beside them, one fact:
`hasWaitSweeper`, true when this process runs a durability
sweeper, which fires the wake that resumes a wait at its deadline.

Waiting on a task is `getTask({ id, wait: true })`, offered only when the
host can hold a wait (`canHoldWait`: `resumeWait`, `hasWaitSweeper` and
`waits`) and the board opts in with `resumesWaits: true` (the filing
session's `onTaskSettled` pass resumes an owed wait when its task ends).
Waiting on a request this one dispatched is `dispatcher({ wait: true })`;
its park half is core's `waitOnRequest`, which a worker's wait on a message's
answer (`wait-for-reply.ts`, FIX-2239; no tool calls it since FIX-3299) uses too. A request's end resumes `{ requestId }` gates
in the session that dispatched it and, when the run that ended it resumed it,
in its own session too: a message queued behind a request stopped for a person
waits on a request nobody dispatched, for five minutes from when it was sent
(`QUEUE_LIMIT_MS`, `messages/queue.ts`), then lands beside the open stop. A request that never parked lists
nothing more (`resumeRequestWaiters`, `durability/wait-chain.ts`).
`createTask` never waits. A wait's deadline cancels
nothing: the work runs on. Identity is never a parameter to any of them.

## The rule that decides everything

**Locality is decided by the effective runner, not by `worker.mode`.**

`createFlowState` resolves `options.runner ?? #workerRunner`, then asks
`isInProcessRunner`, whose test is `runner === undefined || "dispatchLocal" in runner`.
`dispatchLocal` is the discriminator because it accepts a live `AbortSignal` and
`ResponseEmitter` — mixins that cannot cross a serialization boundary, so
a runner offering it is necessarily running the work here.

The two genuinely disagree, which is why the mode is the wrong thing to read:

- `options.runner` is mutually exclusive with `jobQueue`, so `mode` reads as
  its `colocated` default while the runner may be external.
- A custom runner exposing `dispatchLocal` is local whatever the mode says.
- `process-only` constructs **no** runner at all (`createFlowState` skips
  `createRunner` for that mode), so the effective runner is `undefined`
  — which is *in-process*.

Everything below follows from that one test.

## Topology matrix

| Topology | Effective runner | Where the child runs | Acceptance means | Survives the process? | `dispose()` waits? |
|---|---|---|---|---|---|
| No `jobQueue`, no `runner` | none (`undefined`) | this process | the child is registered here, and may still be awaiting execution | no | **yes**, bounded |
| Custom `runner` exposing `dispatchLocal` | that runner, **in-process** | this process | the child is registered here, and may still be awaiting execution | no | **yes**, bounded |
| Custom `runner` without `dispatchLocal` | that runner, **external** | wherever it routes the job | whatever that runner confirms on accept | its runner's answer, not ours | **no** — the child is never tracked, so nothing drains it |
| `colocated` | queue runner | a processing process (may be this one) | the job is on the queue | yes | a job this process has **claimed**: yes, *unbounded*; one still queued: no |
| `enqueue-only` | queue runner | another container | the job is on the queue | yes | no |
| `process-only` | **none** | this process | the child is registered here, and may still be awaiting execution | **no** | dispatched children **yes**, bounded; a claimed job yes, *unbounded* |
| No dispatch seam (a hand-built context) | — | nowhere | `NoDispatchSeamError` is thrown | — | — |

There is no "started" milestone to report — the column is acceptance, and
[What acceptance means](#what-acceptance-means) is the long form of these cells.

**Read the rows by what the runtime resolved, not by which option you typed.**
`jobQueue` and `runner` are mutually exclusive — `createFlowState` throws when
given both — and the low-level `runner` option is the one that most easily
gets misread here: it produces no `jobQueue` and no `mode`, so it looks like the
first row and behaves like the third if the runner it installs is external.
The effective runner is `options.runner ?? jobQueue.createRunner(...)`,
and `isInProcessRunner` decides everything downstream of it.

**Two different waits hide in that last column, and only one of them is
bounded.** The drain below waits for *in-process dispatched children* and races
`dispatchDrainTimeoutMs`. Separately, `dispose()` awaits the processing handle, and
for the BullMQ adapter that is a non-forced `Worker.close()`, which waits for
whatever jobs that process has already claimed. Any topology that consumes the
queue — `colocated` and `process-only` both, since `startProcessing` runs for every
mode except `enqueue-only` — therefore holds shutdown open for a claimed job
for as long as that job takes, with no framework budget over it. Size the
platform's kill timeout for the longest job, not for `dispatchDrainTimeoutMs`.

**`process-only` is the trap.** It is the natural place to start durable jobs and
the one place they silently are not durable. The mode consumes the queue and
dispatches nothing, so a dispatch there runs the child in the processing process
itself and enqueues nothing. A crash or a redeploy loses the run outright
rather than costing a retry. For the queue to own the work, dispatch it from a
process that has a runner — `colocated` or `enqueue-only`.

That the feature works at all in `process-only` is deliberate: a topology that
claims support while refusing dispatched work is not supporting it. Running it
in-process is the honest interim answer, not a durability guarantee.

**No seam is a different failure from no dispatch operation.** A context with
no `DISPATCH_SEAM` attached throws `NoDispatchSeamError` (`code:
"no-dispatch-seam"`) — a unit test, a hand-built mock. A seam that exists but
whose host was wired without a dispatch operation *refuses* with
`no-dispatch-operation`, a named refusal rather than a throw. A
`createFlowState` deployment wires one in every topology, and so does the
shipped HTTP router, so the refusal is reachable only on a runtime config
assembled without either.

## What acceptance means

The seam resolves once the child is *accepted*, and what that guarantees
differs by row above.

**In-process.** The child is discoverable in this process, and what that rests
on depends on the entry's concurrency policy. Under `allow` and `reject` it is
the run's own `activeRequests` registration — the request is discoverable, but
has not necessarily begun executing, and its request record lands a few store
round-trips later, so `GET /requests/:id` can still 404 in that window. Under
`queue` it is the enqueue-time registration *and* request record, both written
before the concurrency gate releases — the same stub the external path writes,
so this arm has no such window, but a child whose key is already held is
accepted while it is still waiting its turn. Either way nothing outside this
process is holding the work, so the guarantee ends at the process boundary.

Accepted-and-still-waiting is the state shutdown handles worst: a child cancelled
in that window is written `aborted` without ever having run (FIX-1121).

**Queued.** The request record has been written and the queue has accepted the
job. Both are confirmed before the seam resolves: a failed store write or a
rejected enqueue is reported as not started rather than as a start, so an
unreachable queue surfaces as a refusal instead of as silence. Because the
request is registered at enqueue time, an SSE client can attach to
`GET /requests/:id/stream` before any worker claims the job.

Acceptance is not execution. A queue with nothing draining it is an ordinary
state — the job sits there, and the caller finishes exactly as it would if a
worker were pulling. Whether the work ever ran is a question for the child
session's own request list.

**A refusal is decided before anything is dispatched.** That is what lets the
task board's dispatch put the claim back and fail the task against it: the task
is still genuinely the parent's to settle. A throw *after* the attempt cannot
rule out a live child, so the dispatch treats the two differently — refused
means hand the claim back; threw means leave the task to its lapsing lease.

## What cannot cross the queue

A `RuntimeConfig` holds live model resolvers, providers and loggers. None of
them serialize, so a **per-request** config cannot travel with an enqueued job.
The job payload carries the serializable envelope only — flow kind, entry,
input, identity, source, metadata, request id — and the worker runs it under the
`runtimeConfig` that worker was built with.

The shipped case is `fsdev run --model`. The override reaches every generator in
the command's own process, including in-process dispatched work, and stops at
the queue. `createInboundTransportHost` detects exactly this — an external
runner plus a launching config whose `modelResolver` differs from the host's
— and logs a warning naming the request that lost it.

The envelope contract this rests on, including why carrying the selected model
*id* across would not fix it, is
[Inbound Transports](./inbound-transports.md#execution-configuration-is-per-host-with-one-per-envelope-exception)'s.

## Liveness

A caller that wants to know whether the work it dispatched is still running
asks `ctx.requestHost.livenessOf(requestIds)`. It takes a batch and answers per
id; identity filters before the answer is built, so an id that does not pass
comes back indistinguishable from an unknown id. There is no enumeration and no
existence oracle.

**What passes, exactly.** The request must be under the caller's own principal,
tenant and flow instance, and its session must satisfy one of two arms:

- **the descendant chain** — the caller's own session, or one whose
  `parentSessionId` chain reaches it. `isDescendantSession` re-checks principal,
  tenant and flow ownership at every hop.
- **a dispatch run in the caller's organization** — a session carrying a
  `parentSessionId`, under the same principal, tenant, organization and flow
  instance, whichever session dispatched it.

The second arm is what lets a caller ask about work it dispatched from another
of its own conversations on the flow, rather than only about work hanging
beneath the asking session. It does not reach a session nobody dispatched, so a
conversation the same principal opened on this flow stays unreadable, and it
conjoins the organization explicitly: one person can act for two organizations
under one tenant, and the runtime treats those as two identities.

The two arms are both present on purpose. The walk is the one that keeps every
other case inside a subtree, and replacing it with the second arm would widen
the answer from "work I started" to "anything of mine on this flow".

**`false` means "no live registration was found", never "definitely dead".** A
request that completed, one never registered, and one whose registration was
lost all read the same, because terminal requests are deregistered. Treat
`false` as permission to stop waiting, never as proof the work did not happen —
re-dispatching on it alone is how double execution ships. Corroborate against
durable state you own first, which for a task dispatch is the task itself.

The verb is **absent** when the liveness gate refused at construction: the
request registry is not shared across processes, heartbeats cannot keep pace
with the stale threshold, or stale sweeping is off. Each makes the answer a lie
in a different direction, so the verb is missing and named rather than present
and wrong. `parentTask` and `settleParentTask` are unaffected.

## Shutdown: what `dispose()` settles, and what it does not

`dispose()` drains **in-process** dispatched children and no others.

The tracking is keyed on the same `isInProcessRunner` test: `onDispatched`
registers a child for the drain only when it runs here. An externally dispatched
child is deliberately untracked — the enqueue is already confirmed, so there is
no half-written task to strand, and its `finished` resolves only when some worker
completes the job. Waiting on that would block shutdown on a process this one
does not control, indefinitely when the workers live elsewhere.

Admission closes before the drain looks. Once `dispose()` begins, the dispatch
operation refuses new work outright (`notStarted`, with a reason — surfaced to
the sender as `dispatch-rejected`), which is what makes the drain's snapshot
complete rather than merely early. A dispatch already in flight arrives
afterwards and is refused: the child session record exists with no run, which
is the adoptable state a retry already handles, and a dispatch hands its claim
back and fails the task.

The drain runs in rounds, because dispatched work may itself dispatch and a
grandchild registered mid-await belongs to this drain too. Every wait races
`dispatchDrainTimeoutMs` (default 30 s; `0` skips the wait; the removed
`detachedDrainTimeoutMs` spelling is refused by name). At the budget it cancels
what is still running, gives it a brief window *inside* the same budget to
unwind, and reports the request and session ids it gave up on — on stderr,
even when the runtime logger is silenced, since work may have been left
unfinished.

**Shutdown cancels; settling is meant to be somebody else's job.** The drain
fires each child's abort controller and writes nothing on its behalf. One path
breaks that rule today: a child still queued behind the in-process concurrency
gate is written `aborted` by `terminateUnenqueuedRequest` at the moment the
drain cancels it, before it ever runs (FIX-1121). Everywhere else the division
holds, and it holds only because something else recovers — the next section.

## What a stopped process leaves behind, and what recovers it

A process can stop while dispatched work is still running — a shutdown that ran
out of budget, or a kill. That exposes two records, and they do not behave
alike: the task reads the same however far the child got, while the request
record has three different endings.

**The task** stays `running`, holding a lease nobody is renewing. Recovery
happens on the next claim, and it does **not** route through `queued`:
`isClaimable` admits a task whose lease has lapsed, and `applyClaimToTask` hands
it straight back out inside the atomic claim write — the task stays
`running` while `attempts` and `abandonments` both advance. Counting the
abandonment in the same write as the dispatch is what leaves no window where a
task has been re-dispatched but not yet charged for it.

Past the abandonment allowance that same write settles the task `failed`
(`applyAbandonmentSettlement`) rather than handing out another duplicate
execution. Settling *inside the claim write* is what keeps the board's exit
question answerable: a task left `running` with nobody on it still counts as
in-flight, so a board that neither re-claimed nor settled it would never report
`drained` or `blocked`.

`reclaim()` is a different thing and is easy to confuse with the above. It is an
explicit verb that returns a task to `queued` without touching `attempts`.
Lease-lapse recovery does not call it.

**A lapsed dispatched task resumes holding the launching drain open.** The
exclusion that lets a dispatched task drop out of the board's in-flight count
requires a live lease: `isDispatched` is `in_progress && runsElsewhere(task) &&
!leaseLapsed(...)`. Routing says where the work belongs, the lease says whether
anyone is actually on it, and a claimant that died before its child ever started
leaves a task that is dispatched by routing and abandoned in fact. So the task is
invisible to the drain while the lease is live and visible again once it lapses,
until some claim takes it back. The wake test reads the same lease, so a worker
stirs into an exit check that no longer calls the board drained.

### Two exclusions, and why only one is lease-gated

The routing exclusion above is not the only way a task drops out of a count. A
running task waiting on a person — an open question on it, a question or a
suspension mirrored from a `suspendForUser` stop (FIX-2131) — is excused from
`activeWorkerCount`, though `inFlightCount` keeps it. Both live in
`countWaitable` as separate predicates rather than one widened predicate,
because they answer different questions:

| | routing exclusion (`runsElsewhere`) | hold-wait exclusion (`waitsOnHold`) |
|---|---|---|
| Asks | where does this task's work belong? | is this task waiting on an open hold (a *human*, or an outside event)? |
| Derived from | the board's declared `mode` (FIX-2076) | the task's open holds |
| Applies to | `running` tasks | `waiting` tasks |
| Applies on | `mode: "delegation"` boards, every task | any board, in the active-worker count only |
| Liveness conjunct | **yes** — the lease | **no** |

The hold-wait exclusion is what lets a `complete-or-blocked` board whose only
open tasks wait on a person stop `blocked` instead of polling them: nobody is
working them, and the answer is a write that starts the task's next turn on its
own. It needs no lease conjunct because a task waiting on a person holds no
lease — the turn that asked gave it up — so there is no claimant that could
have died while the task still says someone is on it.

A task waiting on something outside the board is excused the same way: an
`external` own hold (FIX-2578), such as a coding task's wait on its pull
request. Its actor is `"system"`, never a
person, so `holdActorOf(row)` says `"system"`, the Inbox does not list it and the filer is not told of it; but nothing in a drain moves
it either, so the excuse reads `waitsOnHold` (any open hold), and a board whose
only open tasks wait so ends `waiting-on-an-event`, after the user rung. Any
line answers it: a person's line typed in the task's session (`from: "user"`),
or a delivered message to that session (`from: "service"`, with the sender's
handle as `by`, its words shown to the run quoted as the sender's). Like a
question's answer, that owes the same attempt one more turn.

`runsElsewhere` is the board's declared mode, not an inference from its
assignees (FIX-2076): a delegation board's every assignee dispatches, so every
running task is another session's, and a plan board's runs in the drain, so none
is. `taskBoard()` refuses a board whose assignees contradict its mode, which is
what keeps the predicate true without reading the task. It needs no run state, so
it survives a restart. A dispatching board still freezes the assignee while an
attempt holds the task (`setAssignee` on an `running` task
declines `immutable-assignee`), because the child's routing key derives from it;
a waiting task can change hands (FIX-1780), and its next claim hands it to the
new assignee.
`claimedBy` would not do — the child never claims, so a dispatched task still
carries the session of the parent that claimed it.
The run's own coordinate is `run`, which the claim gate writes from inside the
run (FIX-1668).

**The request record** depends on how far the child got. Four endings; only the
third leaves a task mid-flight, and the fourth leaves no task at all:

- **It unwound inside the shutdown window.** The drain fires the child's abort
  controller and nothing else, so `runAction` sees a signal with no persisted
  abort intent, takes its disconnect path, and writes `interrupted` itself — the
  same resumable status a sweep would have written, arrived at without one.
- **It never started.** A child still queued behind the in-process concurrency
  gate is written `aborted` when the drain cancels it. It reads as a deliberate
  cancellation rather than something to resume, and it is the contradiction
  FIX-1121 tracks.
- **It could not unwind in time** — the budget expired mid-run, or the process
  was killed outright. This is the record that stays `running` until a sweep
  marks it `interrupted`, the status a run can be resumed from.
- **It died inside the persistence window, and left no record to mark.** On the
  `allow`/`reject` arm, acceptance resolves at the `activeRequests` write and
  the request record lands a few store round-trips later — the window
  [acceptance](#what-acceptance-means) describes. A child killed in between
  leaves a registry entry and no record, so the sweep's `get` returns
  `undefined`: it deregisters the entry and has nothing to mark. Nothing reads
  `running`, and nothing records that the child existed at all. The gap is
  narrow and it is not empty, so a caller reconciling by request id should treat
  "no record" as a possible outcome of a dispatch it was told was accepted.

An operator reading a store after a shutdown should therefore expect a mix, not
one status. Three things run the sweep that clears the third case:

1. **Runtime init** — `createFlowState`'s `#detectInterruptedOnStartup`, on every
   runtime init, router or not, honouring the `detectInterruptedOnStartup`
   option. Retained rather than fire-and-forget, so `dispose()` can let it finish
   before closing adapters — within a bound (`RECOVERY_SWEEP_DRAIN_MS`, 5 s), so
   a store that has stopped answering cannot wedge shutdown.
2. **A periodic sweeper** — `createStaleRequestSweeper`, built by
   `createFlowApiRouter`, so it runs wherever a router exists *and* sweeping is
   on: at `staleSweepIntervalMs <= 0` the factory returns a no-op handle and
   nothing periodic ever runs.
3. **A client poke** — `POST .../check-interrupted`, which the DevTool calls on
   mount and on every session-list refresh. It is the only one of the three
   scoped to a caller. Besides the path's `userId` and the caller's
   organization (or, reached anonymously in a mixed app, the open instances;
   see [Authentication](./authentication.md)), it admits only entries whose
   tenant matches the request's (`tenantMatches`, the rule retry and continue
   apply), before it reports or writes anything; a caller with no tenant header
   sweeps only entries that have no tenant. The startup and periodic sweeps
   pass no caller filter and cover every tenant. Its `staleThresholdMs` query
   is floored at the host's resolved threshold: a caller can widen the
   heartbeat window, never tighten it, so a poke cannot reap a run the
   server still considers alive.

All three converge on the same write: re-read the record, then move it from
`in_progress` to `interrupted` through `RequestStore.setFieldsIfStatus`, the
conditional write the abort route also uses. The status check and the write are
one atomic step inside the store, fenced to the incarnation the sweep read. A
request that reaches a terminal status between the sweep's read and its write
keeps that status and every field its run wrote; the sweep writes nothing over
it, still removes the stale active entry, and does not return the request as
interrupted, so no caller offers it for retry. Running the three together is
therefore safe in outcome. One thing it does *not* buy is worth naming.

**The two startup sweeps are not ordered.** `createFlowState`'s runs from
runtime init and `createFlowRouteHandlers`' starts when the router is built,
neither awaiting the other, so on a router deployment the second can begin while
the first is still scanning and see the same tasks rather than finding the work
done. Both write the same status, so an overlap costs a duplicate write rather
than a wrong one — "the second pass is an empty scan" is the common case, not a
guarantee.

The sweep only picks up a record whose executor heartbeat has been quiet longer
than the staleness threshold. That delay is load-bearing: a request that has
gone quiet for a second is not the same as one nobody is running, and treating
them alike would reclaim live work.

So a task reading in-progress just after a process stopped is expected, and it
clears itself. If nothing ever runs against that store again, nothing sweeps it,
and the task stays as it is.

## Where the invariants live in code

| Concern | Module |
|---|---|
| Locality test | `engine/src/transports/host/in-process-runner.ts` → `isInProcessRunner` |
| Dispatch operation install, drain, disposal gate | `engine/src/flowstate/createFlowState.ts` (`dispatchDrainTimeoutMs`) |
| The dispatch seam: entry, session, envelope, start | `engine/src/context/create-request-host.ts`, `engine/src/context/dispatch-operation.ts` |
| Child session derivation and adoption | `engine/src/context/dispatch-run.ts` |
| Session policy and the child key | `core/src/types/dispatch.ts` → `taskSessionKeyFor` |
| The dispatch at a board's dispatcher | `orchestration/src/task-board/blocks/dispatch-task.ts` |
| The claim gate | `orchestration/src/task-board/task-entry.ts` → `createTaskGate` |
| Reading which assignees dispatch; construction-time refusals | `orchestration/src/task-board/dispatch-assignee.ts` |
| Per-dispatch runtime config and the override warning | `engine/src/transports/host/createInboundTransportHost.ts` |
| Interrupted-request detection | `engine/src/execution/request-recovery.ts`, `engine/src/execution/stale-request-sweeper.ts` |
| Lease and abandonment | `packages/orchestration` → task substrate |
