---
"@flow-state-dev/core": patch
---

A provider's `retry-after` given as an HTTP date is now read as the time left until that date (FIX-3456), alongside the seconds and `retry-after-ms` forms. A fallback list waits that long before calling the model again, or moves on at once when it is longer than `maxDelayMs`. A date already past means no wait. Docs: reference/models.md (Fallback and retry).
