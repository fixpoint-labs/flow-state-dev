# The Default Workforce Worker Flow — Locked Contract

A team describes a worker in a file — a name, a description, some instructions — and gets a
working agent. Four separate pieces of work build toward that promise at the same time, in
four separate checkouts: the agent itself, its skills, its memory, and the teaching material.

This document is what they all read, so they do not each invent a different answer. It fixes
what the pieces owe each other. **It is a contract, not a design** — it does not build the
worker flow, wire its skills, compose in its memory, or write the guides. Those are
FIX-1363, FIX-1362, FIX-1364 and FIX-1366, and each cites this file rather than re-deriving it.

**Status: the contract has shipped.** Both facts it was written against have been closed. It is
kept as the record of what the pieces owed each other, and of the constraints a change in this
area is still bound by — not as a description of pending work.

The two facts it was written against, and where each landed:

- **A worker file carrying only instructions was refused.** `hireWorkforce` required a `flow:`
  key. It no longer does: an absent key resolves to the built-in `agent` worker flow, and only a
  *present* `flow:` that names nothing still refuses (C2).
- **A worker's skills were not that worker's.** The skills library keyed its collection at
  `"skills"`, org scope, with no per-worker isolation, so two workers in one org shared a bucket.
  The worker flow now declares `flowIsolation`, and each worker is seeded from its own resolved union (C3).

One property of that second fix is worth carrying forward, because it reaches callers: the
collection is **user-scoped** (FIX-1789; it was org-scoped before). A worker's skills drawer is its
own working state, and org scope is shared with every member of the org, so the built-in keeps it
in the scope of the user the worker runs for, isolated per worker. A request to a built-in worker
sends `userId`; the worker's skills resolve for that user. Two people never share one worker's drawer.

Related, and deliberately not restated here:

- [`docs/internal/design/testbed-agent-drift.md`](../internal/design/testbed-agent-drift.md)
  — the drift audit this contract cites for evidence. A dated characterization, explicitly
  not maintained. **Where it disagrees with C3 below, this document wins** (see C3).
- [`packages/workforce/README.md`](../../packages/workforce/README.md) — the hire surface as
  it ships today.
- [`docs/contributing/architecture-reference.md`](../contributing/architecture-reference.md)
  — carries the two rows a reader needs without opening this file.

The diagram is the shipped shape: an absent `flow:` hires the built-in worker flow, and a worker's
skills are stored under that worker's own instance id.

```mermaid
flowchart TD
  W["WORKER.md<br/>instructions, no flow:"] --> H[hireWorkforce<br/>the one admission gate]
  K["worker flows map<br/>built-in merged underneath"] --> H
  H -->|absent flow:| A[built-in worker flow]
  H -->|unregistered name| X[refuse, by name]
  A --> P["prompt: [default, teamInstructions, instructions, package instructions]"]
  A --> S["skills: org ∪ team (team workers) ∪ worker<br/>stored per worker"]
  A --> M["memory: existing scopes<br/>composed in by the app"]
  A --> T[model + tools from configSchema]
```

---

## C1 — Composition, not a type

The built-in worker flow is a flow like any other, and its settings bag (`configSchema`) is
`workerConfigSchema().extend({ model, tools, skills })` — two sets, named here rather than counted,
because a custom-worker-flow author hand-rolling the wrong half gets a flow that refuses the whole roster
at boot:

| | Keys | Whose |
|---|---|---|
| **The admission contract** | `instructions?`, `teamInstructions?`, `workerSkills`, `workerTools`, `workerPackages?`, `workerId`, `delegates`, `delegatesExcept?`, `defaults?` | The framework's. Every hireable worker flow admits these, by composing `workerConfigSchema()` (`packages/workforce/src/worker-config.ts`). |
| **This flow's own** | `model`, `tools`, `skills` (the switches) | The default worker flow's alone. They sit at the top level beside the contract's, where the framework closes the set and an undeclared key refuses by name. `tools` is the one of the three that is **reserved** — see below. |
| **The hire step's** | `flow`, `description`, `userSession`, `resources` | Never a worker flow's. Read and removed before admission, so no `configSchema` sees them — see `resources` below. |

**`resources` is taken outright, and is not a setting at all (FIX-1381).** Where `tools` is a key a
worker flow declares and the hire step reads, `resources` is a key the hire step *consumes*: it names the
documents that worker may touch, it is removed from the bag before admission, and it never reaches a
worker flow's `configSchema`. So a worker flow may not declare a `resources` setting of its own — one that did
would simply stop receiving an authored value. The narrowed map it produces replaces the worker flow's
flow-level resource map for that worker; `packages/workforce/src/worker-resources.ts` is canonical for
the grant shapes and the refusals.

