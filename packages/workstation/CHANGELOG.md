# @flow-state-dev/teammates

## 0.2.0

### Minor Changes

- a6bf6fe: A plugin Workstation can't start with is turned off, and everything else starts. Before, one such plugin, built against an older FSD for instance, stopped the app. Its files, settings and data are kept. The page says which plugins were turned off, and the Plugins screen says why, with **Review and turn on** to try again; installing an updated version turns it on too. A start that fails on anything else still fails, and turns nothing off. FIX-3515

  `startPlugins(from, start)` (`@flow-state-dev/app/host`) gives any app on the app kit the same: wrap the start hook's build in it, and make each plugin's kit through the `instance` it hands over.

- fa896c5: A coding task that changes no code can work in a temp folder (FIX-3506): file it with `workIn: "temp-folder"`. It gets an empty folder of its own in place of a worktree, so nothing is checked out, no setup command or check runs, and uncommitted changes don't stop it. It is told where the project is and reads it there. Claude Code and Codex are held to writing in the folder; Cursor can't be, so it is only told. The task's output names the folder in `path`. The folders are kept under `.temp` in the runs folder, and once there are more than 50 the oldest that nobody used for 30 days go, so a `taskSettled` hook copies what has to last. A run source can answer the same with `{ kind: "folder" }`.
- 2189e5d: A coding task can work on a pull request that is already open: `input: { pullRequest: 6933 }` (FIX-3444). Its run's branch starts at that pull request's latest commit, and its accepted work is pushed there, never forced and never to a second pull request. A pull request that is merged, closed or from a fork refuses the task. Hosts implement `WorkspaceHost.pullRequestStart` and read `LandTarget.pullRequest`; a manager takes `pullRequestOf`. A coding task filed before this version and not yet started is refused as `task_outdated`: file it again. Docs: `packages/harness-manager/README.md`, `packages/workspace/README.md`.
- a83d72e: A coding task says where it works and where its work goes when it is filed (FIX-2297, FIX-3109, FIX-3110). With the `harnesses` kit's `destination` set, a task's `workIn` is `"worktree"` or `"current-branch"`, and its `landOn` is `"pull-request"` or `"local-branch"`; `destination` holds the defaults. A pull request is opened when the run finishes, with nobody asked. In the current branch a run works in the repository's own checkout: one at a time, never over uncommitted changes, and stopped if the branch is switched under it. `localRepoWorkspaceHost({ live: { userId } })` allows it, for that user alone. In an app that sets `destination`, a task filed before this release and not yet started is refused as `task_outdated`: file it again. Without it, neither field is offered.

  The host's commit of a contained run's changes leaves the coding tools' own folders (`.claude/`, `.codex/`, `.cursor/`) out.

  Workstation sets both defaults under Settings → Coding: _Where a coding task works_ (`codingWorkIn`) and _When a task finishes_ (`codingLandOn`), which is hidden while tasks work in the current branch. They are a worktree and a new pull request until you change them, so a finished task opens its pull request without the review card's button.

  Docs: `packages/harness-manager/README.md` (`destination`, `workIn`, `landOn`), `packages/workspace/README.md` (`live`, `commitTurn`'s `own`), `packages/workstation/README.md` (the two settings).

- 5e7f3bf: Workstation puts merge conflicts first, and fixes them (FIX-3523). A task's pull request badge says _Merge conflicts_ ahead of failing checks and requested changes, and its panel says so too.

  When GitHub says a pull request conflicts with its base branch, the task that opened it is woken to merge that branch in, resolve the conflicts and push, as it already is for a failed check. It hears of a conflict once for each commit. A pull request whose task was cancelled or failed shows its conflicts and is left alone, and so does one from a fork.

  `@flow-state-dev/github` reports a conflict as a `check` event from GitHub named `merge conflicts`, to anyone who follows the pull request's checks. Only polling finds one: GitHub sends no webhook for it. A pull request's facts have `conflicts`.

  Docs: the Workstation page (the pull request badge, and what wakes a coding task), the GitHub page (the `check` events a poll reports)

- bd1d6dc: A connector can sign in with the browser instead of a key (FIX-3545). `defineConnector({ signIn: true, server })` is for an outside service whose MCP server takes OAuth. Its plugin's panel on the Plugins page has a _Sign in_ button that opens the service's own page, and the tools appear once the user is back. Each user signs in for themselves, teammates then work in the service as that user, and _Sign out_ forgets it. The sign-in renews by itself, is kept on the server, and is never shown to a model or a page.

  For a connector's own screens, `serverOf(ctx)` is the service's client as the user asking. `server` stays as it was for a connector with a key. An MCP server's transport also takes an `authProvider` and a `fetch`.

  Opened from another machine, Workstation needs its own web address for this: `address` in its settings, or `WORKSTATION_ADDRESS`, such as `https://team.example.com`. Another app says it with `connectors({ address })`. A sign-in comes back nowhere else. Signing in needs `@ai-sdk/mcp` 2.0.65 or later.

  Docs: the connectors part of the plugins page (`signIn`), the Workstation page (signing in and out of a connector)

- 373360c: Conversations in Workstation are quieter (FIX-3500).

  - A task, or a message between teammates, is one line: who, what, and how it stands, with an icon and a colour. The arrow opens its details in place. The words, or the open icon beside a running one, open the task.
  - A finished task is told once. Its own line turns to _done_ and opens to the result. A second, quiet line (_Researcher finished: …_) marks the moment only when something else came in between.
  - A message and its answer are one line too. It turns to _answered_ or _replied_ and opens to both, in order, and a longer back and forth stays on it. An answer that comes later, after something else, also leaves a quiet line (_Researcher replied_) where it arrived.
  - A message to the teammate on a task names the teammate, not the task's id, and opens in the popup like any other.
  - **Settings → Conversations** chooses the size (a line, a small card, the full-width card, or one by kind) and where a line says how it stands. It is kept in the browser and applies at once.
  - The working dots replace the juggling balls, and their move says what is happening: searching, reading, writing files, running a command, bringing in a teammate, or trying again after a failed step.

  Docs: `packages/workstation/README.md` (the Conversations settings).

- 70d36d9: A model turned on or added under **Enabled models** in Settings can be given to a teammate at once, with no restart (FIX-3440). A restart is still asked for when the same save changes anything else, when the settings file is edited by hand, or when the page wasn't opened from the address Workstation printed at start.

  - `appAdmin` and `opened.admin` take `live: { settings, apply }`: the app's own settings that apply as soon as they are saved through the guarded admin flow (`app-admin-guarded`, action `saveSettings`), which needs the start secret as a restart does. `apply` gets the merged settings after a save that changed only those. A save through `app-admin` still waits for a restart.
  - The workforce kit's `hire.models`, and `openWorkstation`'s `models`, take a function as well as a list, asked each time.

- 864e0c3: A plugin can name the keys it needs. Under `flowState` in its `package.json`, `keys` lists each one as `{ "name": "NOTES_API_KEY", "title": "Notes", "sentTo": "https://api.notes.example" }`. The install view and `add` say which keys a plugin asks for and where it says it sends them, before anything is turned on. Once it is on, its page under Plugins and the Settings screen both have a place to add, replace and remove the key. The key is kept in the folder's `.flow-state/.env` with the app's other keys, never in `settings.json`, and the plugin reads it from `process.env` after a restart. A name must be in capitals and end in `_KEY`, `_TOKEN` or `_SECRET`, and can't be one the host uses for itself, such as `CRON_SECRET`. The variable is always shown; the title is shown beside it, as what the plugin calls the key. (FIX-3266)
- 7d0806f: A plugin's tab, page or sheet no longer loads from nothing each time it is opened (FIX-3544). `useLive` from `@flow-state-dev/workstation/plugin-ui` keeps its last answer while the screen is closed, shows it at once when the screen is opened again, and reads anew behind it. Installed plugins that use it get this without a new file. The new `useAnswer` does the same for what a plugin reads with an action, such as a list another service holds: it shows the last answer and reads it again in the background once it is a minute old. A plugin that imports `useAnswer` needs this version of Workstation or later.

  Docs: the plugins page lists `useAnswer` beside `useLive` and `useRun`, says a screen opened again starts from its last answer, and that `answered` says when `useLive` has read it anew.

- aedd32e: A plugin's teammate that is on neither list (`userSession: none`) no longer goes unheard (FIX-3593). What waits on you with it is counted on its plugin's tab in the rail and in the browser tab's title, and _Notify me_ tells you about it. A link to it opens its plugin's page, where it did nothing. Every teammate a plugin came with has _Edit_ in the plugin's panel on the Plugins page, which is where one on no list gets its model and instructions changed.

  For plugin authors: a tab with a `waiting` view shows the larger of its own count and Workstation's, so a question the plugin also counts is not counted twice.

  Docs: the plugins page (`userSession`, `waiting`, `openTeammate`), the Workstation page (editing a plugin's teammate)

- 7bc003b: Every GitHub pull request a coding task records gets one work item, shared by every task on it (FIX-3483). It says the pull request's title, state, latest commit and checks, and what each reviewer last said. It keeps up with GitHub after every task on it is cancelled, and closes only when GitHub says merged or closed. One that is closed and then reopened opens again at its next look.

  The `github` kit now needs the `workItems()` kit from `@flow-state-dev/work-items`, and an app without it refuses to start and says so: add `workItems()` to `kits`, beside `workforce(…)` and `github(…)`. A provider you write yourself for `github({ provider })` also needs `call`, which reads GitHub for the running user, as `githubSubscriptionProvider` and `operatorGitHub` give it. `followPullRequest` opens the item after it follows the pull request for the task; when that fails, the run says so in a note and carries on.

  A page reads one with `useView(workItemView<PullRequestFacts>(), { type: "pull-request", key })`; the `PullRequestFacts` and `PullRequestReviewer` types come from the new `@flow-state-dev/github/browser`. _Approved_ means that a reviewer said so, not that GitHub would let it be merged. A pull request recorded before this upgrade gets its item when a run records or follows it again.

  Docs: `reference/harness-runs.md` (_Following a run's pull requests_: the item, and what it says), `reference/github.md` (the kit needs `workItems()`, and `call` on a provider), `reference/kits.md` (what `github` requires), `packages/github/README.md` (`workItems()` in the setup, `PullRequestFacts`), `packages/workstation/README.md` ("The host": the `workItems()` kit)

- 216d15e: A task whose run stopped partway can be stopped or tried again (FIX-3340). A board's `retry` (and the `retryTask` action) now takes an open task no run works on, beside a failed or cancelled one; a queued, held or working task is still refused. `TaskActions` takes `stuck`, which draws **Try again**. In Workstation, a task's popup keeps **Stop** in view until the task ends, and a stuck one says so and offers **Try again**.

  Docs: `apps/docs/docs/reference/ui-components.md` (`TaskActions`: `stuck`), and the reference for `retryTask`, which now also takes a stuck task.

- 8be937e: A task's screen in Workstation says how its pull request stands on GitHub (FIX-3484). The badge has the number and what needs you first: _Merged_ or _Closed_, _Checks failing_, _Changes requested_, _Draft_, _Open_. Press it for a panel with the title, the checks, what each reviewer last said, how old that is, and _Refresh_. It keeps up by itself, says the same on every task that worked on that pull request, and stays after a task is cancelled. A pull request recorded before this upgrade keeps its link to GitHub until a run records it again.

  A task that waits on its pull request now says _Waiting on PR_ where it said _PR open_. The _Pull Requests_ tab and the badges on cards still say what each task's run last saw. `@flow-state-dev/workforce/browser` exports `ageInWords`, the words a time ago is said in.

  Docs: the Workstation page (a finished task's screen: the badge and its panel; _PR open_ is now _Waiting on PR_)

- 0521a20: A coding task a teammate files for a wider place than the app's own waits for the user's yes before it starts (FIX-3462). Wider is the user's current branch, a pull request in an app that keeps work off GitHub, or an open pull request the app's own GitHub account didn't open, or that it can't tell. A No cancels the task. The default place and a local branch start as before, and so does any task the user files. This applies where the `harnesses` kit's `destination` is set, as Workstation sets it.

  A worker flow can hold its own tasks the same way: `taskInputSchema`'s `confirm` returns what the user is asked before a task that a worker's turn files starts, or `undefined`. Each task a routine files is held the same way when a worker saved the routine, and starts as before when the user or the app did. A worker's edit that would need a yes the task wasn't filed with is refused as `needs_a_yes`.

  `WorkspaceHost.openedPullRequest(repo, number)` says whether the account the host pushes as opened a pull request, and `readPullRequest` answers its `author`.

  Docs: `packages/workforce/README.md` (`confirm`), `packages/harness-manager/README.md` (what waits for a yes under `destination`), `packages/workspace/README.md` (`openedPullRequest`, `author`), `packages/workstation/README.md` (a teammate's wider task waits).

- 6aa1e8f: Codex and Cursor can be warned about malicious text they read themselves, as Claude Code is (FIX-3453). Pass the check from `utility.outsideTextCheck` as `outsideText` to `codexAgent`, `codexHarness`, `cursorAgent` or `cursorHarness`: what a command (`gh`, `curl`, `wget`) or an MCP tool brings from outside is checked, a flagged text reaches the agent with a warning beside it, and the conversation gets an `outside-text` line. Nothing checks their own web tools (Codex's web search, Cursor's web search and web fetch), and a run is told so at its start. A repository's hooks stay off, and hooks you trusted in Codex still run; a `PostToolUse` hook or `hooks.state` set in the Codex block's own `client` settings is replaced. An MCP answer that Cursor saves to a file for being long (over about 40 KB) always gets the warning, because Cursor gives the check nothing to read; so does one with an empty text. When the agent won't start the check, the run goes on and the conversation says nothing was checked. `cursorAgent` needs `env` and its sandbox off for this, and refuses it beside the `user` or `all` settings sources; write paths out in full there, since `~/` leads Cursor's own tools to another folder. Workstation turns it on for everyone. Docs: Outside text, the Codex and Cursor pages, the codex and cursor READMEs.
- 67a8925: Codex coding runs are no longer sandboxed by default: they reach what your account can, as Claude Code runs do, so they commit their own work and reach services such as Linear. Set `workstation.codexSandbox` to `true` in the folder's `.flow-state/settings.json` (or `WORKSTATION_CODEX_SANDBOX=true`, or _Sandbox Codex_ under Settings → Coding) to have them write only their checkout, its git directories and temp folders, with the network open. Turning it on applies at the next restart; turning it off in a folder also needs `flow-state init` to confirm it (FIX-3443). Docs: `packages/workstation/README.md`.
- 56bd242: Workstation runs your own Claude Code and Codex when they are newer than the ones it carries (FIX-3571), so Settings → Coding lists new models, and tasks can run on them, as soon as those apps update. It looks for `claude` and `codex` on your PATH and in `~/.local/bin`, and keeps its own copy when yours is older, is a prerelease, has another major version, or can't say its version. A version newer than ours is one we haven't tested. In an app of your own, turn it on with `claudeCodeHarness({ preferInstalled: true })` and `codexHarness({ preferInstalled: true })`; it is off by default.

  Docs: `preferInstalled` on the Claude Code and Codex harness pages; which copy runs, on the Workstation settings page (Coding: Models).

- efe16e3: ⌘K in Workstation is easier to read, can be narrowed, and sends a message (FIX-3587).

  - A teammate's name is drawn in full, beside its picture; its description gives way instead. The window is wider.
  - Teammates, Sessions and Pages each keep their own group. Tab, or a click, narrows the results to one of them and keeps what you typed. Sessions are listed latest first, with the closed ones last.
  - Pages lists plugins' pages and now Plugins and Settings too.
  - A search can name more than one thing: "writer notes" finds Writer's session Release Notes.
  - Type `>` and a message to send the lead a line from wherever you are. Enter sends it and leaves you where you were, and ⌘Enter (Ctrl+Enter) sends it and opens the conversation. If it doesn't go, the words are kept.

  Docs: `packages/workstation/README.md` (a new line on ⌘K, its Tab filter and `>`; the app lists its keys under `?`).

- 3335c1d: A plugin can bring an outside service into the app as a connector, and you choose what teammates may do with each of its tools (FIX-3509). `defineConnector`, from the new `@flow-state-dev/tools/connectors`, turns a service's MCP server into tools for the worker that picks them. A tool that only reads runs by itself, and any other asks you first, showing everything it will send. The plugin's page under Plugins lists the tools, and sets each to _Use without asking_, _Ask me first_ or _Off_, from the next call, with no restart.

  A task that waits on an approval can now be answered from its card and its sheet, with Approve or Don't. Before, both said Workstation couldn't answer this kind of wait yet.

  `getCatalog()` in `@flow-state-dev/tools/mcp` also gives each tool's `title` and whether the server says it only reads (`readOnly`).

- 631bb97: The sidebar now has two lists, each opened from the rail: _Direct Reports_, for the teammates you talk to all the time, and _Sessions_, for the ones you turn to for a piece of work. Each teammate is in the list its own `userSession` names (`ongoing` or `as-needed`), and _Hire_ and _Edit_ have a **List** field that sets it. This replaces _Team_ and _Experts_, which guessed from whether a teammate hands work on. A new hire starts under _Sessions_, and so do Researcher and Writer; the team's lead and Plugin Manager are under _Direct Reports_. Changing the list of a shipped or a plugin's teammate is an edit like any other: it saves your own copy, which _Reset_ removes (FIX-3460).

  The rail always shows, with the team's lead pinned to it. Drag its items into the order you want, or move the focused one with Alt+Shift+↑/↓; pins and the other items are ordered separately.

  For plugins: state `userSession` in each teammate's `WORKER.md`, or it goes under _Sessions_. The built-in `contributors` section is gone: `workstationSidebar().without(workstation.slots.sections, "contributors")` now names no section. A plugin's `sidebars` keys `direct-reports` and `sessions` are reserved; `team` no longer is.

  Docs: Workstation plugins page (built-in sections and the sidebar's lists; `userSession` in a plugin's teammate) and the Workstation page (Direct Reports and Sessions, List in Hire and Edit, ordering the rail).

- 0f62cc3: Choose the model each coding agent runs (FIX-3520). Settings → Coding → Models has a default for Claude Code, Codex and Cursor, and one each for simple and for complex tasks, picked from the models that agent lists on your machine; the settings file holds them as `workstation.codingModels`. A teammate files a task as `complexity: "simple"` or `"complex"` when it clearly is one. A model the task names still wins, a choice left out runs the default, a chosen model its agent no longer lists gives way to your default and then to the agent's own, and a follow-up keeps its session's model. In an app of your own, set `harnesses({ models: { codex: { default, simple, complex } } })`, and read what each harness offers with `useView(harnessModelsViewRef())`. What a coding task takes changed, so one filed before the update that hasn't started is refused by name: file it again.
- a7b9384: Right-click a teammate in the left sidebar, in the list or pinned to the rail, and pick _Edit_ to open its form without leaving the conversation you are in. The header over a conversation now opens only when you click it, not when the pointer rests on it, so its Pin button stays where it is (FIX-3445).
- 195771b: Workstation removes the worktrees of finished coding tasks by itself (FIX-3505). Each time a coding task ends, it takes back that user's worktrees whose tasks and follow-ups all ended at least a day ago, whose branch merged or has no commit of its own, and which hold nothing uncommitted. Files git ignores go with it only when they are output something makes again (`node_modules`, `dist`, `.next` and the like); a worktree holding any other ignored file, a design mockup say, is kept. Unmerged work and anything it can't tell is kept. The branch and the coding agent's conversation stay, so a retry, a follow-up or a message makes the worktree again in the same place and goes on, and a removed run's changes still open.

  Another app turns it on with the `harnesses` kit's `removeWorktrees: { afterMs }`; without it, every worktree is kept, as before. `removeMergedWorktrees` takes `finished` (whether whoever a worktree was made for is done with it), `takeUnchanged` and `removal`, and a host's `remove` takes `confirm`, asked under its locks just before anything is removed, and `keepHarnessState`. `readRunCommits` takes `head`, a ref to read instead of the checkout's.

  Docs: `packages/harness-manager/README.md` (`removeWorktrees`), `packages/workspace/README.md` (`removeMergedWorktrees`, `remove`), `packages/workstation/README.md` (finished worktrees).

- 8fecf1a: GitHub is a package of its own, `@flow-state-dev/github`. An app that uses GitHub installs it and lists `github({ provider, … })` beside `workforce(…)` and `workItems()`; an app that doesn't gets no GitHub code. What an app has stored, its webhook address and its environment variables stay as they were. FIX-3482

  `workforce({ github })` is refused, and the message names the package. To upgrade, move that object to `github(…)` in `kits`, add `workItems()` from `@flow-state-dev/work-items` beside it, and import these from `@flow-state-dev/github` instead of `@flow-state-dev/workforce`, under the same names: `normalizeGitHubEvent`, `GitHubEventInput`, `GitHubNormalizeOptions`, `githubSubscriptionProvider`, `GitHubSubscriptionProvider`, `GitHubSubscriptionProviderOptions`, `checkGitHubToken`, `operatorGitHub`, `operatorGitHubToken`, `readOperatorGitHubToken`, `GhRunner`, `OperatorGitHub`, `OperatorGitHubOptions`, `OperatorGitHubTokenRead`, `ReviewReplies`, `ReviewReplyDraft`, `ReviewReplyOutcome`, `ReviewReplyPullRequest`, `ReviewReplyTask`, `githubServiceFlow`, `GitHubServiceFlowOptions`, `followPullRequest`, `FollowPullRequestOptions`, `githubTrustedReviewers`, `githubTrustedReviewersScreen`, `GitHubTrustedReviewers`, `GitHubTrustedReviewersOptions`, `GitHubTrustedReviewersScreenOptions`, `GITHUB_REVIEWERS_DOC`, `githubLoginsListed`, `githubReviewersDocument`. `GitHubConfig` is new: what `github(…)` takes. The types a provider for any other service is written with stay in `@flow-state-dev/workforce`: `SubscriptionProvider`, `SubscriptionPollCursor`, `SubscriptionPollResult`, `SubscriptionScreens` and `CustomScreen`.

  The Pull Request workstream is gone, with `pullRequestWorkstream`, `pullRequestWorkstreamKit`, `workstreamMessages`, `PullRequestWorkstreamOptions`, `followPullRequest`'s `workstream` option and Workstation's `pullRequestReview` option. Both options are refused by name. A coding task still hears the reviews, comments and checks on the pull request it opened.

  Docs: new page `reference/github.md` (the GitHub part of `reference/workforce.md` moves to it); `reference/workforce.md`, `reference/webhooks.md`, `reference/kits.md`, `reference/harness-runs.md`, `reference/environment.md`, `reference/glossary.md`, `catalog/index.md`, `catalog/workforce/routines.md`, `build/webhooks/github-reviews.md` and `build/workstreams.md` (the page goes, with its sidebar entry, its links, the glossary's Workstreams table and `STILL_LINKED` in `apps/docs/scripts/api-reference/packages.mjs`; its Workgroups part moves to `catalog/workforce/messaging.md`) under `apps/docs/docs`; `packages/github/README.md`, `packages/workforce/README.md`, `packages/workstation/README.md`, `packages/workstreams/README.md` (the kit isn't published).

- 97d5158: In every conversation in Workstation, an `@` now offers teammates and the things your plugins hold, such as notes (FIX-3580). Pick one, and its text goes to the teammate with your message, and the message keeps a link that opens it. ⌘K finds the same things by name. A plugin offers its items with the new `mentions` slot: a title, the page that opens one, and two views, one to find them and one to read one. Those views need a flow that holds only resources marked `userVisible`; otherwise Workstation turns the plugin off at its start and says why. `UseInConversation` from `@flow-state-dev/workstation/plugin-ui` puts _Use in a conversation_ on an item's own page.

  A message's file can carry a `source` (`FileSource`: `page`, `item`, `title`) that says which of an app's own items it was made from. The DevTool marks a session's resources that aren't `userVisible` as internal.

  Docs: apps/docs/docs/catalog/starters/teammates-plugins.md lists the `mentions` slot and `UseInConversation`, with one example of the two views in a flow of their own.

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

- 4cda6f5: Text from outside can be checked for attempts to misuse the agent that reads it (FIX-3452). Build one check with `utility.outsideTextCheck({ model: "typesafe-ai/jev" })` and pass it as `outsideText` to `operatorGitHub`, `fetch`, `search`, `crawl`, `createBashTool`, `createMcpManager`, `claudeCodeAgent` or `claudeCodeHarness`. A flagged text still arrives, with a warning beside it, and the conversation gets an `outside-text` line naming its source, author and score. When no model can answer, the text arrives marked as not checked. Without the option nothing is checked and nothing is said. Workstation turns it on for everyone. It is a warning, not a limit on what an agent may do: files in a checkout, output a command saved to a file, a command Claude Code leaves in the background or watches, and provider-run web search are not checked. Docs: new page `build/outside-text`, after Human in the loop; the fetch, search, crawl, bash and MCP tool pages; the Claude Code page; the core, tools and workforce READMEs.
- 830d930: Every model in Settings is picked from a list instead of typed (FIX-3430). _Enabled models_ shows the models Workstation ships, each on until you turn it off, and _Add_ takes one the list doesn't have. The team's model, the models by type of work, the backup models, and _Hire_ and _Edit teammate_ all offer that list, each model with the account its calls go to.

  A folder saves only its changes, in `modelsOff` and `modelsAdded`. To write the list yourself, set `models`, or `WORKSTATION_MODELS`: it takes the shipped list's place, and turning models on and off in Settings still works on top of it. A folder with neither now offers every shipped model, where it offered the team's model alone.

- f0d0b4d: A plugin's `Chat` hands `onSend` the files as the user picked them, as a third argument beside the files the message carries (FIX-3575). A plugin that keeps the pictures it is sent, or passes them on at full size, can read them there before the message goes. `files={false}` leaves files out of a chat that takes none, and what is pointed at in the message box keeps Workstation's quiet color on a plugin's page. The chat also says the teammate is at work while it thinks on after a tool.

  Docs: the plugins page's example of a chat says what `originals` and `files` are for.

- 2694471: Plugin Manager can add a plugin that already exists, from its git address, and turn an installed one on. Ask it, and it puts a card in the conversation: _Show the change_ fetches the plugin or reads its files and lists them, and _Approve and restart_ adds it or turns it on by the hash shown. Nothing is fetched or changed before you press. A git plugin is added to the current folder, and only where the Plugins screen offers a git address too: a server on your own machine that serves you alone. A `.fsd-plugin` file is still added on the Plugins screen. `@flow-state-dev/app/host` exports `admittedRemote`, which judges a plugin's git address, and `usePluginChanges().stage` now resolves with the staged plugin's source. (FIX-3471)

  Docs: `packages/workstation/README.md` (what Plugin Manager can do, and the card's two presses), `packages/app/README.md` (`admittedRemote`, what `stage` resolves with).

- 58ee232: An app that runs from a checkout can offer the plugins in that checkout and keep installed ones up to date (FIX-3551). `opened.updatePlugins(folder)` puts the new versions in before the start loads any plugin, and `opened.admin({ pluginUpdates })` lists, installs and updates them on the page (`useDiscoveredPlugins`, each listed plugin's `standing`, and `setUpdates` and an `{ offered, scope }` source on `usePluginChanges`). Workstation does both: its Plugins page gains a _Discover_ tab, and a plugin installed from there is updated at the next start after a `git pull`, unless its new version asks for a key, a library change, another plugin or the project's files, it was changed on that machine, or its automatic updates are off.

  A plugin that a start turned off is now recorded under `pluginRecords` in `trust.json`; the earlier `broken` list isn't read, so such a plugin shows as off without the reason until the next start that fails on it.

  Docs: apps/docs/docs/reference/plugins.md, packages/workstation's starter page (catalog/starters/teammates.md)

- 745d1ff: A plugin can say what kind it is, with `category` under `flowState` in its package.json: `connectors`, `productivity`, `creative`, `development` or `diagnostics` (FIX-3508). The Plugins page groups plugins by it, Connectors first, and a plugin that names none goes last under Other. Another value is refused. A plugin that names a category doesn't load on an older version, which refuses the key.
- 3422f34: Plugins can put Workstation's own conversation in their screens (FIX-3575). `Chat` from `@flow-state-dev/workstation/plugin-ui` draws a conversation with a teammate with the lines, working dots, approvals, pictures and message box the user knows from the rest of Workstation. With `people` it holds several speakers: an `@` offers them, and `ChatSpeaker` draws what each says under their face and name. Each line says when it was sent where a minute or more passed since the one before, and any other once it is pointed at; `ChatTime` puts that in a plugin's own card. `Split` puts a plugin's content and a chat about it side by side, and shows one at a time where the window is narrow. A plugin that imports any of them needs this version of Workstation or later.

  Docs: the plugins page lists `Chat`, `ChatSpeaker`, `ChatFace`, `ChatTime`, `Split`, `SplitToggle` and `useSplit`, with one example of a page with a chat beside it.

- dbe28bf: Plugins no longer each carry a copy of the same buttons, notes and reads (FIX-3467). Workstation's page supplies `@flow-state-dev/workstation/plugin-ui` to every plugin's screen: the parts it draws with (`Screen`, `Button`, `Icon`, `Welcome`, `Loading`, `Problem`, `SampleNote`, `FullWindow`, `Announce`), its live reads and actions (`useLive`, `useRun`, `useTeam`, `messageTeammate`), and the types of what each slot hands a screen. A fix to one of them reaches every installed plugin without packing it again. A plugin that imports it needs this version of Workstation or later; on an older one its screens show an error in their place, and the rest of the app works. Plugin Builder writes new plugins with it.

  Docs: the plugins page's part on UI fills lists the library, its parts and the `wsp-` class rule.

- 933c200: Settings → Coding has _Keys for coding runs_ (FIX-3529): the names of the server's variables every coding run is handed, such as `LINEAR_API_KEY`, saved as `workstation.pass`. Below it, each name the server started with shows as set on the server or not. Names only: no key's value is shown or saved. None are handed unless you name them, a key for direct model calls is refused by name, and `WORKSTATION_PASS` pins the field as other variables pin theirs. Like the setup and checks, a saved change applies once `flow-state init` confirms it and the server restarts.

  Docs: Workstation settings page (Coding: _Keys for coding runs_).

- cf8632d: Settings shows each key under the one job it does (FIX-3430). _Direct API_ holds the keys model calls use, as a list in the order accounts are tried: drag one, use its arrows, or choose _Never ask_. _Harnesses_ holds Claude Code, Codex and Cursor, each with its own key or the sign-in it runs on. GitHub is under _Other services_.

  **If coding ran on `ANTHROPIC_API_KEY`, act once:** sign in with `claude` on the machine, or add a Claude Code key under _Harnesses_ (`CLAUDE_CODE_API_KEY`). `WORKSTATION_PASS` and the `pass` setting refuse a direct key by name, and `FSD_CLAUDE_CODE_AUTH` is gone.

  With `compose.yaml`, a key you don't set where Docker runs can now be added in Settings. It showed as set and couldn't be changed. If you copied the file, copy it again.

  Docs: Workstation settings page (Direct API, Harnesses and Other services in place of Keys and When an account runs out); Workstation deploy page (`CLAUDE_CODE_API_KEY` in the environment).

- c43b22d: Install several plugins before one restart. _Install plugin_ takes more than one `.fsd-plugin` file at a time, and what you pick waits with your other plugin changes, so you can add more or take one out first. Each plugin's files, libraries and keys are shown, one _Approve and restart_ installs them all, and a file that can't be read is named while the others stay. In `@flow-state-dev/app/react`, `usePluginChanges().stagedInstall` takes the file or git address to stage, and a batch passed to `approve` can hold several of those installs. (FIX-3522)

  Docs: `packages/workstation/README.md` (installing several plugins at once), `apps/docs/docs/reference/plugins.md` (`stagedInstall(from)`).

- 45a5539: You can keep several sessions with one teammate (FIX-3168). Each teammate under _Sessions_ lists its sessions, _Main_ first, and the **+** beside its name starts one. A session has its own history. A small model names it by its topic, such as "Trip Planning", once a line you write says one; a name you give stands. Pin the sessions you go back to, several of one teammate's if you like: _Pin_ over the conversation or in the list puts one on the rail with its initials. The composer names the session you are writing in, and its menu switches, starts, renames and closes. A closed session leaves the list and nothing in it is deleted: it stays under _Closed_, ⌘K finds it, and writing in it brings it back. _Main_ can't be renamed or closed. A direct report stays one conversation.

  What waits on you is marked on the session it is in and on its teammate, whether or not that session is open, and a closed session that waits on you comes back to the list until you answer. A link to a task opens the session that filed it, and the address names the open session, so a reload returns to it. A teammate's memory is shared by all its sessions.

  Docs: the Workstation page (Sessions: start, name, pin, close and find one; Small helper jobs names them; what a direct report does; the composer's session menu; ⌘K).

- 3ae1058: Workstation asks your own key first, then OpenRouter, then Vercel, and moves to the next one for the same model when an account is out of budget; Settings holds the order and the backup models, and a reply says when another account answered (FIX-3430). Helper calls run on a small model from the first account in that order. Workforce's `hire` checks take the app's `routeOrder`.
- 55ef53d: Give a teammate a picture of its own: _Upload a picture_ under _Look_, when you hire or edit it. A plugin's teammates now show the plugin's logo (`flowState.icon`) in place of a bot face, with nothing for the plugin to add; pick a face or a picture for one of them in _Edit_, and _plugin logo_ to go back. A worker file can say `avatar: bot` to keep its bot face. A plugin whose teammates run on a flow of its own lists `avatar` in the flow's settings and `showSettings`, with `icon` and `color`, to have _Edit_ offer the look. `@flow-state-dev/app/host` exports `pluginIcons`, each enabled plugin's icon by plugin name (FIX-3485).
- 853c6bc: Only the _Enabled models_ in Settings run (FIX-3430). One that is off, or was never added, is refused by name wherever it is asked for: by a teammate, a plugin or as a backup. A type of work whose model is off runs on the team's model, which is always on. If you write the list yourself in `models` or `WORKSTATION_MODELS`, only those run, with what Settings turned on and off. Each model can also name the account to try first, saved in `routeFirst`; the rest of the order follows.

  The list now holds 21 models. Names are written `maker/model`, with no account in front. A teammate saved with a model that isn't enabled can't answer until you turn that model on or pick another. A teammate saved with an `openrouter:…` or `vercel:…` model now runs on the team's model until you pick one in _Edit teammate_.

  Docs: Workstation settings page (_Enabled models_: on and off, adding, try first, `models`); Workstation environment reference (`WORKSTATION_MODELS`).

- 1f57d63: Settings in Workstation says beside each key how many tokens you used of it in the last 30 days (FIX-3430). Each call counts to the provider and key that served it, a failed call that reported tokens included, and so do calls no teammate made: a helper's, or a plugin's. A replaced key starts a count of its own. Only the last four characters of a key are stored. Tokens used before this version are shown as not placed on a key.

  Workforce's `workerUsage` view now answers `accounts` beside `workers`: tokens per provider and key, and per harness. `readWorkerUsage` returns `{ workers, accounts }`, not the workers' list alone. With the workforce kit installed, the flows of every kit in the app count what they use; a flow you pass in the app's own `flows` is counted only when its session holds the hook, as before.

  A model result and a stream's last chunk carry `account`, the provider and key ending that served them. A kit's installation can hold `everyFlow`, a change made to each flow the app's kits install. The admin kit's keys view gives each set key's `ending`.

  Docs: Workstation settings page (tokens beside each key); workforce usage guide (`accounts`, `readWorkerUsage`'s new shape); kits guide (`everyFlow`); models guide (`account` on a result).

- 88fc6ec: The Teammates app is now **Workstation**: the package is `@flow-state-dev/workstation` and its command is `flow-state` (FIX-3450). `flow-state init`, `start`, `serve` and the rest do what the old command did, and `flow-state` alone opens the app. "Teammates" is still the word for the agents on your team.

  A setup made under the old name keeps working. The next `flow-state start` renames its settings section and its data folder to `workstation` and asks you to confirm nothing again; `~/Teammates` is still opened while you have no `~/Workstation`. Through 0.x a `TEAMMATES_*` variable is read as the `WORKSTATION_*` one, with a line at start naming it, and a plugin that fills `teammates.*` slots still loads. New plugins fill `workstation.*`.

  - `createAppCli` takes `command`, the word a person types when it isn't the app's name, and `former`, the name an app had before; `openAppFolder` takes `former` too. `init`, `start` and `openAppFolder` rename what the old name left in the folder and in `~/.flow-state/`.

  Docs: Workstation starter page, its plugins page and its deploy page (each now named for Teammates: package, command, variables, slot names, folder), the starters list and Run a starter; the app kit reference (`command`, `former`); redirects from the three old page addresses.

### Patch Changes

- 3786ce5: Workstation's chat opens a busy worker's conversation on its newest lines (FIX-3517). Records that draw nothing, such as a task board's, no longer fill the page, so _Load earlier_ adds lines each time. The item types a session read takes (`itemTypes`, `item_types`) can name one `dataType` as `data:<dataType>`, and react's `conversationItemTypes(renderers)` gives the types a conversation can draw, for `useSessionFeed`. Docs: `packages/react/README.md`.
- da6920a: A coding run's pull request now stacks on the open pull request its work builds on, and says what it did (FIX-3541).

  - **Stacked pull requests.** A run's branch may hold an open pull request's head commit that its base lacks, or a tip of that pull request's branch the run fetched before it moved on. Then the pull request opens into that pull request's branch, into whatever base that one asks for, and the nearest one wins when several are stacked. Its description adds "Stacked on #N: merge it after #N." When GitHub can't be asked which pull requests are open, it opens into the base, and its description says so.
  - **Landing again.** A later landing pushes to the run's own stacked pull request (`LandTarget.ownPullRequests`) in preference to one into the base, even after the pull request below has closed. Just before opening one, a pull request already open from the run's branch, into any base, is used instead of opening a second.
  - **Titles.** An accepted run's pull request is titled by the `Title:` line the run opens its last message with, else its one commit's subject, else the task's title, else the goal's first line. A title that has to be shortened is cut at a word and ends with `…`.
  - **The task's issue.** The issue a task names (its checked `issue`) is kept at the end of the title, as `(ENG-142)`, when the title doesn't already name it, so a cut never drops it. The description refers to it as `Refs ENG-142` (`Refs #12` for a bare number), which links it without closing it. An issue the goal only mentions is never named.
  - **The repository's format.** When the run's checkout has a pull request template (`pull_request_template.md` in `.github/`, the root or `docs/`), the run's report goes under the template's headings: what changed under a summary heading, the task under a why heading, its checks under a testing heading, and the issue under an issues heading. A section nothing answers keeps the template's text, and a checklist stays unticked. With no template, the report goes under plain headings. With no report, the description is the task as asked, as before. A template is never read through a link.
  - **What a run is told.** A worktree run is told its commits are pushed for it: to the task's pull request while it is open, otherwise into a new one. Its report must say that, never that nothing is pushed. The note that wakes it with news on its pull request no longer tells it to push.
  - **`pullRequestNumberOfKey(key)`** (`@flow-state-dev/core/harness`) reads the number back from a `pullRequestKey`, or `null` when the key ends in no positive whole number.
  - **Workstation:** `WORKSTATION_GITHUB_REVIEWERS` stops the start, naming `GITHUB_REVIEWERS`. Nothing reads that name, so a reviewer listed only there was never heard on a coding run's pull request.

- 1ccc610: A connector checks a call against the tool's input schema before it asks you to approve it (FIX-3563). A call the service would refuse goes back to the teammate to correct, and you are asked only about one that fits. An approval you answered now shows its first line as formatted text, and names a connector's tool in words, such as _Linear: Update issue_.
- 226bb84: Workstation's chat shows a new reply from its first words (FIX-3512). While you're at the end, what fits in view moves nothing, and the view glides down only as far as a longer reply needs. A reply too tall for the view rests with its top in view, and _Jump to latest_ takes you to the rest. `useJumpToLatest`'s `follow` works this way now instead of staying at the end, and returns `line(key)`: spread it on each line of the feed, so it knows where one starts. Docs: `packages/react/README.md`.
- f3f22c5: A plugin's setting that runs on this machine, saved in the folder, now applies once you confirm it with `flow-state init` (FIX-3490). Before, `init` didn't ask about it and the plugin kept its default. `init` now shows each such value and asks, and `doctor` says when one is waiting. A value that changes later is asked about again, and so is one that changes while `init` waits for your answer; that holds for the app's own settings too. An app that starts plugins itself reads their settings with the trust `resolveTrust` gives for `pluginTrustedKits`.
- 203d94e: A reply's `<details>` and `<summary>` draw as a section you open, in Workstation's chat and in the UI registry's `message-response` (FIX-3552). What is inside is Markdown, whether or not the tags have blank lines around them, and a section you opened stays open while the reply streams. `MarkdownText` still shows every other HTML tag as text. `message-response` now installs a second file, `message-details`. Docs: `packages/ui/README.md`.
- ccead79: Pointing at a reply in Workstation shows its toolbar above the reply's top right corner, as icons with their words in a tip, so it no longer covers what comes next or runs off the bottom. A plugin's `workstation.replyButtons` fill takes an `icon`, from the same names as a page's; without one the button shows its title's first letter (FIX-3548).
- 54ece8e: Opening a coding task whose run used a sub-agent no longer makes its dialog flicker, or redraws the whole of Workstation (FIX-3475). A `container` item that names no `component` now draws nothing. Before, with renderers registered for named containers, drawing one threw. With none registered, it showed as JSON.
- ee0f09a: A worker whose own model was turned off, or that no key reaches, now answers on its flow's default model instead of failing (FIX-3495). This happens when the app's resolver orders routes, which an `allow` list needs. The worker's saved setting stays as it is. In Workstation, the line under the reply names the model that was passed over and says where to change it: turn it on in Settings under _Enabled models_, or pick another model in _Edit teammate_.

  A worker with the `hire` tool is told, on each turn, which models a hire can name now: the ones the app lists that a key or gateway reaches. A refused hire offers those, not the whole list. Workstation's lead teammate names a model on a hire only when the user asks for one.

  `NOT_ALLOWED`, the reason a call for a model the app doesn't allow is passed over with, is exported from `@flow-state-dev/core/helpers`.

- 6314ccd: A task's status note now lasts only while a run is on it, and the coding board says when work a task filed is running (FIX-3422).

  - **`statusNote` is cleared when a task stops running.** A row that ends, is parked, is requeued for a retry, or has its lapsed lease reclaimed keeps no `statusNote`, so a reader (`listTasks`, `getTask`, a board view) never shows a stopped run's last line as current. The note is unchanged while the row is `running`.
  - **The coding board view's rows gain `filedWork`.** A row parked on work it filed (a `children` hold) carries `{ leaseUntil, statusNote }` for the run holding the latest lease among that work, at any depth, or `null` when none does (the work is only queued or held). Other rows carry `null`. It is optional, so a client reading an older server guards with `== null`. Tell whether it still runs by the board's rule, `leaseLapsed`, at your own `now`.

  - **Workstation: Running and Idle say what is actually working.** A task is under _Running_ while its own run, or a run on work it filed at any depth, holds a live lease; filed work that is only queued or held doesn't count. Every other open task is _Idle_, and an idle card shows only what it waits on ("Waiting on PR #6606", "Queued", "Waiting on work it filed"), with no clock, no activity note and no _Long-running_. A task stored under the older statuses reads as what they meant: `completed` is done, `errored` failed, and `in_progress` with nothing running is idle. The conversation's task card and the status line follow the same rule.

  Docs: the coding board view's row reference gains `filedWork`; the task status note is described as a running row's.

- b0f9d59: Turning a model off in Settings no longer stops work (FIX-3430). A type of work set to a model that is off runs on the team's model, where its calls failed. The team also keeps answering when you pick a new team model and turn the old one off before you restart.
- 8f97866: Accepting, stopping or retrying a task no longer pushes the whole Workstation screen up, out of the window (FIX-3518).
- 68ed3c1: A teammate's unread badge counts what it has for you to read in its main session since you last looked: finished replies, and turns that failed (FIX-3572). It counted every step, approval and filed task, so two replies could show as 23, and loading more of an old conversation could raise it with nothing new. Picking a teammate that has a badge now opens its main session, which clears it, even when another of its sessions was the one last open. Every badge starts from zero once after the update.

  Docs: Workstation sidebar (what the unread badge counts, and what picking a teammate opens).

- d0bb753: Settings → Coding lists each coding agent's current models again (FIX-3570). Claude Code and Codex list only the models their installed version knows, so both move up: `@flow-state-dev/claude-code` now needs `@anthropic-ai/claude-agent-sdk` `>=0.3.358 <0.4.0`, and `@flow-state-dev/codex` needs `@openai/codex-sdk` exactly `0.180.0`. An app that installs either itself must update it, or the block refuses to start and says which version to install. Cursor's whole list now shows: a list over 64 KB was cut short and lost, which left only Composer 2.5. A Codex run that takes several turns reports the tokens of all of them, not of the last alone. A Codex run still refuses a request to leave its sandbox unless the host sets `thread.approvalPolicy`: Codex 0.180 stopped refusing by itself, so the block now asks for it. The first choice in each menu reads "Its own default (Opus 5.6)", so it no longer looks like a second copy of that model.

  Docs: the two version numbers in `packages/codex/README.md`, `apps/docs/docs/catalog/harnesses/codex.md` and `apps/docs/docs/reference/harness-runs.md`.

- 445f911: `flow-state doctor` checks each coding agent with the keys `workstation.pass` (or `WORKSTATION_PASS`) names, as `flow-state start` runs them (FIX-3400). Claude Code reached through a gateway, with `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_BASE_URL` set where Workstation starts and named there, now reads as ready instead of having no credential. The **Team name** setting now says where the name shows: on the sign-in page.
- 0b284da: Settings under Accounts has a _Web search_ section with a key for each search provider Researcher can use (Parallel, Tavily, Exa, Perplexity, Serper, Brave Search), so a provider can be set without editing `.flow-state/.env`. `flow-state doctor` has a _Web search_ row that says when no search key is set and where it goes. A `.env.local` is read by `fsdev`, not by Workstation (FIX-3503).
- 3b92c7a: `doctor` checks what is ready with the keys saved in the folder's `.flow-state/.env`, as `start` runs with them (FIX-3400). A key saved on the Settings page used to read as missing: `flow-state doctor` said there was no `GITHUB_TOKEN` or `CURSOR_API_KEY`, and to set them in Settings, when they were already there. A folder you have not trusted still has its keys left unread.
- ede486d: Hiring or editing a worker takes a listed Anthropic model with its version spelled either way (`5-6` or `5.6`), as model calls already do (FIX-3430). Other makers' ids, and ids that name a gateway, match only as listed.
- cdd7af5: The button beside a preferred coder that can't run now opens what to do about it, and reads **How to fix**. It read **Sign in →** and only moved the focus to the list below. FIX-3430

  Docs: none

- 1cc5e5a: The _Jump to latest_ button stays at the bottom of a conversation (FIX-3575). After a message was sent, it could stand in the middle of the lines, raised by the space `useJumpToLatest` keeps under that message. The scrolling element now carries that space as `--feed-space`, which the registry's `ConversationScrollButton` reads.
- e46a8a3: Settings → Coding → _Keys for coding runs_ shows each saved name as set on the server or not with coding off too (FIX-3532), and says no coding run is handed them while coding is off. It showed no state then. Names only, never a value.

  Docs: Workstation settings page (Coding: _Keys for coding runs_ with coding off).

- af3bba6: With Workstation open in two browser tabs, each tab keeps what the other remembered (FIX-3400). A tab used to save only its own marks, so after a reload the conversations you had read in the other tab counted as unread again, and the failed tasks you had cleared there came back. A sidebar section's button now tells a screen reader which content it opens, instead of naming itself.
- 6fe9aa3: A run of MCP tool calls reads as one short line in a conversation (FIX-3558). The line names the server, _Used Linear 4 times_, not each tool's wire name, so calls to different tools of one server count together. When two turns work at once in one conversation, each keeps one line of steps instead of starting a new one every time they alternate.
- 7d8628e: A plugin's tab in a teammate's right panel can have an icon: a `panelTabs` fill takes `icon`, one of the names a page's tab takes, and without one the tab is still its title's first letter (FIX-3434). `volume` is a new name on that list, for sound. An older Workstation refuses a plugin that names a panel tab icon and won't start with it installed, so update Workstation first.

  Docs: Workstation plugins page (Slots table: `icon?` for `panelTabs`; Panel tabs: name an icon, and the letter only without one).

- 0e6a3a8: Plugin Builder puts a new plugin's teammates in a team of the plugin's own, with its `TEAM.md`, so their ids are `<team>.<id>` (FIX-3429). Before, every plugin's teammates joined the built-in team as `teammates.<id>`, and two plugins with a teammate of the same name stopped Workstation from starting. A plugin made to extend another plugin's team, or made for a team you already have, still adds its teammates to that team. Plugins already written keep working as they are.
- 9460366: Plugin Builder no longer writes plugins that this version refuses (FIX-3425). Its instructions showed a version range that ended before 0.8.0, so a plugin it wrote from them could be turned away with "runs on flow-state-dev >=0.7.0 <0.8.0, and this is 0.8.0". To fix a plugin or draft that already has that range, set `peerDependencies["@flow-state-dev/core"]` in its `package.json` to `>=0.0.0`.
- d1145cb: Plugin Builder names what a plugin stores after the plugin, such as `my-plugin/notes`. Before, its example stored under a bare `notes`, and two plugins that both did so shared one record. A plugin you already use keeps its names: changing one makes it start empty. FIX-3584
- 037e50b: Plugins have their own screen in Workstation, opened from the rail beside Settings (`?screen=plugins`) (FIX-3265). Each plugin shows its version, what it adds (rail tabs, pages, teammates), whether it is on, who needs it, and a plugin that won't load is marked with its reason. A switch, Remove or turn-on waits in one bar until _Review and restart_. Picking a plugin opens a panel with its own settings, the plugins it needs and the enable it is held to. _Install plugin_ opens a dialog where a pack or git address is shown in the same approval as the changes waiting, with its full hash, the plugins it pulls in, its libraries and its install-script switches, and one Approve makes them all. Settings is split into sections (Team, Models, Accounts, Coding, Developer), shown one at a time and named in the address (`&section=`), with one bar that counts unsaved changes and saves them together. The desktop's Plugins menu and a dropped pack open the new screen; `plugins=open` is gone.

  The app kit's plugin list (`ListedPlugin`) now carries each plugin's `version`, `description`, `needs` (the plugins it depends on) and `enabled` (its tree hash and source), and `usePluginChanges` adds `exportPlugin`.

- c339072: A plugin's own model call can run on the model the team uses (FIX-3418). In Workstation, a flow's `model: "intent/chat"` is the model chosen in Settings, or by `WORKSTATION_MODEL`, and `"intent/utility"` is the small model for helper calls. Settings can now choose the model for helper calls and for `"intent/plan"`, `"intent/synthesize"`, `"intent/code"` and `"intent/reason"`; one left empty uses the team's model. Before, both failed with "No model is configured", and so did a teammate reading another teammate's conversation. A Google key now reaches Google's models directly. When no key reaches a model, the error names the key that is not set.
- 1349c61: A task's popup and its review link a pull request only when it is on github.com, as the panel already does; any other pull request, GitHub Enterprise's included, is named there as plain text (FIX-3400). Two pull requests with the same number in different repositories each link to their own page in the popup, instead of sharing one link.
- 289ce82: A pull request that merged or closed while its close never reached its run session no longer reads open for good (FIX-3442). The `harnesses` flow has a `refreshPullRequests` action: it reads every pull request the caller's run sessions still record as open again from GitHub, and writes each one's state back to its own session's record. `refreshPullRequests(client)` from `@flow-state-dev/harness-manager/browser` sends it in a run of its own, and resolves `null` while another of the caller's passes is running.

  Workstation sends it once as the page starts, and the _Pull requests_ tab has a _Refresh_ button that sends it again. The lists update by themselves as the records change.

- a31e9ce: Shift Manager and the Claude Code-style starter are gone; Workstation is the app a Workforce team is worked through (FIX-3457). `@flow-state-dev/shift-manager` gets no further releases, and the versions already published keep working against the packages they were released with. `labs/claude-code-style` is no longer in the repository; a fork made from it keeps its own copy.

  - `deriveSuspensions` leaves `@flow-state-dev/react/internal`, which only Shift Manager read it from. `useSuspensions` is unchanged.
  - Unchanged, and now named in their READMEs because no app here shows them: `projectSourceMixin` (with `ProjectSourceMixinOptions`), which gives a worker read-only tools over its session's project; `CreateProjectOutput` and `createProjectOutputSchema`, what the projects flow's `createProject` action answers; and `listedRepository`, which maps a repository address to the local path a workspace host lists.

  Docs: remove the Shift Manager and Claude Code-style starter pages, with redirects to the Workstation starter page; take both out of the starters list, Run a starter, the glossary (its Shift Manager section, its layer figure and the Shift Coordinator entry) and the pages that link them (Projects, Error reporter, Messaging, the Workforce and CLI references, the catalog index), and the generated API reference entry; `packages/projects/README.md` and `packages/workspace/README.md` name the exports above.

- f609093: Workstation's right panel shows the Routines tab only on a teammate that can save routines of its own (FIX-3557). Each entry of `roster()` says so as `managesRoutines`: true when the worker's flow carries the routines mixin, which gives every worker on it the routine tools.
- 81abf70: With no password set, another account on your computer can no longer change the settings or keys of an app that `start` or the desktop app runs (FIX-3246). **Breaking:** if your app has its own page, give its `FlowProvider` `fetcher={withStartSecret()}` from `@flow-state-dev/app/react`, or its saves answer 401; a script sends the text of `.flow-state/data/<app>/start-secret` as the `x-fsd-start-secret` header. Open the app from the address `start` opens or prints: a page opened from an old bookmark shows the settings but can't save them.

  Docs: build/app-from-a-folder.md

- 77f3802: On Settings and Plugins, the notices about a waiting restart, a restart that failed and the last failed start are each in a box of their own, with _Restart now_ and _Dismiss_ drawn as buttons (FIX-3527). They were plain text run together.
- 5c436b1: The line at the bottom of a working task's dialog no longer flickers. A long command used to fade out and back about once a second, and the timer jumped from side to side as the words changed; now a narrow shimmer passes over the words and the timer stays at the right edge (FIX-3441).

  Docs: none; the line says the same things as before.

- 1d7042d: With `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `GOOGLE_GENERATIVE_AI_API_KEY` set, a Workstation model written `anthropic/…`, `openai/…` or `google/…` runs on that key (FIX-3427). Installed with pnpm, or started with `pnpm flow-state start` in a checkout, it could run through the Vercel AI Gateway or OpenRouter instead, on that account's budget, while Settings said it was on your key. Anthropic models can be written with either spelling, `claude-sonnet-5.6` or `claude-sonnet-5-6`.
- Workstation can show the DevTool (FIX-3449). Turn on _Show the DevTool_ under Settings, Developer (`workstation.devtool`, or `WORKSTATION_DEVTOOL`), and restart: it has a tab of its own on the left, and `openPage("devtool", sessionId)` opens it on one session. Off by default. Its Resources and Suspensions views read everything the server holds, so they work only on a loopback server with no sign-in and no proxy.

  An app's `start` hook can read `opened.local`, true on such a server. `fsdev dev --watch` serves another `.html` page at an app's root, as built pages do. `DevToolPanel` takes `defaultTheme`, the theme it opens in until the viewer picks one, and opens with a narrower detail column where the page is too narrow for the full one.

- 28eefef: Settings has a Sidebar section, where tasks in the sidebar on the right can be set to Compact. A compact task shows its title, its time, its pull requests and one icon for the work it is doing, such as thinking, running a command or editing. Its status, model and tokens show when you point at it or focus it. The choice is kept in your browser (FIX-3560).
- 60cce13: When the lead says a task needs you, its card now comes into that reply with the buttons that answer it: Accept on a coding task's review, Approve, Let it start, or a reply box. (FIX-3574)
- 92e412c: A task that waits on you in one of a teammate's other sessions, such as a group chat it works in, now shows its card at the end of that teammate's main conversation, and the sidebar counts it. (FIX-3576)
- ad2ea49: Workstation's chat view follows new content while you're at the end, and stays where it is once you scroll up (FIX-3470). It's also more compact: steps are one quiet line that stays folded until you open it, your own lines are a neutral bubble with their time on hover, and reports and results are smaller. A small stack of ticks at the top left has one tick for each line you sent. Point at it for the list, and pick one to go there. `useJumpToLatest` takes `follow` (off by default, so other feeds still never move) and returns `show(key)`, which scrolls to an entry. Docs: `packages/react/README.md`, `packages/ui/README.md` (its `toolRunOpen` helper is gone).
- Updated dependencies [7c8dbc3]
- Updated dependencies [a6bf6fe]
- Updated dependencies [3786ce5]
- Updated dependencies [da6920a]
- Updated dependencies [fa896c5]
- Updated dependencies [2189e5d]
- Updated dependencies [a83d72e]
- Updated dependencies [5e7f3bf]
- Updated dependencies [bd1d6dc]
- Updated dependencies [1ccc610]
- Updated dependencies [de92161]
- Updated dependencies [1d2772e]
- Updated dependencies [383b010]
- Updated dependencies [7c4df4c]
- Updated dependencies [f6c8a58]
- Updated dependencies [71c47a9]
- Updated dependencies [b382be6]
- Updated dependencies [5d98eea]
- Updated dependencies [70d36d9]
- Updated dependencies [864e0c3]
- Updated dependencies [f3f22c5]
- Updated dependencies [aa6d125]
- Updated dependencies [4a09c9a]
- Updated dependencies [7bc003b]
- Updated dependencies [eec6b94]
- Updated dependencies [6f10f68]
- Updated dependencies [d526240]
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
- Updated dependencies [f18e0de]
- Updated dependencies [14d24a2]
- Updated dependencies [74af4a9]
- Updated dependencies [b63f512]
- Updated dependencies [36f1eb1]
- Updated dependencies [6aa1e8f]
- Updated dependencies [4cda6f5]
- Updated dependencies [d0bb753]
- Updated dependencies [56bd242]
- Updated dependencies [3335c1d]
- Updated dependencies [6d7af91]
- Updated dependencies [d724a93]
- Updated dependencies [3b92c7a]
- Updated dependencies [1119589]
- Updated dependencies [0f62cc3]
- Updated dependencies [c57fced]
- Updated dependencies [7481281]
- Updated dependencies [e3a18b6]
- Updated dependencies [7f92d7c]
- Updated dependencies [18e1868]
- Updated dependencies [195771b]
- Updated dependencies [af9dcfb]
- Updated dependencies [54f0930]
- Updated dependencies [8fecf1a]
- Updated dependencies [d526240]
- Updated dependencies [cf8632d]
- Updated dependencies [ede486d]
- Updated dependencies [d8a14f3]
- Updated dependencies [acafb82]
- Updated dependencies [51fadb2]
- Updated dependencies [97d5158]
- Updated dependencies [4714f6a]
- Updated dependencies [354c6ec]
- Updated dependencies [e2af370]
- Updated dependencies [b9a53d7]
- Updated dependencies [c2f69fb]
- Updated dependencies [6f6579d]
- Updated dependencies [6fceca2]
- Updated dependencies [7c58d74]
- Updated dependencies [4cda6f5]
- Updated dependencies
- Updated dependencies [bdf5ff0]
- Updated dependencies [2694471]
- Updated dependencies [58ee232]
- Updated dependencies [037e50b]
- Updated dependencies [745d1ff]
- Updated dependencies [c339072]
- Updated dependencies [31b8225]
- Updated dependencies [ddaf170]
- Updated dependencies [289ce82]
- Updated dependencies [a31e9ce]
- Updated dependencies [6d89606]
- Updated dependencies [2e1b3ec]
- Updated dependencies [f609093]
- Updated dependencies [2d5b711]
- Updated dependencies [81abf70]
- Updated dependencies [f18e0de]
- Updated dependencies [c43b22d]
- Updated dependencies [3ae1058]
- Updated dependencies [55ef53d]
- Updated dependencies
- Updated dependencies [ed7e95c]
- Updated dependencies [3efc5a5]
- Updated dependencies [1f57d63]
- Updated dependencies [a006454]
- Updated dependencies [244d8f9]
- Updated dependencies [18b47f7]
- Updated dependencies [88fc6ec]
  - @flow-state-dev/app@0.2.0
  - @flow-state-dev/engine@0.9.0
  - @flow-state-dev/client@0.8.0
  - @flow-state-dev/core@0.9.0
  - @flow-state-dev/workspace@0.8.0
  - @flow-state-dev/harness-manager@0.9.0
  - @flow-state-dev/github@0.1.0
  - @flow-state-dev/tools@0.6.0
  - @flow-state-dev/projects@0.2.0
  - @flow-state-dev/orchestration@0.10.0
  - @flow-state-dev/workforce@0.7.0
  - @flow-state-dev/work-items@0.1.0
  - @flow-state-dev/claude-code@0.7.0
  - @flow-state-dev/codex@0.6.0
  - @flow-state-dev/cursor@0.6.0
  - @flow-state-dev/store-sqlite@0.7.0
  - @flow-state-dev/memory@0.5.0
  - @flow-state-dev/node@0.5.1

## 0.1.0

### Minor Changes

- 75a4ba9: A plugin can add its own card to a teammate's conversation (FIX-3333).

  - **Teammates installs the app kit's `itemRenderers` kit.** A plugin `requires` `{ kitName: "item-renderers", slots: { renderers: "item-renderers.renderers" } }` and fills `item-renderers.renderers` keyed `data:<dataType>` with `{ entry }`, a component under its `ui/`. Its tool writes the item with `ctx.emit.data("<plugin>:<card>", value)`; the component gets `{ item }`, the value at `item.value`, and draws where the turn wrote it: in the conversation and in a message's popup.
  - **Teammates keeps its own lines.** A fill on a key Teammates draws (`message`, an approval, a task card) has no effect; a plugin adds cards only for its own data types. Two plugins filling one key are refused at start, naming both.
  - **No page build:** the card draws after the restart that adds the plugin. Until its fill loads, the item is not a line; a fill that fails to load draws nothing and logs its error.

  Docs: the plugins guide gains a card in the conversation (the slot, its key, `{ item }`, and how a tool writes the item).

- ff7969e: _Hire a teammate_ and _Edit teammate_ have **Can hand coding to**, with a tick for each coder on your team (FIX-3295). Tick one for Researcher or a new hire and it can start coding tasks from its next turn; untick one for a teammate that has it and it can't any more, in open conversations too. Nothing changes until you change a tick, and _Reset_ puts the ticks back as the team's files have them.

  - **A `workerSettings` slot** on the `teammates` kit: a plugin adds its own part to both forms, and the form's one Save writes what it stages (`TeammatesWorkerSettingsProps`).
  - **The ticks are the `coder` kit's**, on by default. An app without coding leaves it out with `openTeammates({ coder: coder().without(teammates.slots.workerSettings, "coder") })`.

  Docs: the Teammates page (Can hand coding to) and the Teammates plugin page (the slot).

- f18e4cd: A Claude Code run can opt in to the operator's own Claude Code settings (FIX-3346).

  - **`userSettings` on `claudeCodeHarness`.** When true, a run also loads the operator's `~/.claude`: their `CLAUDE.md`, skills, agents, plugins, MCP servers and `settings.json`, as the `claude` CLI does, beside the folder's own settings. Hooks in those settings still don't run. Off by default, so a run behaves the same whoever operates the machine.
  - **Teammates: `teammates.claudeUserSettings` / `TEAMMATES_CLAUDE_USER_SETTINGS`.** It turns `userSettings` on for Teammates' Claude Code coder. Only a trusted folder can set it. Settings → Coding offers it as a checkbox, _Load my own Claude Code settings_. Off by default.

  Docs: docs/catalog/harnesses/claude-code.md, docs/catalog/starters/teammates.md, and packages/claude-code/README.md.

- 95895e4: Teammates' Claude Code coder runs like Claude Code in the terminal: high effort, the keys the operator names, and a feed line that says what the run loaded (FIX-3322).

  - **`effort` on `claudeCodeHarness` and `claudeCodeAgent`.** How hard a run thinks (`low`, `medium`, `high`, `xhigh`, `max`). On the harness it is the default: a model selection's own effort wins (`{ id, params: { effort: "max" } }`). Unset, Claude Code's own default applies, so other hosts see no change.
  - **Effort variants in Claude Code's model list.** `listClaudeCodeModels` lists each model's effort levels, as the SDK reports them, as `variants` (`{ params: { effort } }`). A coding task can name an effort the model offers. A model that reports no levels has no variants, so a task that names an effort for it is refused and runs the default model.
  - **`claude-code-loaded`, one line per run.** `claudeCodeAgent` writes one keyed `data` item of type `CLAUDE_CODE_LOADED`: the model and skills the run reported, the `CLAUDE.md` files it loaded, and its effort (marked as asked until the run's first tool reports it). Read it with `readClaudeCodeLoaded`, which returns a `ClaudeCodeLoaded`, exported from the package root and from the new `@flow-state-dev/claude-code/browser` entry, which is safe to bundle for a browser.
  - **`parseHarnessPass` in `@flow-state-dev/core/harness`.** It reads a list of variable names from a host setting (a comma list or an array) and returns the names and the entries that are not variable names. A host can then refuse the bad entries by its own setting's name.
  - **Teammates: `teammates.pass` / `TEAMMATES_PASS`.** These name the server's keys that every coding run gets (Claude Code, Codex and Cursor), such as `LINEAR_API_KEY`. Only a trusted folder can set it. A name that is not a variable name is refused at start. A key that is not named reaches no coder. Codex runs `contained`, so it can read a named key but cannot reach a service other than GitHub.
  - **Teammates: Claude Code runs at high effort** unless the task's model names another effort. A task's feed shows the run's `claude-code-loaded` line at the top, and a skill step reads `Used skill <name>`.

  Docs: docs/catalog/harnesses/claude-code.md, docs/catalog/starters/teammates.md, and packages/claude-code/README.md.

- 8c9c68e: A folder no longer needs git, or a git repository, to start (FIX-3258).

  - **`gitRepository: true` never refuses for want of git.** With no git on the machine and no `.git` at or above the folder, `init` makes the app folder and no repository, and `start` goes on. A `git` that only opens an installer (exits non-zero on `git --version`) counts as none. With no git that runs and a `.git` at or above the folder, `init` and `start` refuse and write nothing, naming that `.git`, how to install git, and that removing the `.git` also works. With git, nothing changes: `init` still makes the folder a repository, and the home-repository and other-owner refusals stay.
  - **`@flow-state-dev/app/host` exports `dotGitHolder(folder)`**, the folder at or above `folder` that holds a `.git` (read from the disk, git is asked nothing), and **`folderRepository(folder)`**, `gitRepository`'s check: `{ gitRuns: false }`, or `{ gitRuns: true, top }`.
  - **`createAppCli` takes `notices(workingRoot)`**: lines about the folder that `init` prints once done and `start` adds to its banner. **`readiness` is now called with the folder `doctor` opened.**
  - **Teammates starts with coding off** when git isn't installed or no repository holds the folder, and says why and what to do after `init` and in the start banner, such as `Coding is off: git isn't installed. Install it (on a Mac: xcode-select --install) and restart.` `doctor`'s git row is now a **Coding** row with the same answer.
  - **A new Teammates setting, `coding`** (default `true`; `TEAMMATES_CODING` pins it; only a trusted folder sets it), turns coding off on purpose.

  Docs: the Teammates install and settings pages gain _Coding is optional_ (what needs git, the `coding` setting and `TEAMMATES_CODING`); the Teammates README's settings table gains `coding`; the app kit's CLI reference gains `notices`, the `readiness` argument, `dotGitHolder`, `folderRepository` and `gitRepository`'s no-git behaviour.

- ba85a12: Every pull request a coding task opens can be reviewed to its merge by one workstream (FIX-3315).

  - **`pullRequestWorkstream({ review, github })`** (workforce) is a workstream of three milestones: `reviewed` (your `review` act reviews the current head), `checksGreen` (the head's required checks, as a whole, each a check run or a commit status) and `merged`. A push goes back to `reviewed`, three rounds at most; then the user picks one more round or stop, with a note. A close unmerged ends it. Its judges read GitHub as the user; an event only says when to look again.
  - **`followPullRequest({ workstream })`** opens it, by key, in the session that recorded the pull request, for a run that works a task, with its own follow of reviews, checks, pushes and the close from any sender. The task's own follow is unchanged. The workstream steers the task only at the cap and with the user's answer. A failed or cancelled task's workstream ends not done.
  - **`workstreamMessages(installation)`** is the workstreams kit's `onMessageReceived` for a Workforce app; `githubTrustedReviewers().follow(github, { workstream })` passes it through.
  - **`pullRequestWorkstreamKit({ review, github, installation })`** is the workstream with the workstreams kit that serves it, for a host: install `kit` after the workforce kit and pass `workstream` to the follow.
  - **GitHub events:** a pushed pull request is a `push` event, from the webhook's `synchronize` and from the poll (once per head).
  - **Workstreams:** a verdict may move to `"end"` (ended, not done); a milestone's `answers` lists what the user may answer; `onQuestion` and `onAnswer` are told each question and answer; `end` while the user is asked takes the question out of the Inbox.
  - **Teammates:** `pullRequestReview` on the host turns the workstream on.

  Docs: apps/docs/docs/build/workstreams.md (a section, "Reviewing every pull request"); packages/workforce/README.md (the Pull Request workstream's exports)

- a89ab6f: The package has a `flow-state` command (FIX-3257). Run with nothing after it, `flow-state` opens the app, as `teammates start` does. With a command (`init`, `doctor`, `serve`, `hash-password`, `--version`), it runs that command as `teammates` does. Before anything loads, it checks the Node version: an older Node than 24 is refused with one line naming the version found, instead of failing later inside the SQLite module, and a newer one gets a warning that only Node 24 is tested. The `teammates` command keeps working as it did.
- 0aacbe8: With coding off, Teammates offers no coding (FIX-3258).

  - **Nothing that codes is loaded or offered.** No coders on the team, no Claude Code, Codex or Cursor package loaded, no worktree cut, no repository or agent readiness check, at `start` and in `doctor` alike: `doctor` lists only the Coding and GitHub rows then. The harness kit is installed with no workspace, so task cards still read their board.
  - **The read tools stay.** In a repository with `coding: false`, `globProjectSource`, `readProjectSource` and `grepProjectSource` read it as before. With no repository they answer, as a refused result, that this install has no working folder, with the reason and what to do.
  - **A folder worker with `flow: coder` is refused at start while coding is off**, naming its file, the reason, and the `coding` setting.
  - **Every teammate's context says coding is off**, with the reason and the remedy, so the team files no coding task and says why.
  - **The screen**: the composer says `Coding is off: <reason>. <remedy>`; the context strip shows the folder as `none · coding off` when there is none, with the reason in its tooltip. The `lab-context` view's `folder` is `null` with no repository, and it gains `coding`: `{ on: true }` or `{ on: false, reason, remedy }`.

  Docs: the Teammates _Coding is optional_ section gains what coding off withholds and keeps (the read tools), and the folder `flow: coder` refusal.

- c9064a2: Teammates runs from the folder it works in, on the app kit's `.flow-state/` layout (FIX-3169). This replaces the `teammates.json` / `.env.local` / `.teammates/` app folder the pending Teammates changesets describe.

  - **One folder.** `teammates init` in a repository makes it a Teammates folder; `teammates start` with no folder opens this one when it holds `.flow-state/settings.json`, else `~/Teammates`. Settings live in `.flow-state/settings.json` under `teammates` (committed); the store and coding runs in `.flow-state/data/teammates/` (ignored). The team works in the repository holding the folder: there is no `workdir` setting any more, and no `port` setting (`--port`, default 4400).
  - **Trust.** `setup`, `checks`, `harness` and `user` from a folder are used only once the folder is trusted with `teammates init` (or `init --trust`); a cloned repository's commands never run before that, and `doctor` says the folder is untrusted.
  - **Keys** typed on the Settings screen are saved to the folder's key file, `.flow-state/.env`, which every app opened on that folder shares. Keys are per install: `~/.flow-state/.env` is not read for them, and a key left there is named at start.
  - **Old layout refused.** `init`, `start` and `doctor` refuse a folder holding `teammates.json`, `.teammates/` or `kits/<name>/kit.json` by name, and read, move or delete nothing. Move what you keep into `.flow-state/`.
  - **Variables.** `TEAMMATES_WORKDIR`, `TEAMMATES_APP` and `TEAMMATES_PORT` are gone. The other `TEAMMATES_*` variables still pin their setting, read only from where Teammates was started, never from a `.env` file.
  - **Server installs.** `teammates init` makes a folder that isn't in a repository into one; a folder inside a repository works in it (a monorepo package), unless that repository's top is your home directory or above it, which `init` and `start` refuse. Command refusals now print on stdout, as the kit's other commands do; `teammates -v` is gone (use `--version`). The Docker image keeps its folder at `/data/app` (a git repository) and sets `HOME=/data/home`, so trust survives a new container (keys saved on the Settings screen live in the folder, in the volume); `install.sh` makes `/var/lib/teammates/app` the same way. A volume or folder on the old layout stops with the refusal.
  - `@flow-state-dev/app`: `start` refuses a folder on the old layout by name (with no folder named, the current one) instead of opening the default folder past it. `createAppCli({ pages })` names the app's pages as `fsdev dev --app` does, when they aren't the package's root. `createAppCli({ pageMeta })` adds `<meta>` names to every page `start` serves. With `gitRepository`, `init` refuses a folder in a git repository whose top is `$HOME` or above it (a home directory under git), naming that repository and `git init <folder>`, before it writes anything; `workingRepositoryTop` is that check for an app's `start` hook. `repositoryTop`, `workingRepositoryTop` and `openAppFolder` are exported from `./host`, and the admin flow's names and the keys route's address from `./react`.
  - `@flow-state-dev/fsdev`: `executeDevCommand` and its `DevCommandOptions` and `DevServer` types are no longer exported; Teammates was their last user. Run `fsdev dev`, or serve through the app kit's `runAppHost`.

  Docs: `catalog/starters/teammates.md` and the package README move to the folder layout, the trust step and the key file.

- 14e7850: Teammates installs from npm as the `teammates` command, and runs from a folder of your own (FIX-3152).

  - **`npx @flow-state-dev/teammates init my-team`** makes an app folder: `teammates.json` (the settings), `.env.local` (model keys, readable by you only), and a `.gitignore` that keeps keys and data out of git. At a terminal, it asks for a model key and a working folder; `--yes` takes the defaults. A folder that already holds an app, or other files, is refused.
  - **`teammates start`** serves the team at `http://localhost:4400` and opens the browser. Data lives in the folder's `.teammates/`. With no working folder set, the team works in a git workspace of its own there. Ctrl+C stops it.
  - **`teammates doctor`** lists what the folder needs and has: Node 24, git, the settings, each model and how this machine reaches it, the working folder, each coding agent's sign-in, and a GitHub token. Each line that isn't ready says what to do.
  - **Settings**: `name`, `model`, `models`, `harness`, `workdir`, `setup`, `checks`, `runTimeoutMs`, `user` and `port`. A `TEAMMATES_<SETTING>` variable overrides each one (`TEAMMATES_CHECKS` splits on `;`, `TEAMMATES_MODELS` on `,`). An unknown key, or a bad value, is refused at start, naming the key or the variable.
  - The package ships the Claude Code and Codex SDKs and the OpenAI and Anthropic model providers, so every coding agent and both providers work from one install. Node 24 or later.

- 9c27ccc: Teammates lists only the workers you talk to (FIX-3349). Plugin Builder, which takes its work from Plugin Manager, leaves the list, and so does any worker of yours whose `WORKER.md` says `userSession: none`. A link to one opens your first teammate instead.

  Docs: the Teammates starter page.

- 27191fb: **Ask a teammate to "have Codex do this" and Codex does it** (FIX-3351). Teammates has one coder per coding agent, Claude Code, Codex and Cursor, in place of one Coder, and _Code with_ is gone.

  - **Preferred coder**, in _Edit teammate_ and _Hire a teammate_, is who gets a coding task when you name nobody. With none set, the only coder ready gets it; with several ready, you are asked.
  - **Each teammate's header counts the coders it can use**, not every agent on the machine, and marks the preferred one. _Re-run on_ files the task for the other coder.
  - **Gone, and refused by name at start:** the `harness` setting and `TEAMMATES_HARNESS`, and `harness` on `openTeammates`. Set a _Preferred coder_ instead. A saved teammate that lists `teammates.coder` is told the new ids: `teammates.claude-code`, `teammates.codex`, `teammates.cursor`.

  Docs: the Teammates starter page and README, the environment reference.

- 5c1669d: A plugin can add a tab to every teammate's right panel: the `teammates` kit's new `panelTabs` slot, keyed, each fill `{ title, order?, worker?, entry }`; with `worker`, the tab shows on that teammate's panel only. Plugin tabs follow _Tasks_, _Pull requests_ and _Routines_ on the panel's rail, by `order` and then install order, with the title's first letter as the icon and no count. The fill is drawn with `TeammatesPanelTabProps`: `{ workerId, sessionId, openSheet, SheetItem }`, the open teammate, its conversation, `openSheet(key, item?)`, which opens a sheet of the `sheets` slot, and `SheetItem`, the card the Tasks tab draws for a task: given `sheet` and `item`, it opens that sheet on that item beside the panel, marked as the open one, and a second click closes it. A sheet opened on an item gets it as `item` (`TeammatesSheetProps`). The open tab is remembered per teammate, a plugin's included. A fill keyed `tasks`, `pull-requests` or `routines` isn't drawn (FIX-3319).
- 71ca438: Plugin Manager and Plugin Builder join the built-in team: ask Teammates for a change to itself (a teammate with a tool, a hook, a sidebar or a sidebar section) and the team's lead hands it to Plugin Manager, which plans it with you and has Plugin Builder build it in the background while the conversation stays free (FIX-3161, the worker half).

  - **It writes a draft, never a live plugin.** Plugin Builder writes a plugin's files under `.flow-state/data/.plugin-drafts/<name>/`, outside `plugins/` and git, and Plugin Manager puts a card in the conversation holding the draft's name and scope. Neither stages, shows and applies nothing: _Show the change_ and Apply on the card are the operator's.
  - **You approve it on the card.** _Show the change_ stages the draft and opens the diff on the card: every file's lines against the installed plugin of that name, and what its code can reach outside Teammates (hosts it calls, programs it starts, files it touches, environment variables it reads), each with its file and line. While that list isn't empty, Apply waits for a tick; a plugin that reaches nothing says _Reaches nothing outside Teammates_. Apply restarts Teammates, and the card then says whether the plugin runs or the start failed and put it back. The card shows up in the conversation you asked in, under the task the team's lead filed, and links to the same change on the Plugins screen, which shows the lines and the reach too.
  - **What it can touch.** Only its drafts. A name or path that leaves the drafts folder, a hidden file, `kit/bundle.mjs` (Teammates builds it) and the settings, keys and trust files are refused with nothing written. Installed plugins are read as examples, never their hidden files. It can change any installed plugin in place, one imported from a pack or git included: the draft copies the plugin's files under its name, and nothing installed changes until you Apply. Applied, the plugin is recorded as Plugin Builder's, so a later import of the original replaces your changes.
  - **Turning a plugin off, or removing it.** Ask Plugin Manager, and it puts a card in the conversation naming the plugin and the change. Nothing changes until you press Approve on it, which turns the plugin off (its files stay) or removes it, and restarts Teammates. Turning one back on is on the Plugins screen.
  - **No shared memory.** Both run on their own worker flow, `plugins`, so their turns are not captured into the team's memory and recall none of it.
  - **Trusted folders only.** On a folder nobody trusted its tools refuse and say why.
  - **Off switch.** `teammates.pluginManager: false` in `.flow-state/settings.json` takes both off the team at the next restart. Only the built-in team may hold its tools: a folder or plugin worker that picks its mixin or runs on its flow stops the start, naming the file.
  - **Seven skills** ship with them. `plugin-plan` comes first: it picks the plugin's shape, says the plan, and names which of `plugin-manifest`, `plugin-workers`, `plugin-kit`, `plugin-flow` and `plugin-ui` to load; `plugin-review` checks the draft before the card.
  - **Checked before the card.** Before it ends a build, Plugin Builder runs the checks _Show the change_ runs (the `plugin.json`, the kit's build, and the code check) and fixes what they name, so a draft that wouldn't stage doesn't reach the card. The check stages nothing and runs none of the draft's code.
  - `@flow-state-dev/app/host` exports `pluginDraftsDir`, so an app writes drafts where the stage reads them, and `checkDraft`, which runs the stage's checks on a draft and stages nothing.
  - `@flow-state-dev/app/react` exports `usePluginChanges`, the Plugins screen's steps (stage a git address or a draft, preview into an install, Apply by hash, restart) for another place that approves a plugin. `PluginApproval` draws a draft's lines and reach and holds Approve until the reach is ticked, and it and `PluginManager` take `appName` for its wording.

- 1b7028b: Teammates' left side can hold more than one sidebar, picked from a rail, and the right panel has its own rail (FIX-3272).

  - **A plugin's own sidebar:** `teammates.slots.sidebars` (keyed by id: `title`, optional `order`, and `entry`, the module whose default export is the sidebar's body) adds a whole sidebar beside the default one. Sidebars go lowest `order` first, after the default one.
  - **The default sidebar** is today's: the team, Contributors, and every plugin's section (`teammates.slots.sections`).
  - **The rail** shows only when there is more than the default sidebar to show: a plugin's sidebar, or a pinned teammate. It holds the Teammates mark, the pins, one icon per sidebar (Team first, each plugin's sidebar below a divider, drawn as its title's first letter), and Settings. Folded or on a narrow window, the rail is always there, as the way back into the panel. Without a rail, Settings and the fold sit in the panel's header.
  - **Pin a teammate** with the pin on its conversation's header; unpin it there too. Nothing is pinned to start. A pin or a sidebar's icon carries a dot when something it holds waits on you.
  - **Keys:** Alt+0 opens the first pin, Alt+1 to Alt+9 the sidebars.
  - **The right panel's** Tasks, Pull requests and Routines are icons on a rail at the far right. Clicking the open one folds the panel.
  - Pins, the open sidebar and both folds are kept in this browser.

  Docs: the Teammates guide's screen tour describes the rail, pins and both folds; the plugin page describes the three ways to add to the sidebar (a sidebar, a section, a section's item) and the sheets they open.

- 187964b: Teammates runs as a server other machines reach, behind a password (FIX-3155).

  - **`teammates serve [folder]`** listens on every interface (`--host` to narrow it) on `--port`, `$PORT` or the app's port setting, and asks for a password before anything else. The server never holds the password: it takes only its hash, `TEAMMATES_PASSWORD_HASH`, read from the environment it was started with and never from the app folder's `.env.local`, and refuses to start without one. The Teammates server behind it doesn't inherit the hash; a coding run under the same operating-system user can still read it from `teammates serve`'s own process environment, which allows only an offline guess at the password. **`teammates hash-password`** reads a password on stdin (at least 10 characters) and prints that hash. With the hash alone nobody can sign in or make a session cookie. A request without a session is answered this way: a page load goes to the sign-in page, any other request gets 401. Signed in, the browser reaches the page, the flow API, live streams and sockets as `teammates start` serves them. The session cookie is named after the app folder, so two folders served on one host stay signed in side by side. It is `HttpOnly` and `SameSite=Lax`, lasts seven days, and is `Secure` behind HTTPS (`x-forwarded-proto`) or with `TEAMMATES_SECURE_COOKIE=1`. Repeated wrong passwords from one address wait longer each time. Behind a reverse proxy on the same machine (Caddy, nginx), set `TEAMMATES_TRUST_PROXY=1` so each person's wrong passwords count against their own address, read from the proxy's `X-Forwarded-For`, rather than one shared by everyone. Like the two below, it is read only from the environment Teammates was started with. The cookie is signed with a key made fresh each time `teammates serve` starts, so every restart signs everyone out, and so does a new password; the start-up line says so. `GET /healthz` answers without signing in, with `{"status":"ok"}` while the server is up and 503 with `{"status":"unavailable"}` otherwise, never the reason.
  - **Off loopback, plain HTTP is refused.** With `--host` anything but a loopback address (the default, `0.0.0.0`, included), `teammates serve` exits with code 2, saying the password and session cookie would cross the network unencrypted, unless `TEAMMATES_SECURE_COOKIE=1` says HTTPS is in front or `TEAMMATES_ALLOW_HTTP=1` allows plain HTTP on a network you trust. Both are read only from the environment Teammates was started with, never from the app folder's `.env.local`, so nothing that can write the app folder can opt the server into plain HTTP. On a loopback host it starts as before. The password is required on every host.
  - The Settings screen has **Sign out** when the page is served this way.
  - **Docker**: the package ships `deploy/Dockerfile` and `deploy/compose.yaml`. The image runs `teammates serve` on port 8080 with the app folder at `/data/app` in the `/data` volume, and makes the app folder on the first start. Give it `TEAMMATES_PASSWORD_HASH` in compose's `.env`, or leave it out: the first start then makes a 24-character password, prints it once to the container log, and keeps only its hash in `/data/sign-in.hash`, beside the app folder. `docker compose run --rm -T teammates teammates hash-password` makes a hash from a password you choose. It starts once `TEAMMATES_SECURE_COOKIE=1` or `TEAMMATES_ALLOW_HTTP=1` is set; compose passes both through.
  - **A Linux server with systemd**: `deploy/install.sh` installs the package with npm, makes a `teammates` user and an app folder in `/var/lib/teammates/app`, makes a 24-character sign-in password, shows it once, and runs `teammates serve` as the `teammates` service. Only the password's hash is written down. The service reads `TEAMMATES_PASSWORD_HASH`, `TEAMMATES_SECURE_COOKIE`, `TEAMMATES_ALLOW_HTTP` and `TEAMMATES_TRUST_PROXY` from `/etc/teammates/serve.env` (root's, mode 0600, outside the app folder). Until that file sets one of the first two, the service is installed but not started, and the script says which line to uncomment. Run it again to upgrade; the app folder and the password are kept.
  - An empty variable where Teammates is started counts as unset, so `.env.local` supplies that key.
  - **Known risk on a server install:** Claude Code coding runs are not sandboxed yet. A run works as the same operating-system user as the server, so it can read the model keys and the app folder and act as that user. Sandboxing Claude Code runs on a server is coming in a later release; until then, give a server only work you would let that user do.

- ae65366: Teammates has a Settings screen, and restarts itself to apply what you change there (FIX-3154).

  - **Settings** (sidebar foot) edits `teammates.json`: the team's name, model and model list, the working folder, coding agent, setup command, checks and run timeout, and the port. Each group saves on its own. A setting pinned by a variable where Teammates was started is shown read-only, naming the variable. **Keys** sets, replaces or removes each provider key in `.env.local`, and writes its value nowhere else; a key set where Teammates was started is shown as such and can't be changed here.
  - Only the app's operator (its `user` setting) can read or change the settings and keys.
  - **Restart from the page.** A saved change shows _Restart now_. `teammates start` runs the server under a supervisor that starts it again, and the page follows it to a new port. A change that stops Teammates from starting is undone (the last settings that started are restored, and it starts again), and the page and the terminal say what failed.
  - `teammates start` reads `.env.local` without changing the environment it was started from.

  Docs: packages/teammates/README.md gains the Settings screen, the keys it sets, and restarting from the page.

- 9159061: A plugin can add to Teammates' sidebar. `@flow-state-dev/teammates/kit` exports `teammates`, whose UI slots a kit that requires it fills: `teammates.slots.sections` (a section of the default sidebar, keyed by id: `title`, optional `order`, and `entry`, the module whose default export is the section's body), `teammates.slots.sectionItems` (an item in a section, keyed `<section>/<item>`: `entry`, and optional `opens`, the key of a sheet) and `teammates.slots.sheets` (what an item opens, keyed by id: `entry`, optional `title`; it opens over the conversation as a task does). Teammates draws each section's header, its fold and its remembered open state, so a plugin's section looks like the built-in ones, which are fills of the same slot from `teammatesSidebar`: `workers` (the team list, titled Team) and `contributors`. Sections go lowest `order` first (Team is 10, Contributors 20); unordered ones come last. The host takes `kits` to install beside its own and `sidebar` to replace the built-in sections: `teammatesSidebar().without(teammates.slots.sections, "contributors")` leaves Contributors out (its teammates are then reached through the switcher). An item whose section isn't drawn isn't drawn either, and the page logs it. The team list now has a foldable Team header like every section (FIX-3179).

### Patch Changes

- d6f1fa4: A plugin's card in a Teammates conversation can open things (FIX-3413). A fill of `item-renderers.renderers` gets `openPage`, `openSheet`, `openTeammate` and `openTask` beside its `item` (`TeammatesCardProps`). In `@flow-state-dev/app/react`, `RendererPropsProvider` hands renderer fills props of the app's own.

  A sheet opened from what it covers, such as a card or a reply's button, now takes the keyboard's focus, and gives it back when it closes.

- 0e31216: A flow can draw its own main content in Teammates (FIX-3278). Fill `teammates.slots.contentTabs` with `{ title, entry, order?, flow?, worker?, first? }`: the screen is a tab beside the conversation of each teammate on that worker `flow`, or of that one `worker`. With `first`, the teammate opens on it. The component gets `workerId`, `sessionId`, `item`, the links, and `Conversation`, the teammate's whole conversation to draw inside the screen (`TeammatesContentTabProps`). `openTeammate(workerId, { tab, item })` opens a teammate on one of its tabs, and the address keeps both.
- 43e34a2: A plugin can add a page: a screen of its own in Teammates' main area, with a tab on the left rail (FIX-3345). Fill `teammates.slots.pages` with `{ title, entry, order?, icon?, waiting?, rail? }`. The page's address names it and the item it was opened on, so a reload, a link and Back return to the same record. A plugin's screens open one with `openPage(key, item?)`. Tabs take one of Teammates' icons by name, and `waiting: "<flow>/<view>"` puts a count of what waits on the user on the tab. A sidebar can name the page it `opens`, and sidebars and sections are now drawn with `openPage`, `openTeammate` and the open `page` (`TeammatesSidebarProps`). ⌘K finds plugins' tabs too, and puts a name before a role or an id that mentions the same word. Tabs that don't fit the window's height are under _More_ on the rail, by name, with what waits in them added up.
- 1b65ebd: A plugin can add buttons under a teammate's reply, beside Copy, by filling `teammates.slots.replyButtons` (FIX-3365). Its component is drawn under each finished reply of a conversation with `TeammatesReplyButtonProps`: the teammate (`workerId`), the conversation (`sessionId`), the reply (`replyId`, `text`), `openSheet(key, item?)`, and `ReplyButton`, a button that looks like Copy and shows when it does. A button that doesn't load or throws draws nothing and is reported once on the console.
- 047c5cc: A plugin can have an icon (FIX-3368). Name an `.svg` or `.png` of at most 32 KB in `package.json` → `flowState.icon`; the plugin list and the approval of a plugin change show it, and a plugin without one gets the same plain mark as every other. `pack` refuses an icon that is missing, too large or not an image, naming the file. It is drawn as an image, so nothing in it runs or loads. An app that styles `PluginManager` itself finds the icon at `[data-plugin-icon]`, before the name on each row. A version of the app from before this refuses a plugin that names an icon. Plugin Builder can now change a plugin that holds a file that is not text, such as a PNG icon: the draft keeps it byte for byte.
- e497359: A plugin's server code can import the `@flow-state-dev/*` packages its app depends on, not only those `@flow-state-dev/app` does (FIX-3417). An app names itself with `hostLibrariesFrom(import.meta.url)`, from `@flow-state-dev/app/host`, where its module loads. Teammates does, so a plugin can import `@flow-state-dev/workforce` and give its own teammate a worker flow.
- 03b3038: A plugin's screen can no longer blank the page it is on (FIX-3415). One that throws `null` or `undefined` is drawn as stopped, one that waits for something that never comes shows the placeholder, and one that throws as it goes away (an effect's cleanup) leaves the page standing.

  For the last, an app puts `UiFillArea` (from `@flow-state-dev/app/react`) around each part of its page that fills come and go in, so only that part is drawn afresh. `UiSlot` has one of its own, and `UiRenderers` is one around everything under it.

- 522a210: A plugin's screens can open what they show (FIX-3398). A sheet, a panel tab and a button under a reply are each drawn with `TeammatesLinks`: `openTeammate(workerId)` opens a teammate's conversation, `openTask({ sessionId, taskId })` opens a task, and `openSheet(key, item?)`, which a sheet didn't have, opens a sheet. A task that no longer exists says so, where its popup read "Not started yet."
- a824cf6: `@flow-state-dev/app/react` adds `PluginManager`, a Plugins screen over the list `useAppSettings` reads, and `PluginApproval`, the one view a batch of plugin changes is approved in; Teammates' Settings screen shows it (FIX-3227).

  - **`<PluginManager settings={useAppSettings()} onRestart={…} />`** lists each plugin with Turn off, Remove and Export (enabled) or Turn on and Remove (not enabled); a plugin in an untrusted folder is listed with nothing offered, and an untrusted folder offers no install. A pack file is staged and previewed; a git address field appears only where the settings view's `canStageGit` holds. Nothing changes on a click: each change joins a batch shown in `PluginApproval` (each tree's hash, what it replaces, its source and every file it adds), and approving makes the changes, at most one Apply by the previewed hash, then calls `onRestart` once. Without `onRestart`, the screen says the next restart applies the batch.
  - `useAppSettings()` now answers `canStageGit` and `folderTrusted`, and the settings view answers `folderTrusted`. A plugin change (Apply, on, off, remove) now counts as waiting for a restart in the settings view's `changed`, so an app's restart wait sees it.

- 26d87af: Opening a plugin's sheet while Teammates is still loading no longer adds a Back step that does nothing. (FIX-3400)
- 919bb50: _Edit teammate_ offers only the settings the teammate's flow takes (FIX-3423). Saving a _Preferred coder_ for Plugin Manager, whose flow has none, failed and wrote nothing; the coding part of the form is no longer drawn for it. The same goes for the look and the model of a teammate on a plugin's own flow: name `icon`, `color` and `model` in the flow's `showSettings` to have the form offer them.

  A roster entry carries `shownSettings`, the names of the settings its flow shows, set on that worker or not.

- 4886a54: Alt+↑ and Alt+↓ open the teammate above or below in the sidebar: the team list, then Experts. They used to follow the roster's own order, so they could jump between the two groups (FIX-3400).
- fd020fa: A worker can put one quick question to a teammate with `askSession({ to, prompt, into?, deadline? })` and get the answer back as the tool's result in the same turn (FIX-3300). The question and its answer stay on the message board the two workers share, so neither worker's conversation fills up and the Inbox never lists it. If no answer comes before the deadline, the result is `{ status: "no_answer" }`. The tool is offered only where the host can hold a wait, never on the turn that is answering a question, and a turn waits on one question at a time, whether it comes from `askUser` or `askSession`.

  Docs: apps/docs/docs/reference/worker-messaging.md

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

- 3552710: A plugin pack opened or dropped on the Teammates desktop app goes to the Plugins screen's preview (FIX-3156).

  - **`APP_DESKTOP_BRIDGE` and `DesktopBridge`** (`@flow-state-dev/app/react`): the page global a desktop app sets on the page it serves. It is the one receive-only bridge: `onPack(listener)` hears a pack opened or dropped on the app, as its file name and bytes, never a path. It is absent outside a desktop app.
  - **Teammates' page** sends such a pack to the upload route. It previews it only to show early why it can't be applied, then opens `/?screen=settings&plugins=preview`, where the Plugins screen asks the person to approve it. The page never applies a plugin. A refusal (too large, not a pack, the start secret missing, another site, not the operator) is shown and not retried.

- a9a7178: A task that isn't moving says so one way: its status is `waiting`, and its holds say on what (FIX-3301). A task stores its status in the words apps show, `queued`, `running`, `waiting`, `done`, `failed` and `cancelled`, with no second word beside it.

  - **The stored words change.** `pending` is `queued`, `in_progress` is `running`, `completed` is `done` and `errored` is `failed`. `held` is gone as a status: a task filed with `held: true` is `waiting` on its release, and a release puts it `queued`. `listTasks`' status filter, `updateTask`'s `status` (`"waiting"` holds a filed task, `"queued"` releases it) and `TaskBoardCounts`' keys take the new words. The change kinds and a notice's endings (`completed`, `errored`, `held`, `released`, …) keep theirs.
  - **`keptOpenBy` is gone.** A task whose turn ended on work it filed is `waiting` on a `children` hold; one whose request stopped is `waiting` on that stop's hold; one owed a turn for a steer is `queued`, and the next claim takes it, so it is never left open with nothing to run it. A collection's `setKeptOpenBy` is `parkTurn(id, on)`, and a park or take-up that moves the status publishes a `task-change` item with `kind: "parked"`. Every `waiting` task has at least one open hold; the board's own (`release`, `children`, `suspended`) have `source.kind: "board"` and never reach the Inbox. A filing that asks for `status: "waiting"` with no hold is refused. `waitsForRelease(task)` from `@flow-state-dev/orchestration/tasks` says whether a task waits on its filer's release.
  - **The task view reads the stored status.** `TaskView.state` and `TaskViewStatus` are gone: a view's `status` is the stored one, and _waiting on you_ is its `hold`. Harness Manager's coding board rows and Teammates' task signals read `status` too.
  - **A model's release follows the filing rule.** `updateTask({ id, status: "queued" })` on a held task with no assignee gives it to the board's one worker, or is refused `no_taker` naming who can take it, and the task stays `waiting`. An action's caller releases as before.
  - **A row stored under an old word is refused by that word** (`unknown-status`): nothing claims it and every write declines. Boards written before this change start fresh.

  Docs: the items and task-collections references list `parked` among a `task-change` item's `kind` values; the task-board page's status table and the _Hold_ glossary entry take the six words and the holds that say why; `keptOpenBy` leaves the task-board, background-work and task-collections reference pages.

- debe6f3: A change to a plugin draft that has already built is now a new Plugin Builder task, not a follow-up of its first build (FIX-3348).
- 64afb54: Settings takes you to _Approve and restart_ when you remove a plugin or turn one off, where a long plugin list used to hide it below the screen (FIX-3416), and each waiting plugin says so in the list. When the server refuses a plugin change, a restart or a saved setting, the page now gives the server's reason instead of only the status, such as which address to open the app from.
- afe02b0: A plugin's manifest is its `package.json` (FIX-3337). `name`, `version` and `description` are npm's own fields; the FSD range moves from `host["flow-state-dev"]` to `peerDependencies["@flow-state-dev/core"]` and is read as an npm range (`^0.7.0`, `>=0.7.0 <0.8.0`, `||`); `required` and `config` move under a `flowState` key, whose unknown keys are refused by name. A `package.json` without `flowState` is not a plugin, and a scoped name is refused. Every other npm key (`scripts`, `devDependencies`, `type` and the rest) is the author's and is not read.

  Breaking: a plugin folder that still has a `plugin.json` no longer loads, and `add` refuses it; the message says where each field goes. `pack` (and `share`) moves a source folder's `plugin.json` into its `package.json`, keeping the author's other keys, deletes it, and says so. An installed copy must be packed and added again. `pack` writes `flowState.config` from the kit's `configSchema`, archives only what `package.json` → `files` names when it names anything (`package.json` always, `node_modules` never), and refuses a `flowState.required` file that `files` leaves out. The Settings page reads `flowState.config`. Teammates' Plugin Builder writes drafts with a `package.json`.

- 14787c5: A plugin's screen can import `@flow-state-dev/workforce/browser` (FIX-3412): `rosterView`, `inboxViewRef`, `createWorkforceClient` and the rest, to read the team, its tasks and its conversations and to message a teammate. A plugin that imports it doesn't load on an earlier Teammates.
- d9cb090: Plugin Manager and Plugin Builder see every slot a plugin can fill on the running server, Teammates' own and other plugins', and the shape each fill takes, so a plan only names slots that exist (FIX-3335). App hosts can list the same slots with `listSlots(kits, fill)` from `@flow-state-dev/app/host`.
- b819c03: The teammates a plugin adds are together in the sidebar, in a _From plugins_ section under the plugin's name, which folds away (FIX-3414). A role label there leaves out the plugin's name, and an empty conversation suggests asking one of your own team before a plugin's teammate. An app leaves it out with `teammatesSidebar().without(teammates.slots.sections, "plugins")`. Alt+↑ and Alt+↓ step through the teammates in the order the sidebar shows them.
- 430632d: Plugins can be installed, exported and turned off, on or away from an app's own page, behind a secret made at each start (FIX-3227).

  - **The start secret.** `start` makes a random secret each time it runs, writes it to `.flow-state/data/<app>/start-secret` (readable by your account only), opens the page with it in the address (`?fsd-start-secret=…`, also printed on the `App:` line), and hands it to each server it starts. A launcher on `FSDEV_LAUNCHER=ipc` gets it as `startSecret` on every `ready` event. On the page, `withStartSecret` (from `@flow-state-dev/app/react`) wraps the client's fetch: it keeps the secret for the tab's session, takes it off the address bar, and sends it as `x-fsd-start-secret` on the admin flows' requests.
  - **A guarded admin flow.** `restart` moves from `app-admin` to a new flow, `app-admin-guarded` (`APP_ADMIN_GUARDED_FLOW`), beside `stagePlugin`, `previewPlugin`, `applyPlugin`, `turnPluginOn`, `turnPluginOff` and `removePlugin`. Each needs the folder's operator and the start secret. On a host that runs the framework's development-default resolver (no `resolvePrincipal`), every one of them is refused; its settings views and saves work as before. `appAdmin(...)` and `opened.admin(...)` now answer `flows` (both flows) in place of `flow`: pass `...admin.flows` to `createFlowState`.
  - **Stage, preview, Apply.** A pack's bytes are posted to `APP_PLUGIN_UPLOAD_PATH` (read up to the 20 MB plugin limit, then refused with nothing kept), or, only where the server is your own machine (loopback, one person, no `<APP>_TRUST_PROXY`), a git address is staged with `stagePlugin`. Nothing is installed or enabled until `applyPlugin` names the hash `previewPlugin` showed; a tree changed since is refused. A change applies on the restart you approve.
  - **Export.** `APP_PLUGIN_EXPORT_PATH` answers an enabled plugin's tree as a `.fsd-plugin`, unbuilt, so added in another folder it enables the same hash.
  - `add` from git now caps a clone at the plugin limit while it downloads and sizes its files before writing them. An enable records where its tree came from (`source` on `PluginEnable`); `disablePlugin` drops one.
  - Teammates opens its page with the start secret and sends it on every admin request, so _Restart now_ keeps working; a Teammates page opened without it (an old bookmark) is refused a restart until it is reopened from `teammates start` or the desktop app.

- 730f6bb: `PluginManager` takes `openPreview`: on mount it previews the tree another window staged and offers it as the batch's install, behind the same one Approve. Teammates opens its Settings screen that way at `?screen=settings&plugins=preview`, and takes `plugins=preview` off the address once read (FIX-3227).
- 09f5364: Signing in to `teammates serve`, the Docker image or an `install.sh` server now opens the app, where it used to show "Can't reach the lab · 403" (FIX-3245).

  `serve()` with `signIn` writes `devtoolConfig.userId` into the page on any host. `bearerToken` still never leaves loopback, and a network host with no sign-in still writes neither. A host that renders its own index passes `signedIn` to `createPageHtmlTransform`.

- 6187037: A teammate's task now says what it is doing while it runs, as a coding task already did (FIX-3334). Its status note reads _Thinking…_ as the turn starts, then follows each tool call it makes, whether or not the model reports progress itself; a note the model writes with `reportProgress` still stands. In Teammates, each task card leads with who does it: the teammate's bot, or the harness's mark (Claude Code, Codex, Cursor) for a coding task. `PROGRESS_NOTE_MS` is no longer exported from `@flow-state-dev/harness-manager`, with no replacement: drop the import.
- c700947: Teammates opens on the team's lead and lists it first, even when a teammate you hired or a plugin's reads ahead of it on the roster. A link or reload that names a teammate still opens that one (FIX-3380).
- 8ad8d26: Teammates works on a phone and a tablet: below 1280px wide the teammate's panel (Tasks, Routines) no longer takes a column, so the conversation keeps the width. It opens as a drawer from the button at the right of the conversation's header, closes on Escape or a click outside, and closes when you pick a task so the task's sheet shows. On a phone the composer's row shows its icons without their words, so Send stays on screen (FIX-3260).
- d09232b: Teammates' team now includes the workers and enabled plugins in your own `~/.flow-state/` and in the folder's `.flow-state/` once that folder is trusted, read at each start (FIX-3207).

  - **Add a worker** with a `WORKER.md` under `.flow-state/workforce/` (for example `teams/teammates/workers/proofreader/WORKER.md`), in the folder or in `~/.flow-state/`. After a restart it is on the list, and the lead can hand it work. A folder nobody trusted is not read; the install report at start names it.
  - **A plugin added with `teammates add`** installs at the next start: its workers join the team, and its kit gets the settings saved on its settings page.
  - **The built-in workers' names are reserved**, and so are `delegates` and the reviewers' tool (`mixins.githubReviewers`). A worker in either folder that claims one stops the start, naming its file. To give a repository its own coding brief, add a worker under a new name.

- 7b69b87: `teammates serve` now runs on the app kit's own sign-in, on one port (FIX-3188).

  - **`teammates serve`** is `teammates start` with the sign-in required: it still refuses (exit 2) without `TEAMMATES_PASSWORD_HASH`, on any host, and keeps its flags, defaults (every address, `$PORT` then 4400, no browser) and variables. The install script's service, the Docker image and `compose.yaml` need no change. It now listens on one port only. Behind an HTTPS proxy on the same machine that keeps the public `Host` header, a loopback `serve` needs `TEAMMATES_TRUST_PROXY=1`, as `install.sh` already says; without it every request gets 403, and `serve` says so when it starts.
  - **A Settings save no longer signs anyone out**, and the session cookie keeps its name for a folder.
  - **No "Teammates is starting" page.** While the server starts or restarts, nothing answers on its port, and a page opened then shows a connection error until it is back. The tab that saved Settings waits and reloads by itself, as before; `GET /healthz` answers 503 until the server is ready.
  - **`createAppCli({ signInName })`** (`@flow-state-dev/app/host`) names the sign-in page for the folder `start` serves (Teammates shows the team's name); it defaults to the app's name. With the sign-in on, every page `start` serves carries `<meta name="<app>-sign-in" content="1">`, so a page can offer Sign out (`POST /sign-out`); `signInMeta(app)`, from `./react`, gives that name. And `start` prints `Sign-in: on. Sessions end when this command stops.`
  - **The password's hash stays out of the server's environment.** The restart parent hands it to each server it starts over its private channel, with the cookie key, so nothing the server starts (a coding run included) inherits it.
  - **Removed: `freePort` from `@flow-state-dev/workspace`'s root.** Teammates' gateway was its only user outside the package.

- cd720a6: `teammates start` opens on a repository whose `origin` can't be reached, asking it for its default branch when a coding run is cut and failing that run, naming the remote, while it still can't answer (FIX-3218).
- 238cc5c: Every app on the kit can serve a network behind a password sign-in, from the app host itself (FIX-3198).

  - **`<app> start` off loopback needs a password hash.** Set `<APP>_PASSWORD_HASH` (the app name upper-cased, `-` as `_`; `MY_APP_PASSWORD_HASH` for `my-app`) where the app is started, and `start` signs callers in on its one port: a page goes to `/sign-in`, the flow API and a WebSocket get 401 without the session cookie, and `GET /healthz` and the sign-in routes answer without one. With no hash, `start --host 0.0.0.0` (any host that isn't loopback) exits 2 before anything listens, whatever the app's resolver; there is no override. A hash turns the sign-in on for a loopback `start` too, and one that doesn't read exits 2. Behind the sign-in the network guard still runs: a flow on the default resolver is refused off loopback (exit 2, naming it).
  - **The other three variables**: off loopback, plain HTTP is refused unless `<APP>_SECURE_COOKIE=1` (HTTPS ends in front; the cookie is marked `Secure`) or `<APP>_ALLOW_HTTP=1` (a network you trust). `<APP>_TRUST_PROXY=1` says a reverse proxy on the same machine forwards every request: failed sign-ins count against its `X-Forwarded-For` hop, and a loopback `start` answers the public `Host` header the proxy keeps (without it, such requests get 403, and `start` says so when it starts). `serve({ signIn })` with a sign-in made with `trustProxy` lifts the loopback Host check the same way; `SignIn` gains a `trustProxy` field. All four are read only from the environment the app was started with, never a folder's `.env`.
  - **A restart signs no one out.** The session cookie is named per app folder and lasts seven days; when the app restarts itself (a Settings save), the cookie still works.
  - **`<app> hash-password`** is now a built-in of every app on the kit: it reads a password (at least 10 characters) on stdin and prints the hash. An app's own command can no longer take that name. `teammates hash-password` works as before.
  - **Removed: `createAppCli({ loopbackOnly })`.** Passing it throws, naming `<APP>_PASSWORD_HASH`. Teammates' `start` off loopback now refuses (exit 2) naming `TEAMMATES_PASSWORD_HASH` rather than pointing at `teammates serve`; `teammates serve` is unchanged.
  - **`signInVariables(app)` and `sessionCookie(app, folder)`** (`@flow-state-dev/app/host`) give an app's four variable names and its session cookie's name, for a command beside `start` that serves the same sign-in.
  - **`runAppHost({ signIn })`** (`@flow-state-dev/app/host`) signs callers in on every port the host opens, and `serve({ signIn })` (`@flow-state-dev/node`) runs a `createSignIn` sign-in on the server's own port, ahead of every request and upgrade but the health check. Neither names a principal: the app's resolver behind it still does, and should answer from a constant or the operator, never from the request.
  - **`fsdev serve`** now serves through the app kit's host. Its flags, defaults (`$HOST` then `0.0.0.0`, `$PORT` then `3000`), network rule and exit codes are unchanged; its start-up lines now list the config's flows and print `Data: config: <path>`.

- e0e1f98: Workers have three verbs (FIX-3299): **tell** a teammate news, file a **task** for work a teammate can do, and **ask** a question that blocks: the user only what is theirs to answer, a teammate only a quick one.

  - **`sendMessage` is now `tell`.** The model's tool is named `tell`. It takes `to`, `text` and `inReplyTo`; delivery, the message log, the `workforce:sent` and `workforce:received` lines and the loop check are unchanged. A tell wants no reply and nothing waits on it. `SEND_MESSAGE_TOOL` and `sendMessageInputSchema` leave the package root with no replacement there; `TELL_TOOL` is on the browser entry.
  - **No reply request, no wait.** `replyRequested` and `wait` (with its `deadline`) are gone from the tool. A tell that passes either is refused by name, `tell_wants_no_reply`, and the refusal points at `createTask`: nothing is sent. The framework no longer sends an answer on a recipient's behalf when its turn ends, so a message log row has no `replyRequested` or `noAnswer`, and `MessageReceived` no longer carries `replyRequested`. A row's `deadlineAt` is set only for a sender that waits, which only `askSession` does.
  - **The task tools say who does what.** `createTask`'s description says a delegate's work (a fact, a lookup, copy) is a task for them; `askUser` says to ask the user only what no teammate or tool can answer, naming `listDelegates`.
  - **Teammates** files tasks: its lead worker files a fact or a lookup on researcher and copy on writer, tells only news, and asks the user with `askUser`, in their Inbox, only for what is theirs (a preference, a decision, a fact nobody on the team can reach). A message no longer shows a reply-requested chip.
  - **Shift Manager's** Messages surface notes a waited message by its `deadlineAt`.

  Docs: the Workforce messaging page and the worker messaging reference name `tell` and drop `replyRequested`, `wait`, the tell's "no answer" texts and its `reply_to_waiting` and `wait_unavailable` refusals (a tell never waits), adding `tell_wants_no_reply`; the page's "three ways to send" becomes tell, task and ask, and its figure of two ways to ask goes. The Teammates starter page says work is a task and a tell is news.

- Updated dependencies [822a0c6]
- Updated dependencies [d6f1fa4]
- Updated dependencies [a8362be]
- Updated dependencies [f9ad82a]
- Updated dependencies [d9c3ded]
- Updated dependencies [ffe148d]
- Updated dependencies [858493a]
- Updated dependencies [43e34a2]
- Updated dependencies [9576300]
- Updated dependencies [706801a]
- Updated dependencies [f2a5353]
- Updated dependencies [0352b81]
- Updated dependencies [047c5cc]
- Updated dependencies [e497359]
- Updated dependencies [28ba4b3]
- Updated dependencies [03b3038]
- Updated dependencies [a824cf6]
- Updated dependencies [ea2acc6]
- Updated dependencies [919bb50]
- Updated dependencies [0b8c802]
- Updated dependencies [1c8d8c7]
- Updated dependencies [cfd9d29]
- Updated dependencies [ff7969e]
- Updated dependencies [b4dd8ff]
- Updated dependencies [8df268c]
- Updated dependencies [1e37284]
- Updated dependencies [ebbfe5f]
- Updated dependencies [476d896]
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
- Updated dependencies [fd020fa]
- Updated dependencies [f069470]
- Updated dependencies [f8c98c8]
- Updated dependencies [ec17d9d]
- Updated dependencies [f18e4cd]
- Updated dependencies [95895e4]
- Updated dependencies [27191fb]
- Updated dependencies [8c9c68e]
- Updated dependencies [ae65366]
- Updated dependencies [3552710]
- Updated dependencies [ae65366]
- Updated dependencies [fde45a5]
- Updated dependencies [ba85a12]
- Updated dependencies [7238689]
- Updated dependencies [06edd17]
- Updated dependencies [0fbf2f6]
- Updated dependencies [bc0c1a9]
- Updated dependencies [e5237cf]
- Updated dependencies
- Updated dependencies [e5237cf]
- Updated dependencies [37bebff]
- Updated dependencies [b184af8]
- Updated dependencies [044eadf]
- Updated dependencies [bf9e441]
- Updated dependencies [c1d353a]
- Updated dependencies [187964b]
- Updated dependencies [27191fb]
- Updated dependencies [0a38494]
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
- Updated dependencies [2b83ae3]
- Updated dependencies [5e0d0d2]
- Updated dependencies [9307381]
- Updated dependencies [5818e2e]
- Updated dependencies [09f5364]
- Updated dependencies [27191fb]
- Updated dependencies [3288692]
- Updated dependencies [08e5a3f]
- Updated dependencies [323aac7]
- Updated dependencies [a382ce4]
- Updated dependencies [912da55]
- Updated dependencies [f2f4217]
- Updated dependencies [6187037]
- Updated dependencies [c9064a2]
- Updated dependencies [71ca438]
- Updated dependencies [7b69b87]
- Updated dependencies [238cc5c]
- Updated dependencies [b63162a]
- Updated dependencies [1b4463e]
- Updated dependencies [45e409f]
- Updated dependencies [14787c5]
- Updated dependencies [dda56eb]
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
- Updated dependencies [aa5dd04]
- Updated dependencies [f7436fd]
- Updated dependencies [6488ec2]
  - @flow-state-dev/core@0.8.0
  - @flow-state-dev/app@0.1.0
  - @flow-state-dev/engine@0.8.0
  - @flow-state-dev/workforce@0.6.0
  - @flow-state-dev/store-sqlite@0.6.1
  - @flow-state-dev/client@0.7.1
  - @flow-state-dev/tools@0.5.0
  - @flow-state-dev/harness-manager@0.8.0
  - @flow-state-dev/workspace@0.7.0
  - @flow-state-dev/memory@0.4.0
  - @flow-state-dev/claude-code@0.6.0
  - @flow-state-dev/codex@0.5.0
  - @flow-state-dev/cursor@0.5.0
  - @flow-state-dev/workstreams@0.1.0
  - @flow-state-dev/node@0.5.0
  - @flow-state-dev/projects@0.1.0
