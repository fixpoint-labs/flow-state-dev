# @flow-state-dev/patterns

## 0.5.1

### Patch Changes

- Updated dependencies [da6920a]
- Updated dependencies [de92161]
- Updated dependencies [383b010]
- Updated dependencies [f6c8a58]
- Updated dependencies [71c47a9]
- Updated dependencies [5d98eea]
- Updated dependencies [aa6d125]
- Updated dependencies [eec6b94]
- Updated dependencies [6f10f68]
- Updated dependencies [af4fbf4]
- Updated dependencies [acb70ec]
- Updated dependencies [98336be]
- Updated dependencies [664355e]
- Updated dependencies [ee0f09a]
- Updated dependencies [42dfbfa]
- Updated dependencies [da7293a]
- Updated dependencies [d68c099]
- Updated dependencies [6314ccd]
- Updated dependencies [216d15e]
- Updated dependencies [be4bbe3]
- Updated dependencies [aa20a8e]
- Updated dependencies [9a1b278]
- Updated dependencies [3ac22ee]
- Updated dependencies [41c8dc7]
- Updated dependencies [853c6bc]
- Updated dependencies [141389c]
- Updated dependencies [9624bf3]
- Updated dependencies [14d24a2]
- Updated dependencies [36f1eb1]
- Updated dependencies [4cda6f5]
- Updated dependencies [56bd242]
- Updated dependencies [18e1868]
- Updated dependencies [195771b]
- Updated dependencies [af9dcfb]
- Updated dependencies [54f0930]
- Updated dependencies [cf8632d]
- Updated dependencies [97d5158]
- Updated dependencies [4714f6a]
- Updated dependencies [354c6ec]
- Updated dependencies [e2af370]
- Updated dependencies [7c58d74]
- Updated dependencies [4cda6f5]
- Updated dependencies [c339072]
- Updated dependencies [31b8225]
- Updated dependencies [2e1b3ec]
- Updated dependencies [f18e0de]
- Updated dependencies [ed7e95c]
- Updated dependencies [3efc5a5]
- Updated dependencies [1f57d63]
- Updated dependencies [a006454]
- Updated dependencies [244d8f9]
  - @flow-state-dev/core@0.9.0
  - @flow-state-dev/orchestration@0.10.0
  - @flow-state-dev/testing@0.4.3

## 0.5.0

### Minor Changes

- ec17d9d: **Breaking: capabilities are now mixins (FIX-3256).** `defineCapability` is `defineMixin`, and a block reads a mixin's fns at `ctx.fns.<name>` instead of `ctx.cap.<name>`. Nothing else changes: blocks still list mixins in `uses`, configure them with `.with()`, and a mixin's helpers are still declared under `fns`. There is no alias, so update every import and call:

  - `defineCapability` → `defineMixin`; `@flow-state-dev/core/capability` → `@flow-state-dev/core/mixin`.
  - Types: `DefinedCapability`, `ConfiguredCapability`, `CapabilityRef` → `DefinedMixin`, `ConfiguredMixin`, `MixinRef`, and every other `Capability` type the same way (`CapabilityConfig` → `MixinConfig`, `InferCapabilitySessionState` → `InferMixinSessionState`, …). The type of `ctx.fns` is `InferMixinFns`.
  - Shipped mixins drop `Capability` for `Mixin`: `createMemoryCapability` → `createMemoryMixin`, `workingMemoryCapability` → `workingMemoryMixin`, `createBashCapability` → `createBashMixin`, `createMcpCapability` → `createMcpMixin`, `createTaskBoardCapability` → `createTaskBoardMixin`, `createWorkforceCapability` → `createWorkforceMixin`, `attachmentsCapability` → `attachmentsMixin`, `createClaudeCodeAgentCapability` → `createClaudeCodeAgentMixin`, `createCodexAgentCapability` → `createCodexAgentMixin`, `createCursorAgentCapability` → `createCursorAgentMixin`, and the rest, with their option types (`*CapabilityOptions` → `*MixinOptions`).
  - The renamed root exports, by package: memory `createWorkingMemoryMixin`, `workingMemoryMixin`, `createEpisodicMemoryMixin`, `episodicMemoryMixin`, `createSemanticMemoryMixin`, `semanticMemoryMixin`, `createDigestMemoryMixin`, `digestMemoryMixin`, `EpisodicMemoryMixinConfig`, `SemanticMemoryMixinConfig`, `DigestMemoryMixinConfig`, `MEMORY_MIXIN_PRESETS`, `MemoryMixinPreset`; orchestration `createTaskToolsMixin`; workforce `createWorkforceMixin`, `WorkforceMixinOptions`, `createRoutinesMixin`, `consultSessionsMixin`, `CONSULT_SESSIONS_MIXIN`, `hireWorkersMixin`, `sourceReadMixin`, `SourceReadMixinOptions`, `mcpCredentialsMixin`, `projectMcpMixin`, `PROJECT_MCP_MIXIN`, `ProjectMcpMixinOptions`, `projectWorkspaceMixin`, `PROJECT_SOURCE_MIXIN`, `WorkerMixinSelection`; harness-manager `harnessReadinessMixin`; claude-code `createClaudeCodeWorkspaceMixin`, `ClaudeCodeWorkspaceMixinOptions`; codex `createCodexAgentMixin`; cursor `createCursorAgentMixin`.
  - A board's and a memory system's handle is `.mixin`, not `.capability`: `uses: [board.mixin]`, `uses: [mem.mixin.with({ recall: false })]`.
  - A worker file picks presets under `mixins:` instead of `capabilities:`, and a stored worker's settings carry `mixins`.

  Store adapters keep their `capabilities` slots, and `GET /capabilities` and `PushCapability` are unchanged.

  Docs: every page that shows `defineCapability`, `ctx.cap`, a `*Capability` export or a worker's `capabilities:` key; the Capabilities concept, reference and "write a capability" pages become Mixins pages; packages/memory/README.md, packages/orchestration/README.md, packages/workforce/README.md, packages/harness-manager/README.md, packages/claude-code/README.md, packages/codex/README.md, packages/cursor/README.md

