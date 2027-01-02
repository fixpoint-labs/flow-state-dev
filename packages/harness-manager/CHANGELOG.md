# @flow-state-dev/harness-manager

## 0.9.0

### Minor Changes

- fa896c5: A coding task that changes no code can work in a temp folder (FIX-3506): file it with `workIn: "temp-folder"`. It gets an empty folder of its own in place of a worktree, so nothing is checked out, no setup command or check runs, and uncommitted changes don't stop it. It is told where the project is and reads it there. Claude Code and Codex are held to writing in the folder; Cursor can't be, so it is only told. The task's output names the folder in `path`. The folders are kept under `.temp` in the runs folder, and once there are more than 50 the oldest that nobody used for 30 days go, so a `taskSettled` hook copies what has to last. A run source can answer the same with `{ kind: "folder" }`.
- 2189e5d: A coding task can work on a pull request that is already open: `input: { pullRequest: 6933 }` (FIX-3444). Its run's branch starts at that pull request's latest commit, and its accepted work is pushed there, never forced and never to a second pull request. A pull request that is merged, closed or from a fork refuses the task. Hosts implement `WorkspaceHost.pullRequestStart` and read `LandTarget.pullRequest`; a manager takes `pullRequestOf`. A coding task filed before this version and not yet started is refused as `task_outdated`: file it again. Docs: `packages/harness-manager/README.md`, `packages/workspace/README.md`.
- a83d72e: A coding task says where it works and where its work goes when it is filed (FIX-2297, FIX-3109, FIX-3110). With the `harnesses` kit's `destination` set, a task's `workIn` is `"worktree"` or `"current-branch"`, and its `landOn` is `"pull-request"` or `"local-branch"`; `destination` holds the defaults. A pull request is opened when the run finishes, with nobody asked. In the current branch a run works in the repository's own checkout: one at a time, never over uncommitted changes, and stopped if the branch is switched under it. `localRepoWorkspaceHost({ live: { userId } })` allows it, for that user alone. In an app that sets `destination`, a task filed before this release and not yet started is refused as `task_outdated`: file it again. Without it, neither field is offered.

  The host's commit of a contained run's changes leaves the coding tools' own folders (`.claude/`, `.codex/`, `.cursor/`) out.

  Workstation sets both defaults under Settings → Coding: _Where a coding task works_ (`codingWorkIn`) and _When a task finishes_ (`codingLandOn`), which is hidden while tasks work in the current branch. They are a worktree and a new pull request until you change them, so a finished task opens its pull request without the review card's button.

  Docs: `packages/harness-manager/README.md` (`destination`, `workIn`, `landOn`), `packages/workspace/README.md` (`live`, `commitTurn`'s `own`), `packages/workstation/README.md` (the two settings).

- 0521a20: A coding task a teammate files for a wider place than the app's own waits for the user's yes before it starts (FIX-3462). Wider is the user's current branch, a pull request in an app that keeps work off GitHub, or an open pull request the app's own GitHub account didn't open, or that it can't tell. A No cancels the task. The default place and a local branch start as before, and so does any task the user files. This applies where the `harnesses` kit's `destination` is set, as Workstation sets it.

  A worker flow can hold its own tasks the same way: `taskInputSchema`'s `confirm` returns what the user is asked before a task that a worker's turn files starts, or `undefined`. Each task a routine files is held the same way when a worker saved the routine, and starts as before when the user or the app did. A worker's edit that would need a yes the task wasn't filed with is refused as `needs_a_yes`.

  `WorkspaceHost.openedPullRequest(repo, number)` says whether the account the host pushes as opened a pull request, and `readPullRequest` answers its `author`.

  Docs: `packages/workforce/README.md` (`confirm`), `packages/harness-manager/README.md` (what waits for a yes under `destination`), `packages/workspace/README.md` (`openedPullRequest`, `author`), `packages/workstation/README.md` (a teammate's wider task waits).

- 0f62cc3: Choose the model each coding agent runs (FIX-3520). Settings → Coding → Models has a default for Claude Code, Codex and Cursor, and one each for simple and for complex tasks, picked from the models that agent lists on your machine; the settings file holds them as `workstation.codingModels`. A teammate files a task as `complexity: "simple"` or `"complex"` when it clearly is one. A model the task names still wins, a choice left out runs the default, a chosen model its agent no longer lists gives way to your default and then to the agent's own, and a follow-up keeps its session's model. In an app of your own, set `harnesses({ models: { codex: { default, simple, complex } } })`, and read what each harness offers with `useView(harnessModelsViewRef())`. What a coding task takes changed, so one filed before the update that hasn't started is refused by name: file it again.
- 195771b: Workstation removes the worktrees of finished coding tasks by itself (FIX-3505). Each time a coding task ends, it takes back that user's worktrees whose tasks and follow-ups all ended at least a day ago, whose branch merged or has no commit of its own, and which hold nothing uncommitted. Files git ignores go with it only when they are output something makes again (`node_modules`, `dist`, `.next` and the like); a worktree holding any other ignored file, a design mockup say, is kept. Unmerged work and anything it can't tell is kept. The branch and the coding agent's conversation stay, so a retry, a follow-up or a message makes the worktree again in the same place and goes on, and a removed run's changes still open.

  Another app turns it on with the `harnesses` kit's `removeWorktrees: { afterMs }`; without it, every worktree is kept, as before. `removeMergedWorktrees` takes `finished` (whether whoever a worktree was made for is done with it), `takeUnchanged` and `removal`, and a host's `remove` takes `confirm`, asked under its locks just before anything is removed, and `keepHarnessState`. `readRunCommits` takes `head`, a ref to read instead of the checkout's.

  Docs: `packages/harness-manager/README.md` (`removeWorktrees`), `packages/workspace/README.md` (`removeMergedWorktrees`, `remove`), `packages/workstation/README.md` (finished worktrees).

- 6fceca2: A task's popup in Workstation is one sheet with one button (FIX-3461). It shows what was asked, where the work is, then what the last finished run came back with: its words, checks, screenshots and files, the same for a task on a pull request as for one on a branch. The one button says what a press does: _Send_, _Answer_, _Accept_, _View PR #n_, _Push to PR #n_, _Try again_ or _Let it start_, and _Ask for changes_ once you type. _Accept_ ends a task on a branch and leaves the branch as it is: **Merge locally** and **Open a PR** are gone from the popup.

  harness-manager keeps each coding task's latest finished result in a `task-results/**` collection, and the coding board view answers it as `result` on the task `taskId` names. The words and checks stay. The screenshots are deleted when the task ends. With the `harnesses` kit that includes a task you stop; one a teammate cancels itself loses them when its board's next coding run finishes.

  Plugins can add a section under a task's result with the new `resultSections` slot. It is handed the task's `sessionId` and `taskId`, and one that throws takes nothing else on the sheet with it.

  Text that replaces other text of the same length in a card is now drawn. Before, a card could keep showing the old words until it was reopened.

  Docs: the Workstation plugins page (its slot table, and a short _Result sections_ part), and the Workstation page's words on finishing a task; `packages/harness-manager/README.md` (`result` on the coding board view's named task).

- 7c58d74: A comment, review or issue from someone the user hasn't listed as trusted can have the team read the project, file tasks, tell a teammate, ask the user and report progress, and nothing else (FIX-2686). Every other tool is off on the turn it wakes, web lookups and a plugin's tools included, by webhook or poll. The limit follows the work: a task it files, a teammate it tells, the turn that hears the task end, and a restart. The user's own reply is an ordinary turn, with every tool.

  - **Coding tasks.** A task filed from such a turn for a worker whose tools nothing limits, such as a coding agent, waits for the user's yes, on an approval that shows the whole task. Such a turn can't message a coding agent.
  - **Trusted reviewers.** On GitHub, a comment isn't limited when everyone who wrote or last edited it is on the trusted reviewers list. It arrives without the pull request's title, which someone else may have written. Hiring, firing and changing the list still wait for the user. A check result, or anything GitHub can't confirm, is limited.
  - **Memory.** Nothing is remembered from a limited turn, then or on the user's next one.
  - **Your own worker flows.** The limit comes with the shared worker tools (`workerTurnTools`). A flow whose model step doesn't use them runs no turn on such a message: it lands as a line in the conversation.

  A provider passed to `defineSubscriptionServiceFlow` says whom the user trusts with the new `trusts(event, entry, ctx)`. Without it, everything it delivers is limited. `SubscriptionEvent` gains `words`, which names who wrote a text. The internal events provider trusts its own.

  A generator's `disabledTools` also takes `{ except: [names] }`, which turns off every tool but those, and a mixin's preset can carry `disabledTools`.

  A task filed on a turn a webhook started now runs. Before, it never did.

  The `wakes` table of the SQLite and Postgres stores gains an `origin` column. A database made before this is refused at start, naming the column: start with a new one.

  Docs: the _Outside text_ page (what a turn woken by outside text can do), the generator page (`disabledTools`' `except`), `packages/workforce/README.md` (`trusts`, the short list of tools), `packages/memory/README.md` (turns it leaves out).

### Patch Changes

- da6920a: A coding run's pull request now stacks on the open pull request its work builds on, and says what it did (FIX-3541).

  - **Stacked pull requests.** A run's branch may hold an open pull request's head commit that its base lacks, or a tip of that pull request's branch the run fetched before it moved on. Then the pull request opens into that pull request's branch, into whatever base that one asks for, and the nearest one wins when several are stacked. Its description adds "Stacked on #N: merge it after #N." When GitHub can't be asked which pull requests are open, it opens into the base, and its description says so.
  - **Landing again.** A later landing pushes to the run's own stacked pull request (`LandTarget.ownPullRequests`) in preference to one into the base, even after the pull request below has closed. Just before opening one, a pull request already open from the run's branch, into any base, is used instead of opening a second.
  - **Titles.** An accepted run's pull request is titled by the `Title:` line the run opens its last message with, else its one commit's subject, else the task's title, else the goal's first line. A title that has to be shortened is cut at a word and ends with `…`.
  - **The task's issue.** The issue a task names (its checked `issue`) is kept at the end of the title, as `(ENG-142)`, when the title doesn't already name it, so a cut never drops it. The description refers to it as `Refs ENG-142` (`Refs #12` for a bare number), which links it without closing it. An issue the goal only mentions is never named.
  - **The repository's format.** When the run's checkout has a pull request template (`pull_request_template.md` in `.github/`, the root or `docs/`), the run's report goes under the template's headings: what changed under a summary heading, the task under a why heading, its checks under a testing heading, and the issue under an issues heading. A section nothing answers keeps the template's text, and a checklist stays unticked. With no template, the report goes under plain headings. With no report, the description is the task as asked, as before. A template is never read through a link.
  - **What a run is told.** A worktree run is told its commits are pushed for it: to the task's pull request while it is open, otherwise into a new one. Its report must say that, never that nothing is pushed. The note that wakes it with news on its pull request no longer tells it to push.
  - **`pullRequestNumberOfKey(key)`** (`@flow-state-dev/core/harness`) reads the number back from a `pullRequestKey`, or `null` when the key ends in no positive whole number.
  - **Workstation:** `WORKSTATION_GITHUB_REVIEWERS` stops the start, naming `GITHUB_REVIEWERS`. Nothing reads that name, so a reviewer listed only there was never heard on a coding run's pull request.

- 5d98eea: A coding task's output now carries the run's whole final message (FIX-3511). It was cut to 8,000 characters, keeping the head and the report and dropping the middle, for every coding harness. `MAX_ANSWER_CHARS` is removed from `@flow-state-dev/harness-manager`.

  `getTask` now reads an output of any length. An output past its 20,000-character cut comes back with `outputCut: true` and `outputLength`, its whole length, and the new `outputFrom` input reads on from a character, so a worker pages a long result to its end.

  The coding board view still cuts an opened task's answer at 20,000 characters, and now keeps the run's report at the end of the cut answer, so a long answer's card still shows its report.

  Docs: the task tools reference (`getTask`'s `outputFrom` and `outputLength`), the harness manager reference (the output's `answer`)

- 664355e: A coding run that stops because Claude Code refused one of its calls with no one to ask now waits for a go-ahead instead of showing as done (FIX-3531). Claude Code's refusal text tells the model "the user doesn't want to take this action" and to stop, though a permission mode decided. The run's handle lists such calls in `declined`, with what refused each, and a harness manager holds the task on a question that names the call and the decider. Answering resumes the same session. Permission rules are unchanged.
- 216d15e: A coding run whose first `git worktree add` failed, or was killed right after it, can now finish on a retry (FIX-3428). Before, the retry found the branch with no recorded base, so its finished work was refused every time. A failed `worktree add` now says why, and a run refused for changing `.flow-state/` names the branch, folder and pull request its work is on.

  Docs: none, a bug fix with no new surface.

- 42dfbfa: A coding run stopped for silence now says what it was on, in the task's error and in the next attempt's "Why the last attempt stopped": its last step and the last thing it said, each when it has one, as in `No output from Claude Code for 20 mins; stopped. Its last step: Running gh pr checks 7229. It last said: Polling CI in the background…`. A session turn stopped for silence ends the same way (FIX-3569).

  A coding run whose pull request's failed checks reach its task is told not to wait on CI: end its turn with GitHub's checks reported as pending. A follower says so with the new `PullRequestFollower.wakesOnFailedCheck`, which `githubTrustedReviewers().follow` sets, since its screen passes every failed check. A plain `followPullRequest` doesn't set it: its sender screen drops a check from a bot the service doesn't trust, such as `github-actions`, so its runs are promised nothing. `PromptRunContext.wakesOnFailedCheck` carries it to a mode's own instructions.

  Docs: the harness runs reference, where it gives the silence stop's words; the kits and harness runs references on `onPullRequestRecorded`, for which follower turns the line on.

- 6314ccd: A task's status note now lasts only while a run is on it, and the coding board says when work a task filed is running (FIX-3422).

  - **`statusNote` is cleared when a task stops running.** A row that ends, is parked, is requeued for a retry, or has its lapsed lease reclaimed keeps no `statusNote`, so a reader (`listTasks`, `getTask`, a board view) never shows a stopped run's last line as current. The note is unchanged while the row is `running`.
  - **The coding board view's rows gain `filedWork`.** A row parked on work it filed (a `children` hold) carries `{ leaseUntil, statusNote }` for the run holding the latest lease among that work, at any depth, or `null` when none does (the work is only queued or held). Other rows carry `null`. It is optional, so a client reading an older server guards with `== null`. Tell whether it still runs by the board's rule, `leaseLapsed`, at your own `now`.

  - **Workstation: Running and Idle say what is actually working.** A task is under _Running_ while its own run, or a run on work it filed at any depth, holds a live lease; filed work that is only queued or held doesn't count. Every other open task is _Idle_, and an idle card shows only what it waits on ("Waiting on PR #6606", "Queued", "Waiting on work it filed"), with no clock, no activity note and no _Long-running_. A task stored under the older statuses reads as what they meant: `completed` is done, `errored` failed, and `in_progress` with nothing running is idle. The conversation's task card and the status line follow the same rule.

  Docs: the coding board view's row reference gains `filedWork`; the task status note is described as a running row's.

- 4cda6f5: A coding task on Codex or Cursor now starts with one line saying nothing checks what the run reads from outside by itself, such as a pull request comment read with `gh` (FIX-3452). A harness that can't warn its model beside such text lists what in `readsUnchecked` on its harness value (`["the web", "MCP tools"]`), and the harness manager adds the line. Docs: the Codex and Cursor pages.
- af9dcfb: Removing finished worktrees in bulk no longer takes files you made by hand that git ignores (FIX-3505). Workstation's automatic removal and `fsdev worktrees --remove-merged` both keep a worktree that holds one, such as a design mockup in an ignored `ideas/` folder, and the sweep's report names the file. Only known rebuildable output (`node_modules`, `dist`, `build`, `.next`, `.turbo` and similar) goes with a worktree; an ignored file it can't place, or one it can't read, keeps it. This makes the released `--remove-merged` sweep more cautious: a worktree it used to remove with such a file in it is now kept. A deliberate `fsdev worktrees --remove <dir>` still takes the ignored files with the worktree.

  `removeMergedWorktrees` takes `rebuildable`, folders your app writes and makes again that may go too (`--remove-merged` passes a run's own files, `.flow-state/data/harness-manager`, spelled by core's new `HARNESS_MANAGER_DIR`), and checks again under the host's locks just before removing, reporting the file it found as `hand-made-ignored`.

  A host's `remove` now refuses a worktree `git worktree lock` holds, as `locked`, before it stops any process running in it. Before, the processes were stopped and then git refused the removal, on every sweep. `ListedWorktree` has a new `locked` field, and a dry run reports a locked worktree as kept.

- 4714f6a: FIX-3564, FIX-3565: A task request and a coding run's pull request say what really happened.

  - `createTask` refuses a field it doesn't take (`unknown_field`), names it, and files nothing. Settings the worker takes, such as a coding task's `pullRequest`, go inside `input`. Before, a misplaced setting was dropped and the task was filed without it.
  - A pull request opened for a coding task says a user reviewed and accepted the run only when one did. One opened with nobody asked says so.

  Docs: add `unknown_field` to the `createTask` refusals in the task collections reference.

- b9a53d7: A coding task filed before what a coding task takes last changed keeps running (FIX-3543), including when an event about its pull request wakes it. Before, any change to the task input's declaration, even a reworded field description, refused every task filed earlier with `task_outdated` at its next claim, and each refusal spent the task's retries.

  Today's rules decide whether a stored coding task still fits, whatever declaration it was filed under. Before its first run, a claim refuses a field a coding task doesn't take, an issue that isn't a tracker issue, or a place to work the app won't take. At every claim it refuses a mode the app no longer has or a mode whose required input is missing. A model its agent no longer lists runs on the agent's default, as before. A task that already started is never ended by a rule that changed after it started.

  A task filed under an earlier declaration that names a wider place than the app's default (the user's current branch, or a pull request) starts only if it carries the user's yes to what the app asks today. Otherwise it is refused as `approval_needed`: file it again to be asked.

  These refusals, and `task_outdated` for a task the coding flow never checked, now end the task on that attempt instead of spending its retries, and say how to carry the work on: file a follow-up with `createTask({ followUpOf })`, or file the task again. The same goes for any worker flow that declares its task input: a stored input that no longer parses ends its task on the first attempt, and the refusal says to file a follow-up. A refusal from the flow's own filler at claim is still an ordinary failure that a retry may clear.

  `isCheckedCodingTask(task)` is now true for a task the coding flow's filing check wrote under an earlier declaration too, so a reader of stored coding tasks reads that task's `mode`, `issue` and `pullRequest` as filed. It says the fields were checked when filed, not that the task still fits today's rules: the claim decides that.

  Docs: apps/docs/docs/reference/kits.md (the `task_outdated` and `isCheckedCodingTask` paragraphs under the harness kit's task input).

- 289ce82: A pull request that merged or closed while its close never reached its run session no longer reads open for good (FIX-3442). The `harnesses` flow has a `refreshPullRequests` action: it reads every pull request the caller's run sessions still record as open again from GitHub, and writes each one's state back to its own session's record. `refreshPullRequests(client)` from `@flow-state-dev/harness-manager/browser` sends it in a run of its own, and resolves `null` while another of the caller's passes is running.

  Workstation sends it once as the page starts, and the _Pull requests_ tab has a _Refresh_ button that sends it again. The lists update by themselves as the records change.

- Updated dependencies [3786ce5]
- Updated dependencies [da6920a]
- Updated dependencies [fa896c5]
- Updated dependencies [2189e5d]
- Updated dependencies [a83d72e]
- Updated dependencies [bd1d6dc]
- Updated dependencies [de92161]
- Updated dependencies [383b010]
- Updated dependencies [f6c8a58]
- Updated dependencies [71c47a9]
- Updated dependencies [5d98eea]
- Updated dependencies [70d36d9]
- Updated dependencies [aa6d125]
- Updated dependencies [4a09c9a]
- Updated dependencies [7bc003b]
- Updated dependencies [eec6b94]
- Updated dependencies [6f10f68]
- Updated dependencies [af4fbf4]
- Updated dependencies [acb70ec]
- Updated dependencies [98336be]
- Updated dependencies [664355e]
- Updated dependencies [216d15e]
- Updated dependencies [ee0f09a]
- Updated dependencies [42dfbfa]
- Updated dependencies [da7293a]
- Updated dependencies [d68c099]
- Updated dependencies [6314ccd]
- Updated dependencies [216d15e]
- Updated dependencies [8be937e]
- Updated dependencies [be4bbe3]
- Updated dependencies [0521a20]
- Updated dependencies [aa20a8e]
- Updated dependencies [9a1b278]
- Updated dependencies [3ac22ee]
- Updated dependencies [41c8dc7]
- Updated dependencies [853c6bc]
- Updated dependencies [141389c]
- Updated dependencies [9624bf3]
- Updated dependencies [14d24a2]
- Updated dependencies [36f1eb1]
- Updated dependencies [6aa1e8f]
- Updated dependencies [4cda6f5]
- Updated dependencies [56bd242]
- Updated dependencies [6d7af91]
- Updated dependencies [c57fced]
- Updated dependencies [7481281]
- Updated dependencies [18e1868]
- Updated dependencies [195771b]
- Updated dependencies [af9dcfb]
- Updated dependencies [54f0930]
- Updated dependencies [8fecf1a]
- Updated dependencies [cf8632d]
- Updated dependencies [ede486d]
- Updated dependencies [d8a14f3]
- Updated dependencies [51fadb2]
- Updated dependencies [97d5158]
- Updated dependencies [4714f6a]
- Updated dependencies [354c6ec]
- Updated dependencies [e2af370]
- Updated dependencies [b9a53d7]
- Updated dependencies [6f6579d]
- Updated dependencies [7c58d74]
- Updated dependencies [4cda6f5]
- Updated dependencies [c339072]
- Updated dependencies [31b8225]
- Updated dependencies [a31e9ce]
- Updated dependencies [2e1b3ec]
- Updated dependencies [f609093]
- Updated dependencies [f18e0de]
- Updated dependencies [3ae1058]
- Updated dependencies [ed7e95c]
- Updated dependencies [3efc5a5]
- Updated dependencies [1f57d63]
- Updated dependencies [a006454]
- Updated dependencies [244d8f9]
- Updated dependencies [18b47f7]
  - @flow-state-dev/client@0.8.0
  - @flow-state-dev/core@0.9.0
  - @flow-state-dev/workspace@0.8.0
  - @flow-state-dev/projects@0.2.0
  - @flow-state-dev/orchestration@0.10.0
  - @flow-state-dev/workforce@0.7.0

## 0.8.0

### Minor Changes

- 476d896: A coding task no longer waits for your accept once its own pull request holds its work (FIX-3360, part of FIX-3307). With `reviewChanges` and `awaitPullRequests` both on, as the harnesses kit sets them when `review` is on, a run that opened a pull request and pushed every commit to it goes straight to waiting for that pull request to merge or close. Before, the task first asked for a review whose accept landed nothing, and then waited on the same pull request.

  A person is still asked when the run opened no pull request, when it has commits its pull request lacks or the pull request has commits it lacks, when GitHub couldn't be read, when the task doesn't have that pull request on its record, and when `awaitPullRequests` is off.

  Docs: the pages that describe the kit's `review` and `pullRequests` options and the review of a coding run's changes: say that a run whose commits are all on its open pull request is reviewed there, with no accept asked.

- cbd536e: `.fsdev/` is replaced by `.flow-state/data/<app>/`, and a coding run's files stay out of git with no `.gitignore` line (FIX-3177).

  - **One data folder per app.** `createFlowState({ dataRoot })` names it; `createAppCli` passes `dataDir(workingRoot, app)`. A durable profile's default attachments go under `<dataRoot>/blobs/<profile>`, and every block reads the folder as `ctx.dataRoot`. An app that names none uses `<cwd>/.flow-state/data/app/` (`flowStateDataPath(cwd, "app")` from `@flow-state-dev/core/flow-state-dir`).
  - **fsdev** keeps its local store in `.flow-state/data/fsdev/` (`fsdev.db`, or the JSON files with `--store filesystem`); `fsdev dev --app` names the folder for the app it serves.
  - **Bash workspaces** sit under `<dataRoot>/workspaces/`, read from `ctx.dataRoot`. The sweep of dead `run` folders runs on a tool's first use, per data root, not when the tools are built. The keep marker is `.flow-state-keep`. `workspacesRoot(root)` is `<root>/workspaces`: pass the data root.
  - **`.fsdev/` is refused by name** where a host starts (`fsdev run`, `dev`, `chat`, `serve`, an app's `init`, `start` and `doctor`, `createFlowState` with no `dataRoot`, and a coding run's checkout). Nothing reads, moves or migrates it: move what you keep and delete it. `OLD_LAYOUT` and `oldLayoutProblem` are exported from `@flow-state-dev/core/flow-state-dir`, and `createAppCli({ oldLayout })` adds an app's own old paths to the list.
  - **Coding runs need no `.gitignore` line.** A run's question and reply files live in `<checkout>/.flow-state/data/harness-manager/`. The host writes `/.flow-state/data/harness-manager` into the repository's `info/exclude` before it provisions and before it commits a contained turn (`commitTurn({ exclude })`). A branch with any commit of the run's own that touches `.flow-state/` (each commit read, after the completion check's commands ran; changes the base made don't count) is refused when the run settles, and landing lands only the commit that check passed: `LandTarget.checkedCommit`, refused `moved-since-check` when the branch moved since. A repository is still refused when it tracks a run file, or when its own `.gitignore` un-ignores the folder. `checkRepository` counts the host's line. The rule's export is removed from `@flow-state-dev/harness-manager`: no repository needs the line any more. A landing a check passed carries that commit through the merge or push, so a commit made since never lands.

  Docs: the app kit's folder story (FIX-3176's) says `data/<app>/` holds the store, attachments and bash workspaces, and that `.fsdev/` is refused by name. The harness-manager and coding-run pages drop the `.gitignore` line target repositories needed, and say what settlement refuses. The fsdev reference names `.flow-state/data/fsdev/` as the local store.

- ec17d9d: **Breaking: capabilities are now mixins (FIX-3256).** `defineCapability` is `defineMixin`, and a block reads a mixin's fns at `ctx.fns.<name>` instead of `ctx.cap.<name>`. Nothing else changes: blocks still list mixins in `uses`, configure them with `.with()`, and a mixin's helpers are still declared under `fns`. There is no alias, so update every import and call:

  - `defineCapability` → `defineMixin`; `@flow-state-dev/core/capability` → `@flow-state-dev/core/mixin`.
  - Types: `DefinedCapability`, `ConfiguredCapability`, `CapabilityRef` → `DefinedMixin`, `ConfiguredMixin`, `MixinRef`, and every other `Capability` type the same way (`CapabilityConfig` → `MixinConfig`, `InferCapabilitySessionState` → `InferMixinSessionState`, …). The type of `ctx.fns` is `InferMixinFns`.
  - Shipped mixins drop `Capability` for `Mixin`: `createMemoryCapability` → `createMemoryMixin`, `workingMemoryCapability` → `workingMemoryMixin`, `createBashCapability` → `createBashMixin`, `createMcpCapability` → `createMcpMixin`, `createTaskBoardCapability` → `createTaskBoardMixin`, `createWorkforceCapability` → `createWorkforceMixin`, `attachmentsCapability` → `attachmentsMixin`, `createClaudeCodeAgentCapability` → `createClaudeCodeAgentMixin`, `createCodexAgentCapability` → `createCodexAgentMixin`, `createCursorAgentCapability` → `createCursorAgentMixin`, and the rest, with their option types (`*CapabilityOptions` → `*MixinOptions`).
  - The renamed root exports, by package: memory `createWorkingMemoryMixin`, `workingMemoryMixin`, `createEpisodicMemoryMixin`, `episodicMemoryMixin`, `createSemanticMemoryMixin`, `semanticMemoryMixin`, `createDigestMemoryMixin`, `digestMemoryMixin`, `EpisodicMemoryMixinConfig`, `SemanticMemoryMixinConfig`, `DigestMemoryMixinConfig`, `MEMORY_MIXIN_PRESETS`, `MemoryMixinPreset`; orchestration `createTaskToolsMixin`; workforce `createWorkforceMixin`, `WorkforceMixinOptions`, `createRoutinesMixin`, `consultSessionsMixin`, `CONSULT_SESSIONS_MIXIN`, `hireWorkersMixin`, `sourceReadMixin`, `SourceReadMixinOptions`, `mcpCredentialsMixin`, `projectMcpMixin`, `PROJECT_MCP_MIXIN`, `ProjectMcpMixinOptions`, `projectWorkspaceMixin`, `PROJECT_SOURCE_MIXIN`, `WorkerMixinSelection`; harness-manager `harnessReadinessMixin`; claude-code `createClaudeCodeWorkspaceMixin`, `ClaudeCodeWorkspaceMixinOptions`; codex `createCodexAgentMixin`; cursor `createCursorAgentMixin`.
  - A board's and a memory system's handle is `.mixin`, not `.capability`: `uses: [board.mixin]`, `uses: [mem.mixin.with({ recall: false })]`.
  - A worker file picks presets under `mixins:` instead of `capabilities:`, and a stored worker's settings carry `mixins`.

  Store adapters keep their `capabilities` slots, and `GET /capabilities` and `PushCapability` are unchanged.

  Docs: every page that shows `defineCapability`, `ctx.cap`, a `*Capability` export or a worker's `capabilities:` key; the Capabilities concept, reference and "write a capability" pages become Mixins pages; packages/memory/README.md, packages/orchestration/README.md, packages/workforce/README.md, packages/harness-manager/README.md, packages/claude-code/README.md, packages/codex/README.md, packages/cursor/README.md

- 0fbf2f6: The harness kit's `workspace` is optional (FIX-3258).

  - **`harnesses({})` with no `workspace` means coding is off.** The kit serves the coding board alone (the `harnesses` flow's `codingBoard` view, which task cards read), and nothing else: no `coder` worker flow, no readiness context on workers, no `readiness` view, and no readiness check, even with `logReadiness`. An empty `harnesses` slot is fine then; whatever a plugin fills it with is not checked or offered.
  - With a `workspace`, nothing changes.

  Docs: the harness-manager README's kit section gains the no-`workspace` case.

- 27191fb: **A coding task runs on the coding agent its coder names** (FIX-3351). Assigning the task to a coder is how you pick the agent, and nothing overrules it.

  - **Every worker with `flow: coder` names its `harness:`.** One that names none is refused at start, unless the app fills exactly one harness.
  - **A task names its model.** `createTask` takes `input: { model }`, an id or an id with an effort, checked against the coder's own list and refused with the names it does list. A follow-up that names none keeps the model its session last ran on.
  - **Removed:** the kit's `defaultHarness`, a worker's `lock:`, the _Code with_ session field and the `models` view (`CODE_WITH_FIELD`, `codeWithSchema`, `harnessModelsViewRef`), and `chosen` and `sessionId` on the `readiness` view. A `harness`, `plan` or `harnessFeature` on a task is refused by name. A stored `lock` that holds only the agent is ignored; one that holds a model or a mode is refused.
  - **A coding task filed before this version is refused by name.** File it again.

  Docs: the harnesses catalog page, _Coding harnesses_, the kits reference, _Harness runs_ and the `harness-manager` README.

- a9a7178: A task that isn't moving says so one way: its status is `waiting`, and its holds say on what (FIX-3301). A task stores its status in the words apps show, `queued`, `running`, `waiting`, `done`, `failed` and `cancelled`, with no second word beside it.

  - **The stored words change.** `pending` is `queued`, `in_progress` is `running`, `completed` is `done` and `errored` is `failed`. `held` is gone as a status: a task filed with `held: true` is `waiting` on its release, and a release puts it `queued`. `listTasks`' status filter, `updateTask`'s `status` (`"waiting"` holds a filed task, `"queued"` releases it) and `TaskBoardCounts`' keys take the new words. The change kinds and a notice's endings (`completed`, `errored`, `held`, `released`, …) keep theirs.
  - **`keptOpenBy` is gone.** A task whose turn ended on work it filed is `waiting` on a `children` hold; one whose request stopped is `waiting` on that stop's hold; one owed a turn for a steer is `queued`, and the next claim takes it, so it is never left open with nothing to run it. A collection's `setKeptOpenBy` is `parkTurn(id, on)`, and a park or take-up that moves the status publishes a `task-change` item with `kind: "parked"`. Every `waiting` task has at least one open hold; the board's own (`release`, `children`, `suspended`) have `source.kind: "board"` and never reach the Inbox. A filing that asks for `status: "waiting"` with no hold is refused. `waitsForRelease(task)` from `@flow-state-dev/orchestration/tasks` says whether a task waits on its filer's release.
  - **The task view reads the stored status.** `TaskView.state` and `TaskViewStatus` are gone: a view's `status` is the stored one, and _waiting on you_ is its `hold`. Harness Manager's coding board rows and Teammates' task signals read `status` too.
  - **A model's release follows the filing rule.** `updateTask({ id, status: "queued" })` on a held task with no assignee gives it to the board's one worker, or is refused `no_taker` naming who can take it, and the task stays `waiting`. An action's caller releases as before.
  - **A row stored under an old word is refused by that word** (`unknown-status`): nothing claims it and every write declines. Boards written before this change start fresh.

  Docs: the items and task-collections references list `parked` among a `task-change` item's `kind` values; the task-board page's status table and the _Hold_ glossary entry take the six words and the holds that say why; `keptOpenBy` leaves the task-board, background-work and task-collections reference pages.

- 5083980: A worker flow declares three entry points, and `workerFlow` installs its task board (FIX-3303).

  - **Three entry points.** A `workerFlow` build gets `(installation, taskBoard)` and returns the flow's definition with `onMessageReceived` (another worker's message), `onTaskReceived` (a task for this worker, a turn or an entry `workerTaskEntry` built) and `onTaskSettled` (a task this flow filed ended) beside its actions. `workerFlow` defines it with the session's task board installed: the task actions, the board's views, its internal entries and the task entry. The flow's turns compose `taskBoard.tools`; its own blocks reach the board with `taskBoard.tasks(ctx)`, `taskBoard.planned` and `taskBoard.triggerPass`. With no `onTaskSettled`, an ending lands as a line and wakes no turn. Its roles are read from what it declares, so `roles` beside a definition is refused. A misspelled entry point, an `onTaskReceived` under `task.actions`, or a piece the board installs declared by hand is refused by name.
  - **`work` is now `onTaskReceived`.** The task entry's old name is refused by name at hire.
  - **Removed:** `defineSessionBoard`, `SessionBoard` and `SessionBoardOptions` (declare the entry points instead), and orchestration's notice policy (`decideNotice`, `NoticePolicy`, `NoticeDecision`). A retried ending still runs the board, and a waited-on ending still resumes its filer.
  - **Registration refuses a worker whose `delegates:` names no worker that takes tasks**, on a flow that runs a task board, naming the worker and the list.
  - **The entry points, by name:** `WORKER_ENTRY_POINTS` lists them, `WorkerEntryPoint` is one of them, and `WorkerFlowEntryPoints` types a definition's three. `WorkerTaskBoard` is what a build's `taskBoard` holds.
  - **One board name:** `WORKER_TASK_BOARD_ID` (`"tasks"`), from `@flow-state-dev/workforce` and `/browser`, replaces the literal.
  - **Renamed so a public name says which board:** `filingConversationBoard` → `filingTaskBoard`; orchestration's `createCheckBoard` → `createCheckTaskBoard` and `TaskToolActionsBoard` → `TaskToolActionsTaskBoard`; harness-manager's `SessionDoorBoard` → `SessionDoorTaskBoard`, `runBoardSegment` → `runTaskBoardSegment`, and the session door's `board` option → `taskBoard` (the old option is refused by name).

  Docs: packages/workforce/README.md (`workerFlow((installation, taskBoard) => ({ ... }))` with its three entry points, `WORKER_ENTRY_POINTS`, `WorkerEntryPoint`, `WorkerFlowEntryPoints`, `WorkerTaskBoard`, `WORKER_TASK_BOARD_ID`, `filingTaskBoard` for `filingConversationBoard`, and `defineAgentWorkerFlow`, which builds the built-in `agent` flow for an app that registers its own copy under `workerFlows`) and packages/harness-manager/README.md (`SessionDoorTaskBoard`, `runTaskBoardSegment` and the session door's `taskBoard` option, for their old names); the workers guide's custom worker flow page takes the three entry points and `workerFlow((installation, taskBoard) => ({ ... }))` in place of `defineSessionBoard` and its spreads; the reference tables for worker roles and task tools drop `defineSessionBoard` and name `workerFlow`, `onTaskReceived` and `WORKER_TASK_BOARD_ID`; the task-collections reference drops the notice policy.

### Patch Changes

- fde45a5: `atomicWriteFile` is exported from `@flow-state-dev/engine/host`, for a store or host that keeps state in files (FIX-3152). It writes through a temporary file and a rename, so a crash leaves the old file whole; `{ mode: 0o600 }` makes a new file readable by its owner only, and `{ fsync: true }` syncs before the rename.

  Docs: packages/harness-manager/README.md names `assertPositiveInt` among the guards a host runs at its own door: it refuses a timer setting (`runTimeoutMs`, `maxAttempts`, `workspace.provisionTimeoutMs`) that is not a whole number from 1 to `MAX_TIMER_MS`, before any task is claimed.

- e5237cf: The worker flows, the roster flow and the error reporter attach their lifecycle work as hooks (FIX-3133): a worker flow loads its worker in `request.hooks.requestStarted`, the error reporter releases its claim from the report entry's `hooks.actionErrored`, and the harness manager's review step discards its screenshots from `blockCompleted` / `blockErrored` fills. Behaviour is unchanged, except that a failed claim release or screenshot discard is now reported on the request's logger. The message for a turn that loaded no worker names `request.hooks.requestStarted`.

  Docs: none beyond the hooks pages in the core changeset.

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

- 9307381: Every review, comment and check that arrives while a coding task is open reaches the task, in order (FIX-2994). Before, only the first of several was read, and the rest were refused while marked delivered. A message the task has no room for now ends `refused` in the message log, with the reason. A flow of your own asks for the same with `messageReceivedEntry({ steersOpenTask: true })`.

  Docs: apps/docs/docs/reference/harness-runs.md

- a382ce4: Stopping an app ends the coding-harness readiness checks it started (FIX-3236).

  - **`KitStartedHost.signal`** (optional). A kit's `onStarted` gets an `AbortSignal` that aborts as `dispose()` begins; the engine always passes it. A kit whose work starts a process, or waits on one, ends it then, so it never outlives the app. `dispose()` still gives start-up work up to five seconds before the stores close. Code that builds a `KitStartedHost` itself, a test double for instance, can pass a `signal`; without one, its kits get no stop notice.
  - **The harness kit ends every readiness check when the app stops**, whichever read started it: the start log, the readiness view, or a task's check. Claude Code's check no longer keeps running, and writing under `$HOME`, after the host stops.
  - **`harnesses({ logReadiness: true })` checks once the app serves**, as the kit's start-up work, not while the kit installs, so `dispose()` waits for it. A process that only resolves the runtime (`fsdev run`, chat) no longer prints the table. A stopped app prints no table.
  - **Claude Code's check closes its login probe when stopped.** Under `prefer-login` with `ANTHROPIC_API_KEY` set, the check first asks Claude Code whether a login works without the key. That probe now hears the check's `signal` too (`applyClaudeCodeAuthPreference(env, { signal })`), so a stop closes it instead of leaving it running for up to ten seconds. A stopped probe answers unknown: the key is kept and nothing is remembered.
  - **`harnessReadiness(slots, { signal })`**: the host's stop. Once it aborts, every running check is aborted and reads as unanswered; a check started after it reads that way at once.

  Docs: the harness kit's `logReadiness` option says the checks run once the app serves and end when it stops. The kit reference's `onStarted` host gains `signal`.

- 6187037: A teammate's task now says what it is doing while it runs, as a coding task already did (FIX-3334). Its status note reads _Thinking…_ as the turn starts, then follows each tool call it makes, whether or not the model reports progress itself; a note the model writes with `reportProgress` still stands. In Teammates, each task card leads with who does it: the teammate's bot, or the harness's mark (Claude Code, Codex, Cursor) for a coding task. `PROGRESS_NOTE_MS` is no longer exported from `@flow-state-dev/harness-manager`, with no replacement: drop the import.
- 6488ec2: A zod schema made by another copy of zod is accepted wherever a schema is checked (FIX-3157, part of FIX-3152). An npm install can give each package its own copy of zod: `@anthropic-ai/claude-agent-sdk` asks for zod 4 as a peer, npm puts it at the top of `node_modules`, and each `@flow-state-dev` package then gets a nested zod 3. A schema from one copy is not an instance of another copy's classes, so an app installing `@flow-state-dev/claude-code` beside `@flow-state-dev/workforce` refused its own session fields at start. Workforce's session fields, the harnesses kit's `worker.settings`, a resource's or collection's `edges`, and the goal-seek loop's `stateSchema` now recognise a schema by its shape.

  - `@flow-state-dev/core/helpers` exports `isZodSchema(value)`, which says whether a value is a zod schema from any copy. `isZodObject` now narrows its argument to a zod object.

- Updated dependencies [822a0c6]
- Updated dependencies [d9c3ded]
- Updated dependencies [858493a]
- Updated dependencies [43e34a2]
- Updated dependencies [9576300]
- Updated dependencies [f2a5353]
- Updated dependencies [0352b81]
- Updated dependencies [ea2acc6]
- Updated dependencies [919bb50]
- Updated dependencies [0b8c802]
- Updated dependencies [cfd9d29]
- Updated dependencies [ff7969e]
- Updated dependencies [1e37284]
- Updated dependencies [ebbfe5f]
- Updated dependencies [cf0bc25]
- Updated dependencies [cbd536e]
- Updated dependencies [fd020fa]
- Updated dependencies [f069470]
- Updated dependencies [ec17d9d]
- Updated dependencies [95895e4]
- Updated dependencies [ae65366]
- Updated dependencies [ba85a12]
- Updated dependencies [7238689]
- Updated dependencies [bc0c1a9]
- Updated dependencies
- Updated dependencies [e5237cf]
- Updated dependencies [b184af8]
- Updated dependencies [044eadf]
- Updated dependencies [c1d353a]
- Updated dependencies [ea7871c]
- Updated dependencies [0a38494]
- Updated dependencies [a9a7178]
- Updated dependencies [e3bdb68]
- Updated dependencies [2b83ae3]
- Updated dependencies [5e0d0d2]
- Updated dependencies [9307381]
- Updated dependencies [27191fb]
- Updated dependencies [08e5a3f]
- Updated dependencies [a382ce4]
- Updated dependencies [9cfd616]
- Updated dependencies [f2f4217]
- Updated dependencies [6187037]
- Updated dependencies [7b69b87]
- Updated dependencies [b63162a]
- Updated dependencies [45e409f]
- Updated dependencies [14787c5]
- Updated dependencies [32cb32c]
- Updated dependencies [5083980]
- Updated dependencies [e3bfe8e]
- Updated dependencies [9c27ccc]
- Updated dependencies [e0e1f98]
- Updated dependencies [e332eaa]
- Updated dependencies [e37a5d5]
- Updated dependencies [0fbd956]
- Updated dependencies [08247ca]
- Updated dependencies [1768743]
- Updated dependencies [187964b]
- Updated dependencies [b513c6a]
- Updated dependencies [08247ca]
- Updated dependencies [6488ec2]
  - @flow-state-dev/core@0.8.0
  - @flow-state-dev/workforce@0.6.0
  - @flow-state-dev/orchestration@0.9.0
  - @flow-state-dev/client@0.7.1
  - @flow-state-dev/workspace@0.7.0
  - @flow-state-dev/projects@0.1.0

## 0.7.0

### Minor Changes

- ebe2165: The coding board view's task names its requests (FIX-3019).

  - **`requests` on `CodingBoardTask`.** On the task the input's `taskId` names, the requests its runs were admitted under, every attempt's, once each; `null` on every other task. A run session can hold several tasks' work (a follow-up runs in the same session), so a screen filters the session's items to these requests to show one task's own work. Optional: a client reading a server from before it treats a missing field as unknown.

  Docs: apps/docs/docs/reference/harness-runs.md (`requests` on the coding board's task, and why a popup filters its run session's items by it).

- f2d4221: A coding run's phase is now its mode (FIX-2877). The public word is mode; the old names are gone, with no alias.

  - **Breaking: the renames.** `PhaseSpec` is `ModeSpec`, `PhaseDoneVerdict` is `ModeDoneVerdict`, `PhaseRunContext` is `ModeRunContext`, and the kit's `codingPhase` is `codingMode`. `harnessManager`'s `phase` option is `mode`, and a run context's `phase` field is `mode`.
  - **Breaking: the shape.** A mode is `{ name, instructions, doneWhen }`. `name` was `phase`. `instructions` was `buildPrompt`. `doneWhen` holds what was three fields: `check` (was `isDone`), `timeoutMs` (was `doneTimeoutMs`) and `validate`. `commandCheck(mode, options)` takes and returns a mode. A session door's `runOf(task)` answers `{ issue, mode }`, `mode` being the name the run is keyed by.
  - **Breaking: the kit's mode is `default`.** A run of the harness kit's `coder` flow is now keyed `<epic>/<issue>/default`, and its branch and checkout end in `default`. Its runs were keyed `code` before. A run stored under `code` is not read: a task in flight on one starts a fresh run under `default`.

  Docs: packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (every `PhaseSpec`, `phase:` option, `buildPrompt` and `isDone` example becomes the mode shape)

- 3df6bf8: A coding task runs on the run settings its first claim froze, for its whole life (FIX-2878).

  - **The run starts on the task's harness.** The harness kit's coding flow now runs a task on the harness the server filled on it at filing. It falls back to its worker's `harness:` line, then the kit's `defaultHarness`, only for a task that carries none. A no-pick filing to a worker whose own `harness:` names another harness runs on the default.
  - **The first claim freezes the settings.** It writes the harness, the model, the plan setting, the review mode and the task's mode on the run record (`frozenHarness`, `frozenModel`, `frozenPlan`, `frozenReview`, `frozenMode`). Every later attempt, a steer, a message, a line typed in the run's session, and the `harness` action read them. A change to a worker's file or to the kit's defaults reaches only tasks not yet claimed. A frozen harness the app no longer has fails the task by name (`harness_removed`). The worker's `lock:` is checked against the frozen settings at every claim.
  - **Breaking: a run from before this change starts a fresh session, once.** A run record that froze no settings and holds a session is not resumed at its next claim, because that session may be another harness's. That claim freezes the settings. A line into a finished task whose record froze none is refused (`SessionDoorRefused`, reason `before-run-settings`) and says to file a new task.
  - **`harnessManager`'s input takes `runSettings`**: the settings a host resolved for the task, which an attempt whose record froze none writes. Without it nothing is frozen, as before.
  - **`source` is no longer written** on the run record. It can't tell two harnesses apart. A stored one still parses.
  - **The coding board** shows a task's filled harness before any run reports one.

  Docs: packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (the run settings a task keeps once claimed, the fresh session at upgrade, and the `before-run-settings` refusal)

- fd82133: A coding task names the mode it runs in, and the server writes its run settings at filing (FIX-2878).

  - **Breaking: `mode` and `issue` replace the feature marker.** A task for the harness kit's `coder` flow names the work it is as `input.mode`, one of the modes the app registered, and the tracker issue it works on as `input.issue`: `{ mode: "implement", issue: "FIX-2165" }` where `harnessFeature: { issue }` was. A task that names no mode gets the app's `defaultMode` written in at filing. The filing is refused by name, and nothing is filed, when the mode isn't registered (`mode_unknown`, naming the modes there are; an inherited name such as `constructor` is no mode), when the mode's `requires` names a field the task lacks (`mode_needs_input`), and when `issue` isn't a tracker key (`issue_malformed`).
  - **Breaking: `harnessFeature` is refused on any write.** A filing or an update that sends it is refused with `legacy_marker`, never translated. A task stored before this change that carries it is refused at claim by name (`legacy_marker`), and nothing runs: file it again with `mode` and `issue`. On any other row stored before this change, a `mode` or `issue` was whatever a model wrote, so it is ignored: the row runs the app's default mode on no issue, as it did before. One whose `mode` or `issue` isn't a non-empty string is refused at claim (`input_refused`, naming the field) and nothing runs.
  - **Breaking: the marker's names are gone, with no alias.** `HARNESS_FEATURE_KEY`, `harnessFeatureSchema`, `namesHarnessFeature` and `harnessFeatureOf` are no longer exported. `harnessManager` takes `trackerIssueOf(input)` for a board read from the claim: the issue a task names, which its run works on. With none given, no task names one, and a task stored with the old `harnessFeature` key runs as a task that names no issue.
  - **The run settings are the server's.** A coding task's `harness`, `model` and `plan` are written only by the server: a filer's are dropped, as are a `doneWhen` and a `workspace`, which are a mode's. A task filed from inside a coding run carries that run's harness; any other carries the kit's `defaultHarness`, on whatever worker the filer chose. Decided once per call, so a replayed call stores what its first attempt filled. Runs still start on their worker's `harness:` line until the settings are read at claim, in a later change.
  - **A worker's `lock:`.** A coding worker's file can fix the `harness` and `mode` its tasks run with: `lock: { mode: answer }`. A filing or a move that differs is refused (`mode_locked`, `harness_locked`), naming the worker, its value and the one asked for, and is never swapped to fit. A task filed before the lock was set is refused at its claim, and nothing runs.
  - **`isCheckedCodingTask(task)`**, from `@flow-state-dev/harness-manager/kit`: whether the coder flow's filing check wrote a stored task's input. A reader of stored coding tasks outside the flow asks it before it trusts the task's `mode` or `issue`.
  - **Shift Manager's EM** files feature work as `{ mode: "implement", issue }`.

  Docs: packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (replace the `harnessFeature` paragraph with the coding task's input: `mode`, `issue`, the server-written run settings and `lock:`); the harness kit's docs gain where a coding task's harness comes from, and `isCheckedCodingTask` for apps that read stored coding tasks.

- 837c908: A coding task runs on the model its first claim froze (FIX-2878).

  - **A harness value names its default model.** `Harness` takes `defaultModel`: the model a run fed none uses. `codexHarness({ model })` and `cursorHarness({ model })` set it from a model their options name outright; `cursorHarness()` with none names `"default"`, Cursor's own pick. `claudeCodeHarness()` names none.
  - **Breaking: `HarnessFeeds.model` carries a model selection.** It resolves a `HarnessModel` (exported from `@flow-state-dev/core/harness`, with `harnessModelSchema`, `harnessModelId` and `harnessModelLabel`): an id, or an id with params. A host that hands the feed to a block taking a model id maps it with `harnessModelId`. The harness values hand the fed model to their vendor in place of their own `model` option; with none fed, the option stands.
  - **The server writes a coding task's model at filing.** A filing outside any coding run carries the default harness's `defaultModel` beside its harness; one from a coding run carries that run's model.
  - **The first claim freezes the model and feeds it to every run.** The task's model, else its harness's `defaultModel`, else the default the harness's `models()` list marks at that claim, is frozen as `frozenModel` and fed to each attempt, steer and talk through the `model` feed. A later change to the default reaches only tasks not yet claimed.
  - **A model the harness can't run is refused by name.** At the first claim, a task's model must be one the harness's `models()` lists, a variant's params included. Otherwise the run uses the harness's default, and the refusal, naming the model and why, is on the run record (`frozenModelRefusal`) and the coding board row (`modelRefused`).
  - **A worker's `lock:` can pin `model`.** Compared whole: the same id with other params is refused, at filing and at claim (`model_locked`).
  - **`codexHarness({ thread: { model } })` and `cursorHarness({ agent: { model } })` keep working.** A model named in the Codex thread options, or in Cursor's `agent` or `send` options, is handed to the block as its one model setting, so the block's "set together" refusal no longer fires.
  - **`listClaudeCodeModels` takes a `signal`**, and `claudeCodeHarness().models` passes its caller's: a stopped list closes Claude Code at once.
  - **`harnessStub` records the model** each run was fed (`StubRun.model`).

  Docs: packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (where a coding task's model comes from: the task, then the harness's `defaultModel`; the model check at the first claim; `lock: model`), and the core harness reference (`Harness.defaultModel`, `HarnessFeeds.model`, `HarnessModel`)

- 7fc2a86: A coding task runs in plan mode exactly when its harness is a plan harness, and a plan run that writes fails by name (FIX-2878).

  - **A plan harness is one whose own level is `read-only`** (`Harness.access`). Its runs are plan runs whatever a task's `plan` says. No host checks a harness id for this.
  - **Breaking: `claudeCodeHarness({ plan: true })` is read-only.** Its `access` is always `"read-only"`, so every run of it gets Claude Code's reading tools only (`Read`, `Grep`, `Glob`) in `dontAsk`, no MCP servers and no checkout settings.
  - **The server writes a coding task's `plan` at filing**: the filing run's, else what the default harness implies. A filer's `plan` is dropped.
  - **The first claim freezes it** (`frozenPlan`). A task asking for plan on a harness that isn't a plan harness is refused at its claim, by name (`plan_unsupported`).
  - **A worker's `lock:` can pin `plan`** (`plan_locked`), at filing and at claim. `WorkerLock` gains `plan`.
  - **A plan run that wrote fails its attempt, by name.** After every turn of a plan harness (`harnessManager`'s `harnessAccess: "read-only"`), an errored or thrown one included, the manager checks the run's own checkout against the commit its branch was cut at: its files, HEAD, its branch and its index. It never reads the shared git directory, so other tasks' refs, a `fetch` or a `gc` never fail it.

  Docs: packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (where a coding task's plan setting comes from: a plan harness, `lock: plan`, `plan_unsupported`, and the plan-run check), and the Claude Code harness reference (`claudeCodeHarness({ plan: true })` is read-only)

- a773670: A coding run's review shows the screens it changed, before and after (FIX-3045).

  - **`commandCheck(mode, { screenshots })`** runs the project's screenshot command once the checks pass, at the run's head in its checkout and at its base in a copy, and keeps the PNGs it wrote in the user's files. Each command names `{ command, paths }`, and runs only when a file the run changed matches one of its `paths` globs. The command is told where to write in `FSD_SCREENSHOTS_DIR`, and screens are matched by file name. A screen is `changed`, `unchanged`, `added` or `removed`, with changed screens first and at most 12 kept; the rest are counted. A command that fails, times out or writes nothing gives the reason as `problem`, and never changes the verdict. `screenshots.timeoutMs` is added to the check's time.
  - **The review carries them.** `ModeDoneVerdict.screenshots` is kept on the run's decision and put on the review as references, and `reviewDetail(...)` reads them as `screenshots: { screens, leftOut, problem } | null`. A review kept before this release reads as `null`.
  - **The coder kit's `screenshots` option** (`{ commands?, timeoutMs?, env? }`, default time 10 minutes): the commands to run, or, on a project host, the project's own (`projectScreenshots()`). The time is reserved in the drain budget only on a host that names it.
  - **A project names its screenshot commands.** A project gets `screenshots: [{ command, paths }]` (default none), set when it is created or with the new `setScreenshots` action, refused `invalid-screenshot` when a command is empty or one a shell would read as more than one program, or names no paths.
  - **`keepBytesForUser(ctx, files)`** (core, `@flow-state-dev/core/internal`) keeps bytes a block made in the user's files, all or nothing, and returns their references. The engine refuses a file over the attachment size limit before it keeps any.

  Only the user who started the run can load its images. On an organization board, everyone else sees "Couldn't load".

  Docs: packages/harness-manager/README.md (the `screenshots` option on `commandCheck`), packages/workforce/README.md (`projectScreenshots()`, a project's screenshot commands for `commandCheck`), apps/docs/docs/reference/kits.md (the coder kit's `screenshots` option), apps/docs/docs/reference/workforce.md (a project's `screenshots` setting)

- fc5d2d4: A coding run's report is read whole, and a long answer keeps it (FIX-3019).

  - **`runReport` gains `lead` and `extra`.** `lead` is the prose before the report's first section; `extra` is every other section the answer has (such as "Next steps"), in order, as `{ heading, text }`. A sub-heading (`###` and deeper) stays in the lead, What changed or the other section it sits in. The new `RunReportSection` type is exported from the package root and `/browser`.
  - **The report is the one at the end.** When an answer names one of the report's sections earlier (a plan's "Checks"), the report is the run of the brief's sections at its end; the earlier one is read as an `extra` section.
  - **Changed: the lead no longer joins What changed.** An answer that opens with prose and has no What changed section now reads with that prose as `lead` and `changed: null`. A heading the reader doesn't know now opens an `extra` section instead of being dropped.
  - **`reviewDetail` carries `report`.** It is `runReport(answer)`, read on every call, so a review stored before this release gets one too; `null` when the answer has none of the report's headings.
  - **The coding board view's task carries `report`.** On the task the input's `taskId` names, its ended answer read as the run's report; `null` elsewhere. It is a required, nullable field on `CodingBoardTask`: a task built by hand (a test fixture) sets `report: null`.
  - **A long final message keeps its end.** The answer on a run's output and review stop is still at most 8,000 characters, but a longer message now keeps its report (the end) whole when it fits, with as much of the head as fits before it and one line saying the middle was left out. A message with no report keeps its head, as before.

  Docs: apps/docs/docs/reference/harness-runs.md (`report` on the coding board's task; a long answer keeping its end) and packages/harness-manager/README.md (the run report: `runReport`, `lead`, `extra`, `reviewDetail`'s `report`).

- c5e6759: A running coding task's note says what its run is doing now, in words a person reads, the same for every harness (FIX-2984).

  - **`HarnessActivity` gains `{ kind: "thinking" }`.** A harness reports a whole block of reasoning as thinking, with no text: a host can say the run is thinking, never what the model reasoned. `harnessActivityOf` maps Codex's and Cursor's `reasoning` event and Claude Code's `reasoning_complete` to it; reasoning deltas are still not activity. Claude Code reports each thinking block, and Cursor its reasoning, beside the tool calls they already reported. A host that switches over `activity.kind` handles a third kind.
  - **The task's `statusNote` reads as a sentence.** harness-manager writes a tool call as what the run is doing to what: `Running pnpm test`, `Editing src/a.ts`, `Reading README.md`, `Searching "codename"`, `Fetching https://…`, `Updating the plan`, else `Using <tool>` and what it touches. Thinking reads `Thinking…`; a message still reads as its first line. It was `<tool>: <what it touches>` (`Edit: src/a.ts`).
  - **The run's own phases are noted too.** A run notes `Preparing worktree…` as it starts, and `Checking the work…` while its mode's completion check runs, through the same fenced write, so a replaced attempt's note still declines. A retried task no longer shows its last attempt's note while the new one starts, and a completed task's last note is its last phase.

  Docs: packages/core's harness reference (`HarnessActivity`, the `thinking` kind and what each harness reports) and apps/docs's harness-manager page (what a task's `statusNote` says while it runs, with the phase notes).

- 59e8192: A worktree's long-running process (a dev server, say) belongs to the workspace host now, and one user's runs can work in the live checkout (FIX-2251).

  - **Host processes.** `localWorkspaceHost({ processes })` declares the commands a host may run in its worktrees, by name: `{ dev: { command: ["pnpm", "dev"], port: true, pass: [...] } }`. `host.startProcess(target, name)` starts one in a worktree the host lists, in a process group of its own, on a free loopback port it is told as `PORT`, with its output in a log. It keeps running after the caller (and the host process) ends, until `host.stopProcess(target, name)` or the worktree's removal. Its environment is the host's child environment plus the names `pass` lists, never the server's whole environment. `host.processes()` lists what runs, from a registry under the host's root, so a restarted host and `fsdev worktrees` see it; a process that ended, or whose id now names another process, is dropped. A name the host does not declare is refused, `undeclared-process`.
  - **Removal stops them first.** `host.remove` stops the worktree's processes (SIGTERM, then SIGKILL) once every refusal check has passed, then removes the worktree. A refused removal stops nothing.
  - **`fsdev worktrees <root> --serve <dir> --name <name>`** starts the process a host on that root declared, and **`--stop <dir> --name <name>`** ends it. The listing shows each worktree's processes with their port and log, and `--json` adds them as `processes`.
  - **The live checkout.** A run source can answer `{ kind: "repo", repo, live: true }` for a repository the host lists: the run works in that checkout itself, with no worktree and no branch cut. It is refused while the checkout is on a preview branch (`preview-on`), and `host.remove` refuses the checkout (`live-checkout`). `projectWorkspace`'s checkout entries take `live: { userId }`, naming the one user whose runs work there, matched on the run's verified user; every other user still gets a worktree. The preview build is refused, `checkout-in-use`, while a run holds the checkout in use.
  - **The turn's brief.** A harness session's place carries the session's verified `userId`, and `HarnessSessionWorkspace.processes(place)` names what the host runs where the session works, with its address, in each turn's brief.
  - **`stopProcessGroups` and `signalProcessGroup`** are exported from `@flow-state-dev/workspace`; the local bash sandbox stops its background jobs through them.

  Docs: apps/docs/docs/reference/cli.md (`fsdev worktrees --serve`, `--stop`, and the processes in the listing) and apps/docs/docs/reference/harness-runs.md (host-owned processes, and the live checkout)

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

- 21518ef: A review's accept can close the task now (FIX-3023).

  - **`harnessReviewAnswerSchema` takes `close: true` on an accept that lands nothing.** The task completes at once instead of waiting for its pull requests to merge or close; the pull requests are left as they are. Without it, an accept on a task with a pull request still waits on it, as before. `close` together with `land` is refused when it is given.
  - **The review's data carries `awaitsPullRequests`** (`ReviewDetail.awaitsPullRequests`): whether an accept that lands nothing waits on the task's pull requests, so a card offers closing only then. `reviewDetail` reads it as `false` on a review recorded before it.

  Docs: packages/harness-manager/README.md (the review answer's `close`, and `awaitsPullRequests` on the review data).

- e8c6a5c: _Code with_: a user picks the coder and model for their conversation's coding work, and every coding task filed from it runs on that pick (FIX-2879).

  - **`codeWith`, the harness kit's session field.** The harness kit fills workforce's `sessionFields` slot with `codeWith: { harness, model?, plan? }`, written by each of the user's turns (`written: "turn"`): send it as `client.send(sessionId, text, { fields: { codeWith: { harness: "codex", model: "gpt-6-luna" } } })`, or write it with `setSessionFields`. It stays on the conversation, so a reload, and a turn no user started, read it. The kit exports `CODE_WITH_FIELD`, `codeWithSchema` and the `CodeWith` type from `@flow-state-dev/harness-manager/kit`. `plan` is stored but not read yet.
  - **Checked where it is written.** A harness the app didn't fill, a model its harness doesn't list (a variant's params included), or a `plan` that isn't a boolean refuses the whole request: neither the pick nor the message is stored. A harness's own `defaultModel` is taken without asking its list.
  - **The run settings a coding task carries** now come from the pick. Filed from the user's conversation, a task carries its `codeWith`; filed from a task's or a delegate's session, it carries the current `codeWith` of the conversation that session's work traces to, not a copy taken when the session opened. With no pick, the server's default applies as before. A filing whose conversation can no longer be found (deleted, or made again under its id) is refused with `no_root`, and nothing is filed. Inside a coding run, a task still carries that run's settings. Below one (a task a coding run filed, directly or through tasks and plan steps that code nothing), it carries that run's settings too, `plan` included, whatever the conversation's pick: the run writes them on its session in the session field `codingRun`, which no request can set, and each task filed below it carries them. A filing below a run whose conversation can no longer be found is still refused with `no_root`. A filing from a workstream lead's or project coordinator's session still takes the default.
  - **The harnesses flow's `models` view** answers one harness's model list and its own default model, for a picker: `client.view(harnessModelsViewRef(), { harness })` from `@flow-state-dev/harness-manager/browser`, `refresh: true` to read the list again. A harness whose list failed offers only its default. A harness the app didn't fill is refused.
  - **The coordinator's context names the pick.** Under the readiness rows, the conversation's pick replaces the default coder's line, by the harness's label: coding work runs there, and a coder the user names in words is picked in _Code with_.
  - **An action's input is parsed asynchronously** (engine), so a schema with an async check refuses the input before the user's line is stored.
  - **`ctx.requestRuntime.startedAtMs`** (core): when the running request started, the same on each attempt and resume.

  Docs: harness-manager README and its docs page (_Choosing the harness_: a user's pick reaches the task through `codeWith`; _Which harnesses can run here_: the `models` view), the workforce overview's _Serving it to your users_ (`codeWith` as an example of a turn field)

- 8ddda9c: A run's commits come with their log, and a git read in a run's checkout runs none of the checkout's commands (FIX-2983).

  - **A commit log beside the subjects.** `readRunCommits(cwd, base, cut, { log: true })` adds `log`: each commit newest first as `{ sha, subject, author, at, merge }` (`RunCommitEntry`, `runCommitEntrySchema`). The run changes view's `commits` and the stored review data (`ReviewDetail.log`, `round.log`, as `ReviewCommit`) carry it. A review stored before this reads `log: null`; fall back to `subjects`.
  - **No command from the checkout runs on a read.** A coding run can write its checkout's git config and attributes at any moment, and some git reads run a command named there. Every read harness-manager makes in a run's checkout (the diff, each file's patch, the working-tree reads, the commit log, and the coder flow's end-of-run check of whether a run changed files) now runs only commands that never read a working-tree file through git, each command taking only the argument shapes these reads use (a bundled, abbreviated or later-wins flag is refused), with every diff and log under `--no-ext-diff --no-textconv`, the excludes file, diff order file and submodule diffs pinned, fsmonitor, signature checks and transports switched off, and no system or global config. The working tree is read from disk, raw and never through a link, and its lines are counted in a scratch directory with no repository. Before, opening a run's changes, or a run ending, could run a command the run had named, in the server process.
  - **Working-tree reads are bounded.** A file whose size differs from its blob's counts as changed unread; the rest are hashed up to 50,000 files, 512 MB and 8 seconds a read (kept between reads while a file is unchanged, so a large checkout is finished over the next polls). Past a limit, the changes view answers `verified: false`, and the coder flow's run-end check counts the run as having changed files, so its checks run. A file copied for its lines is read no further than 4 MB.
  - **Working-tree reads count raw content.** A checkout that converts line endings on commit (`core.autocrlf`, an `eol` attribute) can read a file as changed where `git status` wouldn't.
  - **workspace: `runBytes`.** `run`, with standard output as bytes, for output that isn't text (a blob's content). Same wall clock and environment allowlist as `run`.
  - **Where these live.** The run reader is in `@flow-state-dev/workspace` (see the FIX-2930 note), so `readRunCommits`, `readRunDiff`, `readRunFilePatch`, `RunFileNotChanged`, `MAX_COUNTED_FILES`, `runCommitEntrySchema` and `RunCommitEntry` are imported from there, not from harness-manager.

  Docs: packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (`log` on `readRunCommits`, the view's `commits` and the review data; the note that reads in a run's checkout run no checkout-named command); packages/workspace/README.md (`runBytes`)

- 019b156: A harness is a core value, and the harness packages no longer depend on the harness manager (FIX-2928).

  - **`@flow-state-dev/core/harness` exports `Harness`, `harnessSchema` and `HarnessFeeds`**, beside `HarnessBlock`, plus the tool-approval feed's types (`HarnessToolApprovalHook`, `HarnessToolApprovalRequest`, `HarnessToolApprovalDecision`). A harness package, or a harness of your own, imports these from core.
  - **One feed type.** A task run and a session turn both hand a harness `HarnessFeeds`. Required: `cwd`, `resume`, `onSession`, `onUsage` and `worktree` (the run's directory, for a fence that names it; a task run now hands it too). Optional: `model` (a session turn's pick), `onSteerable`, `onActivity`, `onEvent`, `onToolApproval`.
  - **Breaking:** `@flow-state-dev/harness-manager` no longer exports `Harness`, `HarnessFeeds`, `HarnessSessionFeeds` or the tool-approval feed types. Import them from `@flow-state-dev/core/harness`; `HarnessSessionFeeds` is `HarnessFeeds`. No alias.
  - **Breaking: `claudeCode()` is gone; fill `claudeCodeHarness()` instead,** the way you fill `codexHarness()` and `cursorHarness()`: `fill: { [harnesses.slots.harnesses]: [claudeCodeHarness(), claudeCodeHarness({ plan: true })] }`. `plan: true` gives the `claude-code-plan` value. A run's work collections (`observed-file-ops`, `observed-gaps`, the plan record) are served by the flow that runs it, so there is no `claude-code` flow.
  - `@flow-state-dev/codex` and `@flow-state-dev/cursor` drop their dependency on `@flow-state-dev/harness-manager`.

  Docs: packages/claude-code/README.md · packages/harness-manager/README.md · apps/docs/docs/reference/kits.md, apps/docs/docs/reference/harness-runs.md and apps/docs/docs/build/webhooks/github-reviews.md (every `claudeCode()` becomes `claudeCodeHarness()` in the `harnesses` fill; the `claude-code` flow is gone)

- 0d4c5fe: - **`run`, `RunOptions`, `GIT_TIMEOUT_MS` and `CHECKOUT_CLEANUP_TIMEOUT_MS` are no longer re-exported from `@flow-state-dev/harness-manager/checkout`.** Import them from `@flow-state-dev/workspace` (FIX-3099).
- f6909fd: A coding run is found again only by its named branch (FIX-3099).

  - **Runs recorded before runs were named are no longer found.** A run record whose branch is the long `conductor/<tenant>/<org>/<user>/<board>/<issue>--<phase>` shape, or the older shape without the organization, is no longer read: the run derives a new name, branch and checkout from its task, and the old tree is left where it is.
  - **Removed from `@flow-state-dev/harness-manager/checkout`:** `worktreeNameFor` (use `runName`, which is the name every run's worktree entry carries), and the `orgless` and `nested` fields of `RunLocation`.

- d86c8b4: Removes unused root exports from `@flow-state-dev/harness-manager` (FIX-3099).

  - **`repositoryIdentity` is no longer re-exported.** Import it from `@flow-state-dev/workspace`, which declares it.
  - **Twenty helper functions are no longer exported from the root.** Nothing outside the package called them; the manager, the session flow and the coder still use them inside. No replacement: `describeTenant`, `withDeadline`, `progressNoteOf`, `commandChecksFailure`, `commandChecksSummary`, `harnessSessionTitle`, `harnessSessionAttachedTo`, `defaultIssueSpecPath`, `isTrackerIssue`, `readIssueSpecSection`, `grantMatches`, `heldToolCallOf`, `heldToolDecision`, `toolApprovalOutcome`, `toolApprovalStop`, `runOwnerOf`, `runTopicPrefix`, `readHarnessUsage`, `recordHarnessUsage`, and the marker reader readAskMarker.
  - **`shellWord` leaves the root.** Import it from `@flow-state-dev/harness-manager/browser` or `@flow-state-dev/harness-manager/work-place`, which still export it.
  - **`commandChecksPassed` is removed.** Nothing called it. Use `checkoutCommandPassed` from `@flow-state-dev/workspace` on each result: `results.every(checkoutCommandPassed)`.

- b8bc878: A harness's readiness now says what its runs sign in with (FIX-3002).

  - **core:** a ready `HarnessReadiness` carries `credential` (`"login"` or `"api-key"`, the new `HarnessCredential` type) when the harness can tell, and for a login `account`, who is signed in (an email or a plan name) when the harness reports it. Absent means unknown. Neither field ever holds a key or token value.
  - **claude-code:** `checkClaudeCodeReadiness` answers `api-key` when Claude Code names a key source (it takes a key over a sign-in), else `login` with the signed-in email, or the plan when there is no email. It is read from the same account probe, over the environment a run gets, so it follows `FSD_CLAUDE_CODE_AUTH`. `claudeCodeHarness`, `claudeCodeAgent`, `probeClaudeCodeAccount` / `checkClaudeCodeReadiness` and `listClaudeCodeModels` take `defaultAuth`, the host's `FSD_CLAUDE_CODE_AUTH` for when the server leaves it unset; an explicit value in the environment always wins. `readClaudeCodeAuthPreference(source, fallback)` takes that fallback.
  - **codex:** `checkCodexReadiness` answers `api-key` for `CODEX_API_KEY` or a key saved with `codex login --with-api-key`, and `login` for a ChatGPT sign-in. A saved login Codex calls neither stays unknown. `probeCodexAccount`'s saved-login answer carries the same `credential`.
  - **cursor:** `checkCursorReadiness` answers `api-key` for `CURSOR_API_KEY`, else `login` with the stored login's email when the SDK reports one. `cursorSignIn`'s `login` answer carries `email`.
  - **harness-manager:** each readiness entry has `credential` and `account`, `null` when unknown or not ready. The in-process read (`harnessReadiness(…).read()`) always carries `account`. The readiness view gives every caller `credential` but gives `account` only when the host opts in: `harnessReadinessView(readiness, { exposeAccount: true })`, or `exposeAccount: true` on the `harnesses` kit. Every user the flow signs in reads that view, so only a host whose one user is the machine's owner should turn it on. `formatHarnessReadiness` (the start log and coordinator context) is unchanged.

  Docs: the harness readiness sections of packages/claude-code/README.md, packages/codex/README.md, packages/cursor/README.md and packages/harness-manager/README.md (what `credential` and `account` mean; for harness-manager, the `exposeAccount` opt-in on `HarnessReadinessViewOptions` and why it defaults off), and the harness pages under apps/docs.

- 3cc2bc2: A host sets how far a coding run reaches once, on the place, and every harness and bash provider holds it with its own limit or runs nothing (FIX-2997).

  - **The levels.** `HarnessAccess` is `"read-only" | "contained" | "full"`. `contained` writes only inside the place; `read-only` changes nothing; `full` is unfenced. No level set means no level fed: each harness keeps the options it had. `narrowestAccess(place, ...asks)` composes a run's level: asks only narrow, and an ask of `full` narrows nothing, so only the place names `full`.
  - **Breaking:** `HarnessBlock.enforcesReadOnly` is replaced by `enforcesAccess: readonly HarnessAccess[]`, the levels a harness holds with its vendor's own limit, with no alias. A host checks `enforcesAccess.includes(level)`; a level not listed gets no run. Claude Code and Codex list all three; Cursor lists `read-only` and `full`.
  - **The place carries the level.** `@flow-state-dev/workspace`: `PlaceRequest.access`, and `localWorkspaceHost({ access })` / `localRepoWorkspaceHost({ access })` as the host's default. `WorkspacePlace.access` records it (`null` when unset; a place recorded before reads as unset). `WorkspacePlace.repo.gitDir` records the git directory the worktree was made with.
  - **The host commits a contained turn.** `commitTurn(place, { message })` (options `CommitTurnOptions`, result `TurnCommit`) commits a turn's changes as one commit, with git's own ignore rules, pinned to the recorded git directory, with no hook, filter, fsmonitor or signing program from the shared clone's config. It never looks inside a submodule, so a run's changes in one are not committed, and runs no filter, whatever scope configured it (a Git LFS file is committed as it is). When the host's git names no author, the commit is authored `fsdev host <host@fsdev.invalid>`. It refuses (`WorkspaceRefusedError`) a worktree whose `.git` file was pointed elsewhere, a place with no git directory recorded, and a git older than 2.31.
  - **Each harness maps the level in one place.**
    - Claude Code: `contained` is its containment sandbox on the working directory, required (`failIfUnavailable`), with no setting sources, no worktree tools, and a check that refuses a file tool's write outside the directory (the file tools run outside the sandbox, and the check runs when the tool is called, so a shell command that swaps a folder for a link out of the place in between can still make a file tool write outside; MCP servers the host hands the run are the host's own code, outside the sandbox); `full` runs with no sandbox. `createClaudeCodeWorkspaceCapability`'s `contain` option is replaced by `access` (default `contained`). `claudeCodeContainmentSandbox` is no longer exported: set `access: "contained"` instead.
    - Codex: `contained` is `workspace-write` with no approval prompts, no additional directories, and `/tmp` and `$TMPDIR` left out of what it may write; `full` is `danger-full-access`, no prompts. A custom `resolveCodexClient` is handed the level's client config as its second argument and must build its client with `createDefaultResolveCodexClient(options)(ctx, config)`, which lays the level's keys after the host's `configOverrides` too; a contained run on a client built any other way is refused before its thread starts.
    - Cursor holds `read-only` and `full` only (`enforcesAccess: ["read-only", "full"]`). Its sandbox keeps the shell inside the place, but its file tool still writes under `/tmp`, and the SDK offers no hook before an edit to refuse one, so a contained place gets no Cursor run and the task settles with a note naming the level and Cursor; a run fed `contained` directly fails before it starts. `full` turns the sandbox off.
    - Each harness value (`claudeCodeHarness`, `codexHarness`, `cursorHarness`) takes `access`, its own level, which narrows every run and never widens one.
  - **The harness manager** feeds each turn the narrowest of the place's level, the harness value's own and the turn's ask, and settles a task its harness can't hold with a note naming the level and the harness. Under `contained` it commits the turn's changes with `commitTurn` before reading the run's commits, and the run's brief says the host commits. Under FIX-2900's rule, a turn on a place that sets no level is now fed nothing rather than `full`. A harness session's turn is fed its place's level (`HarnessSessionProvisioned.access`), and a session attached to another's worktree is fed the owner's (return `{ worktree, access }` from `HarnessSessionWorkspace.attach`, typed `HarnessSessionAttached`).
  - **Bash.** `createBashCapability({ access })` and `createBashBlocks({ access })`. The just-bash emulator holds every level: under `read-only` no command or write changes anything, under `contained` nothing outside the workspace folder changes, a symlink out of it included. The host shell holds only `full`. MOAT, Vercel and Upstash hold `contained`, not `read-only`; a custom sandbox holds only `full`. A level the provider can't hold refuses every call with the reason. `BASH_ACCESS` lists what each provider holds.
  - `contained` is not a secrets boundary: a contained run still reads what its OS user can read, and keeps its vendor's network default.

  Docs: apps/docs/docs/reference/harness-runs.md (access as a property of the place, one table of what each harness does at each level, the host's commit under `contained`, and that `contained` is not a secrets boundary), apps/docs/docs/catalog/tools/bash.md (the levels each provider holds), and packages/core/README.md, packages/workspace/README.md, packages/tools/README.md, packages/harness-manager/README.md, packages/claude-code/README.md, packages/codex/README.md, packages/cursor/README.md.

- e74debe: The harness kit names its default coder in the coordinator's context, and workforce can retire a worker setting (FIX-2877).

  - **The default coder in context.** When the kit has a `defaultHarness`, the readiness rows it puts in a coordinator's context are followed by a line naming the default coder, by its label. The coordinator starts coding work on the coding worker that runs on it unless the user names another. `harnessReadinessCapability(readiness, defaultHarness?)` takes the default as a second argument. With no default, there is no line.
  - **Workforce: `retiredSettings`.** A worker flow registration (`workerFlow(build, { retiredSettings })` or the `{ flow, retiredSettings }` entry) and the kit's `agent` config can retire a setting. A worker stored with that setting is read without it and keeps running. A hire or an edit that names it is refused by name, and nothing is written. An edit of such a worker drops the setting from what is stored.

  Docs: packages/harness-manager/README.md (the readiness capability's second argument) and packages/workforce/README.md (`retiredSettings`)

- bb38c77: What a run committed and changed is read by one reader, in the workspace package, and a worktree row counts what a review counts (FIX-2930).

  - **The reader is in `@flow-state-dev/workspace`.** `readRunCommits`, `readRunDiff`, `readRunFilePatch`, `readRunChanges`, `effectiveCut`, `headCommit`, `mergedBaseOf` and `turnDiffStart`, with `runDiffSchema`, `runFilePatchSchema`, `runChangesSchema`, `MAX_COMMIT_SUBJECTS`, `MAX_DIFF_FILES`, `MAX_PATCH_CHARS` and the `RunCommits`, `RunDiff`, `RunDiffFile`, `RunDiffOptions`, `RunFilePatch` and `RunChanges` types. A host built without the harness manager reads a run's work the same way the manager does. What each read returns, and its limits, are unchanged.
  - **Breaking: harness-manager no longer exports them.** `MAX_DIFF_FILES`, `MAX_PATCH_CHARS`, `runChangesSchema`, `runDiffSchema`, `runFilePatchSchema`, `RunChanges`, `RunDiff`, `RunDiffFile` and `RunFilePatch` come from `@flow-state-dev/workspace`, with no alias.
  - **A worktree row's commit count leaves out a merged-in base.** `WorkspaceHost.recordCheckout` takes the run's `baseRef` beside its `place`. Given it, the host moves the row's cut to its own fetched tip of that branch first, so a run that merged the moved-on base counts only its own commits, the same number its review shows. The harness manager passes the run's base. Without `baseRef`, or when the host can't fetch the tip, the row counts from the cut as before. Stored rows need no migration.

  Docs: packages/workspace/README.md gains the run reader (commits, diff, one file's patch, and the base rule); packages/harness-manager/README.md points the diff schemas and limits at workspace; the worktree list docs say a row's count is the run's own commits, base merges left out.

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

- 3da55a3: A coding run's review no longer offers a push onto a pull request that already holds the run's work (FIX-2986).

  - **`ExistingPullRequest.tip`** (`@flow-state-dev/workspace`): the pull request open from a run's branch now says how the branch's tip stands against its head, as the new `PullRequestTip` type: `pushed` when the head is the tip or already contains it, `ahead` when the tip has commits the head lacks, `diverged` when the head has commits the tip lacks (or one the repository doesn't have). Absent when GitHub gives no head.
  - **`ReviewDetail.openPullRequestTip`** (`@flow-state-dev/harness-manager`), with the new `ReviewPullRequestTip` type: the same answer on the review's data, `null` when no pull request is open or it couldn't be told.
  - **The review offers no way to land when the tip is `pushed` or `diverged`.** Neither a push nor a local merge is offered; the review's prompt says the work is already on the pull request, or that the pull request has commits the branch lacks. A plain accept completes the task, and Request changes stays. A tip that is `ahead` is offered the push as before. A pull request this task landed on before is no longer pushed to unasked when it diverged; the person is asked instead.

  Docs: apps/docs/docs/reference/harness-runs.md and apps/docs/docs/catalog/starters/teammates.md (the review's landing choices: no push when the open pull request already holds the work or has diverged, and `openPullRequestTip` on `ReviewDetail`); packages/workspace/README.md (`ExistingPullRequest.tip`).

- d714b9f: A coding task's review of work already on a pull request now ends when that pull request merges or closes (FIX-3008).

  - **Merged:** the review settles as accepted and the task completes. Nothing more is pushed or opened.
  - **Closed without merging:** the review is asked again without that pull request, offering every way to land the work.
  - **A follow-up task hears its session's pull requests.** Each run follows the session's open pull requests again for its own task, so a follow-up hears their reviews, CI and merge. A pull request whose close the session already heard isn't followed again.
  - **`suspendForUser({ closedBy })`.** A stop can name events that end it unanswered (`{ event, key }`). The task's hold carries them (`source.closedBy`), and a followed pull request's close (`closes` on the message) ends a stop that names the same; the call then returns `{ cancelled: true }` with the task still running.
  - **`PULL_REQUEST_EVENT` moved to `@flow-state-dev/core/harness`.** It is no longer exported from `@flow-state-dev/harness-manager` or its `./browser` entry; import it from `@flow-state-dev/core/harness`.

  Docs: packages/harness-manager/README.md (the review's pull-request behaviour), packages/core/README.md (`PULL_REQUEST_EVENT` on `./harness`, and `suspendForUser`'s `closedBy`).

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

- 7a70d2e: A session's worktree row now leaves out the base commits a turn merged in, as the turn's diff does (FIX-3015). `HarnessSessionWorkspace.recordCheckout` is handed the turn's `baseTip` when the host gave one, and `WorkspaceHost.recordCheckout` takes it as `baseTip` in place of a base name. A host that wires the session `recordCheckout` should forward it.

  Docs: the harness-manager README's session workspace section and the workspace README's `recordCheckout` entry name the new `baseTip` field.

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

- ea5582c: The harness kit's `coder` flow takes an app's modes, tool approval, and the app's own worker settings, documents and actions (FIX-2877). An app that sets none of them runs as before: the same one mode, the same manager names, the same run keys.

  - **`modes`.** A map from a name to `{ instructions, doneWhen, workspace?, requires? }`: how a run is told what to do, when it counts as done, where it works (a workspace host, as the kit's `workspace` is; absent: the kit's), and the task-input fields a task in that mode needs (`"issue"`, `"project"`). `doneWhen` takes the full `{ check, timeoutMs?, validate? }` or a bare check function. Absent, the kit has its one mode, `default`. A `default` entry is completed from the kit's own, so `modes: { default: { instructions } }` keeps the kit's done check and workspace; any other entry needs `instructions` and `doneWhen`. The kit's `checks` wrap every mode. A mode other than `default` names its managers `coder-<harness>-<mode>`.
  - **`defaultMode`.** The mode a task that names none runs. Default `default`.
  - **Refused at start, naming the mode:** a `defaultMode` that isn't registered (with the modes there are), a mode name that can't key a run, a mode other than `default` with no `instructions` or `doneWhen`, a mode workspace that isn't a workspace host, and a `requires` field a task doesn't carry.
  - **`approveTools`.** Forwarded to every run's manager: a run asks the user before its tool calls.
  - **`worker: { settings?, resources?, actions? }`.** The app's own part of the flow, which the flow carries and never reads: settings a worker's file may set beside `harness` and `review` (a schema shape by key), documents installed at flow level, and actions built on the installation (`(installation) => ({ … })`). A setting or action the flow already declares (`harness`, `review`, `respond`) is refused, and so is a document under an accessor the flow already declares for a different resource.
  - `codingDrainBudgetMs` takes `modes` and waits for the longest done check of any mode.

  Docs: packages/harness-manager/README.md (the kit's options)

- a8c9519: One way to hand the harness manager a workspace (FIX-2933).

  - **New: `localRepoWorkspaceHost({ root, repo, baseRef?, setup?, pullRequestRepo?, provisionTimeoutMs? })`** in `@flow-state-dev/workspace` returns a workspace host whose every run is a worktree of one repository on this machine, its branch kept in that repository. A relative `repo` is resolved. A host whose source changes per run, or that cuts from several repositories, still calls `localWorkspaceHost`.
  - **Breaking:** `harnessManager({ workspace })` takes a `WorkspaceHost` only. The `{ root, sourceRepo, baseRef }` object form is gone: pass `localRepoWorkspaceHost({ root, repo: sourceRepo, baseRef })`. `WorkspaceConfig` and `hostForConfig` are removed, with no alias. A mode's `doneWhen.validate` receives the host.
  - **Breaking:** in `@flow-state-dev/harness-manager/checkout`, `checkoutPathFor(root, location)` takes the host's root, and `provisionCheckout(host, answer, location)` takes the host and the run source's answer.

  Docs: packages/workspace/README.md (the new helper) · packages/harness-manager/README.md (its `workspace: { root, sourceRepo, baseRef }` example becomes `localRepoWorkspaceHost({ root, repo, baseRef })`)

### Patch Changes

- 1b91026: A coder hired on a harness is locked to it (FIX-2878).

  - **Hiring a coder on a harness also locks it there.** A hire on the harness kit's coding flow with `settings: { harness: "cursor" }` writes `lock: { harness: "cursor" }` too, and an edit that changes its harness moves the lock with it. A task's harness is the server's to fill, so a task for that worker carries the default harness, and the lock refuses it at filing, naming both harnesses (`harness_locked: worker "<id>" always runs with harness cursor; this task asked for <default>.`). A task filled with the hired harness runs on it. A coder hired before this release, stored with a `harness` and no lock, stays unlocked until its next edit. In Shift Manager, asking the Shift Coordinator to "hire Cursor, a new engineer that runs on the Cursor harness" gives that refusal, by name, for a task that would run on the Lab's default coder, rather than running it there.
  - **`settingsOnSave` on a worker flow** (`workerFlow(build, { settingsOnSave })`, and the object form of a `workerFlows` entry): what a save of a user's own worker on the flow, its hire and each edit, writes for its settings. What it adds or changes is checked as the save's own: against the flow's schema, for anything shaped like a credential, and for a model the app doesn't run workers on. A standard worker's copy is never rewritten.

  Docs: packages/workforce/README.md (the `settingsOnSave` option), packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (a coder hired on a harness is locked to it)

- 9e42908: The coding board view carries each task's pull requests, and a run's review stops can be read once (FIX-3093).

  - **`recordedPullRequests` on `CodingBoardTask`.** The pull requests the task's run session recorded, each with its link, title and state as last seen: what `readSessionPullRequests` reads of that session. The board's read is woken when a record changes (a merge, a close), so a screen that lists a conversation's tasks shows their pull requests with no read, and no poll, per run session. Empty with no run. Optional: a client reading a server from before it treats a missing field as none.
  - **`readReviewStops(client, runSessionId)`** from `@flow-state-dev/harness-manager/browser`. A run session's review stops, oldest first, in one read with no stream. Use it for a card in a list of waiting tasks; a browser allows six connections to a host, so a stream per card stops every other request on the page.

  Docs: apps/docs/docs/reference/harness-runs.md (`recordedPullRequests` on the coding board's task; `readReviewStops` beside the review rounds).

- a739475: A follow-up of a coding task (`followUpOf`) now continues its root task's run (FIX-2274): the same checkout and branch, with the root's commits in place, and the root's coding session. A follow-up of a follow-up continues the same root. The mode stays part of the run: a follow-up run in another mode than its root's has a run of its own. One task of a run runs at a time. The new `followUpChainClaimOrder()` (`taskBoard({ claimOrder })`) leaves a task pending and uncharged while another task of its run (its chain, in its mode) runs, and claims it once that task ends; `runOwnerClaimOrder()` does the same. A follow-up in another mode than its running root's is claimed without waiting. A running task whose lease lapsed keeps a pending task of its run waiting, but not another lapsed task of it, so lease reclaim still recovers one of them. On a board wired with neither, nor a one-open-task start test, a follow-up claimed while another task of its run is still running fails that attempt, naming the running task. A run record another task of the chain has taken over takes no further writes from an earlier task's attempt. A session's changes view and talk read a task's run as any task of its chain recorded it. A task with no `followUpOf` keeps its run where it was. A host's own session door keys a task's run the same way with the new `runIssueSegment(task, lookup)`. It reads that run with `readRunRecord(ctx, runTopic(runBoardSegment(ledgerId, session), runIssueSegment(task, lookup), mode))`, where `ctx` is a `CollectionHoldingContext`; the record is a `RunRecordState` (`runRecordStateSchema`).

  Docs: packages/harness-manager/README.md (a host's own session door keys `runOf` with `runIssueSegment(task, lookup)`, not `taskIssueSegment(task.id)`, so a follow-up reads its root's run)

- 4b347b6: A coding follow-up continues its chain's run by the chain it was filed with (FIX-2878).

  - **The harness kit's run record names the root of the chain of the task that opened it** (`chainRoot`). A follow-up takes the frozen run settings and the coding session of a record only when it names the same root, so deleting a follow-up in the chain no longer breaks it. A root deleted and filed again under a caller-chosen id is the same chain: its follow-ups take what the new one froze.
  - **Breaking: a run record stored before this starts fresh.** It carries no chain, so a follow-up's next claim freezes its own run settings and starts a new coding session, once.

  Docs: apps/docs/docs/orchestration/harness-manager.md (a follow-up continues the run of the chain it was filed with; a follow-up from before this release starts fresh once)

- 11bc4e2: A follow-up of a coding task stores the coder it runs on (FIX-3123).

  - **A follow-up's stored run settings are its chain's.** A follow-up (`followUpOf`) continues the run of the task it follows up, on the harness, model and plan setting that run froze. Its stored `input` used to name whatever the filing resolved to instead, the conversation's _Code with_ pick first, so after the pick moved a follow-up could store one coder and run on another. It now stores what the first task of its chain in its mode stores: its root, or, for a follow-up in another mode than its root's, the earliest follow-up filed in that mode. A follow-up that opens a run of its own, the first in its mode, is filled as any other filing is.
  - **A task-input `fill` is told about a follow-up.** `TaskInputFillContext` gains `input`, the filer's fields with the server-owned ones dropped, and `followUp`, set when the filing follows up a task: the task it names (`of`) and the board both are on (`get`, `list`). Its type is `TaskInputFollowUp`.

  Docs: packages/workforce/README.md (the `fill` context's `input` and `followUp`), packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (a follow-up stores its chain's run settings)

- 03cd0ba: A coding task filed under a _Code with_ pick stores the plan setting its run takes (FIX-3138).

  A task filed under a conversation's pick used to store the pick's harness and model and no `plan`, though a pick of a plan harness (`access: "read-only"`) runs every task as a plan run. It now stores the plan setting the picked harness implies, `true` for a plan harness and `false` for any other, as a task filed on the kit's default already did. The pick's own `plan` value stays unread. A worker whose `lock:` says `plan: true` used to refuse such a filing as one that "asked for false"; it now takes it.

  Docs: packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (a task filed under a pick stores harness, model and plan)

- de7b896: A screen can write and read a conversation's _Code with_ pick (FIX-2879).

  - **`setSessionFields(sessionId, fields)` on the workforce client** (`createWorkforceClient`): writes the user's session fields on their own conversation, on the flow the session runs on, and resolves to what the server stored. It waits for a turn in flight, however long that turn runs, and leaves out a field a turn sent meanwhile wrote itself. A refusal rejects with the server's reason and writes nothing. A screen uses it to move a conversation's pick without sending a message.
  - **A task filed through `filingConversationBoard()`'s handle carries its filer's server-written session fields**, as one a session board files does. A coding run's flow keeps no board of its own, so a task its run files this way now carries the run's settings (harness, model, plan), and coding work filed below that task runs on them, never on the conversation's pick: a plan run's delegated work stays a plan run.
  - **`CODE_WITH_FIELD` and the `CodeWith` type from `@flow-state-dev/harness-manager/browser`**: the field's name and a pick's shape, for a page that sends the pick as a turn's `fields` or reads it off the session.
  - **`scriptedHarness({ reportsAs })`**: the scripted coder's answer ends with the harness id given, and the model and access the run was handed, for a host that fills several ids with it.

  Docs: packages/workforce/README.md (the client's `setSessionFields`), packages/harness-manager/README.md (`CODE_WITH_FIELD`, `CodeWith`, `scriptedHarness`'s `reportsAs`)

- 60c2c3f: A message on a coding task whose pull request merged or closed is answered by a read-only run, held by the harness itself, not by the prompt (FIX-2900).

  - **Harness access.** `@flow-state-dev/core/harness` adds `HarnessAccess` (`"full" | "read-only"`), an optional `access` feed on `HarnessFeeds`, and `HarnessBlock.enforcesReadOnly`: a harness's word that it holds a `read-only` run with its vendor's own limit. With no feed, or `"full"`, every harness builds the options it built before.
  - **The harness manager** feeds `read-only` to the run that answers a person's message on a task whose pull requests merged or closed, and to a retry of that turn. An open pull request, a first turn, and a wake whose pull request couldn't be read from GitHub keep full access. A harness that doesn't declare `enforcesReadOnly` gets no run there: the task settles with a note that a change needs a new task. The scripted stub harness declares it, and does nothing in its checkout on a read-only run.
  - **Claude Code** (`claudeCodeAgent({ access })`): a read-only run is offered `Read`, `Grep` and `Glob` only, in `dontAsk`, with no approval seam, no relayed or checkout MCP server and no checkout settings (`settingSources: []`), so it doesn't load the checkout's `CLAUDE.md` either.
  - **Codex** (`codexAgent({ access })`): a read-only run runs in Codex's `read-only` sandbox, never asks, and has no network. Its shell can still read (`git log`).
  - **Cursor** (`cursorAgent({ access })`): a read-only run is offered reading tools only (`read`, `grep`, `glob`, `ls`, `semSearch`, `readLints`, `readTodos`), with no MCP server, custom tool, subagent or checkout settings.
  - On a read-only run, each harness's limit wins over anything its own options set. The three shipped harnesses declare `enforcesReadOnly` and take the feed from the harness kit.

  Docs: apps/docs/docs/reference/harness-runs.md (_Talking to a run_: a message once the work is done is answered read-only, and what each harness can still do; _Per-agent options_: `access` on each agent, `enforcesReadOnly`), and the core, harness-manager, claude-code, codex and cursor READMEs.

- a31b3ec: The turn-end pull-request check no longer runs `gh` inside a run's checkout (FIX-2890).

  - `recordBranchPullRequests` takes a new `repository` option (`host/owner/name`). `gh` runs in an empty directory and is told that repository, the way landing a run already does, so a run can't steer which repository the host's credentials are used against by changing its checkout's remotes. Without `repository`, nothing is asked and the check returns `unavailable`. Before, `gh` read the repository from the checkout.
  - New optional `WorkspaceHost.pullRequestRepository({ cwd, baseRef, remote? })`: the GitHub repository for a checkout, or `undefined`. For a worktree of a listed repository it is the one the host pinned for the base. For a worktree of the host's clone of a remote it is `remote`, the run record's remote, when that remote is allowed and the checkout is a worktree of its clone. `localWorkspaceHost` implements it. The harness manager passes it to the check.
  - New optional `HarnessSessionWorkspace.pullRequestRepository(place)`. A session workspace without it skips the turn-end check, with a note. Implement it with the host's `pullRequestRepository` to keep the check.

  Docs: packages/workspace/README.md (`recordBranchPullRequests` options, `WorkspaceHost.pullRequestRepository`) and packages/harness-manager/README.md (`HarnessSessionWorkspace.pullRequestRepository`)

- fe4b4bd: A coding run's replies to review comments now go through one checked poster instead of `gh` in the run's shell (FIX-2831).

  - **harness-manager:** `harnessManager({ replies })` (and the harness kit's `replies` config) takes a poster. Set, a run's brief names its reply folder, `<checkout>/.fsdev/replies/<attempt>-<run>/`, and the run writes one `.md` file per reply: the link to the comment on the first line, the reply after it. When the turn ends, after its push or landing, the manager reads the drafts and hands them to the poster, with the task's pull requests: the one GitHub reports open from the run's branch on the remote pinned before the run started, and any a landing opened or pushed to, on github.com (never one taken from the run's own command output); each ends as a line in the run's session, its reply's link or why it wasn't posted. A draft that is a link, resolves outside the checkout's `.fsdev/`, or is longer than 32 KB is refused unread. A turn that only answers on a merged or closed pull request posts nothing. New type exports: `ReviewReplyPoster`, `ReplyDraft`. A prompt builder's run context has `replyFolder` when a poster is set.
  - **workforce:** `operatorGitHub(…)` now also returns `reviewReplies`, the poster to hand the manager (types `OperatorGitHub`, `ReviewReplies` and its draft, pull-request, task and outcome shapes). It posts only in the operator's session, only on the task's own pull request or one the operator linked, only to a comment it reads from that pull request on GitHub, only when the author is a trusted reviewer (a listed bot, or a listed user who can push) or the operator linked the comment, with the body as a JSON field. An inline review comment gets GitHub's reply to that comment; a conversation comment or review summary gets a comment on the same pull request linking it. "The operator linked it" means a GitHub link in the message the user typed to start the filing turn (stamped on the task, `operatorLinks`, which a caller's metadata can't set), or in a steer that user sent the task. A pull request the operator linked is the only way a reply reaches a repository other than the task's own: it can then post on any repository the operator's token can write to. A link to an inline review comment that is itself a reply is answered on the top-level comment it replies to, the only one GitHub takes a reply to.

  Docs: apps/docs/docs/build/webhooks/github-reviews.md (a section on the coder's replies and what is refused), reference/workforce.md (`reviewReplies` beside `operatorGitHub`), reference/harness-runs.md (the reply folder beside the ask marker).

- 57512a6: A Codex coding run can now commit, fetch and push in its own checkout (FIX-3001).

  - **`codexHarness()` runs under a permission profile of its own, with network on (a default change).** It no longer passes `sandboxMode: "workspace-write"`. Each run gets a Codex permission profile built for it: it reads everything, and writes its checkout, `/tmp` and `$TMPDIR`, and the git dirs its runner feeds. Network is on, so a run can reach the remote, as a Claude Code or Cursor run can; Codex offers network on or off only, so it is not limited to the git remote. Pass `thread: { networkAccessEnabled: false }` to turn it off. Pass `thread: { sandboxMode }` to use a Codex sandbox mode instead, with the git dirs added as writable directories. A run fed `read-only` or `full` gets that level's sandbox mode, and neither the profile nor the git dirs apply. The profile reaches the client through `resolveCodexClient`'s second argument (`configOverrides`); a client built without it gets no run. The `codexAgent` block on its own is unchanged.
  - **A `contained` Codex run can now do git work too, and reaches GitHub only (a behaviour change).** `contained` used to be `workspace-write` with network as the host set it, and its run couldn't commit. It is now a per-run permission profile: it writes its checkout and the git dirs its runner feeds, never `/tmp`, `$TMPDIR` or `thread.additionalDirectories`. Its network goes through Codex's network proxy with a domain allowlist: `github.com`, `*.github.com`, and the host in `GH_HOST` (with its subdomains) when the run's environment sets one, for example through `extraEnv`. A direct connection, and any other domain, is refused; a command that reaches a refused domain fails. `thread: { networkAccessEnabled: false }` turns network off entirely. A host's own `resolveCodexClient` must build the client with what it is handed, as before. A contained run can also write the shared object store's loose objects, as any `codexHarness()` run can; landing re-hashes the objects the branch adds, not ones its base already reaches. That gap is accepted for now; a per-run object store is planned to close it.
  - **A run may write the git dirs its branch needs, and no more.** A run's checkout is a git worktree, whose index, objects and refs live in the repository's git dir. The harness manager now feeds a run's harness those directories (`gitDirs` on `HarnessFeeds`): the worktree's own git dir, `objects`, the folder holding the run's branch (`refs/heads/teammates/` for `teammates/abc123`), and one remote's tracking refs, with their reflogs. Never the repository's `config`, `hooks`, `main`, or `refs` as a whole. Task runs and talk turns are fed them; a session flow's are fed when its workspace names them (the new optional `HarnessSessionWorkspace.gitDirs`).
  - **What a run can't write even there:** the checkout's `.git` and `.codex`; its worktree git dir's `commondir`, `gitdir` and `config.worktree`; and the object store's `info` (alternates) and `pack`. A run's git keeps fetched objects loose and never repacks (`GIT_CONFIG_*` on the run's environment, after any the host sets).
  - **Landing checks what it lands.** `landRun` re-hashes every object the run's branch reaches past its base and refuses `corrupt-object` when one doesn't match its name, for a run of any harness. It doesn't cover an object the base already reaches, or one changed between the check and the merge or push.
  - **What still fails in a Codex run:** creating a branch outside the run's folder, `git stash`, deleting a branch, and recording an upstream with `push -u` (the push itself goes through). Another run's branch in the same folder is writable, and so are loose objects (landing catches a swapped one only among the branch's own objects).
  - New: `codexAgent({ writableDirectories, runConfig })`, per-run resolvers for directories added after `thread.additionalDirectories` and for raw `--config` overrides (handed to `resolveCodexClient` in its second argument); `checkoutGitDirs({ repository, checkout, branch })` from `@flow-state-dev/workspace`, which finds those directories from the filesystem without reading the checkout's own `.git` file, and makes a ref folder packing removed; and the run record's `repository` field.

  Docs: apps/docs/docs/catalog/harnesses/codex.md (a run's sandbox: its permission profile, network on, the git dirs it may write, and a contained run's GitHub-only network)

- 9937129: A lock left behind by a process that has exited no longer holds the next taker until it ages out (FIX-2995).

  - **A lock names its process.** `acquireLock` now writes the host, the pid namespace (on Linux) and the process's start time beside the pid. A waiter on the same host and in the same pid namespace takes the lock at once when that pid is gone, or now names a process that started at another time (a reused pid). A lock written on another host or in another pid namespace (a container, `unshare --pid`), or in the old shape without a host, still waits for `staleAfterMs` as before. Start times are read in UTC and the C locale, so a holder and a waiter in different timezones agree.
  - **`AcquireOptions.onHeld(holder)`** is called once, with the new `LockHolder` (owner, pid, host, start time, when taken), when a live holder makes a waiter wait. `acquireCheckout` passes it through as a new optional last argument.
  - **A coding run waiting on its worktree says so.** harness-manager notes `Waiting for the worktree, held by <owner>` on the task while another live run holds the checkout, and `Preparing worktree…` again once it has it. A server restarted mid-run no longer leaves the next attempt on `Preparing worktree…` for the whole stale window.

  Docs: apps/docs's harness-manager page (the wait note among a task's `statusNote` phases) and the workspace lock reference (a dead holder is taken over at once on the same host).

- 18b646b: A coding run's record is read only under its folded mode key, and `RunRecordState` no longer declares the unused `source` field (FIX-3099): a record stored under the task's unfolded spelling of its mode is not found, and the run starts a new record.
- 35e4de9: A run's question file and an issue's spec are read without following a link (FIX-3069).

  - **A run's question file is refused when it is a link, sits in a folder reached through a link out of the checkout, is not a regular file, or is longer than 32 KB.** Its read throws, naming the file and why, where it used to read through a link and had no size limit. A missing or blank file still reads as no question. The manager already turns a thrown read into a failed attempt with the reason on the task.
  - **The issue spec brief (`issueSpec`) opens the spec without following a link at the file, and only when it is a regular file.** A FIFO or other special file at the spec path is reported in the brief as not a regular file instead of stalling it. A spec linked to another file inside the checkout still reads, and a long spec is still cut at 64 KB.
  - **Reply drafts are refused when the checkout's `.fsdev` folder is itself a link out of the checkout.** A run folder is now checked against the checkout's real path rather than `.fsdev`'s.

  Docs: packages/harness-manager/README.md (the question file's limits)

- ecc44c5: Read a coding run's review rounds in the browser (FIX-3028).

  - **`reviewRounds(items)`** on `@flow-state-dev/harness-manager/browser` splits a run session's items into review rounds. A revise continues the same request, so a round ends at its review stop, not at its request. Each round carries its items and its stop, or `null` while it has not stopped. Items after the last stop with no message (a landing after Accept) belong to the round they follow. A stop is a `ReviewStop`: its suspension item, the board's hold id for it (`holdId`, the same id `suspensionHoldId` gives), the request it stopped in, and its review read with `reviewDetail` (`null` when the stop's data isn't a review's).
  - **`latestReviewStop(items)`** is the run's latest review stop, the one a review card answers, or undefined before the first. A run sent back for changes stops again, and the latest wins even when its data can't be read.

  Docs: packages/harness-manager/README.md (the browser entry's readers)

- febd58f: A harness session's tool call held for approval now survives its host dying before the turn starts waiting (FIX-2445). When the interrupted turn is continued on another host, it waits on the same approval, and Allow lets the call through. Before, the continued turn ended as if the run had finished, and the call was never asked about.
- fad1db5: When a coding agent switches to a branch of its own, landing the run now lands the agent's commits instead of pushing an empty branch.

  - **`landRun` catches the run's branch up.** The checkout may be on another branch, or a detached HEAD, whose commits sit on top of the run's branch. If every one of those commits was made in the run's checkout, the run's branch is fast-forwarded to it and that lands, for both a merge and a pull request.
  - **When the move is refused.** Each refusal leaves the branch where it was:

    - commits the checkout didn't make (another branch's, checked out or detached onto): `off-branch`;
    - branches that each hold commits the other lacks: `off-branch`;
    - the run's branch is checked out in another checkout: `branch-checked-out`.

    A checkout left behind the run's branch lands the branch as before.

  - **A refused landing puts the branch back.** When a landing is refused or fails after the fast-forward, the run's branch is moved back to where it was.
  - **A pull request the run opened itself is the landing.** The run may have pushed its checkout's branch and opened a pull request from it, with a head that holds HEAD. If that pull request is one of the run's own (`LandTarget.ownPullRequests`), landing returns it (`existing: true`) and moves and pushes nothing. Any other is refused `foreign-pull-request`.
  - **An empty run is refused before anything is pushed.** A branch with no commits over the run's base commit is refused `no-commits` ("The run made no commits on <branch>"). It used to reach GitHub and fail with "No commits between".
  - **The coding brief says to stay on the branch.** `codingBrief` now tells the agent to commit on the branch it was given and not to create or switch branches.

  Docs: packages/workspace/README.md (landing: the catch-up rule and the `off-branch`, `branch-checked-out` and `no-commits` refusals)

- d75ab56: A run whose own branch is gone no longer lands onto someone else's pull request (FIX-2973). When a run's branch no longer exists, landing pushes the branch its checkout is on, as before, but first asks GitHub which pull requests are open from that branch, into any base. If one of them isn't the run's own, nothing is pushed and the landing is refused `foreign-pull-request`, naming the pull request and the branch. If GitHub can't be asked, nothing is pushed either (`pull-request-failed`).

  - **`LandTarget.ownPullRequests`** names the run's own pull requests by `pullRequestKey`. It is read only for a branch the run moved its work to. Absent, no pull request open from such a branch is the run's.
  - **The harness manager** passes the pull requests an accept on the task already landed on (`landedPullRequests`). A pull request the coding session opened itself from a renamed branch is refused like any other, since nothing records it as the run's: keep the run's own branch, or rename it without opening a pull request, to land.
  - A renamed branch with no pull request open from it still lands as before.

  Docs: packages/workspace/README.md (landing: the moved-branch fallback and the new refusal reason)

- 51b4b3e: A message sent to a coding task that waits on its pull request is always answered, even when the pull request has already merged or closed (FIX-2884).

  - **harness-manager:** with `awaitPullRequests`, a user's message (a line in the task's session, or a steer) that wakes a task whose pull requests have merged or closed now runs the harness on the same session. The brief tells the run what became of each pull request, in place of the lead for one still open, and asks it to answer rather than push. The settle after that run completes or cancels the task as before. Before, the message was taken with no run and never answered. A wake carrying only the pull request's own news (a delivery from GitHub, a deadline) still settles with no run.
  - **harness-manager:** that turn only answers: it asks for no review of the run's changes. A message sent while the wake reads GitHub is answered the same way.
  - **harness-manager:** when a task settles on its pull request, the output's `landed` pull request records `state: "merged" | "closed"` (matched by the pull request's address). `landedOf` reads it, so the coding board's `landed` carries it too.
  - **shift-manager:** a finished task's landed pull request says "It has merged." or "It was closed without merging." in place of "Next: review and merge it."

  Docs: packages/harness-manager/README.md (`awaitPullRequests`: a user's message on a merged or closed pull request runs the harness)

- d12e899: A pull request merged or closed after its coding task ended now reads that way in the run session's record. The session already follows each pull request it records, through the same subscription (the routines' poll, or the webhook) that brings it reviews and CI; when that follow delivers the pull request's close, the coding flow reads it once from GitHub and writes its state, and its title when the record has none, back to the record. If GitHub can't be asked, the state the close named is written instead, so the record never stays `open` after its close was heard. Before, the record was written only by the run and by its task's wait, so a pull request merged after its task ended kept reading `open`, and one recorded from a bare link had no title (FIX-2990).

  In `@flow-state-dev/workforce`, a task that fails or is cancelled no longer ends its session's pull-request follows: each is narrowed to hear only its pull request's close, and names no task. A close delivered to a task session whose tasks all failed or were cancelled lands without running a turn; a completed task's close runs one as before. A follow that commits after its task already failed is narrowed the same way and still gets its poll. `messageReceivedEntry` takes `onClosed: { resources?, run(ctx, closes) }`, called with a close no task wait or stop took, where `closes` carries the close's `outcome` when the provider named one; a throw is logged and the message lands as before.

  Only a pull request on `github.com`, or on the host set as `GH_HOST`, is asked about; one on any other host, an IP address or `localhost` is never asked, and takes only the state its close named. The same rule holds for a task's wait on its pull requests: one on any other host reads as unreadable, and the task holds, rather than handing that host the operator's `gh` credentials.

  In `@flow-state-dev/core`, `SubscriptionEvent` gains an optional `outcome`: with `closes`, how the closed subject ended, in the provider's word. GitHub's normalizer sets `merged` or `closed` on a pull request's close.

- a8ba338: A coding run's review no longer offers to open a pull request when one is already open from its branch (FIX-2920).

  - **harness-manager:** with `reviewChanges` on, a review asked about a run whose branch has a pull request open that no accept on this task landed on yet (for example, one the coding session opened itself) now names it. Its data carries `openPullRequest: { number, url }`, read by `reviewDetail` (`null` when none is open, or on data from before the field), the pull request is listed in `pullRequests`, and the prompt says "Pull request #N is already open from <branch>: <url>. An accept that lands as a pull request puts the work on it; no second pull request is opened." The ways to land are unchanged. A user's `pull-request` accept goes only onto that pull request: if it closed since, nothing is pushed or opened, and the review is asked again with the error and without it.
  - **shift-manager:** the review card's accept onto that pull request reads "Accept: Push to PR #N" instead of "Accept: Open a PR".

  Docs: packages/harness-manager/README.md (the `reviewChanges` section: a review on a branch with a pull request already open names it as `openPullRequest`, and an accept lands there)

- f876503: A run that switched to a branch of its own and opened its pull request there is reviewed on that pull request (FIX-3021).

  - **`existingPullRequest` looks at the branch the checkout switched to.** When no pull request is open from the run's branch and its checkout is on a branch it named, a pull request open from that branch is returned with `branch` set to it and the new `unreachable: true`: a landing pushes the run's branch, so it never reaches that pull request.
  - **`switchedBranch(target)`** (on `@flow-state-dev/workspace/internal`, for FSD's own packages) names the branch a run's checkout switched to beside the run's branch, read as a landing reads it (`null` when that branch diverged, HEAD is detached, or the run's branch is gone).
  - **The review offers no push to it and opens no second one.** An `unreachable` pull request takes no pull-request landing, whatever its tip. A recorded pull request whose head is the run's `switchedBranch` now counts as the work's pull request (`pullRequest` on the review data).
  - **No local merge beside an open pull request.** The review's `lands` no longer includes `merge` while a pull request open from the run's branch, or the work's pull request, is open (or its state couldn't be read).

- e84541a: A coding run's review reads as its pull request would (FIX-2920).

  - **A run cut from the checked-out branch is read against that branch's tip.** A host that names no base cuts each run from whichever branch the repository has checked out (`baseRef: "HEAD"`). A review of such a run that had merged the moved-on base in counted the base's commits and files as the run's own. The workspace host now records the branch `HEAD` was on at the cut (`WorkspacePlace.repo.baseBranch`), the run record keeps it, and the review reads the base's tip from that branch. A run recorded before this keeps the old reading.
  - **The review names the pull request the work is already on.** `ReviewDetail.pullRequest` is the pull request open from the run's branch, else a recorded one verified against the checkout's repository and run branch, as GitHub has it when the review is asked: its `state` (`open`, `merged` or `closed`), `null` when it couldn't be read. `ReviewDetail.lands` offers no new pull request beside one that is merged or closed, and a push only onto the branch's open PR.

  Custom `WorkspaceHost` implementations must return `WorkspacePlace.repo.baseBranch` when cutting a branch from `HEAD` to use the updated diff comparison. Without it, reviews keep the previous behavior.

- f0fccf7: A review's kept screenshots are now deleted when the review stops waiting (FIX-3074): on an answer, a cancel, a deadline, or when the run ends without asking for review. Asking for changes deletes the round's images; the next round takes its own. A screenshot link from an ended review now returns 404.
- 538a19f: An open review of a coding run settles on the work's landing when the task's pull request merges outside it, or when it is accepted after the work reached its base (FIX-3022, FIX-3062).

  - The review's stop names what ends it: every pull request recorded on the task, and the one open from the run's branch. When a pull request's news ends the stop, the manager reads again. A pull request of the task's that merged after the review was asked closes the review with no answer, and the task completes; so does finding, on that read, the run's head on its base branch's tip (`WorkspaceHost.baseTip`) when it wasn't there at the ask. Otherwise the review is asked again.
  - An accept of a review whose work reached its base after it was asked, by whichever way to land the card offered, lands nothing more: the review settles as accepted with `landed: { kind: "in-base", base, commit }`. A review whose work reached its base with no pull request, and that nobody answers, stays open.
  - Whether a merged pull request holds the run's head is asked of GitHub, which has commits the run's checkout never fetched. Only GitHub saying its head lacks the run's head keeps the review; a head that can't be read (no checkout, a removed one, `gh` failing) closes it on the merge.
  - Only a landing that appears while the review waits counts. Work already on the base, or a pull request already merged, when the review is asked gets the review as normal: the run holds the credentials that push and merge, so that landing may be its own.
  - A review closed unanswered records no accept: the task's output has `review: null` with `landed` set, as an unasked landing has. A merged pull request is `landed: { kind: "pull-request", ..., existing: true, state: "merged" }`, the base's case `landed: { kind: "in-base", base, commit }`. `landedOf` reads `in-base`, and the review card's done state says "Landed on <base>".
  - A pull request the review names that reads closed without merging is dropped from what ends it, and the review is asked again without it. A cancelled task's review never closes as landed.
  - `@flow-state-dev/workspace`: new `headInBase(cwd, tip)`, the run's head commit when a base tip already has it in its history. `readPullRequest` also names the branch a pull request merges into (`base`) and when it merged (`mergedAt`).

  Docs: packages/harness-manager/README.md (`reviewChanges`: the review closes when the task's pull request merges elsewhere, and an accept of work already on its base settles there); packages/workspace/README.md (`headInBase`, `readPullRequest`'s `base` and `mergedAt`).

- dd62641: A session turn that merges its base branch in now reads as only its own changes (FIX-2861), as a board run's review already does. Its `changes` view leaves out the files the merge brought, for a merge commit and a fast-forward alike.

  - **New, optional: `HarnessSessionWorkspace.baseTip(place)`.** The commit the session's base branch is at now, from a source the run can't move (a `WorkspaceHost`'s `baseTip` is one). Read when a turn ends. A host without it reads a turn as before: everything between the commits it started and ended on.
  - **A turn's record keeps `mergedBase`**: the newest base commit the turn merged in, or `null`. A turn recorded before it reads as before.
  - A tip that already has the turn's own work, and a merge of the turn's start with the base that conflicts, both leave the turn read from its start: more than its own work, never less.

  Docs: packages/harness-manager/README.md, where the session flow's workspace options are listed.

- aec3d83: A worker flow says what its tasks take on its `work` entry: `workerTaskEntry({ name, block, inputSchema: taskInputSchema(schema, { serverOwned, fill, refuse, check, project }) })` (FIX-2894). Every write that files a task for one of its workers is checked against it before anything is written: `createTask`, a batch (refused whole), a routed task, a step filed `session: "new"`, `updateTask` (its input, and a move to another worker), and the raw ledger handles `filingConversationBoard()` and `conversationLedgers()` hand a task session. A misfit is refused `input_refused`, naming the delegate, its flow, the field and what was expected; nothing is filed. A field named in `serverOwned` is dropped from what a filer sends and written by the flow's `fill`; `updateTask` keeps its stored value; a `check` that changes one is refused as a bug in the flow. A value that would not survive being stored as JSON is refused by name, and a schema that can break the round trip (`.transform`, `.preprocess`, `.pipe`, `.catch`, `z.coerce.*`, `z.date`, `z.bigint`, `z.map`, `z.set`) is refused when the flow is built. Assigning an unassigned task, or moving one onto a worker on another declared flow, is a filing for that flow, its filler included. The claim parses the stored row again, fills the server-owned fields again when the row was filled under another declaration or flow (`fill` is called with `at: "claim"`), and hands the worker block the parsed input; a row that no longer fits fails its attempt, `Nothing ran.` A flow that declares nothing takes any object, as before. `listDelegates` gains `inputSchema` on each delegate: `{ jsonSchema, project }`, the fields a filer may write as JSON Schema draft-07 with every reference inlined, or `null`. A rule only `check` or `refuse` enforces belongs in the field's `.describe()` text, so a model reads it before it is refused.

  **Breaking (pre-1.0):** the `needsProject` hire option is removed from `workerFlows` entries and `workerFlow(build, options)`, with no alias; passing it throws, naming the replacement. Declare `taskInputSchema(schema, { project: "required" })` on the flow's `work` entry instead (an open flow: `taskInputSchema(z.record(z.string(), z.unknown()), { project: "required" })`). The harness kit's `project: true` now does this for the `coder` flow. Code that wrote a misfit through a raw ledger handle is now refused.

  Orchestration: `TaskSettingsPatch.ifRevision` writes an edit only while the row is still at that revision, else it is declined `revision-moved`; `TaskWriteRefusedError` is exported from `@flow-state-dev/orchestration/tasks`, for a flow's task-input hooks to throw.

  Docs: apps/docs/docs/workforce/delegating-work.md (new section "What a delegate takes": the declaration, the refusal, `listDelegates`'s `inputSchema`, and the rule that a `check`-only rule goes in the field's description), apps/docs/docs/workforce/projects.md (where it registers the coding flow with `needsProject: true`: declare `project: "required"` on the work entry), packages/workforce/README.md (the `workerTaskEntry`, `workerFlow` and `listDelegates` rows; `taskInputSchema` added), packages/orchestration/README.md (`ifRevision` on `patchSettings`).

- 0449739: Where a coding task's harness, model and plan come from, said once for the harness kit (FIX-2878).

  A coding task's harness, model and plan are its run settings, and only the server writes them, at filing: a task filed from inside a coding run carries that run's, and any other carries the kit's default (`defaultHarness`, its `defaultModel`, and the plan setting it implies). A task carrying none runs on its worker's `harness:` line, then the kit's `defaultHarness`. The first claim freezes them for the task's whole life. A worker's `lock:` refuses a task that differs on a locked field, by name, at filing and at claim; it never swaps the task to fit.

  Docs: apps/docs/docs/catalog/harnesses/index.md, "Slots it opens" (whose `defaultHarness` line reads as if a worker's `harness:` decides): this sentence on where a coding task's harness, model and plan come from, in that order, and the lock.

- Updated dependencies [ffaee03]
- Updated dependencies [1b91026]
- Updated dependencies [837c908]
- Updated dependencies [12442e8]
- Updated dependencies [11bc4e2]
- Updated dependencies [8bc3845]
- Updated dependencies [bc19c3d]
- Updated dependencies [a773670]
- Updated dependencies [c5e6759]
- Updated dependencies [de7b896]
- Updated dependencies [cd1f539]
- Updated dependencies [60c2c3f]
- Updated dependencies [c30a1d9]
- Updated dependencies [a67e107]
- Updated dependencies [59e8192]
- Updated dependencies [b6cbda2]
- Updated dependencies [838aafb]
- Updated dependencies [1bf85a9]
- Updated dependencies [e799484]
- Updated dependencies [2a694b8]
- Updated dependencies [990ebc5]
- Updated dependencies [687faa6]
- Updated dependencies [bad8114]
- Updated dependencies [a31b3ec]
- Updated dependencies [6f2338e]
- Updated dependencies [a79076d]
- Updated dependencies [e8c6a5c]
- Updated dependencies [fe4b4bd]
- Updated dependencies [57512a6]
- Updated dependencies [1c21194]
- Updated dependencies [73aa85a]
- Updated dependencies [8ddda9c]
- Updated dependencies [1eb6b3c]
- Updated dependencies [a79076d]
- Updated dependencies [b668ed2]
- Updated dependencies [b0b9aa1]
- Updated dependencies [9937129]
- Updated dependencies [3a21218]
- Updated dependencies [df943f1]
- Updated dependencies [73b98c3]
- Updated dependencies [8111572]
- Updated dependencies [ce105b1]
- Updated dependencies [8950097]
- Updated dependencies [019b156]
- Updated dependencies [b8bc878]
- Updated dependencies [81387f7]
- Updated dependencies [3925920]
- Updated dependencies [572d549]
- Updated dependencies [5c9acb4]
- Updated dependencies [8828dd9]
- Updated dependencies [fad96df]
- Updated dependencies [9b18dd4]
- Updated dependencies [fad1db5]
- Updated dependencies [0103b70]
- Updated dependencies [d75ab56]
- Updated dependencies [07a0422]
- Updated dependencies [a763ebb]
- Updated dependencies [896bb14]
- Updated dependencies [ee2d624]
- Updated dependencies [3cc2bc2]
- Updated dependencies [e74debe]
- Updated dependencies [4d46510]
- Updated dependencies [bb38c77]
- Updated dependencies [933b24c]
- Updated dependencies [99ab64d]
- Updated dependencies [498c0bb]
- Updated dependencies [f3caacb]
- Updated dependencies [591c4b2]
- Updated dependencies [a29aa99]
- Updated dependencies [136e348]
- Updated dependencies [c8a703f]
- Updated dependencies [16e6852]
- Updated dependencies [d12e899]
- Updated dependencies [a29ccea]
- Updated dependencies [2df01e0]
- Updated dependencies [74392c1]
- Updated dependencies [3da55a3]
- Updated dependencies [f876503]
- Updated dependencies [e84541a]
- Updated dependencies [08600d4]
- Updated dependencies [d714b9f]
- Updated dependencies [538a19f]
- Updated dependencies [cd1678c]
- Updated dependencies [e4575bc]
- Updated dependencies [6968618]
- Updated dependencies [6a33d3f]
- Updated dependencies [7a70d2e]
- Updated dependencies [78e388d]
- Updated dependencies [45650b1]
- Updated dependencies [aec3d83]
- Updated dependencies [c51d3e6]
- Updated dependencies [60ea736]
- Updated dependencies [923f1f6]
- Updated dependencies [bf6962d]
- Updated dependencies [69db224]
- Updated dependencies [498c0bb]
- Updated dependencies [99ab64d]
- Updated dependencies [c2409ae]
- Updated dependencies [9930b5e]
- Updated dependencies [a8c9519]
- Updated dependencies [83a3f9d]
- Updated dependencies [096f58d]
- Updated dependencies [e2837fe]
  - @flow-state-dev/core@0.7.0
  - @flow-state-dev/workforce@2.0.0
  - @flow-state-dev/orchestration@0.8.0
  - @flow-state-dev/workspace@0.6.0
  - @flow-state-dev/client@0.7.0

## 0.6.0

### Minor Changes

- ffbe992: An app can follow and drive its users' worker sessions through package hooks and calls, with no stream, subscription or flow address of its own (FIX-2757).

  - **client:** a session feed's snapshot has `historyLoaded`, `true` once the history read has landed, so an empty session can be told from one still being read. `request(id).stream({ reconnect: true })` keeps following until the request ends: a failed connection opens again after the client's backoff (1 s, doubling, at most 30 s), resuming after the last event, without reporting it; five empty answers in a row (a request that already ended) or a 401, 403 or 404 still end it with `onError`, and `close()` ends it, a reconnect waiting on its backoff included. A user or org collection's handle has `listAll()`, every entry page after page, stopping with `CollectionReadStoppedError` on a repeated cursor or past 1,000 pages.
  - **react:** `useSessionFeed(sessionId, { itemTypes, client })` follows one session live (its items once the history lands, `[]` for an empty session even while its stream is still connecting; its unfinished runs and connection state, `loadEarlier`, and `followResponse` for a streamed send). `useRequestStream` takes `reconnect: true`, handed to the client's stream above, a `client` of the host's own, and asks for no flow while `enabled: false`. `useResource` takes `client` and `pollIntervalMs` at user and org scope.
  - **workforce:** the workforce client opens a new session with a worker (`startSession(worker, { fields })`, writing the app's session fields at open), sends to it (`send`, or `send(..., { stream: true })` for the streamed `Response`), each on the instance of its flow that owns the session, stops its running turns (`stopTurns`, resolving to the ids it stopped) and runs a failed turn again (`retryTurn`). `operatorGitHub({ operator, token })` and `operatorGitHubToken()` give a single-user host GitHub routines on the operator's own token, for the operator alone.
  - **harness-manager:** each coding board row names `runFlow`, the flow its run's session runs on, so a screen reads that run's own stream without looking the session up.
  - **workspace:** `sessionRepositorySource({ field, repositories, check })` is the run source for a host whose sessions each work in one repository a session field names; `listedRepository` maps a path or `file://` remote to the listed repository it is. `setupCommandFrom(value, setting)` reads a setup command from a setting, beside `checkCommandsFrom`.
  - **store-sqlite:** `sqliteScheduleIndex({ filename })` is a schedule index on a SQLite file of its own.

  Docs: packages/client/README.md (the session feed snapshot's `historyLoaded`; `request(id).stream`'s `reconnect`; a collection handle's `listAll`), packages/react/README.md (`useSessionFeed`; `useRequestStream`'s `reconnect` and `client`; `useResource`'s `client` and `pollIntervalMs`), packages/workforce/README.md (the client's `startSession`, `send`, `stopTurns`, `retryTurn`; `operatorGitHub`), packages/harness-manager/README.md (the coding board row's `runFlow`), packages/workspace/README.md (`sessionRepositorySource`, `listedRepository`, `setupCommandFrom`), packages/store-sqlite/README.md (`sqliteScheduleIndex`)

- c105282: A coding run's branch now starts with the app's own prefix instead of `conductor/` (FIX-2857). `harnessManager({ branchPrefix })` and the harness kit's `harnesses({ branchPrefix })` take it, such as `"teammates/"`: lower-case letters and digits with single `-` or `_`, ending in `/`, at most 32 characters, refused at construction otherwise. With none set, a new run's branch is `fsd/<name>`. The name and the folder are unchanged, and a run already recorded on a branch, `conductor/…` included, keeps that branch and its worktree.
- 4b4a7d4: A turn's images reach Claude Code, Codex and Cursor (FIX-2519).

  - **core:** `HarnessRunInput` takes `attachments`, the turn's files as stored references (`FileContent` whose `data` is `fsd-blob:<id>`); `harnessRunInputSchema` refuses bytes in their place. A harness block declares the types it takes on `accepts`. From `@flow-state-dev/core/harness`: `readHarnessAttachments(ctx, files)` reads the bytes through the engine for the conversation the request runs in, `refuseUnacceptedAttachments(harness, accepts, files)` refuses a type a harness can't take, and the two named errors, `HarnessAttachmentRefusedError` and `HarnessAttachmentUnavailableError`.
  - **engine:** a block's context can read the request's files for a harness, for its own conversation and person only. A server with no blob store reads none, and the harness refuses the turn.
  - **claude-code:** a turn with images sends one user message on the SDK's streaming input: the prompt's text, then each image as a base64 image block. Takes PNG, JPEG, WebP and GIF.
  - **codex:** a turn with images writes them to a folder of the turn's own under this user's private temp folder (`<tmpdir>/fsd-codex-<uid>/turn-…`), never the checkout, and hands Codex their paths as `local_image`. The folder is removed when the turn ends, however it ends. A host whose sandbox limits what Codex reads must allow that folder. Takes PNG, JPEG, WebP and GIF. Now depends on `@flow-state-dev/workspace`.
  - **cursor:** a turn with images sends them as base64 with the prompt on `agent.send`. Takes PNG, JPEG, WebP and GIF. Now depends on `@flow-state-dev/workspace`.
  - **every harness:** a file of a type the harness doesn't take refuses the turn before it starts, naming the file and the harness. A file that can't be read refuses it too. A turn never runs without a file the person sent.
  - **harness-manager:** `harnessSessionFlow`'s `turn` hands the harness the request's files. A harness that declares no `accepts` is never handed one: the turn fails on its record, naming the file.
  - **react:** `useHarnessLines().send(prompt, { attachments })` sends a line with files. A line with files never steers: while a turn runs it waits as the next turn, files and all.

  Docs: the harness table in the attachments guide (what each harness takes, how a file reaches it, what it refuses); a line in packages/claude-code/README.md, packages/codex/README.md and packages/cursor/README.md on images; packages/react/README.md (`attachments` on `useHarnessLines().send`); packages/core/README.md (`attachments` on `HarnessRunInput`, `accepts`).

- 2cb6326: A coding task can wait for its pull request to merge before it completes (FIX-2578).

  - **harness-manager:** new option `awaitPullRequests` (off by default). When it is on, a task whose run opened a pull request does not complete at its settle. It waits on its pull requests, and each wake reads them through `gh`: all merged completes the task with no new run; none open with some merged completes it and the output notes the closed ones; all closed without merging cancels it with the reason "its pull request was closed without merging"; any still open runs the wake's words as a steer on the same attempt and session, then waits again. A pull request that can't be read never settles the task: it runs the steer, waits again, and adds a status note. A completed run's output gains `pullRequests` (`{ url, number, title, state }[]`, `null` when no wait ran).
  - **harness-manager:** `pullRequestWait(row, records?)` and `PULL_REQUEST_EVENT`, from the package root and from `./browser`, read a task's open pull-request wait for a screen: the hold, when it opened, and each pull request's number, link and title. `CLOSED_WITHOUT_MERGING` is the cancel reason.
  - **orchestration:** a new row hold, `external`, for a running task that waits on something outside the board. It is the system's (`actor: "system"`), never a question: the filer is not told of it, the Inbox does not list it, and `waitsOnUser` is false. It holds the row as a question does (no lease, unclaimable, the waiting turn cannot settle). Open one from the turn holding the claim with `waitExternally(ctx, ledger, { prompt, events })` (`./task-board`) or `ref.awaitExternal(id, wait, { claim })`. A user's line in the task's session answers it, and so does an answer from `"service"`. New readers `holdActorOf(row)` (`"user"`, `"system"` or `undefined`), `externalHoldOf(row)` and `isExternalHold(hold)` from `./tasks`. A board whose only open rows wait on an event ends with the reason `waiting-on-an-event`.
  - **orchestration:** steers and answers gain the source `"service"`, for words from outside the app, with the sender's handle as `by`. A run reads them quoted as the sender's, never as the user's. The filer's answer through `updateTask` on an `external` hold is refused (`wait_is_not_a_question`).
  - **workspace:** `readPullRequest({ cwd, number, repository?, host? })` reads a pull request's `state` and `merged`, a fork's included. `pullRequestHead` also returns `state` and `merged`.
  - **core:** `writePullRequests` keeps a pull request's `state` current: a sighting's state replaces the stored one. Other fields still fill only when null.
  - **workforce:** a message delivered to a task's session whose task waits on an `external` hold answers that wait, as `"service"` from its sender, instead of queueing behind it.

  Docs: packages/harness-manager/README.md (settling: a section "Waiting on a pull request" for `awaitPullRequests`, the four outcomes, the unreadable case, `pullRequestWait` in the `./browser` list, the `pullRequests` output field), packages/orchestration/README.md (the `external` hold beside questions and confirms, `waitExternally` / `awaitExternal`, `holdActorOf`, the `"service"` steer source, the `waiting-on-an-event` reason), packages/workspace/README.md (`readPullRequest`), packages/workforce/README.md (a message to a task waiting on an outside event answers its wait).

- 84b912d: A board's task list and a coding run's changes are views (FIX-2623).

  - **orchestration:** `taskToolViews(collectionId, resolve)` builds a board's task list as a keyed session view, `listTasks_<suffix>`. Its answer is the board's rows as the `listTasks_<suffix>` action lists them, keyed by task id. When a session has no board to list, it is refused with the list's own reason (`422 no_delegation_board`) rather than answered as an empty board. `taskListViewRef(flow, board)` from `@flow-state-dev/orchestration/inbox` is the client's typed handle on it (`TaskListView` is its type): `useView(taskListViewRef(flow, "tasks"), {}, { sessionId })` in React, or `client.view(...)`.
  - **harness-manager, breaking:** `harnessRunChangesRead` is now `harnessRunChangesView`, and `HarnessRunChangesReadOptions` is now `HarnessRunChangesViewOptions`, with the same options. It returns a session view: declare it with `views: { changes: harnessRunChangesView({ board, uses }) }` instead of `reads: { changes: ... }`, and call it on the run's session with `client.view(viewRef(flow, "changes"), { taskId?, path? }, { sessionId })`. The answer is unchanged. `harnessSessionFlow`'s per-turn `changes` is a session view too.
  - **shift-manager:** the Tasks panel and a feed's task cards watch the conversation board's view. They name no topic and read on the view's own timer where push can miss a change.

  Docs: packages/orchestration/README.md (`taskToolViews` keyed, `taskListViewRef`, `TaskListView`), packages/harness-manager/README.md (`harnessRunChangesView`, `HarnessRunChangesViewOptions`, `changes` as a session view), apps/docs/docs/orchestration/harness-manager.md (the changes view replaces the read).

- e5a9596: The coding board view takes an optional `taskId` in its input (FIX-2773). With it, the view still returns every row, and the row it names carries `detail: { answer, answerCut }`: what the task came back with, cut at the same 20,000 characters `getTask` cuts output at. Without it, `detail` is `null` on every row, so a board read stays the size it was. A screen reads a task's answer this way while the task is open, and reads the board without one everywhere else.

  A row's `error` now also carries the reason a cancelled task was cancelled with. Code that reads `error` as a failure should check `status === "errored"` too.

- c064858: The coding board view's row gives each task its title and the state the user sees it in, so a screen reads them from the row and computes neither (FIX-2766).

  - **`title`** is now always a string: the task's title, else its goal, else its id. It was optional, absent when the task was filed with no title. A screen that wrote `task.title ?? task.goal` can read `task.title`.
  - **`state`** is new: orchestration's `TaskView` state of the row (`queued`, `held`, `running`, `waiting`, `failed`, `done` or `cancelled`), worked out with the row's `asks`, so a task with an open ask for the user reads `waiting`. A screen that called `taskView(row, row.asks).state` can read `task.state`.

  Both come from one `taskView` of the row, so they follow orchestration's rules exactly.

  Docs: no page documents the coding board view's row today; when one does, it lists `title` as always set and the new `state`.

- aa28006: The harness kit serves a conversation's coding board, and the coding worker flow serves a run's recorded work, as live views (FIX-2725).

  - `codingBoardViewRef()` with `{ sessionId }` is a user view on the `harnesses` flow. It answers the conversation's board tasks, each with:

    - what holds it for you and where each answer goes (`asks`);
    - its harness (its run's, else its worker's `harness:` setting);
    - how its review ended, where its work landed, and why it failed;
    - the numbers of the pull requests it waits on.

    It reaches a conversation on any flow, including an app's own agent flow. Another user's conversation answers nothing. No action runs in another session to build it.

  - `recordedWorkViewRef()` with `{ requestId }` is a session view on the coding worker flow, at its `recordedWork` name. It answers a run's plan and the pull requests it opened, with their links.
  - The `harnesses` flow is now built through workforce's `flows` slot. Its `readiness` view is unchanged.
  - `landedOf` and `LandedWork` are exported from `@flow-state-dev/harness-manager/browser`.
  - **core:** `observedPullRequestsCollection` declares a `requestId` index, so `findBy("requestId", id)` reads one run's pull requests. It builds from existing rows at its first lookup; stored keys are unchanged.

  Docs: packages/harness-manager/README.md (list `codingBoardViewRef`, `recordedWorkViewRef`, `landedOf`); the Views page's "reading your sessions" section names the coding board as a user view reading across kits.

- 1600ca1: A coding task that opens a GitHub pull request hears each review, comment and CI result on it once, through a signed webhook, from `service:github` (FIX-2535).

  - **workforce:** `githubServiceFlow({ provider, installation, trustedBots, agentHandles })` is GitHub's service flow, with the webhook route declared. `githubSubscriptionProvider({ token })` answers who can read a repository and who the user is on GitHub, on the user's own token. `followPullRequest({ providers })` subscribes a coding session to each pull request it records, hearing its reviews, comments and CI until it merges or closes. `normalizeGitHubEvent` maps a webhook payload, or a poll's object of the same shape, to normalized events; `defineSubscriptionServiceFlow` takes `normalize` (declares the webhook route) and `maxOwnerRuns` (the most subscriptions one event reaches, 100 by default).
  - **core:** a webhook provider entry can be a service route, `webhooks: { <provider>: { service: { entry, normalize } } }`, instead of `on`. `WebhookSubscriptionConfig` is now a union of the two, so code that reads `.on` off it must check for `undefined`. The normalized subscription event gains an optional `addressed: true` when it asks the app's agent. `writePullRequests` takes `onRecorded`, called once per newly recorded pull request; `followRecordedPullRequests(ctx, follower)` hands a request's new pull requests to a `PullRequestFollower`.
  - **engine:** the webhook transport routes a service route's events through `routeServiceEvent`, as `service:<provider>`, answering 202 once each owner run is recorded, 503 when one wasn't.
  - **harness-manager:** `harnessManager({ onPullRequestRecorded })` hands each pull request a run records to the follower, mid-turn.
  - **workspace:** the branch check hands the pull requests it records to the request's follower.

  Docs: packages/workforce/README.md (GitHub's service flow, the provider, `followPullRequest`, the webhook mount), packages/core/README.md (the `service` webhook form, `addressed`, `onRecorded`), packages/engine/README.md (the service route in the webhook transport), packages/harness-manager/README.md (`onPullRequestRecorded`), apps/docs/docs/server/webhooks.md (the service route beside bindings), apps/docs/guides/webhooks-github.md (mount the flow; a task follows its pull request; `sessionId` routing for GitHub is gone)

- dde9a4b: Harness readiness is read as a view, with no session (FIX-2624).

  - `harnessReadinessView(readiness)` is the readiness read as a user-scope view. Install it on a flow with `views: { readiness: harnessReadinessView(readiness) }`. It takes `{ refresh?: boolean }` (`refresh: true` is Re-check) and answers one row per harness, keyed by harness. The rows are this machine's, the same for every signed-in caller; the answer names no change topic.
  - `harnessReadinessViewRef(flow, view?)` from `@flow-state-dev/harness-manager/browser` is the client's handle on it, for `client.view(ref, { refresh })` or `useView(ref)`. The view name defaults to `"readiness"`.
  - `HarnessReadinessViewDefinition` is the view's type.
  - `harnessReadinessAction` is removed, with no alias. Install `harnessReadinessView(readiness)` in the flow's `views` instead of the action in its `actions`, and read it with `client.view(harnessReadinessViewRef(flow), { refresh })` instead of sending the action in a session; the answer is the rows themselves, not `{ harnesses }`.

  Docs: packages/harness-manager/README.md ("Which harnesses can run here": the view and its client handle in place of the action; swap `harnessReadinessAction` for the three names in the supported-API list), apps/docs/docs/orchestration/harness-manager.md (the "A screen" bullet and its example: install the view, read it with no session, Re-check as `{ refresh: true }`; drop `harnessReadinessAction` from the export list), packages/shift-manager/README.md (Usage: `openLab({ readiness })` puts the `readiness` view on the projects flow, not a `harnessReadiness` action)

- 23517c7: A coding run starts from one brief, whatever app hands it the task and whichever harness runs it, and the brief names the checks that decide done (FIX-2502).

  - **`codingBrief(run, parts)`** builds a coding run's task prompt: the task (its title, goal, context, and capped dependency output) first, then the app's own parts (`instructions`, a `standingBrief`, `conventions`, and `terms` for what counts as done), where and how to work, the run's answered questions, the report it owes (what changed, each command run with its result, what could not be checked), and why the last attempt stopped. With no `conventions`, it points at the repository's `AGENTS.md` or `CLAUDE.md`. `report: false` leaves the report out, for a run whose last message is the answer the user reads and which no check follows. It is the prompt, not a system prompt, so Claude Code, Codex and Cursor read the same words. A phase that wants a different brief keeps its own `buildPrompt`.
  - **`inBrief` on `CommandCheckOptions`.** `commandCheck(phase, { commands, timeoutMs, inBrief: true })` adds a section to the phase's prompt naming each command that decides done, and asks the run to run them first and name each in its report with its result. `harnessSessionFlow`'s `verify` takes the same option and adds the section to every turn. Both read the same `commands`, so the brief can't name a check that doesn't run. A resolver is then also called before the run: `commandCheck` hands it the run's context with `stopReport`, `answer` and `baseCommit` set to `null`, so a resolver must not read them to leave a check out, and `verify` hands it the session's directory, set up first on a fresh session. Off by default: a caller that sets neither sees no change.
  - **The harness kit's `coder` flow** builds its brief with `codingBrief`, and its checks (the kit's `checks`, or a project's) are named in it. The brief now leads with the task, and the worker's instructions follow it.
  - **shift-manager:** a coder's brief is `codingBrief` with the worker's instructions, standing brief and skills, and on a project it names the project's checks. The report it owes is in the brief, so a Codex or Cursor coder is asked for it too; Claude Code's appended system text is gone and its preset stays.
  - **`harnessSessionFlow`'s brief step** is one block, `turn-brief`, carrying the issue spec (with `issueSpec`) and the checks (with `verify.inBrief`). It was `issue-spec-brief`. A turn sets up its workspace once: the brief and the harness share one working directory, so a setup command runs once per turn.

  Docs: packages/harness-manager/README.md (a "Briefing a coding run" section after "What a phase supplies": `codingBrief` and its parts, with the `commandCheck` example using `inBrief: true`; one line under "Checking the work with commands" on `inBrief`; one line under "A harness as a session" on `verify.inBrief` adding the checks to every turn), apps/docs/docs/orchestration/harness-manager.md (the same three: a "Briefing a coding run" section after "What a phase is", a line under "Checking the work with commands", a line under "In a coding chat").

- de09b77: **Breaking:** 1,107 exports are removed from the roots of the published `@flow-state-dev/*` packages, with no deprecated aliases, so importing one from a package root no longer compiles; some of them are still exported from another entry of the same package (FIX-2562).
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

- 03be7e4: A coding run's report now comes under fixed Markdown headings, and a browser card can read it back as parts (FIX-2870).

  - `codingBrief` asks every run to end its last message with `## What changed`, `## Checks` (one bullet per check, each led by `passed:`, `failed:`, `pre-existing:` or `not done:`) and `## Worth knowing` (follow-ups, debts, oddities). The report is still Markdown a person reads whole, so an app that shows the answer as it is loses nothing.
  - `runReport(answer)`, from the package root and `@flow-state-dev/harness-manager/browser`, reads those sections back: `{ changed, checks: [{ status, text }], notes }`, or `null` for an answer with none of the headings. `RUN_REPORT_HEADINGS` names the three headings.

  Docs: packages/harness-manager/README.md (the coding brief's report, and `runReport` beside `reviewDetail`)

- e77c376: A harness session's turn now has a deadline (FIX-2680).

  - **harness-manager:** `harnessSessionFlow` takes `turnTimeoutMs`, how long the harness may run in one turn, in ms. **Default 60 minutes**, where before a turn had no deadline: a turn that legitimately runs longer than an hour is now stopped unless the host raises it. At the deadline the harness step is stopped through the same abort a stop uses, so a harness that stops its process on abort (Claude Code, Cursor) takes the agent's process group down with it. The turn fails with the error `the turn's harness timed out after <ms>ms and was stopped`, the harness's own error as its `cause`. With `approveTools` on, time waiting on a user's answer about a tool call doesn't count: each run the turn resumes gets the whole deadline again. A value that is not a positive whole number of ms a timer honours (at most 2147483647) is refused when the flow is built.
  - **harness-manager:** a turn's record (`harnessTurnRecordSchema`) gains `timedOut`: `true` on a turn stopped at its deadline, whose `stopped` is `false` so a page tells it apart from a person's stop; `null` otherwise, and on records stored before it.

  Docs: packages/harness-manager/README.md (the session flow's options: `turnTimeoutMs` and its 60-minute default; the turn record's `timedOut` field).

- 9f8b8d3: A coding task's branch and worktree folder are now one short name made from the task's title, so its pull request can be pushed to GitHub (FIX-2657).

  - **harness-manager:** a board run's branch is `conductor/<name>` and its folder `<root>/<name>`, where the name is a slug of the task's title (led by the tracker issue when the task names one, at most 32 characters) and 6 hex of the run's identity, for example `conductor/fix-2657-cap-failed-at-five-3f9a1c`. The full ref stays under 100 bytes. Before, the branch spelled the tenant, organization, user and board out as full digests, and a run on a conversation's board pushed a ref over GitHub's 255-byte limit, which GitHub refused (`GH005`). When another run holds the name, or another worktree or branch already has it, a new run takes `-2`, `-3` and so on. A run already under way keeps the branch and folder its record names. The worktree's `name` in the `worktrees` resource is the same name. New exports from `@flow-state-dev/harness-manager/checkout`: `runName`, `freeRunLocation`, `worktreeNameFor`, `runIdentityKey`, `locationFor`. **Behaviour change for hosts deriving a run's place themselves:** `branchFor`, `checkoutPathFor` and `provisionCheckout` now give the short shape. For a run recorded in the old long shape, find its location with `locationFor(location, recordedBranch)`, or pass `nested: true`.
  - **workspace:** `WorkspaceHost.reserve` reserves a place's and branch's names for one run, atomically, refusing a name another run holds or a worktree or branch already has. The local host keeps the holder in a `<place>.holder` file beside the place. A host without it gives a run its derived name as it is. `WorktreeRecording.name` sets a worktree's name when the caller already named the worktree.

  Docs: packages/harness-manager/README.md (where a run's checkout and branch are, and what they are named), packages/workspace/README.md (`reserve`, `WorktreeRecording.name`)

- 81c145c: A task filed with files keeps them in its brief, and every run of the task gets them (FIX-2522).

  - **orchestration:** a task has `attachments`, its brief's files as stored references, beside `context`. `createTask` fills it with copies of every file the turn that files the task carried; a model can't set it, and `updateTask` takes no files. Like `context`, the files are fixed once the task starts (`TASK_FIELD_RULES.attachments`). Every run is handed them on its input (`TaskWorkerInput.attachments`). When the turn's files can't be kept (a server with no blob store), `createTask` refuses with `task_files_not_kept` and files nothing.
  - **core:** `attachmentReferenceSchema` (`@flow-state-dev/core/attachments`) reads a stored file's reference and refuses bytes. An action's `userMessage` may return `attachments`: files the flow kept itself, written on the line after the user's own.
  - **engine:** a task's copies belong to the user's own scope, not the conversation, so deleting the conversation leaves them. Any run of that user reads them, in any session; nobody else's does. `GET /api/flows/blobs/:id` serves them to that user only, signed in as the flow that kept them signs them in; anyone else, an anonymous caller included, gets 404.
  - **workforce:** a conversation's task run opens with the brief's files on its brief line, so a generator worker's model reads them with the brief. The board's browser read carries `attachments`.
  - **harness-manager:** a task's coding run hands the harness the brief's files beside the prompt on every attempt. A harness that declares no `accepts` is never handed one: the attempt fails, naming the file.
  - **shift-manager:** every composer (a task's, a workstream's, Inbox's reply, the Shift Coordinator's) takes files by paste, the + button or a drop, and sends them with the line. A line that fails to send keeps its files for Retry. A task's brief shows its files on the task screen and on the brief line in its session.

  Docs: the Shift Manager README gains _Attaching files_ (composers, a task's brief, Retry). The orchestration README's task fields gain `attachments`. The attachments guide gains a line: a task filed from a message keeps its own copy of that message's files.

- d23352d: Subscription usage and worker usage are read as views, with no session, and Re-check is a write through the usage flow (FIX-2624).

  - `harnessUsageFlow({ readers, timeoutMs? })` is the flow a host registers once, at `HARNESS_USAGE_FLOW` (`"harness-usage"`). Its `usage` view answers `{ harnesses }`, the same rows as before, and starts nothing. Its `recheck` action asks each reader, at most once a minute per user and harness, stores the reading, and answers `{ asked }`, the harnesses asked this time.
  - `harnessUsageCollection` (`harness-usage/**`) now names that flow as its `runBy` and allows a client read of the caller's own rows, without `account`, `accountAt`, `noSubscriptionAt` and `lastAttemptAt`, which stay on the server (`secret`). A client re-checks by sending `recheck` to the collection, which runs in the caller's own write session; no session is named or made by the client.
  - From `@flow-state-dev/harness-manager/browser`: `harnessUsageViewRef()`, for `client.view(ref, {})` or `useView(ref)`, and `recheckHarnessUsage(client)`. `HarnessUsageViewDefinition` is the view's type.
  - `harnessUsageAction` is removed, with no alias, and so are `harnessSessionFlow`'s `harnessUsage` action and its `usageReaders` option. Register `harnessUsageFlow({ readers })()` beside your flows instead, and read with `client.view(harnessUsageViewRef(), {})`; replace `{ refresh: true }` with `recheckHarnessUsage(client)` before the read. A harness session flow still records the windows its runs report.
  - The roster flow serves a `workerUsage` view, each worker's tokens over `{ days? }`, answered at user scope with no session; `workerUsageView` from `@flow-state-dev/workforce/browser` is its handle and `WorkerUsageViewDefinition` its type. `hireWorkforce` installs it, so every app with a roster flow has it. `workerUsageAction` and `WORKER_USAGE_ACTION` are removed, with no alias: drop the action from your flow and read the view.
  - Shift Manager's Usage reads both views and opens no reading or usage session of its own.

  Docs: apps/docs/docs/orchestration/harness-manager.md ("Subscription usage": register `harnessUsageFlow`, read the view, Re-check with `recheckHarnessUsage`; the collection is client-readable and written through its `runBy`; drop `harnessUsageAction`), apps/docs/docs/workforce/worker-usage.md (the roster flow's `workerUsage` view in place of `workerUsageAction`), apps/docs/docs/shift-manager/overview.md (the usage and worker usage prerequisites: the usage flow and the roster flow, not actions), packages/harness-manager/README.md, packages/workforce/README.md and packages/shift-manager/README.md (the same swaps in their API lists).

- f63ef40: Workforce and the coding harnesses install as kits (FIX-2627).

  - **workforce:** `workforce` (`@flow-state-dev/workforce/kit`) installs workforce with one config object: `createFlowState({ kits: [workforce({ agent: { model } })] })`. It reads the app's `workforce/` folder, builds every worker, and serves one copy of each worker flow and the roster flow. Every file in the folder is used or refused: a file workforce doesn't read, or one a reader can't load, stops the app starting, named. Three slots take what other kits and the app add: `workerFlows` (worker flows, built on the installation by `workerFlow(…)`; one keyed `agent` or `coordinator` replaces the kit's own), `uses` (capabilities for the agent and coordinator flows the kit builds), and `flows` (flows that aren't worker flows but are built on the installation, such as an app's projects flow: each entry is handed the installation and returns flows the kit serves). Config: `agent`, `coordinator`, `consult`, `routines`, `github`, `generated` (the app's `workforce.gen.ts`), `taskChainLimit`, `messages` (`MessageLimits`), `projectCoordinator`, `sessionFields`, `internalEvents`.
  - **workforce:** `sessionFields`, a zod schema per field the app declares on every worker session (`createWorkerInstallation({ sessionFields })` takes the same option; `installation.session()` declares them). Only the server writes one: once on a user's own conversation, through the agent and coordinator flows' `setSessionFields` action (`SET_SESSION_FIELDS_ACTION`, input `{ fields, worker? }`), which refuses a field already set, one the app doesn't declare, a value its schema refuses, and a task's, a delegate's or a project coordinator's session; and on a task's session at each hand-over, which carries the filer's values down beside the filing project. A session create that seeds a field is refused with a 400 naming it, and the client reads it in the session's client data. Every field is visible to the session's browser: never put a secret in one. A field named like one workforce keeps on the session refuses start.
  - **workforce:** `internalEvents` in the kit's config serves the internal service flow for its `topics` and adds its provider to routines; a worker flow built on the installation reaches its `publishEvent`, resources and tool with `internalEventsOf(installation)` (`./kit`).
  - **workforce:** `readWorkforceFolder` (`./loader`) is the kit's folder reader.
  - **workforce:** **Breaking:** `hireWorkforce`, `createWorkerInstallation` (with `HireWorkforceOptions` and `WorkerInstallationOptions`) leave the package root, and `./loader` exports `readWorkforceFolder` and `WorkforceFolder` only: `readDeclaredRoster`, `readWorkforce`, the per-convention readers and `walkTeams` are gone from it, with no alias. In place of `createWorkerInstallation` and `hireWorkforce`, install workforce with the kit: `createFlowState({ kits: [workforce({ directory })] })`, `workforce` from `@flow-state-dev/workforce/kit`; a worker flow of the app's own is a `workerFlow(build)` in the kit's `workerFlows` slot, and its builder is handed the installation. In place of the readers, `readWorkforceFolder` (`./loader`) reads the folder the way the kit does.
  - **workforce:** Starter files: `fsdev ui add workforce-starter` copies one team with one worker on the built-in agent flow (`workforce/teams/team/TEAM.md`, `workforce/teams/team/workers/assistant/WORKER.md`) into an app, and the kit starts on them.
  - **workforce:** `sourceReadCapability({ workspace })`: a worker reads the source its workspace host runs on (`globSource`, `readSource`, `grepSource`, under the `read` preset) with no coding run and no project; it names no project to the model and installs no project resources. `projectSourceCapability` keeps its tools and the project resources.
  - **harness-manager:** `harnesses` (`@flow-state-dev/harness-manager/kit`) requires workforce and declares a `harnesses` slot of harness values. It contributes `coder`, one coding worker flow every coding worker names in `flow:` and picks its harness for in `harness:`, and serves the `harnesses` flow's `readiness` view, one entry per harness filled. Its policy is config: `workspace`, `defaultHarness`, `review`, `pullRequests`, `judge`, `checks`, `project`, `runTimeoutMs`, `logReadiness`. `codingDrainBudgetMs` gives the shutdown wait for `dispatchDrainTimeoutMs`. An app with a coding flow of its own switches `coder` off with `harnesses(…).without(workforce.slots.workerFlows, "coder")`. The package root never imports workforce.
  - **harness-manager:** `Harness`, one coding harness as a value: `{ id, label?, agent, readiness, pass, usage?, models? }`. `CODER_FLOW` is on `./browser`.
  - **workforce:** `@flow-state-dev/workforce/react` carries the workforce components: `Roster` (which reads the roster view by default), `BoardColumns`, `BoardList`, `WorkerDetail`, `groupIntoColumns`, `BOARD_STATUS_COLUMNS` and their types. React is an optional peer, used only behind this entry.
  - **react:** **Breaking:** `@flow-state-dev/react/workforce` is removed, with no alias. Import those components from `@flow-state-dev/workforce/react`.
  - **codex:** `codexHarness(options?)`. **cursor:** `cursorHarness(options?)`, Cursor's `"default"` model unless the options name one.
  - **claude-code:** `claudeCode()`, a kit: it fills the harness slot with Claude Code (and, with `{ plan: true }`, `claude-code-plan`) and serves the collections a run records into.

  Docs: apps/docs/docs/workforce/overview.md (the kit, its folder's claim, its slots, `sessionFields`, starting from `fsdev ui add workforce-starter`), every Workforce page that installs workforce, apps/docs/docs/orchestration/harness-manager.md (the harness kit, the harness value, the coding worker flow's config, readiness), apps/docs/docs/api reference entries for the kits, packages/workforce/README.md, packages/harness-manager/README.md, packages/claude-code/README.md, packages/codex/README.md, packages/cursor/README.md, packages/react/README.md (the panels section imports from `@flow-state-dev/workforce/react`), apps/docs/docs/workforce/ui.md (components from `@flow-state-dev/workforce/react`), apps/docs/docs/api/react.md (the workforce panels left for `@flow-state-dev/workforce/react`), apps/docs/guides/writing-ui-stories.md (the `Roster` story import)

### Patch Changes

- 95d9686: A pull request a coding run follows with `followPullRequest` now stops being followed when the run's task fails or is cancelled, also when the run's session works more than one task. A `PullRequestFollower` is handed a third argument, the run (`FollowingRun`, with its `taskId`), and harness-manager passes it; `subscribe`'s server-side write takes a `taskId` for the same purpose. A session that saves its own routine on a pull request it follows keeps hearing that pull request's merge or close (FIX-2786, FIX-2787).

  Docs: packages/workforce/README.md (`followPullRequest`: a failed or cancelled task ends the follow), packages/core/README.md (`PullRequestFollower`'s `run` argument).

- f5caf94: The harness kit can follow the pull requests its coding runs open. `harnesses({ onPullRequestRecorded })` takes a builder that the kit calls with the installation its coding flow is built on, for example `(installation) => followPullRequest({ providers: [github], installation, screens })` from `@flow-state-dev/workforce`, or `githubTrustedReviewers(...).follow(github)`, which hears only the trusted reviewers. The kit hands the follower it returns to every harness manager it builds, so a run's session hears its pull request's reviews, comments and CI from the moment it opens. Without the option, nothing is followed, as before (FIX-2869).

  - **The `allow` screen takes `bots`.** With it, a bot sender must be one of `bots` and any other sender one of `ids`. GitHub sends a bot's id as its app slug without `[bot]`, the same form as a user's login, so a user who registers a listed bot's name doesn't pass as that bot. Without `bots`, the sender's id alone is checked, as saved subscriptions are. `ids` may now be empty, which allows no user.
  - **`followPullRequest` takes `outsiders: true`**, for use with a screen that names who is heard.

  Docs: packages/harness-manager/README.md (the harness kit's options: `onPullRequestRecorded`), packages/workforce/README.md (following a pull request: `followPullRequest({ outsiders })`, the `allow` screen's `bots`)

- 1d23553: With `awaitPullRequests` on, a goal judge's confident `not-done` no longer fails a run that opened a pull request (FIX-2579). The task waits on its pull request as any other run that opened one does, and the judge's reason is said in a status note. A run that opened no pull request still fails on a confident `not-done`, and with the option off nothing changes.

  Docs: packages/harness-manager/README.md (the `awaitPullRequests` entry: a judge's `not-done` doesn't fail a run that opened a pull request).

- 2e63b30: A coding run that merged its moved-on base branch into its own branch is now judged and reviewed on its own work: the judge's commit count, subjects and diff, and the review card's files, match the pull request's diff (where the branch meets the base branch's tip now), not everything since the commit the branch was cut at (FIX-2859).

  - **workspace:** `WorkspaceHost` has a new optional method, `baseTip({ cwd, baseRef })`: the commit the run's base branch is at now, fetched from the remote the host pinned, into the checkout's object store. It answers only a commit that fetch brought, never a local branch or tracking ref a run could move, and `undefined` for a checkout outside a listed repository, a base named only as `HEAD` (whichever branch the repository is on when asked), a base with no pinned upstream, or a failed fetch. `localWorkspaceHost` implements it; a custom host may leave it out.
  - **harness-manager:** at settle the manager asks the host for the tip once and reads the run's commits, its diff and a round's commits against it, when it has the recorded cut in its history (`effectiveCut`). Any other tip, or none, leaves the cut as the base, as before: the reads can over-report the base's commits, never hide the run's. The commit the settle read against is kept on the run record (`effectiveCut`, `null` on older records) on every settle, so a file's patch opened from the `changes` view later matches the review's files and the judge's read; `baseCommit` stays the commit the branch was cut at. Every commit and diff read now ignores replace refs, grafts and the commit-graph in the run's checkout, so a run can't rewrite the base's history to hide its own commits.

  Docs: packages/workspace/README.md (the `WorkspaceHost` method list: `baseTip`)

- cc91d7a: Landing an accepted run is safer, and is offered only where it can work (FIX-2543).

  - **workspace:** a local merge never runs a program set in the checkout's own git config, which a run shares: fsmonitor, filters, merge drivers and signing programs fall back to your global or system config, or are off. `gh` runs outside every checkout, with `--repo` taken from the pinned remote URL and an explicit `--head`, so it never pushes or reads a run's config; a remote that names no GitHub repository is refused as `no-pull-request-repo` before anything is pushed. Set `pullRequestRepo` on `localWorkspaceHost` when the pinned URL doesn't name the repository itself. A merge that fails is undone under its own time limit and checked; if the checkout couldn't be put back, `merge-failed` says so. New: `WorkspaceHost.landWays(target)`, the landings that will work for a run (none for a run cloned from a remote).
  - **harness-manager:** the review offers only the landings the host's `landWays` answers, so a run that can't be landed keeps the plain Accept. The workspace config gains `pullRequestRepo`.

  Docs: apps/docs/docs/orchestration/harness-manager.md

- 3f23173: Open a PR and Merge locally on a coding run's review now find their way past a failure instead of giving up after one (FIX-2658).

  - **workspace:** `land` lands the branch the run's checkout is on when the run's own branch is gone (the run renamed it, or moved its work to a branch it named), provided it holds commits over the new `LandTarget.baseCommit`; `Landed.branch` names the branch landed. A pull request already open from the branch is the landing, and no second one is opened. A push refused then is let go only when the remote branch already holds the checkout's tip; otherwise it is `push-failed`. A gone branch with nothing to land is refused as `branch-gone`.
  - **harness-manager:** a landing that fails is handed to the run's coding session as one more step, with the exact error and the person's note, and tried again when that step stops, without asking the person. New option `landAttempts` (default 3) caps the tries; `1` asks the person after every failure, as before. Failures no run can fix (no remote, no GitHub repository, a repointed remote, an unknown base, a host that can't land) go straight back to the person. An accept takes optional `words`. The review's data carries `landAttempts`, every try with its error, which `reviewDetail` reads.

  Docs: packages/harness-manager/README.md (`landAttempts`, the hand-off to the coding session, `words` on an accept), packages/workspace/README.md (`land` and a moved branch, an open pull request, `baseCommit`, `branch-gone`)

- c049036: `harnessManager` no longer refuses the removed `announce` option; it is an unknown option that nothing reads. Read held tasks from the board (`openRowHolds`) (FIX-2454).

  Docs: packages/harness-manager/README.md (drop "`harnessManager({ announce })` is refused at construction"). The old name is removed outright, with no refusal message.

- 74a7b9d: What you read from FSD no longer names our internal issue tracker (FIX-2453). Editor hovers in every package, error messages and UI copy say what the code does instead of pointing at a ticket you can't open.

  - **engine:** the store conformance suites (`createSessionStreamConformanceTests`, the request-store suite) drop the ticket suffix from their test titles, so an adapter's test report reads the behaviour under test. The error for two collections that share a storage prefix with conflicting isolation flags no longer ends in an issue id. No behaviour changes.
  - **harness-manager:** the refusal for a malformed issue (`TRACKER_ISSUE_REFUSED`) uses `ENG-142` as its sample key.
  - **shift-manager:** placeholder copy for surfaces that are not built yet says it arrives in a later release instead of naming an issue.

  Docs: not yet rewritten; /release-docs rewrites these, since this PR may not edit them. packages/core/README.md (the `keyedRouter` entry cites BP-013 and the `assertStrictCompatible` note cites BP-016: state each rule instead), packages/patterns/README.md (the workers section cites BP-011 and BP-013: say no handler wraps the worker and adapters connect inside the router), packages/harness-manager/README.md (two places) and apps/docs/docs/orchestration/harness-manager.md (the sample issue key `FIX-2165` becomes `ENG-142`, the neutral key the refusal text and JSDoc now use).

- 8d4dd64: Open a PR works when the branch a run was started from is gone from the remote, the normal state of a checkout after its own pull request merged and GitHub deleted the branch (FIX-2858).

  - **workspace:** a pull-request landing asks the pinned remote whether the base branch is still there. When it is gone, the pull request goes into the remote's default branch, and the `Landed` result carries `baseGone` with the branch that was gone. `existingPullRequest` looks into the same base. The default branch is taken only when it holds the commit the run was cut at: a base merged by squash or rebase would bring its changes into the pull request again. That case, and a remote that names no default branch, are refused with a new reason, `base-gone`, before anything is pushed.
  - **harness-manager:** a landing GitHub refuses (`pull-request-failed`, `pull-request-gone`, `base-gone`) is no longer handed to the coding session to fix. The person sees the failure on the review asked again, and only the landing opens the pull request. A refused push is still handed to the coding session, as before. The landed line says when the pull request went into the default branch instead.

  Docs: none. No docs page or README documents a landing's base or its refusal reasons.

- 33c4312: `readSessionPullRequests(client, runSessionId)`, from the package root and from `./browser`, reads the pull requests a run session records, every request's, with each one's `number`, `url`, `title` and `state`, plus the `host` and `repository` that `pullRequestWait(row, records)` matches by. With it, a screen can draw a waiting task's line, _PR open · #7_, linked, without its own read of the record (FIX-2578). A session that records none reads as none. A read that fails throws the client's error.

  Docs: packages/harness-manager/README.md (the `./browser` list: `readSessionPullRequests` beside `pullRequestWait`).

- f9daf5a: A flow and its sessions can say what they are, so a flow list reads by who and what instead of by hashed ids (FIX-2875).

  - **core / engine / client:** `defineFlow({ description })` goes out on the flow list as `FlowListEntry.description`. `session.label: ({ id, state }) => string | undefined` names a session on every read of it, as `SessionSummary.label`. It sees only the state the session shows (readonly and exposed fields). A label that throws leaves that session unlabelled, and the server warns once for that flow kind.
  - **react:** `FlowNavigator` reads a session's title, then its `label`, then a shortened id (derived ids such as `dsx_…` shorten too). In every app that uses `FlowNavigator`, a collection flow with one copy whose id is the flow's kind draws one level; a single copy with a different id keeps its own line. Sessions run with no session id of their own (`ephemeral_…`) fold into one closed "One-off runs (N)" line, together with every run they started. An empty session list shows the flow's description, which is also the flow line's tooltip.
  - **devtool:** each session line has a copy button for its id.
  - **workforce:** every worker flow labels a session by its worker's name (a standard worker's `name:`, else the worker id), plus the task id for a task's session. The `agent` worker flow and service flows have descriptions; so do harness manager's `coder` and `harnesses` flows and the Claude Code kit's flow.

  Docs: apps/docs (flow definition: `description`, `session.label`; the DevTool's flow tree)

- 3c22491: `readRecordedWork` file rows now carry `applied`: how many of the run's operations on that path landed. `0` means every attempt failed, so a page can count edits without counting failed tries. `null` on rows recorded before the count was kept (FIX-2396).

  Docs: packages/harness-manager/README.md ("Reading what a run recorded, in a browser": say each file row carries `applied`, and show `applied: 1` in the example row)

- 4fdcaed: A coding run's review now carries what the user decides on: what was asked, the run's own summary, this round's commits and where the pull request is (FIX-2782).

  - **harness-manager:** the `kind: "review"` stop's data gains `goal` (the task's goal), `answer` (the run's final message), `pullRequests` (the task's recorded pull requests and the one open from its branch, each `{ number, url }`) and `round` (`{ commits, subjects }` for this round's commits when the branch already had commits before it; `null` when the round is the whole branch). The stop's prompt names the same four things. `reviewDetail` reads the new fields, plus the `files`, `fileCount`, `added` and `removed` the stop already carried, and reads each as `null` (or `[]`) on a stop recorded before them. New exported types: `ReviewPullRequest`, `ReviewFile`.
  - **shift-manager:** the Inbox review card shows the ask and the run's summary as Markdown, this round's commits apart from the branch's earlier ones, a link to each pull request, the changed files folded under their totals, and the judge's whole reason instead of three clamped lines.

  Docs: packages/harness-manager/README.md (the `reviewChanges` section: the review's data and prompt name the ask, the run's summary, this round's commits and the pull requests)

- 714e98f: A harness run that is still working is no longer stopped at a short limit on how long it has run. Coding runs and harness session turns are stopped once the harness has sent nothing for 20 minutes, and they fail with a message that names the harness, such as "No output from Claude Code for 20 mins; stopped." A cap on total run time, 4 hours by default, stops a run that loops while still sending events. (FIX-2794)

  - **Coding runs.** `harnessManager` and the harness kit take `idleTimeoutMs` (default 20 minutes). `runTimeoutMs` is now an optional cap on a run's total time, 4 hours by default; pass `0` to turn it off. Before, it was required, and the kit capped every run at 20 minutes. A run stopped at its cap fails saying so, such as "Claude Code ran for 1 hr, its cap on run time; stopped.", not with the harness's aborted error. `harnessManager` also takes `harnessLabel`, the harness's name in the stop message, which the kit fills from each harness's `label`. `codingDrainBudgetMs` takes `idleTimeoutMs` too. A shutdown waits out a cap you set; with the default cap, or with it off, `codingDrainBudgetMs` gives a run's harness 20 minutes before the run is cancelled.
  - **Session turns.** `harnessSessionFlow` takes `idleTimeoutMs` (default 20 minutes) and `harnessLabel`. `turnTimeoutMs` is now an optional cap, 4 hours by default; pass `0` to turn it off. Before, every turn was capped at 60 minutes. A turn stopped at its cap ends with the same words as a coding run's cap. A turn stopped for silence is recorded as `timedOut`, like one stopped at the cap.
  - **The harness contract.** A new optional feed, `onEvent` (type `HarnessEventHook`, helper `reportHarnessEvent` in `@flow-state-dev/core/harness`), is called on every event a run sends. `claudeCodeAgent`, `codexAgent` and `cursorAgent` call it, and `codexHarness()` and `cursorHarness()` pass it on. **If you write your own harness slot and pick feeds by name, pass `onEvent` on too.** A harness that never calls it is stopped after the idle window, however busy it is.
  - **Checkout locks.** A coding run's checkout lock is marked live on its events, so a long run keeps its lock. The stale window is sized from the idle window rather than from a run's length.

  Docs: apps/docs/docs/orchestration/harness-manager.md (`runTimeoutMs` is an optional cap, 4 hours by default, `0` for none; `idleTimeoutMs` and `harnessLabel`; the drain budget's run term), the harness kit page (the `idleTimeoutMs` key; `runTimeoutMs` 4 hours by default, `0` for none), the session flow's `turnTimeoutMs` (4 hours by default, `0` for none), apps/docs/docs/tools/codex.md and cursor.md (`onEvent` on the block's options), the harness contract reference (`onEvent`, `HarnessEventHook`, `reportHarnessEvent`).

- 89b40bc: A coding run whose branch already has a pull request open from it puts its work there, with no review asking how to land it (FIX-2781).

  - **workspace:** `WorkspaceHost.existingPullRequest(target)` answers the pull request already open from the branch `land` would land, into the base it would land on (`{ url, number, branch }`), or `null` when there is none. It rejects when git or GitHub can't be read. `existingPullRequest(host, target)` is the same check for a `LandHost`. A `pull-request` landing onto a pull request that was already open now says so with `existing: true` on its `Landed`. A pull request open from a fork's branch of the same name, or into another base, is no longer taken as the run's. A `pull-request` landing with `onlyExisting: true` pushes only to that open pull request: when none is open it is refused `pull-request-gone`, pushing nothing and opening nothing.
  - **harness-manager:** with `reviewChanges` on, a run whose branch has an open pull request that a person's accept on this task already landed on is not held for "Review the run's changes". Its branch is pushed to that pull request, the stream says "Pushed <branch> to pull request #N", and with `awaitPullRequests` the task waits on it as before. The output's `review` stays `null`, since nobody reviewed it here. If the push fails, the person is asked with the error (the coding session isn't handed it) and offered only that pull request, never a second one or a local merge. If that pull request closed before the push, nothing is pushed or opened and the person is asked with every way to land. If GitHub can't say whether one is open, the stream says so and the review is asked as usual. Any other pull request open from the branch, including one the coding session opened itself, is never pushed to unasked: the stream says so and the review is asked as usual, and accepting "Open a PR" puts the work on that pull request rather than opening a second. The run record keeps the accepted pull requests in a new `landedPullRequests` field (`null` on older records, read as none).

  Docs: packages/workspace/README.md (`existingPullRequest` beside `land` and `landWays`), packages/harness-manager/README.md (the `reviewChanges` section: a branch with an open pull request lands there unasked)

- Updated dependencies [091a1dd]
- Updated dependencies [04812f3]
- Updated dependencies [801aa5e]
- Updated dependencies [61efa05]
- Updated dependencies [ffbe992]
- Updated dependencies [ec99b11]
- Updated dependencies [4b4a7d4]
- Updated dependencies [8e111c9]
- Updated dependencies [d30f516]
- Updated dependencies [f888e69]
- Updated dependencies [2cb6326]
- Updated dependencies [2876f11]
- Updated dependencies [84b912d]
- Updated dependencies [a27cf26]
- Updated dependencies [9dde49f]
- Updated dependencies [77a6c9b]
- Updated dependencies [8b5801a]
- Updated dependencies [abed271]
- Updated dependencies [3d8d4cb]
- Updated dependencies [aa28006]
- Updated dependencies [e3ca793]
- Updated dependencies [bf4dd7b]
- Updated dependencies [7a2bb7e]
- Updated dependencies [ad80d4e]
- Updated dependencies [9d8f2be]
- Updated dependencies [0b56b1c]
- Updated dependencies [e505adf]
- Updated dependencies [98b888d]
- Updated dependencies [5b2bd16]
- Updated dependencies [9662c34]
- Updated dependencies [50b2f19]
- Updated dependencies [fe85f56]
- Updated dependencies [8dfcb2e]
- Updated dependencies [091078d]
- Updated dependencies [a06ad2d]
- Updated dependencies [ec679dd]
- Updated dependencies [9e77cd9]
- Updated dependencies [e804004]
- Updated dependencies [99e1c9d]
- Updated dependencies [4394069]
- Updated dependencies [21d31bc]
- Updated dependencies [5f1c26a]
- Updated dependencies [7ddae5c]
- Updated dependencies [5c7de6e]
- Updated dependencies [5c7de6e]
- Updated dependencies [c7ce9ff]
- Updated dependencies [8e70af6]
- Updated dependencies [95d9686]
- Updated dependencies [3930a0f]
- Updated dependencies [cd1a560]
- Updated dependencies [1600ca1]
- Updated dependencies [7e4bca5]
- Updated dependencies [f5caf94]
- Updated dependencies [6b360fa]
- Updated dependencies [3973e1f]
- Updated dependencies [a62f6d0]
- Updated dependencies [e5a9596]
- Updated dependencies [556aabe]
- Updated dependencies [556aabe]
- Updated dependencies [41dcd7e]
- Updated dependencies [2e63b30]
- Updated dependencies [e238e18]
- Updated dependencies [cc91d7a]
- Updated dependencies [3f23173]
- Updated dependencies [e9722ee]
- Updated dependencies [c049036]
- Updated dependencies [c049036]
- Updated dependencies [c049036]
- Updated dependencies [b43424c]
- Updated dependencies [182fb96]
- Updated dependencies [1a2eaf3]
- Updated dependencies [3ef3979]
- Updated dependencies [3ef3979]
- Updated dependencies [0e0df19]
- Updated dependencies [8d4dd64]
- Updated dependencies [80175df]
- Updated dependencies [b9bb900]
- Updated dependencies [fabd6a7]
- Updated dependencies [d3a6855]
- Updated dependencies [ae106d2]
- Updated dependencies [2b3b34d]
- Updated dependencies [030eb14]
- Updated dependencies [f9daf5a]
- Updated dependencies [de09b77]
- Updated dependencies [6407fbf]
- Updated dependencies [995e1a8]
- Updated dependencies [c82adfa]
- Updated dependencies [aa45e92]
- Updated dependencies [269ab76]
- Updated dependencies [8ccec52]
- Updated dependencies [92f6901]
- Updated dependencies [6b68a97]
- Updated dependencies [546603f]
- Updated dependencies [4a6643c]
- Updated dependencies [8127ab6]
- Updated dependencies [18adad9]
- Updated dependencies [246f0ba]
- Updated dependencies [4698256]
- Updated dependencies [9f8b8d3]
- Updated dependencies [0454257]
- Updated dependencies [85ca2a3]
- Updated dependencies [246f0ba]
- Updated dependencies [714e98f]
- Updated dependencies [91184e2]
- Updated dependencies [1e58902]
- Updated dependencies [81c145c]
- Updated dependencies [bb280f4]
- Updated dependencies [3e7d5f3]
- Updated dependencies [13e3970]
- Updated dependencies [c9d33ff]
- Updated dependencies [bb95ce1]
- Updated dependencies [d23352d]
- Updated dependencies [ec1fdf9]
- Updated dependencies [1970b12]
- Updated dependencies [c36ffa0]
- Updated dependencies [23bac7e]
- Updated dependencies [1f46aaf]
- Updated dependencies [89b40bc]
- Updated dependencies [b5b52b9]
- Updated dependencies [abfac77]
- Updated dependencies [1015669]
- Updated dependencies [f63ef40]
- Updated dependencies [e9722ee]
- Updated dependencies [d0e892d]
  - @flow-state-dev/core@0.6.0
  - @flow-state-dev/workforce@1.0.0
  - @flow-state-dev/client@0.6.0
  - @flow-state-dev/workspace@0.5.0
  - @flow-state-dev/orchestration@0.7.0

## 0.5.0

### Minor Changes

- 73f8352: Accepting a coding run's review can now land its work: **Open a PR** pushes the run's branch and opens a pull request, and **Merge locally** merges it into the base branch where your checkout has it (FIX-2543).

  - **harness-manager:** with `reviewChanges`, an accept can name `land: "pull-request" | "merge"` (`harnessReviewAnswerSchema`). The review's data lists the ways this host offers (`lands`). If the landing fails, the task doesn't complete: the review is asked again with the error (`landFailed: { land, message }`), so the user can retry or pick the other way, and the run's branch and commits are kept. The output gains `landed`: `{ kind: "pull-request", url, number, branch, base, remote }` or `{ kind: "merge", branch, commit, checkout, from }`, `null` unless the work landed. A pull request is written to the run session's `observed-pull-requests` record. `ReviewDetail` gains optional `lands` and `landFailed`, and `ReviewLand` is exported from the `browser` entry. A plain `{ verdict: "accepted" }` completes the task without landing anything.
  - **workspace:** `WorkspaceHost.land(target, request)`, implemented by `localWorkspaceHost` for a repository in `localRepositories`. A pull request pushes to the remote pinned at start (the base's upstream, else `origin`), never force-pushes, and returns the pull request already open for the branch instead of opening a second. A merge lands the run's commits on the base by fast-forward or a merge commit, whatever the repository's squash or no-commit settings say, never overwrites an ignored file, and never resolves a conflict. A base that names a pinned remote's branch (`origin/main`, `refs/remotes/origin/main`) targets that branch on the remote for a pull request and the local branch tracking it for a merge; a local branch named `origin/main` stays that branch. A refusal is a `WorkspaceRefusedError` whose `reason` is `land-unsupported`, `base-unknown`, `no-push-remote`, `remote-repointed`, `push-failed`, `pull-request-failed`, `base-not-checked-out`, `checkout-dirty`, `checkout-busy` (the checkout is mid-merge, rebase, cherry-pick or revert, and is left alone), `merge-conflict` (aborted, naming the files) or `merge-failed`; after a merge refusal the checkout is as it was. New exports: `LAND_TIMEOUT_MS`, `Landed`, `LandRequest`, `LandTarget`.
  - **ui registry (`review-hold`):** with `lands`, Accept is two buttons, **Open a PR** and **Merge locally**, and a review asked again with `landFailed` shows the error and **Retry**. Pass the stop's suspension id, or the hold's id, as `holdId`, so a retry that fails with the same error still shows Retry. `LandedOutcome` draws where accepted work went and what to do next.

  Docs: apps/docs/docs/orchestration/harness-manager.md, packages/harness-manager/README.md, packages/workspace/README.md, packages/ui/README.md

- bf6c622: A coding run's review card shows the project's checks the run passed or failed (FIX-2387).

  - **harness-manager:** `reviewDetail` (browser entry) also reads the review stop's `checks` into `ReviewDetail.checks`, `null` when the phase ran none; `ReviewCheck` is exported beside it. **Breaking for code that builds a `ReviewDetail` by hand:** add `checks: null`.
  - **shift-manager:** the review card in a task's thread shows "Checks n/m passed", open on a red check's output.

### Patch Changes

- a124a8e: A project's repository can be checked before any run. `localWorkspaceHost` answers `checkRepository(repository, { ignored })` without making anything: whether a run's checkout could be made there, and if not, a sentence naming the fix. The ignore rule is read from the last commit, as a run's checkout gets it, so a rule that is only in uncommitted changes is refused with "commit it". `defineProjectBlocks({ checkRepository })` uses it to refuse `createProject` and `setRepository` with `repository-unusable`, and serves a read-only `checkRepository` action a page can ask before Create. `harness-manager` exports `ASK_MARKER_IGNORED`, the rule coding runs need (FIX-2403).
- 0d895fc: A run's judge now sees what its commits changed. The judge's input gains `diff`: each file the commits changed against the run's base, with its added and removed lines (up to 200 files listed, totals over all of them), or `null` when the run has no branch or its commits couldn't be read. `goalJudge` hands it to the evaluation model, so a task that asked for a change is judged on the branch rather than on a commit subject (FIX-2577). A custom judge can read `input.diff`; one that ignores it is unaffected.
- Updated dependencies [73f8352]
- Updated dependencies [531bf32]
- Updated dependencies [a124a8e]
- Updated dependencies [05a7022]
- Updated dependencies [c67aa49]
- Updated dependencies [8d3921e]
- Updated dependencies [3646a14]
- Updated dependencies [a1386ea]
- Updated dependencies [f1e6315]
- Updated dependencies [da4a4bb]
- Updated dependencies [5f569fd]
- Updated dependencies [8788d02]
- Updated dependencies [844a4f9]
  - @flow-state-dev/workspace@0.4.0
  - @flow-state-dev/orchestration@0.6.0
  - @flow-state-dev/core@0.5.0
  - @flow-state-dev/client@0.5.0

## 0.4.0

### Minor Changes

- 151309c: Harness readiness: which coding harnesses can run on this machine, and what to do about one that can't. Core adds the neutral `HarnessReadiness` and `HarnessReadinessCheck`. Each integration ships a check: `checkClaudeCodeReadiness`, `checkCodexReadiness` and `checkCursorReadiness`, each with its sign-in remedy. `@flow-state-dev/harness-manager` adds `harnessReadiness(slots)`, which checks once and re-checks on request. It also adds `harnessReadinessAction` for a read with Re-check, `harnessReadinessCapability` for the coordinator's context, `formatHarnessReadiness` for the start log, and `refusal(harness)` for a coding flow's pre-start gate (FIX-2391).
- A coding run can be told which tracker issue it is for. A harness session takes `state.issue` at create, fixed like the model, and hands it to the workspace as `place.issue`. On a board read from the claim, a task names its issue with `harnessFeature: { issue }`, and the phase is now optional. The run's branch leads with the issue, and a run already under way keeps its recorded branch. The new `issueSpec` option on `harnessSessionFlow` and `harnessManager` opens the brief with the issue's spec from the run's checkout. It is off by default. Phases see the issue as `trackerIssue` (FIX-2388).
- 9622803: `@flow-state-dev/harness-manager` reads what a coding run changed (FIX-2384). A `reviewChanges` stop's data carries each changed file and its added and removed lines (`files`, `fileCount`, `added`, `removed`), and its prompt names them. `harnessRunChangesRead({ board, uses })` is a flow read, stored nowhere, that answers a board run's files or one file's patch from the run's own session. `harnessSessionFlow` records each turn's `base` and `head` commits and declares a `changes` read for one turn's files or patch. New exports: `harnessRunChangesRead`, `HarnessRunChangesRefused`, `harnessRunChangesInputSchema`, `harnessRunChangesOutputSchema`, `harnessTurnChangesInputSchema`, `runChangesSchema`, `runDiffSchema`, `runFilePatchSchema`, `MAX_DIFF_FILES`, `MAX_PATCH_CHARS`, and the `RunChanges`, `RunDiff`, `RunDiffFile` and `RunFilePatch` types.
- cc0ab62: Choose where a coding session starts, and remove what it left on disk (FIX-2419).

  - `@flow-state-dev/workspace`: a `baseRef` naming a pinned remote's branch (`origin/main`) in a listed repository is fetched before the cut, and refused as `remote-unreadable` when the fetch fails. `PlaceRequest.existing` checks a branch out instead of cutting one, making it from the remote's when absent (`no-such-branch` when there is none). `localWorkspaceHost` gains `list()` and `remove(target, { deleteBranch?, force? })`, the one removal path, which refuses uncommitted work (`uncommitted-work`), a place mid-provision (`place-busy`) and, unless forced, deleting a branch that holds the only copy of a commit, or removing a detached HEAD that does (`unique-commits`). `pullRequestHead` resolves a same-repository pull request to its head branch. `occupyWorktree` holds a worktree in use (`<dir>.lock`), and `remove` refuses one a run holds (`in-use`); `checkedOutBranch` reads the branch a worktree is on.
  - `@flow-state-dev/harness-manager`: harness session state gains `start` (`{ base } | { branch } | { pullRequest } | { worktreeOf }`, fixed at create like `model`) and a server-owned `workspace` record. `HarnessSessionWorkspace.provision(place, { start })` may return `{ path, branch }`; the turn-end pull-request check reads the recorded branch. A `removeWorktree` action, refused while a turn runs, calls the workspace's optional `remove`. `resolveHarnessSessionStart` maps a start to a workspace host's request. `{ worktreeOf: sessionId }` attaches a session to another session's worktree and branch: refused at create (404) when that worktree isn't there in the caller's tenant and at its turn when it isn't in the user's own list of worktrees, each turn holds the same in-use lock as the owner's, only the owner may `removeWorktree`, and an attached turn that leaves the worktree on another branch is recorded as failed. The workspace record carries `owner`.
  - `@flow-state-dev/fsdev`: `fsdev worktrees <root>` lists a workspace host's worktrees and removes one with `--remove`.

- ddf60c8: `taskSpendView` gains `costUsd`: the sum of the charges vendors reported for the task, or `null` when none did (a subscription run reports none). `requestSpendView` reads one request's spend the same way. `harnessSessionFlow` records what each turn spent on its turn record (`spend`, in `taskSpendView`'s shape, and `endedAt`), hands harnesses an `onUsage` feed that records subscription windows in the user's usage record, and carries a `harnessUsage` action that reads it, with optional `usageReaders` (FIX-2398).
- cc0ab62: A coding run now says where its work went (FIX-2386). A harness session's `state.workspace` is `{ worktree }`, the key of its worktree's row in the user's `worktrees` list, which owns the path, branch, base, commit count and state; the copies of the path, branch and owner it held before are gone, and a stored record with them reads as `{ worktree: null }` until its next turn. `HarnessSessionProvisioned` no longer takes `branch`. A task's output gains `baseCommit`, `path` and `commitsVerified`. `workPlace` reads a task's output or a worktree row and returns the branch, the count, the worktree's name and state, whose it is for an attached session, and shell-quoted `git switch`, `cd` and `git log baseCommit..branch` commands. The UI registry gains a `work-place` component that draws them.
- cb395b2: `localWorkspaceHost({ setup: { command, env? } })` runs a setup command, such as `pnpm install`, in each new repository checkout before handing it over. It runs again on later provisions until it succeeds, and it counts against `provisionTimeoutMs`. `PlaceRequest.onSetup` is called when it starts, and `WorkspacePlace.setup` reports `done`, or `failed` with the tail of the output. A failure doesn't refuse the provision. In harness-manager, `WorkspaceConfig.setup` is passed through to the host, and task-board runs show the setup on their stream. The session flow's `provision(place, request)` may return `{ path, setup }` and pass `request.onSetup` to the host, and the turn record gains `setup` (FIX-2420).
- cc0ab62: Add a shared list of worktrees (FIX-2439).

  - `@flow-state-dev/workspace`: `worktreesCollection` is a user-scoped, `llmReadable` collection with one row per worktree a host made. A row holds `name`, `path`, `branch`, `repo`, `baseCommit`, `owner`, `attached`, `state`, `commits`, `lastTurnAt` and `pullRequests`. To have the host write rows, give it the collection: `PlaceRequest.worktrees` writes `provisioning`, then `ready`; the new `host.attach` adds a session or run to `attached` (`{ kind, id, lastTurnAt }`); the new `host.recordCheckout` writes the branch and commit count together at a turn's end and returns what it read; and `RemoveOptions.worktrees` marks the row `removed`. `recordBranchPullRequests` takes `worktree: { collection, key }`. `WorkspacePlace.worktree` is the row's key.
  - `@flow-state-dev/harness-manager`: the session flow declares the collection and passes it to `HarnessSessionWorkspace`: on `provision` and `remove`, and on the new optional `attach` and `recordCheckout`. It stores the row's key as `state.workspace.worktree`, and marks `worktrees` read-only to the model's resource tools. The board manager writes a row for each run's checkout.

### Patch Changes

- 4578042: A phase's `isDone` now gets `baseCommit`: the commit the run's branch was cut at, from the run's record (`null` with no recorded base or a files-only run). A phase can compare the checkout against it to tell whether the run changed anything (FIX-2387).
- 7a200b3: `reviewDetail` reads a review stop's data (branch, commit count, commit subjects, the judge's verdict) from the browser entry `@flow-state-dev/harness-manager/browser`, as the props the ui registry's `review-hold` card takes (FIX-2380).
- 9632f7d: `harnessSessionFlow({ approveTools: true })` makes a session turn's tool call that isn't pre-allowed wait for the user as an approval stop, then resumes the same conversation on Allow, Allow for this run (for the rest of the turn), or Deny, composing the manager's approval pieces (FIX-2432).
- 1fb64c9: `harnessManager({ approveTools: true })` makes a run's tool call that isn't pre-allowed wait for a person's approval as the task's hold, then resumes the same coding session on Allow, Allow for this run, or Deny; claude-code's `onToolApproval` gains a `held` decision, and react's `useApproval` gains `approveWith`, `rejectWith` and `approveOptionsOf` (FIX-2389).
- Updated dependencies [e0daf6e]
- Updated dependencies [b9e6dd0]
- Updated dependencies [151309c]
- Updated dependencies [488b203]
- Updated dependencies [824ce87]
- Updated dependencies [8be6d45]
- Updated dependencies [29579d4]
- Updated dependencies [147d923]
- Updated dependencies [cc0ab62]
- Updated dependencies [0554e0b]
- Updated dependencies [7d92efe]
- Updated dependencies [387bee2]
- Updated dependencies [6c4a3b3]
- Updated dependencies [3aced5b]
- Updated dependencies [ddf60c8]
- Updated dependencies [cb395b2]
- Updated dependencies [cc0ab62]
  - @flow-state-dev/core@0.4.0
  - @flow-state-dev/client@0.4.0
  - @flow-state-dev/workspace@0.3.0
  - @flow-state-dev/orchestration@0.5.0

## 0.3.0

### Minor Changes

- 78312a3: A coding run's question now holds its task on the board, where the Inbox lists it, and the answer continues the same coding session on the same attempt: an answer spends no retry (FIX-2132). The run's own question, the judge's _ask_ and held work that doesn't match its record all ask this way. Answer through the board's `updateTask({ id, answers, message })`, or with a line typed in the run's session; a cancel closes the question and starts nothing.

  **Migration.** The manager's question inbox is removed: `askQuestion`, `answerQuestion`, `listQuestions`, `readQuestion`, `withdrawQuestion`, `inboxCollection`, `INBOX`, `questionTopic`, `questionFingerprint`, `parseQuestionTopic`, and the `QuestionAnnouncement` type. `harnessManager({ announce })` is refused at construction; read held tasks from the board (`openRowHolds` on its rows). `PromptRunContext.answers` is the task's answered questions, oldest first, read from its row. `run.askMarkerPath` is now `.fsdev/ask/<attempt>-<run>.md`, a new path for every run; `askMarkerPath` and `readAskMarker` take the run as a third argument. A phase that hard-codes the old `<attempt>.md` path must use the path it is handed.

- e2c190e: A running coding turn can take a message mid-turn (FIX-2254). Core declares the optional harness hook `onSteerable(steer | null, ctx)` (`HarnessSteer`, `HarnessSteerHook`): a harness whose run can take a line calls it with a `steer` that answers `"delivered"` or `"refused"`, and with `null` when the turn is over. `cursorAgent({ onSteerable })` offers Cursor's own run steering on local runs, through the `env` process too. The harness manager hands down `onSteerable` as an optional fifth feed; passed through, a message sent to the task while a step runs goes straight into that step, with no stop, extra step or new attempt. A line the run refuses is taken by the next step, as before.

  `autoResume: false` on an action (core's `ActionCore`, honoured by the engine) keeps a request on it from becoming its session's auto-resume target (`latestRequestId`), so a control sent beside a running request, such as that line, doesn't stop a reloading client from reattaching to the running one.

  Any app can steer a harness turn run in a session: `harnessSteering()` in core keeps each session's offer and builds the `steer` action (`{ taken, live }`), and the client's `sendHarnessLine` and `steerRunningTurn` send a typed line into the running turn, falling back to the next turn when it isn't taken.

- 0d55d46: A session keeps a record of the pull requests it opened (FIX-2268). Core adds the `observed-pull-requests` collection (`observedPullRequestsCollection`), one writer (`writePullRequests`), a replaceable GitHub rule (`githubPullRequestRule`, `DEFAULT_PULL_REQUEST_RULES`) and the recorder: `recordPullRequests(ctx)` for a block, and `pullRequestRecorder()` for a flow with no harness to add as a `.tap` step. A `gh pr create` command or a `create_pull_request` tool whose output holds the link is one row, written as the call settles. Each row carries the `requestId` that opened it.

  The Codex, Claude Code and Cursor blocks record by default; `recordPullRequests: false` turns it off. Workspace adds `recordBranchPullRequests`, a host-side check that asks GitHub through `gh` which pull requests a checkout's branch has. The harness manager declares the record and runs that check before its verdict and when a run fails.

  **Migration.** A Codex, Claude Code or Cursor block now declares the `observed-pull-requests` session collection by default. A test that asserts the block declares no resources must pass `recordPullRequests: false`.

- 2ffc03c: "Dispatcher" now names only the `dispatcher()` block (FIX-2245). Two other things that shared the word are renamed, with no alias.

  - A task board's rule for which ready task it claims next is a claim order. `TaskDispatcher` is `ClaimOrder`; `fifoDispatcher`, `topologicalDispatcher` and `priorityDispatcher` are `fifoClaimOrder`, `topologicalClaimOrder` and `priorityClaimOrder`; harness-manager's `runOwnerDispatcher()` is `runOwnerClaimOrder()`. The task board's option is `claimOrder` (it was `dispatcher`, which it now refuses by name), and takes the same `"fifo"`, `"topological"` and `"priority"` names.
  - What decides where a flow action runs is a runner. `FlowDispatcher` is `FlowRunner`, `InProcessDispatcher` and `InProcessDispatcherDeps` are `InProcessRunner` and `InProcessRunnerDeps`, `createInProcessDispatcher` and `isInProcessDispatcher` are `createInProcessRunner` and `isInProcessRunner`, and BullMQ's `createWorkerDispatcher` and `CreateWorkerDispatcherOptions` are `createWorkerRunner` and `CreateWorkerRunnerOptions`. The option on `createFlowState`, `createFlowApiRouter` and `createInboundTransportHost` is `runner` (it was `dispatcher`, which they now refuse by name), `WorkerAdapter.createDispatcher` is `createRunner`, and `InboundTransportHost.usesExternalDispatcher` is `usesExternalRunner`.

  The `external-dispatcher` refusal keeps its value.

- 16a8dab: See how much of Claude Code's subscription is used. Core's `HarnessUsageWindow` gains `level` (`ok`, `warning`, `reached`, or `null`) and its `usedPercent` may be `null` when a harness sends no percent; core adds `HarnessUsageHook` and `HarnessUsageReport`, the run-time twin of `HarnessSessionHook`. `claudeCodeAgent` takes `onUsage` and hands it each window a run's `rate_limit_event` reports, with the run's account; `readClaudeUsage` reads who is signed in for the usage query, and `probeClaudeAccount` takes a `signal` that stops and closes the probe, and marks a `none` it got no answer for with `unanswered: true`. `@flow-state-dev/harness-manager` feeds `onUsage` at both of its harness slots (`HarnessFeeds.onUsage`, now required, so code that builds `HarnessFeeds` itself must add it), writing into the run owner's usage record, and keeps a stored record's account and windows together across a sign-in change. Codex windows now carry `level: null`. Shift Manager's Usage view shows Claude Code's windows, saying "limit reached" or "under Claude Code's warning line" where there is no percent (FIX-2142).
- 3ec9bca: On a board read from the claim, feature work is now named only under `HARNESS_FEATURE_KEY` (`"harnessFeature"`): `input: { harnessFeature: { issue, phase } }`. The rest of a task's `input` is the filer's own, so a task whose fields include a plain `issue` (a model's word for "the problem") runs as an ordinary task instead of being refused as half a feature payload (FIX-2282). `namesHarnessFeature(input)` and `harnessFeatureOf(input)` read the key the way the manager does.

  **Migration.** A flow that files feature work on a conversation's board must move `{ issue, phase }` under `harnessFeature`; a task carrying them at the top of `input` now runs as the manager's phase with its task id standing in for the issue. Fixed boards are unchanged: their rows carry `{ issue, phase }` at the top of `input`, as before.

- 4a3b026: FIX-2157: add `goalJudge`, a ready-made judge for the manager's `judge` option. An evaluation model reads a run's answer and commits against its task's goal and answers done, not done (with why), or a question for the person.
- ac632a0: On a workspace host with a held-work store, the manager now holds a run's repository work at the end of each turn, when it stops for a person, and when the harness fails, and brings it back on another machine (FIX-1766). The run record gains `place` (`{ host, state }`) and `held` (the last hold, or why it failed); both stay `null` with holding off. A run whose held work does not match its record, or lands on a host with holding off, holds its task for its owner with a question naming what disagreed, instead of starting over. A run is not completed on work it could not hold.
- 3b3171a: A phase's `buildPrompt` now receives `run.task`: the claimed row's goal, plus its title, context, input, dependency outputs and selected prior work when present. `PromptRunContext.task` is a required field, so code that builds a `PromptRunContext` by hand (a test fixture, say) must now supply it. Prompt builders that only read `run.issue` keep working unchanged (FIX-1717).
- a965a50: `harnessManager({ reviewChanges: true })` has a user review a run's commits before its task completes. A run that would complete with commits on its branch holds the task on a review (`ask.kind: "review"`) that lists the commits and the judge's verdict. The user accepts, or asks for changes in words, which one more run on the same attempt takes as a steer in the same coding session. The answer is checked against the exported `harnessReviewAnswerSchema` (type `HarnessReviewAnswer`). The manager's output gains `review: "accepted" | "deadline" | null`; `"deadline"` means the host's `userDeadlineMs` passed with no answer, not an approval. Needs a host with durable execution: without it, a manager with `reviewChanges` on cancels the task before any harness step. Off by default (FIX-2163).
- ba74f01: `harnessManager({ workspace })` accepts a workspace host from `@flow-state-dev/workspace` as well as a fixed `{ root, sourceRepo, baseRef }`, and provisions every run through the host either way. A run keeps the repository and base it started on (recorded on its run record) when its source later changes, and a run that started with no repository stays on its kept files. Its kept files are saved at the end of each turn, when it asks a question, and when the harness fails, and a run is not completed while its last save failed. A run its workspace refuses (the source answers `refused`, or the host won't provision the remote) is cancelled on its first attempt instead of being retried, and `HarnessRunRefused` is exported. `localWorkspaceHost` gains `localRepositories`, for a repository on the machine that runs are cut from directly, with no clone and no fetch, and a place request can name a directory the checkout's repository must keep out of git, which a run with no repository also leaves out of its saved files. A provision's `provisionTimeoutMs` now covers its waits for other provisions of the same place or clone, and `save` refuses a place handle that a later provision of the same place has replaced. `run`, `GIT_TIMEOUT_MS` and `CHECKOUT_CLEANUP_TIMEOUT_MS` from `@flow-state-dev/harness-manager/checkout` are now re-exported from `@flow-state-dev/workspace` (FIX-1762).
- 350e0e3: New: `harnessSessionFlow`, a coding harness as one long-lived session a person talks to. Each turn continues the conversation the harness last confirmed, a session is created with the model it runs, a `steer` action hands a line to the running turn, and each turn is recorded in `harnessSessionStateSchema`. The host says where sessions work (`workspace`) and builds the harness block from the feeds (`agent`). Also new: `harnessStub`, a scripted harness for the slot, for checks that run no model (FIX-2320).
- 90ed00b: A coding run's checkout folder and branch now include the organization the request was admitted under, so one person's runs in two organizations on one host no longer share a checkout or a branch; `RunPrincipal` requires `orgId`, and a run already under way keeps the branch its record names (FIX-1926).
- c4150e7: A person's message on a finished task reopens it: task collections gain `reopen(id)`, the harness manager's door reopens a finished run when its board names `reopenIn`, a worker's reply in a finished task's session on a Workforce conversation board reopens that task, and Shift Manager's task composer takes a message on a finished task (FIX-1764).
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

- 9edbfa2: A worker can now end its task on the current attempt without writing the ending itself: throw `TaskEndsForGoodError` (from `@flow-state-dev/orchestration/task-board`) naming the task it holds (`taskId`), and the board's error recorder ends that row under the worker's claim, `errored` with no retry by default or `cancelled` with `{ ending: "cancelled" }`. A marker naming any other row, such as one rethrown by a board nested inside the worker, is an ordinary failure.

  Harness Manager's refused run uses it: the manager no longer fails or cancels its own row, and the board records the ending. The outcome is unchanged (`errored` on a board read from the claim, `cancelled` on the fixed board). `HarnessRunRefused` now extends `TaskEndsForGoodError`, and its constructor takes a second argument, `{ taskId, ending }` (FIX-2090).

### Patch Changes

- 859f621: A coding run stops when its task is cancelled. The manager reads the task's row every `STEER_POLL_MS` while a step runs, and aborts the harness within that second once the task is cancelled, finished, or claimed again. Before, a cancelled run kept working until the lease's next renewal or the run's deadline (FIX-2349).
- 24afa6e: A question is one kind of task hold (FIX-2317, FIX-2131, FIX-2133). The two ways to stop for the user are named for what stops, and a task's open stops live in one list.

  - **`suspendForUser`** (new) suspends the request and resumes it with the answer: `ctx.suspendForUser({ kind, prompt, deadline? })` in `core`, `suspendForUserOn`, `createSuspendForUserTool`, `SuspendForUser`, `SuspendForUserOptions`, `SuspendForUserContext`, `SuspendForUserCancelled`, and `SuspendForUserKind` / `suspendForUserKindOf` (`contracts`, re-exported by `core`). `kind` is `"approval"`, `"review"` or `"input"`.
  - **`holdTaskForUser({ question })`** holds the task until the user answers, built with `createHoldTaskForUser`. The turn ends; the next turn on the same attempt spends no retry.
  - **`Task.holds`** lists what stops the task being claimed until the user answers. There is no `kind` field on a hold: an entry is told apart by `source.kind` (`"row"` or `"suspension"`) and `ask.kind` (`question`, `confirm`, `approval`, `review`, `input`). `getTask`, `listTasks` and Inbox items list `holds`.

  `createTask({ questions })` files a task that stays `pending` until each question is answered: a plain string is a question, `{ kind: "confirm", prompt, onNo? }` asks for a yes or a no. Answer with `updateTask({ id, answers, message })`. The Inbox client's `answerOne` takes `questionId`. A deadline applies only when the host sets `userDeadlineMs`.

  **Breaking, from the last publish.** The `parked` status is gone, with `counts.parked`, `TaskCollectionRef.awaitReview` / `unpark`, `board.unparkAndDrain`, a board's `onReview`, and `@flow-state-dev/react`'s `BOARD_STATUS_COLUMNS` `parked` column. Ask for a review with `ctx.suspendForUser({ kind: "review", prompt })`. The filer's hold is unchanged: status `held`, `hold()`, `release()`. `keptOpenBy: "suspended"` means the task's own request is suspended. Stores are reset: a stored `parked` row is not read. Also removed with `parked`: `TaskTransitionOptions.refuseWhenParked`, `CheckBoardOptions.excuseParked`, the `"parked-for-review"` termination reason, the `"review_requested"` change kind, the `"parked"` write-decline reason, `unparkAndDrainInputSchema` / `UnparkAndDrainInput`, and the task-board exports `TaskBoardOnReview` and `assertParkExitSupported`. React no longer maps a legacy `awaiting_review` card status. `TaskClaimTicket.turn` is required: every claim advances the row's `turn`, and a ticket from an earlier turn of the same attempt is declined `lost-claim`.

  A row stored with `questions` still reads as `holds` (`withRetiredShapes` from `@flow-state-dev/orchestration/tasks`). Shift Manager and the DevTool read them as holds.

- 1cd9821: A harness manager runs a task whose board-minted id isn't a usable identity segment, such as a coordinator's routed task (`routed:<request>:<round>:<delegate>`): a task that names no issue runs under `taskIssueSegment(taskId)`, the id itself when it fits and an `h-` hash otherwise. A session door's `runOf` keys a row's run with the same export. A conversation-result task whose output carries an `answer` string, as a coding run's does, now lands that answer in the conversation, routed or not (FIX-2270).
- 82eea02: A running coding task now says how it's doing. The harness contract gains an optional `onActivity` hook (`HarnessActivityHook`), called with each completed assistant message and each tool call a run starts; `claudeCodeAgent`, `codexAgent` and `cursorAgent` (tool calls only) take it, and `reportHarnessActivity` / `harnessActivityOf` in `@flow-state-dev/core` map a harness's events to it. `harnessManager` hands the feed and keeps the task's `statusNote` set to the run's latest activity: the first at once, then at most one write per `PROGRESS_NOTE_MS` (30 s), fenced by the run's claim. A slot that builds its harness from named feeds must pass `onActivity` through to get notes (FIX-2290).
- 06ea781: A checkout handed back off its run's branch is no longer refused. The host moves it back onto the run's branch and keeps what the run made elsewhere: a fast-forward when the checkout's commit contains the branch, and otherwise a checkout of the branch. It reports this as `place.repo.movedBack`. A checkout with uncommitted changes on a branch that lacks the run's commits is handed back as it is and reported as `place.repo.offBranch`, because those changes are the run's to commit, stash or discard; harness-manager refuses that attempt with the message. A half-done git operation, or the branch checked out in another worktree, is refused as the typed `WorkspaceRefusedError` `checkout-moved`, naming the git command that clears it. A run that switches its own branch no longer strands its session (FIX-2211).
- 646f8d2: A harness can declare `stopsOnAbort` on the block it returns (an optional field on core's `HarnessBlock`): when its abort signal fires, the block returns only after its process has exited. `claudeCodeAgent` declares it, and now kills its agent process with `SIGKILL` if it is still running 5 seconds after the abort, then waits for it to exit. A harness manager built without `stopsOnAbort` now reads the harness's declaration, so a line typed into a running Claude Code task stops the run and the same request continues its session with the line. Set `stopsOnAbort: false` on the manager to keep the old behavior, where the line waits for the run's own end (FIX-2312).
- 809cebd: `harnessManager` can read each run's board from its claim (FIX-1866). Give it `ledgers`, a resolver typed like `taskLedgers`'s, and the task's entry hands it the claim on its input as `claim: { collectionId, partition, incarnationId }`; every read and write is still fenced against the row at that ledger and partition. Runs are kept apart by board and partition (`runBoardSegment`). On such a board a refused run ends the task `errored` instead of `cancelled`, and a question parks the task on the board itself, with the answer reaching the next attempt's prompt. A completed run's output now carries `answer`, `branch`, `commits` and `judged`, and `isDone` reads the run's `answer`. An optional `judge` (a host block and a confidence floor) reads a run on such a board after `isDone` passes; `harnessDrainBudgetMs` takes `judge: true` to reserve its time. A fixed board runs as before.

  Orchestration's `fail` takes `noRetry: true` to end a task `errored` on this failure even when it has attempts left.

- e6bd135: A feature task (one naming an `issue` and a `phase`) on a board read from the claim now runs under the id its board minted, keyed by that task id, instead of being refused for not carrying the id its payload derives (FIX-1792). A fixed board still refuses such a row.
- d10b1ba: A board id may carry a single dot between its parts (`eng.feature.work`), and the manager uses it as is for each run's checkout folder and branch, so it never shares either with `eng-feature-work` (FIX-1667). Board ids that worked before derive exactly the same folders and branches. An id a git branch can't carry, such as one ending in `.lock`, is now refused when the manager is built rather than when a row is claimed.
- 08a9b05: See how much of each coding harness's subscription is used. Core adds the neutral usage window and the on-demand reader signature (`HarnessUsageWindow`, `HarnessUsageReading`, `HarnessUsageReader`). `@flow-state-dev/codex` adds `readCodexUsage`, which asks the Codex CLI's app-server for every window's percent used and reset time with no run (local only), and exports `findCodexProgram`. `@flow-state-dev/harness-manager` adds the per-person `harness-usage/**` record and `harnessUsageAction({ readers })`, the one query that returns each window with its age and whether it has rolled over, refreshing a reader at most once a minute. Shift Manager shows it on a new Usage view (FIX-2141).
- 2348dbd: A repository listed in `localRepositories` now fetches the base's upstream and cuts a new run's branch from whichever of local and upstream is newer, refusing a base whose two copies have each moved as `base-diverged` and recording the commit cut at as `place.repo.baseCommit`, which the run record keeps and `readRunCommits` now counts a run's commits from (FIX-1927).
- 3cbab3a: `harnessTalkTurn` is the session door's talk half as its own block: it resumes a finished task's coding session with a message and returns `{ reply, taskId }`, refusing a task that is still running (FIX-2160).
- 7c9e932: A running request's items are now readable while it runs on the in-memory stores too, and a message sent to a coding run whose harness hasn't named its session yet is held until it does instead of being refused as a run that can't continue (FIX-1735). `readCommitted` (in `@flow-state-dev/core/helpers`) reads a resource's state as committed now rather than as the request first read it.
- cd180d7: Stopping a paused request now ends it `aborted` and records its gate with the new `stopped` suspension status, a turn paused on an ask cancels the asked task instead of waiting for it, and a durable host now runs the durability sweeper even without `durabilityRetention`, so a paused request past its `expiresAt` expires and an ask past its deadline times out, while pruning still waits for a retention policy (FIX-1816).
- 78178a9: A run's owner is now the bare user id, not the user record's storage key (FIX-1790).
- Updated dependencies [dc17a39]
- Updated dependencies [92b2b70]
- Updated dependencies [20aa58f]
- Updated dependencies [a5c1ce8]
- Updated dependencies [9f237f5]
- Updated dependencies [5d31955]
- Updated dependencies [bea14a0]
- Updated dependencies [71ab534]
- Updated dependencies [15f7c6b]
- Updated dependencies [5c8a130]
- Updated dependencies [24afa6e]
- Updated dependencies [f8df86f]
- Updated dependencies [82eea02]
- Updated dependencies [e2c190e]
- Updated dependencies [0d55d46]
- Updated dependencies [1abab86]
- Updated dependencies [cb364e8]
- Updated dependencies [8e67ce5]
- Updated dependencies [af6c7cd]
- Updated dependencies [dd353e2]
- Updated dependencies [c245f7c]
- Updated dependencies [0836ffa]
- Updated dependencies [ad0babd]
- Updated dependencies [10ded49]
- Updated dependencies [e00a3b0]
- Updated dependencies [3221d05]
- Updated dependencies [58ffc93]
- Updated dependencies [4cdc088]
- Updated dependencies [f97b0ed]
- Updated dependencies [397cfa7]
- Updated dependencies [70cfac9]
- Updated dependencies [53b50f0]
- Updated dependencies [06ea781]
- Updated dependencies [2ffc03c]
- Updated dependencies [646f8d2]
- Updated dependencies [16a8dab]
- Updated dependencies [456fe85]
- Updated dependencies [62133c4]
- Updated dependencies [9d02ac6]
- Updated dependencies [d5ce1e0]
- Updated dependencies [8dc242e]
- Updated dependencies [89af7db]
- Updated dependencies [7d4158f]
- Updated dependencies [5d94e61]
- Updated dependencies [5492a77]
- Updated dependencies [6819520]
- Updated dependencies [b234f0d]
- Updated dependencies [ad5df6f]
- Updated dependencies [211679a]
- Updated dependencies [dd80e01]
- Updated dependencies [2ce15c7]
- Updated dependencies [5181ddb]
- Updated dependencies [8628a54]
- Updated dependencies [3c10d9d]
- Updated dependencies [2969b30]
- Updated dependencies [3ee61e5]
- Updated dependencies [a74429a]
- Updated dependencies [04ff39d]
- Updated dependencies [e71ea1a]
- Updated dependencies [49d6397]
- Updated dependencies [a55d07f]
- Updated dependencies [7db4d13]
- Updated dependencies [f12089e]
- Updated dependencies [35bec56]
- Updated dependencies [9e3b823]
- Updated dependencies [df3de3b]
- Updated dependencies [3b40ca1]
- Updated dependencies [fe5df7d]
- Updated dependencies [17444fe]
- Updated dependencies [423a405]
- Updated dependencies [809cebd]
- Updated dependencies [ba74f01]
- Updated dependencies [08a9b05]
- Updated dependencies [c4d9743]
- Updated dependencies [90a5e64]
- Updated dependencies [7da156e]
- Updated dependencies [01b29f0]
- Updated dependencies [712dc22]
- Updated dependencies [afb512f]
- Updated dependencies [f9995b1]
- Updated dependencies [a7f1c41]
- Updated dependencies [3a6c910]
- Updated dependencies [80f6e25]
- Updated dependencies [d356f52]
- Updated dependencies [2348dbd]
- Updated dependencies [3cbab3a]
- Updated dependencies [3cbab3a]
- Updated dependencies [849f6ec]
- Updated dependencies [028af6f]
- Updated dependencies [a965a50]
- Updated dependencies [eb831f8]
- Updated dependencies [859f621]
- Updated dependencies [16455f2]
- Updated dependencies [41638f3]
- Updated dependencies [24744af]
- Updated dependencies [4a3b026]
- Updated dependencies [311a6d5]
- Updated dependencies [7d4c413]
- Updated dependencies [27b198a]
- Updated dependencies [12bf045]
- Updated dependencies [db7df1c]
- Updated dependencies [0d6278e]
- Updated dependencies [f2f8527]
- Updated dependencies [726de78]
- Updated dependencies [968faa6]
- Updated dependencies [653549d]
- Updated dependencies [d348ae7]
- Updated dependencies [315f7f3]
- Updated dependencies [f292079]
- Updated dependencies [dd2563b]
- Updated dependencies [839e915]
- Updated dependencies [f5b5457]
- Updated dependencies [02ee032]
- Updated dependencies [16bb676]
- Updated dependencies [16bb676]
- Updated dependencies [c4150e7]
- Updated dependencies [9510a03]
- Updated dependencies [adbcf0b]
- Updated dependencies [1027b98]
- Updated dependencies [1cfd80c]
- Updated dependencies [3b0161c]
- Updated dependencies [385d01e]
- Updated dependencies [d1a4cab]
- Updated dependencies [d1a4cab]
- Updated dependencies [3311cc2]
- Updated dependencies [2ab7ea2]
- Updated dependencies [7c9e932]
- Updated dependencies [60c8192]
- Updated dependencies [d2dd7f7]
- Updated dependencies [0503c38]
- Updated dependencies [8195995]
- Updated dependencies [edc3197]
- Updated dependencies [295e96a]
- Updated dependencies [97894aa]
- Updated dependencies [334c1e3]
- Updated dependencies [9ed6b29]
- Updated dependencies [b552b50]
- Updated dependencies [a021cd1]
- Updated dependencies [d994f51]
- Updated dependencies [afb512f]
- Updated dependencies [09e3705]
- Updated dependencies [eb66ddd]
- Updated dependencies [2f342f6]
- Updated dependencies [cd180d7]
- Updated dependencies [68b8957]
- Updated dependencies [e11764a]
- Updated dependencies [edb3d46]
- Updated dependencies [872a088]
- Updated dependencies [9edbfa2]
- Updated dependencies [437727e]
- Updated dependencies [9cd314d]
- Updated dependencies [2e8f640]
- Updated dependencies [9af8ce5]
- Updated dependencies [7035b4c]
- Updated dependencies [30aa133]
- Updated dependencies [912ae98]
- Updated dependencies [7052203]
- Updated dependencies [407964a]
- Updated dependencies [5708f16]
- Updated dependencies [50edfd4]
- Updated dependencies [78178a9]
- Updated dependencies [d97031f]
- Updated dependencies [49d2aca]
- Updated dependencies [3c10d9d]
- Updated dependencies [da86f88]
- Updated dependencies [96ff077]
- Updated dependencies [84cc226]
- Updated dependencies [721a811]
- Updated dependencies [98b90a6]
- Updated dependencies [57a859d]
- Updated dependencies [707b340]
- Updated dependencies [c4d14f6]
  - @flow-state-dev/orchestration@0.4.0
  - @flow-state-dev/core@0.3.0
  - @flow-state-dev/workspace@0.2.0

## 0.2.0

### Minor Changes

- 0ab8c2e: A phase's `isDone` is handed how the run said it stopped, as `CompletionRunContext.stopReport`, so a completion check can refuse to settle a row whose run ran out of budget partway (FIX-1438).

### Patch Changes

- Updated dependencies [0f812c9]
- Updated dependencies [b597600]
- Updated dependencies [8faf08e]
- Updated dependencies [6b8bfe4]
- Updated dependencies [b48158a]
- Updated dependencies [f25f03c]
- Updated dependencies [218de72]
- Updated dependencies [e4c443e]
- Updated dependencies [bff5e06]
  - @flow-state-dev/orchestration@0.3.0
  - @flow-state-dev/core@0.2.0

## 0.1.2

### Patch Changes

- b56e7d1: Every package can be imported again: 0.1.1 shipped JavaScript whose relative imports were missing the file extensions Node's ESM resolver requires, so importing any 0.1.1 package failed with `ERR_MODULE_NOT_FOUND` (FIX-1431).
- Updated dependencies [b56e7d1]
  - @flow-state-dev/core@0.1.2
  - @flow-state-dev/orchestration@0.2.1

## 0.1.1

### Patch Changes

- Updated dependencies [7c52923]
- Updated dependencies [a8e22c4]
- Updated dependencies [23bc757]
- Updated dependencies [64b323e]
- Updated dependencies [119936d]
- Updated dependencies [c25ad3e]
- Updated dependencies [8a1173a]
- Updated dependencies [23ac6de]
  - @flow-state-dev/core@0.1.1
  - @flow-state-dev/orchestration@0.2.0

## 0.1.0

### Minor Changes

- 7cf0ca3: New package: a task-board worker that turns a row into a supervised coding run —
  its own git checkout, a verdict read before the row settles, a question it can
  ask a person and be answered on, and the coding agent supplied as a slot rather
  than built in (LAB-154).

### Patch Changes

- Updated dependencies [67b4157]
- Updated dependencies [527c5ca]
- Updated dependencies [bea3a24]
- Updated dependencies [b484d86]
- Updated dependencies [4e562d0]
- Updated dependencies [afcac3d]
- Updated dependencies [0443742]
- Updated dependencies [3cbc411]
- Updated dependencies [b3e6e22]
- Updated dependencies [ce85e80]
- Updated dependencies [d7208f7]
- Updated dependencies [1b94521]
- Updated dependencies [5fa52aa]
- Updated dependencies [229da65]
- Updated dependencies [2c4b0f5]
- Updated dependencies [4054c64]
- Updated dependencies [fda9b15]
  - @flow-state-dev/core@0.1.0
  - @flow-state-dev/orchestration@0.1.0
