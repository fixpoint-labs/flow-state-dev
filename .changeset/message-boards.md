---
"@flow-state-dev/workforce": minor
---

Message boards (FIX-3318): two workers that tell each other things share one board, and each reads it from its own side.

- **A `tell` to a worker by id goes on the pair's message board**, created on first use. It lands in the recipient's own session on the board (a worker session whose readonly `messageBoardId` names it, at a derived id, opened by the message), never in either worker's long session.
- **`to: { main: id }` reaches a worker's main session**, its conversation with the user, on no board: for work the recipient must take up with the user ("plan this with the user"). It is checked against the roster as a worker by id is (`no_worker`, `worker_unavailable`, `task_sessions_only`), and takes no `inReplyTo`. A sent line's target can be `{ main }`, drawn as "<id>'s main session".
- An answer to a message on a board goes on that board. `to: { task }`, a `{ session }` on no board, and a task session's message to the worker that filed it land where they did. A `{ session }` that is on a board takes the message onto that board, from a worker on it only (`not_a_member` otherwise).
- **Its messages are the message log's rows.** Each row gains `messageBoardId`, and an answer posted only on the board is marked `boardOnly`. A turn on the board reads the board's latest messages; `hireWorkforce`'s `messages.boardWindow` sets how many, 20 by default.
- **A turn on the board reads the window from its side**: its own messages as the assistant's, everyone else's as the user's, named `From <worker>:`; the message it was woken by is its input. Its final text goes on the board as its answer, a row that wakes no one. The session keeps its tool calls to itself. The turn keeps its flow's `uses` and `tell` (a turn answering a question its sender waits on gets no `tell`), and gets no task tools, delegate tools, `askUser` or `askSession`. `MessageReceived` gains `board`, and `receivedMessagePrompt` says the reply goes on the board.
- **The sender is the server's.** `tell` refuses `from`, `sender` and `fromSession` by name (`sender_is_the_server`), and nothing is sent.
- **`WorkerSessionCriteria` gains `messageBoardId`.** A session on a board is one of its worker's sessions but not one of the user's conversations: `workerConversations` and the worker sessions view leave it out. A create naming `messageBoardId` is refused; only a message's dispatch opens one.

Docs: the Workforce messaging page says a tell between workers goes on their message board and how each reads it, and that `{ main: id }` reaches a worker's conversation with the user; adds `sender_is_the_server` and `not_a_member` to the refusals and `messages.boardWindow` to the limits; the glossary page adds *Message board*, *A session's message board* and *Board* (task board or message board, always qualified).