### Patch Changes

- a9a7178: A task that isn't moving says so one way: its status is `waiting`, and its holds say on what (FIX-3301). A task stores its status in the words apps show, `queued`, `running`, `waiting`, `done`, `failed` and `cancelled`, with no second word beside it.

  - **The stored words change.** `pending` is `queued`, `in_progress` is `running`, `completed` is `done` and `errored` is `failed`. `held` is gone as a status: a task filed with `held: true` is `waiting` on its release, and a release puts it `queued`. `listTasks`' status filter, `updateTask`'s `status` (`"waiting"` holds a filed task, `"queued"` releases it) and `TaskBoardCounts`' keys take the new words. The change kinds and a notice's endings (`completed`, `errored`, `held`, `released`, …) keep theirs.
  - **`keptOpenBy` is gone.** A task whose turn ended on work it filed is `waiting` on a `children` hold; one whose request stopped is `waiting` on that stop's hold; one owed a turn for a steer is `queued`, and the next claim takes it, so it is never left open with nothing to run it. A collection's `setKeptOpenBy` is `parkTurn(id, on)`, and a park or take-up that moves the status publishes a `task-change` item with `kind: "parked"`. Every `waiting` task has at least one open hold; the board's own (`release`, `children`, `suspended`) have `source.kind: "board"` and never reach the Inbox. A filing that asks for `status: "waiting"` with no hold is refused. `waitsForRelease(task)` from `@flow-state-dev/orchestration/tasks` says whether a task waits on its filer's release.
  - **The task view reads the stored status.** `TaskView.state` and `TaskViewStatus` are gone: a view's `status` is the stored one, and _waiting on you_ is its `hold`. Harness Manager's coding board rows and Teammates' task signals read `status` too.
  - **A model's release follows the filing rule.** `updateTask({ id, status: "queued" })` on a held task with no assignee gives it to the board's one worker, or is refused `no_taker` naming who can take it, and the task stays `waiting`. An action's caller releases as before.
  - **A row stored under an old word is refused by that word** (`unknown-status`): nothing claims it and every write declines. Boards written before this change start fresh.

  Docs: the items and task-collections references list `parked` among a `task-change` item's `kind` values; the task-board page's status table and the _Hold_ glossary entry take the six words and the holds that say why; `keptOpenBy` leaves the task-board, background-work and task-collections reference pages.

- Updated dependencies [822a0c6]
- Updated dependencies [d9c3ded]
- Updated dependencies [858493a]
- Updated dependencies [43e34a2]
- Updated dependencies [9576300]
- Updated dependencies [f2a5353]
- Updated dependencies [0352b81]
- Updated dependencies [0b8c802]
- Updated dependencies [ebbfe5f]
- Updated dependencies [cf0bc25]
- Updated dependencies [cbd536e]
- Updated dependencies [fd020fa]
- Updated dependencies [f069470]
- Updated dependencies [ec17d9d]
- Updated dependencies [95895e4]
- Updated dependencies [ae65366]
- Updated dependencies [bc0c1a9]
- Updated dependencies
- Updated dependencies [b184af8]
- Updated dependencies [ea7871c]
- Updated dependencies [0a38494]
- Updated dependencies [a9a7178]
- Updated dependencies [e3bdb68]
- Updated dependencies [2b83ae3]
- Updated dependencies [9307381]
- Updated dependencies [08e5a3f]
- Updated dependencies [a382ce4]
- Updated dependencies [9cfd616]
- Updated dependencies [f2f4217]
- Updated dependencies [6187037]
- Updated dependencies [b63162a]
- Updated dependencies [45e409f]
- Updated dependencies [5083980]
- Updated dependencies [e0e1f98]
- Updated dependencies [0fbd956]
- Updated dependencies [1768743]
- Updated dependencies [6488ec2]
  - @flow-state-dev/core@0.8.0
  - @flow-state-dev/orchestration@0.9.0
  - @flow-state-dev/testing@0.4.2

## 0.4.0

### Minor Changes

- 86d888b: `createSynthesize` is no longer exported from the package root. Import it from `@flow-state-dev/patterns/plan-and-execute` (FIX-2918).
- a79076d: `PlanSchema`, `PlanTaskSchema` and their types `Plan` and `PlanTask` are removed from `@flow-state-dev/patterns/plan-and-execute` (FIX-3099). Nothing has read them since plan-and-execute moved onto the task board. Read a plan's tasks as the substrate's `Task` from `@flow-state-dev/orchestration`; the pattern's own output is unchanged.

  Docs: the published upgrade note `reference/upgrading/2026-11-24` names `PlanSchema` as an example of a schema to import from the pattern's subpath; it needs a release docs-fix.

- cce407a: - **`planAndExecute`'s `plannerVisibility` is removed.** The default planner never read it. Pass your own `planner` block to set its item visibility (FIX-3099).

### Patch Changes

