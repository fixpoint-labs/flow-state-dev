---
"@flow-state-dev/core": minor
---

`SuspensionRecord.allow` is required (FIX-3099). A suspension record no longer reads a missing `allow` as `["approve", "reject"]`. Code that builds a `SuspensionRecord` itself (a custom store, a test fixture) must now pass `allow`, e.g. `allow: ["approve", "reject"]` for an approval or `allow: ["submit"]` for an input. `ctx.suspend` still fills it from the reason when you leave it out. A record stored without `allow` by an older version is never read as an approval: the resume routes refuse it and its expiry is not continued.
