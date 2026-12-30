---
"@flow-state-dev/workstation": minor
"@flow-state-dev/workforce": patch
---

Workstation asks your own key first, then OpenRouter, then Vercel, and moves to the next one for the same model when an account is out of budget; Settings holds the order and the backup models, and a reply says when another account answered (FIX-3430). Helper calls run on a small model from the first account in that order. Workforce's `hire` checks take the app's `routeOrder`.
