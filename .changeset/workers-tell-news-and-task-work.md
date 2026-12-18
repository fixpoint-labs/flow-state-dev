---
"@flow-state-dev/workforce": minor
"@flow-state-dev/orchestration": patch
"@flow-state-dev/teammates": patch
"@flow-state-dev/shift-manager": patch
---

Workers have three verbs (FIX-3299): **tell** a teammate news, file a **task** for work a teammate can do, and **ask** a question that blocks: the user only what is theirs to answer, a teammate only a quick one.

- **`sendMessage` is now `tell`.** The model's tool is named `tell`. It takes `to`, `text` and `inReplyTo`; delivery, the message log, the `workforce:sent` and `workforce:received` lines and the loop check are unchanged. A tell wants no reply and nothing waits on it. `SEND_MESSAGE_TOOL` and `sendMessageInputSchema` leave the package root with no replacement there; `TELL_TOOL` is on the browser entry.
- **No reply request, no wait.** `replyRequested` and `wait` (with its `deadline`) are gone from the tool. A tell that passes either is refused by name, `tell_wants_no_reply`, and the refusal points at `createTask`: nothing is sent. The framework no longer sends an answer on a recipient's behalf when its turn ends, so a message log row has no `replyRequested` or `noAnswer`, and `MessageReceived` no longer carries `replyRequested`. A row's `deadlineAt` is set only for a sender that waits, which only `askSession` does.
- **The task tools say who does what.** `createTask`'s description says a delegate's work (a fact, a lookup, copy) is a task for them; `askUser` says to ask the user only what no teammate or tool can answer, naming `listDelegates`.
- **Teammates** files tasks: its lead worker files a fact or a lookup on researcher and copy on writer, tells only news, and asks the user with `askUser`, in their Inbox, only for what is theirs (a preference, a decision, a fact nobody on the team can reach). A message no longer shows a reply-requested chip.
- **Shift Manager's** Messages surface notes a waited message by its `deadlineAt`.

Docs: the Workforce messaging page and the worker messaging reference name `tell` and drop `replyRequested`, `wait`, the tell's "no answer" texts and its `reply_to_waiting` and `wait_unavailable` refusals (a tell never waits), adding `tell_wants_no_reply`; the page's "three ways to send" becomes tell, task and ask, and its figure of two ways to ask goes. The Teammates starter page says work is a task and a tell is news.
