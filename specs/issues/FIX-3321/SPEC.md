# FIX-3321 · Plugin Builder builds in background tasks; its chat stays free

**Spec** · [Decisions](DECISIONS.md)

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **asks Plugin Builder for a plugin** | Plugin Builder plans and writes every file in the conversation's own turn. Until the draft card comes back, the conversation is busy: a second ask waits behind the build | Plugin Builder answers with its plan and a task card, and the build runs as a task in its own session ([D1](DECISIONS.md#d1)). The conversation is free at once: they can ask for a second plugin, change the plan, or ask how a build is going. The draft card shows under the task's card when the build ends, as it does today when Chief of Staff files the work |
| **asks for two plugins, or a change mid-build** | One after the other, in one long turn | Two drafts build side by side, one task each. A change to a draft still building goes to that build's task as a follow-up, never a second build of the same draft ([D3](DECISIONS.md#d3)) |
| **asks Chief of Staff to change Teammates** | Chief of Staff files a task for Plugin Builder, which builds in that task's session | The same task, now short: Plugin Builder plans and files the build, and the card reaches the conversation through the same task cards |

## The goal, and how we'll know it's met

**Plugin Builder's own turn plans, files one build task per draft to a build worker, and ends. The
build (writing the files, the review, the card) runs in that task's session, so the
conversation's next message is taken while a build is still running.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake: "It should have a task board and assign itself with work for building tasks in the background. Right now it handles everything through messages and tries to build everything using its main session. It should use task sessions for the actual build and keep the main session open to handle receiving requests and coordinate across tasks." |
| **Smaller, and rejected** | A step Plugin Builder files for itself, `session: "new"`. Workforce runs it in a new session, but inside the same request, so the conversation stays busy until it ends ([D1](DECISIONS.md#d1)) |
| **Bigger, and not this issue's** | Letting any worker file background tasks for itself, a Workforce rule change for every worker (the card's other option). Builds that wait on the operator mid-way, and a builds list of its own: the task cards and the right panel's Tasks tab already list them |
| **Not done if** | Plugin Builder writes a draft file in its own session · its turn waits for a build · a second message to it waits behind a build · the card doesn't reach the conversation · two tasks write the same draft at once |

```mermaid
flowchart LR
  I["teammates test host · scripted model"] --> A["ask Plugin Builder for a plugin · ask again while it builds"]
  A --> R["sessions, tasks and items the host recorded"]
  R -->|"its turn ends with a task filed for the build worker · the build's files are written in the task's session · the second ask answered before the build ends · card under the task"| P["PASS"]
  C["control · the stack before this change"] -.-> A
  R -.->|"under the control"| F["must FAIL · files written in Plugin Builder's own session, no task"]
```

| How we verify | |
|---|---|
| **Goal check** | `packages/teammates/test/plugin-builder.test.ts`, a new "builds in a task" case on the in-process host with a scripted model · run by the implementer · verdict in the build PR |
| **Signal** | `b:filed` Plugin Builder's turn ends with one task on its board, assigned to the build worker, and no draft file written by its session · `b:built` the draft's files are written from the task's session, and its card item carries the task's id · `b:free` a second message to Plugin Builder is answered while the build's scripted step is still held · `b:follow` a change to that draft files a follow-up of its task, not a second task |
| **Anti-game** | Reads what the host recorded (the board, the session that wrote each file, the items), never the scripted replies |
| **Control that must fail** | The stack before this change: fails `b:filed` (no task; the files are written in Plugin Builder's own session) |

## What changes

```
 conversation (Plugin Builder)              task session (Plugin Writer)
 ───────────────────────────────            ──────────────────────────────
 you: add a decision log                    goal: the plan, the skills to load
 PB: plan · 4 files · 1 tab · …    ──file──▶  start draft · write files
     ┌ task: build decision-log ┐           review · offerPluginDraft
     │ Plugin Writer · running  │  ◀─ends──  result: what it wrote, its reach
     └ [draft card]             ┘
 you: also a time teller            (a second task, its own session)
 PB: plan · task: build time-teller
```

- **A build worker, Plugin Writer** (`teammates.plugin-writer`, `flow: plugin-builder`), on the
  built-in team. It takes tasks only: it starts the draft, writes and deletes its files, holds it
  to `plugin-review` and offers the card. Its skills are the build skills: `plugin-manifest`,
  `plugin-workers`, `plugin-kit`, `plugin-flow`, `plugin-ui`, `plugin-review`
  ([D1](DECISIONS.md#d1), [D4](DECISIONS.md#d4)).
- **Plugin Builder** declares `delegates: [teammates.plugin-writer]`, so its turn has the board's
  tools. Its turn looks (lists drafts, reads installed plugins), loads `plugin-plan`, says the plan,
  and files the build as a task whose goal is the plan, the draft's name and the skills to load.
  It ends the turn; the task's ending wakes it, and it tells the user what was built and that it
  isn't live until Apply. It holds the mixin's new `read` preset only: no tool that writes a
  draft or offers a card ([D2](DECISIONS.md#d2)).
- **One task per draft** ([D3](DECISIONS.md#d3)). Before filing, Plugin Builder reads its board: a
  draft with a task still open gets a follow-up of that task, so it re-enters the same session.
- **Skills move** to the worker that uses them: `plugin-plan` stays with Plugin Builder; the six
  build skills move to Plugin Writer's folder. The skills test follows them.
- **Chief of Staff** still files Teammates changes for `teammates.plugin-builder`, never the
  writer; its file says so.
- **The card** is unchanged: `offerPluginDraft` runs in the task's session, and the conversation
  draws it under the task's card (`lines.tsx`'s `DraftLine`, already there for Chief of Staff's
  filings).

## What's already here, and the debt

| | |
|---|---|
| **Reused** | The agent flow's session board (`defineSessionBoard`), which the `plugin-builder` flow already carries; `delegates:` on a built-in worker; follow-ups (`followUpOf`); the task card with the draft card under it (`DraftLine`); `holders`, which already admits every worker whose file picks the mixin |
| **New** | One worker file; the `read` preset on the `pluginBuilder` mixin; skills moved between folders; Plugin Builder's and Chief of Staff's instructions |
| **Leaves** | A build can't ask the operator mid-way: an unknown is asked by Plugin Builder before it files, per `plugin-plan`. Plugin Writer shows on the roster like Coder does. Workforce's rule that a worker is never its own delegate stands |
| **Docs** | None: Teammates is a private app. No changeset |
