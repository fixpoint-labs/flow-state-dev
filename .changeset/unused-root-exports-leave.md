---
"@flow-state-dev/core": minor
"@flow-state-dev/client": minor
"@flow-state-dev/engine": minor
"@flow-state-dev/react": minor
"@flow-state-dev/orchestration": minor
"@flow-state-dev/claude-code": minor
---

45 names nothing outside the framework used leave six package roots, with no alias (FIX-2915). Importing one from the root no longer compiles.

Import these from another entry:

- `@flow-state-dev/core/types`: `BlockDispatchType`, `ConcurrencyPolicyName`, `DISPATCH_TYPES`, `DispatchOutcome`, `DispatchSpec`, `DispatchType`, `HistoryTurn`, `KeyedTaskSessionPolicy`, `SessionTarget`, `SuspendForUserKind`, `TaskDispatchInput`, `ViewChange`, `ViewHearing`, `ViewRunContext`, `VoiceErrorOptions`, `bindTaskDispatcher`, `isDefinedResourceCollection`, `markDispatcher`, `resolveTaskFlowKind`, `resolveTaskState`, `taskBindingOf`, `taskSessionKeyFor`, `validateConcurrencyConfig`.
- `@flow-state-dev/core/items`: `collapseToCanonicalLog`.
- `@flow-state-dev/core/helpers`: `mapLimit`.
- `@flow-state-dev/core/models`: `IntentDefaults`.

These have no public home:

- `core`: `EntryCoordinate`, `EntryMaps`, `firstInProcess`, `resolveEntry`.
- `client`: `COLLECTION_READ_MAX_PAGES`, `sessionQueryFor`. `readEveryCollectionPage` still stops at its page limit and throws `CollectionReadStoppedError`.
- `engine`: `decodePathSegments`.
- `react`: `resolveSuspension`, `ResolveSuspensionArgs`. Use `useSuspensions`.
- `orchestration`: `skillActivationSourceSchema`, `matchedSkillSchema`.
- `claude-code`: `CLAUDE_CODE_AGENT_RUNS_KEY`, `CLAUDE_CODE_SESSION_ID_KEY`, `claudeCodeFileOpStateSchema`, `claudeCodeSessionStateSchema`, `claudeCodeWorkRecorderResources`, `claudeCodeWorkspaceOutcomeStateSchema`, `claudeCodeWorkspaceResources`, `createClaudeCodeSessionProvider`. `claudeCodeAgent` still declares and fills the same records.
