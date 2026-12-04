---
"@flow-state-dev/workforce": minor
---

Removes public options with no setter (FIX-PENDING).

- **GitHub agent handles are removed from the service flow.** `githubSubscriptionProvider`'s `appBotLogin`, the provider's `agentHandle`, and `githubServiceFlow`'s `agentHandles` are gone; nothing set them, so no event was ever marked `addressed` through them. `normalizeGitHubEvent(input, { agentHandles })` still takes handles when you call it directly (FIX-PENDING).