**`tools` is reserved across hireable worker flows, for one meaning: the names of tools this worker may call.** It is not a contract key — a worker flow declares it itself, or does not declare it at all — but a flow that declares it may not give it some other meaning, because the hire step reads it. A name in `tools:` is resolved against what is registered for that worker (for a team worker, its own `blocks/` folder and then its team's; for every worker, the blocks of the packages it holds; a name none of those register goes on to the worker flow's catalog). An org worker has no `blocks/` folder at either level. A package's block never shadows a catalog tool: a name that is both a held package's block and a key in the built-in `agent` worker flow's catalog is refused at the mint, naming the package and the catalog. The names that resolved to the worker's own folders or its packages are moved onto `workerTools` as live blocks. The hire step also keeps whether the file wrote a `tools:` line at all, decided before that split: the key reaches the worker flow only when a line was written, and stays present even when every name was the worker's own and the list emptied. An omitted line is never filled in as `[]`, so a worker flow can tell a written list from an omitted one; the built-in `agent` worker flow reads an unset `tools` (omitted, or a hand-built key with no value) as no line, at startup and on every turn, and grants it the tools of the mixin presets the worker picked and the blocks of the packages it holds, and a written one exactly its names. A worker flow is free to decide what it checks the remaining names against, and free to declare no `tools` at all; what it may not do is use the key for unrelated string configuration, which the hire step would rewrite.

The reservation is written down rather than enforced, and it is not new: the pentest lab's `probe` worker flow re-implemented this fence from its description alone (`goals/pentest-lab/lab/workforce/flows/workers/probe.mts`) and arrived at the same meaning, which is what a real convention looks like before anyone states it. Stating it is cheaper than the alternative — probing each worker flow to decide whether to resolve its `tools` would put the behaviour behind a guess, and this step removed flow-probing after a probe produced a false accusation (the reading is now `contractKeysRefused`, `packages/workforce/src/worker-flow-contract.ts`).

It declares **no memory switch** — per C5 memory is composed into a worker flow at definition time, not
turned on here. `instructions` is the worker file's body arriving as one setting — the hire step
imposes that key (`packages/workforce/src/manifest.ts`, `INSTRUCTIONS_KEY`) and refuses `persona`
by name (`REFUSED_PERSONA_KEY`, same file).

There is no nested bag for a worker flow's own settings; open-ended data gets one declared key whose schema
is a record.

The contract is what makes a worker flow hireable, and the hire step hands its bag to **every** worker flow
rather than probing which ones declared a matching key. A flow whose schema cannot take that bag
refuses at the mint, for the whole roster, at boot.

**Admission is structural, not nominal, and that is D1 rather than an oversight.** Nothing checks
that a worker flow called `workerConfigSchema()`; what is checked is whether its closed schema accepts
what hire imposes, which is the single enforcement point D1 settled on. A worker flow hand-declaring the
same keys is therefore admitted identically — verified, not assumed. The cost is that such a flow
does not track the contract: when a key is added, a composed flow receives it and a hand-rolled one
refuses at boot naming the unrecognised key. That failure is loud and collected with the rest of
the roster's problems, never silent, which is why the trade is acceptable and a second nominal gate
is not worth the second authority it would create. That replaces a branch whose other arm was silence: a worker
whose folders declared skills used to mint, run, and hold none, with nothing said anywhere.

**Imposed and never-authored are two different properties, and the contract's keys do not line up
on them.** All six are what hire puts in the bag — `instructions` when the body is non-empty,
`teamInstructions` when the worker's team wrote a `TEAM.md`, `workerPackages` when the worker holds at
least one package, and `workerSkills`, `workerTools` and `workerId` on every record. `workerSkills`, `workerTools`,
`workerPackages`, `workerId` and `teamInstructions` are the ones no file may author, refused by name at the worker
loader and at the hire, from the shared constants in `manifest.ts` that every door references rather
than re-spelling. Those five are both; `instructions` is the one key that is imposed and authored all
the same — as the file's body.

`workerId` is the worker's logical id, the one a worker file's `delegates:` lists (FIX-1589). A file
record's `id` is that id; a runtime-hired record's `id` is its org-qualified address, so the roster's
resource carries the logical id on the record's `workerId` field and the hire stamps that. It exists because a worker that files or posts must
name itself, and a block cannot see which worker it runs in: core keeps the flow's id off the block
context, so the worker's settings are the one per-worker fact a block can read, and only the hire writes
them. Every mint path (files, the runtime `hire` tool, the boot reload) stamps it, so no worker is
without one.

`teamInstructions` is imposed the same way and refused at **three** doors rather than two — a
`TEAM.md`, a `WORKER.md`, and the hire — all reading one exported constant
(`TEAM_INSTRUCTIONS_KEY`) rather than a literal, so a rename moves every refusal with it instead
of leaving one door open with nothing said.

`teamInstructions` carries the instructions a worker's TEAM wrote — read from that team's
`TEAM.md` by the loader (`packages/workforce/src/loader/read-teams-directory.ts`), joined onto
each of that team's worker records, and imposed by the hire step **only when the record carries
one**. A team that wrote none, and a team with no file at all, both leave the key ABSENT rather
than empty: an empty layer would be a value every worker flow's schema could see, and a different bag
for every team in every tree that has no file.

