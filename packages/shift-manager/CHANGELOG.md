# @flow-state-dev/shift-manager

## 0.5.1

### Patch Changes

- @flow-state-dev/app@0.1.1
- @flow-state-dev/devtool@0.5.2
- @flow-state-dev/fsdev@0.6.1

## 0.5.0

### Minor Changes

- e37a5d5: Workforce no longer has workstreams (FIX-3310). A project keeps its row, the project's members, its brief and repository, its project coordinator and its setup view; nothing opens, leads or reports on a workstream inside it.

  - **Removed:** `defineWorkstreamBlocks` and its `openWorkstream`, `updateWorkstream` and `editWorkstream` tools, `listLeads`, the workstream entry collections (`WORKSTREAMS_RESOURCE`, `PRIVATE_WORKSTREAMS_RESOURCE`, `WORKSTREAM_RESOURCES`, `WORKSTREAMS_PATTERN`, `workstreamEntryKey`), `parseWorkstreamEntry`, `projectProgress` and `STALE_AFTER_MS`, `workstreamReportView` and the roster flow's `workstreamReport` view, `workstreamOpenedEntry` and the `onWorkstreamOpened` entry, `WORKSTREAM_STATE_KEY`, `FILING_WORKSTREAM_STATE_KEY` and `WORKSTREAM_DELEGATE_ACTION`. `parseProjectRef` and `projectRef` stay, now from their own module.
  - **The project coordinator** reads its linked project with `readProject` (`{ project, visibility }`, no entries or progress) and keeps `setBrief`, `setRepository` and its routines. It no longer starts with a delegate per workstream.
  - **A filing that names `target` is refused** `target_unavailable`, naming the target, and nothing is filed. A filing with no `target` is unchanged, and so is a task routed to a session by `targetSessionId`.
  - **Stored data is abandoned, not migrated.** Workstream entries already in a store are no longer read, a session's leftover `workstreamId` is ignored, and a saved delegate record with a `target` acts as an ordinary delegate.
  - **Shift Manager:** a project has two tabs, Stream and Brief. Board, Workstreams, the sidebar's workstream list under a project and Jump to's Workstreams group are gone. The DevTeam profile opens no workstream at boot, `openLab` drops its `workstreams` option, and the Shift Coordinator's project tools are `createProject`, `setRepository`, `setBrief` and `listProjects`.

  Docs: catalog/workforce/projects.md

### Patch Changes

- 9576300: A kit fills hooks: a `hooks` slot puts blocks on named points in every flow the kit installs (FIX-3135).

  - **`slot.hooks({ point: hook, ... })`** declares a kit slot of hook fills. The kit's factory gives one slot key per point (`workforce.slots.hooks.taskSettled`), and `.at("<block>")` before the point narrows a fill to the one declaring block with that name (`workforce.slots.hooks.at("task-settled").taskSettled`). An app fills it with `fill: { [workforce.slots.hooks.taskSettled]: [notify] }`; another kit through `contributes`. Each point's fills run in install order, the app's last, after the declaring block's own fills. A fill of a point the slot doesn't take, or of the slot whole, is refused at construction, naming it. `.at(name)` that matches no declaring block in a flow, or more than one (block names can repeat), is refused as the flow is built, naming the blocks; `.at()` on `requestStarted` or `requestFinished` is refused, since the request raises them, not a block. `HooksSlot`, `HookSlotFill` and `HookSlotKeys` are exported.
  - **`orchestration.taskSettled`**: a filer is hearing a task's ending, and its notice is being settled. An app fills it through a kit's hooks slot by its key (`workforce.slots.hooks.taskSettled`); the hook object is framework-internal. `taskSettledEntry` raises it after the notice is taken and before the flow's block, with `{ notice, task, board }`, in a step named `task-settled`. Its fills wait, and one that throws fails the step, so the notice stays owed and is sent again. An ending no conversation hears raises nothing: it reaches the board's `onUndeliverable`.
  - **The workforce kit's `hooks` slot** takes `requestStarted`, `requestFinished` and `taskSettled`, on every worker flow, built-in or the app's own (any flow that spreads `installation.session()`). Workforce's own fills run first on each point: a user's message on a worker's `respond` door is marked a user's turn, the app's declared routines are seeded when a worker request ends, and a task that failed for good is reported to the Error Reporter and its subscriptions end as its conversation settles the notice. A custom worker flow no longer marks its door: its `respond` door is marked for it, and a door tapped with the old mark step should drop the tap. An answer point is not in this slot: add a mixin to `workforce.slots.uses` instead.
  - **The devteam EM** takes the tasks that finished while it answered in the same request as a user's line, as the built-in agent flow does.

  Docs: packages/workforce/README.md (the kit's `hooks` slot: its three points, what Workforce's own fills do on each, `.at()`, and that a custom worker flow's door is marked for it) and the kits reference page in apps/docs (the `hooks` slot, `slot.hooks`, `.at()` before the point and its refusals), beside the hooks story FIX-3133's changeset carries; the orchestration page that documents `taskSettledEntry` gains `orchestration.taskSettled`, the `{ notice, task, board }` a fill takes, and that it is filled through a kit's hooks slot.

- d1cebb2: An app on the app kit gets its command line from `createAppCli` (`@flow-state-dev/app/host`): `init [folder] [--trust]` makes the folder's `.flow-state/` and trusts it only when you confirm (a yes on a terminal, or `--trust`); `start [folder]` serves the app on the kit's one host and restarts it when it exits with code 75, never on a file change; `doctor [folder]` reports the folder's settings, trust, refused env names and each coding harness's readiness. With no folder named, `start` opens the current folder when it holds `.flow-state/settings.json`, else the app's default folder, and its banner says which. `createAppCli({ principals: "multi" })` serves many people from one process: every principal's model calls use the keys `start` read. Keys are per install on every host: they come from the launch environment, `--dotenv` and the trusted folder's `.flow-state/.env`, shared by every app opened on that folder; no user `.env` is read for keys, and the admin keys route (the Settings screen) saves to the folder's `.flow-state/.env`, refusing the user scope by name and naming `<app> init --trust` on a folder nobody trusted. A key left in `~/.flow-state/.env` is named at start and in `doctor`, not read. The keys view's `keyFile` names the folder's file. Also from `./host`: `runAppHost`, the host `fsdev dev` and Shift Manager now serve through, and `requestRestart()`.

  fsdev adds `fsdev init [--trust]`, which trusts the repository fsdev runs in so it reads the repository's `.env.local` again; the line fsdev prints for a skipped file now names it (FIX-3181, FIX-3212).

- f069470: A worker asks the user with one tool, `askUser` (FIX-3300). Work is a task, news is a tell, and a question that blocks is asked: `askUser` to the user, and `askSession` to a teammate.

  - **`askUser({ questions, deadline? })` replaces `holdTaskForUser` and the `suspendForUser` tool.** `questions` is one or more `{ kind: "question", prompt, title? }`, or exactly one `{ kind: "approval", prompt, title?, onReject? }`, or exactly one `{ kind: "review", prompt, title?, data }`; any other mix is refused by the tool's schema. The model never picks how the turn waits:
    - On a task, questions are the task's own holds: the turn ends, and the answers start its next turn on the same attempt. An approval stops the turn in place where the host has durable execution (mirrored as the task's hold), and is the task's own hold where it doesn't. A No cancels the task unless `onReject: "continue"`; a deadline is never a No.
    - With no task, a question, an approval and a review all stop the turn (`ctx.suspendForUser`): the Inbox lists it with no task, and the answer is the tool's result. Several questions stop one after another, each its own Inbox entry. `onReject` there is refused by name, `on_reject_needs_a_task`.
    - A review always stops the turn, and is refused by name (`review_needs_a_stop`) on a host without durable execution.
    - A turn waits with one call at a time: a second `askUser` in the same step is refused, `one_wait_per_turn`. Once a stop is answered the turn may ask again.
    - `deadline` is how long it waits, in milliseconds; omitted, the host's `userDeadlineMs` applies, else none.
  - **`createTask`'s `questions` is now `askUser`**, on the tool and on `TaskInit` both, taking the same list: one or more questions, or one approval, held before the task starts. A filing that still names `questions` is refused by name, `questions_renamed`, and files nothing. A review at filing is refused by name, `review_needs_a_turn`. An empty list is refused by the schema.
  - **The `confirm` hold is now `approval`, and its `onNo` is `onReject`.** A task's own hold reads `{ kind: "approval", prompt, onReject }`; `updateTask`'s answer to one still takes `done`, refused as `approval_takes_done` without it. A stored row with a `confirm` hold is not read: before 1.0 an old record is abandoned. The Inbox's own-hold answer for an approval is `{ approved, note? }` (was `{ done, note? }`), and the Inbox no longer lists a `"confirm"`.
  - `createHoldTaskForUser` and `createSuspendForUserTool` leave the orchestration root; the one tool's factory is internal. A worker flow's turn gets it in `taskBoard.tools`, beside the task tools. A question asked midway can be an approval as well.
  - **Teammates'** coordinator asks with `askUser`, every question in one call. **Shift Manager's** Inbox answers a task's approval with a yes or a no.

  Docs: the task-board and task-collections reference pages, the delegating-work and human-in-the-loop pages name `askUser` in place of `holdTaskForUser` and the `suspendForUser` tool (`ctx.suspendForUser` is unchanged), `createTask`'s `askUser` field in place of `questions`, and an `approval` with `onReject` in place of a `confirm` with `onNo`; the glossary's _Ask_ entry becomes the umbrella, a blocking question with two tools.

- a9a7178: A task that isn't moving says so one way: its status is `waiting`, and its holds say on what (FIX-3301). A task stores its status in the words apps show, `queued`, `running`, `waiting`, `done`, `failed` and `cancelled`, with no second word beside it.

  - **The stored words change.** `pending` is `queued`, `in_progress` is `running`, `completed` is `done` and `errored` is `failed`. `held` is gone as a status: a task filed with `held: true` is `waiting` on its release, and a release puts it `queued`. `listTasks`' status filter, `updateTask`'s `status` (`"waiting"` holds a filed task, `"queued"` releases it) and `TaskBoardCounts`' keys take the new words. The change kinds and a notice's endings (`completed`, `errored`, `held`, `released`, …) keep theirs.
  - **`keptOpenBy` is gone.** A task whose turn ended on work it filed is `waiting` on a `children` hold; one whose request stopped is `waiting` on that stop's hold; one owed a turn for a steer is `queued`, and the next claim takes it, so it is never left open with nothing to run it. A collection's `setKeptOpenBy` is `parkTurn(id, on)`, and a park or take-up that moves the status publishes a `task-change` item with `kind: "parked"`. Every `waiting` task has at least one open hold; the board's own (`release`, `children`, `suspended`) have `source.kind: "board"` and never reach the Inbox. A filing that asks for `status: "waiting"` with no hold is refused. `waitsForRelease(task)` from `@flow-state-dev/orchestration/tasks` says whether a task waits on its filer's release.
  - **The task view reads the stored status.** `TaskView.state` and `TaskViewStatus` are gone: a view's `status` is the stored one, and _waiting on you_ is its `hold`. Harness Manager's coding board rows and Teammates' task signals read `status` too.
  - **A model's release follows the filing rule.** `updateTask({ id, status: "queued" })` on a held task with no assignee gives it to the board's one worker, or is refused `no_taker` naming who can take it, and the task stays `waiting`. An action's caller releases as before.
  - **A row stored under an old word is refused by that word** (`unknown-status`): nothing claims it and every write declines. Boards written before this change start fresh.

  Docs: the items and task-collections references list `parked` among a `task-change` item's `kind` values; the task-board page's status table and the _Hold_ glossary entry take the six words and the holds that say why; `keptOpenBy` leaves the task-board, background-work and task-collections reference pages.

- 5e0d0d2: Projects lose the project coordinator and a project's screenshot commands, and gain the tools that run a project's work (FIX-3312).

  - **The project coordinator is gone.** `@flow-state-dev/projects` no longer exports `projectCoordinatorTools`, `linkedProjectOf`, `projectSetupOutputSchema`, `ProjectSetup`, `ProjectSetupView` or `PROJECT_STATE_KEY`, and `@flow-state-dev/projects/browser` no longer exports `projectSetupView`, `PROJECT_STATE_KEY`, `ProjectSetup` or `ProjectSetupView`. `createWorkerInstallation` and the `workforce` kit refuse a `projectCoordinator` option by name. No session links to a project any more: `WorkerSessionCriteria` has no `projectId`, and a session created with one does not store it. A session that held the link is abandoned, not migrated. A worker in any conversation works in a project through `setWorkProject`.
  - **A project write names its project.** `setBrief`, `setRepository`, `setMcpServers` and `setChecks` (and their input schemas) now require `project`. With no linked project, there is nothing to default to.
  - **A project no longer stores screenshot commands.** `setScreenshots` and `createProject`'s `screenshots` input are gone, and `projectScreenshots` and `ProjectScreenshotsResolver` are no longer exported from Workforce. A stored project whose `screenshots` holds commands is refused by name on its read and on a write to it; the empty list every project was created with is dropped. The harness kit's own `screenshots` option is unchanged; with `project: true` it now runs its own `commands`, not the project's.
  - **The run tools move from `@flow-state-dev/workforce` to `@flow-state-dev/projects`**, each taking a `RunProjectLookup` (which project a run is in) as its first argument. Workforce supplies one, `runProjectLookup`. Moved: `projectWorkspace`, `projectWorkspaceMixin` (now a function of the lookup), `projectMcpTools`, `projectMcpMixin`, `projectChecks`, `projectSourceTools`, `projectSourceMixin` (its options take `lookup`), `sourceReadTools`, `PROJECT_MCP_IDLE_MS`, `PROJECT_MCP_MIXIN`, `PROJECT_SOURCE_MIXIN`, `globProjectSourceOutputSchema`, `grepProjectSourceOutputSchema`, `readProjectSourceOutputSchema` and the types `ProjectCheckout`, `ProjectWorkspaceOptions`, `ProjectWorkspaceRefusalReason`, `ProjectMcpServerConfig`, `ProjectMcpServers`, `ProjectMcpToolsOptions`, `ProjectMcpToolsResolver`, `RelayedMcpServer`, `RelayedMcpTool`, `ProjectMcpMixinOptions`, `ProjectChecksResolver` and `ProjectSourceMixinOptions`. New in Projects: `runProjectOf`, `RunProjectLookup`, `RunProject`, `SourceRead` and `SourceReadWording`. Workforce no longer exports any of them, at any path.

    ```ts
    import {
      projectWorkspace,
      projectWorkspaceMixin,
    } from "@flow-state-dev/projects";
    import { runProjectLookup } from "@flow-state-dev/workforce";

    const source = projectWorkspace(runProjectLookup, { checkouts });
    const uses = [projectWorkspaceMixin(runProjectLookup)];
    ```

  - **Shift Manager's project page has one tab, Brief.** The Stream tab and devteam's `project-coordinator` worker are gone, and `/p/<id>/stream` opens Brief.

  Docs: catalog/workforce/projects.md, reference/workforce.md, reference/harness-runs.md, catalog/harnesses/index.md, and packages/projects/README.md (the run tools and the lookup, from the names above; the coordinator and screenshot commands out)

