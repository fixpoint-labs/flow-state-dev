# FIX-3318 · Decisions

[Spec](SPEC.md) · **Decisions**

Split out of FIX-3300 on the owner's question, 2026-12-17: "So are we building MessageBoards? I
didn't see a spec specific to that." D1 and the name are the owner's, from his review of #6619,
and are not reopened. D2 and D3 are engineering calls. D4 is the owner's, 2026-12-18 and 2026-12-19, after a
request to plan with him landed on a board he couldn't see.

## The tree

```mermaid
flowchart TD
  I["FIX-3318"] --> D1["D1 · one message board per pair, read from each side"]
  D1 -.->|"rejected"| X1["a session per asker and target · two half-duplex histories"]
  I --> D2["D2 · a board keeps members and a window · its messages are log rows"]
  D2 -.->|"rejected"| X2["a record holding the messages · a second copy that grows"]
  I --> D3["D3 · a session with both boards · no tool names either"]
  D3 -.->|"rejected"| X3["ctx.fns.messageBoard beside the task board · a write that takes a sender"]
  I --> D4["D4 · { session } plus an app's session resolver · Teammates' main:id"]
  D4 -.->|"rejected"| X4["userVisible and a picker · bloat; { main } · not foundational"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · One message board per pair, read from each side (owner)

| | |
|---|---|
| **Instead of** | The spec set's first form: a DM session per asking worker, target and user, keyed as one more worker-session criterion |
| **Because** | The owner, on #6619: keying it that way "creates two separate half-duplex sessions per pair: `A → B` lands in `(worker: B, askingWorker: A)`, while `B → A` lands in `(worker: A, askingWorker: B)`. Neither side sees the other direction's history, so it isn't a real shared DM and becomes throwaway work once Workgroups (FIX-3311) land." A session belongs to one worker, so a history both read lives outside both. "This gives true bidirectional DMs out of the box (one shared history per pair) and establishes the exact N-participant primitive Workgroups (FIX-3311) need" |
| **Locks in** | A pair's board has two members, its id from the sorted pair (`pair:<a>:<b>`), created on first use; a FIX-3311 workgroup's has N. A message to a worker by id goes on the pair's board; to a session whose state carries a `messageBoardId`, on that board. Each member has its own session on the board, keyed by `messageBoardId` on `WorkerSessionCriteria`. A turn there reads the board by perspective: its own messages as `assistant`, everyone else's as `user`, named. Each outward message, the answering turn's final text included, is a row on the board. The session keeps tool calls, reasoning and wait-gate state, private |

![D1 trade-off: one message board per pair, read from each side, chosen, beside a session per asker and target; decided by whether both directions share one history; the price is a second read path for a turn's history](figures/d1-message-board.svg)

It comes down to the two directions: a session per asker splits them; one record holds both.

**What would change my mind:** the history has to earn its keep. In plugin testing, read the
transcripts of the first twenty board turns: if none reads an earlier message, a turn reads none,
and the record stays only for workgroups.

<a name="d2"></a>
## D2 · A board keeps its members and a window; its messages are the message log's rows

| | |
|---|---|
| **Instead of** | A `messageBoards` record that holds the messages, as the spec set first wrote it |
| **Because** | The message log already is a user-scoped record of attributed messages: one row per message, written by the server only, its sender and sessions never tool input (`log-row.ts`). `tell` writes a row, and so will `askSession`'s question and its answer (FIX-3300). A record holding the messages copies every row and grows with each one, and FIX-2839's kit would make a third copy. A lookup by index is equality only (`resource-index.ts`), so the board keeps the ids a turn reads, newest last |
| **Locks in** | A board record holds its id, its members and the ids of its latest rows, a window the host sets (20 by default), appended with `updateState`, which the store fences by `expectedVersion`. Each row gains `messageBoardId`. A turn reads the window's rows, never the board. Older rows stay in the log, kept as the log keeps them today. A post from a non-member is refused by name |

![D2 trade-off: a board record with members and a window over the log's rows, chosen, beside a record holding the messages; decided by whether a message is stored once; the price is that a turn reads only the window](figures/d2-window-over-the-log.svg)

It comes down to copies: the log already holds each message once.

**What would change my mind:** transcripts where a board turn misses what a message before the
window said. Then a summary fold over the board is filed; the window stays the read.

<a name="d3"></a>
## D3 · A session with both boards: the task board on `ctx.fns`, the message board in state and history

| | |
|---|---|
| **Instead of** | A `ctx.fns.messageBoard` handle beside the task board's, with a read and a post |
| **Because** | The owner, 2026-12-17: "we will also have cases where SessionMessageBoard and SessionTaskBoard are both set for a session." A worker's session on a board is one: its flow has the task board FIX-3303 installs, and its state carries a `messageBoardId`. Nothing needs to reach the message board from code yet: the turn's history is the one read, and the flow builder wires it. A post method has to take a sender or derive one; `tell` and `askSession` already derive it on the server (`send-message.ts:171`, `:315`, `:518`) |
| **Locks in** | The task board at `ctx.fns.<name>`, its state at `tasks` (FIX-3303's exported name). The message board as the session's `messageBoardId`, read into the turn's history. No tool input names either: the task tools act on the session's task board; `tell` and `askSession` post by `to` and `into`. The glossary's "A session's task board" (FIX-3303) gets a sibling, "A session's message board". No public type for either; the task board's handle stays `TaskBoardAccessor` |

![D3 trade-off: the task board on ctx.fns and the message board in the session's state and history, chosen, beside a ctx.fns.messageBoard handle; decided by who can write a message; the price is no code read until FIX-3311 asks for one](figures/d3-both-boards.svg)

It comes down to the write: one that code can call is one that can be signed as someone else.

**What would change my mind:** FIX-3311 needs code to read a workgroup's board. Then a read-only
`ctx.fns` handle is added there, still with no post.

<a name="d4"></a>
## D4 · No new tell target: `{ session }` and an app's session resolver; Teammates resolves `main:<id>` (owner)

| | |
|---|---|
| **Instead of** | D1's landing alone, every tell by id on the pair's board; a `userVisible` option with a session picker on the recipient's flow; a `{ main: id }` target; a `worker` field beside `{ session }`; every tell back in the recipient's conversation with the user |
| **Because** | The owner, 2026-12-18: he asked the Plugin Builder to plan a new plugin, it told Plugin Manager by id, the exchange ran on their board, and Plugin Manager's conversation with him stayed empty. 2026-12-19 01:33Z: "main is not a foundational concept. I think we don't need any change to the original. We just need to indicate the main session by session id." 01:38Z: "I'm wondering if there is a way to designate a lookup/transform method, slot one in, so we could just say `session: "main"` and the lookup method would be able to figure out what ID to return, otherwise it just returns what was given." 01:39Z, offered a `worker` field or one string: "I think I like the alternative", the string. 01:42Z, on its shape: "`main:plugin-manager` is maybe cleaner in terms of the logic just being `if sessionId.indexOf("main:") === 0 then X else sessionId`" |
| **Locks in** | `tell`'s targets stay a worker id, `{ task }` and `{ session: string }`. `hireWorkforce`'s `messages.resolveSession(ctx, session)` (and the workforce kit's `messages`) turns what a `{ session }` names into an id; the default returns it as given. The result goes through `checkTargetSession` unchanged, so a name the resolver doesn't know is refused (`no_session`). A bare id still goes on the pair's board, and never asks the resolver. Teammates resolves `main:<worker id>` to that worker's conversation with the user (`deriveWorkerSessionId` with `{ worker }`, the address its page opens), returns anything else as given, and its team instructions say to tell `{ session: "main:<id>" }` when the user should be part of it |

It comes down to whose word "main" is: the app's. Workforce only lets an app name its sessions.

**What would change my mind:** transcripts where Teammates' workers send news to `main:<id>`,
filling user conversations with chatter. Then the team's instructions narrow it.

## Decided, not asked

- **The sender is the server's (BP-031).** A row's sender is a worker, stamped from the session's
  read-only worker id, in a session the server keys from `ctx.session.identity` (`userId`,
  `orgId`); `fromSession` is `ctx.session.identity.id`, as `send-message.ts` does today. A `user`
  sender (a person posting) and a `system` one (the runtime's note) are FIX-3311's and FIX-2839's,
  stamped the same way, from `ctx.session.identity.userId` and the runtime. A tool input naming
  `from`, `sender` or `fromSession` is **refused by name**, not ignored: the inputs are strict, as
  `sendMessage`'s is (`message-tool.ts`), and a silent drop hides a model trying to sign as another.
- **Named a message board** (owner, 2026-12-17): "Boards are resources. Boards track things. So the
  concept of Board doesn't need to be owned by tasks. It would mean though that we always say
  taskBoard or messageBoard not just board." Not `MessageChannel`, which collides with the DOM's
  global `MessageChannel`. Not *thread*, which the glossary guards and which already names a
  routine's `internal:<topic>` thread. Not *shared conversation*, which collides with a person's
  *worker conversation* (`workerConversations`).
- **Glossary, this PR:** coins *Message board* (a user-scoped record of attributed messages between
  workers, two members for a pair, N for a workgroup, read by each from its own side) and "A
  session's message board". Makes *Board* generic: two kinds, task board and message board, and a
  public name always qualifies it. FIX-3303 renames the bare-board names on `main` and adds the sweep.
- **Targets.** `to: { task }` keeps today's landing, the task's session; `to: { session }` with no
  `messageBoardId` keeps today's too, a session the person named. Only a worker id lands on a pair's
  board.
- **A turn a tell starts**, in the target's session on the board, gets `tell` and keeps its flow's
  `uses`, so memory's tools and capture (as the app composes them) can keep what it learned (owner);
  it gets no tool that files, delegates or asks.
- **A worker's session on a board** carries `messageBoardId`, listed in `CRITERIA_STATE_KEYS`, so
  the person's list (`workerConversations`) leaves it out.
- **FIX-2839** (Backlog, the message board kit) composes this record; a related link is on Linear.

## Considered and dropped

| Alternative | Why not |
|---|---|
| A DM session per asking worker and target | Two half-duplex histories per pair (owner, D1) |
| Messages in the board record | A second copy that grows (D2) |
| An index on `messageBoardId` and a read of every row | Equality lookups load the whole board (BP-033) |
| `SessionTaskBoard` and `SessionMessageBoard` types | A second name for `TaskBoardAccessor`, and a handle nobody reads yet (D3) |
| Ignoring a `from` in a tool's input | It hides the attempt; refused by name |

## Analysis

2026-12-17 · **Right approach; one reuse folded (D2).** Reuse: the message log, the criteria keys,
the `{ session }` target and the `history` function, all on `main`; the first form's message-holding
record was a second store of the log (reuse-review: extend the log). Prior art: Slack's
channel-and-message split; AutoGen's group chat, one transcript every agent reads. Necessity: the
landing `tell` and `askSession` need. Concerns: the window's size, met by D2's mind-change test.

## Changed in the build

What the build found that the spec didn't say, recorded so none of it is off-spec silently.

- **A task session's message to the worker that filed it still lands in the filing session.** "Only a
  worker id lands on a pair's board" read literally would move it too, but that message is about the
  task (a midway question is one), and the filing session is where the task was asked for, as
  `to: { task }` keeps today's landing. Every other message to a worker by id goes on the pair's board.
- **The answering turn's final text is a row that wakes no one.** It goes on the board from the
  turn's worker to the heard message's sender, `inReplyTo` the heard message, landed where it is
  written (`delivered`); its id is the heard message's with `_answer`, so a reply step run again
  writes it once. It pays its place as a `tell` does: one hop past the heard message, in its chain,
  and left off the board when the budget is spent. The first build copied the heard message's hop and
  paid nothing, so a ring of board answers never met the budget (the ring in Shift Manager's
  `workers-talk-together` held 7). Waking the sender with it would turn every exchange into a
  ping-pong to the budget. **One turn, one message on the board:** a turn that already posted on the
  board with `tell` (a message from its session, on that board, since the heard one) leaves its final
  text off it. The first build put both there, and the goal's transcripts showed a `tell` and a
  near-identical final text side by side.
- **A delivered board message is always on the window.** The send appends it after its log entry; a
  send that ended between the two, or whose append threw, left it off for good, since a resend never
  appends. The turn that hears it appends it too (idempotently) before it runs.
- **A turn on the board is told its reply goes on the board.** The received message's prompt said
  the sender "can't see what you write here", which is false on a board; `MessageReceived` gains
  `board`, read off the recipient's session, and the prompt says the reply goes on the board and
  wakes no one.
- **"No tool that files, delegates or asks" is enforced in the three tool lists**: the task tools,
  `holdTaskForUser` and `suspendForUser`, and the delegate tools are empty in a session carrying a
  `messageBoardId`.
- **A create naming `messageBoardId` is refused** unless a dispatch makes it, as
  `filingSessionId` is: only a message opens a worker's session on a board.
- **Tests that drove a delegation through a message** (the hop count through a task a woken worker
  files) now message the worker's long session by `{ session }`: a woken turn on a board files nothing.
- **Shift Manager's `workers-message-each-other` encoded the old landing.** Legs 1b and 2 are
  rewritten to grade the board landing, and its `answer-to-conversation` control re-anchored to the
  board's answer path. Leg 1 still reads the coordinator's answer in Researcher's conversation with the
  person, which a board never reaches, and FAILs until it is rewritten too.
- **The goal check.** Teammates has one working folder, so the two facts are two committed notes in
  it, not one per worker. The control the spec named as today's `main` is a scratch patch,
  `GOAL_CONTROL=long-session`, that restores the long-session landing in this checkout: unlike
  FIX-3299's control, nothing the patch can't restore was removed.

## How it got here

- **Drafted (2026-12-17)** from FIX-3300's D3 and its message-board bullets, on the owner's question.
  D2 replaced the message-holding record with a window over the log. `tell`'s landing moved here
  from FIX-3300, so this issue ships a whole use alone.
- **Amended (2026-12-18), D4**, on the owner's report of a request to plan with him lost on a board: `userVisible`
  and the recipient's session picker. **Reworked (2026-12-19)**, all the owner's calls: the option and
  picker were dropped as bloat; then a `{ main: id }` target, dropped since main isn't a foundational
  concept; then an app session resolver behind `{ session }`, which keeps "main" an app word
  (Teammates' `main:<id>`), with one string rather than a `worker` field.

**Open: none.**