`workerPackages` carries the packages a worker holds (FIX-1459): each one's `name`, `path`,
`instructions` (the `PACKAGE.md` body, absent when empty) and `tools` (its blocks, live). A worker
holds every package in its own `packages/` folder and the ones its `packages:` line names from its
team's library or, failing that, the org's (`packages/workforce/src/worker-packages.ts`). An org worker
(`org/workers/<name>/`) has no team, so its `packages:` line names from the org's library only. The text
arrives on the worker record from the loader (`packages/workforce/src/loader/read-packages-directory.ts`),
the blocks on the generated `packageBlocks` map that `fsdev gen` writes, and the hire step is the
one place they meet. Like `teamInstructions`, the key is imposed **only when a worker holds one**, so a
worker flow that hand-declared the older contract still hires every worker that holds nothing, and is refused
at boot, naming the key, only when one of its workers does. Every problem a package can cause (a name
no library offers, a block name another tool already uses, a block that declares a store) is a
start-time refusal naming the worker and the package, except a clash with a tool a preset builds per
turn, which cannot be known at start and fails that turn with the framework's duplicate-name error.

Generator slots stay `prompt` / `context` / `history` / `user`. Instructions compose as
`prompt: [default, teamInstructions, instructions, package instructions]` — the framework's default
first, then the worker's team, then the worker's own, then the instructions of the packages it holds
(joined by a blank line, its own packages first), with absent layers dropped rather than joined as
blanks. The default layer is the worker's identity, read from the roster each request (its
name, team and `description`, the workers a message reaches and the task-only ones, with each
messageable delegate marked as one that takes the worker's tasks and a line that work for a
delegate goes as a task), then the rule to work things out first: look with its tools before asking,
never ask the user for what the system already holds, ask only what depends on the user, and act
rather than offer (FIX-2364). It is present on an installation only; off one there is no roster, and the
entry is absent (FIX-2334).

**What that order buys, and what it does not.** The position is fixed and checkable: a worker's own
text always follows its team's, and the packages it holds follow both. That is the whole promise. It is **not** a precedence rule. Assembly on this
path is plain concatenation, with no override, precedence or conflict-resolution mechanism
anywhere in it — so if a team says *never touch production* and a worker says *restart the
production queue*, what happens is whatever the **model** does with two contradictory sentences.
The framework does not adjudicate that, and no check on the composed prompt can show otherwise: a
check there proves order, which is a neighbour of precedence rather than precedence itself. Making
a worker's line genuinely win would mean resolving contradictions before the prompt is sent, which
is a different and much larger feature.

A written `tools:` line is a hard runtime fence over the app's catalog, not a hint: a worker may call
exactly the catalog keys it names, and an empty list means no catalog tools, regardless of what the app's
catalog carries, what a bound skill's `allowed-tools` declares (see C5), or what a mixin
attached through `uses` would otherwise contribute. A worker that writes **no** `tools:` line may
call the tools of the mixin presets its own file picked under `mixins:` and the blocks
of the packages it holds (FIX-1459);
presets this flow switches on by default grant nothing the worker did not pick.

**Mixin tools are fenced by mechanism (FIX-1393).** The core resolver drops a mixin's
catalog-granted tools when the consuming block declares `tools:`, so an app's `uses` can no longer
hand a worker with `tools: []` something it never named. The union this document once described is
gone; `docs/architecture/mixins.md` → *The tools fence* is canonical for the rule.

**The carve-out is controls, and it is deliberate.** A mixin contributes through two slots:
`tools` (a grant from the app's catalog, fenced) and `controlTools` (a framework control, never
fenced). A control is built inside its mixin and never exported — so no `tools:` list could
name it back in, and fencing it would leave the worker advertising a tool in its prompt it cannot
call. Two ship in this worker flow. The first is held only because the worker's own configuration asked
for it; the second is held by every worker on the flow, and a worker's configuration narrows it rather
than requesting it:

- **The skill loader.** A worker whose `skills.activateTool` resolves on is bound with
  `dynamicActivation`, which installs the loader as a control. It reaches the model without
  appearing in `tools:` — by design, because the worker's own configuration is the declaration:
  its `activateTool` when it set one, else its `defaults` (on, for a worker that holds a skill;
  see C5).
- **The discovery door (FIX-817).** `createWorkforceMixin` contributes `discover` as a
  control, and it ships **on**. This is the one control a worker does not ask for: composing the
  mixin is itself the declaration that a worker may ask what is around it, so a second per-worker
  switch would have nothing to add, and defaulting it off would leave an upgraded app's workers
  unable to see the domains their worker flow already installed. A worker file's `discover:` key only
  **narrows** it — the key lists the domains that worker sees, an empty list sees nothing, and
  omitting the key sees every domain the scope carries. It can never widen past what the app
  installed: naming a domain the scope does not carry does not reach it, and neither does asking
  the tool for that domain directly, because the narrowing is applied to the registry rather than
  filtered in the tool. An app that wants the sources installed but the tool withheld turns off
  the mixin's `door` preset. The domains themselves, and what each entry promises, are in
  [the discovery guide](../../apps/docs/docs/orchestration/discovery.md).

Note what this leaves standing: the skills library registers the app's catalog through `tools`, so
that half is fenced normally. The exemption is per-contribution, not per-mixin — which is why
one mixin can be on both sides of the fence at once.

**One session can go without some of its worker's tools, controls included (FIX-3370).** Whoever opens
the session names them in its readonly `disabledTools` state (`startSession(worker, { disabledTools })`,
or `createSession({ state })`), and the answering generator, which the coordinator shares, hands that
list to its own `disabledTools`. It only takes tools away, so a browser may set it. It isn't passed on
to the sessions this one starts, and the app's own actions still work. An app's own worker flow stores
the state and ignores it until it does the same.

