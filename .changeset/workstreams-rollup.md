---
"@flow-state-dev/workstreams": minor
---

Roll up many workstreams at once, and see which went quiet (FIX-3343).

- **`rollupWorkstreams(entries, { now?, quietAfterMs? })`** takes progress entries you already read (one prefix read, or the browser's resource route) and returns how many are open, done and ended, how many wait on a person, how many open ones sit at each milestone, and the open ones with no update for `quietAfterMs` (default `QUIET_AFTER_MS`, seven days), oldest first. A done or ended workstream is never quiet. It reads no store, so it gives the same answer on the server and in a browser.
- **The root also carries** its types: `RollupEntry` (the entry fields the rollup reads), `RollupOptions` and `WorkstreamRollup`.
- **The progress entry now carries `updatedAt`**, an ISO timestamp set each time the workstream's entry changes; a turn that changes nothing, such as a repeat open, leaves it as it was.

Docs: apps/docs/docs/build/workstreams.md, packages/workstreams/README.md
