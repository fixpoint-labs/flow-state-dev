---
"@flow-state-dev/workforce": patch
---

The `inbox` view lists what a standard worker asks the user on an app that writes no worker inventory (FIX-3421). It read the worker flows from the inventory and the user's own workers alone, so without an inventory a standard worker's question or approval in conversation was left out, and one that held a task said it couldn't be answered. The roster names each standard worker and its flow, so the view reads them there too.
