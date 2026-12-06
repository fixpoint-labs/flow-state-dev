---
"@flow-state-dev/orchestration": patch
"@flow-state-dev/codex": patch
"@flow-state-dev/cursor": patch
---

Records stored in an older shape are abandoned rather than read the old way (FIX-3099).

- **`parseNotice` reads a notice's line only from its item's metadata.** A message item with no metadata is no notice, even in a notice's exact words; lines are no longer parsed from their text.
- **A steer is given back only to the request its take recorded (`takenFor`).** A steer with no `takenFor` is no request's, whatever its `takenIn` label says.
- **`committedLeaseSpan` reads `leaseDurationMs` alone.** A claimed row with no stored duration reports no committed span (`undefined`), so lease renewal stays inert on it and a takeover of it is refused; the span is no longer re-derived from `leaseUntil - updatedAt`.
- **A board's pass no longer stamps a due time on an owed-notice marker stored without one.** Such a marker is past due at once and ends as too old.
- **`createTask` no longer answers a replay of a call from an older build from the row it finds.** A replayed call with no recorded decision about a missing assignee is refused `assignee_required` like a new one, and a picked follow-up id whose row names no call (`filedByCall`) is refused as taken.
- **`codexAgentHandleSchema` and `cursorAgentHandleSchema` require their own two fields.** A handle without `codexUsage` / `cursorUsage` and `failureMessage` is refused, naming them; they are no longer filled in as `null`.
