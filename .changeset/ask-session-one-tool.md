---
"@flow-state-dev/workforce": minor
"@flow-state-dev/orchestration": patch
"@flow-state-dev/teammates": patch
---

A worker puts a quick question to a teammate with `askSession` and waits for the answer in the same turn (FIX-3300). The epic's story is now whole: a worker tells a teammate what it should know, files a task for anything a teammate can do, and asks, the user with `askUser` or a teammate with `askSession`, only when it must wait for the answer.

- **`askSession({ to, prompt, into?, deadline? })`**, offered beside `tell` on a worker's turns where the host can hold a wait (durable execution, a store that keeps wakes, and a sweeper that resumes waits at their deadline). The question goes on the message board the two workers share; `into` names a session on another board (a workgroup's), checked on that session's own record, and must be `to`'s. The recipient answers in its own session on the board, in a turn that has no tool to file a task, delegate or ask anyone; that turn's final text is the answer, and it comes back as the tool's result, `{ status: "answered", sent, answer }`. Neither worker's own conversation gains the exchange, and the Inbox never lists it: the turn waits on the wait gate, never on a stop for the user.
- It always has a time limit: `deadline` in milliseconds, else the host's wait default. At it the call answers `{ status: "no_answer", sent }`, and a later answer stays on the board.
- Refused by name before anything is sent: from a turn on a message board (`answering_turn`), so no chain or cycle of waits forms; a second wait in the same turn, `askUser` or `askSession` (`one_wait_per_turn`); an `into` on no board (`not_on_a_board`) or another worker's (`not_that_worker`).
- `askSession`'s calls draw as sent lines (`workforce:sent`) whose `wait` says how they stand, as a waited message's did. `SESSION_QUESTION_TOOL` (`"askSession"`) is on Workforce's browser entry for an app that draws calls by name.
- **Teammates'** lead worker, the one the user talks to, puts a question to a teammate with `askSession` when the user asks for one; every other fact, lookup or draft stays a task.

Docs: the workers and messages pages gain `askSession` beside `tell` (the pair's board, `into`, the answering turn's limits, the time limit and `no_answer`, the refusals); the task-board page's one-wait-per-turn rule covers both tools; the glossary's *Ask* entry names both tools; the shared story ("tell, task, ask") goes on the workers overview.