- Updated dependencies [ffaee03]
- Updated dependencies [837c908]
- Updated dependencies [8bc3845]
- Updated dependencies [bc19c3d]
- Updated dependencies [a773670]
- Updated dependencies [c5e6759]
- Updated dependencies [60c2c3f]
- Updated dependencies [c30a1d9]
- Updated dependencies [b6cbda2]
- Updated dependencies [e799484]
- Updated dependencies [2a694b8]
- Updated dependencies [4019a0d]
- Updated dependencies [687faa6]
- Updated dependencies [bad8114]
- Updated dependencies [e8c6a5c]
- Updated dependencies [57512a6]
- Updated dependencies [1c21194]
- Updated dependencies [a79076d]
- Updated dependencies [b668ed2]
- Updated dependencies [b0b9aa1]
- Updated dependencies [3a21218]
- Updated dependencies [73b98c3]
- Updated dependencies [9b9ca55]
- Updated dependencies [8950097]
- Updated dependencies [019b156]
- Updated dependencies [b8bc878]
- Updated dependencies [81387f7]
- Updated dependencies [3925920]
- Updated dependencies [572d549]
- Updated dependencies [5c9acb4]
- Updated dependencies [8828dd9]
- Updated dependencies [fad96df]
- Updated dependencies [9b18dd4]
- Updated dependencies [896bb14]
- Updated dependencies [ee2d624]
- Updated dependencies [3cc2bc2]
- Updated dependencies [4d46510]
- Updated dependencies [933b24c]
- Updated dependencies [99ab64d]
- Updated dependencies [498c0bb]
- Updated dependencies [f3caacb]
- Updated dependencies [591c4b2]
- Updated dependencies [a29aa99]
- Updated dependencies [136e348]
- Updated dependencies [16e6852]
- Updated dependencies [d12e899]
- Updated dependencies [d714b9f]
- Updated dependencies [6968618]
- Updated dependencies [6a33d3f]
- Updated dependencies [45650b1]
- Updated dependencies [aec3d83]
- Updated dependencies [c51d3e6]
- Updated dependencies [93781d9]
- Updated dependencies [60ea736]
- Updated dependencies [bf6962d]
  - @flow-state-dev/core@0.7.0
  - @flow-state-dev/orchestration@0.8.0
  - @flow-state-dev/testing@0.4.1

## 0.3.0

### Minor Changes

- e505adf: Structured content is one item kind, `data`, emitted with `ctx.emit.data(dataType, value, { key? })` (FIX-2738). The `component` item kind is removed, with no alias: a "component" is now a `dataType` with a renderer registered for it.

  **Breaking.**

  - **core / engine:** `ctx.emit.component` is removed. `ctx.emit.data(dataType, value, options?)` emits `{ type: "data", dataType, value, key? }`. Options are `key` (keyed snapshot: id `item_data_keyed:<key>`, one entry per request and key, `value` replaced), `itemVisibility`, `agentName` and `transient` (default `false`, persisted). Migrate `ctx.emit.component(name, data, opts)` to `ctx.emit.data(name, data, opts)`.
  - **contracts / core:** `ComponentItem` is removed from the `OutputItem` union; `DataItem` replaces it. With no `itemVisibility` a data item reaches the client and never model history (`{ client: true, history: false }`); `itemVisibility` overrides both. With `history: true`, a turn's history replays it as one assistant line, `[dataType] <value as JSON>`. A reader filters `item.type === "data"` and `item.dataType`, and reads `item.value` (not `item.data`).
  - **react:** `RendererRegistry.data` holds item renderers, keyed by `dataType`. A data item with no renderer there renders nothing, never the JSON fallback, so it stays invisible in the UI and readable by code. `renderers.component` no longer draws items: it holds only the renderers a `suspension` item names with `render.component`. Move `renderers={{ component: { x: X } }}` to `renderers={{ data: { x: X } }}`; `X` receives `{ item: DataItem }`. Keyed data items dedup per request and key, and a container renderer manages the data items it owns. `useContainerItems` reads a container's `state` from its latest data item whose `dataType` is the container's `component`; `componentsByKey` is renamed `dataByKey`, with no alias.
  - **testing:** `testItems(items).components()` is removed; use `testItems(items).data(dataType?)`.
  - **orchestration:** `task-change`, `task-board-meta`, `task-board-recorder-failure` and `goal-seek-loop-termination` are data items. The constants are renamed, with no alias: `TASK_CHANGE_DATA_TYPE`, `TASK_BOARD_META_DATA_TYPE`, `TASK_BOARD_RECORDER_FAILURE_DATA_TYPE`, `GOAL_SEEK_LOOP_TERMINATION_DATA_TYPE`. The recorder-failure and termination records reach no client.
  - **workforce:** `coordinator-route` and `workforce:received` are data items; `RECEIVED_MESSAGE_COMPONENT` is renamed `RECEIVED_MESSAGE_DATA_TYPE`, with no alias. An app renderer for either moves to `renderers.data` and reads `item.value`.
  - **patterns:** debate's `debate-turn`, `debate-turn-pending`, `debate-decision` and `debate-verdict`, event actors' `rb-entry`, routed specialists' `routedSpecialists` snapshot and the response auditor's `audit-annotation` are data items. An app renderer for one moves to `renderers.data` and reads `item.value`.
  - **ui registry:** the generative `link-card` and `info-card` tools emit data items, and their renderers register under `renderers.data`.
  - **devtool / shift-manager:** draw data items; the devtool's component item view is gone.

  **Stored sessions.** A request stored before this can hold `component` items. The request store reads each one back as a data item (`component` → `dataType`, `data` → `value`, same status and key), in a record and in a replayed or resumed stream, so every reader sees data items. A keyed item's id reads back as `item_data_keyed:<key>`, so a resumed request's next snapshot of that key replaces it. This applies on every entry that runs flows (`createFlowState`, `createFlowApiRouter`, `runAction`, `fsdev run`, `dev` and `chat`); host code reading a store directly, past those entries, sees the stored shape. Nothing is rewritten in the store.

  Docs: apps/docs/docs/streaming/emitting-items.md (one item kind for structured content: `ctx.emit.data`, `value`, keyed snapshots, default visibility, drawing through `renderers.data`; remove every `ctx.emit.component` section), apps/docs/docs/streaming/overview.md and apps/docs/docs/configuration/blocks.md (emitter tables), apps/docs/docs/client/react.md, apps/docs/docs/api/react.md and packages/react/README.md (`renderers.data`, `renderers.component` for suspensions only, `useContainerItems` `dataByKey`), packages/core/README.md (emitters), apps/docs/docs/orchestration/task-board.md, apps/docs/docs/orchestration/task-substrate.md, apps/docs/docs/sequencers/wait-for-condition.md and packages/orchestration/README.md (task records are data items, renamed constants), apps/docs/docs/patterns/plan-and-execute.md, apps/docs/docs/patterns/response-auditor.md, apps/docs/docs/patterns/event-actors.md and packages/patterns/README.md (pattern records are data items, renderers go under `data`), apps/docs/docs/ui/flow-aware-components.md and packages/ui/README.md (generative cards and the chat registry use the `data` slot), apps/docs/docs/workforce/coordinators.md, packages/workforce/README.md and packages/shift-manager/README.md (routing records and received messages are data items, renamed constant), apps/docs/docs/api/testing.md, apps/docs/docs/testing/testing-flows.md, apps/docs/docs/testing/overview.md and packages/testing/README.md (`testItems().data()`, `components()` removed).

