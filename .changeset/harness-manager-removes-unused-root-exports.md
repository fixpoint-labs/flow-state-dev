---
"@flow-state-dev/harness-manager": minor
---

Removes unused root exports from `@flow-state-dev/harness-manager` (FIX-3099).

- **`repositoryIdentity` is no longer re-exported.** Import it from `@flow-state-dev/workspace`, which declares it.
- **Twenty helper functions are no longer exported from the root.** Nothing outside the package called them; the manager, the session flow and the coder still use them inside. No replacement: `describeTenant`, `withDeadline`, `progressNoteOf`, `commandChecksFailure`, `commandChecksSummary`, `harnessSessionTitle`, `harnessSessionAttachedTo`, `defaultIssueSpecPath`, `isTrackerIssue`, `readIssueSpecSection`, `grantMatches`, `heldToolCallOf`, `heldToolDecision`, `toolApprovalOutcome`, `toolApprovalStop`, `runOwnerOf`, `runTopicPrefix`, `readHarnessUsage`, `recordHarnessUsage`, and the marker reader readAskMarker.
- **`shellWord` leaves the root.** Import it from `@flow-state-dev/harness-manager/browser` or `@flow-state-dev/harness-manager/work-place`, which still export it.
- **`commandChecksPassed` is removed.** Nothing called it. Use `checkoutCommandPassed` from `@flow-state-dev/workspace` on each result: `results.every(checkoutCommandPassed)`.