**A turn outside text starts has a short list of tools (FIX-2686).** The words of someone the user
hasn't listed as trusted can wake a turn (a GitHub comment, by webhook or poll). That turn can read
the project, file tasks, tell a teammate, ask the user and report progress
(`packages/workforce/src/messages/outside-text.ts`, `OUTSIDE_TEXT_TOOLS`); every other tool is off,
a plugin's or a new one included. The rules:

- **The server writes the mark**, on the message's record (`outside`), the task's metadata and the
  turn's request state. Nothing reads it from a message's words or a caller's input, and it never
  comes off a task. A task, a message to a teammate, a task's ending and a stored wake all pass it on.
- **The limit rides on `workerTurnTools`**, so a worker flow with its own model step that uses the
  mixin has it. A flow whose turn doesn't carry it (`limitsOutsideText` reads the blocks) runs no
  turn for such a message: it lands as a line.
- **A task for a worker nothing limits waits for the user's yes**, a coding agent's say, on an
  approval that shows the whole task. `tell` to a coding agent is refused.
- **The user's own reply is an ordinary turn.** So is one a provider's `trusts` says yes to: for
  GitHub, everyone who wrote or last edited the text is on the trusted reviewers list. Anything
  that can't be known, or fails, is no.
- **Nothing is kept from it.** A mixin's `answerCompleted` fills are skipped, the app's own run, and
  the turn leaves a hidden `outside-turn` data item. A capture that reads the conversation later
  reads it through `withoutOutsideTurns` (`@flow-state-dev/core/internal`), as memory does, or it would
  find the stranger's words among the user's.

**The consumer-level opt-outs are no longer load-bearing as a fence.** FIX-1364's memory recipe
(`mem.with({ recall: false, connect: false })`) and `registerCatalogTools: false` still work and
can still be reasonable defaults on cost or behaviour grounds, but a worker's `tools:` no longer
depends on them for safety. Do not add a per-consumer fence: core is the one structural
enforcement point, and a second would be another door to forget.

The shared `default` prompt is owned by FIX-2334 (FIX-1344 carried it and closed without it). It
is fixed framework text, not a setting, and an app that wants other words registers its own
`agent` worker flow. A configurable org-wide default is the point at which this seam should be
re-decided rather than widened.

**The default layer has two places (FIX-2498 D1).** The identity text above stays the prompt's
first entry. The layer's sections — `date` and `skillsIndex`, owned by `workerDefaultLayer`
(`packages/workforce/src/worker-default-layer.ts`) — render as tagged context *after* the whole
prompt, through the generator's `context` slot, so a section that changes daily never moves the
prompt's start. Each is on by default and turned off by the contract's `defaults` key
(`defaults: false` turns both off); identity is not under `defaults`. The fixed text of every
section stays under 1,600 characters, checked by a test (epic FIX-2490 ER-1); an app's `date`
line and each skill's listing entry are outside it. An app adds a line to the date block by
writing under the `date` context key from a mixin it composes — the one place app text joins
the layer, and it is free text nothing checks.

**The history summary is the layer's third section (FIX-2500), in the context half.** Core's
`historySummary` with the summarizer the Workstation lab proved, on the worker's own model, and
`foldAt: { tokens: 100_000 }` (FIX-2174 D1), so big turns fold by size as well as by turn count. Each
arm of the answer `branch` (plain, with the activate tool) has a twin wrapped in the summary's
`answering`, picked when the summary is on: the fold runs beside the answer, not before it (FIX-2174
D2), and an overflow on the answer's first model call compacts every settled turn and answers once
more. Around each arm rather than the branch, so the `answerCompleted` side chain and the board's
`planned` answer-again run once, as on any turn. Its `<earlier-conversation>` section and history
mark reach the answer as a per-turn `uses` entry, its resource declared statically. The agent and
coordinator flows declare a `compact` action (`COMPACT_ACTION`, input `{ instructions? }`, deferred
on the reply line with `AFTER_REPLY_CONCURRENCY`), which runs the summary's `compact`: the same write
path as every fold, and conversation compaction, not orchestration's `flowPolicy.compact`. A
compact's `instructions` reach the summarizer through the coordinator's own turn reader too, and the
summarizer has an objective to follow them. One reader of `defaults.historySummary` decides all of
it (`defaults: false` turns it off too): a worker with it off answers plain, with no fold and no
retry, and its `compact` is refused. An app that
brings its own summary — a top-level static `uses` mixin declaring a resource on core's
`historySummaryStateSchema`, matched in `catalogWorkerMixins`' reading — replaces it, fold
and section, and the flow's `compact` is refused, naming the app's own; a dynamic entry is not seen and doubles. Its content is outside the ceiling. Its
resource is core's one definition at the default name, `historySummaryResource`, which the browser
entry exports so a screen reads the same resource (`useResource(historySummaryResource, { sessionId })`)
and draws the "earlier turns summarized" divider beside the session turns view's `historyStart`
(FIX-2772 D1).

