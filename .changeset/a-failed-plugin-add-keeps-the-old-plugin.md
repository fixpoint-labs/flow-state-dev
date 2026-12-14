---
"@flow-state-dev/app": patch
---

Adding a plugin that is already installed now replaces it in one step (FIX-3237). `addPlugin` stages the new files beside the scope's plugins, swaps them in, records the enable, and only then deletes the old copy. If copying, the swap or the enable fails, the plugin that was there stays installed and enabled, and nothing staged is left behind. Staging lives under the scope's `.flow-state/data/`, which the walk never reads as a plugin.
