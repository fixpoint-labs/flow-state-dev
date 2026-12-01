# FIX-2942 · Decisions

[Spec](SPEC.md) · **Decisions**

The epic already decided the reach, its admission and its notice (ER-1 to ER-3), and the owner
decided that a write across sessions is a plain write (epic [Q1](../../epics/FIX-2941/DECISIONS.md#q1)).
Three calls are this issue's own; D3 came from the owner after implementation began.

## The tree

```mermaid
flowchart TD
  I["FIX-2942"] --> D1["D1 · a webhook-started turn reaches no other session · two server-bound exceptions"]
  D1 -.->|"rejected"| X1["every turn reaches freely until FIX-2686"]
  D1 -.->|"rejected"| X2["refuse only plain writes from the webhook source"]
  I --> D2["D2 · a turn started by a write is a wake on the owner's entry"]
  D2 -.->|"rejected"| X3["start a turn per write"]
  I --> D3["D3 · a request record from before orgs is refused, never given its session's org · no migration"]
  D3 -.->|"rejected"| X4["normalise it at read with its session's org"]
  D3 -.->|"rejected"| X5["build a migration that attributes it"]
```

Solid edges are what you sign. Dashed edges lost.

<a name="d1"></a>
## D1 · A turn a webhook delivery started, directly or through the runs it fires, reaches no other session; a board's settle on the claimed task's session and a subscription delivery are the two exceptions

| | |
|---|---|
| **Instead of** | Let every turn reach other sessions until [FIX-2686](https://linear.app/fixpoint-labs/issue/FIX-2686) marks untrusted turns · or refuse only plain writes from the `webhook` source and let any named action run |
| **Because** | A webhook turn reads text a stranger wrote (a PR comment). The narrower rule has two holes. A service delivery's routing and the owner runs it fires are dispatched as `internal` (`dispatchInternalAs` in `owner-runs.ts`), so the `webhook` source never reaches the worker a PR comment wakes. And a named action is history, not a check: an action that takes a session id lets the text pick the session, and a read brings another conversation's data into a turn that can reply with it. So the delivery's origin rides the dispatch envelope beside the source, set by the server (`routeServiceEvent` passes it to every run it fires), never read from metadata (BP-031). The two exceptions take their session from a server-held record, the claimed row (`ctx.task.session`) and the thread index row, never from the model or the payload, and each keeps its own check: the claim, the delivery's verdict |
| **Locks in** | Until FIX-2686, a webhook-started turn can't read, list, write or call `acrossSessions()` on another session; each is refused alike, naming the rule and never the target. An app whose webhook worker needs more waits for FIX-2686. The mark follows dispatches, not data: a task the turn files in its own session, or the filer's wake after a settle, is not marked, and carrying it through data is FIX-2686's. FIX-2686 widens the same refusal to every untrusted turn |

![D1: a webhook-started turn reaches no other session except two server-bound operations, chosen, beside refusing only plain writes from the webhook source. Decides it: a stranger's text choosing which conversation is read or changed. Price: a webhook worker that needs any other reach waits for FIX-2686. Locks in that the origin rides every run a delivery fires; flips if FIX-2686 lands first](figures/d1-webhook-writes.svg)

It comes down to a stranger's text: if the turn can name a session, the text can choose it.

**What would change my mind:** FIX-2686 landing first. Then the refusal keys on its marking, and
the delivery origin is not added. Or a webhook worker in real use that must read another session:
that read becomes a third exception, bound to a server-held session the same way.

<a name="d2"></a>
## D2 · A turn started by another session's write is a wake on the owning session's entry; wakes already coalesce per session

| | |
|---|---|
| **Instead of** | Start a turn per write that asks for one |
| **Because** | The wake store keeps one wake per tenant, session and entry, and a second wake folds into the first (`coalesceWake`). Fifty sub-tasks ending at once then start one turn of the filer, which reads every ending. A board's notices already reach their filer this way |
| **Locks in** | A turn woken by writes from other sessions reads what changed, not one event: it can't assume one write per turn. A definition that wants a turn per write has no way to ask for one |

![D2: a write's turn is a wake on the owner's entry, chosen, beside a turn per write. Decides it: a burst of fifty endings. Price: a turn reads every change, not one. Locks in that no definition gets a turn per write; flips if a definition needs strict one-turn-per-event delivery](figures/d2-coalesce.svg)

It comes down to a burst: a turn per write is fifty turns for fifty endings.

<a name="d3"></a>
## D3 · A request record from before orgs is refused at every entry point and never borrows its session's org; no migration is built

| | |
|---|---|
| **Instead of** | Normalise it at read with its session's org (what the admission slice shipped, with a timestamp check that the session was born no later than the record) · or build a migration that attributes old records |
| **Because** | An old record does not say which incarnation of its session wrote it. A session id can be deleted and taken again, possibly in another org, and Codex showed three ways the timestamp guess fails; the worst puts one person's old request under another org. The owner, Nov 28: "No migration required, we can just refuse. I'm fine to reset data where necessary. I'm trying to prevent migration bloat that isn't necessary yet until we fully launch and have users." |
| **Locks in** | FIX-1442's BR-14 answer everywhere: the owner (same user and tenant) gets `409 migration-required` from every request route, and from an action that reuses the id (the HTTP route keeps the owner's id so the claim can refuse it; `UnattributedOrgError` below it); anyone else gets the unknown-id answer, and the listings withhold it. Such data is reset, not migrated. Flips when there are users whose data must survive: then a migration, not a read-time guess |

## Decided, not asked

- **Admission is ER-1's, on one principal set at the door** (owner direction, Nov 27).
  `{ userId, orgId, tenantId, resolvedBy }`, built on core's
  `ResolvedPrincipal`. `host.resolvePrincipal` sets it once; dispatch, sub-flows, owner runs,
  wakes, schedules and webhooks carry it unchanged, and a run started from a stored record reads
  the principal the record stored. `RequestPrincipal`, `InstanceCaller`, `InternalPrincipal` and
  the schedule's principal shape retire onto it. Never HTTP credentials: a runner's envelope
  carries none.
- **One owner comparison, used by every door.** User, org and tenant, exact. It replaces
  `principalOwnsRequest`'s compare, which counts a record with no org as owned, the org check a
  block-side rule added to make up for that, and the user and org compares in
  `ownResolverVerdict` and the view host rule. A no-org session is refused before it, by
  `isOrgAttributed`, as the routes already do. A request record from before orgs is refused,
  never given its session's org ([D3](#d3)).
- **An own-resolver target matches on the resolver.** It admits a run when its resolver's identity
  equals the principal's `resolvedBy`: the resolver plus the host settings applied to its answer,
  the key the HTTP list already resolves once per. That is the HTTP list's answer, on a value that
  rides a runner's envelope. No match by flow id. The settings are in the value, so two
  configurations of one resolver never collide, and an absent `resolvedBy` on either side never
  matches.
- <a name="owner-only"></a>**Reach is the owner check alone, plus the marks the doors attach**
  (owner decision, Dec 1). Nothing on the principal or the session says whether a person or a
  machine stands behind a run: no `kind`, no recorded session kind, no backfill, no parent walk.
  A named reach is admitted by the owner chain (`fenceNamedReach`, then `admitNamedSession` /
  `namedRecordAdmission`, the own-resolver check, `ownsRecord`), user, org and tenant exact.
  The one mark today is the webhook delivery's origin (`readDeliveryOrigin`), which
  `fenceNamedReach` reads, with its settle and subscription exceptions ([D1](#d1)). The owner's
  principle, now tenet 8 in `docs/philosophy.md` ("Untrusted input has its own path"): "In
  general we should be encouraging and implementing designs where what listens to comments is
  not the same path as trusting the user. Between having a principal that we can check and
  apply extra guards on, and a machine only action path that can also provide those guards,
  it's there that we enforce what additional security measures we take, where we can analyse
  the contents of the request and decide if it is unsafe or not."
- **Schedules on the gateway principal share one owner, on purpose.** A schedule that names no
  person, or names the gateway, runs as the gateway's one principal, so those schedules, and the
  wakes and children in their sessions, reach each other's sessions. They are framework config
  run by the host, not untrusted input. A schedule naming a real person runs as that person and
  reaches what that person reaches. If a schedule carries untrusted content, its door is where
  a mark belongs (tenet 8), not the owner check.
- **Known gap, closed by FIX-2686.** The delivery mark follows dispatches, not data: a wake a
  webhook-born session later fires, and a task a marked run files for a worker, run unmarked as
  the delivery's principal (usually `defaultUserId`). Under owner-only they reach every session
  that principal owns. The machine rule hid this; FIX-2686 (an Urgent launch blocker) carries the
  mark through wakes and filed work.
- **Stored records are not migrated.** A `principalKind` field on a stored session or request
  record is ignored on read; data is reset pre-launch rather than migrated ([D3](#d3)'s stance).
- **`mcp` and `cli` are a person's** (coordinator call, Nov 27). Their doors resolve a principal
  through `host.resolvePrincipal`, as `http` does, so the caller is whoever the credentials name.
  An agent holding a person's token acts as that person over `http` too; classing `mcp` apart
  would be a second answer to the same credentials, not a safer one.
- **One convergence point.** Every named reach goes through one function that runs the admission
  chain, so a resource read, write, list and a claim can't disagree. Tested by the seven refusal
  cases on every verb.
- **Writes are versioned, not locked.** Two sessions writing one copy conflict the way two local
  writers do, and the definition's checks arbitrate. This answers FIX-1283 for named reach.
- **A whole-copy operation acts on one copy** (ER-3): list, count, claim the next task, and hear its
  changes act on the copy named, or the block's own.
- **The accessor's docs say when to use `ctx.sessions`**: for what isn't a resource.
- <a name="single-resources"></a>**Collections and single resources are both reachable; a single
  resource through an async handle** (owner direction, Nov 28, after the spec merged). The first
  build reached collections only and threw on a single resource, because a single resource's state
  is a synchronous property read and the admission is async. The owner called that "an odd
  inconsistency and an annoying limitation". So `ctx.resources.at({ session }).<single>` is an
  async handle (`NamedSessionResourceRef`) with the own-session verbs, named as they are there
  (`patchState`, `setState`, `updateState`, `incState`, `pushState`, `getOrPatchState`,
  `readContent`, `readContentRaw`, `writeContent`), each returning a Promise. The own-session ref
  has no read verb, since its state is a property; the handle reads it with `readState()`, named
  after `readContent()`, the smallest clear async read. Admission, the refusal shape, the webhook
  fence and the owner rule are the collections', on every verb. A write's notice goes on the
  named session's topic, and a single resource takes the collection's `wakeEntry` option, on the
  same owe-before-write path. Naming the run's own session hands out the same async handle over
  its own ref, so code naming a session it was handed meets one shape. `acrossSessions()` stays
  collections-only: it pages rows across sessions.
- <a name="views"></a>**A view may read another session through `at`; its reads are recorded like
  its own, and a write is refused** (owner direction, Nov 28). The first build threw on `at` in a
  view, though nothing in this spec asked for that. The owner's reason for lifting it: there is no
  security reason to refuse, since `at` runs the same owner admission in a view as anywhere (user,
  org and tenant, and the own-resolver check), and refusing made an
  arbitrary limit. The throw only kept a view from going stale, because `at` reads were never
  recorded. Now each verb on a named session's handle records its read once the session is
  admitted (`ViewDependencies.sessionResource`), heard on that session's topic and, for a
  lineage-shared reach, on the owner's user topic, the topics a write there already publishes on:
  no topic is added. A session refused, or one no one holds, is never named. A view writes nothing,
  so a write through the handle meets the view's existing refusal (`read_only`, from its read-only
  stores). Every view scope may use it, as it may use `acrossSessions()`; a user or org view, with
  no session of its own, is admitted by its principal alone, and keeps the session declarations
  `at` reaches by. So a view that reads one named session can name it with `at`, or read it
  among the rest through `acrossSessions()`: both work in a view.

## Considered and dropped

| Alternative | Why not |
|---|---|
| A new owner compare on user, org and tenant | Narrower than the routes: it admits a no-org session and a session an own-resolver flow refuses (epic analysis) |
| Reach through `ctx.sessions.get(id).resources` | A second door to sessions beside the resource accessor. The concept doc weighed it and rejected it |
| Machine markers beside the principal: a schedule metadata stamp, a `"system"` id check, a session flag | Three ways to say one thing, each read at a different door. `kind` on the one principal replaced them (owner direction, Nov 27), and was itself dropped on Dec 1 (below) |
| `kind` on the principal and a session's recorded kind, with a backfill and a parent walk: a machine owns nothing (shipped Nov 27, removed Dec 1) | A gate on the trusted path keyed on where a run started, which tenet 8 rules out. It refused legitimate work (a host-opened worker session reaching its owner's board) and needed a write-once session field, a backfill from the first request and a bounded parent walk to hold up. The owner check is the boundary; untrusted input is judged at its door, which marks the runs it starts |
| Match an own-resolver target by the caller's flow | Gives a different answer from the HTTP list, which resolves per resolver. Nothing set the flow field |
| A lock that only the owning session writes | The workarounds this epic deletes exist because writes were forbidden ([concept doc](../../../docs/internal/design/scopes-and-sessions.md#why-writes-arent-locked)) |

## Analysis

2026-11-26 · watermark 2026-11-25 (the epic's analysis) · **Right approach.** Run over the whole
spec set, in the epic agent's own context: this dispatch had no sub-agent to give it.

1. **Reuse:** both Adds extend existing pieces (the resource accessor, the routes' admission). The
   wake store and the change bus carry the notice. See [Builds on / Adds](SPEC.md#whats-already-here-and-the-debt).
2. **Prior art:** Temporal routes a write into another workflow through a signal its history
   records; the owner chose plain writes (Q1), and where a stranger's text is near, D1
   keeps only two named actions, each bound to a server-held session.
3. **Other shapes:** a sessions-handle door, recorded under *considered and dropped*.
4. **New factors:** FIX-2686 is open and Todo; D1 is its stop-gap. No other issue since the
   watermark touches resource resolution.
5. **Necessity:** every later child builds on it.
6. **Ergonomics:** one method; the docs line separates it from `ctx.sessions`.
7. **Concerns:** D1's refusal must not block a board's settle or a subscription delivery. Both
   stay open as server-bound exceptions; no other named action is exempt.

## Notes from review

- "**FIX-2942 D1: the webhook refusal is easy to route around.** Keying on dispatch type `webhook` reads a trusted source (BP-031), good. But the escape hatch is "a named action", and any flow can expose a named action that does an arbitrary write. The stop-gap therefore protects only apps that don't do that. Fine as a stop-gap, but the spec should say so plainly, and say how a wake started by a write that a webhook turn made is typed (the derived turn is not `webhook`; the untrusted text can ride the data it wrote). If that is FIX-2686's job, link it as the owner of that case." — jhoffner, set review round 1
- "`ctx.resources.at({session})`, `ctx.cap.<name>.at`, `ctx.sessions` and the parent-row read on the request host are four doors to another session. The set removes the last and documents the first two. Good; make sure the FIX-2942 docs section ships with the first PR, not at release, so the two-doors rule is never in the code without its rationale." — jhoffner, set review round 1
- "Admission is one function per spec text ("one convergence point"). Make that a single exported function in `engine` that both the routes and the block path call, so the routes aren't left on the old multi-function chain. The set says "extends", but a shared entry point is the only thing that keeps them from drifting." — jhoffner, set review round 1
- "Acceptable stop-gap, not the long-term rule: transport=`webhook` is simpler than refusing all cross-session writes until FIX-2686, but it is a second phase. When FIX-2686 lands, plan to subsume this branch so resource code doesn't keep a delivery-specific admission table." — Cursor bot, round 1

These are inputs, not instructions.

## How it got here

- **Draft (Nov 26)** in the epic's spec set, after the owner decided Q1 (plain writes) and Q2.
- **Set review:** D1 narrowed to plain writes after the set review found that a task session
  woken by a service delivery settles on its filer's board.
- **Set review round 2 (Nov 26):** D1 widened from plain writes to every reach, with two
  server-bound exceptions, and its origin carried through the routing and owner runs a delivery
  fires. The Cursor security review showed a named action lets the text pick the session; Codex
  showed owner runs are dispatched as `internal`, so the `webhook` source alone fenced nothing on
  the service-delivery path (checked in `owner-runs.ts`).
- **Amendment (Nov 27), after the spec merged.** Review of the admission slice found five
  principal shapes, three machine markers and four owner compares. The owner directed one
  principal set at the door, `kind` for machines, one owner comparison, resolver-identity
  matching for own-resolver targets, and a backfill for existing sessions (#5787). This
  amendment folds that into the two "Decided, not asked" entries above, and ER-1's wording in the
  epic with it.
- **Amendment review (Nov 27).** Gitar's five findings and Codex's P1 on the amendment folded as
  spec text, none changing direction: the parent walk is bounded, trusts only the dispatch seam's
  `parentSessionId`, binds to the parent's incarnation and fails closed; `notification` and any
  unlisted source read as machine; the request-id claim normalises a pre-org record before the
  exact compare; an absent `resolvedBy` never matches; and the new mechanisms each got a Signal
  row with a control that must fail it. `mcp` and `cli` stay a person's (entry above).

- **Amendment (Nov 28): single resources are reachable too.** The owner directed that
  `ctx.resources.at({ session })` reach another session's single resources as well as its
  collections; the entry [above](#single-resources) records the async handle and why.
- **Amendment (Nov 28), owner decision.** D3: a request record from before orgs is refused at
  every entry point rather than read with its session's org, and no migration is built. Codex
  showed three ways the incarnation timestamp check fails. The borrowing and its incarnation
  check are removed; the "Pre-org request retry" check row now asserts the refusal.
- **Amendment (Nov 28): a view reads another session through `at`.** The owner lifted the
  build's refusal of `at` in a view, for reads only; the entry [above](#views) records why and how
  its reads are heard.

- **Amendment (Dec 1), owner decision: owner-only reach.** The machine rule refused a run in a
  host-opened session (Shift Manager's Lab workers, FIX-2946's task sessions) its owner's other
  sessions. The owner removed it: the owner check is the boundary, and untrusted input is judged
  at its own door (tenet 8, #5943). `kind`, the session's recorded kind, its backfill and the
  parent walk went with it. An audit of every machine principal found none carrying a person's
  identity taken from untrusted input outside the webhook guard; it did find the follow-on runs
  the delivery mark doesn't reach, which FIX-2686 now closes. The entry [above](#owner-only)
  records the rule, the gateway's shared owner and the gap.

**Open: none.**
