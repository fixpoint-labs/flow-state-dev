# FIX-3321 · Plugin Manager plans and Plugin Builder builds, in background tasks; the chat stays free

**Spec** · [Decisions](DECISIONS.md)

> **Amended 12-18 (Jake).** The coordinating worker is **Plugin Manager** (`teammates.plugin-manager`) and the build worker is **Plugin Builder** (`teammates.plugin-builder`, the writer this spec first called Plugin Writer). Plugin Manager also turns a plugin off or removes it, each only once the operator approves it on a card ([D1](DECISIONS.md#d1), [D6](DECISIONS.md#d6)). Below, *Today* is the stack before this issue, when one worker called Plugin Builder did all of it.

## People, before and after

| Someone who… | Today | After |
|---|---|---|
| **asks Plugin Manager for a plugin** | Plugin Manager plans and writes every file in the conversation's own turn. Until the draft card comes back, the conversation is busy: a second ask waits behind the build | Plugin Manager answers with its plan and a task card, and the build runs as a task in its own session ([D1](DECISIONS.md#d1)). The conversation is free at once: they can ask for a second plugin, change the plan, or ask how a build is going. When the build ends, Plugin Manager is woken by it and puts the draft card in the conversation, as today |
| **asks for two plugins, or a change mid-build** | One after the other, in one long turn | Two drafts build side by side, one task each. A change to a draft still building goes to that build's task as a follow-up, never a second build of the same draft ([D3](DECISIONS.md#d3)) |
| **wants a plugin added, turned on, turned off or gone** | The Plugins screen, or `.flow-state/settings.json` by hand | They ask Plugin Manager. It puts a card in the conversation naming the plugin and the change; nothing changes until they press Approve on it, which makes the change and restarts Teammates. For one added from a git address or turned on, the card first shows its files ([D6](DECISIONS.md#d6)) |
| **asks Chief of Staff to change Teammates** | Chief of Staff files a task for Plugin Manager, which builds in that task's session | The same task: Plugin Manager plans, files the build and offers the card in its task's session when the build ends, so the card still shows under Chief of Staff's task card |

## The goal, and how we'll know it's met

**Plugin Manager's own turn plans, files one build task per draft to a build worker, and ends. The
build (writing the files and the review) runs in that task's session, so the conversation's next
message is taken while a build is still running. When the build ends, Plugin Manager offers the
card in its own conversation.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake: "It should have a task board and assign itself with work for building tasks in the background. Right now it handles everything through messages and tries to build everything using its main session. It should use task sessions for the actual build and keep the main session open to handle receiving requests and coordinate across tasks." |
| **Smaller, and rejected** | A step Plugin Manager files for itself, `session: "new"`. Workforce runs it in a new session, but inside the same request, so the conversation stays busy until it ends ([D1](DECISIONS.md#d1)) |
| **Bigger, and not this issue's** | Self-tasks for every worker, which FIX-3302 D2 (approved in #6619) brings; Jake chose not to wait for it, and Plugin Builder folds back into Plugin Manager once it lands ([D1](DECISIONS.md#d1)). Builds that wait on the operator mid-way, and a builds list of its own: the task cards and the right panel's Tasks tab already list them |
| **Not done if** | Plugin Manager writes a draft file in its own session · its turn waits for a build · a second message to it waits behind a build · the card doesn't reach the conversation · two tasks write the same draft at once · a plugin is turned off or removed without the operator's press on the card |

```mermaid
flowchart LR
  I["teammates test host · scripted model"] --> A["ask Plugin Manager for a plugin · ask again while it builds"]
  A --> R["sessions, tasks and items the host recorded"]
  R -->|"its turn ends with a task filed for the build worker · the build's files are written in the task's session · the second ask answered before the build ends · card under the task"| P["PASS"]
  C["control · the stack before this change"] -.-> A
  R -.->|"under the control"| F["must FAIL · files written in Plugin Manager's own session, no task"]
```

| How we verify | |
|---|---|
| **Goal check** | `packages/teammates/test/plugin-builder.test.ts`, a new "builds in a task" case on the in-process host with a scripted model · run by the implementer · verdict in the build PR |
| **Signal** | `b:filed` Plugin Manager's turn ends with one task on its board, assigned to the build worker, and no draft file written by its session · `b:built` the draft's files are written from the task's session, and once it ends the card item is in Plugin Manager's own session · `b:free` a second message to Plugin Manager is answered while the build's scripted step is still held · `b:follow` a change to that draft files a follow-up of its task, not a second task · `b:off` asked to turn a plugin off, Plugin Manager's turn leaves the plugin enabled and puts a change card in the conversation; the card's Approve is what turns it off |
| **Anti-game** | Reads what the host recorded (the board, the session that wrote each file, the items), never the scripted replies |
| **Control that must fail** | The stack before this change: fails `b:filed` (no task; the files are written in Plugin Manager's own session) |

## What changes

```
 conversation (Plugin Manager)              task session (Plugin Builder)
 ───────────────────────────────            ──────────────────────────────
 you: add a decision log                    goal: the plan, the skills to load
 PM: plan · 4 files · 1 tab · …    ──file──▶  start draft · write files
     ┌ task: build decision-log ┐           review against plugin-review
     │ Plugin Builder · running  │  ◀─ends──  result: what it wrote, its reach
     └──────────────────────────┘
 PM: built · [draft card]
 you: also a time teller            (a second task, its own session)
 PM: plan · task: build time-teller
```

- **A build worker, Plugin Builder** (`teammates.plugin-builder`, `flow: plugins`), on the
  built-in team. It takes tasks only: it starts the draft, writes and deletes its files, and holds it
  to `plugin-review`. It offers no card. Its skills are the build skills: `plugin-manifest`,
  `plugin-workers`, `plugin-kit`, `plugin-flow`, `plugin-ui`, `plugin-review`
  ([D1](DECISIONS.md#d1), [D4](DECISIONS.md#d4)).
- **Plugin Manager** declares `delegates: [teammates.plugin-builder]`, so its turn has the board's
  tools. Its turn looks (lists drafts, reads installed plugins), loads `plugin-plan`, says the plan,
  and files the build as a task whose goal is the plan, the draft's name and the skills to load.
  It ends the turn; the task's ending wakes it, and it offers the draft's card and tells the user
  what was built and that it isn't live until Apply. It holds the mixin's `manage` preset: the
  read tools, `offerPluginDraft` and `offerPluginChange`, no tool that writes a draft or changes an
  installed plugin ([D2](DECISIONS.md#d2)).
- **Turning a plugin off or removing it** ([D6](DECISIONS.md#d6)). Plugin Manager's
  `offerPluginChange` puts a card in the conversation holding the plugin's name, its scope and
  `off` or `remove`, and nothing else. The card draws the app kit's `PluginApproval` for that one
  change, and its Approve runs the Plugins screen's own steps (`usePluginChanges`: the admin flow's
  guarded off or remove, then the restart). The model's turn reaches neither.
- **One task per draft** ([D3](DECISIONS.md#d3)). Before filing, Plugin Manager reads its board: a
  draft with a task still open gets a follow-up of that task, so it re-enters the same session.
- **Skills move** to the worker that uses them: `plugin-plan` stays with Plugin Manager; the six
  build skills move to Plugin Builder's folder. The skills test follows them.
- **Chief of Staff** still files Teammates changes for `teammates.plugin-manager`, never the
  writer; its file says so.
- **The card** is unchanged: Plugin Manager's own turn offers it, so it shows in Plugin Manager's
  conversation, and under Chief of Staff's task card when Chief of Staff filed the work
  (`lines.tsx`, already there). The writer offering it would leave the card in the writer's
  session, which neither conversation draws.

## What's already here, and the debt

| | |
|---|---|
| **Reused** | The Plugins screen's off and remove (`turnOff`, `removePlugin` in the admin flow, `PluginApproval`, `usePluginChanges`); the agent worker flow's session board (`defineAgentWorkerFlow`), which the `plugins` flow is built with; `delegates:` on a built-in worker; follow-ups (`followUpOf`); the task card with the draft card under it (`DraftLine`); `holders`, which already admits every worker whose file picks the mixin |
| **New** | One worker file; the `manage` and `build` presets on the `plugins` mixin, in place of `tools`; skills moved between folders; Plugin Manager's and Chief of Staff's instructions; `offerPluginChange` and its card, over the app kit's existing off and remove (its `off` and `remove` changes) |
| **Also** | Jake, on the same thread: Plugin Manager asks Researcher for nearly everything. Both workers read Teammates' own code and the packages it runs on themselves ([D5](DECISIONS.md#d5)) |
| **Leaves** | A build can't ask the operator mid-way: an unknown is asked by Plugin Manager before it files, per `plugin-plan`. Plugin Builder shows on the roster like Coder does. Workforce's rule that a worker is never its own delegate stands |
| **Docs** | None: Teammates is a private app. No changeset |
