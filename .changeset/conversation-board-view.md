---
"@flow-state-dev/workforce": minor
"@flow-state-dev/shift-manager": patch
---

One conversation's board as a user view (FIX-2946).

- **Workforce**: the roster flow serves `conversationBoard`, one conversation's board at user scope: `useView(conversationBoardViewRef, { sessionId })`, from `@flow-state-dev/workforce/browser` (type `ConversationBoardView`). It answers the rows that board's `listTasks` lists, read across the user's sessions and narrowed to that conversation in the store's query, so a screen needs neither a session of the conversation's nor the flow it runs on, and it hears a row written from any session, one made after it opened included. A conversation the caller can't reach answers an empty board.
- **Shift Manager**: a conversation's TASKS panel, the task cards in its feed and a task's screen read that view, not the board's view on the conversation's own session. A task's screen no longer reads the conversation's flow before it reads its row.

Docs: apps/docs/docs/concepts/tasks-and-boards.md and packages/workforce/README.md (a screen of one conversation reads its board with `conversationBoardViewRef`, at user scope; the board's session view stays for a screen that runs on that session).
