---
"@flow-state-dev/workforce": patch
---

With `operatorGitHub({ agentToken })`, `reviewReplies` now posts each reply with the agents' token, so the reply comes from the agents' account and the pull-request follow drops its echo as the subscriber's own action (FIX-3006). Before this, replies posted as the operator, were heard back as the operator's comments, and could start another run. Every check before a post (reading the pull request's comments, asking whether a reviewer can push) still uses the operator's token. Without `agentToken`, replies post as the operator, as before.

Docs: packages/workforce/README.md and apps/docs/docs/build/webhooks/github-reviews.md (whose account a review reply comes from when the agents have their own) · apps/docs/docs/catalog/starters/teammates.md (the agents' account posts the replies too)