- 7a2bb7e: **Breaking:** the benchmark adapters move to a new subpath, `@flow-state-dev/patterns/benchmark`: `defaultBenchmarkRegistry`, `sharedDefaultWorker`, `supervisorBenchmarkAdapter`, `planAndExecuteBenchmarkAdapter`, `parallelTasksBenchmarkAdapter`, `roundRobinBenchmarkAdapter`, `debateBenchmarkAdapter` and `routedSpecialistsBenchmarkAdapter` are no longer on the root, with no alias; change the import to `from "@flow-state-dev/patterns/benchmark"`. Its types come from `@flow-state-dev/testing/benchmark`, so patterns lists `@flow-state-dev/testing` as an optional peer dependency: install it when you import `patterns/benchmark` (FIX-2460).

  Docs: packages/patterns/README.md (the benchmark section imports from `@flow-state-dev/patterns/benchmark` and names the optional `@flow-state-dev/testing` peer), apps/docs/docs/testing/benchmarks.md (its two `import { defaultBenchmarkRegistry } from "@flow-state-dev/patterns"` blocks become `from "@flow-state-dev/patterns/benchmark"`), apps/docs/guides/choosing-patterns-with-benchmarks.md (the same, in its one import block), apps/docs/docs/api/benchmarks.md (the registry's home is `@flow-state-dev/patterns/benchmark`), apps/docs/docs/api/package-roots.md (add `patterns/benchmark` to the subpaths in patterns' row)

