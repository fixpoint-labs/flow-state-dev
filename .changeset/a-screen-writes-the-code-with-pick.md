---
"@flow-state-dev/workforce": patch
"@flow-state-dev/harness-manager": patch
---

A screen can write and read a conversation's *Code with* pick (FIX-2879).

- **`setSessionFields(sessionId, fields)` on the workforce client** (`createWorkforceClient`): writes the user's session fields on their own conversation, on the flow the session runs on, and resolves to what the server stored. A refusal rejects with the server's reason and writes nothing. A screen uses it to move a conversation's pick without sending a message.
- **`CODE_WITH_FIELD` and the `CodeWith` type from `@flow-state-dev/harness-manager/browser`**: the field's name and a pick's shape, for a page that sends the pick as a turn's `fields` or reads it off the session.
- **`scriptedHarness({ reportsAs })`**: the scripted coder's answer ends with the harness id given, and the model and access the run was handed, for a host that fills several ids with it.

Docs: packages/workforce/README.md (the client's `setSessionFields`), packages/harness-manager/README.md (`CODE_WITH_FIELD`, `CodeWith`, `scriptedHarness`'s `reportsAs`)