**The answer points (FIX-3134, FIX-3196).** `agent-run` places core's `answerStarted`
(`.tap(answerStarted.block)`, before the answer and the summary's fold beside it: a fill that throws fails the
turn when it is the only fill, and with several is logged while the next runs) and
`answerCompleted` (after the answer, alongside, with the answer text). The agent option `hooks`
fills them, then any mixin in `uses` whose preset carries fills, in `uses` order. Each answer
runs both, planned steps and answer-again included. `answerCompleted` keeps the after-answer
failure split (FIX-2088 D1) whatever the number of fills: it is placed as a `.handler()` under
`.sideChain()`, which keeps the answer when a fill fails in a task whose result goes to the
conversation and rethrows anywhere else. The answering generators place no point, so `splitHookMixins`
(`core/internal`) gives them each fill-carrying mixin with its hooks presets off and gives
`agent-run` a copy with its generator presets off: memory listed once reads on the generator and
captures on `agent-run`. A worker file naming a hook-carrying preset is refused at the mint.
`afterAnswer` and `beforeAnswer` are refused by name.

### C1a — Settings are a default layer, not the only layer

A worker file supplies *defaults*. Model and thinking-style choices stay overridable per end
user; per-turn feature switches stay per-turn input. Folding all three into the settings bag
would delete controls the reference app has today (drift note §5, item 4 — model choice and
extended thinking live in user state, feature flags arrive on every `run` input).

Stated because the drift audit found this inverted in the reference app — which is how a
"configure it in the file" contract quietly becomes "configure it *only* in the file".

## C2 — Admission has exactly one gate

`hireWorkforce` is it (tenet 5: fix at the owning layer), run by the workforce kit's install (`@flow-state-dev/workforce/kit`). A second check anywhere downstream is
how "absent means default" and "wrong means error" drift apart.

