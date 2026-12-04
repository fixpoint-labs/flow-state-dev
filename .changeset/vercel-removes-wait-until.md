---
"@flow-state-dev/vercel": minor
---

- **`waitUntil` is removed from `VercelHandlerOptions`.** The handler never read it, so passing it kept nothing alive. Keep background work alive with `createFlowState({ onBackgroundWork })`, wired to Next's `after()` or Vercel's `waitUntil` (FIX-PENDING).
