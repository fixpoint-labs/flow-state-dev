# FIX-3349 · Decisions

[Spec](SPEC.md) · **Decisions**

```mermaid
flowchart TD
  I["FIX-3349 · how you talk to a worker"] --> D1["D1 · the worker says it, apps follow it"]
  I --> D2["D2 · left out, it means as-needed"]
  I --> D3["D3 · temporary workers get their own issue"]
  D1 -.->|"stops sessions with a good reason"| X1["the server refuses by it"]
  D2 -.->|"hides what apps offer today"| X2["left out means one"]
  D3 -.->|"rules guessed before a use"| X3["both halves now"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · The worker says it, and apps follow it by default

| | |
|---|---|
| **Instead of** | The server refusing a second session with an `ongoing` worker, and any you open with a `none` one |
| **Because** | The setting is there to give the UI its default. An app or plugin with a reason to open another session shouldn't have to change the worker for every app |
| **Locks in** | The name `userSession` and its values `ongoing`, `as-needed`, `none`, on a worker and on a roster entry. No value ever refuses a session or a message. A new way to work with a worker is a new value. It covers you and the worker, never how workers reach each other |

![What the setting does: the worker says it and apps follow it by default, chosen, beside the server refusing by it. Decides it: a second session someone has a reason to open. Price: an app can ignore it](figures/d1-worker-says-it.svg)

It comes down to the second session someone has a reason to open. Under D1 it opens; a server refusal
would have stopped it in every app.

| Question | Answer |
|---|---|
| **Who owns the value?** | The worker's owner: the app for a standard worker, the user for one they hired |
| **Where is it persisted?** | The worker's file, or its stored settings |
| **Who can change it?** | Whoever may edit the worker. On a flow that answers only in tasks, any value but `none` is refused by name, since an app would then offer a conversation that can't answer |
| **Which apps read it?** | Every app, from the roster |
| **What happens to values that exist today?** | None exist. A worker that says nothing keeps today's behaviour, and a coder reads as `none` |

**What would change my mind:** a worker where a session a user opens does harm, not only clutter. That
would be a rule about access, under its own name.

<a name="d2"></a>
## D2 · Left out, it means `as-needed`

| | |
|---|---|
| **Instead of** | Left out means `ongoing` |
| **Because** | It describes what apps can offer today. The claude-code-style lab opens a new conversation for each piece of work, and `ongoing` would tell it to stop offering that |
| **Locks in** | By default, FIX-3168 offers *New conversation* only on a teammate whose roster entry says `as-needed`. This answers its first open question: it is set per worker |

![What a worker that says nothing gets: as-needed, chosen, beside ongoing. Decides it: apps that work today. Price: new teammates get several conversations once Teammates can show them](figures/d2-left-out-means-as-needed.svg)

It comes down to apps that work today: `ongoing` would misdescribe workers they already open several
conversations with. Nothing is refused either way, so this one is cheap to change.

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

- **One read answers "ongoing, as-needed or none"**: a flow that answers only in tasks gives `none`, else
  the worker's setting, else `as-needed`. The roster entry uses it.
- **Nothing on the server refuses by it.** The check on new sessions and `respond` don't read it, so a
  `none` worker answers a message you send it outside a task. A coder still doesn't: its own flow takes
  your message only in a session where a task has started.
- **For `ongoing`, apps open the worker's own fixed conversation id by default.** An app or plugin may open
  another on purpose.
- **`hears` stays.** It answers a different question: where another worker's message may land. A `none`
  worker on the agent flow still hears one on the board they share.
- **A user's edit of a standard worker may change it**, like its model. It grants the worker nothing.
- **The setting names a use, not a count**, so it can grow. One long-lived session with sessions under it
  would be a fourth value, added when a UI needs it. No existing worker changes then. Apps hide a
  worker on `none` alone, so a value they don't know is still listed, with no *New conversation*.
- **`ongoing` is a word tasks already use**, with a narrower scope: `session: "ongoing"` is a delegate's
  session for one conversation or workgroup, so a worker can have several. `userSession: ongoing` is the one
  session apps open with you by default. Neither sets the other: a `none` worker can still take `ongoing` tasks. The glossary says so.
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

1. **Reuse** — the setting is new; the roster field extends what is there ([table](SPEC.md#whats-already-here-and-the-debt)).
2. **Prior art** — [VS Code](https://code.visualstudio.com/docs/copilot/customization/custom-agents) `user-invocable: false` hides an agent people shouldn't pick and keeps it delegable; [OpenCode](https://opencode.ai/docs/agents/) `hidden` controls "visibility, not security". Both default to visible, and both shape the UI, as D1 does.
3. **Other shapes** — a separate flow for Plugin Builder gives `none`, but not `ongoing` or `as-needed`.
4. **New factors** — FIX-1806 and FIX-3347 both bring workers that will likely say `none`.
5. **Necessity** — yes, at this size. `ongoing` shows little until FIX-3168, and less now that it refuses nothing.
6. **Ergonomics** — one setting, one field. `userSession` and `hears` look alike.
7. **Concerns** — the findings below. Four were about the server's refusals, which are gone.

| Finding | Disposition |
|---|---|
| Refusing by what a session carries would refuse some task hand-overs, routines and workgroup starts | **Gone**: nothing is refused |
| Standing rules and a work project need a conversation | **Folded** as a stated limit |
| Kitchen-sink offers *Talk* on every worker; "every app lists it" was too wide | **Folded** |
| PR review: a routine opens a `none` worker's session by dispatch, and `respond` then runs in it | **Gone**: that message is answered |
| Codex: a message board's session was exempt, so a `none` worker could be talked to there | **Gone**: the same |
| PR review: `ongoing` would refuse `fsdev run` in a fresh session, and the memory goal | **Gone**: nothing is refused |
| Error Reporter opens one session per report, so it needs `as-needed` | **Holds by default**, and no value stops its reports |

## How it got here

- **Draft** — the setting on the worker, held by the existing check on new sessions; built on FIX-2238's
  task-only flow. Temporary workers split out.
- **PR review** — the check on new sessions alone left a way in through a routine, so `respond` checks too.
  `fsdev run` was exempted from `ongoing`. Leaving `ongoing` for FIX-3168 was considered and not taken: FIX-3349
  asks for it, and the exemption clears the runs the review named.
- **After merge** — `conversations: one | many | none` renamed `userSession: ongoing | as-needed | none`. The
  owner saw that "conversation" already names something else, and asked for values that name a use and can
  grow. No behaviour changed.
- **After merge, D1 reversed** — the server no longer refuses anything by the setting. The owner: "The spec
  shouldn't limit it to one session, it just establishes the default modality for how the UI handles the
  worker." The checks on new sessions and on `respond` came out, with the exemptions they needed.

## Notes for the implementer

- Leave `createCheck` and `respond` as they are. If a test that opens a worker's session needs changing,
  something is refusing.
- `first-run.ts` words who a teammate asks and who codes. A `none` worker that isn't a coder needs its
  own words: it takes tasks, but not coding tasks.
- Say in the PR what an address naming a worker that is no longer listed does.

## Notes from review

Both predate the rename: `conversations` is now `userSession`, and `one` is `ongoing`. The first is about
the refusal D1 has since dropped, so there is nothing left to do for it.

- "For `one`, enforcement should be derived default `sessionId` only on caller paths [...] not a store scan counting existing conversations." cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6742#discussion_r5022152489))
- "`conversations`: may the person open/hold a direct conversation? `hears`: where may another worker's message land? [...] naming the matrix once would answer 'two names for one thing'." For the glossary entry. cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6742#discussion_r5022152503))

**Open: none.**
