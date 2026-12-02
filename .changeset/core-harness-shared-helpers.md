---
"@flow-state-dev/core": patch
---

`@flow-state-dev/core/harness` exports the pieces every coding-harness integration needs:
- a stop cause and an abort race (`harnessStopCause`, `harnessAbortRace`)
- a plan writer (`openHarnessPlanWriter`)
- a capability factory (`harnessAgentCapability`)
- access narrowing (`ownLevelAccess`)
- cost estimation (`estimateHarnessCost`)
- git-config env appending (`appendGitConfigEnv`)
- tool-item emit helpers (`harnessItemBase`, `openHarnessToolItem`, `settleHarnessToolItem`, `closeHarnessToolItems`, `emitHarnessError` and friends)

A harness integration can use these instead of keeping its own copies.
