---
"@flow-state-dev/tools": patch
---

`search()` now honours `maxResults` and `topic` from its config (FIX-3099).

- **`SearchConfig.maxResults` and `SearchConfig.topic` are the tool's input defaults.** They were declared and never read: the tool always asked the provider for 5 results on the `general` topic unless the model said otherwise. They now default the tool's `maxResults` and `topic` inputs, so `search({ maxResults: 10, topic: "news" })` searches news for 10 results when the model leaves them out. A value the model passes still wins.
