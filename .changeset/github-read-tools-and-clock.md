---
"@flow-state-dev/github": minor
"@flow-state-dev/workforce": minor
---

`operatorGitHub(…).readTools` adds read-only `readGitHub` and `readReviewConversations` on the operator's token (GET-only REST, fixed GraphQL query, redirect refusal, streamed size cap, 20s deadline). `@flow-state-dev/workforce` exports `currentTimeTool` for a worker that needs the clock to the second. FIX-3493