- 670c07a: **Breaking:** two subpaths are renamed to kebab-case, matching the others: import from `@flow-state-dev/patterns/routed-specialists` (was `/routedSpecialists`) and `@flow-state-dev/patterns/event-actors` (was `/eventActors`). The root also stops re-exporting the names no app or docs page imported from it; each keeps its home on its pattern's subpath. From `@flow-state-dev/patterns/response-auditor`: `responseAuditor` and all its schemas, types and helpers. From `/plan-and-execute`: `evaluatorVerdictSchema` and `EvaluatorVerdict`. From `/routed-specialists`: `createDispatchSpecialist`, `createCheckLoop`, `routedSpecialistsControlSchema`, `RoutedSpecialistsControlState`, `ControllerOutput`. From `/event-actors`: `createEventActorsWorkspaceResource`, `eventActorsWorkspaceStateSchema`, `EventActorsWorkspaceState`. From `/round-robin`: `roundRobinContributionsStateSchema` and the `RoundRobinState`, `RoundRobinContributionEntry`, `RoundRobinContributionsState`, `RoundRobinRefereeOutput`, `RoundRobinRefereeCritique`, `RoundRobinFinalShape` types. From `/debate`, under their subpath names: `createJudge`, `createSynthesize`, `createInitTranscript`, `createRecordArgument`, `formatTranscriptForJudge` (were the root's `createDebateJudge`, `createDebateSynthesize`, `createDebateInitTranscript`, `createDebateRecordArgument`, `formatDebateTranscriptForJudge`) and the `DebateState`, `DebateContributionEntry`, `DebateVerdict`, `DebateTranscriptState`, `DebateRawOutput` types. There are no deprecated aliases: an old import fails to compile (FIX-2459).

  Docs: packages/patterns/README.md, apps/docs/docs/patterns/event-actors.md, apps/docs/docs/patterns/routed-specialists.md (import from `/event-actors` and `/routed-specialists`; in the patterns README, replace the Task Board section's copy of the `taskBoard` docs with a link to the task-board docs page)

- d92721e: **Breaking:** the building blocks and schemas of the plan-and-execute, supervisor, routed-specialists, event-actors, round-robin and debate patterns no longer come from the package root, with no alias. Import them from the pattern's own entry, for example `import { createLabelFailedReviews } from "@flow-state-dev/patterns/supervisor"`. The root keeps each pattern's factory (`planAndExecute`, `supervisor`, `routedSpecialists`, `eventActors`, `roundRobin`, `debate`), its input schema and its config types (FIX-2705).

  - `@flow-state-dev/patterns/plan-and-execute`: `planAndExecuteStateSchema`, `PlanSchema`, `PlanTaskSchema`, `iterationOutputSchema`, `evaluatePlanProgress`, `createTaskEvaluator`, `createLLMEvaluator`, `createCaptureAndPlan`, `createApplyReplan`, `createBuildPlanOutput`, `normalizeOutputStatus`, and the types `PlanAndExecuteState`, `Plan`, `PlanTask`, `IterationOutput`.
  - `@flow-state-dev/patterns/supervisor`: `supervisorInputSchema`, `supervisorStateSchema`, `plannerOutputSchema`, `buildReviewedWorker`, `createLabelFailedReviews`, and the types `SupervisorState`, `ReviewerVerdict`, `ReviewerInput`, `PlannerOutput`. The root's `createSupervisorCaptureAndPlan` and `createSupervisorSynthesize` are `createCaptureAndPlan` and `createSynthesize` there.
  - `@flow-state-dev/patterns/routed-specialists`: `controllerOutputSchema`.
  - `@flow-state-dev/patterns/event-actors`: `matchTopic`, `compilePattern`, `createAppendEntry`, `normalizeToEntries`.
  - `@flow-state-dev/patterns/round-robin`: `roundRobinStateSchema`, `roundRobinContributionEntrySchema`, `roundRobinRefereeOutputSchema`, `roundRobinRefereeCritiqueSchema`, `createRoundRobinContributions`, `createRosterAgent`. The root's `createRoundRobinReferee`, `createRoundRobinSynthesize`, `createRoundRobinInitContributions` and `createRoundRobinRecordContribution` are `createReferee`, `createSynthesize`, `createInitContributions` and `createRecordContribution` there.
  - `@flow-state-dev/patterns/debate`: `debateStateSchema`, `debateContributionEntrySchema`, `debateVerdictSchema`, `debateTranscriptStateSchema`, `createDebateTranscript`, `createDebater`.

  Docs: apps/docs/docs/reference/upgrading/2026-11-24.md (a `patterns` row: the patterns' building blocks and schemas leave the root; import them from the pattern's subpath)

- de09b77: **Breaking:** 1,107 exports are removed from the roots of the published `@flow-state-dev/*` packages, with no deprecated aliases, so importing one from a package root no longer compiles; some of them are still exported from another entry of the same package (FIX-2562).

### Patch Changes

- Updated dependencies [091a1dd]
- Updated dependencies [04812f3]
- Updated dependencies [61efa05]
- Updated dependencies [ec99b11]
- Updated dependencies [4b4a7d4]
- Updated dependencies [8e111c9]
- Updated dependencies [d30f516]
- Updated dependencies [f888e69]
- Updated dependencies [2cb6326]
- Updated dependencies [2876f11]
- Updated dependencies [84b912d]
- Updated dependencies [a27cf26]
- Updated dependencies [9dde49f]
- Updated dependencies [77a6c9b]
- Updated dependencies [8b5801a]
- Updated dependencies [aa28006]
- Updated dependencies [e3ca793]
- Updated dependencies [7a2bb7e]
- Updated dependencies [ad80d4e]
- Updated dependencies [9d8f2be]
- Updated dependencies [0b56b1c]
- Updated dependencies [e505adf]
- Updated dependencies [98b888d]
- Updated dependencies [5b2bd16]
- Updated dependencies [fe85f56]
- Updated dependencies [8dfcb2e]
- Updated dependencies [091078d]
- Updated dependencies [a06ad2d]
- Updated dependencies [ec679dd]
- Updated dependencies [78daf33]
- Updated dependencies [4394069]
- Updated dependencies [5c7de6e]
- Updated dependencies [c7ce9ff]
- Updated dependencies [95d9686]
- Updated dependencies [1600ca1]
- Updated dependencies [6b360fa]
- Updated dependencies [a62f6d0]
- Updated dependencies [e5a9596]
- Updated dependencies [556aabe]
- Updated dependencies [41dcd7e]
- Updated dependencies [e238e18]
- Updated dependencies [e9722ee]
- Updated dependencies [c049036]
- Updated dependencies [c049036]
- Updated dependencies [b43424c]
- Updated dependencies [182fb96]
- Updated dependencies [3ef3979]
- Updated dependencies [3ef3979]
- Updated dependencies [0e0df19]
- Updated dependencies [80175df]
- Updated dependencies [b9bb900]
- Updated dependencies [fabd6a7]
- Updated dependencies [030eb14]
- Updated dependencies [f9daf5a]
- Updated dependencies [de09b77]
- Updated dependencies [6407fbf]
- Updated dependencies [c82adfa]
- Updated dependencies [aa45e92]
- Updated dependencies [546603f]
- Updated dependencies [4a6643c]
- Updated dependencies [246f0ba]
- Updated dependencies [4698256]
- Updated dependencies [0454257]
- Updated dependencies [85ca2a3]
- Updated dependencies [714e98f]
- Updated dependencies [91184e2]
- Updated dependencies [1e58902]
- Updated dependencies [81c145c]
- Updated dependencies [3e7d5f3]
- Updated dependencies [5ce9228]
- Updated dependencies [7a2bb7e]
- Updated dependencies [298aae0]
- Updated dependencies [13e3970]
- Updated dependencies [c9d33ff]
- Updated dependencies [bb95ce1]
- Updated dependencies [1970b12]
- Updated dependencies [c36ffa0]
- Updated dependencies [23bac7e]
- Updated dependencies [1f46aaf]
- Updated dependencies [b5b52b9]
  - @flow-state-dev/core@0.6.0
  - @flow-state-dev/orchestration@0.7.0
  - @flow-state-dev/testing@0.4.0

## 0.2.2

### Patch Changes

- Updated dependencies [531bf32]
- Updated dependencies [05a7022]
- Updated dependencies [c67aa49]
- Updated dependencies [8d3921e]
- Updated dependencies [3646a14]
- Updated dependencies [f1e6315]
- Updated dependencies [da4a4bb]
- Updated dependencies [5f569fd]
- Updated dependencies [8788d02]
- Updated dependencies [844a4f9]
  - @flow-state-dev/orchestration@0.6.0
  - @flow-state-dev/core@0.5.0

## 0.2.1

### Patch Changes

- Updated dependencies [e0daf6e]
- Updated dependencies [151309c]
- Updated dependencies [824ce87]
- Updated dependencies [8be6d45]
- Updated dependencies [7d92efe]
- Updated dependencies [387bee2]
- Updated dependencies [6c4a3b3]
- Updated dependencies [3aced5b]
- Updated dependencies [ddf60c8]
  - @flow-state-dev/core@0.4.0
  - @flow-state-dev/orchestration@0.5.0

## 0.2.0

### Minor Changes

- 849f6ec: Built-in model defaults move to the current generation (FIX-2050). `utility.sessionTitleGenerator`, `utility.decomposer`, the `planAndExecute` / `routedSpecialists` pattern defaults and `workingMemoryObserve` now default to `gpt-6-luna`, as do Shift Manager's Lab default model (`LAB_DEFAULT_MODEL`) and its DevTeam workers (previously `gpt-5-nano`, `gpt-5.4-mini`, `gpt-5-mini` or `gpt-4o-mini`). Pass `model` explicitly to keep the old one. The cost tables in `core` and `testing` now price `gpt-6-astra`, `gpt-6.1-sol`, `gpt-6-sol`, `gpt-6-luna` and Claude Opus, Sonnet and Haiku 5.5.
- 02ee032: Remove backward-compatibility paths (FIX-1804, FIX-850): stores read only the current on-disk and table layouts with no migration of older data, `@flow-state-dev/claude-code` drops its package-root entry and deprecated handle aliases, `@flow-state-dev/patterns` drops `legacyWorkerAdapter` and `executableTaskSchema`, and removed options such as `clientData`, `requireOrg`, `presets`, `preset/*` model strings, `prefer` and `fileFilter`/`syncMode` are no longer refused by name.
- d81b2db: Removed the `rlm` (Recursive Language Model) pattern and its `@flow-state-dev/patterns/rlm` subpath (FIX-2057). Removed exports: `rlmPipeline`, `rootGenerator`, `subQueryGenerator`, `storeContext`, `contextResource`, `contextResourceStateSchema`, `rlmQueryInputSchema`, `subQueryOutputSchema`, `rlmOutputSchema`, `peek`, `grep`, `chunk`.
- 7052203: A task now runs by the settings it was filed with, and nothing waits on work that will never finish (FIX-2080).

  - **`held` replaces `blocked`.** A held task is filed but doesn't start until it is released. `TaskCollection.block` / `unblock` become `hold` / `release`, the `"blocked"` status and `listTasks` filter value become `"held"`, `Task.undispatched` / `TaskInit.undispatched` become `held`, change kinds `blocked` / `unblocked` / `dispatched` become `held` / `released`, and the board's `counts.blocked` becomes `counts.held`. Stored `blocked` rows and recorded-not-started rows read as `held`; a `blocked` row's reason moves to `metadata.heldReason`, and a release starts it even if it had been retried.
  - **`blockTask` is removed.** Use `updateTask({ taskId, patch: { status: "held" } })` to hold a task before it starts, and `"pending"` to release it. `addTask` on a dispatching board files the task held.
  - **`patchSettings`** changes `held`, `deps` and `maxAttempts` until a task first starts, and declines `started` after.
  - **Dependencies are checked at filing.** A dependency on another board, on an ended task, or one that closes a loop throws `TaskFilingRefusedError` (`dependency_not_on_board`, `dependency_ended`, `dependency_loop`) and files nothing. To wait on another board, use a wait or a held task. A Workforce batch that names one id twice is refused (`duplicate_task_id`).
  - **Every board cancels the open dependents of a failed or cancelled task**, labelled `skipped`, with `causedBy`. `createCascadeSkipDependents` is removed; drop its `.tap()`. Plan-and-execute and supervisor now also cancel a cancelled step's dependents. A plan whose dependencies name no task, or loop, fails the run; a replanned task that depends on a failed one is filed skipped.
  - **Workforce:** a follow-up into a busy session waits, then runs when the open task ends, instead of being refused. The follow-up refusal code `follow_up_of_unfinished` is now `follow_up_of_unrun`: a follow-up of a task that never ran with a worker is refused, from the tools and from the board's ref alike. Code filing through the board's ref can set `session: "new" | "ongoing"` and `resultTo: "filer" | "conversation"` (one attempt; a wait on it is refused). When a task fails, is retried or is cancelled, the open pieces it filed are cancelled.

### Patch Changes

- Updated dependencies [dc17a39]
- Updated dependencies [92b2b70]
- Updated dependencies [20aa58f]
- Updated dependencies [a5c1ce8]
- Updated dependencies [9f237f5]
- Updated dependencies [5d31955]
- Updated dependencies [bea14a0]
- Updated dependencies [15f7c6b]
- Updated dependencies [5c8a130]
- Updated dependencies [24afa6e]
- Updated dependencies [f8df86f]
- Updated dependencies [82eea02]
- Updated dependencies [e2c190e]
- Updated dependencies [0d55d46]
- Updated dependencies [1abab86]
- Updated dependencies [cb364e8]
- Updated dependencies [8e67ce5]
- Updated dependencies [af6c7cd]
- Updated dependencies [dd353e2]
- Updated dependencies [c245f7c]
- Updated dependencies [0836ffa]
- Updated dependencies [ad0babd]
- Updated dependencies [10ded49]
- Updated dependencies [e00a3b0]
- Updated dependencies [3221d05]
- Updated dependencies [58ffc93]
- Updated dependencies [4cdc088]
- Updated dependencies [f97b0ed]
- Updated dependencies [397cfa7]
- Updated dependencies [70cfac9]
- Updated dependencies [53b50f0]
- Updated dependencies [2ffc03c]
- Updated dependencies [646f8d2]
- Updated dependencies [16a8dab]
- Updated dependencies [456fe85]
- Updated dependencies [62133c4]
- Updated dependencies [9d02ac6]
- Updated dependencies [d5ce1e0]
- Updated dependencies [8dc242e]
- Updated dependencies [89af7db]
- Updated dependencies [7d4158f]
- Updated dependencies [5d94e61]
- Updated dependencies [5492a77]
- Updated dependencies [6819520]
- Updated dependencies [b234f0d]
- Updated dependencies [ad5df6f]
- Updated dependencies [211679a]
- Updated dependencies [dd80e01]
- Updated dependencies [2ce15c7]
- Updated dependencies [5181ddb]
- Updated dependencies [3c10d9d]
- Updated dependencies [2969b30]
- Updated dependencies [3ee61e5]
- Updated dependencies [a74429a]
- Updated dependencies [04ff39d]
- Updated dependencies [e71ea1a]
- Updated dependencies [49d6397]
- Updated dependencies [a55d07f]
- Updated dependencies [7db4d13]
- Updated dependencies [f12089e]
- Updated dependencies [35bec56]
- Updated dependencies [9e3b823]
- Updated dependencies [df3de3b]
- Updated dependencies [3b40ca1]
- Updated dependencies [fe5df7d]
- Updated dependencies [17444fe]
- Updated dependencies [423a405]
- Updated dependencies [809cebd]
- Updated dependencies [08a9b05]
- Updated dependencies [c4d9743]
- Updated dependencies [90a5e64]
- Updated dependencies [7da156e]
- Updated dependencies [01b29f0]
- Updated dependencies [712dc22]
- Updated dependencies [afb512f]
- Updated dependencies [f9995b1]
- Updated dependencies [a7f1c41]
- Updated dependencies [3a6c910]
- Updated dependencies [80f6e25]
- Updated dependencies [d356f52]
- Updated dependencies [3cbab3a]
- Updated dependencies [3cbab3a]
- Updated dependencies [849f6ec]
- Updated dependencies [028af6f]
- Updated dependencies [a965a50]
- Updated dependencies [eb831f8]
- Updated dependencies [859f621]
- Updated dependencies [16455f2]
- Updated dependencies [41638f3]
- Updated dependencies [24744af]
- Updated dependencies [4a3b026]
- Updated dependencies [311a6d5]
- Updated dependencies [7d4c413]
- Updated dependencies [27b198a]
- Updated dependencies [12bf045]
- Updated dependencies [db7df1c]
- Updated dependencies [0d6278e]
- Updated dependencies [726de78]
- Updated dependencies [968faa6]
- Updated dependencies [653549d]
- Updated dependencies [d348ae7]
- Updated dependencies [f292079]
- Updated dependencies [dd2563b]
- Updated dependencies [839e915]
- Updated dependencies [f5b5457]
- Updated dependencies [02ee032]
- Updated dependencies [16bb676]
- Updated dependencies [16bb676]
- Updated dependencies [c4150e7]
- Updated dependencies [9510a03]
- Updated dependencies [adbcf0b]
- Updated dependencies [1027b98]
- Updated dependencies [1cfd80c]
- Updated dependencies [3b0161c]
- Updated dependencies [385d01e]
- Updated dependencies [d1a4cab]
- Updated dependencies [d1a4cab]
- Updated dependencies [3311cc2]
- Updated dependencies [2ab7ea2]
- Updated dependencies [7c9e932]
- Updated dependencies [60c8192]
- Updated dependencies [d2dd7f7]
- Updated dependencies [0503c38]
- Updated dependencies [8195995]
- Updated dependencies [edc3197]
- Updated dependencies [295e96a]
- Updated dependencies [97894aa]
- Updated dependencies [334c1e3]
- Updated dependencies [9ed6b29]
- Updated dependencies [b552b50]
- Updated dependencies [a021cd1]
- Updated dependencies [d994f51]
- Updated dependencies [afb512f]
- Updated dependencies [09e3705]
- Updated dependencies [eb66ddd]
- Updated dependencies [2f342f6]
- Updated dependencies [cd180d7]
- Updated dependencies [68b8957]
- Updated dependencies [e11764a]
- Updated dependencies [edb3d46]
- Updated dependencies [872a088]
- Updated dependencies [9edbfa2]
- Updated dependencies [437727e]
- Updated dependencies [9cd314d]
- Updated dependencies [2e8f640]
- Updated dependencies [9af8ce5]
- Updated dependencies [7035b4c]
- Updated dependencies [30aa133]
- Updated dependencies [912ae98]
- Updated dependencies [7052203]
- Updated dependencies [407964a]
- Updated dependencies [5708f16]
- Updated dependencies [50edfd4]
- Updated dependencies [78178a9]
- Updated dependencies [d97031f]
- Updated dependencies [49d2aca]
- Updated dependencies [3c10d9d]
- Updated dependencies [da86f88]
- Updated dependencies [96ff077]
- Updated dependencies [84cc226]
- Updated dependencies [721a811]
- Updated dependencies [98b90a6]
  - @flow-state-dev/orchestration@0.4.0
  - @flow-state-dev/core@0.3.0

## 0.1.3

### Patch Changes

- Updated dependencies [0f812c9]
- Updated dependencies [b597600]
- Updated dependencies [8faf08e]
- Updated dependencies [6b8bfe4]
- Updated dependencies [b48158a]
- Updated dependencies [f25f03c]
- Updated dependencies [218de72]
- Updated dependencies [e4c443e]
- Updated dependencies [bff5e06]
  - @flow-state-dev/orchestration@0.3.0
  - @flow-state-dev/core@0.2.0

## 0.1.2

### Patch Changes

- b56e7d1: Every package can be imported again: 0.1.1 shipped JavaScript whose relative imports were missing the file extensions Node's ESM resolver requires, so importing any 0.1.1 package failed with `ERR_MODULE_NOT_FOUND` (FIX-1431).
- Updated dependencies [b56e7d1]
  - @flow-state-dev/core@0.1.2
  - @flow-state-dev/orchestration@0.2.1

## 0.1.1

### Patch Changes

- Updated dependencies [7c52923]
- Updated dependencies [a8e22c4]
- Updated dependencies [23bc757]
- Updated dependencies [64b323e]
- Updated dependencies [119936d]
- Updated dependencies [c25ad3e]
- Updated dependencies [8a1173a]
- Updated dependencies [23ac6de]
  - @flow-state-dev/core@0.1.1
  - @flow-state-dev/orchestration@0.2.0

## 0.1.0

### Minor Changes

- b3e6e22: Initial release (FIX-1187).

### Patch Changes

- Updated dependencies [67b4157]
- Updated dependencies [527c5ca]
- Updated dependencies [bea3a24]
- Updated dependencies [b484d86]
- Updated dependencies [4e562d0]
- Updated dependencies [afcac3d]
- Updated dependencies [0443742]
- Updated dependencies [3cbc411]
- Updated dependencies [b3e6e22]
- Updated dependencies [ce85e80]
- Updated dependencies [d7208f7]
- Updated dependencies [1b94521]
- Updated dependencies [5fa52aa]
- Updated dependencies [229da65]
- Updated dependencies [2c4b0f5]
- Updated dependencies [4054c64]
- Updated dependencies [fda9b15]
  - @flow-state-dev/core@0.1.0
  - @flow-state-dev/orchestration@0.1.0

## Pre-1.0 history

Captured from the project's pre-Changesets development log (root `changelog.md`,
deleted on FIX-653). Entries are listed newest-first.