Before any record, the gate checks the flows themselves (FIX-1789): every entry of `workerFlows`,
and the built-in under them, must meet the worker contract (`worker-flow-contract.ts`) — take the
configuration a hire supplies by key and by value, have exactly one door, and declare any
resource with `writtenBy` through `sharedResource()`, which owns the field (judged by provenance, a
mark only the helper's output carries, not by sampling what the schema accepts). One problem refuses the whole call, once per flow, so the
refusal does not depend on a worker naming the flow. Then each record resolves: the `agent` default
first, then standard-only (an entry `{ flow, standardOnly: true }` refuses a record that has an
owner, which every runtime hire and stored worker has and no `WORKER.md` has). The complete rule
for a record:

| Worker file says | Result |
|---|---|
| no `flow:` | the built-in worker flow |
| `flow: agent` | the built-in worker flow — same flow, named explicitly |
| `flow: <registered>` | that worker flow, exactly as today |
| `flow: <not registered>` | **refused by name**, listing the worker flows that were passed |
| a hired record (one with an owner: a runtime hire or a reloaded roster worker) naming a flow kept for declared workers (or naming none, when `agent` is kept) | **refused**, naming the flow and saying it is kept for declared workers |
| roster passes `workerFlows: { agent: … }` | the app's flow wins; the built-in is merged *underneath* whatever the caller supplied |

The existing refusal for a flow filed under someone else's kind name still applies to the
built-in: a replacement must declare `kind: "agent"` (`workerFlowProblems`, run at registration
since FIX-1789, which names the flow rather than a worker). **Adding an implicit default must not weaken any existing
refusal** — that is the loud-fail obligation the epic assigned here.

### A replacement must also declare `cardinality: "collection"`

A roster is N workers on one worker flow, and `defineFlow` defaults to `singleton`
(`normalizeCardinality`, `packages/core/src/flow/defineFlow.ts:200` — `undefined` returns
`"singleton"`). A singleton's id is its flow kind. So a replacement written the plain way —
`defineFlow({ kind: "agent", configSchema, actions })` — hires without complaint and is then
refused worker by worker at **registration**, not at the mint:

```
Flow "agent" is a singleton but was instantiated with id "engineering.lead". A singleton's id
is its kind. If this definition is meant to have several registered instances, declare
cardinality: "collection" on defineFlow(...); otherwise call the factory without an id.
```

(thrown as `singleton-id-mismatch` at `packages/engine/src/registry/flow-registry.ts:583`;
message at `packages/engine/src/registry/errors.ts:69-72`. Run, not read — see
[Evidence](#evidence).)

The refusal is loud and arrives at boot, so nothing ships broken. It is stated here because a
caller reading only "declare `kind: 'agent'`" would meet it by surprise. It is a requirement
on callers, **not a refusal anyone has to build.**

## C3 — A worker's skills are stored per worker, and *stored* is not the same as *filled*

Two things have to be true for a worker's skills to be that worker's. They are separate, and the
second one is the one that gets missed.

### The drawer — isolation

The worker's *view* already works: `org ∪ teams/<thatTeam> ∪ workers/<thatWorker>` for a team worker, and
`org ∪ org/workers/<thatWorker>` for an org worker, which has no team
(`packages/workforce/src/loader/read-worker-skills.ts:187-189`), with a name reaching one worker
from two levels refused rather than shadowed (`duplicateSkillNameMessage`, same file).

The worker flow declares its skills collection **isolated per worker**. Each worker's flow copy is
minted with the worker's id (`hire.ts` mints each worker with `{ id: manifest.id }`), and the
storage layer already keys isolated resources as `${identityId}:${flowId}` on that **copy's**
id, not the flow's `kind` (`resolveResourceScopeId`, `packages/engine/src/stores/scope-keys.ts:324`).

**No new primitive was needed** — one option field had to be threaded through.
`DefineSkillsCollectionOptions` accepted `prefix`, `maxInstances` and `scope` but did not
forward `flowIsolation`, while the `defineResourceCollection` it wraps accepts it
(`packages/core/src/types/resource-collection.ts:58`). **FIX-1362 forwards it**, and the
built-in worker flow switches it on.

### The contents — population

Isolation alone gives every worker its own *empty* drawer and then fills all of them from the
same jar.

`createSkillsLibrary` captured one static `initialSkills` array when the worker flow was defined —
once per flow, not once per worker. The runtime seeder writes exactly what it is handed into
whichever collection ref it is handed (`ensureSeeded`,
`packages/orchestration/src/skills/seeding.ts`; called that way from `run-skill-tool.ts`,
`load-tool.ts`, `context-fn.ts`, `binding-reader.ts` and `seed-step.ts`). N isolated workers
would therefore end up with N separate buckets holding N *identical* catalogs.

There was no channel for a per-worker set either: `WorkerManifest` was `{ id, declared, body }`
and nothing more, and `hireWorkforce` forwards only frontmatter settings — so the union
`read-worker-skills.ts` already computes had nowhere to ride into the mint.

**The contract therefore requires an instance-specific seeding path.** The worker's computed union
must reach *that worker's* collection as its `initialSkills`, so `ensureSeeded` writes that worker's
skills and no one else's. Acceptance criterion 5 is written to fail without one.

**Built by FIX-1362**, and the channel it chose is the settings bag: the loader resolves each
worker's union onto its record as `WorkerManifest.skills`, the hire step imposes it as the
`workerSkills` setting the way a body is imposed as `instructions`, and the library's
`initialSkills` takes a resolver that reads it off `ctx.flow.config`. A worker's `skills:` folder
therefore reaches only that worker's collection. (Same defect class as FIX-1372, filed against the
reference app: an activator built with no `initialSkills` shows every matcher tier an empty
catalog on turn 1.)

### Copy-in is the honest lock-in, and it is named

Seeding writes a *copy* into the worker's drawer and records the name in `_meta.seededNames`
(`seeding.ts:58,84`), so a later edit to the company copy's **body** does not reach a worker that
already holds one. A deliberate deletion is not undone either: a name already in
`seededNames` is never written again by `ensureSeeded`, whether or not its manifest is still there.

Refreshing a running worker is a deliberate act, and **FIX-1362 built the mechanism**:
`refreshSeededSkills` rewrites a named skill's folder from a source set. It replaces a touched
folder **whole** — deleting keys the new source does not carry — so a supporting file withdrawn
upstream cannot outlive the withdrawal; it touches only names whose manifest still exists, so a
deliberate deletion stands; and ordinary seeding stays additive, because a file the source never
had is the worker's own edit.

### This clause supersedes drift note §3a

Drift §3a says *"Real per-worker isolation needs a real resource identity — a distinct collection
key, prefix, or scope"* (`docs/internal/design/testbed-agent-drift.md:161`). **It does
not.** The identity already exists as `flowIsolation`, keyed on the id of the worker's flow copy.

Stated against the note by name because epic theme 8 sends every later issue to the note
*instead of* re-reading the app, and FIX-1362 is the issue that would otherwise read §3a and
build the refuted mechanism. The note is a dated characterization and explicitly not
maintained, so it is **not edited** — the correction lives here.

## C4 — Memory attaches to existing scopes, and per-worker memory works

`session`, `user`, `org`, plus per-instance isolation where a resource wants it. **Identity and
durable per-worker memory are not on the worker object.**

**Corrected by FIX-1364 — the word here has always meant *worker*** (one worker on the
roster), not a user identity outliving workers and not a separate graph of them. Read that way,
the gap this contract named is a **default, not a missing primitive**: user-scoped resources are
shared per end user unless something isolates them (BP-027), and
`defineFlow({ isolateUserState: true })` isolates them on the flow copy's id — which a worker has.
A characterization test with a control case (POC on the FIX-1364 spec branch, and the shipped
tests in `packages/workforce/test/agent-worker-memory.test.ts`) showed a fact written through
one worker is invisible to its neighbour with the flag on, and visible with it off. The worker flow
forwards the flag through `defineAgentWorkerFlow({ isolateUserState })`. **Nothing invents a new
isolation primitive, and no memory field goes on the worker object.**

The residual limit the contract once filed here, that the flag is on the worker flow and memory's
tiers could not differ from it, is closed (FIX-1396). Each durable tier now declares its own
`flowIsolation` through the existing resource seam (`system({ semantic: { flowIsolation: false } })`),
which wins over the flow default in both directions; the digest is isolated when either of its
sources is. Nothing new was added to core. Per-tier isolation is per flow copy, like the flag:
workers that run on one copy still share every tier. Renaming a
worker moves where its isolated data lives, which orphans that worker's memory; documented, not
migrated.

## C5 — Out of the box is the cheap path, and cheap includes *off*

Three things, and they are separate:

1. **Skills** — the library plus per-generator binding (entry point pinned below).
2. **Memory is a build-time composition seam, not a setting.** An instructions-only worker does
   **not** remember out of the box. (Memory here means the memory system's stores. The worker's
   answer does read the earlier turns of its own conversation through the generator's `history`
   slot, bounded by the session's history window, which is 50 turns by default: FIX-1612. Turns
   about to leave it, or past its token budget, are folded into the session's `historySummary` (FIX-2500, FIX-2174): one session
   resource of core's, not a memory store, so the checks below are unaffected.) The default worker flow and the hire package's required graph stay
   free of memory resources and static memory imports. **"Attached" means an app composed memory
   into its own worker flow at definition time** — spreading the mixin's resource maps plus `uses`,
   or an equivalent helper that is still ordinary flow composition (the seam FIX-1364 designs).
   It does **not** mean flipping a config flag on the stock built-in.
3. **Light-vs-heavy still holds once memory is composed in** — read-side by default. The
   model-classifier tier for skill matching and the background capture pipeline for memory stay
   **opt-in, one setting each**, on the asymmetry signed off on PR #1736: light → heavy is
   additive, heavy → light is a breaking change for rosters already hired.

That asymmetry governs *which* memory a roster gets once memory is composed in. **It never
authorized putting memory in the default required graph, and still does not.** Declaring memory's
resources on the default worker flow and gating them off is the same violation wearing a switch — a fence
that permits the forbidden thing as long as it is switched off is not a fence. Splitting 2 from 3
is what makes this checkable rather than decorative: a default mint with no memory in it is a
claim a test can falsify.

**Owners:** FIX-1363 may ship the default composition as talking plus skills with no memory wired
— it is not blocked on the memory work either way. FIX-1364 owns the composition-seam design, the
gap honesty, and the teaching surface for *how* an app composes memory in. FIX-1366 teaches that
honestly — not "remembers with zero configuration", and not "one setting on the stock worker flow".

**The skills index is the one default that is on (FIX-2498, amending this clause).** A worker that
holds a skill it can load is shown the list of those skills, the loader, and one line telling it
to load a fitting skill before it answers, with no setting. "Cheap" still holds for a worker that
holds no skill: it gets no loader, no list and no line, so it pays nothing. `skills.activateTool`
has no default: unset follows `defaults.skillsIndex`; a value the worker set always wins, so a
config written as `activateTool: false` keeps it off. The classifier tier stays off.

### The skills entry point is pinned: `createSkillsLibrary` + per-generator binding

**Not `createSkillsMixin`** (since removed). Two overlapping entry points existed. *Which one the default is
made of* is a contract call, because leaving it open lets FIX-1363 and FIX-1362 ship two
different default stacks under one name — and FIX-1362 **pins that choice and draws the docs
boundary** around it (its §11). **Deprecating the other surface is FIX-1390's**, not FIX-1362's:
retiring a published entry point is its own change with its own migration, and folding it into a
per-worker feature would multiply the blast radius for no gain.

The library wins on the same argument as C3, one level down: its activation is per binding, so
a skill given to one generator never appears in another's context, where the mixin keeps a
session-global `activeSkills` bag. The published guide currently teaches the mixin;
correcting that is FIX-1366's, not a reason to pick it.

"Whole catalog" here means the load tool's reach over the *skill* catalog (`allowed` omitted), not
licence for the skills library to re-widen a worker's tool reach past its own `tools:` (C1) — the
default worker flow hands the library the app's tool catalog with registration turned off
(`createSkillsLibrary({ catalog, registerCatalogTools: false })`), so a bound skill's
`allowed-tools` are still validated against it but never registered by the library itself. A
skill on the stock worker flow may declare `allowed-tools` naming a tool in the app catalog; registration stays
solely the generator's own `tools:` mapping (C1).

## C6 — What must not be invented

- No second Agent type at framework level. Do not grow `AgentRegistry` into a product Agent.
- `defineAgent` / `materializeAgent` are **not** the teach path. Nothing here extends, imports
  or mirrors them — equally, nothing here waits on their deletion (FIX-1344 / PR #1713 owns
  that kill).
- Workers run on worker flows. There is no `worker.ts` worker door.
- No coordinator or message-board types follow from this contract.

### And one thing that must not be *copied*

The tree still teaches the placeholder flow `worker-agent`. **The built-in worker flow's `kind` is
`agent`.** Until the migration lands, an implementer reading an existing example must not carry
`worker-agent` out of it.

**The migration splits by artifact type.** Teaching surface — prose and rendered pages — is
**FIX-1366's**. Executable surface — fixtures, goal files and tests — is **FIX-1363's**, because a
check goes stale the moment the behaviour changes and belongs with the change that makes it stale,
not with a later teaching pass.

Each owner derives its own list with `grep -rn "worker-agent\|workerAgentFlow"`, excluding
`node_modules`, `spec/`, and `docs/internal/design/testbed-agent-drift.md` — a dated record,
not teach surface. No list is enumerated here on purpose: the grep is the source of truth, and a
snapshot would go stale before either issue lands. Note what a markdown-only grep misses:
`docs/atlas/workforce.html` is a rendered page (drift note §2f).

**One published line was FIX-1363's, not FIX-1366's** — landed. `workers-on-disk` taught, as
current behaviour, that a record is refused when it *"declares no `flow`, so there is no flow to
hire it into"*: the page's paraphrase of the refusal C2 removed. It needed naming because it sat
outside every issue's declared scope — FIX-1366's scoping grep (drift note §2f) searches
`defineAgent|materializeAgent|AgentRegistry|createAgentRegistry`, and that page contains none of
them.

---

## Acceptance criteria

The contract's falsifiable half, written as assertions a caller can watch happen. Each is
**assigned**, not pooled.

1. A worker file carrying only a description and a body hires, with no `workerFlows` entry supplied.
2. That worker answers a turn using its body as its instructions.
3. A worker file naming an unregistered worker flow refuses by name, listing the worker flows that were
   passed, and nothing in the roster hires.
4. A roster passing its own `agent` — declared `cardinality: "collection"` — gets its own flow,
   not ours, for **every** worker on the roster, and those workers register.
5. Two workers whose worker folders hold **different** skills each read a catalog containing
   their own skill and not the other's, and each can use it. Separate storage keys are
   necessary and not sufficient: a run in which the two workers resolve to distinct keys and
   **identical** catalogs *fails* this criterion. (See C3 — this is the criterion the
   instance-specific seeding path exists to satisfy.)
6. Editing an org-level skill's **content** after a worker has been seeded does not change what
   that worker holds until that worker is deliberately refreshed — except on the FIX-918 migration
   paths, which replace the copy by design (see C3). A worker's deleted copy stays deleted.
7. Nothing in the shipped worker flow imports `defineAgent`, `materializeAgent` or `AgentRegistry`.

Each criterion belongs to the issue whose own build makes it true: **1–3 to FIX-1365**, the epic's
thin proof; **4 to FIX-1363**, which builds the built-in and the merge-underneath; **5 and 6 to
FIX-1362**, which builds the instance-specific seeding path C3 requires; and **7 to a grep**, riding
with either building issue. FIX-1365 stays thin by the epic's fence — *a thin hire of the OOTB
worker flow, nothing more* — so 4–6 land on their builders as one tracer-bullet behaviour each,
rather than deferring to a single downstream check. Every assignment is also recorded on its own
Linear issue, which is where an owner picks it up.

**None of these requires memory.** Per C5 the default mint has none, so proving that an app can
compose memory into its own worker flow is FIX-1364's and is not stated here.

## Edge cases

| Case | Expected |
|---|---|
| Worker file names a worker flow that isn't registered | Refuse by name, list the worker flows passed. Never fall back to the default — that is the typo risk the epic traded for this rule |
| App registers a flow under `agent` whose own flow kind is something else | Refuse, via the existing mismatch check (`hire.ts`, the `factory.kind !== kind` check). The built-in's presence must not create an exemption |
| App registers `agent` without `cardinality: "collection"` | Workers mint, then registration refuses each by name — see C2, which carries the rule and the error |
| App registers `agent` *and* a worker says `flow: agent` | The app's flow. One resolution path, whether the name was implicit or written |
| Worker file carries a body **and** an `instructions:` key | Already refused today (two sources, no precedence rule). Unchanged |
| Worker file declares `persona:` | Already refused by name today. Unchanged; `persona` is a reserved later opinion, not a hire key |
| Empty/whitespace-only body, no `flow:` | Hires the default with no instructions setting. A weak worker, not a failed hire — matching today's treatment of a blank body |
| Same skill name reaches one worker from two levels | Already refused with both paths named. Unchanged |
| Same skill name on two different teams | Fine, and now fine at the storage level too — different workers, different keys |
| A worker's drawer is isolated but seeded from the worker flow's shared array | Not an edge case — it is today's default behaviour, and it fails criterion 5. C3's instance-specific seeding path is what removes it |

**Taxonomy:** every admission problem is a startup misconfiguration, therefore fatal and
collected — one run names every bad worker, and nothing hires partially. Existing behaviour;
this contract does not soften it.

## Evidence

The empirical claims above were **run, not read**: a throwaway POC on the never-merged spec branch
`spec/FIX-1361` (under `spec-poc/FIX-1361-worker-skill-isolation/`, beside that branch's spec
document) showed that per-worker isolation separates the drawers but does not fill them —
isolation is not population, C3's second half — and that a plain
`defineFlow({ kind: "agent", … })` is a singleton refused at registration rather than at the mint,
which is why C2 requires `cardinality: "collection"`. Those paths live on that branch only; by
BP-037 neither the spec nor its POC lands on `main`.

## Known gaps, flagged not built

- **Per-worker cost, unmeasured** — isolated storage plus a per-worker `ensureSeeded` means one
  bucket and one cold-start seed pass per worker. At a large roster times a large catalog that is
  a real multiplier and nobody has measured it. FIX-1362 cut the obvious part — a skill-less worker
  does no storage work at all — but the roster × catalog case is still unrun. Not a reason to
  change C3, which trades it for a privacy promise the storage actually keeps.