- 5083980: A worker flow declares three entry points, and `workerFlow` installs its task board (FIX-3303).

  - **Three entry points.** A `workerFlow` build gets `(installation, taskBoard)` and returns the flow's definition with `onMessageReceived` (another worker's message), `onTaskReceived` (a task for this worker, a turn or an entry `workerTaskEntry` built) and `onTaskSettled` (a task this flow filed ended) beside its actions. `workerFlow` defines it with the session's task board installed: the task actions, the board's views, its internal entries and the task entry. The flow's turns compose `taskBoard.tools`; its own blocks reach the board with `taskBoard.tasks(ctx)`, `taskBoard.planned` and `taskBoard.triggerPass`. With no `onTaskSettled`, an ending lands as a line and wakes no turn. Its roles are read from what it declares, so `roles` beside a definition is refused. A misspelled entry point, an `onTaskReceived` under `task.actions`, or a piece the board installs declared by hand is refused by name.
  - **`work` is now `onTaskReceived`.** The task entry's old name is refused by name at hire.
  - **Removed:** `defineSessionBoard`, `SessionBoard` and `SessionBoardOptions` (declare the entry points instead), and orchestration's notice policy (`decideNotice`, `NoticePolicy`, `NoticeDecision`). A retried ending still runs the board, and a waited-on ending still resumes its filer.
  - **Registration refuses a worker whose `delegates:` names no worker that takes tasks**, on a flow that runs a task board, naming the worker and the list.
  - **The entry points, by name:** `WORKER_ENTRY_POINTS` lists them, `WorkerEntryPoint` is one of them, and `WorkerFlowEntryPoints` types a definition's three. `WorkerTaskBoard` is what a build's `taskBoard` holds.
  - **One board name:** `WORKER_TASK_BOARD_ID` (`"tasks"`), from `@flow-state-dev/workforce` and `/browser`, replaces the literal.
  - **Renamed so a public name says which board:** `filingConversationBoard` → `filingTaskBoard`; orchestration's `createCheckBoard` → `createCheckTaskBoard` and `TaskToolActionsBoard` → `TaskToolActionsTaskBoard`; harness-manager's `SessionDoorBoard` → `SessionDoorTaskBoard`, `runBoardSegment` → `runTaskBoardSegment`, and the session door's `board` option → `taskBoard` (the old option is refused by name).

  Docs: packages/workforce/README.md (`workerFlow((installation, taskBoard) => ({ ... }))` with its three entry points, `WORKER_ENTRY_POINTS`, `WorkerEntryPoint`, `WorkerFlowEntryPoints`, `WorkerTaskBoard`, `WORKER_TASK_BOARD_ID`, `filingTaskBoard` for `filingConversationBoard`, and `defineAgentWorkerFlow`, which builds the built-in `agent` flow for an app that registers its own copy under `workerFlows`) and packages/harness-manager/README.md (`SessionDoorTaskBoard`, `runTaskBoardSegment` and the session door's `taskBoard` option, for their old names); the workers guide's custom worker flow page takes the three entry points and `workerFlow((installation, taskBoard) => ({ ... }))` in place of `defineSessionBoard` and its spreads; the reference tables for worker roles and task tools drop `defineSessionBoard` and name `workerFlow`, `onTaskReceived` and `WORKER_TASK_BOARD_ID`; the task-collections reference drops the notice policy.

- e0e1f98: Workers have three verbs (FIX-3299): **tell** a teammate news, file a **task** for work a teammate can do, and **ask** a question that blocks: the user only what is theirs to answer, a teammate only a quick one.

  - **`sendMessage` is now `tell`.** The model's tool is named `tell`. It takes `to`, `text` and `inReplyTo`; delivery, the message log, the `workforce:sent` and `workforce:received` lines and the loop check are unchanged. A tell wants no reply and nothing waits on it. `SEND_MESSAGE_TOOL` and `sendMessageInputSchema` leave the package root with no replacement there; `TELL_TOOL` is on the browser entry.
  - **No reply request, no wait.** `replyRequested` and `wait` (with its `deadline`) are gone from the tool. A tell that passes either is refused by name, `tell_wants_no_reply`, and the refusal points at `createTask`: nothing is sent. The framework no longer sends an answer on a recipient's behalf when its turn ends, so a message log row has no `replyRequested` or `noAnswer`, and `MessageReceived` no longer carries `replyRequested`. A row's `deadlineAt` is set only for a sender that waits, which only `askSession` does.
  - **The task tools say who does what.** `createTask`'s description says a delegate's work (a fact, a lookup, copy) is a task for them; `askUser` says to ask the user only what no teammate or tool can answer, naming `listDelegates`.
  - **Teammates** files tasks: its lead worker files a fact or a lookup on researcher and copy on writer, tells only news, and asks the user with `askUser`, in their Inbox, only for what is theirs (a preference, a decision, a fact nobody on the team can reach). A message no longer shows a reply-requested chip.
  - **Shift Manager's** Messages surface notes a waited message by its `deadlineAt`.

  Docs: the Workforce messaging page and the worker messaging reference name `tell` and drop `replyRequested`, `wait`, the tell's "no answer" texts and its `reply_to_waiting` and `wait_unavailable` refusals (a tell never waits), adding `tell_wants_no_reply`; the page's "three ways to send" becomes tell, task and ask, and its figure of two ways to ask goes. The Teammates starter page says work is a task and a tell is news.

- Updated dependencies [d6f1fa4]
- Updated dependencies [a8362be]
- Updated dependencies [f9ad82a]
- Updated dependencies [706801a]
- Updated dependencies [0352b81]
- Updated dependencies [047c5cc]
- Updated dependencies [e497359]
- Updated dependencies [28ba4b3]
- Updated dependencies [03b3038]
- Updated dependencies [a824cf6]
- Updated dependencies [1c8d8c7]
- Updated dependencies [b4dd8ff]
- Updated dependencies [8df268c]
- Updated dependencies [8e79a8c]
- Updated dependencies [719fd01]
- Updated dependencies [9cedd54]
- Updated dependencies [cf0bc25]
- Updated dependencies [cbd536e]
- Updated dependencies [d1cebb2]
- Updated dependencies [ecb0df1]
- Updated dependencies [57c5dfa]
- Updated dependencies [9159061]
- Updated dependencies [bc5eb2f]
- Updated dependencies [f8c98c8]
- Updated dependencies [8c9c68e]
- Updated dependencies [3552710]
- Updated dependencies [06edd17]
- Updated dependencies [a6f5a11]
- Updated dependencies [a9a7178]
- Updated dependencies [0fb8882]
- Updated dependencies [ea53c2e]
- Updated dependencies [64afb54]
- Updated dependencies [cd6ac04]
- Updated dependencies [e3bdb68]
- Updated dependencies [afe02b0]
- Updated dependencies
- Updated dependencies [d9cb090]
- Updated dependencies [430632d]
- Updated dependencies [730f6bb]
- Updated dependencies [0f58984]
- Updated dependencies [5818e2e]
- Updated dependencies [09f5364]
- Updated dependencies [3288692]
- Updated dependencies [323aac7]
- Updated dependencies [912da55]
- Updated dependencies [c9064a2]
- Updated dependencies [71ca438]
- Updated dependencies [7b69b87]
- Updated dependencies [238cc5c]
- Updated dependencies [1b4463e]
  - @flow-state-dev/app@0.1.0
  - @flow-state-dev/fsdev@0.6.0
  - @flow-state-dev/devtool@0.5.1

## 0.4.0

### Minor Changes

- 81387f7: FIX-2840.

  - **workforce:** `hireWorkersCapability(installation, checks?)`, capability `hireWorkers`, gives a worker `hire` and `fire`: the roster's own hire and fire, the same writes `WorkforceClient.hire` and `fire` make, taking the same input (`id`, `flow`, `settings`, …). Both run only on a turn the user's own message started. A hire lands at once; a fire waits for the user's approval. Anything the write would refuse is refused first, with the reason. The workforce kit adds it to the flows it builds; a worker gets it by picking `capabilities: { hireWorkers: [tools] }` or by naming `hire`/`fire` in its `tools:` line.
  - **workforce:** the roster's hire and edit now refuse a value shaped like an API key, and the kit's new `hire: { models }` config refuses a `settings.model` outside that list or with no key or gateway in the server's environment, on the Hire form and from a conversation alike. Omitted, any model the flow takes.
  - **core:** `containsSecret(text)` says whether text carries a credential, by the same shapes core redacts from error messages, which now include NVIDIA's `nvapi-` keys.
  - **shift-manager:** the Shift Coordinator's `hire` and `fire` are workforce's `hireWorkersCapability`; `shiftCoordinatorRosterTools` is gone, with no alias. A hire still lands at once and a fire still waits for the user's Approve in Inbox; both now run only on a turn the user's own message started.

  Docs: packages/workforce/README.md (the kit's capabilities and its `hire` config) and packages/core/README.md (`containsSecret`).

- e82ff38: A coding run is no longer read by a goal judge before it settles (FIX-3097). It settles on its mode's own check, its review and its pull requests, as before, with no evaluation-model call after the check.

  - **harness-manager:** `goalJudge`, `GOAL_JUDGE_MODEL`, `GOAL_JUDGE_FLOOR`, `GOAL_JUDGE_QUESTION`, `GOAL_JUDGE_WHY_QUESTION`, `GoalJudgeOptions`, `harnessJudgeInputSchema`, `harnessJudgeVerdictSchema`, `HarnessJudge`, `HarnessJudgeInput` and `HarnessJudgeVerdict` are removed, with the manager's `judge` option and `harnessDrainBudgetMs`'s `judge`. A run is never failed, sent back or held on a question by a judge, and its task no longer notes _Judge reviewing…_.
  - **harness-manager:** the manager's output has no `judged` field, the review stop's `data` has no `judge`, and `reviewDetail` returns no `judge`. A review's prompt and the pull request an accept opens no longer quote a judge.
  - **harness-manager kit:** the harness kit's and `coderFlow`'s `judge` option is removed; the kit refuses a config that still names it.
  - **shift-manager:** the Inbox's review card no longer shows a judge's line, and the Lab's `withoutJudge` option is removed.

  Docs: packages/harness-manager/README.md and the coding harness pages (a coding run is not read by a judge; nothing to configure), and packages/ui/README.md (`review-hold`: the card draws a run's commits, checks and files, with no judge's verdict).

- 7c6f8ae: A coding run's review opens a changed file's diff in place, with no pull request needed (FIX-2796).

  - **harness-manager:** the harness kit's `coder` flow serves the `changes` session view (`harnessRunChangesView`) on each run's session. `runChangesViewRef()` from `@flow-state-dev/harness-manager/browser` addresses it: `client.view(runChangesViewRef(), { path }, { sessionId })` answers one file's patch.
  - **shift-manager:** the review card in Inbox, the Shift Coordinator summary and a task's session opens each changed file into its patch, read when the file is opened. A review raised by a flow other than `coder` lists its files without opening them, as before.

  Docs: packages/harness-manager/README.md (the coder flow's views, and `runChangesViewRef` in the browser entry)

- d9e9b78: Shift Manager's coder is the harness kit's `coder` flow (FIX-2877). It no longer runs a coding flow of its own.

  - **Breaking: `openLab`'s harness options.** `openLab` takes `harnesses` (harness values, the one list) and `defaultHarness`. `harness`, `harnessName`, the named-harness record, `harnessValues` and `stopsOnAbort` are gone, with no alias: pass the slot as a harness value (`readyHarness(slot, id)` for a scripted one), and declare stop-on-steer on the harness block (`stopsOnAbort`). `selectHarness(...)` returns the coder as `value`, a harness value, in place of `slot`; `startHarness(...)` returns every harness as `harnesses`.
  - **One list of coders.** The DevTeam and `fsd` profiles hand the kit all four harnesses: the scripted coder, Claude Code, Codex and Cursor. The readiness view now lists all four, not only Claude Code, and the scripted coder always reads ready. `DEVFORCE_LAB_HARNESS` still picks the coder a worker naming none runs on; a `coder` worker with `harness: cursor` (or `codex`, `claude-code`) still runs on that one.
  - **A task on a harness this machine can't run is refused at once**, saying why, before any run starts. Before, a Codex or Cursor run with no sign-in failed inside the run.
  - **A hire naming a harness Shift Manager doesn't run** is refused by the kit's setting check, listing exactly the harnesses the coder runs, in place of Shift Manager's own wording.
  - **One run budget.** Every run may take `DEVFORCE_LAB_RUN_MINUTES` minutes, 20 by default, whichever harness runs it; the scripted coder's one-minute budget at start is gone.
  - **Same tasks, same keys.** A task carrying the feature marker still implements it (the `implement` mode, needing a commit) and any other is answered (the `answer` mode). Runs keep the keys, branches and checkouts they were stored under, so a run in flight across the upgrade is found where it was. Block names in a run's trace now name the shared flow (`coder-<harness>-implement`, `coder-<harness>-answer`).
  - **harness-manager: a mode can work in its task's project on its own.** A mode registered on the harness kit takes `project` (`modes: { answer: { project: true } }`): its runs hold the project collections their workspace reads and run the project's checks, whatever the kit's `project` is. Whether a filing needs a project stays the kit's. Shift Manager's `answer` mode sets it, so a Lab on one fixed repository still answers in a task's project.
  - **harness-manager: the kit's `review` is a floor.** A worker's `review:` line can turn review on when the kit's is off, and can no longer turn it off when the kit's is on: a worker hired with `review: false` on an app with `review: true` still waits for a user's review before a run with commits completes.
  - **harness-manager:** the coder flow refuses at start a harness that keeps session state beneath its task entry, naming the entry; and `hostForConfig`, the workspace host a fixed repository runs through, is exported from `@flow-state-dev/harness-manager/checkout`.

  Docs: packages/shift-manager/README.md, where it describes running from a checkout and `DEVFORCE_LAB_HARNESS` (`DEVFORCE_LAB_HARNESS`: readiness lists every coder; a task on one not set up here is refused at once; one run budget); packages/harness-manager/README.md (the kit's `modes`: a mode's own `project`)

### Patch Changes

- 1b91026: A coder hired on a harness is locked to it (FIX-2878).

  - **Hiring a coder on a harness also locks it there.** A hire on the harness kit's coding flow with `settings: { harness: "cursor" }` writes `lock: { harness: "cursor" }` too, and an edit that changes its harness moves the lock with it. A task's harness is the server's to fill, so a task for that worker carries the default harness, and the lock refuses it at filing, naming both harnesses (`harness_locked: worker "<id>" always runs with harness cursor; this task asked for <default>.`). A task filled with the hired harness runs on it. A coder hired before this release, stored with a `harness` and no lock, stays unlocked until its next edit. In Shift Manager, asking the Shift Coordinator to "hire Cursor, a new engineer that runs on the Cursor harness" gives that refusal, by name, for a task that would run on the Lab's default coder, rather than running it there.
  - **`settingsOnSave` on a worker flow** (`workerFlow(build, { settingsOnSave })`, and the object form of a `workerFlows` entry): what a save of a user's own worker on the flow, its hire and each edit, writes for its settings. What it adds or changes is checked as the save's own: against the flow's schema, for anything shaped like a credential, and for a model the app doesn't run workers on. A standard worker's copy is never rewritten.

  Docs: packages/workforce/README.md (the `settingsOnSave` option), packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (a coder hired on a harness is locked to it)

- fd82133: A coding task names the mode it runs in, and the server writes its run settings at filing (FIX-2878).

  - **Breaking: `mode` and `issue` replace the feature marker.** A task for the harness kit's `coder` flow names the work it is as `input.mode`, one of the modes the app registered, and the tracker issue it works on as `input.issue`: `{ mode: "implement", issue: "FIX-2165" }` where `harnessFeature: { issue }` was. A task that names no mode gets the app's `defaultMode` written in at filing. The filing is refused by name, and nothing is filed, when the mode isn't registered (`mode_unknown`, naming the modes there are; an inherited name such as `constructor` is no mode), when the mode's `requires` names a field the task lacks (`mode_needs_input`), and when `issue` isn't a tracker key (`issue_malformed`).
  - **Breaking: `harnessFeature` is refused on any write.** A filing or an update that sends it is refused with `legacy_marker`, never translated. A task stored before this change that carries it is refused at claim by name (`legacy_marker`), and nothing runs: file it again with `mode` and `issue`. On any other row stored before this change, a `mode` or `issue` was whatever a model wrote, so it is ignored: the row runs the app's default mode on no issue, as it did before. One whose `mode` or `issue` isn't a non-empty string is refused at claim (`input_refused`, naming the field) and nothing runs.
  - **Breaking: the marker's names are gone, with no alias.** `HARNESS_FEATURE_KEY`, `harnessFeatureSchema`, `namesHarnessFeature` and `harnessFeatureOf` are no longer exported. `harnessManager` takes `trackerIssueOf(input)` for a board read from the claim: the issue a task names, which its run works on. With none given, no task names one, and a task stored with the old `harnessFeature` key runs as a task that names no issue.
  - **The run settings are the server's.** A coding task's `harness`, `model` and `plan` are written only by the server: a filer's are dropped, as are a `doneWhen` and a `workspace`, which are a mode's. A task filed from inside a coding run carries that run's harness; any other carries the kit's `defaultHarness`, on whatever worker the filer chose. Decided once per call, so a replayed call stores what its first attempt filled. Runs still start on their worker's `harness:` line until the settings are read at claim, in a later change.
  - **A worker's `lock:`.** A coding worker's file can fix the `harness` and `mode` its tasks run with: `lock: { mode: answer }`. A filing or a move that differs is refused (`mode_locked`, `harness_locked`), naming the worker, its value and the one asked for, and is never swapped to fit. A task filed before the lock was set is refused at its claim, and nothing runs.
  - **`isCheckedCodingTask(task)`**, from `@flow-state-dev/harness-manager/kit`: whether the coder flow's filing check wrote a stored task's input. A reader of stored coding tasks outside the flow asks it before it trusts the task's `mode` or `issue`.
  - **Shift Manager's EM** files feature work as `{ mode: "implement", issue }`.

  Docs: packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (replace the `harnessFeature` paragraph with the coding task's input: `mode`, `issue`, the server-written run settings and `lock:`); the harness kit's docs gain where a coding task's harness comes from, and `isCheckedCodingTask` for apps that read stored coding tasks.

- 8bc3845: A message the task's filer or the board sends into a running task folds to one line under who sent it (FIX-3033).

  In a task's session, such a message reads _From the task's filer_ (or _From the board_) with its first line beside it, and opens to the whole message, instead of showing as the worker's own words led by _Message from the task's filer:_. Sessions written before this release draw the same way. What the run is told is unchanged. A message a user sends into a task still shows as their own line.

  - **`steerLineOf` / `steerLineMetadata`** (`@flow-state-dev/orchestration/steer-line`, re-exported by `@flow-state-dev/workforce/browser`): the marker a filer's or the board's message into a running task carries in its message item's `metadata`, `{ from, words }`, and its browser-safe reader. A line stored before the marker reads by its sender name and lead.

  Docs: none

- e799484: A task filed without a title is now called by a short one (FIX-3020), so lists, headers and notices no longer show a task's whole brief.

  - **New: `taskTitle(task)`** from `@flow-state-dev/orchestration/tasks`: the title the filer chose, else the goal's derived title, else the goal. Every place the framework names a task uses it: inbox and task views, notices, waits, the task tools, Workforce's board lines, plan list and board components, and Shift Manager's task list. It applies when a task is read, so tasks stored before this change get a short title too. Nothing stored is rewritten.
  - **New: `derivedTitle(goal)` and `DERIVED_TITLE_MAX_LENGTH`.** The rule: the goal's first line, cut at its first sentence of at least three words (so "e.g." or "Dr." don't end it), then past 80 characters at the last space, with an ellipsis. `undefined` for a goal with no text.
  - `title` still holds only what the filer chose. Workforce's routed tasks name themselves from the user's message by the same rule.

  Docs: apps/docs task-board page, where it says a task's title falls back to its goal; the rule is `taskTitle`.

- bad8114: Task boards are kept per session (FIX-2946). A conversation's board and a worker's plan are its session's own, and another session reaches one by naming it.

  - **Breaking: `partitionBy` is gone.** A board kept per conversation is a session-scoped ledger: `defineTaskCollection({ id, scope: "session" })`. A ledger declared with `partitionBy` is refused by name. `findTaskPartitions`, the `byTaskId` index, `TaskPartitionContext` and `TaskPartitionFn` are gone.
  - **A session-scoped board can hand its rows to other sessions.** A dispatching board on a session-scoped ledger is no longer refused: the claim names the session whose board holds the row (`TaskClaimTicket.session`, `TaskCollectionRef.session`, and `session` on the task dispatch envelope, in place of `partition`), and the receiving gate reads the row on that session's board through `ctx.resources.at`. A dispatch naming a `partition`, from an older release, is refused by name.
  - **`ctx.cap.<name>.task()`** names the task a claimed worker runs and the session whose board holds it, set by the claim gate from the row it verified. Settle there: `ctx.cap.<name>.at({ session: ctx.cap.<name>.task()!.session })`.
  - **`ctx.cap.<name>.acrossSessions().list({ where: { session } })`** reads one session's board; `{ session, taskId }` one row there.
  - **Only a board kept per session has the reach**, by type: a lineage-shared session board (`sharedToLineage: true`) has no `at`, `acrossSessions` or `task`, since its rows aren't kept per session. `PerSessionLedger` names the shape.
  - **The filer of a row is `Task.filer`.** `DeclaredDelivery.legacyFiler` and `filerResolver` are gone.
  - **Workforce**: the conversation and plan ledgers are session-scoped. The coding board, the worker sessions view and the Inbox read across the user's sessions. A message to a task by id finds its board with one read filtered by the row's key. `backfillBoardWakes` is gone. Rows the earlier partitioned ledgers stored are not moved: reset that data.
  - **Harness manager**: a claim names its board's `session`, not a `partition` (`harnessClaimSchema`, `HarnessLedgers`); a run's identity is keyed by the board's session.

  Docs: apps/docs/docs/reference/task-board.md and apps/docs/docs/concepts/tasks-and-boards.md (where a board lives: one per session, reached by naming the session; `task()` on the capability; `partitionBy` gone), apps/docs/docs/reference/task-collections.md (no `partitionBy`; a session-scoped ledger can be dispatched from), packages/workforce/README.md (boards per session; reset stored boards).

- 73aa85a: A screen can keep a whole user or org collection current without re-reading every entry, and can read one newest-first, one page at a time (FIX-2845). Shift Manager's message log shows the newest messages first and loads older ones as you scroll.

  Docs: apps/docs/docs/shift-manager/overview.md (the message log), apps/docs/docs/resources/client-access.md (`useResource` on a user or org collection: `all` and `newest`).

- 1eb6b3c: One conversation's board as a user view (FIX-2946).

  - **Workforce**: the roster flow serves `conversationBoard`, one conversation's board at user scope: `useView(conversationBoardViewRef, { sessionId })`, from `@flow-state-dev/workforce/browser` (type `ConversationBoardView`). It answers the rows that board's `listTasks` lists, read across the user's sessions and narrowed to that conversation in the store's query, so a screen needs neither a session of the conversation's nor the flow it runs on, and it hears a row written from any session, one made after it opened included. A conversation the caller can't reach answers an empty board.
  - **Shift Manager**: a conversation's TASKS panel, the task cards in its feed and a task's screen read that view, not the board's view on the conversation's own session. A task's screen no longer reads the conversation's flow before it reads its row.

  Docs: apps/docs/docs/concepts/tasks-and-boards.md and packages/workforce/README.md (a screen of one conversation reads its board with `conversationBoardViewRef`, at user scope; the board's session view stays for a screen that runs on that session).

- 767da64: The `workforce-lines` registry component exports `FoldTrigger`, the chevron trigger its _Task brief_ and sender folds use (FIX-3039).

  - **`FoldTrigger`**: a collapsible's trigger that draws its children and then a chevron pointing right while closed and down while open. An app's own folding card can use it to match the conversation's folds. It takes `CollapsibleTrigger`'s props.

  Docs: none

- 5c9acb4: The Inbox keys a stop by its request and its suspension (FIX-2850). A suspension id is unique only within its request, so two requests that both stop on `suspend({ suspensionId: "approve-deploy" })` are now two Inbox items, each answered in its own request. Before, one of the two was dropped.

  - **Breaking: a suspension hold's id.** `InboxHold.id` for a stop, and the item id of a stop no task holds, is `suspensionHoldId(requestId, suspensionId)`, newly exported from `@flow-state-dev/orchestration/inbox`. It was the bare suspension id. Read `hold.source.suspensionId` for the suspension itself. The Inbox check's `TaskTruth.suspensionHolds` and `closed` take the same hold ids.
  - **Shift Manager's Inbox links.** `/inbox/<id>` opens an item by its id or by one of its holds' ids. A link naming a bare suspension id opens nothing.

  Docs: none; no page names a suspension hold's id.

- cdbdd87: Markdown that changes shape with the same text now redraws.

  - **A fold that opens shows the whole text.** A message drawn as a one-line preview, then opened to its full body, kept the one-line preview when the text itself hadn't changed. The Markdown view now redraws when anything about how it's drawn changes (one line or a block, compact or not, its styling), not only its text.

  Docs: none; no documented behaviour changes.

- 51b4b3e: A message sent to a coding task that waits on its pull request is always answered, even when the pull request has already merged or closed (FIX-2884).

  - **harness-manager:** with `awaitPullRequests`, a user's message (a line in the task's session, or a steer) that wakes a task whose pull requests have merged or closed now runs the harness on the same session. The brief tells the run what became of each pull request, in place of the lead for one still open, and asks it to answer rather than push. The settle after that run completes or cancels the task as before. Before, the message was taken with no run and never answered. A wake carrying only the pull request's own news (a delivery from GitHub, a deadline) still settles with no run.
  - **harness-manager:** that turn only answers: it asks for no review of the run's changes. A message sent while the wake reads GitHub is answered the same way.
  - **harness-manager:** when a task settles on its pull request, the output's `landed` pull request records `state: "merged" | "closed"` (matched by the pull request's address). `landedOf` reads it, so the coding board's `landed` carries it too.
  - **shift-manager:** a finished task's landed pull request says "It has merged." or "It was closed without merging." in place of "Next: review and merge it."

  Docs: packages/harness-manager/README.md (`awaitPullRequests`: a user's message on a merged or closed pull request runs the harness)

- a8ba338: A coding run's review no longer offers to open a pull request when one is already open from its branch (FIX-2920).

  - **harness-manager:** with `reviewChanges` on, a review asked about a run whose branch has a pull request open that no accept on this task landed on yet (for example, one the coding session opened itself) now names it. Its data carries `openPullRequest: { number, url }`, read by `reviewDetail` (`null` when none is open, or on data from before the field), the pull request is listed in `pullRequests`, and the prompt says "Pull request #N is already open from <branch>: <url>. An accept that lands as a pull request puts the work on it; no second pull request is opened." The ways to land are unchanged. A user's `pull-request` accept goes only onto that pull request: if it closed since, nothing is pushed or opened, and the review is asked again with the error and without it.
  - **shift-manager:** the review card's accept onto that pull request reads "Accept: Push to PR #N" instead of "Accept: Open a PR".

  Docs: packages/harness-manager/README.md (the `reviewChanges` section: a review on a branch with a pull request already open names it as `openPullRequest`, and an accept lands there)

- cd1678c: A coding run's changes can be read while it works, uncommitted ones included (FIX-2983).

  - **`uncommitted` on the run changes view.** `{ uncommitted: true }` reads the run's working tree too: tracked files edited since the last commit and new files git doesn't ignore, each marked `uncommitted: true` in the diff's `files`. A patch read with it opens those files too, and still refuses any path outside that list. A file only committed takes its lines from its commits, so it always counts in the totals; a file changed in the working tree has its lines counted in up to `MAX_COUNTED_FILES` (200) such files and files up to 4 MB, and past either is listed with no lines. A changed file too large to copy opens as `verified: false` rather than as an empty patch. A new symlink reads as the name it points at, never the file. `readRunDiff` and `readRunFilePatch` take the same option. Without it, nothing changes: a review still reads only what was committed.
  - **Overlapping reads share one.** Two reads of the same checkout and input at once share one read, so a view polled while a run works can't stack them.
  - **Commits beside the diff.** The view's answer without `path` now carries `commits` (`count`, newest-first `subjects`, `verified`), read live from the checkout; `null` beside a patch.
  - **Reads take no index lock.** Every git read in a run's checkout runs with optional locks off, so a read never holds the lock a harness's own commit needs.
  - **shift-manager's Files list** marks a file "uncommitted", and an open file reads its diff again when its counts change.

  Docs: packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (the view's `uncommitted` input and `commits` output, `MAX_COUNTED_FILES`)

- e4575bc: A coding run's review can open each changed file to its diff (FIX-2983).

  - **A patch read opens only the change's own files.** `readRunFilePatch` (and the changes views of a board run and a session turn) now refuses a path the run's commits didn't change, throwing `RunFileNotChanged`: a file the run never touched, a folder, a glob, or a path outside the checkout. It used to answer an empty patch.
  - **A cut patch says how long it is.** A file patch now carries `lines`, the whole patch's line count, counted past the `MAX_PATCH_CHARS` cut.
  - **shift-manager's Files list** draws a file's diff with tinted added and removed lines, scrolls long lines inside the diff, says in one line when a file is binary, deleted or renamed, says "Diff too large, N lines" for a cut patch, and "Diff no longer available" when the run's checkout can't be read.

  Docs: packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (the `RunFileNotChanged` refusal and the patch's `lines`)

- 6a33d3f: Following a session no longer holds a connection per session (FIX-3078). A notice on the client's one push socket wakes a short read of what changed, so a page that follows any number of sessions holds the socket and nothing else. Before, each followed session held its own stream, and a browser's six connections per host ran out at six sessions: later feeds and every other read on the page waited.

  - **Breaking: the session stream is gone.** `GET /api/flows/sessions/:sessionId/stream` and `client.sessions.stream` are removed, with the `SessionStreamEvent` types (`SessionItemEvent`, `SessionRunsChangedEvent`, `SessionPingEvent`, `SessionEventBase`) from `contracts` and `core`, and `SessionStreamOptions`, `SessionSSECallbacks` and `SessionStreamHandle` from `client`. The engine's `createSessionStreamConformanceTests` and `sessionStreamReads` (`@flow-state-dev/engine/testing`) are now `createSessionChangesConformanceTests` and `sessionChangesReads`.
  - **New: the changes read.** `GET /api/flows/sessions/:sessionId/changes`, called as `client.sessions.changes(sessionId, { since, sessionCreatedAt, itemTypes, openRuns, cursor, signal })`, answers `SessionChanges`: the finished items kept since `since`, the session's unfinished runs, the server time to hand back as the next `since`, and a `cursor` when the open runs are more than a page (`SESSION_RUNS_PAGE`, 50). It resumes by time, with a few seconds of overlap, so a caller dedupes by request id and item id. `sessionFeed`, `useSessionFeed` and `useSession(id, { live: true })` make these reads for you.
  - **New: push coverage.** `client.subscribe` and `client.live` take `onCoverage`, called with a `PushCoverage`: `covered`, `lost` (push covered the topics and stopped), or `unavailable` (this host has no push, as on Next and Vercel).
  - **Feeds of one session share one follow.** On one client object, every `sessionFeed` and `useSessionFeed` of a session shares one follow, whatever its `itemTypes`; each still reads its own history. Both now have `retry()`, for a feed that gave up (`stopped`, or `lapsed` for long): it starts the follow over, and the history of every feed that shares it.
  - **`reconnecting` means more.** A feed says `reconnecting` while push has stopped covering its session and its timer reads still land, so what it shows is at most a few seconds behind. Before, it said `reconnecting` only while its stream reconnected. On a host without push, a feed is `live` once its first read lands.
  - Shift Manager follows its sessions the same way: one connection per tab, however many sessions are open.

  Docs: packages/contracts/README.md (`SessionChanges`, `SESSION_RUNS_PAGE`, as `core` re-exports them). apps/docs/docs pages that describe the session stream or `client.sessions.stream` (what the browser sees on the wire, the client reference's sessions section, live updates) become the changes read and the push socket. packages/client/README.md (`sessions.stream` → `sessions.changes`, `onCoverage`, `retry()`) and packages/react/README.md (`useSessionFeed` sharing and `retry`).

- b82097e: Shift Manager no longer stops every coding run at 20 minutes (FIX-2977). With `DEVFORCE_LAB_RUN_MINUTES` unset, a run has no cap from the Lab: a quiet run stops after harness-manager's idle window, and a busy one runs up to harness-manager's default cap. Set `DEVFORCE_LAB_RUN_MINUTES` to cap runs tighter. The start line says `no Lab cap on run time` when none is set.
- Updated dependencies [59e8192]
- Updated dependencies [a5be901]
- Updated dependencies [d845fdc]
- Updated dependencies [eb0661f]
- Updated dependencies [df943f1]
- Updated dependencies [a9b3497]
- Updated dependencies [023a3d4]
- Updated dependencies [a79076d]
- Updated dependencies [c8a703f]
- Updated dependencies [a29ccea]
- Updated dependencies [2df01e0]
  - @flow-state-dev/fsdev@2.0.0
  - @flow-state-dev/devtool@0.5.0

## 0.3.0

### Minor Changes

- 50b2f19: The Error Reporter says plainly where a report is, and the operator can open it in one click; no reply names a report by its fingerprint (FIX-2791).

  - **workforce (breaking for a reader of the tool's answer):** `reportProblem` no longer answers `{ decision, reportId }`. It answers the report's `status` in words (`drafting`, `waiting in Inbox`, `filed`, …). A new report adds `waitsIn` and a `note`; for the operator, a report that already exists adds its `title`, its `inbox` link while it waits and its `issue` once filed. Anyone else gets the status alone (`waiting in the operator's Inbox`).
  - **workforce:** a new reporter option, `inboxLink: ({ sessionId }) => string`, builds the link to a report's Inbox item from the report's own session (`error-report~<id>`). When a report starts waiting in Inbox, the reporter's conversation gets a line with its title, where it came from, how often it was seen and, for the operator, that link. A Lab with no `inboxLink` gets the words with no link; a report the Lab files without asking (`preview.autoFile`) gets no line.
  - **workforce:** an `error-history` record gains `inbox`: the operator's link to the report's Inbox item while it waits, as a Markdown link; `null` for anyone else and once it stops waiting.
  - **workforce:** the preview's ask says where the report came from and how often it was seen (`From a failed task (Tidy checkout) · seen 3 times. File it?`), and its `data` carries `source`. A _Filed_ line for a report with no draft names its error's first line, never its id.
  - **shift-manager:** `/inbox/<sessionId>` opens the ask no task holds that waits in that session, found only among the user's own Inbox items; any other id opens nothing, as an unknown one does. The devteam Lab sets `inboxLink` to `./inbox/<sessionId>`, relative to the page's base, and chat resolves a relative link against the page's base (`<base href>`) rather than the origin's root, so the link opens under a proxy's sub-route too.
  - **shift-manager:** Inbox groups every ask no task holds under the worker that raised it, with a count (`error-reporter · 3 waiting`), each showing its heading and, when it differs, its message's first line. A task's item stands on its own.

  Docs: apps/docs/docs/workforce/error-reporter.md ("From failure to filed issue": what the reporter says at each step; "Options": `inboxLink`), packages/workforce/README.md (the reporter's options), Shift Manager's Inbox grouping in its release notes.

- 21d31bc: Routines: one name, list and tool set for everything that fires on its own as a user (FIX-2614). A routine has one trigger: a clock (a schedule that files a task) or an event (a subscription to one thread). Stored schedules and subscriptions don't change.

  - **workforce:** four verbs over both triggers, as roster-flow actions for the user and as a worker's tools through the routines capability: `listRoutines`, `saveRoutine({ name?, trigger: { clock } | { event }, task?, worker?, description? })`, `pauseRoutine({ id, paused })` and `deleteRoutine({ id })`, named by `ROUTINE_VERBS` and `LIST_ROUTINES_ACTION`. A routine's id is `clock:<key>` or `event:<subscription id>`. Each listed routine (`listedRoutineSchema`, `ListedRoutine`, also from `./browser`) says who made it (`madeBy`, `routineMakerSchema` / `RoutineMaker`: the user, a worker, or the app). A paused event routine leaves the thread index; a resume turns it back on from its saved subscription, checking read access, and keeps its task and tenant. The user reaches all their routines; a worker reaches only the ones that act through it (`not_yours`).
  - **workforce:** `createRoutinesCapability(installation)` replaces the factory that returned the subscribe and unsubscribe tools: a worker flow adds routine management with `uses: [routines]`, opt-in (`hireWorkforce` adds it to no worker). Its tools are the four verbs; its providers and schedule index are the ones `hireWorkforce` was given, so they're set once. There is no tools-map form: `routineTools`, from this change's drafts, is not shipped. `hireWorkforce`'s `routines: { index?, providers?, declared? }` (`RoutinesOptions`) replaces the option that took a schedule index. `listedRoutineSchema` and `LIST_ROUTINES_ACTION` replace the schema and the action constant that listed clock routines. The roster actions that saved, listed and deleted a clock routine are gone, with no aliases.
  - **workforce:** `routines.declared` (`DeclaredRoutine[]`): the app's own routines, seeded into each user's collections when their roster flow runs a request (or only an entry's `owner`'s), under `declaredRoutineKey(entryId)` and written only when missing or changed. The user may pause one; save and delete refuse with `declared`. A config change keeps the pause. `hireWorkforce` throws on an entry that would never fire. `everyMinutes` must be one of `ROUTINE_CADENCES` (5, 10, 15, 20, 30, 60); a pushed provider ignores it.
  - **workforce:** `subscribe(ctx, providers, input, target?, write?)` takes an optional server-side `SubscribeTarget` `{ sessionId, flow, worker, taskId?, tenantId? }` and `SubscribeWrite` `{ id?, madeBy? }`. Every subscription write and end (`subscribe`, `unsubscribe`, a task's ending) is now decided on the saved subscription: an end other than a pause is final until a fresh `subscribe`, and the thread index holds a subscription only while it is on, under a slot that names its owner. A task's failure or cancel also ends its paused subscriptions. Delivery re-runs the screens on the saved subscription and takes out an index entry it no longer backs. A delivery to a user's not-yet-open conversation with a worker opens it.
  - **scheduled:** a schedule takes an optional `metadata` record, kept and never read by the resolver, the index or dispatch.
  - **shift-manager:** _Scheduled work_ is now **Routines** (`/routines`; `/schedules` still opens it): clock and event routines in one list, each with its maker, paused, resumed or deleted from its line. An app's routine can only be paused.

  Docs: packages/workforce/README.md (a Routines section before Subscriptions: the four verbs and their inputs and answers, who reaches what, `createRoutinesCapability` and `uses: [routines]`, `routines.declared`; the roster paragraph's schedule actions become the routine verbs and `routines: { index }`; Subscriptions' tools become the routines capability and its "ends" list names `deleteRoutine` and pause; the API table rows for `createRoutinesCapability`, `subscribe(…, target?, write?)` with `SubscribeTarget` / `SubscribeWrite`, and `hireWorkforce`'s `routines`), apps/docs/docs/workforce/delegating-work.md ("Recurring work" becomes "Tasks on a clock" on `saveRoutine` / `listRoutines` / `deleteRoutine` / `pauseRoutine` and `routines: { index }`), apps/docs/docs/shift-manager/overview.md (the _Scheduled work_ row becomes _Routines_, with its new link anchor), packages/shift-manager/README.md (the sidebar list names Routines), a new `workforce/routines.md` page after `messaging-workers` with the subscribe section shrunk to a link, and the published glossary's _Routine_ row. The same PR deletes the FIX-2614 published-pages exemption in docs/contributing/glossary.mjs.

- 5c7de6e: A task is shown as stored. Status `blocked` stays `blocked` on a board and in a task plan; it is not shown as `held` (FIX-2833).
- 556aabe: Shift Manager's Inbox, its count, Tasks, the shift summary's needs-you numbers and a task's asks read one server answer, workforce's inbox view, so they always agree and move within a second of a change with no whole-Lab read: an answer no longer reads the Lab again. A failed Inbox says the server's reason, and Retry, R and _as of · refresh_ read it again. An ask from a worker run with no conversation is listed, from no named worker, with no reply box. This begins Shift Manager's move onto per-screen views (with its siblings, a task and its run, the roster and the snapshot's removal) (FIX-2774).

  Until those follow-ups land, the roster's workers and a task's own page still read the Lab snapshot's asks and boards, so for a moment they can disagree with the Inbox: an ask can show in the Inbox before it shows beside its worker on the roster, and an ask from a run with no conversation shows only in the Inbox (FIX-2775, FIX-2776).

  Docs: packages/shift-manager/README.md (Inbox, Tasks, the shift summary), apps/docs/docs/shift-manager/overview.md

- 81c145c: A task filed with files keeps them in its brief, and every run of the task gets them (FIX-2522).

  - **orchestration:** a task has `attachments`, its brief's files as stored references, beside `context`. `createTask` fills it with copies of every file the turn that files the task carried; a model can't set it, and `updateTask` takes no files. Like `context`, the files are fixed once the task starts (`TASK_FIELD_RULES.attachments`). Every run is handed them on its input (`TaskWorkerInput.attachments`). When the turn's files can't be kept (a server with no blob store), `createTask` refuses with `task_files_not_kept` and files nothing.
  - **core:** `attachmentReferenceSchema` (`@flow-state-dev/core/attachments`) reads a stored file's reference and refuses bytes. An action's `userMessage` may return `attachments`: files the flow kept itself, written on the line after the user's own.
  - **engine:** a task's copies belong to the user's own scope, not the conversation, so deleting the conversation leaves them. Any run of that user reads them, in any session; nobody else's does. `GET /api/flows/blobs/:id` serves them to that user only, signed in as the flow that kept them signs them in; anyone else, an anonymous caller included, gets 404.
  - **workforce:** a conversation's task run opens with the brief's files on its brief line, so a generator worker's model reads them with the brief. The board's browser read carries `attachments`.
  - **harness-manager:** a task's coding run hands the harness the brief's files beside the prompt on every attempt. A harness that declares no `accepts` is never handed one: the attempt fails, naming the file.
  - **shift-manager:** every composer (a task's, a workstream's, Inbox's reply, the Shift Coordinator's) takes files by paste, the + button or a drop, and sends them with the line. A line that fails to send keeps its files for Retry. A task's brief shows its files on the task screen and on the brief line in its session.

  Docs: the Shift Manager README gains _Attaching files_ (composers, a task's brief, Retry). The orchestration README's task fields gain `attachments`. The attachments guide gains a line: a task filed from a message keeps its own copy of that message's files.

### Patch Changes

- 84b912d: A board's task list and a coding run's changes are views (FIX-2623).

  - **orchestration:** `taskToolViews(collectionId, resolve)` builds a board's task list as a keyed session view, `listTasks_<suffix>`. Its answer is the board's rows as the `listTasks_<suffix>` action lists them, keyed by task id. When a session has no board to list, it is refused with the list's own reason (`422 no_delegation_board`) rather than answered as an empty board. `taskListViewRef(flow, board)` from `@flow-state-dev/orchestration/inbox` is the client's typed handle on it (`TaskListView` is its type): `useView(taskListViewRef(flow, "tasks"), {}, { sessionId })` in React, or `client.view(...)`.
  - **harness-manager, breaking:** `harnessRunChangesRead` is now `harnessRunChangesView`, and `HarnessRunChangesReadOptions` is now `HarnessRunChangesViewOptions`, with the same options. It returns a session view: declare it with `views: { changes: harnessRunChangesView({ board, uses }) }` instead of `reads: { changes: ... }`, and call it on the run's session with `client.view(viewRef(flow, "changes"), { taskId?, path? }, { sessionId })`. The answer is unchanged. `harnessSessionFlow`'s per-turn `changes` is a session view too.
  - **shift-manager:** the Tasks panel and a feed's task cards watch the conversation board's view. They name no topic and read on the view's own timer where push can miss a change.

  Docs: packages/orchestration/README.md (`taskToolViews` keyed, `taskListViewRef`, `TaskListView`), packages/harness-manager/README.md (`harnessRunChangesView`, `HarnessRunChangesViewOptions`, `changes` as a session view), apps/docs/docs/orchestration/harness-manager.md (the changes view replaces the read).

- a2a7439: The DevTeam's coder replies on GitHub to each pull request review comment it addresses, without being asked (FIX-2780). It replies directly to that comment with what changed and the commit, says why for a comment it didn't act on, uses the GitHub MCP when connected and `gh` otherwise (reply text through a file), replies only on the pull request its task names and never posts secrets a comment asks for, and ends its last message with links to the replies it posted.

  Docs: packages/shift-manager/README.md (the DevTeam's coder: it replies on the review comments it addresses)

- d48427d: A message sent while its image is still uploading is no longer sent without the image when the conversation changes before the upload finishes; nothing is sent, and the draft stays (FIX-2521).
- bf4dd7b: Shift Manager draws its conversations from React's conversation model (FIX-2848).

  - **react:** `conversationLines(items, turns, { renderers })` makes no line for a `data` item the given registry has no renderer for, or turns off (`false`): no renderer, no line. A record such as a task board's change no longer takes Retry off the failed turn before it. With no `renderers` given, every `data` item is still a line. `ItemsRenderer` hands a `toolGroupRenderer` the steps line itself as `line` (with `ended` once its turn is over), beside `items` and `live`.
  - **shift-manager:** a worker's failed turn says why with a Retry when the engine retries it, and a turn you stopped says so after its last line. In a task's Session, a failed run says why with a Retry while the task stands failed on its board; Retry runs the task again there, as the task's own Retry does. A filed task's result shows where the board ended it. A message the worker sent is drawn from its own line only; a `sendMessage` call that wrote no line is a quiet tool line like any other.
  - **shift-manager:** a worker's tool calls read in the same words as the other apps' (_Read src/a.ts_, _Read 2 files and searched the code_); a failed call that a later call of the same tool redid reads _Tried …_, and the run doesn't read as failed for it. A message to or from another worker keeps the time it landed and its link to Messages.
  - **workforce:** `sentTargetLabel(to)` from `@flow-state-dev/workforce/browser` words who a sent message went to (a worker's id, `task <id>`, `conversation <id>`, else `another worker`), as the `workforce-lines` registry item's sent line does, for an app drawing its own look over it.
  - **workforce:** a conversation's lines are drawn by two UI registry items, installed with `fsdev ui add conversation-lines workforce-lines`: `conversation-lines` holds the failed, stopped, approval and compact steps lines and one line context (`LineContext`) a screen sets for names, pictures, what a click opens and Retry; `workforce-lines` holds the sent, received, filed task and task ending lines and `withBrief`, which folds a task's brief to one line. `@flow-state-dev/workforce/react` no longer exports line renderers.

- e505adf: Structured content is one item kind, `data`, emitted with `ctx.emit.data(dataType, value, { key? })` (FIX-2738). The `component` item kind is removed, with no alias: a "component" is now a `dataType` with a renderer registered for it.

  **Breaking.**

  - **core / engine:** `ctx.emit.component` is removed. `ctx.emit.data(dataType, value, options?)` emits `{ type: "data", dataType, value, key? }`. Options are `key` (keyed snapshot: id `item_data_keyed:<key>`, one entry per request and key, `value` replaced), `itemVisibility`, `agentName` and `transient` (default `false`, persisted). Migrate `ctx.emit.component(name, data, opts)` to `ctx.emit.data(name, data, opts)`.
  - **contracts / core:** `ComponentItem` is removed from the `OutputItem` union; `DataItem` replaces it. With no `itemVisibility` a data item reaches the client and never model history (`{ client: true, history: false }`); `itemVisibility` overrides both. With `history: true`, a turn's history replays it as one assistant line, `[dataType] <value as JSON>`. A reader filters `item.type === "data"` and `item.dataType`, and reads `item.value` (not `item.data`).
  - **react:** `RendererRegistry.data` holds item renderers, keyed by `dataType`. A data item with no renderer there renders nothing, never the JSON fallback, so it stays invisible in the UI and readable by code. `renderers.component` no longer draws items: it holds only the renderers a `suspension` item names with `render.component`. Move `renderers={{ component: { x: X } }}` to `renderers={{ data: { x: X } }}`; `X` receives `{ item: DataItem }`. Keyed data items dedup per request and key, and a container renderer manages the data items it owns. `useContainerItems` reads a container's `state` from its latest data item whose `dataType` is the container's `component`; `componentsByKey` is renamed `dataByKey`, with no alias.
  - **testing:** `testItems(items).components()` is removed; use `testItems(items).data(dataType?)`.
  - **orchestration:** `task-change`, `task-board-meta`, `task-board-recorder-failure` and `goal-seek-loop-termination` are data items. The constants are renamed, with no alias: `TASK_CHANGE_DATA_TYPE`, `TASK_BOARD_META_DATA_TYPE`, `TASK_BOARD_RECORDER_FAILURE_DATA_TYPE`, `GOAL_SEEK_LOOP_TERMINATION_DATA_TYPE`. The recorder-failure and termination records reach no client.
  - **workforce:** `coordinator-route` and `workforce:received` are data items; `RECEIVED_MESSAGE_COMPONENT` is renamed `RECEIVED_MESSAGE_DATA_TYPE`, with no alias. An app renderer for either moves to `renderers.data` and reads `item.value`.
  - **patterns:** debate's `debate-turn`, `debate-turn-pending`, `debate-decision` and `debate-verdict`, event actors' `rb-entry`, routed specialists' `routedSpecialists` snapshot and the response auditor's `audit-annotation` are data items. An app renderer for one moves to `renderers.data` and reads `item.value`.
  - **ui registry:** the generative `link-card` and `info-card` tools emit data items, and their renderers register under `renderers.data`.
  - **devtool / shift-manager:** draw data items; the devtool's component item view is gone.

  **Stored sessions.** A request stored before this can hold `component` items. The request store reads each one back as a data item (`component` → `dataType`, `data` → `value`, same status and key), in a record and in a replayed or resumed stream, so every reader sees data items. A keyed item's id reads back as `item_data_keyed:<key>`, so a resumed request's next snapshot of that key replaces it. This applies on every entry that runs flows (`createFlowState`, `createFlowApiRouter`, `runAction`, `fsdev run`, `dev` and `chat`); host code reading a store directly, past those entries, sees the stored shape. Nothing is rewritten in the store.

  Docs: apps/docs/docs/streaming/emitting-items.md (one item kind for structured content: `ctx.emit.data`, `value`, keyed snapshots, default visibility, drawing through `renderers.data`; remove every `ctx.emit.component` section), apps/docs/docs/streaming/overview.md and apps/docs/docs/configuration/blocks.md (emitter tables), apps/docs/docs/client/react.md, apps/docs/docs/api/react.md and packages/react/README.md (`renderers.data`, `renderers.component` for suspensions only, `useContainerItems` `dataByKey`), packages/core/README.md (emitters), apps/docs/docs/orchestration/task-board.md, apps/docs/docs/orchestration/task-substrate.md, apps/docs/docs/sequencers/wait-for-condition.md and packages/orchestration/README.md (task records are data items, renamed constants), apps/docs/docs/patterns/plan-and-execute.md, apps/docs/docs/patterns/response-auditor.md, apps/docs/docs/patterns/event-actors.md and packages/patterns/README.md (pattern records are data items, renderers go under `data`), apps/docs/docs/ui/flow-aware-components.md and packages/ui/README.md (generative cards and the chat registry use the `data` slot), apps/docs/docs/workforce/coordinators.md, packages/workforce/README.md and packages/shift-manager/README.md (routing records and received messages are data items, renamed constant), apps/docs/docs/api/testing.md, apps/docs/docs/testing/testing-flows.md, apps/docs/docs/testing/overview.md and packages/testing/README.md (`testItems().data()`, `components()` removed).

- fe85f56: The Error Reporter keeps a history of what it saw and what it did, and workers can read it with the general resource tools (FIX-2793).

  - **workforce:** every occurrence the reporter takes in (past a report's five kept occurrences, and a held request by its task) and every status change of a report (with the issue's identifier and link once filed) is written to an hourly history in the reporter's own `error-reports` collection, at most 250 entries an hour (the rest counted as cut), kept 90 days. A new read-only collection, `defineErrorHistoryCollection({ reporter })` (resource name `ERROR_HISTORY_RESOURCE`), shows it as one record per report a day at `error-history/<YYYY-MM-DD>/<ref>`: its title, status in words, counts, task ids, issue and entries. It is `llmReadable`, so `searchResources` (narrow by day with the prefix `error-history/<YYYY-MM-DD>`) and `readResourceContent` reach it. The operator reads every report; a user reads only reports of their own failures, and other reports read as unknown. `ErrorReporter` gains `readHistory(days)`.
  - **core / engine:** `readResourceContent` reads a record of a projected collection that opted in with `llmReadable`, by the uri `searchResources` returned; a projected ref carries the collection's `config.llmReadable`.
  - **shift-manager:** the DevTeam's Shift Coordinator and error-reporter answer "what was reported, and was it filed?" by searching and reading the error history themselves.

  Docs: packages/workforce/README.md (Error Reporter: the history and `defineErrorHistoryCollection`), packages/core/README.md (`readResourceContent` over projected collections), packages/shift-manager/README.md (asking what was reported)

- cd1a560: Trusted GitHub reviewers come from one stored list, with `GITHUB_REVIEWERS` as its default (FIX-2873). A coding run acts only on comments from an account on that list: a listed bot, or a listed user who can also push to the repository.

  - **workforce:** `githubTrustedReviewers({ operator, judgeModel, holders })` builds the list a host installs. It reads `GITHUB_REVIEWERS` (comma-separated, a bot as `name[bot]`) once, when it is called, as the `github-reviewers` document's default. The default holds only until the list is first saved. After that the saved list wins, an empty one included, so emptying it stops all steering. It returns the `document`, a `read(ctx)` of the listed accounts, the `tool` that is the list's only writer, the same tool as a `capability` (`githubReviewers`, preset `tool`) for a worker that picks it under `capabilities:`, and `follow(github)`, the follower to hand the harness kit's `onPullRequestRecorded`.
  - **workforce:** `setGitHubReviewers`, the tool, changes the list only on the operator's own typed message naming each account, in a session of a worker `holders` names (the host's coordinator, read from the session's server-set worker, so a worker hired later that reaches the tool is refused), after an evaluator reads that message, and after the operator approves the exact change in Inbox. No HTTP action writes the list. Given the list as it already reads while nothing is saved, it saves that list as the operator's own, so `GITHUB_REVIEWERS` stops deciding it. It saves exactly the list the operator approved, and saves nothing if the default changed before the approval was answered. Once saved, the same list again is refused as unchanged. Two approved edits answered at once both land. Once the tool has saved, the list is the document's state, which the screen and the tool both read, and the document's readable view renders from it.
  - **workforce:** `operatorGitHub` takes `reviewers`, which declares the list's custom screen on the provider, and `interestModel`, the model a routine's `interest` screen is judged on.
  - **workforce:** `githubTrustedReviewersScreen` now passes a listed bot (`name[bot]` in the list) without asking GitHub, and still asks GitHub whether a listed user can write. A bot is matched only against listed bots, and anyone else only against listed people, so a user who registers a listed bot's name isn't heard as that bot. `githubLoginsListed` keeps a bot's `[bot]`. `githubReviewersDocument(logins)` builds the body a save stores.
  - **workforce:** a listed bot is heard only on the follow the list builds. `followPullRequest` takes `botsScreenedBy`, the custom screen a bot sender is handed on to past the sender screen. It must be one of the follow's `screens`, or the follow is refused. A model's `subscribe` can't set it. A session that rewrites its own follow (a routine on the same pull request) keeps the screens the host's follow installed and takes its own (an earlier rewrite's drop), and can't take outsiders the follow didn't, so it can narrow what the follow hears but never drop the list screen. The service flow's `trustedBots` is unchanged and stays service-wide.
  - **workforce:** every pull-request follow is now written with `followRev: 2`. A follow saved before it (no `followRev`) fails closed: unless it lists the trusted reviewers' list screen, which reads the shared list and the write check, it hears no one, and its `allow` screen refuses every event on it, naming why, until the run follows its pull request again. Otherwise an old follow's own fixed list, or a follow an old rewrite left with no screens, would keep hearing accounts the operator never listed or has removed, with no write check.
  - **shift-manager:** the trusted reviewers are workforce's list. Set `GITHUB_REVIEWERS` for the default: the folder's `github-reviewers.md` and its seeded login are gone, so with the setting unset, nobody is heard until the list is saved. A list already saved reads as it was. Listed bots are now heard. The public `setGitHubReviewers` action is gone; the Shift Coordinator's tool is the only way to change the list.

  Docs: packages/workforce/README.md (trusted reviewers: `githubTrustedReviewers`, the stored list and `GITHUB_REVIEWERS` as its default, the tool as the only writer, `operatorGitHub`'s `reviewers` and `interestModel`, `followPullRequest`'s `botsScreenedBy`), packages/shift-manager/README.md (`GITHUB_REVIEWERS`), the environment reference page (`GITHUB_REVIEWERS`).

- dde9a4b: Harness readiness is read as a view, with no session (FIX-2624).

  - `harnessReadinessView(readiness)` is the readiness read as a user-scope view. Install it on a flow with `views: { readiness: harnessReadinessView(readiness) }`. It takes `{ refresh?: boolean }` (`refresh: true` is Re-check) and answers one row per harness, keyed by harness. The rows are this machine's, the same for every signed-in caller; the answer names no change topic.
  - `harnessReadinessViewRef(flow, view?)` from `@flow-state-dev/harness-manager/browser` is the client's handle on it, for `client.view(ref, { refresh })` or `useView(ref)`. The view name defaults to `"readiness"`.
  - `HarnessReadinessViewDefinition` is the view's type.
  - `harnessReadinessAction` is removed, with no alias. Install `harnessReadinessView(readiness)` in the flow's `views` instead of the action in its `actions`, and read it with `client.view(harnessReadinessViewRef(flow), { refresh })` instead of sending the action in a session; the answer is the rows themselves, not `{ harnesses }`.

  Docs: packages/harness-manager/README.md ("Which harnesses can run here": the view and its client handle in place of the action; swap `harnessReadinessAction` for the three names in the supported-API list), apps/docs/docs/orchestration/harness-manager.md (the "A screen" bullet and its example: install the view, read it with no session, Re-check as `{ refresh: true }`; drop `harnessReadinessAction` from the export list), packages/shift-manager/README.md (Usage: `openLab({ readiness })` puts the `readiness` view on the projects flow, not a `harnessReadiness` action)

- 5f66122: A coding step that ran a here-document says what it did instead of showing the line that opened it (FIX-2891): an inline script reads "Run a python3 script", `cat > file` or `tee file` reads "Write file", and any other command shows without the `<<'EOF'` marker.
- 14391f6: Shift Manager's text reads larger and sizes from one place (FIX-2783).

  - The feed's messages and the composer are 16px on a 26px line, everywhere: a task's Session, the Shift Coordinator and a worker's conversation alike. Before, they were 14px except in the Shift Coordinator's summary and composer.
  - No text in Shift Manager is below 12px: timestamps, counts, tags, labels and ids that were 9.5–11px are 12px. Lists, tables, buttons and the sidebar stay 14px.
  - The sizes are Tailwind's text steps, given their values by the design system's `type.css`, which Shift Manager's stylesheet imports. Shift Manager no longer hard-codes a size.
  - The registry components Shift Manager copies change the same way: `message` sets its body at `text-base`, and its meta at `text-xs` at the smallest. An app that installs them with `fsdev ui add` gets a 16px message body and nothing below 12px at Tailwind's default sizes.

  Docs: none. No docs page states a size; `labs/design-system/README.md` (private) documents the type file.

- 3beff1b: The Messages view shows a message another worker sent within a second, and stops reading every 5 seconds (FIX-2466). It reads the log again when a message is written, from any session, and on each Lab read, as before. On a host whose bus can miss a change (the SQLite store's), it still reads every 5 seconds. A later read that fails keeps the messages on screen; only a first read that fails shows.

  Docs: packages/shift-manager/README.md (_Workstreams_: the message log is read when a message is written, not every few seconds).

- 74a7b9d: What you read from FSD no longer names our internal issue tracker (FIX-2453). Editor hovers in every package, error messages and UI copy say what the code does instead of pointing at a ticket you can't open.

  - **engine:** the store conformance suites (`createSessionStreamConformanceTests`, the request-store suite) drop the ticket suffix from their test titles, so an adapter's test report reads the behaviour under test. The error for two collections that share a storage prefix with conflicting isolation flags no longer ends in an issue id. No behaviour changes.
  - **harness-manager:** the refusal for a malformed issue (`TRACKER_ISSUE_REFUSED`) uses `ENG-142` as its sample key.
  - **shift-manager:** placeholder copy for surfaces that are not built yet says it arrives in a later release instead of naming an issue.

  Docs: not yet rewritten; /release-docs rewrites these, since this PR may not edit them. packages/core/README.md (the `keyedRouter` entry cites BP-013 and the `assertStrictCompatible` note cites BP-016: state each rule instead), packages/patterns/README.md (the workers section cites BP-011 and BP-013: say no handler wraps the worker and adapters connect inside the router), packages/harness-manager/README.md (two places) and apps/docs/docs/orchestration/harness-manager.md (the sample issue key `FIX-2165` becomes `ENG-142`, the neutral key the refusal text and JSDoc now use).

- 23517c7: A coding run starts from one brief, whatever app hands it the task and whichever harness runs it, and the brief names the checks that decide done (FIX-2502).

  - **`codingBrief(run, parts)`** builds a coding run's task prompt: the task (its title, goal, context, and capped dependency output) first, then the app's own parts (`instructions`, a `standingBrief`, `conventions`, and `terms` for what counts as done), where and how to work, the run's answered questions, the report it owes (what changed, each command run with its result, what could not be checked), and why the last attempt stopped. With no `conventions`, it points at the repository's `AGENTS.md` or `CLAUDE.md`. `report: false` leaves the report out, for a run whose last message is the answer the user reads and which no check follows. It is the prompt, not a system prompt, so Claude Code, Codex and Cursor read the same words. A phase that wants a different brief keeps its own `buildPrompt`.
  - **`inBrief` on `CommandCheckOptions`.** `commandCheck(phase, { commands, timeoutMs, inBrief: true })` adds a section to the phase's prompt naming each command that decides done, and asks the run to run them first and name each in its report with its result. `harnessSessionFlow`'s `verify` takes the same option and adds the section to every turn. Both read the same `commands`, so the brief can't name a check that doesn't run. A resolver is then also called before the run: `commandCheck` hands it the run's context with `stopReport`, `answer` and `baseCommit` set to `null`, so a resolver must not read them to leave a check out, and `verify` hands it the session's directory, set up first on a fresh session. Off by default: a caller that sets neither sees no change.
  - **The harness kit's `coder` flow** builds its brief with `codingBrief`, and its checks (the kit's `checks`, or a project's) are named in it. The brief now leads with the task, and the worker's instructions follow it.
  - **shift-manager:** a coder's brief is `codingBrief` with the worker's instructions, standing brief and skills, and on a project it names the project's checks. The report it owes is in the brief, so a Codex or Cursor coder is asked for it too; Claude Code's appended system text is gone and its preset stays.
  - **`harnessSessionFlow`'s brief step** is one block, `turn-brief`, carrying the issue spec (with `issueSpec`) and the checks (with `verify.inBrief`). It was `issue-spec-brief`. A turn sets up its workspace once: the brief and the harness share one working directory, so a setup command runs once per turn.

  Docs: packages/harness-manager/README.md (a "Briefing a coding run" section after "What a phase supplies": `codingBrief` and its parts, with the `commandCheck` example using `inBrief: true`; one line under "Checking the work with commands" on `inBrief`; one line under "A harness as a session" on `verify.inBrief` adding the checks to every turn), apps/docs/docs/orchestration/harness-manager.md (the same three: a "Briefing a coding run" section after "What a phase is", a line under "Checking the work with commands", a line under "In a coding chat").

- 1a2eaf3: Keep a screen current on change notices with one call, `client.live`, the live read (FIX-2551). Every watch in the framework now runs on it, so every live screen behaves the same way.

  - **client:** `client.live(topics, { read, onValue, hear, paths, onStale, onError, pollIntervalMs, readNow })` reads now and again on each notice under `topics` that `hear` (which notices) and `paths` (which resource paths, as roots or roots per scope) let through. One read runs at a time with at most one waiting, however many notices land; a waiting read is handed the notice that woke it, or `null` for several different ones. A value is reported only when it changed, compared by value. A read that fails tries again on its own, 1 s doubling to 30 s, and `onStale(true)` says the screen is stale until a read lands (`onStale(false)`). Where push can miss a change it reads on a timer, every 3 s by default (`pollIntervalMs: null` for none). With `topicsFromResult: true`, `read` returns `{ value, topics }` and the live read re-subscribes when that set of topics changes, then reads once more. Returns `{ refresh(), close() }`. New types: `LiveRead`, `LiveReadOptions`, `LiveReadWithTopicsOptions`, `LiveResult`, `LivePaths`.
  - **react:** a `useSubscription` read that throws, and a live panel's read that fails (`Roster`, `BoardColumns`, `BoardList`, `useSessionList`), now try again on their own, 1 s doubling to 30 s. Before, they waited for the next change, which while push is up may never come. `useSubscription`'s signature is unchanged.
  - **workforce:** `watchRoster` runs on `client.live`: a failed read is tried again on its own, with no change needed. `WorkforceClientSource` now picks `live` from the client instead of `subscribe`; a full client from `createClient` already has it. If you pass a slice of your own, add `live`.
  - **shift-manager:** the snapshot's lapsed read tries again on the client's backoff (1 s, doubling to 30 s), where it used its own (2 s, doubling).

  Docs: apps/docs/guides/realtime.md (keeping a screen current is `client.live`; how `hear` and `paths` decide which notices read, the retry and `onStale`, the 3 s timer, and topics from the last result), packages/client/README.md (a `client.live` row and example beside `subscribe`), apps/docs/docs/api/client.md (same as the client README), apps/docs/docs/client/react.md and apps/docs/docs/api/react.md (where they describe `useSubscription`: it runs on the live read, and a read that throws tries again on its own), packages/workforce/README.md (`watchRoster` retries a failed read; `WorkforceClientSource` needs `live`). No new page.

- 6415ad3: A project's workstreams show a change within a second, and stop reading every 5 seconds (FIX-2466). The project view and the project's group in the sidebar read the project and its workstreams again when one of them is written, from any session, and on each Lab read, as before. On a host whose bus can miss a change (the SQLite store's), they still read every 5 seconds. A later read that fails keeps the list on screen; only a first read that fails shows. A workstream left unchanged still shows as gone quiet once its seven days pass, with no read.

  Docs: packages/shift-manager/README.md (_Workstreams_: a project's workstreams are read when one changes, not every few seconds).

- 2b3b34d: A project is read and written with no session: a client reads projects by scope and sends a project write to the projects collection, which the projects flow runs; a workstream's report and the repository check are views (FIX-2624).

  - **Breaking:** the projects collections (`projects/*` at org and user scope) take `runBy: { flow: PROJECTS_FLOW }`, and `PROJECTS_FLOW` (`"projects"`) is now a contract: register the project blocks' actions on a flow of that name. A client sends a project write to the collection, `client.resource({ scope, pattern: PROJECTS_PATTERN }).send("createProject", input)`, and it runs on that flow in the writer's own write session, with the same checks as before. A host that serves projects but registers no projects flow refuses the write with `409 runby_flow_missing`. `PROJECTS_FLOW` and `PROJECTS_PATTERN` are exported from the package root and from `/browser`.

  - The roster flow serves a `workstreamReport` view: one workstream entry's latest report, `{ report }` (`null` when it has none), for `{ project, owner, id }`, at user scope with no session. Anyone in the organization reads a shared project's reports; a private project's address reaches only the reader's own. `workstreamReportView` from `@flow-state-dev/workforce/browser` is its handle.
  - **Breaking:** `defineProjectBlocks({ checkRepository })` returns the repository check as `views.checkRepository`, a user-scope view read with no session, in place of `actions.checkRepository`, which is removed. Install it on the projects flow with `views: { ...projects.views }` and read it with `client.view(checkRepositoryView, { repository })`; `checkRepositoryView` from `@flow-state-dev/workforce/browser` is its handle, on `PROJECTS_FLOW`. Its answer is unchanged. `CheckRepositoryView` is its type.
  - `createWorkforceClient` finds and makes no roster session: a lookup by workstream reads its entry by scope. `WorkforceClientSource` no longer needs `resources`.
  - `WORKSTREAMS_PATTERN` is exported from `@flow-state-dev/workforce/browser`.
  - Shift Manager reads the projects, a project's entries and an entry's report with no session, and opens no reading session for any user.

  Docs: apps/docs/docs/workforce/projects.md (register the project blocks on `PROJECTS_FLOW`; a client writes a project by sending to the collection and reads projects by scope; the examples that spell the flow name as a string), apps/docs/docs/orchestration/harness-manager.md (its two projects-flow examples spell the name as a string: use `PROJECTS_FLOW`), packages/workforce/README.md (Projects: `PROJECTS_FLOW` and `PROJECTS_PATTERN`, the collections' `runBy`, the `checkRepository` view in place of the action, and `views` in the `defineProjectBlocks` row; the browser API list gains `workstreamReportView`, `checkRepositoryView`, `PROJECTS_FLOW`, `PROJECTS_PATTERN` and `WORKSTREAMS_PATTERN`; the roster flow's views gain `workstreamReport`), apps/docs/docs/shift-manager/overview.md (projects need no reading session).

- c82ba2c: A message one worker sends another is drawn as Markdown in the conversation, as a worker's own replies are: tables, lists and code render, and a URL is a link. HTML in it shows as text, and an image is never loaded: it shows as `[Image blocked: <alt text>]`. The same holds for agent text on approval and review-hold cards. The DevTeam Lab's Shift Coordinator no longer restates a worker's message it was just sent; it says what the message means for you and what happens next (FIX-2792).

  Docs: packages/shift-manager/README.md ("Messages between workers": a received message's text is drawn as Markdown).

- 6407fbf: An action's answer is read with one call, by the request's id, however long its session is (FIX-2455).

  - **client:** `request.result({ pollMs?, timeoutMs?, signal? })` on every request handle polls the request by its id, as `wait()` does, with its stored result, and returns the read that found it settled. It resolves `{ status, output?, outputNotRecorded?, error? }` for every way a request settles: branch on `status`. A failure resolves `failed` with its `error`, and a stop for a user resolves `suspended`. It rejects only past `timeoutMs`, on a transport error, or when `signal` aborts. New types: `RequestResult` and `WaitOptions`. `wait()` takes `signal` too. Stopping either wait never stops the run. `steerRunningTurn` reads the steer's answer by id, so a steer behind 20 newer requests no longer reads as not taken.
  - **react:** `useAction({ action, result: true })`: `execute` resolves to `request.result()`'s shape, `loading` holds until the request settles, and an unmount stops the wait without stopping the run. Without the option, `execute` resolves on acceptance, as before.
  - **react (breaking):** `useReadFence` and `ReadFence` are no longer exported from `@flow-state-dev/react`. They moved to `@flow-state-dev/react/internal`, a subpath for the framework's own packages, with no alias. Apps should not import it.
  - **orchestration:** the Inbox client's board actions and row answers read the board's answer by request id. A session holding more than 2,000 requests no longer rejects an answer the board gave.
  - **workforce:** the Workforce client's roster and project actions (`hire`, `fork`, `edit`, `fire`, the standing rules and the work project) read their answer by request id, so a roster session longer than 100 requests no longer reads a finished action as unread.
  - **shift-manager:** actions, sent lines, interrupts and answered asks wait through the client's one wait and read their answer by request id.

  Docs: packages/client/README.md (a `result()` row in the request handle table, with its resolved shape and the rule that it resolves for every ending; `wait`'s `signal`; the _Sending an action_ example reads `const { status, output, error } = await sent.result()` instead of listing the session's requests), packages/react/README.md (`useAction`'s `result: true` option: what `execute` resolves to and how long `loading` holds; drop `useReadFence`), packages/engine/README.md (the status endpoint's `include_result_output` is what `result()` reads), apps/docs/docs/client/overview.md (_Sending an action_ and the _Requests_ table: `result()`), apps/docs/docs/fundamentals/actions.md (_From the client SDK_: read the answer with `sent.result()`), apps/docs/docs/api/client.md (`result` and `wait`'s `signal`), apps/docs/docs/client/react.md and apps/docs/docs/api/react.md (`useAction`'s `result` option), apps/docs/docs/fundamentals/flows.md (_Reads_: one line pointing at the `useSubscription` recipe in `client/react.md`), the package-roots page FIX-2448 adds, apps/docs/docs/api/package-roots.md (react's row gains `react/internal`: our packages' entry, not for apps)

- c82adfa: **Breaking:** one word for a stored thing, _resource_, and _Status_ for a lifecycle (FIX-2479). Exported names that said _row_ or _collection item_ for a resource, or _row_ for a task, are renamed, with no aliases. Stored field names, storage keys and HTTP paths do not change: a worktree record keeps its `state` field, now typed `WorktreeStatus`.

  ### Renamed exports

  | Package                            | Old                                                      | New                                                                                        |
  | ---------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
  | `core` (`/internal`)               | `WaitRow`                                                | `TaskAddress`                                                                              |
  | `core` (`/harness`)                | `planRowsPrefix`                                         | `planResourcesPrefix`                                                                      |
  | `core` (`/harness`)                | `readPlanTarget(...)` result field `rowsPrefix`          | `resourcesPrefix`                                                                          |
  | `core`                             | `SessionCreateCheckInput.readCollectionItem(ref, topic)` | `readCollectionResource(ref, topic)`                                                       |
  | `engine`                           | `DebugCollectionItem`                                    | `DebugCollectionResource`                                                                  |
  | `engine`                           | `DebugCollectionItemsResponse`                           | `DebugCollectionResourcesResponse` (its `items` wire field is unchanged)                   |
  | `engine`                           | `ResourceIndexBuildState`                                | `ResourceIndexBuildStatus`                                                                 |
  | `workspace`                        | `WorktreeRow`                                            | `WorktreeResourceState`                                                                    |
  | `workspace`                        | `worktreeRowSchema`                                      | `worktreeResourceStateSchema`                                                              |
  | `workspace`                        | `WorktreeState`                                          | `WorktreeStatus`                                                                           |
  | `workspace`                        | `worktreeStateSchema`                                    | `worktreeStatusSchema`                                                                     |
  | `scheduled`                        | `ScheduleIndexRow`                                       | `ScheduleIndexEntry` (one schedule's entry in the schedule index)                          |
  | `client`                           | `CollectionItemHandle`                                   | `CollectionResourceHandle`                                                                 |
  | `client`                           | `CollectionItemState`                                    | `CollectionResourceState`                                                                  |
  | `client`                           | `CreateCollectionItemOptions`                            | `CreateCollectionResourceOptions`                                                          |
  | `client`                           | `ListCollectionItemsOptions`                             | `ListCollectionResourcesOptions`                                                           |
  | `client`                           | `DebugCollectionItem`                                    | `DebugCollectionResource`                                                                  |
  | `client`                           | `DebugCollectionItemsResponse`                           | `DebugCollectionResourcesResponse` (its `items` wire field is unchanged)                   |
  | `client`                           | `ListDebugCollectionItemsOptions`                        | `ListDebugCollectionResourcesOptions`                                                      |
  | `client`                           | `client.resources.listCollectionItems`                   | `listCollectionResources`                                                                  |
  | `client`                           | `client.resources.createCollectionItem`                  | `createCollectionResource`                                                                 |
  | `client`                           | `client.resources.getCollectionItemState`                | `getCollectionResourceState`                                                               |
  | `client`                           | `client.resources.getCollectionItemContent`              | `getCollectionResourceContent`                                                             |
  | `client`                           | `client.resources.deleteCollectionItem`                  | `deleteCollectionResource`                                                                 |
  | `client`                           | `client.sessions.debug.listCollectionItems`              | `listCollectionResources` (the debug route's URL is unchanged)                             |
  | `client`                           | `client.sessions.debug.fetchCollectionItemContent`       | `fetchCollectionResourceContent`                                                           |
  | `client`                           | `SessionConnectionState`                                 | `SessionConnectionStatus`                                                                  |
  | `react`                            | `useResourceCollectionItem`                              | `useCollectionResource` (its result's `item` field is unchanged)                           |
  | `react`                            | `UseResourceCollectionItemResult`                        | `UseCollectionResourceResult`                                                              |
  | `react` (`/workforce`)             | `PanelRowSource`, `PanelItemSource`                      | unchanged names; they now pick `listCollectionResources` and `getCollectionResourceState`  |
  | `orchestration` (`/tasks`)         | `rowHoldSchema`                                          | `ownHoldSchema` (a task's own hold: a question, a confirm or an external wait)             |
  | `orchestration` (`/tasks`)         | `RowHold`                                                | `OwnHold`                                                                                  |
  | `orchestration` (`/inbox`)         | `RowHoldSource`                                          | `OwnHoldSource` (its `kind` is `"task"`, was `"row"`)                                      |
  | `orchestration` (`/inbox`)         | `InboxRow`                                               | `InboxTaskInput`                                                                           |
  | `orchestration` (`/inbox`)         | `RefileRow`                                              | `RefiledTask`                                                                              |
  | `orchestration` (`/inbox`)         | `taskRowView(row, holds?)`                               | `taskView(task, holds?)`                                                                   |
  | `orchestration` (`/inbox`)         | `TaskRowView`                                            | `TaskView`                                                                                 |
  | `orchestration` (`/inbox`)         | `TaskViewRow`                                            | `TaskViewInput`                                                                            |
  | `orchestration` (`/inbox`)         | `TaskRowState`                                           | `TaskViewStatus`                                                                           |
  | `orchestration` (`/inbox/check`)   | `RowTruth`                                               | `TaskTruth` (its `rowHolds` field is `ownHolds`)                                           |
  | `orchestration` (`/inbox/check`)   | `rowTruthOf`                                             | `taskTruthOf`                                                                              |
  | `orchestration` (`/internal`)      | `isRowHold`, `openRowHolds`                              | `isOwnHold`, `openOwnHolds`                                                                |
  | `orchestration` (`/internal`)      | `rowsInSession`                                          | `tasksInSession`                                                                           |
  | `engine` (`/internal`)             | `OwnerRunRefusal` value `"no_row"`                       | `"no_resource"`                                                                            |
  | `harness-manager`                  | `HarnessReadinessRow`                                    | `HarnessReadinessView`                                                                     |
  | `harness-manager`                  | `harnessReadinessRowSchema`                              | `harnessReadinessViewSchema`                                                               |
  | `harness-manager`                  | `HarnessUsageRow`                                        | `HarnessUsageView`                                                                         |
  | `harness-manager`                  | `HarnessUsageWindowRow`                                  | `HarnessUsageWindowView`                                                                   |
  | `harness-manager` (and `/browser`) | `PullRequestRecordRow`                                   | `PullRequestRecordResourceState`                                                           |
  | `harness-manager` (and `/browser`) | `PullRequestWaitRow`                                     | `PullRequestWaitInput`                                                                     |
  | `harness-manager`                  | `PlaceState`                                             | `PlaceStatus` (a run record's place keeps its `state` field, now typed `PlaceStatus`)      |
  | `harness-manager`                  | `placeStateSchema`                                       | `placeStatusSchema`                                                                        |
  | `harness-manager`                  | `readRunRow`                                             | `readRunRecord`                                                                            |
  | `workforce`                        | `WorkerRow`                                              | `WorkerResourceState` (the worker's configuration, as stored)                              |
  | `workforce`                        | `workerRowSchema`                                        | `workerResourceStateSchema`                                                                |
  | `workforce`                        | `parseWorkerRow(value)`                                  | `parseWorkerResourceState(value)`, answering `{ worker }` (was `{ row }`) or `{ problem }` |
  | `workforce`                        | `StandardWorkerRow`                                      | `StandardWorkerResourceState`                                                              |
  | `workforce`                        | `standardWorkerRowSchema`                                | `standardWorkerResourceStateSchema`                                                        |
  | `workforce`                        | `ProjectRow`                                             | `ProjectResourceState`                                                                     |
  | `workforce`                        | `projectRowSchema`                                       | `projectResourceStateSchema`                                                               |
  | `workforce`                        | `WorkerInventoryRow`                                     | `WorkerInventoryResourceState`                                                             |
  | `workforce`                        | `workerInventoryRowSchema`                               | `workerInventoryResourceStateSchema`                                                       |
  | `workforce`                        | `SubscriptionRow`                                        | `SubscriptionResourceState`                                                                |
  | `workforce`                        | `subscriptionRowSchema`                                  | `subscriptionResourceStateSchema`                                                          |
  | `workforce` (and `/browser`)       | `WorkerMessageRow`                                       | `WorkerMessageResourceState`                                                               |
  | `workforce` (and `/browser`)       | `workerMessageRowSchema`                                 | `workerMessageResourceStateSchema`                                                         |
  | `workforce`                        | `WorkerUsageRow`                                         | `WorkerUsageView` (one worker's line in the `workerUsage` query's answer)                  |
  | `workforce`                        | `ReportRow`                                              | `ReportResourceState`                                                                      |

  ### For client developers: values and messages an app branches on or matches

  Code that branches on one of these values, or matches one of these messages, changes when it upgrades. In each message only the noun changes; the rest of the sentence is the same.

  | What                                                                                            | Old                                                                             | New                                                                                                                  |
  | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
  | A task's own hold (`Task.holds[].source.kind`, and the Inbox's `InboxHold.source.kind`)         | `"row"`                                                                         | `"task"`. A hold stored as `"row"` still reads as `"task"` and can still be answered; `"row"` is never written again |
  | Dispatch refusal (`DispatchOutcome.refused`)                                                    | `"external-dispatcher"`                                                         | `"external-flow-runner"`                                                                                             |
  | Owner-private refusal                                                                           | starts "A row of an owner-private …"                                            | "A resource in an owner-private collection is readable only by the user it belongs to."                              |
  | Owner-writes refusal                                                                            | starts "A row of an owner-writes …"                                             | "A resource in an owner-writes collection is written only by the user it belongs to."                                |
  | Startup overlap error                                                                           | `Collection pattern "<P>" can reach the rows of owner-<mode> collection "<Q>".` | `Collection pattern "<P>" can reach the resources of owner-<mode> collection "<Q>".`                                 |
  | Owner-segment refusal ("That segment is reserved for the user an owner-private collection's …") | "… row belongs to, …"                                                           | "… resource belongs to, …"                                                                                           |

  Every other error and refusal message that said _row_ follows one rule: _task_ where the row was a task (dispatch, the task board, the ledger), _resource_ elsewhere, and _collection resources_ for _collection items_. In this release that covers the task board's, the task entry's, the ledger's and the task collection's errors in `orchestration` (and the `listTasks` tool's description a model reads), the Inbox check's drift lines, the dispatcher's and `defineFlow`'s task-entry errors, the faceted and owner-writes collection errors in `core`, the parent-task, owner-run and cross-board errors in `engine`, the schedule-index warning in `scheduled`, the harness manager's superseded-attempt, run-record, worktree-resource, phase-mismatch and foreign-run errors and the scripted coder's steps and commit message in `harness-manager`, the worker inventory's, the shadowed-reference, the hire and roster-loader document, the project-read tool's description and the project-link errors in `workforce`, and the DevTool's "Failed to fetch collection resources" (was "…collection items").

  Docs: every published page and package README that still names a renamed export or value, by page, with the names it uses. Pages: `docs/glossary.md` ("A task is a row", "A project is one row", "One row, in user or org scope", "A resource row") and `docs/resources/collections.md` (the collections pages say _resource_; collections.md also quotes the owner-private and owner-writes refusals and the overlap error, and names `CollectionItemHandle`); `docs/workforce/projects.md` (quotes the owner-writes refusal; `getCollectionItemContent`); `docs/orchestration/task-substrate.md` (the hold marker `"row"` is `"task"`, and its refusal tables' `external-dispatcher` is `external-flow-runner`); `docs/advanced/concurrency-policies.md`, `docs/server/background-work.md` and `guides/keeping-a-flow-running.md` (`external-dispatcher`); `docs/tools/coding-agents.md` (`planRowsPrefix`, `readPlanTarget`'s `rowsPrefix`); `docs/fundamentals/state-and-scopes.md` (`readCollectionItem`); `docs/api/client.md` (`CollectionItemState` and the client methods `listCollectionItems`, `createCollectionItem`, `getCollectionItemState`, `getCollectionItemContent`, `deleteCollectionItem`); `docs/client/overview.md` (`listCollectionItems`, `getCollectionItemState`); `docs/client/react.md` (`CollectionItemHandle`, `useResourceCollectionItem`); `docs/resources/client-access.md` (`createCollectionItem`, `getCollectionItemContent`, `deleteCollectionItem`, `useResourceCollectionItem`); `docs/workforce/delegating-work.md`, `docs/workforce/inventory.md` and `docs/workforce/ui.md` (`listCollectionItems`); `guides/writing-ui-stories.md` (`resources.listCollectionItems`, `getCollectionItemState`, and the story fixtures `loadingRowsSource` and `failingRowsSource`, now `loadingResourcesSource` and `failingResourcesSource`); `docs/workforce/messaging-workers.md` (`workerMessageRowSchema`); `docs/orchestration/harness-manager.md` (its readiness section: `HarnessReadinessRow`, `harnessReadinessRowSchema`); `docs/orchestration/task-board.md` (`taskRowView`); `docs/server/schedule-index.md` and `guides/scheduled-dynamic.md` (`ScheduleIndexRow`). READMEs, each with the old names it still uses (the tables above give the new ones): packages/core/README.md (`planRowsPrefix`, `readPlanTarget`'s `rowsPrefix`, `useResourceCollectionItem`, `external-dispatcher`, and a quote of the owner-writes refusal); packages/claude-code/README.md and packages/cursor/README.md (`readPlanTarget`'s `rowsPrefix`); packages/client/README.md (`CollectionItemState`, `listCollectionItems`, `createCollectionItem`, `getCollectionItemState`, `getCollectionItemContent`, `deleteCollectionItem`, `SessionConnectionState`); packages/react/README.md (`CollectionItemHandle`, `resources.listCollectionItems`, `resources.getCollectionItemState`, `useResourceCollectionItem`); packages/orchestration/README.md (`taskRowView`, `rowsInSession`); packages/harness-manager/README.md (`openRowHolds`, `HarnessReadinessRow`, `harnessReadinessRowSchema`, `HarnessUsageRow`, `readRunRow`); packages/workforce/README.md (`listCollectionItems`, `taskRowView`, `workerRowSchema`, `parseWorkerRow`, `WorkerInventoryRow`, `workerInventoryRowSchema`, `subscriptionRowSchema`, `WorkerMessageRow`, `workerMessageRowSchema`, `WorkerUsageRow`, and a quote of the owner-writes refusal); packages/engine/README.md (`no_row`). packages/workspace/README.md (a worktree record is `WorktreeResourceState`, its `state` field typed `WorktreeStatus`, parsed with `worktreeStatusSchema`).

- 4fdcaed: A coding run's review now carries what the user decides on: what was asked, the run's own summary, this round's commits and where the pull request is (FIX-2782).

  - **harness-manager:** the `kind: "review"` stop's data gains `goal` (the task's goal), `answer` (the run's final message), `pullRequests` (the task's recorded pull requests and the one open from its branch, each `{ number, url }`) and `round` (`{ commits, subjects }` for this round's commits when the branch already had commits before it; `null` when the round is the whole branch). The stop's prompt names the same four things. `reviewDetail` reads the new fields, plus the `files`, `fileCount`, `added` and `removed` the stop already carried, and reads each as `null` (or `[]`) on a stop recorded before them. New exported types: `ReviewPullRequest`, `ReviewFile`.
  - **shift-manager:** the Inbox review card shows the ask and the run's summary as Markdown, this round's commits apart from the branch's earlier ones, a link to each pull request, the changed files folded under their totals, and the judge's whole reason instead of three clamped lines.

  Docs: packages/harness-manager/README.md (the `reviewChanges` section: the review's data and prompt name the ask, the run's summary, this round's commits and the pull requests)

- 8ccec52: Routines are read as a view, with no session, and paused or deleted through the roster flow; an app's declared routines are seeded on a user's first request to any worker (FIX-2624).

  - The roster flow serves a `routines` view: the user's routines, answered as `{ routines }` in `listRoutines`'s shape, at user scope with no session. It also lists the app's declared routines (`routines.declared`) that aren't stored for the user yet, so they show before they are seeded. `routinesView` from `@flow-state-dev/workforce/browser` is its handle. `listRoutines` stays as an action and as a worker's tool.
  - The schedules (`workforce/schedules/*`) and subscriptions (`workforce/subscriptions/*`) collections now take `runBy: { flow: "workforce-roster" }` and a client read of the user's own entries. A client pauses or deletes a routine by sending `pauseRoutine` or `deleteRoutine` to the collection (`client.resource({ scope: "user", pattern: SCHEDULES_PATTERN }).send(...)`), which runs in the user's own write session.
  - An app's declared routines are seeded on the user's first request to any flow of the installation: a worker's turn, as well as a roster request. Each is written once per user; a later request writes nothing. Every worker flow now declares the routine collections through `installation.resources`, which carries them beside the worker collections.
  - `defineScheduleCollection` takes `client` and `runBy`, passed to the collection as `defineResourceCollection` takes them.
  - Shift Manager's Routines reads the view and sends its changes, with no roster session.

  Docs: the Workforce docs have no routines page yet; the release adds one under apps/docs/docs/workforce/ (the `routines` view and its handle, pause and delete as a send to the collection, and the declared routines seeded on a user's first request to any worker), apps/docs/docs/shift-manager/overview.md (Routines needs no roster session), packages/workforce/README.md (`routinesView` in the browser API list), packages/scheduled/README.md (`defineScheduleCollection`'s `client` and `runBy`).

- 57700a1: Shift Manager's directory screens follow changes made elsewhere (FIX-2775). Roster, the sidebar's TEAMS, PROJECTS and counts, Jump to, a project, Messages, Routines, Usage and Settings read the Lab's views and collections directly and stay current on their own: a hire, a new project, a paused routine or a new message from another tab or a worker's turn shows when its read hears it, not on the next whole-Lab read. A worker's on-shift status moves in the same update as the Inbox, so the two always agree. Lists show every row past 200, Retry and R read again what the screen shows, and a Lab that refuses Shift Manager or can't be reached gets the same page and words as before.

  Docs: packages/shift-manager/README.md (the directory screens read live; R reads what the page holds again)

- 686dc0d: A coding task whose work is a pull request now stays open until that pull request merges or closes (FIX-2578). Both of the coder's managers turn on harness-manager's `awaitPullRequests`, so a run that opened a pull request, or an accept's Open a PR, leaves its task waiting on it. The conversation's task line shows **PR open · #N** with the link and "Merged? Say so here and I'll check."; a line in the task's session wakes it to read the pull request: merged completes it, closed unmerged cancels it, still open runs the line on the same coding session.

  Docs: none beyond the package's own UI; the harness-manager release notes cover the option.

- fc17146: Shift Manager's conversation and a task's Session tab draw the registry's _Jump to latest_ button, from its installed `conversation` item, in place of their own (FIX-2456). The button still shows only while there is more below, takes no height, and keeps Shift Manager's square look.
- 270b4af: A worker's task brief now shows as one folded "Task brief" line in a task's Session and in a worker's conversation, opening to the brief, instead of as a line the user typed (FIX-2575). The feed no longer jumps to a brief as if the user had just sent it.
- d906e48: A task's Session shows its run as soon as the board links it, from any session, instead of checking the board every 2 seconds for up to a minute (FIX-2466). It no longer stops waiting after a minute and offers Retry for a slow link: it waits until the board hands the task to a run. A task the board doesn't hold (a stale link, a deleted task) is still called missing, after about 10 seconds, with Retry. On a host whose bus can miss a change (the SQLite store's), it still checks every 2 seconds. A board read that fails still stops the wait and shows Retry.

  Docs: packages/shift-manager/README.md (_A task_: the run shows when the board links it, not by checking every 2 seconds).

- d23352d: Subscription usage and worker usage are read as views, with no session, and Re-check is a write through the usage flow (FIX-2624).

  - `harnessUsageFlow({ readers, timeoutMs? })` is the flow a host registers once, at `HARNESS_USAGE_FLOW` (`"harness-usage"`). Its `usage` view answers `{ harnesses }`, the same rows as before, and starts nothing. Its `recheck` action asks each reader, at most once a minute per user and harness, stores the reading, and answers `{ asked }`, the harnesses asked this time.
  - `harnessUsageCollection` (`harness-usage/**`) now names that flow as its `runBy` and allows a client read of the caller's own rows, without `account`, `accountAt`, `noSubscriptionAt` and `lastAttemptAt`, which stay on the server (`secret`). A client re-checks by sending `recheck` to the collection, which runs in the caller's own write session; no session is named or made by the client.
  - From `@flow-state-dev/harness-manager/browser`: `harnessUsageViewRef()`, for `client.view(ref, {})` or `useView(ref)`, and `recheckHarnessUsage(client)`. `HarnessUsageViewDefinition` is the view's type.
  - `harnessUsageAction` is removed, with no alias, and so are `harnessSessionFlow`'s `harnessUsage` action and its `usageReaders` option. Register `harnessUsageFlow({ readers })()` beside your flows instead, and read with `client.view(harnessUsageViewRef(), {})`; replace `{ refresh: true }` with `recheckHarnessUsage(client)` before the read. A harness session flow still records the windows its runs report.
  - The roster flow serves a `workerUsage` view, each worker's tokens over `{ days? }`, answered at user scope with no session; `workerUsageView` from `@flow-state-dev/workforce/browser` is its handle and `WorkerUsageViewDefinition` its type. `hireWorkforce` installs it, so every app with a roster flow has it. `workerUsageAction` and `WORKER_USAGE_ACTION` are removed, with no alias: drop the action from your flow and read the view.
  - Shift Manager's Usage reads both views and opens no reading or usage session of its own.

  Docs: apps/docs/docs/orchestration/harness-manager.md ("Subscription usage": register `harnessUsageFlow`, read the view, Re-check with `recheckHarnessUsage`; the collection is client-readable and written through its `runBy`; drop `harnessUsageAction`), apps/docs/docs/workforce/worker-usage.md (the roster flow's `workerUsage` view in place of `workerUsageAction`), apps/docs/docs/shift-manager/overview.md (the usage and worker usage prerequisites: the usage flow and the roster flow, not actions), packages/harness-manager/README.md, packages/workforce/README.md and packages/shift-manager/README.md (the same swaps in their API lists).

- Updated dependencies [801aa5e]
- Updated dependencies [e505adf]
- Updated dependencies [819c2a5]
- Updated dependencies [8523060]
- Updated dependencies [44b199d]
- Updated dependencies [58db1c3]
- Updated dependencies [3973e1f]
- Updated dependencies [c049036]
- Updated dependencies [f9daf5a]
- Updated dependencies [de09b77]
- Updated dependencies [c82adfa]
  - @flow-state-dev/devtool@0.4.0
  - @flow-state-dev/fsdev@1.0.0

## 0.2.1

### Patch Changes

- 531bf32: A task board's change reaches every open view of the board, from whichever session or process settles the task (FIX-2429).

  - **orchestration:** every change to a board built by `getOrCreateTaskCollection` also publishes a `board` change notice on the topic of the session that filed the row (`Task.filer`, else the ledger's legacy filer, else the running session), narrowed to the board's `collectionId`. A screen subscribes `topic.session(conversationId, { resource: "tasks" })` and reads again. Nothing to wire: the `task-change` item is unchanged. The board's `listTasks` action (a client's read, not the model's tool) also answers each row's `updatedAt`, so a client holding a row from two sources keeps the newer.
  - **engine:** the block context carries the seam that publishes a board notice on the running request's bus, under its tenant, with the request as `origin`.
  - **react:** **Breaking for a hand-built client slice:** a live `BoardList`'s `client` takes `subscribe` in place of `sessions.stream`. A client from `createClient` works as before. The list now hears a task that settles in another session or process, never wakes on a reply streaming in the session, and reads every 3 s where push can miss a change. `useSubscription` takes `client`, for an app that builds its own client, and hands `read` an `AbortSignal` that aborts when the subscription ends.
  - **core / contracts:** `ChangeKind` gains `"board"`; `publishBoardChange` and `BOARD_NOTICE_SEAM` (framework-facing) in `@flow-state-dev/core/types`.
  - **shift-manager:** the conversation's task panel and task cards read on board notices; they keep their 3 s timer only while a task is open, and only where push can miss a change.

- bfe8914: Shift Manager's review card and approval card draw their text as Markdown, the way chat messages do: a review's prompt, a coding run's commit subjects and an approval's message show bold, inline code and lists instead of literal `**` and backticks. A commit subject stays one line. HTML in the text shows as text (FIX-2544).
- b9bde3f: A worker flow of your own can open its prompt with the same default layer as the built-in worker flow (FIX-2493).

  - **workforce:** exports `workerIdentityPrompt(ctx, installation)`. Put `(_input, ctx) => workerIdentityPrompt(ctx, installation)` first in a model block's `prompt` and its workers are told who they are, who they can reach, and to work things out themselves first.
  - **shift-manager:** the DevTeam's Engineering Manager now gets that layer ahead of its team's and its own instructions.

- acfc5cb: The Researcher can now look things up: it holds web search, fetch, and reads of the files of the project its task works in, where before it had no tools and answered from the model's memory. Web search needs a search provider's key in the Lab's environment (FIX-2496).
- bf6c622: A coding run's review card shows the project's checks the run passed or failed (FIX-2387).

  - **harness-manager:** `reviewDetail` (browser entry) also reads the review stop's `checks` into `ReviewDetail.checks`, `null` when the phase ran none; `ReviewCheck` is exported beside it. **Breaking for code that builds a `ReviewDetail` by hand:** add `checks: null`.
  - **shift-manager:** the review card in a task's thread shows "Checks n/m passed", open on a red check's output.

- 79b03fc: A screen that lists workers can follow the roster instead of reading it once (FIX-2412).

  - **workforce:** `WorkforceClient.watchRoster(onRoster, { onError })`, on `@flow-state-dev/workforce/browser`, hands the user's roster to `onRoster`, and again each time a hire, fork, edit or fire changes it, from any tab or any worker's turn. It listens on the client's `subscribe` (the user's topic) and reads every 3 s only where push can miss a change; it reports only a changed roster and returns its stop function. **Breaking for a hand-built source:** `WorkforceClientSource` now includes `subscribe`. A client from `createClient` works as before.
  - **shift-manager:** Roster, TEAMS, a project's lead picker, worker settings and DELEGATES follow the roster through one watch per connection, so a worker hired elsewhere shows without a reload.

- dabee4a: `useJumpToLatest` brings the person's line to near the top of the feed when they send, and never scrolls for content that arrives after it. Mark each of their lines with `{...feed.mine(line.id)}` and call `sent()` on send; without them the view stays where the reader put it and `atEnd` turns `false` when there is more below. DevTool's stream view and Shift Manager's conversation and task session scroll this way (FIX-2360).
- aa198cd: When the Lab stops answering after Shift Manager has read it, the page you're on, an open task and anything you've typed now stay on screen. A bar across the top says how long ago the server went, task statuses grey out and their timers stop, and Shift Manager reads the Lab again on its own until it answers. A dropped conversation or task session feed shows the same bar. The full-screen _couldn't reach the Lab_ page is now only for a first read that fails, and it retries on its own too (FIX-2373).
- eb78047: A conversation with a worker now follows its session's stream instead of reading the whole session every 5 seconds, so a message another worker sends, or a reply from another process, shows as soon as it is stored, and an open conversation reads nothing while nothing changes (FIX-2466).
- bac9b5e: A task's Session tab now follows the run's session stream from its newest steps. A dropped connection reconnects and keeps what is shown, instead of blanking the transcript. A worker conversation or a Session that holds more than its first page shows _Load earlier_, which reaches back a page at a time to the first step (FIX-2374).
- ad8375c: The Shift Coordinator's empty conversation offers a few lines to start with, built from the delegates of that conversation by their roster names. A click puts the line in the composer and sends nothing (FIX-2403).
- 243a14a: Shift Manager's summary, Inbox, Tasks and sidebar counts change on their own when another session changes what they show: a delegate's ask, a task filed or moved, a project or worker added. A streamed reply doesn't trigger a read; its end does. Where the Lab can't push changes, Shift Manager reads every 30 seconds instead. The summary says when it was last read (_as of 14:02 · refresh_); _refresh_ or `R` reads it now, and the counts dim until that read lands (FIX-2409).
- Updated dependencies [7871b26]
- Updated dependencies [c67aa49]
- Updated dependencies [dabee4a]
  - @flow-state-dev/fsdev@0.5.0
  - @flow-state-dev/devtool@0.3.2

## 0.2.0

### Minor Changes

- 996332f: A conversation board's browser read now carries each row's `spend`, the stored ledger of what its runs spent. Fold it with `taskRowView` for the row's harness, model, tokens and cost. Shift Manager draws it: the task inspector's _Harness · tokens · cost_ section shows the spend line, and the Tasks COST column shows the vendor's charge, with no figure for a run billed by subscription (FIX-2398).

### Patch Changes

- 5bf8332: `listProjects` lists each project's `brief`, and its `forCoding` line no longer makes a coordinator ask which project when every project with a repository shares one: they reach the same code, so it files the task in the one that fits and says which. Shift Manager's coordinator reads "have Cursor (Codex, Claude) do it" as the coding agent its coder runs on, which each coder's description now names, and finds unknown names like "the super app" through the coder instead of asking (FIX-2487).
- 9a355b2: `@flow-state-dev/react` exports `useInterruptKeys`, `createInterruptKeys` and `interruptChordLabel`, a keyboard stop for long-running work. One Esc never stops anything. A second Esc within 1.5 s does, and so does Cmd/Ctrl+. at once. An Esc typed in a text field, or one already used to close a dialog, never counts (FIX-2413).

  `@flow-state-dev/engine`: the request status route's `completedAtMs` is now set for aborted and failed requests, from the time they stopped. It was set only for requests that completed. A replayed or resumed stream's terminal event for an aborted request is now dated when the request was aborted, not when its record was last written.

  `@flow-state-dev/shift-manager`: one Esc on a task no longer interrupts its run. Press Esc twice or Cmd/Ctrl+. instead. Esc in the composer is the composer's. An interrupted run now says when it stopped.

- 1a05796: A coordinator's routing record now carries `answeredItself: true` when its own turn answered the post and tried no delegate. Shift Manager draws no "routed" note for such a record, so a reply the coordinator answered itself no longer ends with "the coordinator handed it to no delegate". The note still shows when the post went to a worker, when a worker was tried and missed, and when a round's delegates never answered (FIX-2488).
- ee3f51c: Roster shows the coding harness a worker runs on when its worker flow shows a `harness` setting (`showSettings`), such as a coder hired on Cursor, Codex or Claude Code. A worker that names none still shows a dash (FIX-2486).
- 05a8905: Shift Manager's coder can be Codex or Cursor as well as Claude Code (`DEVFORCE_LAB_HARNESS=codex` or `cursor`). One run may now take 20 minutes by default, and `DEVFORCE_LAB_RUN_MINUTES` sets it (FIX-2390).
- 8469809: Pages served by `fsdev dev --app` can now run under a sub-route behind a proxy. `@flow-state-dev/devtool/react` exports `readBasePath()`, the prefix a page is served under, read from its `<base href>` (`""` at the root of its origin). Shift Manager's pages build with relative asset URLs and keep their links, history entries and API calls under that prefix, so the same build serves at `/` and at a proxy's `/shift-manager/` (FIX-2485).
- Updated dependencies [e0daf6e]
- Updated dependencies [70f09b5]
- Updated dependencies [cc0ab62]
- Updated dependencies [8469809]
  - @flow-state-dev/fsdev@0.4.0
  - @flow-state-dev/devtool@0.3.1

## 0.1.0

### Minor Changes

- 849f6ec: Built-in model defaults move to the current generation (FIX-2050). `utility.sessionTitleGenerator`, `utility.decomposer`, the `planAndExecute` / `routedSpecialists` pattern defaults and `workingMemoryObserve` now default to `gpt-6-luna`, as do Shift Manager's Lab default model (`LAB_DEFAULT_MODEL`) and its DevTeam workers (previously `gpt-5-nano`, `gpt-5.4-mini`, `gpt-5-mini` or `gpt-4o-mini`). Pass `model` explicitly to keep the old one. The cost tables in `core` and `testing` now price `gpt-6-astra`, `gpt-6.1-sol`, `gpt-6-sol`, `gpt-6-luna` and Claude Opus, Sonnet and Haiku 5.5.
- d1a4cab: Shift Manager says worker where it said seat, in its screens and the DevTeam lab (FIX-1796).
- 3d6f5b8: Shift Manager's coordinator worker is now `shift-coordinator`, not `chief-of-staff`. Rename the folder `org/workers/chief-of-staff/` to `org/workers/shift-coordinator/` (or `teams/<team>/workers/chief-of-staff/` to `…/shift-coordinator/`). A Lab that still declares `chief-of-staff` has no Shift Coordinator: Shift Manager shows the line that says how to add one. The view's address is `/shift-coordinator` (it was `/cos`; an unknown path still opens the view), and its test ids start with `shift-coordinator-` instead of `cos-` (FIX-2244).
- 6c65b15: The DevTeam's coder takes a conversation's task: ask your Shift Coordinator to have the coder look at a project's repository, and it files a task for `eng.coder` naming the project (`input.project`, `{ visibility, id }`). The coder works it in its own checkout of that project's repository (or on its files when it has none), and its answer lands in the conversation under its name. A task naming no project, or one you aren't a member of, fails at once saying why; a run that fails, or whose answer Jev judges as missing the goal, gets one more attempt and then fails with the reason. A question from the coder lands as a line, and your answer goes back into the same run. Feature work from the EM's board runs as before (FIX-1866).
- 9590119: The Shift Coordinator is a coordinator: the DevTeam's Shift Coordinator runs on the `coordinator` flow, routing by judgment, and hands work to its delegates. Its panel lists the conversation's delegates, adds one from your roster and removes one; a delegate's answer appears under the delegate's name, each routing decision as a quiet note beside the lines, and the Shift Coordinator comes first on Roster (FIX-1791).
- 2b3fd17: The DevTeam profile's Storefront opens two workstreams, `feature` and `release`, led by the EM, which files the coder's tasks on the board of the workstream it leads (FIX-1792). PROJECTS lists workstreams under a project, and a person reads the organization's workers through their roster session.
- b2f2d4c: A project's Stream is now your own project coordinator, and its Workstreams tab lists every workstream with the project's progress. You open a workstream by asking your project coordinator for the work: it picks the lead from your workers, such as the DevTeam's engineering manager, and hands your ask to it. The Workstreams tab has no form for opening one, and the DevTeam profile has no workstream coordinator worker. The Tasks view groups a workstream's tasks under the workstream, so one worker leading two workstreams shows as two groups (FIX-1793).
- fc2826f: Shift Manager has three themes, Day, Evening and Night, instead of light and dark: the mark in the sidebar changes the theme, `--shift` also takes `evening`, and with no pick the page opens on the theme the clock calls for (FIX-1800).
- 5d4306a: Roster lists the signed-in person's own workers beside the Lab's standard ones, read through Workforce's roster flow, and the Shift Coordinator's conversation is a session of its flow that names the worker. A Lab registers the flows `hireWorkforce(installation)` returns (FIX-1788).

### Patch Changes

- 24afa6e: A question is one kind of task hold (FIX-2317, FIX-2131, FIX-2133). The two ways to stop for the user are named for what stops, and a task's open stops live in one list.

  - **`suspendForUser`** (new) suspends the request and resumes it with the answer: `ctx.suspendForUser({ kind, prompt, deadline? })` in `core`, `suspendForUserOn`, `createSuspendForUserTool`, `SuspendForUser`, `SuspendForUserOptions`, `SuspendForUserContext`, `SuspendForUserCancelled`, and `SuspendForUserKind` / `suspendForUserKindOf` (`contracts`, re-exported by `core`). `kind` is `"approval"`, `"review"` or `"input"`.
  - **`holdTaskForUser({ question })`** holds the task until the user answers, built with `createHoldTaskForUser`. The turn ends; the next turn on the same attempt spends no retry.
  - **`Task.holds`** lists what stops the task being claimed until the user answers. There is no `kind` field on a hold: an entry is told apart by `source.kind` (`"row"` or `"suspension"`) and `ask.kind` (`question`, `confirm`, `approval`, `review`, `input`). `getTask`, `listTasks` and Inbox items list `holds`.

  `createTask({ questions })` files a task that stays `pending` until each question is answered: a plain string is a question, `{ kind: "confirm", prompt, onNo? }` asks for a yes or a no. Answer with `updateTask({ id, answers, message })`. The Inbox client's `answerOne` takes `questionId`. A deadline applies only when the host sets `userDeadlineMs`.

  **Breaking, from the last publish.** The `parked` status is gone, with `counts.parked`, `TaskCollectionRef.awaitReview` / `unpark`, `board.unparkAndDrain`, a board's `onReview`, and `@flow-state-dev/react`'s `BOARD_STATUS_COLUMNS` `parked` column. Ask for a review with `ctx.suspendForUser({ kind: "review", prompt })`. The filer's hold is unchanged: status `held`, `hold()`, `release()`. `keptOpenBy: "suspended"` means the task's own request is suspended. Stores are reset: a stored `parked` row is not read. Also removed with `parked`: `TaskTransitionOptions.refuseWhenParked`, `CheckBoardOptions.excuseParked`, the `"parked-for-review"` termination reason, the `"review_requested"` change kind, the `"parked"` write-decline reason, `unparkAndDrainInputSchema` / `UnparkAndDrainInput`, and the task-board exports `TaskBoardOnReview` and `assertParkExitSupported`. React no longer maps a legacy `awaiting_review` card status. `TaskClaimTicket.turn` is required: every claim advances the row's `turn`, and a ticket from an earlier turn of the same attempt is declined `lost-claim`.

  A row stored with `questions` still reads as `holds` (`withRetiredShapes` from `@flow-state-dev/orchestration/tasks`). Shift Manager and the DevTool read them as holds.

- 43649da: `defineProjectBlocks()` adds `listProjects`: the projects the caller is a member of, each with its address, title and repository. A shared project the caller isn't a member of is left out. The DevTeam Shift Coordinator has it as a tool, with a `forCoding` line saying what a coder's task that names no project does next, so asked to have the coder look at "our repo" it files the task for the one project with a repository without asking, and with two or more asks which one, naming them (FIX-1869).
- 16a8dab: See how much of Claude Code's subscription is used. Core's `HarnessUsageWindow` gains `level` (`ok`, `warning`, `reached`, or `null`) and its `usedPercent` may be `null` when a harness sends no percent; core adds `HarnessUsageHook` and `HarnessUsageReport`, the run-time twin of `HarnessSessionHook`. `claudeCodeAgent` takes `onUsage` and hands it each window a run's `rate_limit_event` reports, with the run's account; `readClaudeUsage` reads who is signed in for the usage query, and `probeClaudeAccount` takes a `signal` that stops and closes the probe, and marks a `none` it got no answer for with `unanswered: true`. `@flow-state-dev/harness-manager` feeds `onUsage` at both of its harness slots (`HarnessFeeds.onUsage`, now required, so code that builds `HarnessFeeds` itself must add it), writing into the run owner's usage record, and keeps a stored record's account and windows together across a sign-in change. Codex windows now carry `level: null`. Shift Manager's Usage view shows Claude Code's windows, saying "limit reached" or "under Claude Code's warning line" where there is no percent (FIX-2142).
- 5329a47: A coding run's tool calls read the same on Claude Code, Codex and Cursor: `Bash`, `command_execution` and `shell` are all "ran a command", `Edit`, `edit` and Codex's `file_change` are all "edited a file", and `Grep` is "searched the code", where some showed as the tool's bare name before (FIX-2343).
- 9b4e7b1: `defineCoordinatorFlow` now honours `agent.isolateUserState`: the coordinator flow keys its user-scoped storage by its copy when the judgment turn asks, as the `agent` flow does. Before, the option was accepted and ignored (FIX-1776).

  Shift Manager's DevTeam Shift Coordinator carries the standard memory set (working memory, the rolling digest, `memory/recall`), read-side only unless `DEVTEAM_MEMORY_CAPTURE=1`. It says when it has no memory of something rather than inventing one.

- a6fe11a: The Shift Coordinator's TASKS panel lists only active tasks. Done tasks fold into a closed count and errored ones into their own closed group, each opening to its tasks. A workstream's Board still lists every task (FIX-1962).
- 7c6196c: DevTeam's `openLab` and its `coder` worker flow take `stopsOnAbort`. With it on, a line typed into a running coding task stops the run and the same request continues its coding session with the line, using no attempt; off, the line waits for the run's own end. Absent, the harness decides: Claude Code stops, the scripted stub doesn't (FIX-2293, FIX-2312).
- d48b16c: A task a conversation files shows in its feed as one card (title, worker, status, Open) instead of the conversation's whole task list, and the card follows the task's real status as it runs, fails, or finishes (FIX-2006).
- fa33814: Shift Manager now lists, adds, edits and deletes a worker's standing rules for the signed-in user, from a Rules view on its Roster row and a RULES section in the Shift Coordinator's panel (FIX-1945).
- 250bc9e: A worker's standing rules now live on its settings page (`/roster/<workerId>/settings`), opened from a Settings button on every Roster row and, for the Shift Coordinator, from a gear in its header. The Shift Coordinator's right panel no longer lists RULES. `/roster/<workerId>/rules` still opens the same page (FIX-2007).
- e71ea1a: The DevTeam and `fsd` Labs now ship a default model, so a worker that names no `model:` answers instead of failing every turn, and an `intent/<name>` with no model to fall back to fails with a setup error that names where to set one (FIX-2008).
- e71ea1a: A message sent from a task's composer, and the worker's reply to it, now show in that task's Session tab, including when the worker keeps one session for several tasks (FIX-2009).
- 08a9b05: See how much of each coding harness's subscription is used. Core adds the neutral usage window and the on-demand reader signature (`HarnessUsageWindow`, `HarnessUsageReading`, `HarnessUsageReader`). `@flow-state-dev/codex` adds `readCodexUsage`, which asks the Codex CLI's app-server for every window's percent used and reset time with no run (local only), and exports `findCodexProgram`. `@flow-state-dev/harness-manager` adds the per-person `harness-usage/**` record and `harnessUsageAction({ readers })`, the one query that returns each window with its age and whether it has rolled over, refreshing a reader at most once a minute. Shift Manager shows it on a new Usage view (FIX-2141).
- 008c63e: New content never scrolls a conversation, even when the reader is at the end; a jump-to-latest arrow appears instead. A conversation still opens at its end with no scroll animation: on mount, on a switch to another session, and when its first read fills it. Sending your own line takes you to the end. `@flow-state-dev/react` exports the rule as `useJumpToLatest({ resetKey?, startAtEnd? })`, returning `{ ref, atEnd, jump, sent }`. The DevTool's stream view and Shift Manager's conversations use it (FIX-2346, FIX-2360).
- ffeee8d: Workers send messages with `sendMessage({ to, text, inReplyTo?, replyRequested?, wait?, deadline? })` (FIX-2318, FIX-2238, FIX-2310). A send that asks for a reply (`replyRequested: true`) goes on; the one answer comes back as a message. A send that waits (`wait: true`) asks the same way and waits in this turn: an answer before the deadline is the tool's result, `{ status: "answered", sent, reply, noAnswer? }`, and does not also land as a message; at the deadline the tool answers `{ status: "running", sent, recipient? }` and the answer arrives later as a message. The result key is `sent`. A waited send to a worker that runs no turn on messages answers `{ status: "answered", noAnswer: true }` when the sender cannot tell up front, or is refused `no_reply` when it can. An answer whose sender still waits cannot itself ask for a reply (`reply_to_waiting`). `to` and `text` are required.

  Shift Manager draws a reply request in Messages as _reply · waiting_, _reply · waiting on the user_, _reply · answered_ or _reply · answered late_, and marks a received message that asks for a reply.

- 0d6278e: Each worker's token usage is recorded per person and day, with harness runs reporting their spend through `reportHarnessSpend`, read through the `workerUsage` query, and shown on Shift Manager's Usage view (FIX-2145).
- fc93035: A project's Workstreams and Board tabs read the project again every few seconds while they're on screen, so a workstream the Shift Coordinator or a project coordinator opens shows up without a reload (FIX-1922).
- 6a3ecf5: `@flow-state-dev/client` exports `readEveryCollectionPage`, one collection read with a single 1,000-page ceiling that fails when the server repeats a cursor, and the workforce panels, the DevTool Inventory tab, the Shift Manager and the workforce roster read now use it, so a repeated cursor ends a read with an error instead of 1,000 wasted page reads, a partial list shown as whole, or a read that never stops (FIX-1674).
- dd2563b: A conversation board now shows a browser the question a task waits on (`Task.holds`). Shift Manager's shift summary lists tasks held on a question for the user under Needs you, and its DevTeam chief of staff answers from what a finished task found (FIX-1972).
- eb831f8: A schedule in the user's schedule collection files an ordinary task on the named worker's board each time it is due, through the roster flow's new `saveSchedule`, `deleteSchedule` and `listSchedules`, and Shift Manager lists them on a Scheduled work screen (FIX-2085).
- c4150e7: A person's message on a finished task reopens it: task collections gain `reopen(id)`, the harness manager's door reopens a finished run when its board names `reopenIn`, a worker's reply in a finished task's session on a Workforce conversation board reopens that task, and Shift Manager's task composer takes a message on a finished task (FIX-1764).
- fa7b22e: A tool call that waited on an approval no longer reads as failed. A later turn's history replays it once, with its result; before, it also replayed the wait as a failed call carrying the approval's question, so the model read it as a failure it had retried. `isSuspensionWait(item)` (from `@flow-state-dev/contracts/items`, re-exported by `@flow-state-dev/core/items`) tells such a wait from a real failure, and the registry's tool card draws it as awaiting approval. Shift Manager draws a waiting call as waiting, and a conversation redraws once its ask is answered on the page, again when the run it resumed stops (FIX-1901).
- 07bf0e1: Shift Manager names the `chief-of-staff` worker the Shift Coordinator wherever it shows a worker: Roster, the on-call list, Jump to, Inbox, ask lines, Tasks and the task view, delegates and routing notes. The old docs address `/docs/workforce/chief-of-staff` redirects to the new page. The DevTeam's coordinator introduces itself as the Shift Coordinator. The worker's id is still `chief-of-staff` (FIX-1960).
- e112ab3: Shift Manager now shows tasks filed on a person's conversation boards beside workstream boards, in Roster, Tasks, the task screen and its run session (FIX-1792).
- 70c8651: A conversation that holds only state or resource changes, such as the Shift Coordinator's once its standing rules are read, now says nobody has talked with the worker yet instead of drawing an empty list, and the project caret under PROJECTS is drawn at design v2's 11px in a 12px box (FIX-2000).
- f146db2: Shift Manager drops On Call. A worker is on shift or off shift: one running a task, or waiting on you with a parked task or a pending ask, is on shift. Roster's last column is WAITING ON YOU, and the on-call counts, the Shift Coordinator's ON CALL list and its "Who's on call?" suggestion are gone. The DevTeam Lab no longer has an `ops.oncall` worker (FIX-1964).
- 195eaf4: Inbox shows the asks the signed-in person's own workers are waiting on them for, and those workers read as on shift on Roster and in TEAMS. The snapshot reader reads the person's roster before it reads asks (FIX-1830).
- 9cc903f: Shift Manager is published: install `@flow-state-dev/shift-manager` and run `shift-manager --config ./fsdev.config.mts` to open a Workforce Lab in the browser on `fsdev dev --app`, with `--dev` to restart the Lab and reload the page on a save, and `--team`, `--devtool` and `--devtool-assets` removed in favor of `--config` (FIX-1770).
- fd21824: The sidebar's TEAMS lists the signed-in person's own workers beside the Lab's standard ones, read from their roster as Roster reads it, and its on-shift counts include them (FIX-1741).
- 8b339b2: Shift Manager's sidebar nests each project's workstreams beneath it again. The project on screen shows them, the arrow beside any project shows or hides them, and a click opens the workstream's own view. A workstream opened elsewhere appears without a reload. Only a shown project's workstreams are read, by that project's one prefix (FIX-1961).
- 2f342f6: Words sent into an open task now take one path, `updateTask({ id, message })`, and a finished task's output never changes (FIX-2086).

  - **Steer an open task.** `updateTask`'s `message` (tool and `updateTask_<board>` action), sent alone (`message_takes_no_edits` otherwise), keeps the message on the task (`Task.steers`, at most 20; `getTask` lists them as `steers`). A task that hasn't started gets every message in its first brief; a running request takes it before its next model call (`createSteerContext`); a task waiting on work it filed gets a turn now; one that lands after the last model call, even while the task settles, gets one more turn first (`taskLedgers({ endRules: { steerTurn } })`, with `complete`'s new `refuseUntakenSteers` guard, reason `untaken-steers`; on Workforce, `steerTurnEntry` declared under `STEER_TURN_ENTRY`). No attempt is used. A message taken mid-run shows in the task's session as a line from its sender (`showTakenSteers`). The collection write is `TaskCollectionRef.steer`, with `takeSteers` for the request holding the claim; the change kind is `"steered"`.
  - **Correct a finished task with a follow-up.** `updateTask({ message })` on a finished task is refused (`task_finished: a finished task takes no message; file a follow-up`). `getTask` shows the latest completed follow-up as `current: { id, output }`, and `listTasks` rows carry `current: { id }`.
  - **A line in a task's session.** On the built-in `agent` flow, a line in an open task's session is a steer from the user (`{ steered: <taskId> }`), with no reply beside it; in a finished one it is an ordinary turn and the task doesn't change.
  - **Coding runs.** `harnessSessionDoor({ board, harness, onSteered?, talkTimeoutMs? })` is a coding flow's one door: a steer while the task or a follow-up is open, talk (one run resuming the confirmed coding session, outside any attempt, holding the checkout) once all have finished. Its refusals are `not-started`, `cannot-continue`, `steer-limit`, `finished` and `not-supported`, the last three worded as Workforce's door words them (`LINE_STEER_REFUSALS`, `steerFromLine`). A steer reaches the run's next step in the same request and attempt; with `harnessManager({ stopsOnAbort: true })` it stops the running step once the harness has confirmed a session.

  **Migration.**

  - `TaskCollectionRef.reopen`, `Task.reopened`, the worker input's `reopened` and the `"reopened"` change kind are removed: file a follow-up, `createTask({ goal, followUpOf: id })`. A stored row with `reopened: true` reads unmarked; still open, it carries one steer pointing at the latest line in its session.
  - Send `updateTask({ id, message })` to steer a running task. A stored row that was waiting for a turn reads as `pending`, its next attempt uncharged.
  - Declare `harnessSessionDoor` as the coding flow's `message` action. `harnessManager` now returns a `TaskWorker`.
  - The harness manager's `turns` collection is no longer written or read. Run `upgradeKeptTurns(stores, { userCell, ledgers })` once at host start to write each kept line no attempt took onto its task as a steer. Shift Manager's DevTeam host runs it at every start; a second run adds nothing.

- 91b6b61: A conversation whose session exists but holds nothing yet, such as a project's Stream on its first visit, now shows its empty-state line instead of a blank panel (FIX-1893).
- 7052203: A task now runs by the settings it was filed with, and nothing waits on work that will never finish (FIX-2080).

  - **`held` replaces `blocked`.** A held task is filed but doesn't start until it is released. `TaskCollection.block` / `unblock` become `hold` / `release`, the `"blocked"` status and `listTasks` filter value become `"held"`, `Task.undispatched` / `TaskInit.undispatched` become `held`, change kinds `blocked` / `unblocked` / `dispatched` become `held` / `released`, and the board's `counts.blocked` becomes `counts.held`. Stored `blocked` rows and recorded-not-started rows read as `held`; a `blocked` row's reason moves to `metadata.heldReason`, and a release starts it even if it had been retried.
  - **`blockTask` is removed.** Use `updateTask({ taskId, patch: { status: "held" } })` to hold a task before it starts, and `"pending"` to release it. `addTask` on a dispatching board files the task held.
  - **`patchSettings`** changes `held`, `deps` and `maxAttempts` until a task first starts, and declines `started` after.
  - **Dependencies are checked at filing.** A dependency on another board, on an ended task, or one that closes a loop throws `TaskFilingRefusedError` (`dependency_not_on_board`, `dependency_ended`, `dependency_loop`) and files nothing. To wait on another board, use a wait or a held task. A Workforce batch that names one id twice is refused (`duplicate_task_id`).
  - **Every board cancels the open dependents of a failed or cancelled task**, labelled `skipped`, with `causedBy`. `createCascadeSkipDependents` is removed; drop its `.tap()`. Plan-and-execute and supervisor now also cancel a cancelled step's dependents. A plan whose dependencies name no task, or loop, fails the run; a replanned task that depends on a failed one is filed skipped.
  - **Workforce:** a follow-up into a busy session waits, then runs when the open task ends, instead of being refused. The follow-up refusal code `follow_up_of_unfinished` is now `follow_up_of_unrun`: a follow-up of a task that never ran with a worker is refused, from the tools and from the board's ref alike. Code filing through the board's ref can set `session: "new" | "ongoing"` and `resultTo: "filer" | "conversation"` (one attempt; a wait on it is refused). When a task fails, is retried or is cancelled, the open pieces it filed are cancelled.

- 49d2aca: A stop that waits for a user holds its task and ends exactly once (FIX-2129).

  - **`ctx.suspendForUser({ kind, prompt, deadline? })`** (`core`): stop the request for an `approval`, a `review` or an `input`. It returns the answer, or `{ cancelled: true }` when the task was cancelled while it waited. At its deadline an approval reads as a no (`deadline: true`) and a review or an input throws `SuspensionTimeoutError`, which the block may catch. With no `deadline`, the host's `userDeadlineMs` applies, else none: the stop waits until it is answered, stopped or cancelled. The model's tool is `suspendForUser`; the task's open stop is listed on `Task.holds`.
  - **The answer route** (`engine`): `POST /api/flows/:flowKind/requests/:requestId/answer` answers a user's stop in any run, a task board's included, after the resume path's ownership checks; a request handle's `answer` (`client`) calls it. Who answered is the signed-in caller.
  - **`userDeadlineMs`** (`createFlowState`, `engine`): the host's deadline for a user's stop, unset by default.
  - **Cancel one stop:** `RequestHost.resumeWait({ suspension: { requestId, suspensionId }, outcome: { cancelled: true } })`.
  - `contracts` exports `isUserSuspension` and `suspendForUserKindOf`, and `SuspensionStatus` gains `"cancelled"`.

  A raw `ctx.suspend` with `user_approval` or `user_input` now gets the same mark, cancel and stop as `suspendForUser`. A raw `user_input` stop past its `timeoutMs` now resumes its block with `SuspensionTimeoutError` instead of staying parked, and a cancelled one throws `SuspensionRejectedError` with `cancelled: true`. A filing by a cancelled task is refused (`TaskFilingRefusedError`, rule `parent_cancelled`). Shift Manager answers every ask through the answer route.

- e3a24a3: A project's Workstreams tab counts each workstream's objectives met on its row, and your own workstream opens with its objectives, each marked met or not, above the conversation with its lead (FIX-1921).
- Updated dependencies [24afa6e]
- Updated dependencies [b75c1ed]
- Updated dependencies [9490722]
- Updated dependencies [a3bfbc2]
- Updated dependencies [f6461ea]
- Updated dependencies [f469423]
- Updated dependencies [2c213b4]
- Updated dependencies [ad5df6f]
- Updated dependencies [211679a]
- Updated dependencies [04ff39d]
- Updated dependencies [bb1c224]
- Updated dependencies [204860e]
- Updated dependencies [7f892f6]
- Updated dependencies [9cc903f]
- Updated dependencies [83c48a7]
- Updated dependencies [a600325]
- Updated dependencies [e9f9316]
- Updated dependencies [82ec64e]
- Updated dependencies [7da156e]
- Updated dependencies [008c63e]
- Updated dependencies [6a3ecf5]
- Updated dependencies [02ee032]
- Updated dependencies [65ddb90]
- Updated dependencies [d1a4cab]
- Updated dependencies [2ab7ea2]
- Updated dependencies [97894aa]
- Updated dependencies [cd180d7]
- Updated dependencies [912ae98]
- Updated dependencies [7052203]
- Updated dependencies [49d2aca]
  - @flow-state-dev/devtool@0.3.0
  - @flow-state-dev/fsdev@0.3.0