### 2026-05-18 — Moderated Debate (FIX-607)

`debate()` now accepts an optional `moderator` block that opens each round. The moderator picks who speaks, can supply a `briefing` and `newAngle` that the round's debaters see, and may flag a round as the last one. Supports tools. New `terminateWhen?: (ctx) => boolean` predicate. New `createModerator(opts)` factory. New optional `transcript` resource. `DebateRawOutput` carries a `moderatorDecisions` field.

### 2026-05-18 — Configurable downstream information flow on Task Board (FIX-610)

Pattern defaults updated: `planAndExecute` pins `recentTrajectory({ n: 8 })`; `supervisor` pins `declaredDepsOnly`; bare `taskBoard` defaults to `declaredDepsOnly`. Pattern factories now forward `uses` to their default internal generators.

### 2026-05-16 — Round Robin pattern reshape (FIX-597) [BREAKING]

`roundRobin()` no longer requires a judge. The `judge` config is removed; a new optional `referee` slot runs after every round as a per-round argument-quality auditor and does not control termination. New `terminateWhen?: (ctx) => boolean` drives runtime early-exit. `RoundRobinFinalShape` drops `done` and `summary`; adds `refereeCritiques`. Schema/factory renames: `roundRobinJudgeOutputSchema` → `roundRobinRefereeOutputSchema`, `createJudge` → `createReferee`.

