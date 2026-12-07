---
"@flow-state-dev/workforce": patch
"@flow-state-dev/harness-manager": patch
---

A screen can write and read a conversation's *Code with* pick (FIX-2879).

- **`setSessionFields(sessionId, fields)` on the workforce client** (`createWorkforceClient`): writes the user's session fields on their own conversation, on the flow the session runs on, and resolves to what the server stored. It waits for a turn in flight, however long that turn runs, and leaves out a field a turn sent meanwhile wrote itself. A refusal rejects with the server's reason and writes nothing. A screen uses it to move a conversation's pick without sending a message.
- **A task filed through `filingConversationBoard()`'s handle carries its filer's server-written session fields**, as one a session board files does. A coding run's flow keeps no board of its own, so a task its run files this way now carries the run's settings (harness, model, plan), and coding work filed below that task runs on them, never on the conversation's pick: a plan run's delegated work stays a plan run.
- **`CODE_WITH_FIELD` and the `CodeWith` type from `@flow-state-dev/harness-manager/browser`**: the field's name and a pick's shape, for a page that sends the pick as a turn's `fields` or reads it off the session.
- **`scriptedHarness({ reportsAs })`**: the scripted coder's answer ends with the harness id given, and the model and access the run was handed, for a host that fills several ids with it.

Docs: packages/workforce/README.md (the client's `setSessionFields`), packages/harness-manager/README.md (`CODE_WITH_FIELD`, `CodeWith`, `scriptedHarness`'s `reportsAs`)
