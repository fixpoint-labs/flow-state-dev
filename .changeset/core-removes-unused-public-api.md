---
"@flow-state-dev/core": minor
---

Removes unused public API from `@flow-state-dev/core` and gives the user requirement one spelling (FIX-3099).

- **A top-level `requireUser` is refused.** Set `authentication: { requireUser }` instead. On `defineFlow(...)` or on an instance's options the field is typed `never`, and building the flow throws an error naming the replacement. `requireUser` still defaults to `true`, so a flow that set `requireUser: true` can drop the line. The resolved `flow.requireUser` on a definition or instance is unchanged.
- **`createInMemoryToolCacheStore` is no longer exported from the root**, and `ToolCacheStore` loses `delete`, `invalidate` and `size`. A task board builds and binds the store for its run; nothing else used it. The `ToolCacheStore` and `ToolCacheEntry` types stay.
- **`composeSideChainSignal` is no longer exported from the root.** Only the sequencer kernel calls it; no replacement.
- **`createTiktokenCounter` is removed.** Nothing called it. Pass your own `TokenCounter` as `tokenCounter`, or use `estimateTokenCounter`.
- **The types `ScopeResourceConfig`, `TargetRef`, `MessageViews` and `FlowToolContext` are removed.** Nothing read them. For `TargetRef`, use `StateRef`; for `ScopeResourceConfig`, use `ResourceConfig | ResourceCollectionConfig`.
- **`BlockTraceItem.toolCall` is removed** with `@flow-state-dev/contracts`; read a call from its `tool_output` item.

Docs: these published pages need a release docs-fix. Many examples set a top-level `requireUser: true` (`build/your-first-flow`, `build/research-team`, `build/write-a-pattern`, `build/send-files-with-a-message`, `build/find-by-facets`, `build/search-a-collection`, `concepts/testing`, `catalog/patterns/plan-and-execute`, `catalog/patterns/parallel-tasks`, `catalog/patterns/event-actors`), and `reference/flows` and `reference/authentication` describe the top-level field. `reference/tools` was already stale: it names `createToolCacheCapability`, `bindToolCacheStore` and `createInMemoryToolCacheStore(options?)` as ways to get a store; only a task board provides one. `reference/task-board` and `reference/task-collections` also describe `toolCache` options the board does not take (it is a boolean).