### 2026-05-13 — Skills declare a pattern (FIX-450)

`@flow-state-dev/patterns` exports `defaultPatternRegistry` with eight entries: task-board, plan-and-execute, supervisor, parallel-tasks, routed-specialists, the deprecated `coordinator` alias, and stubs for event-actors and approval-gate. Each adapter validates its kebab-case `pattern-config` via a strict Zod schema.

### 2026-05-11 — Round Robin default roster streams text (FIX-561)

`createRosterAgent` no longer hardcodes a `z.object({ text })` output schema. It now uses the generator's default `z.string()` output, which makes the streaming gate fire and emit live `message` items. The agent now stamps `agentName` on its underlying generator so transcript filters keyed on known agents don't drop messages.

### 2026-05-08 — Round Robin: `contributions` config (FIX-561)

`roundRobin({ contributions })` accepts an externally-provided contributions resource. When omitted the pattern still creates its own internal instance. Sharing one resource across multiple instances behind a `router()` now succeeds.

### 2026-05-07 — Debate pattern (FIX-328)

New `debate` factory and `@flow-state-dev/patterns/debate` subpath export. Multi-round adversarial argumentation with assigned stances and a single judge that runs once at the end. Built on the Round Robin chassis. Bias mitigations ship on by default (`anonymizeTranscript`, `shuffleForJudge`). Default `maxRounds` is 2; values above 4 emit a warning.

