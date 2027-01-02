# @flow-state-dev/memory

## 0.5.0

### Minor Changes

- 7c58d74: A comment, review or issue from someone the user hasn't listed as trusted can have the team read the project, file tasks, tell a teammate, ask the user and report progress, and nothing else (FIX-2686). Every other tool is off on the turn it wakes, web lookups and a plugin's tools included, by webhook or poll. The limit follows the work: a task it files, a teammate it tells, the turn that hears the task end, and a restart. The user's own reply is an ordinary turn, with every tool.

  - **Coding tasks.** A task filed from such a turn for a worker whose tools nothing limits, such as a coding agent, waits for the user's yes, on an approval that shows the whole task. Such a turn can't message a coding agent.
  - **Trusted reviewers.** On GitHub, a comment isn't limited when everyone who wrote or last edited it is on the trusted reviewers list. It arrives without the pull request's title, which someone else may have written. Hiring, firing and changing the list still wait for the user. A check result, or anything GitHub can't confirm, is limited.
  - **Memory.** Nothing is remembered from a limited turn, then or on the user's next one.
  - **Your own worker flows.** The limit comes with the shared worker tools (`workerTurnTools`). A flow whose model step doesn't use them runs no turn on such a message: it lands as a line in the conversation.

  A provider passed to `defineSubscriptionServiceFlow` says whom the user trusts with the new `trusts(event, entry, ctx)`. Without it, everything it delivers is limited. `SubscriptionEvent` gains `words`, which names who wrote a text. The internal events provider trusts its own.

  A generator's `disabledTools` also takes `{ except: [names] }`, which turns off every tool but those, and a mixin's preset can carry `disabledTools`.

  A task filed on a turn a webhook started now runs. Before, it never did.

  The `wakes` table of the SQLite and Postgres stores gains an `origin` column. A database made before this is refused at start, naming the column: start with a new one.

  Docs: the _Outside text_ page (what a turn woken by outside text can do), the generator page (`disabledTools`' `except`), `packages/workforce/README.md` (`trusts`, the short list of tools), `packages/memory/README.md` (turns it leaves out).

### Patch Changes

- Updated dependencies [da6920a]
- Updated dependencies [de92161]
- Updated dependencies [383b010]
- Updated dependencies [f6c8a58]
- Updated dependencies [71c47a9]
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
- Updated dependencies [aa20a8e]
- Updated dependencies [9a1b278]
- Updated dependencies [3ac22ee]
- Updated dependencies [41c8dc7]
- Updated dependencies [853c6bc]
- Updated dependencies [141389c]
- Updated dependencies [9624bf3]
- Updated dependencies [36f1eb1]
- Updated dependencies [4cda6f5]
- Updated dependencies [56bd242]
- Updated dependencies [af9dcfb]
- Updated dependencies [54f0930]
- Updated dependencies [cf8632d]
- Updated dependencies [97d5158]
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

## 0.4.0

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

- bf9e441: `system()`'s mixin records each answer itself, through a default-on `capture` preset (FIX-3134).

  - **`capture` fills `answerCompleted`** with `mem.captureFromItems`. List `mem.mixin` on the block that declares `answerCompleted` (Workforce's agent flow does) and memory reads and records; no separate capture step.
  - **Breaking for hand-built flows:** a block that lists `mem.mixin` with capture on and does not declare `answerCompleted` is refused as the flow is built, naming memory and the point. On a generator, list `mem.mixin.with({ capture: false })`, and list memory on the sequencer that declares the point with its prompt presets off: `mem.mixin.with({ digest: false, working: false, recall: false })`, then `.hook(answerCompleted, { alongside: true })` where `.sideChain(mem.captureFromItems)` was.
  - `.with({ capture: false })` turns the write half off. `createMemoryMixin` has no `capture` preset and places on any block. `mem.capture` and `mem.captureFromItems` stay, for a flow's own steps.

  Docs: _Memory_ and the Memory reference show capture riding the mixin, the hand-built flow's two listings, and `capture: false`.

### Patch Changes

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
- Updated dependencies [ec17d9d]
- Updated dependencies [95895e4]
- Updated dependencies [ae65366]
- Updated dependencies [bc0c1a9]
- Updated dependencies
- Updated dependencies [b184af8]
- Updated dependencies [0a38494]
- Updated dependencies [e3bdb68]
- Updated dependencies [2b83ae3]
- Updated dependencies [08e5a3f]
- Updated dependencies [a382ce4]
- Updated dependencies [b63162a]
- Updated dependencies [45e409f]
- Updated dependencies [0fbd956]
- Updated dependencies [1768743]
- Updated dependencies [6488ec2]
  - @flow-state-dev/core@0.8.0

## 0.3.0

### Minor Changes

- 06716a5: Removes unused public API (FIX-3099).

  - **`MemoryProvider` and the `formatContext` alias are removed.** Nothing accepted the interface, and `formatContext` was the same function as `contextFormatter`. Use `memorySystem.contextFormatter` (FIX-3099).
  - **The recall-strategy registry is removed.** `resolveStrategy`, `BuiltInStrategyName` and `ResolveStrategyOptions` are gone, and `tool.strategy` takes a `RetrievalStrategy` object only (the `'llm-filter'` name is no longer accepted). Omit it for the built-in, or pass `createLlmFilterStrategy({ model })` (FIX-3099).
  - **`createLlmFilterStrategy`'s `exactPhrasePassThrough` is removed.** Nothing set it; the exact-phrase pass-through is always on (FIX-3099).
  - **Unused memory tunables are removed.** `system()` no longer takes `consolidationModel`, `pruneModel` or `maxAssistantChars`, and `workingMemoryObserve` / `workingMemoryCapture` no longer take `maxExtractPerTurn`. Consolidation and prune run on `model`; `captureFromItems` keeps 500 characters of assistant text; the observer extracts up to 3 items a turn (FIX-3099).

### Patch Changes

- 76c5d59: Memory capture's bookkeeping is steadier without semantic memory (FIX-3099).

  - **The observer prompt leaves out a message with no text.** A message made only of file parts (a handler's `ctx.emit.message([{ type: "file", ... }])`) reached the `memory/observe` prompt as its serialized content parts, base64 data included. It is now left out.
  - **Without semantic memory, `memory/tick` no longer resets the consolidation counters.** It reset `episodicWritesSinceLastConsolidation`, `evictedPersistentSinceLastConsolidation` and `lastConsolidationTurn` in the `memorySystem` session state, though nothing reads them when there is no semantic tier to consolidate into. They now keep counting, as the DevTool's resource view shows. A system that later turns semantic memory on for the same session starts with the counts carried, so its first consolidation can run at the first eligible turn. `memory/tick` declares only the `workingMemory` resource now.

- Updated dependencies [ffaee03]
- Updated dependencies [837c908]
- Updated dependencies [a773670]
- Updated dependencies [c5e6759]
- Updated dependencies [60c2c3f]
- Updated dependencies [b6cbda2]
- Updated dependencies [2a694b8]
- Updated dependencies [bad8114]
- Updated dependencies [e8c6a5c]
- Updated dependencies [57512a6]
- Updated dependencies [1c21194]
- Updated dependencies [a79076d]
- Updated dependencies [b668ed2]
- Updated dependencies [b0b9aa1]
- Updated dependencies [3a21218]
- Updated dependencies [73b98c3]
- Updated dependencies [8950097]
- Updated dependencies [019b156]
- Updated dependencies [b8bc878]
- Updated dependencies [81387f7]
- Updated dependencies [3925920]
- Updated dependencies [572d549]
- Updated dependencies [fad96df]
- Updated dependencies [9b18dd4]
- Updated dependencies [896bb14]
- Updated dependencies [3cc2bc2]
- Updated dependencies [4d46510]
- Updated dependencies [a29aa99]
- Updated dependencies [136e348]
- Updated dependencies [16e6852]
- Updated dependencies [d12e899]
- Updated dependencies [d714b9f]
- Updated dependencies [6968618]
- Updated dependencies [6a33d3f]
- Updated dependencies [aec3d83]
- Updated dependencies [c51d3e6]
- Updated dependencies [60ea736]
  - @flow-state-dev/core@0.7.0

## 0.2.3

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
- Updated dependencies [a27cf26]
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
- Updated dependencies [4394069]
- Updated dependencies [c7ce9ff]
- Updated dependencies [95d9686]
- Updated dependencies [1600ca1]
- Updated dependencies [6b360fa]
- Updated dependencies [41dcd7e]
- Updated dependencies [e238e18]
- Updated dependencies [e9722ee]
- Updated dependencies [c049036]
- Updated dependencies [b43424c]
- Updated dependencies [182fb96]
- Updated dependencies [3ef3979]
- Updated dependencies [030eb14]
- Updated dependencies [f9daf5a]
- Updated dependencies [de09b77]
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
- Updated dependencies [13e3970]
- Updated dependencies [1970b12]
- Updated dependencies [c36ffa0]
- Updated dependencies [23bac7e]
- Updated dependencies [1f46aaf]
- Updated dependencies [b5b52b9]
  - @flow-state-dev/core@0.6.0

## 0.2.2

### Patch Changes

- Updated dependencies [531bf32]
- Updated dependencies [05a7022]
- Updated dependencies [c67aa49]
- Updated dependencies [f1e6315]
- Updated dependencies [da4a4bb]
- Updated dependencies [5f569fd]
- Updated dependencies [844a4f9]
  - @flow-state-dev/core@0.5.0

## 0.2.1

### Patch Changes

- Updated dependencies [e0daf6e]
- Updated dependencies [151309c]
- Updated dependencies [824ce87]
- Updated dependencies [7d92efe]
- Updated dependencies [387bee2]
- Updated dependencies [6c4a3b3]
  - @flow-state-dev/core@0.4.0

## 0.2.0

### Minor Changes

- b183d33: Capture with an `evaluator` now marks read only the messages it judged, so a turn whose evaluator call fails while another turn of the same session is being judged is no longer lost, and the exported `MemorySystemState` gains a required `readMessages` field (FIX-1555).
- 849f6ec: Built-in model defaults move to the current generation (FIX-2050). `utility.sessionTitleGenerator`, `utility.decomposer`, the `planAndExecute` / `routedSpecialists` pattern defaults and `workingMemoryObserve` now default to `gpt-6-luna`, as do Shift Manager's Lab default model (`LAB_DEFAULT_MODEL`) and its DevTeam workers (previously `gpt-5-nano`, `gpt-5.4-mini`, `gpt-5-mini` or `gpt-4o-mini`). Pass `model` explicitly to keep the old one. The cost tables in `core` and `testing` now price `gpt-6-astra`, `gpt-6.1-sol`, `gpt-6-sol`, `gpt-6-luna` and Claude Opus, Sonnet and Haiku 5.5.

### Patch Changes

- 63762a8: `system()` takes an optional `evaluator` that decides, before the observer runs, whether a turn is worth remembering: `remember` observes it as before, `skip` writes nothing and marks it read. `captureEvaluator(model)` builds that block on the app's model, and `captureQuestions` is its question for apps that build their own. Without an evaluator, capture is unchanged (FIX-1555).
- 470b49e: When memory consolidation or prune output can't be recovered, the step now fails with an output validation error on the trace instead of returning an empty result that looked like "nothing to record"; a genuine empty result still succeeds, and the turn it runs beside is unaffected (FIX-1326).
- 59311ff: The episodic and semantic tiers take a `flowIsolation` option that overrides the flow's `isolateUserState` / `isolateOrgState` default for that tier alone, so one flow can keep its own episodes while sharing semantic facts with the person's other flows; the digest is isolated when either source is (FIX-1396).
- Updated dependencies [92b2b70]
- Updated dependencies [20aa58f]
- Updated dependencies [5d31955]
- Updated dependencies [bea14a0]
- Updated dependencies [24afa6e]
- Updated dependencies [f8df86f]
- Updated dependencies [82eea02]
- Updated dependencies [e2c190e]
- Updated dependencies [0d55d46]
- Updated dependencies [1abab86]
- Updated dependencies [8e67ce5]
- Updated dependencies [dd353e2]
- Updated dependencies [3221d05]
- Updated dependencies [58ffc93]
- Updated dependencies [f97b0ed]
- Updated dependencies [397cfa7]
- Updated dependencies [53b50f0]
- Updated dependencies [646f8d2]
- Updated dependencies [16a8dab]
- Updated dependencies [456fe85]
- Updated dependencies [62133c4]
- Updated dependencies [9d02ac6]
- Updated dependencies [d5ce1e0]
- Updated dependencies [8dc242e]
- Updated dependencies [89af7db]
- Updated dependencies [7d4158f]
- Updated dependencies [5492a77]
- Updated dependencies [6819520]
- Updated dependencies [ad5df6f]
- Updated dependencies [211679a]
- Updated dependencies [dd80e01]
- Updated dependencies [2ce15c7]
- Updated dependencies [5181ddb]
- Updated dependencies [2969b30]
- Updated dependencies [a74429a]
- Updated dependencies [e71ea1a]
- Updated dependencies [49d6397]
- Updated dependencies [a55d07f]
- Updated dependencies [7db4d13]
- Updated dependencies [9e3b823]
- Updated dependencies [df3de3b]
- Updated dependencies [fe5df7d]
- Updated dependencies [423a405]
- Updated dependencies [08a9b05]
- Updated dependencies [7da156e]
- Updated dependencies [01b29f0]
- Updated dependencies [712dc22]
- Updated dependencies [afb512f]
- Updated dependencies [f9995b1]
- Updated dependencies [a7f1c41]
- Updated dependencies [3a6c910]
- Updated dependencies [80f6e25]
- Updated dependencies [3cbab3a]
- Updated dependencies [849f6ec]
- Updated dependencies [028af6f]
- Updated dependencies [a965a50]
- Updated dependencies [eb831f8]
- Updated dependencies [41638f3]
- Updated dependencies [311a6d5]
- Updated dependencies [7d4c413]
- Updated dependencies [27b198a]
- Updated dependencies [db7df1c]
- Updated dependencies [0d6278e]
- Updated dependencies [968faa6]
- Updated dependencies [653549d]
- Updated dependencies [839e915]
- Updated dependencies [02ee032]
- Updated dependencies [16bb676]
- Updated dependencies [9510a03]
- Updated dependencies [adbcf0b]
- Updated dependencies [1027b98]
- Updated dependencies [1cfd80c]
- Updated dependencies [3b0161c]
- Updated dependencies [385d01e]
- Updated dependencies [d1a4cab]
- Updated dependencies [3311cc2]
- Updated dependencies [7c9e932]
- Updated dependencies [60c8192]
- Updated dependencies [0503c38]
- Updated dependencies [8195995]
- Updated dependencies [295e96a]
- Updated dependencies [97894aa]
- Updated dependencies [334c1e3]
- Updated dependencies [9ed6b29]
- Updated dependencies [b552b50]
- Updated dependencies [a021cd1]
- Updated dependencies [cd180d7]
- Updated dependencies [68b8957]
- Updated dependencies [e11764a]
- Updated dependencies [872a088]
- Updated dependencies [9cd314d]
- Updated dependencies [9af8ce5]
- Updated dependencies [30aa133]
- Updated dependencies [407964a]
- Updated dependencies [5708f16]
- Updated dependencies [50edfd4]
- Updated dependencies [d97031f]
- Updated dependencies [49d2aca]
- Updated dependencies [3c10d9d]
- Updated dependencies [96ff077]
- Updated dependencies [84cc226]
  - @flow-state-dev/core@0.3.0

## 0.1.3

### Patch Changes

- Updated dependencies [b597600]
- Updated dependencies [6b8bfe4]
- Updated dependencies [b48158a]
- Updated dependencies [f25f03c]
- Updated dependencies [e4c443e]
- Updated dependencies [bff5e06]
  - @flow-state-dev/core@0.2.0

## 0.1.2

### Patch Changes

- b56e7d1: Every package can be imported again: 0.1.1 shipped JavaScript whose relative imports were missing the file extensions Node's ESM resolver requires, so importing any 0.1.1 package failed with `ERR_MODULE_NOT_FOUND` (FIX-1431).
- Updated dependencies [b56e7d1]
  - @flow-state-dev/core@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [7c52923]
- Updated dependencies [a8e22c4]
  - @flow-state-dev/core@0.1.1

## 0.1.0

### Minor Changes

- b3e6e22: Initial release (FIX-1187).

### Patch Changes

- Updated dependencies [67b4157]
- Updated dependencies [527c5ca]
- Updated dependencies [4e562d0]
- Updated dependencies [afcac3d]
- Updated dependencies [3cbc411]
- Updated dependencies [b3e6e22]
- Updated dependencies [ce85e80]
- Updated dependencies [d7208f7]
- Updated dependencies [1b94521]
- Updated dependencies [5fa52aa]
- Updated dependencies [2c4b0f5]
- Updated dependencies [4054c64]
- Updated dependencies [fda9b15]
  - @flow-state-dev/core@0.1.0

## Pre-1.0 history

The memory system previously lived in `@thought-fabric/core/memory` and was
extracted to this dedicated package on 2026-05-15 (FIX-588). Entries below
include work that landed before the extraction — the rationale and shape carry
over even though the import path changed. Captured from the project's
pre-Changesets development log (root `changelog.md`, deleted on FIX-653).
Entries are listed newest-first.

### 2026-05-19 — Memory: confidence decay + episodic TTL hygiene (FIX-411)

New `hygiene:` slot on `memory.system()` enables time-based confidence decay on semantic facts and durability-based TTL on episodic episodes. Defaults to on; pass `hygiene: false` to revert. `mem.recall()` ranking and the recall tool's intrinsic semantic score now use `effectiveConfidence` instead of raw `fact.confidence`. New `mem.janitor` block factory and `effectiveConfidence(fact, now, halfLife)` helper. Persistent episodes past `persistentTurns` or `persistentDays` are evicted; permanent episodes are never deleted and pick up `stale: true` after `permanentStaleDays` of silence. Fix: `addFact` now populates `lastReinforced` on creation.

### 2026-05-15 — Memory system extracted into `@flow-state-dev/memory` (FIX-588)

New dedicated package. Apps that needed Thought Fabric only for memory can drop the `@thought-fabric/core` dependency entirely. Memory is a separate install — it is not bundled with `@flow-state-dev/core`. New minimum read-side contract `MemoryProvider` (with `MemoryContextSections`, `RankedMemoryItem`). `MemorySystem` declares it implements `MemoryProvider` and exposes `formatContext` as an alias of `contextFormatter`. Block names no longer carry the `tf.` prefix — the recall tool is now `memory/recall`; `memory/observe`, `memory/consolidate/*`, `memory/prune/*`, `memory/digest/*` similarly renamed.
