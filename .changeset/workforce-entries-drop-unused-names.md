---
"@flow-state-dev/workforce": minor
---

Removes names from Workforce's entry points that nothing outside the package used (FIX-3099).

- **`@flow-state-dev/workforce/browser`:** `PROJECT_STATE_KEY`, `SET_WORK_PROJECT_ACTION`, `delegateAnswerMetadata`, `isDerivedWorkerSessionId`, `parseWorkstreamRef`, `routineFollowSchema`, `viewedRoutineSchema`, `workerInstructionsView`, `workstreamStorageKey` and `workstreamsAccessor`. Set a session's project with the workforce client's `setWorkProject` (read it by `WORK_PROJECT_STATE_KEY`), read a routine with `routinesOfView`, a worker's instructions with the client's `instructions`, and a workstream's address with `workstreamRef`.
- **The package root:** `finishedTaskSchema`, `delegateAnswerMetadata`, `workerDoorOf`, the `WorkerDoor` type, `referenceBody`, `describeShadowedReferences`, `WORKER_REFERENCES_KEY`, `placeOfReference`, `placeOfWorker`, `referenceReachableByWorker`, `workforceManifestSources` and `workerPackageSchema`. Their factories (`finishedTasksAnswerAgain`, `referencesFromDocs`, `clearShadowedReferences`, the workforce kit) apply them; there is no replacement to call.
- **`@flow-state-dev/workforce/codegen`:** `CODE_SLOTS`, `BLOCKS_SLOT`, `WORKER_BLOCK_SLOT_PATTERNS`, `PACKAGE_BLOCK_SLOT_PATTERNS`, `discoverWorkerBlocks`, `discoverPackageBlocks` and `GENERATED_FILE_NAME`. Use `discoverWorkforceCode` and `renderWorkforceCode`, which run them.