### 2026-05-06 — Round Robin pattern (FIX-318)

New `roundRobin` factory and `@flow-state-dev/patterns/round-robin` subpath export. Fixed-roster, deterministic-order multi-agent coordination. The transcript lives in a session-scoped writable resource owned by the pattern. Per-turn audit records mirror it in a sequencer-backed `TaskCollection`.

### 2026-05-01 — Migrate queue-shaped patterns onto `taskBoard` (FIX-448) [BREAKING]

Removed `drainPool` and `eventQueue` — `taskBoard` substrate provides both. Renamed `blackboard` → `routedSpecialists` (and `createBlackboard` → `createWorkspace`). Renamed `reactiveBlackboard` → `eventActors` (and `mesh()` → `eventActors()`, `reactiveBlackboard()` → `createEventActorsWorkspace()`). The default controller's "previous decisions" prompt section is now read from `collection.list({ status: "completed" })`.

### 2026-04-29 — Patterns migrated onto `taskBoard` substrate (FIX-447) [BREAKING]

Renamed `coordinator` → `parallelTasks` (`coordinator()` still works as a deprecation-warned alias). `planAndExecute` and `supervisor` now run on the `taskBoard` substrate with a request-backed `TaskCollection`. Both emit `task-change` and `task-board-meta` items. Status vocabulary aligns with the substrate (`errored`, `cancelled`); public output shapes translate back to legacy `failed` / `skipped` for backward compat. Supervisor replaces its wave-level review loop with per-task review baked into each worker chain (`worker → reviewer → applyVerdict`); `maxAttemptsPerTask` (default 3) bounds retries.

### 2026-04-29 — `taskBoard` re-entry across outer loop (FIX-471)

Added `backing: "request"` to `taskBoard({ collection })` so multiple board invocations within one request share a single task collection. Unblocks "wrap a board inside a higher-level loop" patterns.

### 2026-04-29 — `taskBoard` capability + idiom revision (FIX-446)

`taskBoard().capability` returns a `DefinedCapability` with a `tasks()` accessor. Blocks across a flow opt in via `uses: [board.capability]` and address the board through `ctx.cap["taskBoard.<name>"].tasks()`. Replaced the custom `task_change` item type with a `task-change` component item keyed by `${collectionId}/${taskId}`.

### 2026-04-29 — `taskBoard` pattern (FIX-446)

New `taskBoard` pattern. Concurrent drain over a `TaskCollection` with dependency gating, per-task worker routing by `task.assignee`, and CAS-safe claim semantics. Five standard dispatchers (`fifo`, `topological`, `priority`, `classifier`, `event`); default is `topological`. HITL-ready: `awaiting_review` keeps the loop alive until external resume. Individual remix blocks exported.

### 2026-04-26 — Org scope rename (FIX-428) [BREAKING]

Pattern internals renamed `project` → `org`.
