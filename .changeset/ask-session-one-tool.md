---
"@flow-state-dev/workforce": minor
"@flow-state-dev/orchestration": patch
"@flow-state-dev/teammates": patch
---

A worker can put one quick question to a teammate with `askSession({ to, prompt, into?, deadline? })` and get the answer back as the tool's result in the same turn (FIX-3300). The question and its answer stay on the message board the two workers share, even when the recipient's flow picks another session for a `tell` (`messageSession`), so neither worker's conversation fills up and the Inbox never lists it. If no answer comes before the deadline, the result is `{ status: "no_answer" }`. The tool is offered only where the host can hold a wait, never on the turn that is answering a question, and a turn waits on one question at a time, whether it comes from `askUser` or `askSession`.

Docs: apps/docs/docs/reference/worker-messaging.md
