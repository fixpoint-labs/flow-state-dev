# FIX-3349 · Decisions

[Spec](SPEC.md) · **Decisions**

```mermaid
flowchart TD
  I["FIX-3349 · how you talk to a worker"] --> D1["D1 · the worker says it, the server holds it"]
  I --> D2["D2 · left out, it means as-needed"]
  I --> D3["D3 · temporary workers get their own issue"]
  D1 -.->|"hidden, but it still opens"| X1["a hint for app lists only"]
  D2 -.->|"refuses what apps do today"| X2["left out means one"]
  D3 -.->|"rules guessed before a use"| X3["both halves now"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · The worker says it, and the server holds it

| | |
|---|---|
| **Instead of** | A hint that apps may use to build their lists, with nothing refused |
| **Because** | A coder's conversation opens today and then refuses every line. Hiding it in one app leaves that for the next one. Tenet 5: one place decides |
| **Locks in** | The name `userSession` and its values `ongoing`, `as-needed`, `none`, on a worker and on a roster entry. A new way to work with a worker is a new value. It covers you and the worker, never how workers reach each other |

![How apps learn who you can talk to: the worker says it and the server holds it, chosen, beside a hint for lists only. Decides it: a conversation nobody can use. Price: an app can't make an exception](figures/d1-server-holds-it.svg)

It comes down to the conversation nobody can use: a hint hides it, and it still opens.

| Question | Answer |
|---|---|
| **Who owns the value?** | The worker's owner: the app for a standard worker, the user for one they hired |
| **Where is it persisted?** | The worker's file, or its stored settings |
| **Who can change it?** | Whoever may edit the worker. On a flow that answers only in tasks, any value but `none` is refused by name |
| **Which apps read it?** | Every app, from the roster |
| **What happens to values that exist today?** | None exist. A worker that says nothing keeps today's behaviour, except coders, whose dead conversations stop opening |

**What would change my mind:** an app that needs to talk directly to a worker every other app should
treat as background only.

<a name="d2"></a>
## D2 · Left out, it means `as-needed`

| | |
|---|---|
| **Instead of** | Left out means `ongoing` |
| **Because** | It is what the server allows today. The claude-code-style lab opens a new conversation for each piece of work, and starting with `ongoing` would refuse it |
| **Locks in** | FIX-3168 offers *New conversation* only on a teammate whose roster entry says `as-needed`. This answers its first open question: it is set per worker |

![What a worker that says nothing gets: as-needed, chosen, beside ongoing. Decides it: apps that work today. Price: new teammates get several conversations once Teammates can show them](figures/d2-left-out-means-as-needed.svg)

It comes down to apps that work today: `ongoing` refuses conversations they already open.

**What would change my mind:** you want new hires in Teammates to keep a single conversation. Then
Teammates' hire writes `ongoing`, and the default stays.

<a name="d3"></a>
## D3 · Temporary workers get their own issue, specced with their first use

| | |
|---|---|
| **Instead of** | Speccing both halves of FIX-3349 now |
| **Because** | Nothing being built needs one yet: workstreams and workgroups both shipped on roster workers. Three questions have no answer without a use: when a workgroup closes, what a copy may never exceed, and who may make one without your approval |
| **Locks in** | Until then, a workgroup can't hold two differently briefed copies of one worker. [FIX-3361](https://linear.app/fixpoint-labs/issue/FIX-3361) carries it. Nothing here blocks it: a temporary worker would say `none` |

![When to spec temporary workers: with their first use, chosen, beside now. Decides it: whether a real use can answer the rules. Price: no two briefed copies of one worker in a workgroup until then](figures/d3-temporary-workers-wait.svg)

It comes down to the rules: a real use answers them, and today we would guess.

**What would change my mind:** Swarm, or a workgroup of briefed copies, is next on your list.

## Decided, not asked

- **One read answers "ongoing, as-needed or none"**, and it is the convergence point: a flow that answers only
  in tasks gives `none`, else the worker's setting, else `as-needed`. The roster entry and both checks below
  use it.
- **The check on new sessions refuses what a caller opens, never what the server opens.** A caller opens one through the
  create route, an action on a new id, a webhook or `fsdev run`. A session the server dispatches (a task,
  a routine, a workgroup's first task, a message) always passes. The check already draws this line for
  task fields.
- **A `none` worker takes your message only inside a task, whoever opened the session.** The check on new
  sessions runs once, so it can't hold this alone: a routine, or a workgroup's first task, that files on
  a `none` worker's board opens that worker's main session by dispatch. So `respond` asks the same read
  on every message. It takes the message in a session opened for a task, or to steer a task still open
  in that session. Anywhere else it refuses, a delegate's or a message board's session included. It reads the worker as it is now, so an edit to `none` applies to conversations already open.
- **For `ongoing`, apps open only the worker's own fixed conversation id.** `fsdev run` may open others: it is
  the developer's tool on their own machine, and each run starts a fresh session.
- **`hears` stays.** It answers a different question: where another worker's message may land. A `none`
  worker on the agent flow still hears one on the board they share.
- **A user's edit of a standard worker may change it**, like its model. It grants the worker nothing.
- **The setting names a use, not a count**, so it can grow. One long-lived session with sessions under it
  would be a fourth value, added when its rules are known. No existing worker changes then. Apps hide a
  worker on `none` alone, so a value they don't know is still listed, with no *New conversation*.
- **`ongoing` is a word tasks already use**, with a narrower scope: `session: "ongoing"` is a delegate's
  session for one conversation or workgroup, so a worker can have several. `userSession: ongoing` is its one
  session with you. Neither sets the other: a `none` worker can still take `ongoing` tasks. The glossary says so.
- **The glossary** gains `userSession` in the implementation PR.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Move task-only onto the flow alone, extending `hears` | Plugin Manager and Plugin Builder share a flow and need different answers |
| The name `conversations` | The code already calls a worker's main session your conversation with it, and a routine opens one on a `none` worker |
| The name `userSessionModel` | "Model" on a worker is the AI model, set in the same file |
| Two settings, *listed* and *several* | Allows a hidden worker with several conversations, which means nothing |
| Work it out from who lists it as a delegate | Researcher is a delegate and you also talk to it |
| A separate kind of background agent | FIX-3349 rules it out, and tasks already run on workers |

## Analysis

2026-12-22 · watermark 2026-12-22 (issue filed) · **Right approach, with changes.** Read from code, nothing run.

1. **Reuse** — the setting is new; the roster field and the refusal extend what is there ([table](SPEC.md#whats-already-here-and-the-debt)).
2. **Prior art** — [VS Code](https://code.visualstudio.com/docs/copilot/customization/custom-agents) `user-invocable: false` hides an agent people shouldn't pick and keeps it delegable; [OpenCode](https://opencode.ai/docs/agents/) `hidden` controls "visibility, not security". Both default to visible.
3. **Other shapes** — a separate flow for Plugin Builder gives `none`, but not `ongoing` or `as-needed`.
4. **New factors** — FIX-1806 and FIX-3347 both bring workers that will likely say `none`.
5. **Necessity** — yes, at this size. `ongoing` shows little until FIX-3168.
6. **Ergonomics** — one setting, one field. `userSession` and `hears` look alike.
7. **Concerns** — the four findings below.

| Finding | Disposition |
|---|---|
| Refusing by what a session carries would refuse some task hand-overs, routines and workgroup starts | **Folded**: the check refuses only what a caller opens |
| Standing rules and a work project need a conversation | **Folded** as a stated limit |
| Kitchen-sink offers *Talk* on every worker; "every app lists it" was too wide | **Folded** |
| PR review: a routine opens a `none` worker's session by dispatch, and `respond` then runs in it | **Folded**: `respond` refuses too, and the goal check sends that message |
| Codex: a message board's session was exempt, so a `none` worker could be talked to there | **Folded**: only a task lets your message in |
| PR review: `ongoing` would refuse `fsdev run` in a fresh session, and the memory goal | **Folded**: `fsdev run` is exempt from `ongoing` |
| Error Reporter opens one session per report, so it needs `as-needed` | **Recorded** below |

## How it got here

- **Draft** — the setting on the worker, held by the existing check on new sessions; built on FIX-2238's
  task-only flow. Temporary workers split out.
- **PR review** — the check on new sessions alone left a way in through a routine, so `respond` checks too.
  `fsdev run` was exempted from `ongoing`. Leaving `ongoing` for FIX-3168 was considered and not taken: FIX-3349
  asks for it, and the exemption clears the runs the review named.
- **After merge** — `conversations: one | many | none` renamed `userSession: ongoing | as-needed | none`. The
  owner saw that "conversation" already names something else, and asked for values that name a use and can
  grow. No behaviour changed.

## Notes for the implementer

- `plugin-manager.test.ts` talks to Plugin Builder directly in several tests. They move to a task.
- Tests that open a coder's session with no task now get a refusal: `coding-board.spec.ts`,
  `devteam-shift-coordinator-coordinator.test.ts`, and DevTeam's `act` and `inspect` helpers if aimed at a
  coder.
- Error Reporter's flow opens a session per report. Refuse `ongoing` and `none` there, or its reports stop.
- The refusal on an `ongoing` worker names `ensureWorkerSession`.
- `respond`'s refusal must not end the session. `resolveWorkerSettlingRefusals` settles a refused
  session's board for good, and a `none` worker's routine still needs that board.
- `goals/memory/capture-rides-the-mixin` runs Chief of Staff in two sessions through `fsdev run`. It must
  stay green.
- DevTeam opens its workers at `s_<worker id>`, not at the derived id. None may say `ongoing` until that changes.
- `createCheck` would test `via !== "dispatch"` a fifth time. Name it once.
- `first-run.ts` words who a teammate asks and who codes. A `none` worker that isn't a coder needs its
  own words: it takes tasks, but not coding tasks.
- Say in the PR what an address naming a worker that is no longer listed does.

## Notes from review

Both predate the rename: `conversations` is now `userSession`, and `one` is `ongoing`.

- "For `one`, enforcement should be derived default `sessionId` only on caller paths [...] not a store scan counting existing conversations." cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6742#discussion_r5022152489))
- "`conversations`: may the person open/hold a direct conversation? `hears`: where may another worker's message land? [...] naming the matrix once would answer 'two names for one thing'." For the glossary entry. cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6742#discussion_r5022152503))

**Open: none.**
