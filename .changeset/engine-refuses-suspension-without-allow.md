---
"@flow-state-dev/engine": minor
---

A suspension stored without `allow` is refused, not read as `["approve", "reject"]` (FIX-3099). The resume and answer routes answer 409 for such a record, and its expiry is not continued. A store adapter or fixture that writes `SuspensionRecord`s must now pass `allow`, e.g. `allow: ["approve", "reject"]`; the store conformance suites' fixtures do.
