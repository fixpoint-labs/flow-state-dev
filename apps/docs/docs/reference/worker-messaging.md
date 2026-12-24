---
title: Worker messaging
type: reference
description: "The tell and askSession tools, message boards, a message's log row and four delivery states, every refusal, and the limits on a chain of messages between workers."
---

import Figure from "@site/src/components/Figure";
import States from "./figures/worker-messaging-states.svg";

# Worker messaging

A message is a line of text one worker sends another worker on the same user's roster, the workers that user has. There are two ways to send one. `tell` passes on news: it wakes the recipient, wants no reply and files no task. `askSession` puts a question and waits for the answer in the same turn. Work you want done is a task, not a message.

Every message is written to a log before anyone hears it. A sender can see whether a message landed or was given up on, and an app can draw an exchange from the log alone. This page is the lookup for the two tools, the log and the limits. [Messaging between workers](../catalog/workforce/messaging.md) shows how to use them.

## The `tell` tool

```json
{ "to": "teammates.writer", "text": "The launch date moved to May 14." }
```

The tool answers with the message's id once it is written to the log.

```json
{ "sent": "msg_3f1c0a9e2b7d4c6a8e10" }
```

That means the message is on its way, not that it has landed. A refused send answers `{ ok: false, error }`, where `error` starts with a code from [When a message is refused](#when-a-message-is-refused), then text written for the model.

| Input | Type | Rule |
|---|---|---|
| `to` | string, `{ task: string }` or `{ session: string }` | A worker's id, the session that works a task, or one of the user's conversations. Each must be non-empty. |
| `text` | string | At most 8,000 characters, with at least one that is not a space. |
| `inReplyTo` | string, optional | The id of an earlier message this one answers. |

- `replyRequested`, `wait` and `deadline` are refused with `tell_wants_no_reply`. `from`, `sender` and `fromSession` are refused with `sender_is_the_server`: the server writes the sender from the sending turn. Any other key, blank text and text over 8,000 characters fail input validation, so the model sees an input error with no code.
- The tool is on every turn of a session that runs a worker, whatever the worker's `tools:` line says, except a turn that is answering an `askSession` question. Its description lists up to 25 workers it can tell, each by id with its description cut to 160 characters. The sender, and workers that hear messages only in their tasks' sessions, are not listed.
- The name is exported as `TELL_TOOL` from `@flow-state-dev/workforce/browser` only.

## The `askSession` tool

```json
{ "to": "teammates.researcher", "prompt": "Which date did the launch plan settle on?" }
```

| Input | Type | Rule |
|---|---|---|
| `to` | string | A worker's id. |
| `prompt` | string | At most 8,000 characters, not blank. |
| `into` | string, optional | The id of a session on a message board that `to` works in, when the sender was given one. Omitted, the question goes on the board the two share. |
| `deadline` | positive integer, optional | How long to wait, in milliseconds. Omitted, the host's default. |

The call returns in the sender's turn:

| Result | When |
|---|---|
| `{ "status": "answered", "sent": "<id>", "answer": "<text>" }` | The answer came in time. It is the tool's result and does not land in the sender's conversation as a message. |
| `{ "status": "no_answer", "sent": "<id>" }` | The deadline passed, the answering turn failed or ended with no text, or a message limit refused the answer. |
| `{ "ok": false, "error": "<code>: <text>" }` | The question was refused, or its message could not be delivered (`not_delivered`). |

The recipient answers by writing: the final text of the turn that hears the question is the answer. A `no_answer` stops nothing, and an answer written later stays on the board and wakes no one.

The tool is offered beside `tell` when the sender has at least one worker it can message and the host can hold a wait, and not on a turn on the board a pair of workers shares. A host can hold a wait when it is a process that serves the routes, such as `fsdev dev`, `fsdev serve` or a self-hosted server, on a store that persists. See [Pause, resume and replay](./durable-execution.md). Its name is exported as `SESSION_QUESTION_TOOL` from `@flow-state-dev/workforce/browser` only.

## Message boards

A message sent to a worker by id goes on the board the two workers share, which is created the first time one writes to the other. It lands in the recipient's own session on that board, which is separate from both workers' conversations with the user. Both sides read what each has said there.

| Sent to | Where it lands |
|---|---|
| A worker's id | The recipient's session on the board the two share, including from a conversation. When the sending turn is on a workgroup's board session and the recipient is in that workgroup (opened with `openWorkgroup`), the workgroup's board. A `tell` to the worker that filed the sender's current work goes to the filer's session; an `askSession` does not. |
| An answer to a board message | That board. |
| `{ task }`, a `{ session }` that is on no board, a task session's message to its filer | That session. |
| A `{ session }` on a board | That board, and only from a worker on it (`not_a_member`). |

A turn on a board:

- reads the board's latest messages, `messages.boardWindow` of them (20 by default): its own as its earlier replies, the others as `From <worker>:` lines. The message that woke it is its input.
- writes its final text on the board as its answer. That wakes no one. To wake the other worker, it calls `tell` with `to` and `inReplyTo`.
- keeps its tool calls in its own session.
- keeps the worker's mixins and `tell`, and has no `askUser` or delegate tools.
- on a pair's board, has no task tools or `askSession`.
- on a workgroup's board, is offered `askSession` (where the host can hold a wait) and the task tools.

A turn answering an `askSession` question has no `tell`, `askSession` or task tools on either board.

`messages.resolveSession(ctx, session)` turns your app's own name for a session into a session id before a `{ session }` send is checked. Its type is `SessionResolver`. The default uses the string as given, and an unknown one is refused with `no_session`.

Board sessions are left out of a user's conversations with a worker and of the worker sessions view, and a session create that names `messageBoardId` is refused.

## Message fields

Each message is one row in a log. The row's shape is exported as `workerMessageResourceStateSchema` and the type `WorkerMessageResourceState`, from `@flow-state-dev/workforce` and from `@flow-state-dev/workforce/browser`.

### Who and what

| Field | Type | Holds |
|---|---|---|
| `id` | string | `msg_` and 20 hex characters. An answer a board turn wrote is `<id of the message it answers>_answer`. A task's midway question is `q:<task id>:<question id>`. |
| `from` | string | The sending worker's id, or `service:<provider>` for a service's event. |
| `to` | string | The recipient worker's id. |
| `addressedBy` | `"task"` or `"session"`, optional | How the sender addressed it. Absent when addressed by worker id. |
| `toTask` | string, optional | The task, when `addressedBy` is `"task"`. |
| `forward` | `{ as: "addressed" or "inferred", url }`, optional | A service event that no other subscription matched, forwarded to a coordinator's catch-all subscription for unmatched events. `as` is `addressed` when the event asks the app's agent and `inferred` when nobody asked; `url` is the event's link. Set by the server only. |
| `closes` | `{ event, key, outcome? }`, optional | A service event that closes something a subscription watched. Set by the server only. |

### The exchange

| Field | Type | Holds |
|---|---|---|
| `text` | string | The message, up to 8,000 characters. |
| `messageBoardId` | string, optional | The board the message is on. Absent off any board. |
| `boardOnly` | `true`, optional | A board turn's answer: it is on the board and was dispatched to no session. |
| `exchange` | string | The id of the first message of this exchange. |
| `inReplyTo` | string, optional | The message this one answers. |
| `hop` | integer, at least 1 | Its place among the worker messages since the user's last line, across the whole exchange. |
| `chain` | string, optional | The id of the user's turn the exchange descends from. |

### Sessions and times

| Field | Type | Holds |
|---|---|---|
| `fromSession`, `fromFlow` | string | The session and flow the sending turn ran in. |
| `toSession`, `toFlow` | string | Where the message is delivered. |
| `toState` | `Record<string, string>`, optional | The state a session is opened with when the message creates it. |
| `at` | epoch ms | When it was sent. |
| `toldAt` | epoch ms, optional | When the sending session was told the message was refused or could not be delivered. |

### Delivery

| Field | Type | Holds |
|---|---|---|
| `status` | `unconfirmed`, `delivered`, `refused`, `undeliverable` | See [Delivery states](#delivery-states). |
| `reason` | string, optional | Why it was refused or undeliverable, or why the last send failed. |
| `takenBy` | string, optional | The id of the recipient's request that has picked the message up to deliver it. |
| `queuedBehind` | `"user"`, optional | The message is taken but waits because the user holds the recipient's conversation. Cleared when it lands. |
| `deliveredAs`, `deliveredAt` | string, epoch ms | The request it landed in, and when. |
| `resent` | `{ n, at }`, optional | How often the sending session sent it again, and when last. |

### Questions

These are set only on an `askSession` question.

| Field | Type | Holds |
|---|---|---|
| `deadlineAt` | epoch ms, optional | When the waiting sender stops waiting. |
| `waitEndedAt` | epoch ms, optional | When it stopped waiting with no answer. |
| `waitGate` | `{ gateId, requestId }`, optional | Set while the sender waits. Not for app use. |
| `answeredBy` | string, optional | The id of the message that answered this one. Set once. |

### Who owns and sees what is stored

| Stored part | Owner | Who can see it | Where | How many |
|---|---|---|---|---|
| Message row | The server, written from the sending turn | The user the sender acts for, through a client read of their own rows. Another user's rows are not visible. | User scope, shared across flows, at `workforce/messages/*`, accessor `workforceMessages` | One per message, midway questions, service events and board answers included. A row stays after it is `delivered`. |
| Message board | The server | Not readable by a client | User scope, at `workforce/message-boards/*` | One per pair of workers that have messaged, and one per workgroup |
| Chain row | The server | Not readable by a client | User scope, at `workforce/message-chains/*`, accessor `workforceMessageChains` | One per user turn whose exchange sent a message. It lists the ids of the messages sent, in order. |
| The two items a landed message adds | The server, in the recipient's session | See [What the recipient gets](#what-the-recipient-gets) | The recipient's session | Two per landed message |
| The send's own line, `workforce:sent` | The server, in the sender's turn | The client only | The sender's session | One per `tell` or `askSession` call, refused calls included |

`isOpenMessage(row)` is true while `status` is `unconfirmed`, and while a question has no answer (`deadlineAt` set and no `answeredBy`) and is neither refused nor undeliverable.

## Delivery states

`status` has four values. A send writes the row `unconfirmed`, and the row stays there until the recipient lands it or the message is given up on.

| `status` | Meaning | Final |
|---|---|---|
| `unconfirmed` | Written to the log, not yet landed. A message that is taken but not yet delivered stays `unconfirmed`. | No |
| `delivered` | It landed in the recipient's session. | Yes |
| `refused` | It cannot be delivered. `reason` says why. | Yes |
| `undeliverable` | Nobody had taken it by the host's age limit, `maxDebtAgeMs`, 24 hours by default. | Yes |

<Figure svg={States} caption="A message's states" description={"On the left, one tall box for unconfirmed, highlighted: a message that has been sent and has not yet landed, resent until it lands. Three arrows run right to three boxes. The arrow labelled lands goes to delivered, the one labelled refused goes to refused, and the one labelled too old goes to undeliverable. Notes say that the recipient's turn takes the message, stores both items, then marks it delivered; that a busy host is waited out and the send made again while any other refusal is final; that a message nobody has taken by the host's age limit is undeliverable; and that the three right-hand states are final, while queuedBehind and resent are marks on the row and not states."} />

`status` does not change again once it is `delivered`, `refused` or `undeliverable`. Other fields can be written after that: `toldAt` when the sender is told, `answeredBy` when an answer is claimed, and `waitEndedAt` when a wait ends.

### Sending again until it lands

While a row is `unconfirmed`, the sending session sends it again. The first resend is due 2 seconds after the send, and the gaps after that double, up to 5 minutes. Resends stop when the message is `delivered`, `refused` or past the age limit. A message that has been taken never becomes `undeliverable` for its age. If it is past the age and its recipient is gone, a recheck or a final refusal on a resend ends it `refused`.

| The recipient's host answers | Result |
|---|---|
| The flow is busy under a `reject` [concurrency policy](./concurrency.md), the host is not set up to start a flow from a message, the flow is not registered on this host, or starting it throws | Waited out. The message is sent again, and `reason` records why. |
| The flow has no `onMessageReceived` action at all, the session is missing or cannot be addressed, creating the session was refused, or any other refusal | Final. The row is `refused` with `reason` `<refusal>: <detail>`. |

- Each resend checks the recipient again, without spending budget. A worker fired after the send ends the row `refused` with `no_worker` or `worker_unavailable`. A task worked in another session by then ends it with `task_moved`.
- A message is heard once, however many times it is sent again.
- A message that cannot land after the tool answered `{ sent }` gives the sending session one line, `Your message <id> to <to> wasn't delivered: <reason>.` Its next turn reads the line from history and no turn starts for it. The line is shown to the client and the model, and it is written once.

### When a message is heard

A message never interrupts a turn in progress, and none is dropped.

- A recipient in the middle of a turn hears the message after that turn ends.
- While the user holds the recipient's conversation, the message waits with `queuedBehind: "user"` and lands when nothing holds it. A conversation is held while one of its requests waits on the user's approval or answer, until that request ends. In a task's session it is held while the task has an open [hold](./task-collections.md#holds): a question or approval waiting on the user.
- A task waiting on something outside the board, such as a coding task waiting on its pull request, is not held for the message. The message lands at once and its text is taken as the outcome of that wait. The task's worker reads it when the task next runs, and the message starts no turn of its own.
- On a host that cannot hold a wait, a message is not queued. It lands as soon as it is taken.

### What the recipient gets

A landed message adds two items to the recipient's session.

| Item | Visible to | Content |
|---|---|---|
| A message item, role `user`, `agentName` the sender | The model | `From <sender>: <text>`. |
| A `data` item with `dataType` `"workforce:received"`, `agentName` the sender | The client | A `ReceivedMessageValue`, below. |

| `ReceivedMessageValue` field | Holds |
|---|---|
| `id`, `from`, `text` | The message's id, sender and text. |
| `budget` | How many more messages the exchange can send after this one. It is read when the message is heard, so a message that waited shows what is left then. |
| `inReplyTo` | The message this one answers. Present only for an answer. |

`RECEIVED_MESSAGE_DATA_TYPE` is `"workforce:received"`. The turn's input is `MessageReceived`, exported from `@flow-state-dev/workforce`. It carries `id`, `from`, `text`, `budget` and `inReplyTo`, plus `board` when the message is on a board and `waits: true` when the sender is waiting on the answer.

## When a message is refused

A refused send answers `{ ok: false, error }`, where `error` is `<code>: <text for the model>`. It spends no budget. It writes no log row, except `not_delivered`, which records a `refused` one.

### The call

| Code | Raised when |
|---|---|
| `tell_wants_no_reply` | `tell` was passed `replyRequested`, `wait` or `deadline`. |
| `sender_is_the_server` | `tell` was passed `from`, `sender` or `fromSession`. |
| `empty_message`, `message_too_long` | Blank text, or text over 8,000 characters. A tool call fails input validation first, so only server code sees these. |

### The sender and the recipient worker

| Code | Raised when |
|---|---|
| `not_a_worker` | The sending session runs no worker. |
| `not_yourself` | `to` is the sending worker, or the target session is the one the message is sent from. An answer sent from another of the worker's own conversations is allowed. |
| `no_worker` | No worker with that id is on the sender's user's roster. An unknown id and another user's worker answer with the same text: `no worker "<to>" on your roster.` For `{ task }` or `{ session }`, the worker that runs the session has been fired. |
| `worker_unavailable` | The worker is on the roster but cannot run: its saved row cannot be read, or it moved to another flow since the session opened. The error says why. |
| `task_sessions_only` | The recipient's flow hears messages only in its tasks' sessions, and the send is by worker id. Does not apply to an answer. File the worker a task instead. A finished task's session can be messaged with `to: { task }`, and answers by resuming its coding session. |

### A task, a conversation or a board

| Code | Raised when |
|---|---|
| `no_task_session` | `{ task }` names no task of the user's that has a session: an unknown id, a task that has not started, an id held in more than one conversation, or another user's task. One text covers all. |
| `no_session` | `{ session }` names no conversation of the user's: it does not exist, or belongs to another user, organization or tenant. Also answered when the host cannot read sessions. |
| `not_a_conversation` | `{ session }` names a session that works a task, a delegate's session, or a session of a worker that hears only in task sessions. |
| `task_running` | `{ task }` names a task of a worker that hears only in task sessions, and the task or one of its follow-ups has not ended. Once all have ended, sending the same message again succeeds. |
| `no_board` | The session names a message board that cannot be read. |
| `not_a_member` | The sender is not on the board the target session is on. |

### Answers and delivery

| Code | Raised when |
|---|---|
| `no_such_message` | `inReplyTo` names no message the `to` worker sent this worker, or `inReplyTo` is given with `{ task }` or `{ session }`. |
| `not_delivered` | The recipient's host refused the first delivery for good. Text: `the message to "<to>" was refused (<refusal>: <detail>).` Also the answer to a repeat of a send whose row ended `refused` or `undeliverable`. |

### Limits

| Code | Raised when |
|---|---|
| `budget` | The chain has reached `messages.budget`. |
| `paused` | The loop check found the chain was making no progress. |
| `per_request_limit` | The request has already sent `messages.perTurn` messages. |

### `askSession` only

`askSession` answers the sender and recipient codes above, and these.

| Code | Raised when |
|---|---|
| `answering_turn` | The turn is itself answering another worker's message. |
| `not_on_a_board` | `into` names a session on no message board. |
| `not_that_worker` | `into` names another worker's session. |
| `one_wait_per_turn` | The turn already waits on an answer from `askSession` or `askUser`. |
| `no_reply` | The recipient's flow takes messages but runs nothing on them. |
| `wait_unavailable` | The host cannot hold a wait. |
| `wait_deadline_out_of_range` | `deadline` is outside the host's bounds. It is never clamped. |
| `wait_too_deep` | The wait would be the sixth in its chain. |
| `wait_already_pending` | This model step already waits on something. |

### Wait deadlines

| Limit | Value |
|---|---|
| Default deadline | 5 minutes (300,000 ms) |
| Shortest and longest deadline | 1 second (1,000 ms) and 24 hours (86,400,000 ms) |
| Waits held by one turn across `askSession` and `askUser` | 1 |
| Waits nested in one chain | 5 |

A host sets the default and the bounds with `waitDeadlines: { defaultMs?, minMs?, maxMs? }` on `createFlowState`. They must be finite and satisfy `0 < minMs <= defaultMs <= maxMs`, or the host throws at start.

## How many messages

Workers can message each other for a long stretch without a user. Two limits stop a loop. A **chain** is every message that descends from one line the user typed, across every worker.

**The loop check.** Each time a chain fills another window of 6 messages with no user in between, the next `tell` first asks a cheap model whether those 6 made progress. If they did not, the chain is paused: that send and every later one is refused with `paused` until the user writes. A check that fails lets the send through. The verdict and its reason are stored with the chain and logged as `[workforce] loop check`. A message that `publish` delivers for an event never runs the check, but a paused chain refuses it. `askSession` does not run it.

**The budget.** A chain stops at `messages.budget` messages whatever the check says.

A paused `tell` writes its `workforce:sent` line with `paused: "no_progress"` or `paused: "limit"`. The refusal text tells the model that the user sees a notice and not to repeat it.

| Option | Default | What it sets |
|---|---|---|
| `messages.budget` | 60 | The most messages in one chain. |
| `messages.perTurn` | 3 | The most messages one request sends. |
| `messages.boardWindow` | 20 | How many of a board's latest messages a turn on it reads. |
| `messages.check.model` | `"intent/utility"` | The model the loop check runs on. |
| `messages.resolveSession` | the string as given | How a `{ session }` name is read. |

Set them as `messages` on the workforce kit's config. The three numbers must be whole and at least 1, and `check.model` non-empty, or startup throws. `DEFAULT_MESSAGE_BUDGET` and `DEFAULT_MESSAGES_PER_TURN` are exported.

- A refused send spends nothing, from `perTurn` or from the budget.
- A server's own messages are exempt: a task's midway question to its filer and a service event take no place in the budget and are not refused when it is spent.
- Filing a task spends no budget. A task carries its filer's chain, so the messages its worker sends draw on it.

A fresh chain starts at:

- the user's next line in a conversation. Two sessions are the exception: a task's session while the task or any of its follow-ups is open, and a delegate session, the session a coordinator opens on a worker for one conversation (see [Coordinators](../catalog/workforce/coordinators.md)). A line there is input to the task or delegate and starts no chain;
- a user's line in a finished task's session, once the task and every follow-up have ended;
- the release of a task that was filed waiting for one. A hold the task asks for midway, such as a question for the user, carries its chain on;
- the first send of a request with no chain behind it, such as one your server code starts.

## Reading messages in an app

These come from `@flow-state-dev/workforce/browser`.

| Name | What it is |
|---|---|
| `workerMessagesResource` | The log's definition, for `useResource(workerMessagesResource, { all: true })`. |
| `workerMessageResourceStateSchema`, `WorkerMessageResourceState` | The row's schema and type. |
| `isOpenMessage(row)` | Whether a row is open, as defined under [Message fields](#message-fields). |
| `RECEIVED_MESSAGE_DATA_TYPE`, `ReceivedMessageValue` | The `workforce:received` item's type string and its data. |
| `SENT_MESSAGE_DATA_TYPE`, `SentMessageValue` | The `workforce:sent` line's type string and its data: `to`, `text`, `messageId?`, `inReplyTo?`, `wait?`, `refused?`, `paused?`. |

## Related

| Page | What is there |
|---|---|
| [Messaging between workers](../catalog/workforce/messaging.md) | Telling, filing a task and asking, with examples. |
| [Workforce](./workforce.md) | The roster and the kit options the messaging options sit in. |
| [Pause, resume and replay](./durable-execution.md) | Durable execution and wakes, which a wait needs. |
