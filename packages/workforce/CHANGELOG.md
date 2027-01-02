# @flow-state-dev/workforce

## 0.7.0

### Minor Changes

- 70d36d9: A model turned on or added under **Enabled models** in Settings can be given to a teammate at once, with no restart (FIX-3440). A restart is still asked for when the same save changes anything else, when the settings file is edited by hand, or when the page wasn't opened from the address Workstation printed at start.

  - `appAdmin` and `opened.admin` take `live: { settings, apply }`: the app's own settings that apply as soon as they are saved through the guarded admin flow (`app-admin-guarded`, action `saveSettings`), which needs the start secret as a restart does. `apply` gets the merged settings after a save that changed only those. A save through `app-admin` still waits for a restart.
  - The workforce kit's `hire.models`, and `openWorkstation`'s `models`, take a function as well as a list, asked each time.

- 0521a20: A coding task a teammate files for a wider place than the app's own waits for the user's yes before it starts (FIX-3462). Wider is the user's current branch, a pull request in an app that keeps work off GitHub, or an open pull request the app's own GitHub account didn't open, or that it can't tell. A No cancels the task. The default place and a local branch start as before, and so does any task the user files. This applies where the `harnesses` kit's `destination` is set, as Workstation sets it.

  A worker flow can hold its own tasks the same way: `taskInputSchema`'s `confirm` returns what the user is asked before a task that a worker's turn files starts, or `undefined`. Each task a routine files is held the same way when a worker saved the routine, and starts as before when the user or the app did. A worker's edit that would need a yes the task wasn't filed with is refused as `needs_a_yes`.

  `WorkspaceHost.openedPullRequest(repo, number)` says whether the account the host pushes as opened a pull request, and `readPullRequest` answers its `author`.

  Docs: `packages/workforce/README.md` (`confirm`), `packages/harness-manager/README.md` (what waits for a yes under `destination`), `packages/workspace/README.md` (`openedPullRequest`, `author`), `packages/workstation/README.md` (a teammate's wider task waits).

- 9a1b278: Plugins can read named files from the folder they are added to (FIX-3174). A new `plugin.json` field, `workingRoot`, maps plugin paths to paths in that folder, for example `{ "workforce/org/skills/": ".agents/skills/" }`. Only `.agents/skills/`, `.claude/skills/` (or paths under them) and `AGENTS.md` may be named; any other path refuses the whole plugin, naming the path, at `add` and at start. The named files are hashed with the plugin's own files under its one enable, so a changed file turns the plugin off ("its files changed since it was added") until it is added again with a yes on a terminal, or turned on from the Plugins screen. `add` with no terminal and `init --trust` never re-enable it. A link on the way is refused and never followed. Such a plugin is added to a folder's `.flow-state/` only, never the user scope. `add` and the Plugins screen show the working-root files beside the plugin's own (`PluginShown.workingRootFiles`, and `workingRootFiles` on the preview and Turn on answers). A plugin with no `workingRoot` keeps the hash it had.

  The repository's `plugins/` folder holds two such plugins, one folder each: `agents-skills` (skills from `.agents/skills/`, and `AGENTS.md` as the org reference `agents`) and `claude-skills` (skills from `.claude/skills/` only). Pack the folder, then add the archive. A plugin that hires no worker now lends to every worker in the app the org skills its `workingRoot` reads; a plugin's own skill files never lend, so a skills-only plugin you enabled before keeps reaching no one. A skill name that then reaches a worker twice fails the start, naming both copies; when two plugins lend it, the message says to turn one of them off. A reader can tell such a file by `SlotFile.workingRoot`, its path from the working root. A `references/` file read through a plugin's `workingRoot` with no frontmatter (such as `AGENTS.md`) is read under the description "The <name> reference"; a hand-written `references/` or `resources/` file still needs its own.

  `@flow-state-dev/engine/folder` exports `readPluginTree` (the gate's read and enable hash, shared by `add` and the restart put-back), `workingRootRefusal` (the allow-list) and `PluginRefused`.

- 853c6bc: An app can say which models it runs, and which account to try first for one of them (FIX-3430). `createFlowState`'s `models` and `createModelResolver` take `allow`, a list of `maker/model` names: a call for any other model is refused by name before it is made, whoever asks, backup models and `openrouter:…` names included. `allow` can also be a function, asked at each call, for a list that changes while the app runs. `routeFirst` gives a model its own first account, then the rest of `routeOrder`. Set neither and nothing changes.

  `MODEL_LIST` is the list of current models the framework ships, for `allow` or a picker, and `modelKey` compares two spellings of a model's name.

  Workforce's `hire` checks take the app's `routeFirst`, and match a model in either spelling. A `retiredSettings` entry can be `{ name, drops }`, to retire only some of a setting's values.

  Docs: models guide (`allow`, `routeFirst`, `MODEL_LIST`); `createFlowState` reference (`models.allow`, `models.routeFirst`); workforce kit reference (`retiredSettings` entries).

- 36f1eb1: A user can close a session with a worker without losing it (FIX-3168): `closeSession(sessionId)` on the workforce client marks it, each entry of `workerSessionsViewRef()` says whether it is `closed`, and `send` opens a closed one again. The view's `waiting` is removed: read what waits on the user in each session from `inboxViewRef()`.
- 7481281: Every worker on a flow that carries the routines mixin now holds `listRoutines`, `saveRoutine`, `pauseRoutine` and `deleteRoutine`, whatever its `tools:` line or `mixins:` picks say (FIX-3540). That includes hired and plugin workers on the workforce kit's flows. Before, a worker held them only when its file picked `routines: [tools]` or named them in `tools:`, so most workers told the user they couldn't schedule.

  A worker saves, pauses or deletes a routine only on a turn the user's own message started. On any other turn (a task someone filed, an event it was told about, another worker's message, a routine firing) it is offered `listRoutines` alone, and a save, pause or delete called by name is refused with `not_your_turn`. A worker still reaches only the routines that act through it, and the user sees and pauses them in their routine list.

  Breaking for worker files: the tools are no longer catalog entries, so on the kit's agent and coordinator flows a `tools:` line that names one is refused when the worker is minted, as any unknown tool is. Drop those names. To keep the tools from a flow's workers, install the mixin with `createRoutinesMixin(installation).with({ tools: false })`. The roster's `managesRoutines` now follows the flow, and is false for a coordinator on `round-robin` or `everyone` routing. A coordinator's `routines: true` actions are a request of the caller's own, so their writes still run, on the routines that act through that conversation.

- 8fecf1a: GitHub is a package of its own, `@flow-state-dev/github`. An app that uses GitHub installs it and lists `github({ provider, … })` beside `workforce(…)` and `workItems()`; an app that doesn't gets no GitHub code. What an app has stored, its webhook address and its environment variables stay as they were. FIX-3482

  `workforce({ github })` is refused, and the message names the package. To upgrade, move that object to `github(…)` in `kits`, add `workItems()` from `@flow-state-dev/work-items` beside it, and import these from `@flow-state-dev/github` instead of `@flow-state-dev/workforce`, under the same names: `normalizeGitHubEvent`, `GitHubEventInput`, `GitHubNormalizeOptions`, `githubSubscriptionProvider`, `GitHubSubscriptionProvider`, `GitHubSubscriptionProviderOptions`, `checkGitHubToken`, `operatorGitHub`, `operatorGitHubToken`, `readOperatorGitHubToken`, `GhRunner`, `OperatorGitHub`, `OperatorGitHubOptions`, `OperatorGitHubTokenRead`, `ReviewReplies`, `ReviewReplyDraft`, `ReviewReplyOutcome`, `ReviewReplyPullRequest`, `ReviewReplyTask`, `githubServiceFlow`, `GitHubServiceFlowOptions`, `followPullRequest`, `FollowPullRequestOptions`, `githubTrustedReviewers`, `githubTrustedReviewersScreen`, `GitHubTrustedReviewers`, `GitHubTrustedReviewersOptions`, `GitHubTrustedReviewersScreenOptions`, `GITHUB_REVIEWERS_DOC`, `githubLoginsListed`, `githubReviewersDocument`. `GitHubConfig` is new: what `github(…)` takes. The types a provider for any other service is written with stay in `@flow-state-dev/workforce`: `SubscriptionProvider`, `SubscriptionPollCursor`, `SubscriptionPollResult`, `SubscriptionScreens` and `CustomScreen`.

  The Pull Request workstream is gone, with `pullRequestWorkstream`, `pullRequestWorkstreamKit`, `workstreamMessages`, `PullRequestWorkstreamOptions`, `followPullRequest`'s `workstream` option and Workstation's `pullRequestReview` option. Both options are refused by name. A coding task still hears the reviews, comments and checks on the pull request it opened.

  Docs: new page `reference/github.md` (the GitHub part of `reference/workforce.md` moves to it); `reference/workforce.md`, `reference/webhooks.md`, `reference/kits.md`, `reference/harness-runs.md`, `reference/environment.md`, `reference/glossary.md`, `catalog/index.md`, `catalog/workforce/routines.md`, `build/webhooks/github-reviews.md` and `build/workstreams.md` (the page goes, with its sidebar entry, its links, the glossary's Workstreams table and `STILL_LINKED` in `apps/docs/scripts/api-reference/packages.mjs`; its Workgroups part moves to `catalog/workforce/messaging.md`) under `apps/docs/docs`; `packages/github/README.md`, `packages/workforce/README.md`, `packages/workstation/README.md`, `packages/workstreams/README.md` (the kit isn't published).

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
- 1f57d63: Settings in Workstation says beside each key how many tokens you used of it in the last 30 days (FIX-3430). Each call counts to the provider and key that served it, a failed call that reported tokens included, and so do calls no teammate made: a helper's, or a plugin's. A replaced key starts a count of its own. Only the last four characters of a key are stored. Tokens used before this version are shown as not placed on a key.

  Workforce's `workerUsage` view now answers `accounts` beside `workers`: tokens per provider and key, and per harness. `readWorkerUsage` returns `{ workers, accounts }`, not the workers' list alone. With the workforce kit installed, the flows of every kit in the app count what they use; a flow you pass in the app's own `flows` is counted only when its session holds the hook, as before.

  A model result and a stream's last chunk carry `account`, the provider and key ending that served them. A kit's installation can hold `everyFlow`, a change made to each flow the app's kits install. The admin kit's keys view gives each set key's `ending`.

  Docs: Workstation settings page (tokens beside each key); workforce usage guide (`accounts`, `readWorkerUsage`'s new shape); kits guide (`everyFlow`); models guide (`account` on a result).

### Patch Changes

- 7bc003b: Every GitHub pull request a coding task records gets one work item, shared by every task on it (FIX-3483). It says the pull request's title, state, latest commit and checks, and what each reviewer last said. It keeps up with GitHub after every task on it is cancelled, and closes only when GitHub says merged or closed. One that is closed and then reopened opens again at its next look.

  The `github` kit now needs the `workItems()` kit from `@flow-state-dev/work-items`, and an app without it refuses to start and says so: add `workItems()` to `kits`, beside `workforce(…)` and `github(…)`. A provider you write yourself for `github({ provider })` also needs `call`, which reads GitHub for the running user, as `githubSubscriptionProvider` and `operatorGitHub` give it. `followPullRequest` opens the item after it follows the pull request for the task; when that fails, the run says so in a note and carries on.

  A page reads one with `useView(workItemView<PullRequestFacts>(), { type: "pull-request", key })`; the `PullRequestFacts` and `PullRequestReviewer` types come from the new `@flow-state-dev/github/browser`. _Approved_ means that a reviewer said so, not that GitHub would let it be merged. A pull request recorded before this upgrade gets its item when a run records or follows it again.

  Docs: `reference/harness-runs.md` (_Following a run's pull requests_: the item, and what it says), `reference/github.md` (the kit needs `workItems()`, and `call` on a provider), `reference/kits.md` (what `github` requires), `packages/github/README.md` (`workItems()` in the setup, `PullRequestFacts`), `packages/workstation/README.md` ("The host": the `workItems()` kit)

- eec6b94: A question a worker asked can now end without an answer, and a finished task no longer makes a worker repeat itself (FIX-3459).

  - A question asked with `askUser` outside a task has a Skip button. The worker is told it was skipped, and goes on without the answer. In your own blocks, `ctx.suspendForUser({ kind: "input", optional: true, ... })` does the same and returns `{ cancelled: false, skipped: true }` when the user skips.
  - Tell a worker that its question is no longer needed and it withdraws it, with a new tool, `cancelQuestion`. The tool is offered only on a turn your own message started, while a question in that conversation waits, and reaches no other conversation's questions.
  - When a task's ending starts a worker's turn, the result now says that you sent nothing new, so the worker reports the result instead of answering your earlier message again.

- acb70ec: A resource's content can be a file (FIX-367). Save one with `ref.writeFile({ bytes, mediaType, filename })` and read it back with `ref.readFile()`; a page gets it as a `Blob` with `client.resources.getCollectionResourceFile(sessionId, ref, topic)` or `getResourceFile(sessionId, ref)`. Whoever can read the resource can read its file, and the file goes when the resource, its entry or its session is deleted. An agent's content tools say that a resource is a file, and refuse to write text over one.

  `ResourceContentResponse.content` is typed `string | null`: it is `null` for a file, whose type, name and size are in `file`. An attachment that is not a PNG, JPEG, WebP or GIF now downloads instead of opening in the browser. On a host that loses its disk, a block that keeps a file on that disk is refused with `attachments_unavailable`, as an upload already was. Pass `resourceContentOf(stores)` from `@flow-state-dev/engine/host` to `clearShadowedReferences` in place of `stores.content`, so a reference stored as a file is deleted with its bytes. A run that outlives its session's delete can no longer change that session's resource content: the write is refused with `session_not_found`.

  Docs: `concepts/resources.md`, `build/send-files-with-a-message.md`, `reference/resources.md`, `reference/client.md`, `reference/http-api.md`.

- ee0f09a: A worker whose own model was turned off, or that no key reaches, now answers on its flow's default model instead of failing (FIX-3495). This happens when the app's resolver orders routes, which an `allow` list needs. The worker's saved setting stays as it is. In Workstation, the line under the reply names the model that was passed over and says where to change it: turn it on in Settings under _Enabled models_, or pick another model in _Edit teammate_.

  A worker with the `hire` tool is told, on each turn, which models a hire can name now: the ones the app lists that a key or gateway reaches. A refused hire offers those, not the whole list. Workstation's lead teammate names a model on a hire only when the user asks for one.

  `NOT_ALLOWED`, the reason a call for a model the app doesn't allow is passed over with, is exported from `@flow-state-dev/core/helpers`.

- 8be937e: A task's screen in Workstation says how its pull request stands on GitHub (FIX-3484). The badge has the number and what needs you first: _Merged_ or _Closed_, _Checks failing_, _Changes requested_, _Draft_, _Open_. Press it for a panel with the title, the checks, what each reviewer last said, how old that is, and _Refresh_. It keeps up by itself, says the same on every task that worked on that pull request, and stays after a task is cancelled. A pull request recorded before this upgrade keeps its link to GitHub until a run records it again.

  A task that waits on its pull request now says _Waiting on PR_ where it said _PR open_. The _Pull Requests_ tab and the badges on cards still say what each task's run last saw. `@flow-state-dev/workforce/browser` exports `ageInWords`, the words a time ago is said in.

  Docs: the Workstation page (a finished task's screen: the badge and its panel; _PR open_ is now _Waiting on PR_)

- aa20a8e: A worker that needs what a teammate holds, such as an issue in Linear, puts a question to that teammate. Before, a worker with no `delegates:` tried to file a task, was refused, and told the user the teammate wasn't available. Its prompt, the `askSession` tool and the refusal of such a task now all say to use `askSession`. A worker whose teammates all take its tasks is told nothing new, and still files lookups as tasks.

  A worker answering a question, or told something with `tell` on the board it shares with the sender, can no longer change anything in a connected service. That turn is given only the connector's tools that read, even when the user lets a changing tool run without asking. A change has to be filed as a task. Which tools read is what the service itself says (`readOnlyHint`), so this is as good as the service's own marks; a tool the user turned off or wants to approve stays that way. Tools a plugin gives its worker without `defineConnector` aren't held to this. FIX-3589

- 195771b: Workstation removes the worktrees of finished coding tasks by itself (FIX-3505). Each time a coding task ends, it takes back that user's worktrees whose tasks and follow-ups all ended at least a day ago, whose branch merged or has no commit of its own, and which hold nothing uncommitted. Files git ignores go with it only when they are output something makes again (`node_modules`, `dist`, `.next` and the like); a worktree holding any other ignored file, a design mockup say, is kept. Unmerged work and anything it can't tell is kept. The branch and the coding agent's conversation stay, so a retry, a follow-up or a message makes the worktree again in the same place and goes on, and a removed run's changes still open.

  Another app turns it on with the `harnesses` kit's `removeWorktrees: { afterMs }`; without it, every worktree is kept, as before. `removeMergedWorktrees` takes `finished` (whether whoever a worktree was made for is done with it), `takeUnchanged` and `removal`, and a host's `remove` takes `confirm`, asked under its locks just before anything is removed, and `keepHarnessState`. `readRunCommits` takes `head`, a ref to read instead of the checkout's.

  Docs: `packages/harness-manager/README.md` (`removeWorktrees`), `packages/workspace/README.md` (`removeMergedWorktrees`, `remove`), `packages/workstation/README.md` (finished worktrees).

- ede486d: Hiring or editing a worker takes a listed Anthropic model with its version spelled either way (`5-6` or `5.6`), as model calls already do (FIX-3430). Other makers' ids, and ids that name a gateway, match only as listed.
- d8a14f3: The `inbox` view lists what a standard worker asks the user on an app that writes no worker inventory (FIX-3421). It read the worker flows from the inventory and the user's own workers alone, so without an inventory a standard worker's question or approval in conversation was left out, and one that held a task said it couldn't be answered. The roster names each standard worker and its flow, so the view reads them there too.
- 97d5158: In every conversation in Workstation, an `@` now offers teammates and the things your plugins hold, such as notes (FIX-3580). Pick one, and its text goes to the teammate with your message, and the message keeps a link that opens it. ⌘K finds the same things by name. A plugin offers its items with the new `mentions` slot: a title, the page that opens one, and two views, one to find them and one to read one. Those views need a flow that holds only resources marked `userVisible`; otherwise Workstation turns the plugin off at its start and says why. `UseInConversation` from `@flow-state-dev/workstation/plugin-ui` puts _Use in a conversation_ on an item's own page.

  A message's file can carry a `source` (`FileSource`: `page`, `item`, `title`) that says which of an app's own items it was made from. The DevTool marks a session's resources that aren't `userVisible` as internal.

  Docs: apps/docs/docs/catalog/starters/teammates-plugins.md lists the `mentions` slot and `UseInConversation`, with one example of the two views in a flow of their own.

- b9a53d7: A coding task filed before what a coding task takes last changed keeps running (FIX-3543), including when an event about its pull request wakes it. Before, any change to the task input's declaration, even a reworded field description, refused every task filed earlier with `task_outdated` at its next claim, and each refusal spent the task's retries.

  Today's rules decide whether a stored coding task still fits, whatever declaration it was filed under. Before its first run, a claim refuses a field a coding task doesn't take, an issue that isn't a tracker issue, or a place to work the app won't take. At every claim it refuses a mode the app no longer has or a mode whose required input is missing. A model its agent no longer lists runs on the agent's default, as before. A task that already started is never ended by a rule that changed after it started.

  A task filed under an earlier declaration that names a wider place than the app's default (the user's current branch, or a pull request) starts only if it carries the user's yes to what the app asks today. Otherwise it is refused as `approval_needed`: file it again to be asked.

  These refusals, and `task_outdated` for a task the coding flow never checked, now end the task on that attempt instead of spending its retries, and say how to carry the work on: file a follow-up with `createTask({ followUpOf })`, or file the task again. The same goes for any worker flow that declares its task input: a stored input that no longer parses ends its task on the first attempt, and the refusal says to file a follow-up. A refusal from the flow's own filler at claim is still an ordinary failure that a retry may clear.

  `isCheckedCodingTask(task)` is now true for a task the coding flow's filing check wrote under an earlier declaration too, so a reader of stored coding tasks reads that task's `mode`, `issue` and `pullRequest` as filed. It says the fields were checked when filed, not that the task still fits today's rules: the claim decides that.

  Docs: apps/docs/docs/reference/kits.md (the `task_outdated` and `isCheckedCodingTask` paragraphs under the harness kit's task input).

- 6f6579d: A new package, `@flow-state-dev/work-items`, keeps one shared record for each piece of work that lives somewhere else, such as a pull request: `defineWorkItemType` describes a kind of work, the `workItems()` kit goes beside `workforce()`, and `openWorkItem` makes or finds the record from any task (FIX-3481). The record outlives the tasks and sessions that work on it, anyone in the organization can read it and look at the source again, and it closes only when its source says so.

  A type gives `look`, a block that takes `lookInputSchema` and answers a `LookAnswer` (the facts, or `failed` and a sentence), and `accept`, a block that takes the facts and answers an outcome or null. Any flow reads an item with `readWorkItem`, from a block that declares `workItemResources`. A page shows one with `workItemView` and looks again with `lookAtWorkItem`, from `@flow-state-dev/work-items/browser`.

  Docs: `packages/work-items/README.md` (new: `defineWorkItemType`, `workItems`, `openWorkItem`, `readWorkItem`), reference/kits.md, reference/glossary.md (_Work item_)

- f609093: Workstation's right panel shows the Routines tab only on a teammate that can save routines of its own (FIX-3557). Each entry of `roster()` says so as `managesRoutines`: true when the worker's flow carries the routines mixin, which gives every worker on it the routine tools.
- 3ae1058: Workstation asks your own key first, then OpenRouter, then Vercel, and moves to the next one for the same model when an account is out of budget; Settings holds the order and the backup models, and a reply says when another account answered (FIX-3430). Helper calls run on a small model from the first account in that order. Workforce's `hire` checks take the app's `routeOrder`.
- 18b47f7: When a worker is fired or can no longer run, its conversation says which finished tasks it couldn't be told about. A task filed without a title is now named there by its short title, as everywhere else, instead of by its whole brief (FIX-3400).
- Updated dependencies [3786ce5]
- Updated dependencies [da6920a]
- Updated dependencies [fa896c5]
- Updated dependencies [2189e5d]
- Updated dependencies [a83d72e]
- Updated dependencies [bd1d6dc]
- Updated dependencies [1ccc610]
- Updated dependencies [de92161]
- Updated dependencies [383b010]
- Updated dependencies [7c4df4c]
- Updated dependencies [f6c8a58]
- Updated dependencies [71c47a9]
- Updated dependencies [5d98eea]
- Updated dependencies [226bb84]
- Updated dependencies [aa6d125]
- Updated dependencies [4a09c9a]
- Updated dependencies [eec6b94]
- Updated dependencies [6f10f68]
- Updated dependencies [af4fbf4]
- Updated dependencies [acb70ec]
- Updated dependencies [98336be]
- Updated dependencies [664355e]
- Updated dependencies [216d15e]
- Updated dependencies [54ece8e]
- Updated dependencies [ee0f09a]
- Updated dependencies [42dfbfa]
- Updated dependencies [da7293a]
- Updated dependencies [d68c099]
- Updated dependencies [6314ccd]
- Updated dependencies [216d15e]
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
- Updated dependencies [74af4a9]
- Updated dependencies [b63f512]
- Updated dependencies [36f1eb1]
- Updated dependencies [6aa1e8f]
- Updated dependencies [4cda6f5]
- Updated dependencies [56bd242]
- Updated dependencies [3335c1d]
- Updated dependencies [6d7af91]
- Updated dependencies [d724a93]
- Updated dependencies [c57fced]
- Updated dependencies [e3a18b6]
- Updated dependencies [7f92d7c]
- Updated dependencies [18e1868]
- Updated dependencies [195771b]
- Updated dependencies [af9dcfb]
- Updated dependencies [54f0930]
- Updated dependencies [cf8632d]
- Updated dependencies [1cc5e5a]
- Updated dependencies [51fadb2]
- Updated dependencies [6fe9aa3]
- Updated dependencies [97d5158]
- Updated dependencies [4714f6a]
- Updated dependencies [354c6ec]
- Updated dependencies [e2af370]
- Updated dependencies [c2f69fb]
- Updated dependencies [7c58d74]
- Updated dependencies [4cda6f5]
- Updated dependencies [c339072]
- Updated dependencies [31b8225]
- Updated dependencies [ddaf170]
- Updated dependencies [a31e9ce]
- Updated dependencies [2e1b3ec]
- Updated dependencies [f18e0de]
- Updated dependencies [ed7e95c]
- Updated dependencies [3efc5a5]
- Updated dependencies [1f57d63]
- Updated dependencies [a006454]
- Updated dependencies [244d8f9]
- Updated dependencies [ad2ea49]
  - @flow-state-dev/engine@0.9.0
  - @flow-state-dev/client@0.8.0
  - @flow-state-dev/react@0.8.1
  - @flow-state-dev/core@0.9.0
  - @flow-state-dev/workspace@0.8.0
  - @flow-state-dev/tools@0.6.0
  - @flow-state-dev/projects@0.2.0
  - @flow-state-dev/orchestration@0.10.0
  - @flow-state-dev/scheduled@0.5.2

## 0.6.0

### Minor Changes

- 858493a: A hook is placed as a block (FIX-3196). Place a point with the verbs any block uses, `.tap(h.block)`, `.sideChain(h.block)` or `.step(h.block)`, or with `h.handler({ execute(input, ctx, { fills, hook }) })` for a placement that decides; `hook(fill, value)` runs one of the placement's fills as a traced child of the hook block. Fills still come from the placing block's `hooks` config, then its `uses` mixins, then kits, in that order; `.at(name)` now names the hook block (`h.block.as({ name })`, or `name` on `.handler()`).

  - **`outputSchema` on `defineHook`.** A hook whose fills answer: every fill's output is checked against it, and `h.block` returns its one fill's answer, or `outputSchema.parse({})` when nothing fills it. Two fills on that default block, or none with a schema that can't parse `{}`, are refused as the flow is built.
  - **A failed fill** writes one `warn` to the request's logger and its own trace node shows failed. With several fills the rest still run and the hook block succeeds; with one, the hook block fails, and `.rescue()` on the step recovers it.
  - **Removed, each refused by name:** a sequencer's `.hook()` and its `alongside` and `rescue` options, a handler's `declares`, `ctx.hook()`, and the `HookDeclarationOptions`, `HookRescue` and `HookDeclarationInput` types. Move `.hook(h)` to `.tap(h.block)`, `.hook(h, { alongside: true })` to `.sideChain(h.block)`, and a handler that called `ctx.hook(h, value)` to `h.handler()`.
  - **New types** on `@flow-state-dev/core` (and `/hooks`): `HookDefinition` (now with `outputSchema`, `block` and `handler`), `HookInput`, `HookPoint` (a hook's identity and schemas, as a kit's `HookSlotFill` carries it), `HookBlock`, `HookPlacement` (the `{ fills, hook }` an `execute` gets), `HookAnswer`, `HookHandlerConfig` and `HookHandlerBuilder`.
  - Workforce's `answerStarted` fills follow the default rule: with several fills, one that throws is logged and no longer fails the turn. A request suspended before this change runs its hook fills again on resume.

  Docs: packages/core/README.md gains the hook types above. The hooks page (FIX-3133's, written at release) describes placing a hook as a block, `h.handler()`, `outputSchema` and the failure rule; the Mixins reference's `hooks` preset field says "places" for "declares".

- 9576300: A kit fills hooks: a `hooks` slot puts blocks on named points in every flow the kit installs (FIX-3135).

  - **`slot.hooks({ point: hook, ... })`** declares a kit slot of hook fills. The kit's factory gives one slot key per point (`workforce.slots.hooks.taskSettled`), and `.at("<block>")` before the point narrows a fill to the one declaring block with that name (`workforce.slots.hooks.at("task-settled").taskSettled`). An app fills it with `fill: { [workforce.slots.hooks.taskSettled]: [notify] }`; another kit through `contributes`. Each point's fills run in install order, the app's last, after the declaring block's own fills. A fill of a point the slot doesn't take, or of the slot whole, is refused at construction, naming it. `.at(name)` that matches no declaring block in a flow, or more than one (block names can repeat), is refused as the flow is built, naming the blocks; `.at()` on `requestStarted` or `requestFinished` is refused, since the request raises them, not a block. `HooksSlot`, `HookSlotFill` and `HookSlotKeys` are exported.
  - **`orchestration.taskSettled`**: a filer is hearing a task's ending, and its notice is being settled. An app fills it through a kit's hooks slot by its key (`workforce.slots.hooks.taskSettled`); the hook object is framework-internal. `taskSettledEntry` raises it after the notice is taken and before the flow's block, with `{ notice, task, board }`, in a step named `task-settled`. Its fills wait, and one that throws fails the step, so the notice stays owed and is sent again. An ending no conversation hears raises nothing: it reaches the board's `onUndeliverable`.
  - **The workforce kit's `hooks` slot** takes `requestStarted`, `requestFinished` and `taskSettled`, on every worker flow, built-in or the app's own (any flow that spreads `installation.session()`). Workforce's own fills run first on each point: a user's message on a worker's `respond` door is marked a user's turn, the app's declared routines are seeded when a worker request ends, and a task that failed for good is reported to the Error Reporter and its subscriptions end as its conversation settles the notice. A custom worker flow no longer marks its door: its `respond` door is marked for it, and a door tapped with the old mark step should drop the tap. An answer point is not in this slot: add a mixin to `workforce.slots.uses` instead.
  - **The devteam EM** takes the tasks that finished while it answered in the same request as a user's line, as the built-in agent flow does.

  Docs: packages/workforce/README.md (the kit's `hooks` slot: its three points, what Workforce's own fills do on each, `.at()`, and that a custom worker flow's door is marked for it) and the kits reference page in apps/docs (the `hooks` slot, `slot.hooks`, `.at()` before the point and its refusals), beside the hooks story FIX-3133's changeset carries; the orchestration page that documents `taskSettledEntry` gains `orchestration.taskSettled`, the `{ notice, task, board }` a fill takes, and that it is filled through a kit's hooks slot.

- ff7969e: A worker's settings take `delegatesExcept`: ids of workers it can't hand tasks to, whatever its `delegates` or a conversation's own list says (FIX-3295). With `delegates: all`, it keeps every later hire and leaves out the ones you name. It applies on the next filing, in open conversations too, and adding an excepted worker to one conversation is refused by name.

  - Asking for a conversation's delegates (`listDelegates`, or the delegates view) no longer copies the worker's list into the conversation, so a later change to the worker's `delegates` reaches it. Adding or removing a delegate still does.
  - `delegates` and `delegatesExcept` are always on a worker's `roster()` settings, on any flow.
  - A worker flow that writes its own settings schema, rather than extending `workerConfigSchema()`, must accept `delegatesExcept`; without it the app refuses to start, naming the key.

  Docs: the `WORKER.md` reference and the Workforce delegates page.

- 1e37284: The agent flow's answer options are hooks, and memory needs no second half (FIX-3134).

  - **Breaking: `afterAnswer` and `beforeAnswer` are removed**, and refused by name. Use `hooks: { answerCompleted: [block] }` and `hooks: { answerStarted: [block] }` on the agent options (`defineAgentWorkerFlow`, `workforce({ agent })`, `coordinator.agent`). They run where the old options ran: `answerStarted` before the answer, waited for, with the turn's input; `answerCompleted` after it, alongside, with the answer text, never failing a conversation turn, and failing a task attempt unless the task's result goes to the conversation. An app's own history summary goes on `hooks: { answerStarted: [earlier.fold] }`.
  - **Memory is listed once.** `uses: [mem.mixin.with({ ... })]` reads and records each answer; drop `afterAnswer: mem.captureFromItems`. `.with({ capture: false })` keeps memory read-only.
  - **A worker file naming a preset that carries hooks** (memory's `capture`) is refused at the mint: the app turns it on or off where it lists the mixin.

  Docs: _Workforce_ (the memory section: list memory once, no `afterAnswer`, "stays empty" no longer applies) and the Workforce reference's agent options (`hooks` in place of `afterAnswer` and `beforeAnswer`).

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

- ec17d9d: **Breaking: capabilities are now mixins (FIX-3256).** `defineCapability` is `defineMixin`, and a block reads a mixin's fns at `ctx.fns.<name>` instead of `ctx.cap.<name>`. Nothing else changes: blocks still list mixins in `uses`, configure them with `.with()`, and a mixin's helpers are still declared under `fns`. There is no alias, so update every import and call:

  - `defineCapability` → `defineMixin`; `@flow-state-dev/core/capability` → `@flow-state-dev/core/mixin`.
  - Types: `DefinedCapability`, `ConfiguredCapability`, `CapabilityRef` → `DefinedMixin`, `ConfiguredMixin`, `MixinRef`, and every other `Capability` type the same way (`CapabilityConfig` → `MixinConfig`, `InferCapabilitySessionState` → `InferMixinSessionState`, …). The type of `ctx.fns` is `InferMixinFns`.
  - Shipped mixins drop `Capability` for `Mixin`: `createMemoryCapability` → `createMemoryMixin`, `workingMemoryCapability` → `workingMemoryMixin`, `createBashCapability` → `createBashMixin`, `createMcpCapability` → `createMcpMixin`, `createTaskBoardCapability` → `createTaskBoardMixin`, `createWorkforceCapability` → `createWorkforceMixin`, `attachmentsCapability` → `attachmentsMixin`, `createClaudeCodeAgentCapability` → `createClaudeCodeAgentMixin`, `createCodexAgentCapability` → `createCodexAgentMixin`, `createCursorAgentCapability` → `createCursorAgentMixin`, and the rest, with their option types (`*CapabilityOptions` → `*MixinOptions`).
  - The renamed root exports, by package: memory `createWorkingMemoryMixin`, `workingMemoryMixin`, `createEpisodicMemoryMixin`, `episodicMemoryMixin`, `createSemanticMemoryMixin`, `semanticMemoryMixin`, `createDigestMemoryMixin`, `digestMemoryMixin`, `EpisodicMemoryMixinConfig`, `SemanticMemoryMixinConfig`, `DigestMemoryMixinConfig`, `MEMORY_MIXIN_PRESETS`, `MemoryMixinPreset`; orchestration `createTaskToolsMixin`; workforce `createWorkforceMixin`, `WorkforceMixinOptions`, `createRoutinesMixin`, `consultSessionsMixin`, `CONSULT_SESSIONS_MIXIN`, `hireWorkersMixin`, `sourceReadMixin`, `SourceReadMixinOptions`, `mcpCredentialsMixin`, `projectMcpMixin`, `PROJECT_MCP_MIXIN`, `ProjectMcpMixinOptions`, `projectWorkspaceMixin`, `PROJECT_SOURCE_MIXIN`, `WorkerMixinSelection`; harness-manager `harnessReadinessMixin`; claude-code `createClaudeCodeWorkspaceMixin`, `ClaudeCodeWorkspaceMixinOptions`; codex `createCodexAgentMixin`; cursor `createCursorAgentMixin`.
  - A board's and a memory system's handle is `.mixin`, not `.capability`: `uses: [board.mixin]`, `uses: [mem.mixin.with({ recall: false })]`.
  - A worker file picks presets under `mixins:` instead of `capabilities:`, and a stored worker's settings carry `mixins`.

  Store adapters keep their `capabilities` slots, and `GET /capabilities` and `PushCapability` are unchanged.

  Docs: every page that shows `defineCapability`, `ctx.cap`, a `*Capability` export or a worker's `capabilities:` key; the Capabilities concept, reference and "write a capability" pages become Mixins pages; packages/memory/README.md, packages/orchestration/README.md, packages/workforce/README.md, packages/harness-manager/README.md, packages/claude-code/README.md, packages/codex/README.md, packages/cursor/README.md

- ba85a12: Every pull request a coding task opens can be reviewed to its merge by one workstream (FIX-3315).

  - **`pullRequestWorkstream({ review, github })`** (workforce) is a workstream of three milestones: `reviewed` (your `review` act reviews the current head), `checksGreen` (the head's required checks, as a whole, each a check run or a commit status) and `merged`. A push goes back to `reviewed`, three rounds at most; then the user picks one more round or stop, with a note. A close unmerged ends it. Its judges read GitHub as the user; an event only says when to look again.
  - **`followPullRequest({ workstream })`** opens it, by key, in the session that recorded the pull request, for a run that works a task, with its own follow of reviews, checks, pushes and the close from any sender. The task's own follow is unchanged. The workstream steers the task only at the cap and with the user's answer. A failed or cancelled task's workstream ends not done.
  - **`workstreamMessages(installation)`** is the workstreams kit's `onMessageReceived` for a Workforce app; `githubTrustedReviewers().follow(github, { workstream })` passes it through.
  - **`pullRequestWorkstreamKit({ review, github, installation })`** is the workstream with the workstreams kit that serves it, for a host: install `kit` after the workforce kit and pass `workstream` to the follow.
  - **GitHub events:** a pushed pull request is a `push` event, from the webhook's `synchronize` and from the poll (once per head).
  - **Workstreams:** a verdict may move to `"end"` (ended, not done); a milestone's `answers` lists what the user may answer; `onQuestion` and `onAnswer` are told each question and answer; `end` while the user is asked takes the question out of the Inbox.
  - **Teammates:** `pullRequestReview` on the host turns the workstream on.

  Docs: apps/docs/docs/build/workstreams.md (a section, "Reviewing every pull request"); packages/workforce/README.md (the Pull Request workstream's exports)

- b184af8: Kits and plugins add short, signed lines to a worker's instructions through slots its `WORKER.md` declares (FIX-3329).

  - **`instructionSlots:` in `WORKER.md`.** A map of slot name to a one-line title: `instructionSlots: { workers: "Workers your plugins add" }`. Teammates' coordinator declares `workers`.
  - **Filling a slot.** A plugin adds a file at its worker's path plus `slots/<slot>.md` (`workforce/teams/<team>/workers/<worker>/slots/<slot>.md`); a kit fills `workforce.slots.instructionFills` with `{ worker, slot, text }`. At most 250 characters, folded to one line; a longer or empty fill stops the start, naming who gave it. A fill for a slot the worker doesn't declare stops the start too; a fill for a worker the app doesn't have is skipped with one warning line.
  - **What the worker reads.** Each filled slot, after the worker's own instructions and before the user's additional instructions: the slot's title as a heading, one line saying the lines come from installed kits and plugins, then `- From <author>: <text>` per fill. A slot nothing fills draws nothing, so the prompt is unchanged.
  - **The author is the slot merge's.** `slot.list(schema, { authored: true })` hands each entry to the kit's install as `{ author, value }`: `kit "<name>"` for a kit's `contributes`, `the app` for the app's `fill`, `plugin "<name>"` for a plugin's file, and `the user folder` or `the working folder` for a scope folder's own file. An entry can't name its own author. `AuthoredEntry` and `AuthoredListSlot` are exported from `@flow-state-dev/core`. `authored` on a keyed slot is refused.

  Docs: the worker-file page gains `instructionSlots:` and the `slots/` file; the plugins guide gains filling the Teammates coordinator's slot; the kits reference gains `authored` on `slot.list`.

- c1d353a: Message boards (FIX-3318): two workers that tell each other things share one board, and each reads it from its own side.

  - **A `tell` to a worker by id goes on the pair's message board**, created on first use. It lands in the recipient's own session on the board (a worker session whose readonly `messageBoardId` names it, at a derived id, opened by the message), never in either worker's long session. An answer to a message on a board goes on that board. `to: { task }`, a `{ session }` on no board, and a task session's message to the worker that filed it land where they did. A `{ session }` that is on a board takes the message onto that board, from a worker on it only (`not_a_member` otherwise).
  - **Its messages are the message log's rows.** Each row gains `messageBoardId`, and an answer posted only on the board is marked `boardOnly`. A turn on the board reads the board's latest messages; `hireWorkforce`'s `messages.boardWindow` sets how many, 20 by default.
  - **A turn on the board reads the window from its side**: its own messages as the assistant's, everyone else's as the user's, named `From <worker>:`; the message it was woken by is its input. Its final text goes on the board as its answer, a row that wakes no one. The session keeps its tool calls to itself. The turn keeps its flow's `uses` and `tell` (a turn answering a question its sender waits on gets no `tell`), and gets no task tools, delegate tools, `askUser` or `askSession`. `MessageReceived` gains `board`, and `receivedMessagePrompt` says the reply goes on the board.
  - **An app can name its own sessions.** `hireWorkforce`'s `messages.resolveSession(ctx, session)` (the workforce kit's `messages` too) turns the session a `{ session }` target names into an id, so a model can use the app's word for a session instead of an id; the default returns it as given. What it returns is checked as any `{ session }` is, so a name it doesn't know is refused (`no_session`). `SessionResolver` is its type.
  - **The sender is the server's.** `tell` refuses `from`, `sender` and `fromSession` by name (`sender_is_the_server`), and nothing is sent.
  - **`WorkerSessionCriteria` gains `messageBoardId`.** A session on a board is one of its worker's sessions but not one of the user's conversations: `workerConversations` and the worker sessions view leave it out. A create naming `messageBoardId` is refused; only a message's dispatch opens one.

  Docs: the Workforce messaging page says a tell between workers goes on their message board and how each reads it, adds `sender_is_the_server` and `not_a_member` to the refusals and `messages.boardWindow` to the limits; the glossary page adds _Message board_, _A session's message board_ and _Board_ (task board or message board, always qualified).

- a9a7178: A task that isn't moving says so one way: its status is `waiting`, and its holds say on what (FIX-3301). A task stores its status in the words apps show, `queued`, `running`, `waiting`, `done`, `failed` and `cancelled`, with no second word beside it.

  - **The stored words change.** `pending` is `queued`, `in_progress` is `running`, `completed` is `done` and `errored` is `failed`. `held` is gone as a status: a task filed with `held: true` is `waiting` on its release, and a release puts it `queued`. `listTasks`' status filter, `updateTask`'s `status` (`"waiting"` holds a filed task, `"queued"` releases it) and `TaskBoardCounts`' keys take the new words. The change kinds and a notice's endings (`completed`, `errored`, `held`, `released`, …) keep theirs.
  - **`keptOpenBy` is gone.** A task whose turn ended on work it filed is `waiting` on a `children` hold; one whose request stopped is `waiting` on that stop's hold; one owed a turn for a steer is `queued`, and the next claim takes it, so it is never left open with nothing to run it. A collection's `setKeptOpenBy` is `parkTurn(id, on)`, and a park or take-up that moves the status publishes a `task-change` item with `kind: "parked"`. Every `waiting` task has at least one open hold; the board's own (`release`, `children`, `suspended`) have `source.kind: "board"` and never reach the Inbox. A filing that asks for `status: "waiting"` with no hold is refused. `waitsForRelease(task)` from `@flow-state-dev/orchestration/tasks` says whether a task waits on its filer's release.
  - **The task view reads the stored status.** `TaskView.state` and `TaskViewStatus` are gone: a view's `status` is the stored one, and _waiting on you_ is its `hold`. Harness Manager's coding board rows and Teammates' task signals read `status` too.
  - **A model's release follows the filing rule.** `updateTask({ id, status: "queued" })` on a held task with no assignee gives it to the board's one worker, or is refused `no_taker` naming who can take it, and the task stays `waiting`. An action's caller releases as before.
  - **A row stored under an old word is refused by that word** (`unknown-status`): nothing claims it and every write declines. Boards written before this change start fresh.

  Docs: the items and task-collections references list `parked` among a `task-change` item's `kind` values; the task-board page's status table and the _Hold_ glossary entry take the six words and the holds that say why; `keptOpenBy` leaves the task-board, background-work and task-collections reference pages.

- 2b83ae3: Projects move out of Workforce into `@flow-state-dev/projects` (FIX-3312).

  - **Import project names from `@flow-state-dev/projects`.** The project collections (`defineProjectsCollection`, `definePrivateProjectsCollection`, `defineProjectFilesCollection`, `definePrivateProjectFilesCollection`, `PROJECTS_RESOURCE`, `PRIVATE_PROJECTS_RESOURCE`, `PROJECT_FILES_RESOURCE`, `PRIVATE_PROJECT_FILES_RESOURCE`, `projectFilesPrefix`, `NO_PROJECT_ID`) and their schemas (`projectFileSchema`, `projectVisibilitySchema`, `ProjectFile`, `ProjectVisibility`, `ProjectResourceState`); `defineProjectBlocks` and its write schemas (`createProjectInputSchema`, `setBriefInputSchema`, `setBriefOutputSchema`, `setChecksInputSchema`, `setChecksOutputSchema`, `setMcpServersInputSchema`, `setMcpServersOutputSchema`, `setRepositoryInputSchema`, `setRepositoryOutputSchema`, `CreateProjectInput`, `SetBriefInput`, `SetChecksInput`, `SetMcpServersInput`, `SetRepositoryInput`); the reads (`readProject`, `listProjects`, `readProjectInputSchema`, `listProjectsInputSchema`, `listedProjectSchema`, `ReadProjectInput`, `readProjectFilesInputSchema`, `readProjectFilesOutputSchema`, `ReadProjectFilesInput`, `ReadProjectFilesOutput`); `projectTools` and `listedForCodingSchema`; MCP server names (`isMcpServerName`, `checkedMcpServers`); the connector keys (`mcpCredentialsMixin`, `defineMcpCredentialsCollection`, `MCP_CREDENTIALS_RESOURCE`, `MCP_CREDENTIALS_PREFIX`, `mcpCredentialSchema`, `McpCredential`, `mcpCredentialProblem`, `connectorKeyStatuses`); `ProjectRefusedError`, `projectRef` and `parseProjectRef`, `linkedProjectOf`, `projectCoordinatorTools`, `PROJECTS_FLOW`, `PROJECTS_PATTERN`, `CONNECTOR_KEYS_PATH` and `PROJECT_STATE_KEY`. Workforce no longer exports them, at any path.
  - **A browser component imports them from `@flow-state-dev/projects/browser`**: `projectRef`, `parseProjectRef`, `ProjectAddressRef`, `checkRepositoryView`, `projectSetupView`, `projectsResource`, `privateProjectsResource`, `projectResourceStateSchema`, the keys above and the `ProjectSetup` and `ConnectorKeyStatus` types. `@flow-state-dev/workforce/browser` no longer has them.
  - **What runs a project's work stays in Workforce**, with the same names: `projectWorkspace`, `projectWorkspaceMixin`, `projectMcpTools`, `projectMcpMixin`, `projectChecks`, `projectScreenshots`, `projectSourceMixin`, `projectSourceTools`, `setWorkProjectAction`, `setWorkProjectTool` and `defineSetWorkProjectBlock`.
  - Stored projects, their files and each user's keys keep their keys and shapes: nothing is migrated.
  - `@flow-state-dev/core/helpers` gains `collectionAt`, `retryOnConflict`, `isAlreadyExists`, `isConcurrentModification` and `isResourceDeleted`, which both packages read.

  Docs: catalog/workforce/projects.md, and packages/projects/README.md (a new README, from the names above)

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

- 27191fb: A session field is written once, when the conversation opens, and hand-overs still carry it down (FIX-3351).

  - **Removed:** `written` on a session field, `fields` on a message to a worker, `settingsOnSave` on a worker flow entry, and `followUp` and `fromFile` in a task-input hook. A choice that changes mid-conversation belongs on the worker's settings or on the task.
  - **`retiredSettings` can say when a stored value still matters:** `{ name, drops }` ignores the stored values `drops` accepts, and the rest are refused by name.
  - **`turnDelegates(installation, ctx)` answers who the running worker can hand work to now**, each with its roster entry, for an app's own prompt line about them.
  - **Removed from an inventory entry:** `doorTakesFields`. An app that Shift Manager reads still writes its inventory when it opens: put `inventoryWriterActions()` on an internal flow, then call `openInventory({ workers: inventoryWorkers(installation) }, …)`.
  - **The approval for a hire made in a conversation names the coding agent and the workers the hire can hand tasks to**, beside its flow and tools.

  Docs: the Workforce kit reference (session fields, worker flow entries, inventory), the hiring page and `packages/workforce/README.md`.

- f2f4217: A task filed from another task's turn names that task in `parent`, which replaces `filedByTask`, and `listTasks({ under: id })` lists the whole tree below a task (FIX-3302). A worker's own steps are now tasks filed for `"self"` on its board, replacing the `plan` ledger: rename `filedByTask` reads to `parent`, and file a step with `createTask({ assignee: "self", ... })`. `planned(turn, answerAgain)` now requires its answer-again source; a flow with none mounts its turn as it is, in place of `planned(turn)`. A Workforce task's brief carries the results of the tasks it depends on. In the engine, a same-value write against a row another request keeps writing no longer fails with `concurrent_modification`.

  Docs: apps/docs/docs/concepts/tasks-and-boards.md

- 45e409f: Open a session with some of its worker's tools turned off (FIX-3370): `startSession(worker, { disabledTools: ["createTask", "hire"] })`, or `createSession({ state: { workerId, disabledTools: [...] } })`. The model isn't offered them in that session and a call to one is refused. The worker's other sessions keep them, and so do your app's own actions. The list is set when the session opens and can't change. The `agent` and `coordinator` flows follow it.

  A generator takes a new `disabledTools: (input, ctx) => string[]`, which drops the named tools last, over its own `tools`, the ones mixins bring, `providerTools` and `search`. To offer the same on your own flow, declare `disabledTools` in its session state and return it there; a flow that doesn't ignores the state. A name that matches no tool turns nothing off and logs a warning.

  Docs: the Workforce sessions page gains "Turn tools off for a session"; the generator page gains the setting.

- 32cb32c: A worker's conversation keeps going past the model's context limit, and can be compacted on request (FIX-2174).

  - **The default history summary folds by size too.** Once the summary and the turns after its mark pass 100,000 tokens, by the token estimate, the oldest turns fold into the summary, so a few turns carrying large documents no longer fill the model's context before the 50-turn window would fold them.
  - **The fold runs beside the answer.** A folding turn's answer starts at once instead of waiting for the summary call; the request ends once its fold has. The default fold now starts after the `answerStarted` hooks rather than before them, so an app's own fold on `answerStarted` runs first.
  - **An overflow is recovered.** When the answer's first model call passes the model's context limit, every earlier settled turn is folded into the summary and the answer runs once more. An overflow after a tool ran, or on that second run, fails the turn with `context_length_error`, so no tool runs twice.
  - **A `compact` action** on the agent and coordinator worker flows (`COMPACT_ACTION`), input `{ instructions?: string }`. It folds every settled turn into the summary, hands the instructions to the summarizer, and returns the summary's view (`throughRequestId`, `complete`, `folds`, `foldsBy`). It runs once the turn in flight ends. Stored items are never deleted.
  - **`defaults: { historySummary: false }` turns all of it off**: no budget fold, no retry, and `compact` is refused, saying the summary is off. A worker flow whose app brought its own summary refuses `compact` too.

  Docs: reference/workforce.md → _Conversation window_ (the 100,000-token default, the fold beside the answer, the overflow retry, the `compact` action), reference/worker-md.md (`defaults.historySummary` also turns these off), and the workforce README (`packages/workforce/README.md`: `COMPACT_ACTION`).

- 5083980: A worker flow declares three entry points, and `workerFlow` installs its task board (FIX-3303).

  - **Three entry points.** A `workerFlow` build gets `(installation, taskBoard)` and returns the flow's definition with `onMessageReceived` (another worker's message), `onTaskReceived` (a task for this worker, a turn or an entry `workerTaskEntry` built) and `onTaskSettled` (a task this flow filed ended) beside its actions. `workerFlow` defines it with the session's task board installed: the task actions, the board's views, its internal entries and the task entry. The flow's turns compose `taskBoard.tools`; its own blocks reach the board with `taskBoard.tasks(ctx)`, `taskBoard.planned` and `taskBoard.triggerPass`. With no `onTaskSettled`, an ending lands as a line and wakes no turn. Its roles are read from what it declares, so `roles` beside a definition is refused. A misspelled entry point, an `onTaskReceived` under `task.actions`, or a piece the board installs declared by hand is refused by name.
  - **`work` is now `onTaskReceived`.** The task entry's old name is refused by name at hire.
  - **Removed:** `defineSessionBoard`, `SessionBoard` and `SessionBoardOptions` (declare the entry points instead), and orchestration's notice policy (`decideNotice`, `NoticePolicy`, `NoticeDecision`). A retried ending still runs the board, and a waited-on ending still resumes its filer.
  - **Registration refuses a worker whose `delegates:` names no worker that takes tasks**, on a flow that runs a task board, naming the worker and the list.
  - **The entry points, by name:** `WORKER_ENTRY_POINTS` lists them, `WorkerEntryPoint` is one of them, and `WorkerFlowEntryPoints` types a definition's three. `WorkerTaskBoard` is what a build's `taskBoard` holds.
  - **One board name:** `WORKER_TASK_BOARD_ID` (`"tasks"`), from `@flow-state-dev/workforce` and `/browser`, replaces the literal.
  - **Renamed so a public name says which board:** `filingConversationBoard` → `filingTaskBoard`; orchestration's `createCheckBoard` → `createCheckTaskBoard` and `TaskToolActionsBoard` → `TaskToolActionsTaskBoard`; harness-manager's `SessionDoorBoard` → `SessionDoorTaskBoard`, `runBoardSegment` → `runTaskBoardSegment`, and the session door's `board` option → `taskBoard` (the old option is refused by name).

  Docs: packages/workforce/README.md (`workerFlow((installation, taskBoard) => ({ ... }))` with its three entry points, `WORKER_ENTRY_POINTS`, `WorkerEntryPoint`, `WorkerFlowEntryPoints`, `WorkerTaskBoard`, `WORKER_TASK_BOARD_ID`, `filingTaskBoard` for `filingConversationBoard`, and `defineAgentWorkerFlow`, which builds the built-in `agent` flow for an app that registers its own copy under `workerFlows`) and packages/harness-manager/README.md (`SessionDoorTaskBoard`, `runTaskBoardSegment` and the session door's `taskBoard` option, for their old names); the workers guide's custom worker flow page takes the three entry points and `workerFlow((installation, taskBoard) => ({ ... }))` in place of `defineSessionBoard` and its spreads; the reference tables for worker roles and task tools drop `defineSessionBoard` and name `workerFlow`, `onTaskReceived` and `WORKER_TASK_BOARD_ID`; the task-collections reference drops the notice policy.

- e3bfe8e: A chain of worker messages is checked for loops instead of stopping at 6 (FIX-3159).

  - **The loop check.** Each time a chain of worker messages with no user in between fills a window of 6, the next `sendMessage` call (plain or `wait: true`) first asks a cheap model whether those 6 messages make progress: new information, a decision, a question or a result. Progress, and the workers go on. No progress, and the chain pauses: that send and every later one in the chain is refused `paused: …` until the user writes. A check that fails or answers nothing usable lets the send go. Each verdict and its one-line reason is kept on the chain's record and logged as `[workforce] loop check`. A `publish` never runs the check, but a chain it paused refuses it too.
  - **`messages.check: { model }`** on `hireWorkforce` and the workforce kit: the model the check runs on. Omitted, `intent/utility`.
  - **`messages.budget` defaults to 60**, up from 6. It stays the hard backstop: a chain stops there whatever the check says.
  - **A paused send's line** (`workforce:sent`) carries `paused: "no_progress" | "limit"` beside `refused`, and the refusal the model reads tells it the user sees a notice and not to repeat it.
  - **`conversationLines`** (react) reads a tool call as the line it wrote also when a block the tool runs inside it wrote that line, keyed by the call: a tool that is a sequencer.

  Docs: the worker messaging reference ("budget" and "When a message is refused") gains the loop check, `messages.check`, the new budget default and the `paused` code; the workforce README's `messages` options gain `check`.

- 9c27ccc: A worker says how apps offer it to you, with `userSession` in its `WORKER.md` or its settings at hire (FIX-3349): `ongoing` for one long-lived session, `as-needed` for a session per piece of work, or `none` for a worker whose work comes by task, routine or message. Left out, it is `as-needed`.

  - **Every roster entry carries `userSession`.** An app that lists workers to talk to leaves out the ones that say `none`. A worker on a flow that answers only inside a task, such as a coder, always reads as `none`, and any other value on one is refused by name.
  - **It is a default for the screen, and refuses nothing.** Any app or plugin can still open a session with any worker, or a second one, and a `none` worker still takes tasks and answers a message.

  Docs: the workers concept page, the Workforce and `WORKER.md` references, and _Delegating work_.

- e0e1f98: Workers have three verbs (FIX-3299): **tell** a teammate news, file a **task** for work a teammate can do, and **ask** a question that blocks: the user only what is theirs to answer, a teammate only a quick one.

  - **`sendMessage` is now `tell`.** The model's tool is named `tell`. It takes `to`, `text` and `inReplyTo`; delivery, the message log, the `workforce:sent` and `workforce:received` lines and the loop check are unchanged. A tell wants no reply and nothing waits on it. `SEND_MESSAGE_TOOL` and `sendMessageInputSchema` leave the package root with no replacement there; `TELL_TOOL` is on the browser entry.
  - **No reply request, no wait.** `replyRequested` and `wait` (with its `deadline`) are gone from the tool. A tell that passes either is refused by name, `tell_wants_no_reply`, and the refusal points at `createTask`: nothing is sent. The framework no longer sends an answer on a recipient's behalf when its turn ends, so a message log row has no `replyRequested` or `noAnswer`, and `MessageReceived` no longer carries `replyRequested`. A row's `deadlineAt` is set only for a sender that waits, which only `askSession` does.
  - **The task tools say who does what.** `createTask`'s description says a delegate's work (a fact, a lookup, copy) is a task for them; `askUser` says to ask the user only what no teammate or tool can answer, naming `listDelegates`.
  - **Teammates** files tasks: its lead worker files a fact or a lookup on researcher and copy on writer, tells only news, and asks the user with `askUser`, in their Inbox, only for what is theirs (a preference, a decision, a fact nobody on the team can reach). A message no longer shows a reply-requested chip.
  - **Shift Manager's** Messages surface notes a waited message by its `deadlineAt`.

  Docs: the Workforce messaging page and the worker messaging reference name `tell` and drop `replyRequested`, `wait`, the tell's "no answer" texts and its `reply_to_waiting` and `wait_unavailable` refusals (a tell never waits), adding `tell_wants_no_reply`; the page's "three ways to send" becomes tell, task and ask, and its figure of two ways to ask goes. The Teammates starter page says work is a task and a tell is news.

- e37a5d5: Workforce no longer has workstreams (FIX-3310). A project keeps its row, the project's members, its brief and repository, its project coordinator and its setup view; nothing opens, leads or reports on a workstream inside it.

  - **Removed:** `defineWorkstreamBlocks` and its `openWorkstream`, `updateWorkstream` and `editWorkstream` tools, `listLeads`, the workstream entry collections (`WORKSTREAMS_RESOURCE`, `PRIVATE_WORKSTREAMS_RESOURCE`, `WORKSTREAM_RESOURCES`, `WORKSTREAMS_PATTERN`, `workstreamEntryKey`), `parseWorkstreamEntry`, `projectProgress` and `STALE_AFTER_MS`, `workstreamReportView` and the roster flow's `workstreamReport` view, `workstreamOpenedEntry` and the `onWorkstreamOpened` entry, `WORKSTREAM_STATE_KEY`, `FILING_WORKSTREAM_STATE_KEY` and `WORKSTREAM_DELEGATE_ACTION`. `parseProjectRef` and `projectRef` stay, now from their own module.
  - **The project coordinator** reads its linked project with `readProject` (`{ project, visibility }`, no entries or progress) and keeps `setBrief`, `setRepository` and its routines. It no longer starts with a delegate per workstream.
  - **A filing that names `target` is refused** `target_unavailable`, naming the target, and nothing is filed. A filing with no `target` is unchanged, and so is a task routed to a session by `targetSessionId`.
  - **Stored data is abandoned, not migrated.** Workstream entries already in a store are no longer read, a session's leftover `workstreamId` is ignored, and a saved delegate record with a `target` acts as an ordinary delegate.
  - **Shift Manager:** a project has two tabs, Stream and Brief. Board, Workstreams, the sidebar's workstream list under a project and Jump to's Workstreams group are gone. The DevTeam profile opens no workstream at boot, `openLab` drops its `workstreams` option, and the Shift Coordinator's project tools are `createProject`, `setRepository`, `setBrief` and `listProjects`.

  Docs: catalog/workforce/projects.md

- 0fbd956: Workforce reads its folder from every folder an app names, and no kit owns a folder (FIX-3172).

  - **`directory` is gone, with no alias.** `defineKit` no longer takes `directory`, a kit's install is no longer handed `folder`, and `KitFolder` is removed. `workforce({ directory })` is a type error, and at runtime it is refused as unknown config. An app names its folders once instead: `createFlowState({ kits: [workforce()], folders: { scopes: [{ path: appRoot, scope: "folder" }], trusted: (root) => root === appRoot } })`, where `appRoot` is the folder that holds `workforce/`. With no `folders`, the kit reads no files.
  - **Many folders, one roster.** The workforce kit reads `workforce/` in every scope: the user's `~/.flow-state/`, the repo's `.flow-state/`, each enabled plugin, and the app's own folder. On one worker id the later scope wins (the repo over the user). A worker's skills and packages come from the folder its `WORKER.md` is in.
  - **A stray file no longer stops the app.** The claim pass that refused every unread file in a kit's folder is removed. A file under `workforce/` that no convention reads is now a line in the install report (stderr, and `getRuntime().installReport`), grouped by folder, and the app starts. Before, it stopped the app. A file that fails to load still stops it, named. A file in a worker's folder with no `WORKER.md` beside it stops it too.
  - **`createFlowState({ root })` is refused by name.** It only told a kit's own folder where to resolve, and no kit owns a folder now. Passing it throws, naming `folders`. Delete the line; a folder kits read goes in `folders.scopes`.
  - **One scope of each kind.** `folders.scopes` holding two scopes of one kind (two `folder` scopes) is refused at start, naming both paths.
  - **An app's own folder is read only where a slot reaches** (`workforce/`, for Workforce). The rest of the app is never walked. A `.flow-state/` folder and its plugins are read whole.
  - **New slots on the workforce kit**, one per convention: `workers`, `teams`, `skills`, `packages`, `resources`, `references`, and `code`. Each is filled from files and can be filled from code. When the app hands the kit its `generated` module, a code file `fsdev gen` registers that the module doesn't hold stops the app, saying "run `fsdev gen`".
  - **`@flow-state-dev/workforce/loader`** now exports `workforceFileSlots`, `assembleRoster` and `readWorkforceRoster(folders)`, which reads the roster with nothing hired. These replace `readWorkforceFolder`.
  - **A reference is served from the text read at start.** `ResourceDoc.filePath` becomes `text`, and an edit to a `references/` file reaches the app on its next start, not on the next request.
  - **`readSkillsDirectory` and `importSkillsDirectory` are removed from `@flow-state-dev/orchestration`.** They are replaced by `skillsFromFiles(files)`, which builds skills from files and reads no disk. To load a skills folder, list it with `listFiles` from `@flow-state-dev/engine/folder`, then pass the files to `skillsFromFiles`.

  Docs: the Workforce folder reference and the kits pages lose `directory`, and show `folders`. The stray-file rule changes from "stops the app" to "a report line". The skills guide swaps `readSkillsDirectory` for `listFiles` + `skillsFromFiles`.

- 1768743: Workgroups: the workers a workstream names talk on one message board of their own, each in a session of its own for it, so none of their long sessions fills up with the work (FIX-3311).

  - **`openWorkgroup`** (its options `members` and `start`) is a block a workstream's act composes. It opens `workgroup:<the workstream's session id>` with the owner's workers named, fixed at open, and files `start`, a task for one of them, on its filer's board with `target` naming the workgroup. A name not on the owner's roster is refused by name and nothing is opened; a repeat open reaches the same board and files nothing more, and of two opens at once one files it; when the first task's filing is refused, a later open files it; one naming other workers is refused `members_fixed`.
  - **Inside a worker's session on the board**, a `tell` or `askSession` to another worker in it, by id, goes on the workgroup's board, not the pair's. A turn there may put a question, file a task and tell, unless it is answering a question its sender waits on, so no wait chains. On a pair's board nothing changes.
  - **A task's `target`** names a workgroup the assignee is in: the filing resolves the assignee's session there, server-side, and the task runs in it. Any other `target` is still refused `target_unavailable`, and an assignee who isn't in the workgroup `not_a_member`. Such a task keeps its assignee: moving it to another worker is refused `assignee_fixed`.
  - Core: a `task` address's `{ by }` session policy may answer `{ id, state }`, creating the session at that id from that state when absent, as a `{ id, state }` dispatch target does.

  Docs: apps/docs/docs/build/workstreams.md (a _Workgroups_ section: opening one from an act, who is in it fixed at open, talking and filing inside it) and packages/workforce/README.md (`openWorkgroup`, its `OpenWorkgroupOptions`, and what it returns, `openedWorkgroupSchema` and `OpenedWorkgroup`).

### Patch Changes

- ea2acc6: A push to a followed pull request is reported when it lands before the next poll after a review or another event (FIX-3359). That head used to be missed, so it was never reviewed. For your own `SubscriptionProvider`: an `etags` key that starts with `#` is your own mark, and is now passed to `poll` while a delivery is owed too. Every other key is still held back then.
- 919bb50: _Edit teammate_ offers only the settings the teammate's flow takes (FIX-3423). Saving a _Preferred coder_ for Plugin Manager, whose flow has none, failed and wrote nothing; the coding part of the form is no longer drawn for it. The same goes for the look and the model of a teammate on a plugin's own flow: name `icon`, `color` and `model` in the flow's `showSettings` to have the form offer them.

  A roster entry carries `shownSettings`, the names of the settings its flow shows, set on that worker or not.

- cfd9d29: A coding task woken by an event about its pull request, or by the Pull Request workstream, always runs (FIX-3352). Before, it could stay `queued` for good. On a host that keeps wakes the turn starts about five seconds after the event, so it reads a review and its comments together.
- 7238689: The Pull Request workstream's `checksGreen` milestone now passes on repositories without classic branch protection, and with a token that isn't an admin's (FIX-3354). Checks a ruleset requires count beside the ones classic protection does. Where the base branch requires none, it passes once every check run and commit status on the head is green. It still waits when no check has reported on the head, and when what the branch requires can't be read, including a rule that names no check (a required workflow, code scanning, code quality or code coverage). A check the branch requires of one app counts only from that app's check runs, so one that app reports as a commit status alone keeps the milestone waiting for the merge.
- e5237cf: The worker flows, the roster flow and the error reporter attach their lifecycle work as hooks (FIX-3133): a worker flow loads its worker in `request.hooks.requestStarted`, the error reporter releases its claim from the report entry's `hooks.actionErrored`, and the harness manager's review step discards its screenshots from `blockCompleted` / `blockErrored` fills. Behaviour is unchanged, except that a failed claim release or screenshot discard is now reported on the request's logger. The message for a turn that loaded no worker names `request.hooks.requestStarted`.

  Docs: none beyond the hooks pages in the core changeset.

- 9307381: Every review, comment and check that arrives while a coding task is open reaches the task, in order (FIX-2994). Before, only the first of several was read, and the rest were refused while marked delivered. A message the task has no room for now ends `refused` in the message log, with the reason. A flow of your own asks for the same with `messageReceivedEntry({ steersOpenTask: true })`.

  Docs: apps/docs/docs/reference/harness-runs.md

- 6187037: A teammate's task now says what it is doing while it runs, as a coding task already did (FIX-3334). Its status note reads _Thinking…_ as the turn starts, then follows each tool call it makes, whether or not the model reports progress itself; a note the model writes with `reportProgress` still stands. In Teammates, each task card leads with who does it: the teammate's bot, or the harness's mark (Claude Code, Codex, Cursor) for a coding task. `PROGRESS_NOTE_MS` is no longer exported from `@flow-state-dev/harness-manager`, with no replacement: drop the import.
- 14787c5: `useClient` is on `@flow-state-dev/react` (FIX-3412): the client a component's hooks already call through, for a call no hook covers. It moved from `@flow-state-dev/react/internal`, with no alias left there.
- e332eaa: `defineAgentWorkerFlow({ workerFlow })` runs the agent's turn as a worker flow of another name, beside the built-in `agent`, with its own catalog and mixins. A worker file names it in `flow:`. A worker file can add a mixin to its flow but never drop one, so workers that must go without one the `agent` flow carries, such as memory, run on a flow of their own (FIX-3161).
- 08247ca: `sourceReadTools(read, wording)` is exported from the package root: the glob, read and grep tools over any read function, named and described by `wording`, for an app that reads code outside a project workspace (FIX-3321).
- 6488ec2: A zod schema made by another copy of zod is accepted wherever a schema is checked (FIX-3157, part of FIX-3152). An npm install can give each package its own copy of zod: `@anthropic-ai/claude-agent-sdk` asks for zod 4 as a peer, npm puts it at the top of `node_modules`, and each `@flow-state-dev` package then gets a nested zod 3. A schema from one copy is not an instance of another copy's classes, so an app installing `@flow-state-dev/claude-code` beside `@flow-state-dev/workforce` refused its own session fields at start. Workforce's session fields, the harnesses kit's `worker.settings`, a resource's or collection's `edges`, and the goal-seek loop's `stateSchema` now recognise a schema by its shape.

  - `@flow-state-dev/core/helpers` exports `isZodSchema(value)`, which says whether a value is a zod schema from any copy. `isZodObject` now narrows its argument to a zod object.

- Updated dependencies [822a0c6]
- Updated dependencies [d9c3ded]
- Updated dependencies [ffe148d]
- Updated dependencies [858493a]
- Updated dependencies [43e34a2]
- Updated dependencies [9576300]
- Updated dependencies [f2a5353]
- Updated dependencies [0352b81]
- Updated dependencies [0b8c802]
- Updated dependencies [ebbfe5f]
- Updated dependencies [cf0bc25]
- Updated dependencies [cbd536e]
- Updated dependencies [57c5dfa]
- Updated dependencies [fd020fa]
- Updated dependencies [f069470]
- Updated dependencies [ec17d9d]
- Updated dependencies [95895e4]
- Updated dependencies [ae65366]
- Updated dependencies [ae65366]
- Updated dependencies [fde45a5]
- Updated dependencies [ba85a12]
- Updated dependencies [bc0c1a9]
- Updated dependencies
- Updated dependencies [37bebff]
- Updated dependencies [b184af8]
- Updated dependencies [044eadf]
- Updated dependencies [ea7871c]
- Updated dependencies [0a38494]
- Updated dependencies [a9a7178]
- Updated dependencies [cd6ac04]
- Updated dependencies [e3bdb68]
- Updated dependencies [0f58984]
- Updated dependencies [2b83ae3]
- Updated dependencies [5e0d0d2]
- Updated dependencies [9307381]
- Updated dependencies [09f5364]
- Updated dependencies [08e5a3f]
- Updated dependencies [a382ce4]
- Updated dependencies [9cfd616]
- Updated dependencies [f2f4217]
- Updated dependencies [6187037]
- Updated dependencies [7b69b87]
- Updated dependencies [b63162a]
- Updated dependencies [45e409f]
- Updated dependencies [14787c5]
- Updated dependencies [dda56eb]
- Updated dependencies [5083980]
- Updated dependencies [e3bfe8e]
- Updated dependencies [e0e1f98]
- Updated dependencies [0fbd956]
- Updated dependencies [1768743]
- Updated dependencies [187964b]
- Updated dependencies [b513c6a]
- Updated dependencies [08247ca]
- Updated dependencies [aa5dd04]
- Updated dependencies [f7436fd]
- Updated dependencies [6488ec2]
  - @flow-state-dev/core@0.8.0
  - @flow-state-dev/engine@0.8.0
  - @flow-state-dev/orchestration@0.9.0
  - @flow-state-dev/client@0.7.1
  - @flow-state-dev/tools@0.5.0
  - @flow-state-dev/workspace@0.7.0
  - @flow-state-dev/workstreams@0.1.0
  - @flow-state-dev/projects@0.1.0
  - @flow-state-dev/react@0.8.0
  - @flow-state-dev/scheduled@0.5.1

## 2.0.0

### Minor Changes

- 1b91026: A coder hired on a harness is locked to it (FIX-2878).

  - **Hiring a coder on a harness also locks it there.** A hire on the harness kit's coding flow with `settings: { harness: "cursor" }` writes `lock: { harness: "cursor" }` too, and an edit that changes its harness moves the lock with it. A task's harness is the server's to fill, so a task for that worker carries the default harness, and the lock refuses it at filing, naming both harnesses (`harness_locked: worker "<id>" always runs with harness cursor; this task asked for <default>.`). A task filled with the hired harness runs on it. A coder hired before this release, stored with a `harness` and no lock, stays unlocked until its next edit. In Shift Manager, asking the Shift Coordinator to "hire Cursor, a new engineer that runs on the Cursor harness" gives that refusal, by name, for a task that would run on the Lab's default coder, rather than running it there.
  - **`settingsOnSave` on a worker flow** (`workerFlow(build, { settingsOnSave })`, and the object form of a `workerFlows` entry): what a save of a user's own worker on the flow, its hire and each edit, writes for its settings. What it adds or changes is checked as the save's own: against the flow's schema, for anything shaped like a credential, and for a model the app doesn't run workers on. A standard worker's copy is never rewritten.

  Docs: packages/workforce/README.md (the `settingsOnSave` option), packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (a coder hired on a harness is locked to it)

- a773670: A coding run's review shows the screens it changed, before and after (FIX-3045).

  - **`commandCheck(mode, { screenshots })`** runs the project's screenshot command once the checks pass, at the run's head in its checkout and at its base in a copy, and keeps the PNGs it wrote in the user's files. Each command names `{ command, paths }`, and runs only when a file the run changed matches one of its `paths` globs. The command is told where to write in `FSD_SCREENSHOTS_DIR`, and screens are matched by file name. A screen is `changed`, `unchanged`, `added` or `removed`, with changed screens first and at most 12 kept; the rest are counted. A command that fails, times out or writes nothing gives the reason as `problem`, and never changes the verdict. `screenshots.timeoutMs` is added to the check's time.
  - **The review carries them.** `ModeDoneVerdict.screenshots` is kept on the run's decision and put on the review as references, and `reviewDetail(...)` reads them as `screenshots: { screens, leftOut, problem } | null`. A review kept before this release reads as `null`.
  - **The coder kit's `screenshots` option** (`{ commands?, timeoutMs?, env? }`, default time 10 minutes): the commands to run, or, on a project host, the project's own (`projectScreenshots()`). The time is reserved in the drain budget only on a host that names it.
  - **A project names its screenshot commands.** A project gets `screenshots: [{ command, paths }]` (default none), set when it is created or with the new `setScreenshots` action, refused `invalid-screenshot` when a command is empty or one a shell would read as more than one program, or names no paths.
  - **`keepBytesForUser(ctx, files)`** (core, `@flow-state-dev/core/internal`) keeps bytes a block made in the user's files, all or nothing, and returns their references. The engine refuses a file over the attachment size limit before it keeps any.

  Only the user who started the run can load its images. On an organization board, everyone else sees "Couldn't load".

  Docs: packages/harness-manager/README.md (the `screenshots` option on `commandCheck`), packages/workforce/README.md (`projectScreenshots()`, a project's screenshot commands for `commandCheck`), apps/docs/docs/reference/kits.md (the coder kit's `screenshots` option), apps/docs/docs/reference/workforce.md (a project's `screenshots` setting)

- cd1f539: Session fields move to a slot, and a field can be written again by each of the user's turns (FIX-2879).

  - **`workforce.slots.sessionFields` replaces the kit's `sessionFields` config key**, with no alias. Each entry is `{ schema, written }`. `written: "open"` is today's field: the server writes it once, when the user's conversation opens (`setSessionFields`), and every hand-over carries it down. Another kit can fill the slot too, and a field given by two contributors is refused, naming both. The config key, and the refusal of `agent.sessionFields` and `coordinator.sessionFields`, are gone: `workforce({ sessionFields })` is refused as an unknown key. Move each field into `fill: { [workforce.slots.sessionFields]: { repository: { schema: z.string().min(1), written: "open" } } }`.
  - **`written: "turn"`**: a choice the user makes again on each turn. The agent and coordinator flows' `respond` takes it beside the message as an optional `fields`, and the server writes it on the user's own conversation when the turn starts, before anything in the turn reads the session. A turn with no `fields` keeps the last value. `setSessionFields` writes a turn field again too, and it now waits until a turn in flight, and any task notice waiting ahead of it, has ended, so a write never changes a running turn. A write sent before a turn that carries its own pick never lands over that pick: the later-sent value wins. A turn field is never carried at a hand-over: a task's or a delegate's session holds none.
  - **`written: "server"`**: a value only the app's own code writes, on the session it runs in (`ctx.session.patchState`). No request can set it: `setSessionFields` refuses it by name, a turn's `fields` can't name it, and a create that seeds it is refused. Each task filed below the session that wrote it carries the value, through sessions that never wrote one, so work below reads its own filer's value, in a delegate's ongoing session, in a plan step run in a session of its own, and in a step a later task's request works, too. It is never copied into a session's state.
  - **A send whose `fields` the door can't take is refused whole**: a field the app doesn't declare, an open field, or a value its schema doesn't parse. Neither the field nor the message is stored. A `fields` sent into a task's, a delegate's or a workstream lead's session is refused when the turn starts, naming why, and writes nothing.
  - **`client.send(sessionId, message, { fields })`** sends turn fields to a door that takes them. To a door that doesn't, it rejects before sending, naming the door, so a pick is never dropped untold. The worker inventory's new `doorTakesFields` says which doors take them; `workerDoorOf` returns it as `takesFields`.

  Docs: packages/workforce/README.md and apps/docs/docs/reference/workforce.md (the `sessionFields` slot replaces the config key, `written`, `respond`'s `fields`, `send(…, { fields })`, `doorTakesFields`), apps/docs/docs/workforce (serving it to your users: session fields), the glossary (_Session field_)

- a67e107: A task waiting on its pull request can say whether anything checks it, how often, and when it last did (FIX-2901).

  - **The poll stamps its answers.** A poll schedule's `input` carries `checkedAt`: when the provider last answered it, changed or not, in ms. A fetch that throws leaves it. Optional; a poll written before it has none until its next answer.
  - **The `routines` view joins each event routine's follow.** Its rows answer `follow: { taskId?, poll? }`: the task it follows for, and its poll's `everyMinutes`, `checkedAt` (ISO, like `nextRunAt`; `null` before the first answer) and `since` (its mark: before a first answer, when it started). A tenant's follow has no `poll`: only push reaches it. `poll` is absent when the app doesn't poll, and `null` when it polls but this follow's poll is gone or off. Parse the view with `routinesOfView` (or `viewedRoutineSchema`) (from `@flow-state-dev/workforce/browser`) to keep them; `listedRoutineSchema` drops them. The `listRoutines` verb a worker calls is unchanged.
  - **One line for every host.** `followsOfTask(routines, taskId)` picks a task's follows from the view, and `pullRequestCheck(follows, now)` words them: _Checked 3 min ago · every 5 min_, _… · late_ past two intervals (a poll that never answered goes late two intervals after it started), _Not checked on a schedule_, _Not being checked: its scheduled check stopped_, _Not checked automatically: send a message to check now_, or paused. `PullRequestCheckLine` (`@flow-state-dev/workforce/react`) draws it and ticks its age on its own clock.
  - A webhook delivery is not a check: a follow with no poll shows no time.

  Docs: reference/harness-runs.md (the pull-request wait row and _Pull requests_), catalog/workforce/routines.md (an event routine shows its last poll), reference/workforce.md (the routines view's event row and the shared line), catalog/starters/teammates.md (the task popup).

- 59e8192: A worktree's long-running process (a dev server, say) belongs to the workspace host now, and one user's runs can work in the live checkout (FIX-2251).

  - **Host processes.** `localWorkspaceHost({ processes })` declares the commands a host may run in its worktrees, by name: `{ dev: { command: ["pnpm", "dev"], port: true, pass: [...] } }`. `host.startProcess(target, name)` starts one in a worktree the host lists, in a process group of its own, on a free loopback port it is told as `PORT`, with its output in a log. It keeps running after the caller (and the host process) ends, until `host.stopProcess(target, name)` or the worktree's removal. Its environment is the host's child environment plus the names `pass` lists, never the server's whole environment. `host.processes()` lists what runs, from a registry under the host's root, so a restarted host and `fsdev worktrees` see it; a process that ended, or whose id now names another process, is dropped. A name the host does not declare is refused, `undeclared-process`.
  - **Removal stops them first.** `host.remove` stops the worktree's processes (SIGTERM, then SIGKILL) once every refusal check has passed, then removes the worktree. A refused removal stops nothing.
  - **`fsdev worktrees <root> --serve <dir> --name <name>`** starts the process a host on that root declared, and **`--stop <dir> --name <name>`** ends it. The listing shows each worktree's processes with their port and log, and `--json` adds them as `processes`.
  - **The live checkout.** A run source can answer `{ kind: "repo", repo, live: true }` for a repository the host lists: the run works in that checkout itself, with no worktree and no branch cut. It is refused while the checkout is on a preview branch (`preview-on`), and `host.remove` refuses the checkout (`live-checkout`). `projectWorkspace`'s checkout entries take `live: { userId }`, naming the one user whose runs work there, matched on the run's verified user; every other user still gets a worktree. The preview build is refused, `checkout-in-use`, while a run holds the checkout in use.
  - **The turn's brief.** A harness session's place carries the session's verified `userId`, and `HarnessSessionWorkspace.processes(place)` names what the host runs where the session works, with its address, in each turn's brief.
  - **`stopProcessGroups` and `signalProcessGroup`** are exported from `@flow-state-dev/workspace`; the local bash sandbox stops its background jobs through them.

  Docs: apps/docs/docs/reference/cli.md (`fsdev worktrees --serve`, `--stop`, and the processes in the listing) and apps/docs/docs/reference/harness-runs.md (host-owned processes, and the live checkout)

- 1bf85a9: `openInventory` writes through a session of its own per writer flow, org and user, so two apps can open their inventories on one store (FIX-3141).

  - **The default writer session is `fsd-internal.inventory-binder-<digest>`**, where the digest is 32 hex characters made from the writer flow's kind, the org and the user. It was `inventory-binder` for every caller, and a session belongs to one user, one org and one flow, so the second app to open on a shared store was refused with `Session inventory-binder belongs to another user`. A `workerWriter.sessionId` you pass is used as given.
  - **Session ids starting `fsd-internal.` are reserved to the server (engine).** The default writer session's id can be computed by anyone who knows the flow, org and user, so a client that created the session first would have kept the owner's boot from writing its roster. It is now an internal session: `POST /:flowKind/sessions` and an action send naming an id under `fsd-internal.` answer `400 reserved-session-id` on every flow, whether or not the session exists, and a transport dispatch naming one is refused unless its source is `internal`. An in-process `runAction` door is unaffected, and the session's owner still lists and reads it. A `workerWriter.sessionId` of your own is not reserved.
  - **Breaking: `INVENTORY_WORKER_WRITER_SESSION` is removed.** Nothing replaces it on the package root. To know the session id, pass your own `workerWriter.sessionId`.
  - On a store an earlier version opened, the first boot creates the new session and writes the same rows. The old `inventory-binder` session stays in the store, unused.

  Docs: the workforce reference's inventory section names the writer session.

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

- 1c21194: Coding agents can act on GitHub as an account of their own instead of as the user whose machine runs them (FIX-2979). Nothing changes for a host that sets none of these.

  - **`gitHubAccountEnv({ token, name, email })`** (`@flow-state-dev/core/harness`) builds the variables that make a run's git and `gh` act on github.com as that account: `GH_TOKEN` and `GITHUB_TOKEN`, the commit author and committer, github.com's credential helpers replaced by one that answers with the token, and `git@github.com:` / `ssh://git@github.com/` remotes reached over https so the user's ssh key isn't used. `GH_TOKEN_CREDENTIAL_HELPER` is that helper. `gitHubAccountFrom(settings, names)` reads an account from three named settings, all or none, and throws naming the missing ones when only some are set.
  - **`extraEnv`** on `claudeCodeHarness`, `cursorHarness` and `codexHarness`: variables set on every run over the harness's pass-list, such as `gitHubAccountEnv(account)`.
  - **`pullRequestsAs: { token }`** on `localWorkspaceHost` and `localRepoWorkspaceHost`: `land` pushes a run's branch to its pull request's repository over https with that token, and `gh` opens the pull request with it. github.com only: a pull request whose repository is on any other host is refused as `pull-request-host` before anything is pushed or `gh` starts. A local merge is unchanged.
  - **`agentToken`** on `operatorGitHub`: a subscription's self is the account that token belongs to, so the own screen drops the agents' comments and hears the operator's. Reads still use the operator's token. A follow saved before this keeps the self it was saved with.

  Docs: packages/core/README.md and apps/docs/docs/concepts/coding-harnesses.md (`gitHubAccountEnv` beside `harnessEnv`; a host giving its agents their own GitHub account) · packages/claude-code, cursor and codex READMEs and apps/docs/docs/catalog/harnesses/ (`extraEnv`) · packages/workspace/README.md (`pullRequestsAs`) · packages/workforce/README.md (`operatorGitHub`'s `agentToken`) · apps/docs/docs/catalog/starters/teammates.md (the `TEAMMATES_AGENT_*` settings and adding the operator to the trusted reviewers)

- 1eb6b3c: One conversation's board as a user view (FIX-2946).

  - **Workforce**: the roster flow serves `conversationBoard`, one conversation's board at user scope: `useView(conversationBoardViewRef, { sessionId })`, from `@flow-state-dev/workforce/browser` (type `ConversationBoardView`). It answers the rows that board's `listTasks` lists, read across the user's sessions and narrowed to that conversation in the store's query, so a screen needs neither a session of the conversation's nor the flow it runs on, and it hears a row written from any session, one made after it opened included. A conversation the caller can't reach answers an empty board.
  - **Shift Manager**: a conversation's TASKS panel, the task cards in its feed and a task's screen read that view, not the board's view on the conversation's own session. A task's screen no longer reads the conversation's flow before it reads its row.

  Docs: apps/docs/docs/concepts/tasks-and-boards.md and packages/workforce/README.md (a screen of one conversation reads its board with `conversationBoardViewRef`, at user scope; the board's session view stays for a screen that runs on that session).

- 81387f7: FIX-2840.

  - **workforce:** `hireWorkersCapability(installation, checks?)`, capability `hireWorkers`, gives a worker `hire` and `fire`: the roster's own hire and fire, the same writes `WorkforceClient.hire` and `fire` make, taking the same input (`id`, `flow`, `settings`, …). Both run only on a turn the user's own message started. A hire lands at once; a fire waits for the user's approval. Anything the write would refuse is refused first, with the reason. The workforce kit adds it to the flows it builds; a worker gets it by picking `capabilities: { hireWorkers: [tools] }` or by naming `hire`/`fire` in its `tools:` line.
  - **workforce:** the roster's hire and edit now refuse a value shaped like an API key, and the kit's new `hire: { models }` config refuses a `settings.model` outside that list or with no key or gateway in the server's environment, on the Hire form and from a conversation alike. Omitted, any model the flow takes.
  - **core:** `containsSecret(text)` says whether text carries a credential, by the same shapes core redacts from error messages, which now include NVIDIA's `nvapi-` keys.
  - **shift-manager:** the Shift Coordinator's `hire` and `fire` are workforce's `hireWorkersCapability`; `shiftCoordinatorRosterTools` is gone, with no alias. A hire still lands at once and a fire still waits for the user's Approve in Inbox; both now run only on a turn the user's own message started.

  Docs: packages/workforce/README.md (the kit's capabilities and its `hire` config) and packages/core/README.md (`containsSecret`).

- e74debe: The harness kit names its default coder in the coordinator's context, and workforce can retire a worker setting (FIX-2877).

  - **The default coder in context.** When the kit has a `defaultHarness`, the readiness rows it puts in a coordinator's context are followed by a line naming the default coder, by its label. The coordinator starts coding work on the coding worker that runs on it unless the user names another. `harnessReadinessCapability(readiness, defaultHarness?)` takes the default as a second argument. With no default, there is no line.
  - **Workforce: `retiredSettings`.** A worker flow registration (`workerFlow(build, { retiredSettings })` or the `{ flow, retiredSettings }` entry) and the kit's `agent` config can retire a setting. A worker stored with that setting is read without it and keeps running. A hire or an edit that names it is refused by name, and nothing is written. An edit of such a worker drops the setting from what is stored.

  Docs: packages/harness-manager/README.md (the readiness capability's second argument) and packages/workforce/README.md (`retiredSettings`)

- 6968618: A worker session is born with the names a reader calls it by (FIX-2881).

  - **A create check can fill in fields.** `session.createCheck` may answer `{ ok: true, state }`: the fields it derived from what it read, written over the session's initial state as it is created, on every path that creates a session. A check that returns them should refuse a create that seeds them.
  - **Worker sessions carry `workerName` and `taskTitle`.** The workforce installation's create check writes the worker's display name (a hired worker's roster name, or a standard worker's file `name:`) into readonly `workerName`. A task's session also carries `taskTitle`, the task's title (else its goal), written when the board hands the task over. A create that sets either is refused.
  - **The session label uses them**, so the developer tool's flow tree shows "Tess · Audit licenses" for a hired worker's task session instead of its ids. A session created before this falls back as before.

  Docs: none beyond the API reference for `session.createCheck` (its result may carry `state`).

- 78e388d: A standard worker's core instructions can no longer be replaced. Users add to them instead (FIX-2988).

  - **New field, `additionalInstructions`.** A stored worker (`WorkerResourceState`) and the roster's `edit` (and `WorkforceClient.edit`) take `additionalInstructions`. Each turn reads them after the worker's own instructions, under an `## Additional instructions` heading. `null` or a blank string clears them. Rows stored before the field read as having none.
  - **Behaviour change: `edit` refuses `instructions` on a standard worker.** The refusal says to use `additionalInstructions` instead, and nothing is written. The user's copy of a standard worker now reads its file's core and team instructions on every turn, so a later edit to the file reaches it. A worker the user hired or forked keeps instructions they can replace.
  - **Saved copies with replaced instructions.** A standard worker's copy saved earlier with instructions of its own reads its file's core and only its `additionalInstructions`: the text it stored as `instructions` is not read.
  - **New read: `WorkforceClient.instructions(id)`.** It returns `{ instructions, additionalInstructions, fixed }` through the roster flow's new `workerInstructions` view (`workerInstructionsView`, type `WorkerInstructions`). `fixed` is `true` for a standard worker, whose core instructions an edit can't replace.

  Docs: apps/docs workforce pages that show editing a worker (the roster's `edit` input and `WorkforceClient`), and packages/workforce/README.md (the `additionalInstructions` field, the refusal on standard workers, and `instructions(id)`)

- aec3d83: A worker flow says what its tasks take on its `work` entry: `workerTaskEntry({ name, block, inputSchema: taskInputSchema(schema, { serverOwned, fill, refuse, check, project }) })` (FIX-2894). Every write that files a task for one of its workers is checked against it before anything is written: `createTask`, a batch (refused whole), a routed task, a step filed `session: "new"`, `updateTask` (its input, and a move to another worker), and the raw ledger handles `filingConversationBoard()` and `conversationLedgers()` hand a task session. A misfit is refused `input_refused`, naming the delegate, its flow, the field and what was expected; nothing is filed. A field named in `serverOwned` is dropped from what a filer sends and written by the flow's `fill`; `updateTask` keeps its stored value; a `check` that changes one is refused as a bug in the flow. A value that would not survive being stored as JSON is refused by name, and a schema that can break the round trip (`.transform`, `.preprocess`, `.pipe`, `.catch`, `z.coerce.*`, `z.date`, `z.bigint`, `z.map`, `z.set`) is refused when the flow is built. Assigning an unassigned task, or moving one onto a worker on another declared flow, is a filing for that flow, its filler included. The claim parses the stored row again, fills the server-owned fields again when the row was filled under another declaration or flow (`fill` is called with `at: "claim"`), and hands the worker block the parsed input; a row that no longer fits fails its attempt, `Nothing ran.` A flow that declares nothing takes any object, as before. `listDelegates` gains `inputSchema` on each delegate: `{ jsonSchema, project }`, the fields a filer may write as JSON Schema draft-07 with every reference inlined, or `null`. A rule only `check` or `refuse` enforces belongs in the field's `.describe()` text, so a model reads it before it is refused.

  **Breaking (pre-1.0):** the `needsProject` hire option is removed from `workerFlows` entries and `workerFlow(build, options)`, with no alias; passing it throws, naming the replacement. Declare `taskInputSchema(schema, { project: "required" })` on the flow's `work` entry instead (an open flow: `taskInputSchema(z.record(z.string(), z.unknown()), { project: "required" })`). The harness kit's `project: true` now does this for the `coder` flow. Code that wrote a misfit through a raw ledger handle is now refused.

  Orchestration: `TaskSettingsPatch.ifRevision` writes an edit only while the row is still at that revision, else it is declined `revision-moved`; `TaskWriteRefusedError` is exported from `@flow-state-dev/orchestration/tasks`, for a flow's task-input hooks to throw.

  Docs: apps/docs/docs/workforce/delegating-work.md (new section "What a delegate takes": the declaration, the refusal, `listDelegates`'s `inputSchema`, and the rule that a `check`-only rule goes in the field's description), apps/docs/docs/workforce/projects.md (where it registers the coding flow with `needsProject: true`: declare `project: "required"` on the work entry), packages/workforce/README.md (the `workerTaskEntry`, `workerFlow` and `listDelegates` rows; `taskInputSchema` added), packages/orchestration/README.md (`ifRevision` on `patchSettings`).

- 498c0bb: Removes names from Workforce's entry points that nothing outside the package used (FIX-3099).

  - **`@flow-state-dev/workforce/browser`:** `PROJECT_STATE_KEY`, `SET_WORK_PROJECT_ACTION`, `delegateAnswerMetadata`, `isDerivedWorkerSessionId`, `parseWorkstreamRef`, `routineFollowSchema`, `viewedRoutineSchema`, `workerInstructionsView`, `workstreamStorageKey` and `workstreamsAccessor`. Set a session's project with the workforce client's `setWorkProject` (read it by `WORK_PROJECT_STATE_KEY`), read a routine with `routinesOfView`, a worker's instructions with the client's `instructions`, and a workstream's address with `workstreamRef`.
  - **The package root:** `finishedTaskSchema`, `delegateAnswerMetadata`, `workerDoorOf`, the `WorkerDoor` type, `referenceBody`, `describeShadowedReferences`, `WORKER_REFERENCES_KEY`, `placeOfReference`, `placeOfWorker`, `referenceReachableByWorker`, `workforceManifestSources` and `workerPackageSchema`. Their factories (`finishedTasksAnswerAgain`, `referencesFromDocs`, `clearShadowedReferences`, the workforce kit) apply them; there is no replacement to call.
  - **`@flow-state-dev/workforce/codegen`:** `CODE_SLOTS`, `BLOCKS_SLOT`, `WORKER_BLOCK_SLOT_PATTERNS`, `PACKAGE_BLOCK_SLOT_PATTERNS`, `discoverWorkerBlocks`, `discoverPackageBlocks` and `GENERATED_FILE_NAME`. Use `discoverWorkforceCode` and `renderWorkforceCode`, which run them.

- c2409ae: Removes public options with no setter (FIX-3099).

  - **GitHub agent handles are removed from the service flow.** `githubSubscriptionProvider`'s `appBotLogin`, the provider's `agentHandle`, and `githubServiceFlow`'s `agentHandles` are gone; nothing set them, so no event was ever marked `addressed` through them. `normalizeGitHubEvent(input, { agentHandles })` still takes handles when you call it directly (FIX-3099).

### Patch Changes

- 12442e8: A follow-up stays in the project its root task was filed into (FIX-3099).

  - **A root task filed from a conversation with no project, naming one in `input.project`, now carries that project on its row**, as a task filed from a project's conversation carries the conversation's. Its run, and its task session, work in that project, and the run still checks that its user may work there.
  - **A follow-up of such a task keeps the root's project.** A follow-up whose `input.project` names a different project, even one the same user is a member of, runs in the root's project, and its row's `input.project` is rewritten to it. Before, the follow-up's run went to the project it named.

  Docs: none needed; the project a follow-up works in is not documented per filing path.

- 11bc4e2: A follow-up of a coding task stores the coder it runs on (FIX-3123).

  - **A follow-up's stored run settings are its chain's.** A follow-up (`followUpOf`) continues the run of the task it follows up, on the harness, model and plan setting that run froze. Its stored `input` used to name whatever the filing resolved to instead, the conversation's _Code with_ pick first, so after the pick moved a follow-up could store one coder and run on another. It now stores what the first task of its chain in its mode stores: its root, or, for a follow-up in another mode than its root's, the earliest follow-up filed in that mode. A follow-up that opens a run of its own, the first in its mode, is filled as any other filing is.
  - **A task-input `fill` is told about a follow-up.** `TaskInputFillContext` gains `input`, the filer's fields with the server-owned ones dropped, and `followUp`, set when the filing follows up a task: the task it names (`of`) and the board both are on (`get`, `list`). Its type is `TaskInputFollowUp`.

  Docs: packages/workforce/README.md (the `fill` context's `input` and `followUp`), packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (a follow-up stores its chain's run settings)

- 8bc3845: A message the task's filer or the board sends into a running task folds to one line under who sent it (FIX-3033).

  In a task's session, such a message reads _From the task's filer_ (or _From the board_) with its first line beside it, and opens to the whole message, instead of showing as the worker's own words led by _Message from the task's filer:_. Sessions written before this release draw the same way. What the run is told is unchanged. A message a user sends into a task still shows as their own line.

  - **`steerLineOf` / `steerLineMetadata`** (`@flow-state-dev/orchestration/steer-line`, re-exported by `@flow-state-dev/workforce/browser`): the marker a filer's or the board's message into a running task carries in its message item's `metadata`, `{ from, words }`, and its browser-safe reader. A line stored before the marker reads by its sender name and lead.

  Docs: none

- bc19c3d: A session whose worker was fired no longer starts a new request every 30 seconds forever. A refused session is terminal and is never retried (FIX-2849).

  - **engine:** a request whose `request.onStarted` throws now ends the way a request whose action throws does. It is recorded `failed`, with the error, and `request.onErrored` and `request.onFinished` run. `runAction` still rejects with the error. Before, it stayed `in_progress` until the stale sweep marked it interrupted. A resumed request is still left for the stale sweep to retry, unless the start was refused for good. A stop accepted while `onStarted` ran ends the request `aborted`, as the caller was told. A refusal for good is an error whose `code`, or its `cause`'s, is `worker-turn-refused`. A wake whose run is refused that way is cleared instead of fired again, once it is past its fence (`landBy`). Inside the fence it fires once more, so a debt that lands late keeps a wake. A debt owed after the fire also keeps its wake. Any other failure is still retried.
  - **workforce:** when a turn is refused, the session first settles every notice its board still owes it as undeliverable. This happens whether its worker was fired ("its worker was fired") or can no longer run there (for example, it was moved to another flow). The record is the same one a conversation that is gone gets, A task that failed for good is reported to the Error Reporter once, under the board it is on, before its notice is settled. A report the intake doesn't take leaves the notice owed. Every other debt is paid by the board's own repair, as its pass would: a cancel owed, a cascade, a resume owed (the resumed turn is then refused for good and ends `failed`), and reports an older version stored. So are the messages the session sent or owes an answer to. The session then lets its own `dispatch` wake go. A claimed task's lease end keeps no wake: its ending owes a wake of its own. Before, those notices stayed owed. This also covers a task that ends after the refusal started. If the notices can't all be settled, the turn fails with an ordinary error instead, and the wake stays, so the next turn tries again. `WorkerTurnRefusedError` gains `fired`.
  - **orchestration:** `undeliverableRecord` is exported from `@flow-state-dev/orchestration/internal`. `payBoardDebts` takes `leases: false`, which leaves a claimed row's lease end out of the next due time it answers.

  A store already stuck in the loop needs no migration. The next time the wake fires, the refused turn settles what it is owed and the wake is cleared.

  Docs: none for users; the behaviour change is in the fired-worker note on the Workforce page, which already says a new turn on a fired worker's session is refused.

- de7b896: A screen can write and read a conversation's _Code with_ pick (FIX-2879).

  - **`setSessionFields(sessionId, fields)` on the workforce client** (`createWorkforceClient`): writes the user's session fields on their own conversation, on the flow the session runs on, and resolves to what the server stored. It waits for a turn in flight, however long that turn runs, and leaves out a field a turn sent meanwhile wrote itself. A refusal rejects with the server's reason and writes nothing. A screen uses it to move a conversation's pick without sending a message.
  - **A task filed through `filingConversationBoard()`'s handle carries its filer's server-written session fields**, as one a session board files does. A coding run's flow keeps no board of its own, so a task its run files this way now carries the run's settings (harness, model, plan), and coding work filed below that task runs on them, never on the conversation's pick: a plan run's delegated work stays a plan run.
  - **`CODE_WITH_FIELD` and the `CodeWith` type from `@flow-state-dev/harness-manager/browser`**: the field's name and a pick's shape, for a page that sends the pick as a turn's `fields` or reads it off the session.
  - **`scriptedHarness({ reportsAs })`**: the scripted coder's answer ends with the harness id given, and the model and access the run was handed, for a host that fills several ids with it.

  Docs: packages/workforce/README.md (the client's `setSessionFields`), packages/harness-manager/README.md (`CODE_WITH_FIELD`, `CodeWith`, `scriptedHarness`'s `reportsAs`)

- 838aafb: An edited standard worker now gets what its file grants (FIX-3007). Editing a standard worker (its model, say) makes the user's own copy of it. That copy kept the file's `capabilities:` and `tools:` as they were at the edit, so a capability or tool added to the `WORKER.md` later never reached it. Now the copy uses the file's current `capabilities:` and `tools:` on every turn, like its core instructions. It gets a grant the file adds, and it loses a grant the file drops. This includes copies saved before this change. The roster shows the same grants a turn uses.

  - **Breaking for a direct call:** an edit to a standard worker that changes `capabilities` or `tools` in `settings` or `settingsPatch` is refused, and nothing is written. An edit that sends them back unchanged still works. To change what such a worker may call, fork it. A worker you hired still takes these edits, and so does a worker of your own that shares an id with a later standard worker.
  - **Breaking: a hire from a conversation waits for the user's approval.** The `hire` tool (the `hireWorkers` capability) now asks the user before it writes, the way `fire` already did. The approval names the worker's id, flow and tools. A server without durable execution can't ask, so it refuses the hire. A turn the user's message started was not enough, because a page or file the worker read in that turn could ask for a hire.
  - **An older copy no longer shows the file's text as the user's additional instructions.** Older copies stored the file's whole instructions. Once the file changed, that stored text was shown as additional instructions, and a turn read it after the core instructions a second time. Now stored text counts as the file's own when its first paragraph is the file's first paragraph and it is at least half the file's length. In that case the copy has no additions and the turn reads the core instructions once. A later save doesn't write it back.
  - A fork under a new id is unchanged: it keeps what it copied.

  Docs: apps/docs/docs/catalog/workforce/index.md (where editing a standard worker makes your own copy: say its capabilities and tools come from the file, like its core instructions, and that an edit can't change them; and where hiring from a conversation is described: say the user approves each hire, as they do each fire)

- e799484: A task filed without a title is now called by a short one (FIX-3020), so lists, headers and notices no longer show a task's whole brief.

  - **New: `taskTitle(task)`** from `@flow-state-dev/orchestration/tasks`: the title the filer chose, else the goal's derived title, else the goal. Every place the framework names a task uses it: inbox and task views, notices, waits, the task tools, Workforce's board lines, plan list and board components, and Shift Manager's task list. It applies when a task is read, so tasks stored before this change get a short title too. Nothing stored is rewritten.
  - **New: `derivedTitle(goal)` and `DERIVED_TITLE_MAX_LENGTH`.** The rule: the goal's first line, cut at its first sentence of at least three words (so "e.g." or "Dr." don't end it), then past 80 characters at the last space, with an ellipsis. `undefined` for a goal with no text.
  - `title` still holds only what the filer chose. Workforce's routed tasks name themselves from the user's message by the same rule.

  Docs: apps/docs task-board page, where it says a task's title falls back to its goal; the rule is `taskTitle`.

- e8c6a5c: _Code with_: a user picks the coder and model for their conversation's coding work, and every coding task filed from it runs on that pick (FIX-2879).

  - **`codeWith`, the harness kit's session field.** The harness kit fills workforce's `sessionFields` slot with `codeWith: { harness, model?, plan? }`, written by each of the user's turns (`written: "turn"`): send it as `client.send(sessionId, text, { fields: { codeWith: { harness: "codex", model: "gpt-6-luna" } } })`, or write it with `setSessionFields`. It stays on the conversation, so a reload, and a turn no user started, read it. The kit exports `CODE_WITH_FIELD`, `codeWithSchema` and the `CodeWith` type from `@flow-state-dev/harness-manager/kit`. `plan` is stored but not read yet.
  - **Checked where it is written.** A harness the app didn't fill, a model its harness doesn't list (a variant's params included), or a `plan` that isn't a boolean refuses the whole request: neither the pick nor the message is stored. A harness's own `defaultModel` is taken without asking its list.
  - **The run settings a coding task carries** now come from the pick. Filed from the user's conversation, a task carries its `codeWith`; filed from a task's or a delegate's session, it carries the current `codeWith` of the conversation that session's work traces to, not a copy taken when the session opened. With no pick, the server's default applies as before. A filing whose conversation can no longer be found (deleted, or made again under its id) is refused with `no_root`, and nothing is filed. Inside a coding run, a task still carries that run's settings. Below one (a task a coding run filed, directly or through tasks and plan steps that code nothing), it carries that run's settings too, `plan` included, whatever the conversation's pick: the run writes them on its session in the session field `codingRun`, which no request can set, and each task filed below it carries them. A filing below a run whose conversation can no longer be found is still refused with `no_root`. A filing from a workstream lead's or project coordinator's session still takes the default.
  - **The harnesses flow's `models` view** answers one harness's model list and its own default model, for a picker: `client.view(harnessModelsViewRef(), { harness })` from `@flow-state-dev/harness-manager/browser`, `refresh: true` to read the list again. A harness whose list failed offers only its default. A harness the app didn't fill is refused.
  - **The coordinator's context names the pick.** Under the readiness rows, the conversation's pick replaces the default coder's line, by the harness's label: coding work runs there, and a coder the user names in words is picked in _Code with_.
  - **An action's input is parsed asynchronously** (engine), so a schema with an async check refuses the input before the user's line is stored.
  - **`ctx.requestRuntime.startedAtMs`** (core): when the running request started, the same on each attempt and resume.

  Docs: harness-manager README and its docs page (_Choosing the harness_: a user's pick reaches the task through `codeWith`; _Which harnesses can run here_: the `models` view), the workforce overview's _Serving it to your users_ (`codeWith` as an example of a turn field)

- fe4b4bd: A coding run's replies to review comments now go through one checked poster instead of `gh` in the run's shell (FIX-2831).

  - **harness-manager:** `harnessManager({ replies })` (and the harness kit's `replies` config) takes a poster. Set, a run's brief names its reply folder, `<checkout>/.fsdev/replies/<attempt>-<run>/`, and the run writes one `.md` file per reply: the link to the comment on the first line, the reply after it. When the turn ends, after its push or landing, the manager reads the drafts and hands them to the poster, with the task's pull requests: the one GitHub reports open from the run's branch on the remote pinned before the run started, and any a landing opened or pushed to, on github.com (never one taken from the run's own command output); each ends as a line in the run's session, its reply's link or why it wasn't posted. A draft that is a link, resolves outside the checkout's `.fsdev/`, or is longer than 32 KB is refused unread. A turn that only answers on a merged or closed pull request posts nothing. New type exports: `ReviewReplyPoster`, `ReplyDraft`. A prompt builder's run context has `replyFolder` when a poster is set.
  - **workforce:** `operatorGitHub(…)` now also returns `reviewReplies`, the poster to hand the manager (types `OperatorGitHub`, `ReviewReplies` and its draft, pull-request, task and outcome shapes). It posts only in the operator's session, only on the task's own pull request or one the operator linked, only to a comment it reads from that pull request on GitHub, only when the author is a trusted reviewer (a listed bot, or a listed user who can push) or the operator linked the comment, with the body as a JSON field. An inline review comment gets GitHub's reply to that comment; a conversation comment or review summary gets a comment on the same pull request linking it. "The operator linked it" means a GitHub link in the message the user typed to start the filing turn (stamped on the task, `operatorLinks`, which a caller's metadata can't set), or in a steer that user sent the task. A pull request the operator linked is the only way a reply reaches a repository other than the task's own: it can then post on any repository the operator's token can write to. A link to an inline review comment that is itself a reply is answered on the top-level comment it replies to, the only one GitHub takes a reply to.

  Docs: apps/docs/docs/build/webhooks/github-reviews.md (a section on the coder's replies and what is refused), reference/workforce.md (`reviewReplies` beside `operatorGitHub`), reference/harness-runs.md (the reply folder beside the ask marker).

- 8111572: The error history shows a reopened report's earlier days as that earlier report (FIX-2838). When a failure comes back after its issue closed, the Error Reporter starts a new report under the same id. A day of the earlier report now reads as its own record, under its own path, with its own title, status, count and issue, instead of the new report's. History written before this release is told apart by its status entries.
- ce105b1: `fsdev gen` now registers `.mts` code files in a workforce folder (worker flows, blocks and resource modules, wherever it registers `.ts` and `.tsx`), and a `.cts` code file stops the app starting, named (FIX-2914). Both used to start the app while being left out of `workforce.gen.ts`, with nothing said. The generated file imports a `.mts` module as `.mjs`, the specifier TypeScript and bundlers resolve back to the source. A `.cts` module is refused rather than registered because the generated file default-imports every module, and a CommonJS `export default` arrives there wrapped as `{ default }`. Rename it to `.ts` or `.mts`.

  Docs: apps/docs/docs/reference/workforce-folder.md ("The kit accepts `.mts` and `.cts` in the same places. `fsdev gen` registers only `.ts` and `.tsx` …" becomes: `.mts` is registered like `.ts`; a `.cts` code file is refused at start-up) and apps/docs/docs/catalog/workforce/the-workforce-folder.md ("`fsdev gen` registers every `.ts` and `.tsx` file …" adds `.mts`).

- a29aa99: A lost schedule index heals itself, and GitHub polling says why it stops (FIX-2920).

  - **Kits get a start-up hook.** A kit's `install` may return `onStarted(host)`. It runs once per process, once the app serves (its router is built, or a job-queue worker starts processing), and never on `getRuntime()` alone. `host.userCells()` lists every user cell in the store and `host.readUserResources(cell, prefix)` reads one.
  - **`ScheduleIndex.ensure(entry)` is required.** It inserts an entry only when the index holds none for its cell and key, so a row still there keeps its due fire. The SQLite, Postgres and Vercel indexes implement it, and the conformance suite checks it. A custom `ScheduleIndex` must add it. `reassertSchedules` puts every enabled schedule of one cell back into an index through it.
  - **The workforce kit heals its indexes.** Once the app serves, every user's enabled clock routines and poll schedules go back into `routines.index` and `routines.poll.index`. A deleted or reset index file no longer leaves routines that never fire.
  - **GitHub polling says why it stops.** `readOperatorGitHubToken` is `operatorGitHubToken` plus where the token came from (`GITHUB_TOKEN`, which wins, or `gh auth token`) and why `gh` gave none. `checkGitHubToken` makes one `GET /user` call and returns the login, or why GitHub refused. A failing poll logs its reason once, and logs again when it works.
  - **The local cron logs a lease renewal that throws**, instead of idling without a word.

  Docs: apps/docs/docs/reference/schedules.md (`ensure` on the `ScheduleIndex` contract, and `reassertSchedules`), packages/scheduled/README.md (the new export), apps/docs/docs/build/webhooks/github-reviews.md (`readOperatorGitHubToken` and `checkGitHubToken` beside `operatorGitHubToken`), apps/docs/docs/concepts/kits-and-slots.md (the `onStarted` hook)

- d12e899: A pull request merged or closed after its coding task ended now reads that way in the run session's record. The session already follows each pull request it records, through the same subscription (the routines' poll, or the webhook) that brings it reviews and CI; when that follow delivers the pull request's close, the coding flow reads it once from GitHub and writes its state, and its title when the record has none, back to the record. If GitHub can't be asked, the state the close named is written instead, so the record never stays `open` after its close was heard. Before, the record was written only by the run and by its task's wait, so a pull request merged after its task ended kept reading `open`, and one recorded from a bare link had no title (FIX-2990).

  In `@flow-state-dev/workforce`, a task that fails or is cancelled no longer ends its session's pull-request follows: each is narrowed to hear only its pull request's close, and names no task. A close delivered to a task session whose tasks all failed or were cancelled lands without running a turn; a completed task's close runs one as before. A follow that commits after its task already failed is narrowed the same way and still gets its poll. `messageReceivedEntry` takes `onClosed: { resources?, run(ctx, closes) }`, called with a close no task wait or stop took, where `closes` carries the close's `outcome` when the provider named one; a throw is logged and the message lands as before.

  Only a pull request on `github.com`, or on the host set as `GH_HOST`, is asked about; one on any other host, an IP address or `localhost` is never asked, and takes only the state its close named. The same rule holds for a task's wait on its pull requests: one on any other host reads as unreadable, and the task holds, rather than handing that host the operator's `gh` credentials.

  In `@flow-state-dev/core`, `SubscriptionEvent` gains an optional `outcome`: with `closes`, how the closed subject ended, in the provider's word. GitHub's normalizer sets `merged` or `closed` on a pull request's close.

- 08600d4: With `operatorGitHub({ agentToken })`, `reviewReplies` now posts each reply with the agents' token, so the reply comes from the agents' account and the pull-request follow drops its echo as the subscriber's own action (FIX-3006). Before this, replies posted as the operator, were heard back as the operator's comments, and could start another run. Every check before a post (reading the pull request's comments, asking whether a reviewer can push) still uses the operator's token. Without `agentToken`, replies post as the operator, as before.

  Docs: packages/workforce/README.md and apps/docs/docs/build/webhooks/github-reviews.md (whose account a review reply comes from when the agents have their own) · apps/docs/docs/catalog/starters/teammates.md (the agents' account posts the replies too)

- d714b9f: A coding task's review of work already on a pull request now ends when that pull request merges or closes (FIX-3008).

  - **Merged:** the review settles as accepted and the task completes. Nothing more is pushed or opened.
  - **Closed without merging:** the review is asked again without that pull request, offering every way to land the work.
  - **A follow-up task hears its session's pull requests.** Each run follows the session's open pull requests again for its own task, so a follow-up hears their reviews, CI and merge. A pull request whose close the session already heard isn't followed again.
  - **`suspendForUser({ closedBy })`.** A stop can name events that end it unanswered (`{ event, key }`). The task's hold carries them (`source.closedBy`), and a followed pull request's close (`closes` on the message) ends a stop that names the same; the call then returns `{ cancelled: true }` with the task still running.
  - **`PULL_REQUEST_EVENT` moved to `@flow-state-dev/core/harness`.** It is no longer exported from `@flow-state-dev/harness-manager` or its `./browser` entry; import it from `@flow-state-dev/core/harness`.

  Docs: packages/harness-manager/README.md (the review's pull-request behaviour), packages/core/README.md (`PULL_REQUEST_EVENT` on `./harness`, and `suspendForUser`'s `closedBy`).

- 69db224: CI reaches a coding run (FIX-2980). A run's pull-request follow (`githubTrustedReviewers().follow`) now hears a failed check on that pull request whoever ran it (GitHub Actions, Vercel, any app), without listing the app as a trusted reviewer. A check that passed, was skipped, neutral or cancelled isn't delivered. Comments and reviews still need a listed sender: `github-actions[bot]` is never a trusted reviewer and never needs listing.

  A GitHub `check` event now carries only what GitHub sets: title `Check <name>: <conclusion>`, text lines `status: completed`, `conclusion: <conclusion>` and `head: <sha>`, and the check run's link. The name is the workflow's job name, so it is kept only when it matches `[A-Za-z0-9 ._()/:-]{1,64}`; any other is left out and the check reads as `a CI check`. The link is kept only when it is a run page on the event's own repository (`https://github.com/<owner>/<repo>/runs/<id>`, or `/actions/runs/<id>`, optionally `/job/<id>`); any other is empty. The run's `output` (title, summary, text, annotations) is no longer in the event's text, for any subscriber, because the workflow writes it.

  A pull request hears check runs only from its own branch on its own repository, so a fork's pull request at the same commit can't report on it. On a poll, a pull request whose head is on a fork (or a deleted one) hears no check runs; a run at the head commit is kept only when its check suite lists the pull request headed on this repository, and a GitHub Actions run only when the workflow run behind its suite is headed on this repository too (when that can't be read, the run is dropped: out of requests, `429` or a `5xx` holds the poll's mark so the next poll asks again; a token that can't read Actions moves on and logs a warning once per subscription). A poll that finds a finished run reads the head commit's check suites, and its workflow runs when one is an Actions run; a quiet poll reads neither. On a webhook, a check run is on a pull request only when its `pull_requests` entry is headed on this repository at its suite's branch, and its suite's `head_repository`, when sent, is this repository; otherwise it is the repository's alone.

  Docs: apps/docs/docs/build/webhooks/github-reviews.md (drop "To hear GitHub Actions, list `github-actions[bot]`"; say a failed check reaches the run whoever ran it, as name, outcome, commit and link, and a passing one doesn't)

- 99ab64d: Old stored shapes of tasks and coordinator requests are no longer read (FIX-3099): a task stored without its project stamp is filed and handed no project rather than its conversation's, a filed cascade owed with no ending time cancels every open piece of its task rather than guessing that time from its due time, and a coordinator request held in flight without its conversation's recent lines is refused.
- Updated dependencies [ffaee03]
- Updated dependencies [837c908]
- Updated dependencies [8bc3845]
- Updated dependencies [bc19c3d]
- Updated dependencies [a773670]
- Updated dependencies [c5e6759]
- Updated dependencies [60c2c3f]
- Updated dependencies [c30a1d9]
- Updated dependencies [d9bf42c]
- Updated dependencies [59e8192]
- Updated dependencies [b6cbda2]
- Updated dependencies [1bf85a9]
- Updated dependencies [e799484]
- Updated dependencies [2a694b8]
- Updated dependencies [28e37c7]
- Updated dependencies [990ebc5]
- Updated dependencies [8bbf0d1]
- Updated dependencies [302364e]
- Updated dependencies [687faa6]
- Updated dependencies [bad8114]
- Updated dependencies [a31b3ec]
- Updated dependencies [6f2338e]
- Updated dependencies [a79076d]
- Updated dependencies [0514f84]
- Updated dependencies [e8c6a5c]
- Updated dependencies [57512a6]
- Updated dependencies [1c21194]
- Updated dependencies [73aa85a]
- Updated dependencies [8ddda9c]
- Updated dependencies [f442cb5]
- Updated dependencies [a79076d]
- Updated dependencies [b668ed2]
- Updated dependencies [b0b9aa1]
- Updated dependencies [9937129]
- Updated dependencies [3a21218]
- Updated dependencies [df943f1]
- Updated dependencies [c9e90c3]
- Updated dependencies [a79076d]
- Updated dependencies [73b98c3]
- Updated dependencies [b0b9aa1]
- Updated dependencies [a526595]
- Updated dependencies [dc01275]
- Updated dependencies [df074bb]
- Updated dependencies [c67075e]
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
- Updated dependencies [20c2c80]
- Updated dependencies [fad1db5]
- Updated dependencies [0103b70]
- Updated dependencies [d75ab56]
- Updated dependencies [07a0422]
- Updated dependencies [a763ebb]
- Updated dependencies [896bb14]
- Updated dependencies [61dc2da]
- Updated dependencies [ee2d624]
- Updated dependencies [3cc2bc2]
- Updated dependencies [409cd9f]
- Updated dependencies [4d46510]
- Updated dependencies [2f1597b]
- Updated dependencies [bb38c77]
- Updated dependencies [933b24c]
- Updated dependencies [99ab64d]
- Updated dependencies [498c0bb]
- Updated dependencies [f3caacb]
- Updated dependencies [591c4b2]
- Updated dependencies [ad800d9]
- Updated dependencies [a29aa99]
- Updated dependencies [9365f1e]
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
- Updated dependencies [d714b9f]
- Updated dependencies [538a19f]
- Updated dependencies [cd1678c]
- Updated dependencies [e4575bc]
- Updated dependencies [dbab225]
- Updated dependencies [736a2d2]
- Updated dependencies [7b0cc61]
- Updated dependencies [6968618]
- Updated dependencies [6a33d3f]
- Updated dependencies [7a70d2e]
- Updated dependencies [7a6b090]
- Updated dependencies [45650b1]
- Updated dependencies [aec3d83]
- Updated dependencies [c51d3e6]
- Updated dependencies [60ea736]
- Updated dependencies [c6f5a95]
- Updated dependencies [e6236d8]
- Updated dependencies [923f1f6]
- Updated dependencies [bf6962d]
- Updated dependencies [4380b06]
- Updated dependencies [9930b5e]
- Updated dependencies [a8c9519]
- Updated dependencies [83a3f9d]
- Updated dependencies [096f58d]
- Updated dependencies [e2837fe]
  - @flow-state-dev/core@0.7.0
  - @flow-state-dev/orchestration@0.8.0
  - @flow-state-dev/engine@0.7.0
  - @flow-state-dev/workspace@0.6.0
  - @flow-state-dev/tools@0.4.0
  - @flow-state-dev/client@0.7.0
  - @flow-state-dev/react@0.7.0
  - @flow-state-dev/scheduled@0.5.0

## 1.0.0

### Minor Changes

- ffbe992: An app can follow and drive its users' worker sessions through package hooks and calls, with no stream, subscription or flow address of its own (FIX-2757).

  - **client:** a session feed's snapshot has `historyLoaded`, `true` once the history read has landed, so an empty session can be told from one still being read. `request(id).stream({ reconnect: true })` keeps following until the request ends: a failed connection opens again after the client's backoff (1 s, doubling, at most 30 s), resuming after the last event, without reporting it; five empty answers in a row (a request that already ended) or a 401, 403 or 404 still end it with `onError`, and `close()` ends it, a reconnect waiting on its backoff included. A user or org collection's handle has `listAll()`, every entry page after page, stopping with `CollectionReadStoppedError` on a repeated cursor or past 1,000 pages.
  - **react:** `useSessionFeed(sessionId, { itemTypes, client })` follows one session live (its items once the history lands, `[]` for an empty session even while its stream is still connecting; its unfinished runs and connection state, `loadEarlier`, and `followResponse` for a streamed send). `useRequestStream` takes `reconnect: true`, handed to the client's stream above, a `client` of the host's own, and asks for no flow while `enabled: false`. `useResource` takes `client` and `pollIntervalMs` at user and org scope.
  - **workforce:** the workforce client opens a new session with a worker (`startSession(worker, { fields })`, writing the app's session fields at open), sends to it (`send`, or `send(..., { stream: true })` for the streamed `Response`), each on the instance of its flow that owns the session, stops its running turns (`stopTurns`, resolving to the ids it stopped) and runs a failed turn again (`retryTurn`). `operatorGitHub({ operator, token })` and `operatorGitHubToken()` give a single-user host GitHub routines on the operator's own token, for the operator alone.
  - **harness-manager:** each coding board row names `runFlow`, the flow its run's session runs on, so a screen reads that run's own stream without looking the session up.
  - **workspace:** `sessionRepositorySource({ field, repositories, check })` is the run source for a host whose sessions each work in one repository a session field names; `listedRepository` maps a path or `file://` remote to the listed repository it is. `setupCommandFrom(value, setting)` reads a setup command from a setting, beside `checkCommandsFrom`.
  - **store-sqlite:** `sqliteScheduleIndex({ filename })` is a schedule index on a SQLite file of its own.

  Docs: packages/client/README.md (the session feed snapshot's `historyLoaded`; `request(id).stream`'s `reconnect`; a collection handle's `listAll`), packages/react/README.md (`useSessionFeed`; `useRequestStream`'s `reconnect` and `client`; `useResource`'s `client` and `pollIntervalMs`), packages/workforce/README.md (the client's `startSession`, `send`, `stopTurns`, `retryTurn`; `operatorGitHub`), packages/harness-manager/README.md (the coding board row's `runFlow`), packages/workspace/README.md (`sessionRepositorySource`, `listedRepository`, `setupCommandFrom`), packages/store-sqlite/README.md (`sqliteScheduleIndex`)

- e3ca793: User and org collections are read by entry with no session, and a client writes an entry only through the flow the collection names (FIX-2624).

  - **core:** `defineResourceCollection` takes `runBy` and `canWrite`, with the same rules as a single resource: an org collection on `runBy: "default"` with no `canWrite` refuses to start. A collection's `canWrite({ key, prev, next, userId, orgId })` gets the entry's storage key, no `prev` on a create and no `next` on a delete. Also refused at definition: `runBy` without `client: { state: { read: true } }`, and `runBy: "default"` with `writable: false` or an eviction policy.
  - **engine:** `GET /api/flows/resources/:scope/:pattern/entries` lists the caller's entries (`{ items: [{ topic, storageKey, value, version }], nextCursor }`, with `limit`, `cursor` and `topicPrefix`), and `GET .../entries/:entry` reads one (`null` when absent). The default write flow's `set` takes an `entry` for a collection, and its new `delete` deletes one, each at the version the client read, behind the owner rule of an owner-keyed collection and the collection's `canWrite`. Each entry write publishes the entry's change on its user or org topic. A collection's address is its pattern; reading it at `GET /resources/:scope/:key` answers 400.
  - **client:** `client.resource(collection)` returns `list()`, `entry(key)` (with `read()`, `set()`, `update()` and `delete()`) and `send(action, input)`. A single resource's handle gets `send` too: a named action of the resource's own `runBy` flow, with no session.
  - **react (breaking):** `useResource(def, { session })` replaces `useResource(session, ref)`; the old form is gone, with no alias. Migrate `useResource(session, "soul")` to `useResource(soul, { session })`. It returns `{ value, stale }` instead of `{ clientData, fetchContent }`: a user or org resource or collection is read with no session and kept current on its scope's change notices, with `set` and `update` (a collection's take an entry, and it has `delete`). For a session resource's content, use `useResourceContent`.
  - **workforce:** the workers collection is written through the roster flow (`runBy: { flow: "workforce-roster" }`). `createWorkforceClient`'s `hire`, `fork`, `edit`, `reset` and `fire` no longer find or make a roster session, and the organization a worker's conversation is derived under comes from the roster flow's identity read. The client it's built over needs `resource` (any `createClient` client has it).

  Docs: apps/docs/docs/resources/client-access.md (listing and reading a collection's entries by scope; the two entries routes in the endpoint table; the reshaped `useResource`), apps/docs/docs/resources/client-writes.md (collection entries: `set` and `delete`, the collection `canWrite` check), apps/docs/docs/client/react.md (`useResource(def, { session })` and its result), apps/docs/docs/client/overview.md (`client.resource` on a collection, `send`), packages/core/README.md, packages/client/README.md, packages/react/README.md (`useResource`), packages/workforce/README.md (roster writes)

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

- 9662c34: You can rename your own workers, and edit a standard worker for yourself (FIX-2526).

  - **Names:** `hire` and `edit` take `name`, a display name kept apart from the id. The id stays the worker's address for messages, tasks and sessions, so a rename moves nothing. A blank name, or `edit` with `name: null`, clears it. Rows stored before this release read as having no name. The roster, the identity line and the client's `roster()` show the name.
  - **Editing a standard worker:** `edit` on a standard worker's id no longer refuses. The first edit copies the worker from its `WORKER.md` onto the caller's own roster under the same id, then applies the change. From the next turn, that user's turns read their copy; every other user still gets the file's. The copy is a snapshot: a later change to the file doesn't reach a user who has a copy until they reset. `hire` and `fork` onto a standard id are still refused, and a flow kept for standard workers (`standardOnly`) still refuses an edit.
  - **`reset(id)`:** a new roster action, and `WorkforceClient.reset`, that deletes the caller's copy of a standard worker, so their next turn reads the file again.
  - **`RosterEntry.edited`:** `true` on a standard worker the caller has their own copy of. Both rosters list such a worker once, as `standard: true`. `RosterEntry.name` is now the row's own name for any worker, else the file's.

  Docs: packages/workforce/README.md (`hire`/`edit` take `name`; `edit` on a standard worker makes your copy under its id; `reset`; `RosterEntry.edited`; drop the line that standard workers can't be edited), apps/docs pages on hiring and editing workers (same; in `apps/docs/docs/workforce/durable-hire.md` that includes the standard-worker definition that says nobody can change one while the app runs, the roster's action count, which grows from four to five with `reset`, and the line that a deploy changing a file changes the worker for everyone, which no longer holds for a user with their own copy; also `workforce/overview.md`, `workforce/workers-on-disk.md` and the Standard worker entry in `glossary.md`).

- 50b2f19: The Error Reporter says plainly where a report is, and the operator can open it in one click; no reply names a report by its fingerprint (FIX-2791).

  - **workforce (breaking for a reader of the tool's answer):** `reportProblem` no longer answers `{ decision, reportId }`. It answers the report's `status` in words (`drafting`, `waiting in Inbox`, `filed`, …). A new report adds `waitsIn` and a `note`; for the operator, a report that already exists adds its `title`, its `inbox` link while it waits and its `issue` once filed. Anyone else gets the status alone (`waiting in the operator's Inbox`).
  - **workforce:** a new reporter option, `inboxLink: ({ sessionId }) => string`, builds the link to a report's Inbox item from the report's own session (`error-report~<id>`). When a report starts waiting in Inbox, the reporter's conversation gets a line with its title, where it came from, how often it was seen and, for the operator, that link. A Lab with no `inboxLink` gets the words with no link; a report the Lab files without asking (`preview.autoFile`) gets no line.
  - **workforce:** an `error-history` record gains `inbox`: the operator's link to the report's Inbox item while it waits, as a Markdown link; `null` for anyone else and once it stops waiting.
  - **workforce:** the preview's ask says where the report came from and how often it was seen (`From a failed task (Tidy checkout) · seen 3 times. File it?`), and its `data` carries `source`. A _Filed_ line for a report with no draft names its error's first line, never its id.
  - **shift-manager:** `/inbox/<sessionId>` opens the ask no task holds that waits in that session, found only among the user's own Inbox items; any other id opens nothing, as an unknown one does. The devteam Lab sets `inboxLink` to `./inbox/<sessionId>`, relative to the page's base, and chat resolves a relative link against the page's base (`<base href>`) rather than the origin's root, so the link opens under a proxy's sub-route too.
  - **shift-manager:** Inbox groups every ask no task holds under the worker that raised it, with a count (`error-reporter · 3 waiting`), each showing its heading and, when it differs, its message's first line. A task's item stands on its own.

  Docs: apps/docs/docs/workforce/error-reporter.md ("From failure to filed issue": what the reporter says at each step; "Options": `inboxLink`), packages/workforce/README.md (the reporter's options), Shift Manager's Inbox grouping in its release notes.

- fe85f56: The Error Reporter keeps a history of what it saw and what it did, and workers can read it with the general resource tools (FIX-2793).

  - **workforce:** every occurrence the reporter takes in (past a report's five kept occurrences, and a held request by its task) and every status change of a report (with the issue's identifier and link once filed) is written to an hourly history in the reporter's own `error-reports` collection, at most 250 entries an hour (the rest counted as cut), kept 90 days. A new read-only collection, `defineErrorHistoryCollection({ reporter })` (resource name `ERROR_HISTORY_RESOURCE`), shows it as one record per report a day at `error-history/<YYYY-MM-DD>/<ref>`: its title, status in words, counts, task ids, issue and entries. It is `llmReadable`, so `searchResources` (narrow by day with the prefix `error-history/<YYYY-MM-DD>`) and `readResourceContent` reach it. The operator reads every report; a user reads only reports of their own failures, and other reports read as unknown. `ErrorReporter` gains `readHistory(days)`.
  - **core / engine:** `readResourceContent` reads a record of a projected collection that opted in with `llmReadable`, by the uri `searchResources` returned; a projected ref carries the collection's `config.llmReadable`.
  - **shift-manager:** the DevTeam's Shift Coordinator and error-reporter answer "what was reported, and was it filed?" by searching and reading the error history themselves.

  Docs: packages/workforce/README.md (Error Reporter: the history and `defineErrorHistoryCollection`), packages/core/README.md (`readResourceContent` over projected collections), packages/shift-manager/README.md (asking what was reported)

- 9e77cd9: **Breaking:** a worker flow names each entry the framework calls by its documented string, the way it names its `respond` action, and the `*_ENTRY` constants for them leave the `@flow-state-dev/workforce` root with no alias (FIX-2463). An old import fails to compile with "has no exported member".

  - **The names:** `work` (a task entry, built by `workerTaskEntry`), `onTaskSteered` (`steerTurnEntry`), `onMessageReceived` (`messageReceivedEntry`), `onWorkstreamOpened` (`workstreamOpenedEntry`), and `onTaskSettled` (orchestration's `taskSettledEntry`, spread by `board.entries(turn)`). Write `task: { actions: { work: workerTaskEntry({ name, turn }) } }` and `internal: { actions: { onMessageReceived: messageReceivedEntry({ installation, flowKind }) } }`. The strings themselves are unchanged.
  - **Removed from the root:** `WORKER_TASK_ENTRY`, `STEER_TURN_ENTRY`, `MESSAGE_RECEIVED_ENTRY`, `WORKSTREAM_OPENED_ENTRY` and `FILE_SCHEDULED_TASK_ENTRY`. `MESSAGE_RECEIVED_ENTRY` also leaves `@flow-state-dev/workforce/browser`.
  - **New refusal at hire:** a piece one of those factories built, under any other name or in another section (`onTaskSteerd: steerTurnEntry(...)`, say), is refused by `hireWorkforce` and `workerFlowProblems`, naming the entry it belongs under. Before, a misspelled steer or workstream entry was hired and its turn never ran.

  Docs: packages/workforce/README.md (every `MESSAGE_RECEIVED_ENTRY`, `STEER_TURN_ENTRY`, `WORKER_TASK_ENTRY` and `WORKSTREAM_OPENED_ENTRY` example and table row becomes the string; the entry names are documented strings, and a misnamed factory piece is refused at hire), apps/docs/docs/workforce/messaging-workers.md and apps/docs/docs/workforce/projects.md (the entries as strings: `onMessageReceived`, `onWorkstreamOpened`), packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (`onTaskSteered` and `onMessageReceived` as strings in the coder flow example)

- e804004: **Breaking:** `SUBSCRIPTION_ROUTE_ENTRY` and `SUBSCRIPTION_DELIVER_ENTRY` leave the `@flow-state-dev/workforce` root with no alias, the same as the other `*_ENTRY` constants (FIX-2463). An ingestion that feeds events through the engine's `routeServiceEvent` names the routing entry by its documented string: `entry: "routeSubscriptionEvent"`. The delivery entry is `"deliverSubscriptionEvent"`. The strings themselves are unchanged, so nothing persisted or in flight reads differently. An old import fails to compile with "has no exported member".

  Docs: FIX-2463 — packages/workforce/README.md (the subscriptions section and the API table row name the entries as strings, `routeSubscriptionEvent` and `deliverSubscriptionEvent`, not `SUBSCRIPTION_ROUTE_ENTRY` / `SUBSCRIPTION_DELIVER_ENTRY`), packages/engine/README.md (`routeServiceEvent`: workforce's subscriptions route through the `routeSubscriptionEvent` entry, not `SUBSCRIPTION_ROUTE_ENTRY`)

- 99e1c9d: A subscription can now say what it wants in code or in a sentence: the app's own custom screens, and an `interest` screen a model judges once per event (FIX-2537).

  - **workforce:** `SubscriptionProvider` gains `screens`: `custom`, the app's own screens declared once by name and run in declared order, each a function `(event, entry, ctx) => string | undefined`, sync or async (it may read the app's data, such as a resource it declares in `resources`; it never asks a model) (a string refuses with it, `undefined` passes, a throw refuses as `custom:<name>: failed`), and `interestModel`, the one evaluation model the `interest` screen asks.
  - **workforce:** an event routine's trigger (`saveRoutine`, `{ event: { … } }`) lists `{ screen: "custom", name }` and `{ screen: "interest" }`. It refuses an undeclared name (`no_screen`, naming the provider's screens) and `interest` on a provider with no model (`no_interest_model`). The roster's `saveRoutine` description lists the provider's custom screens. Delivery runs the custom screens again on the saved subscription; `interest` is judged once, in routing.
  - **workforce:** `interest` asks one evaluator call per routing run, a yes or no per distinct sentence, only of the subscriptions every code screen passed; each sentence is quoted to the model as data, fenced and capped at 200 characters. A failed call (or more than 32 distinct sentences) refuses its askers `interest: unjudged`, with no retry and no generator fallback. No subscription that lists `interest`, no model call.
  - **workforce:** a verdict gains an optional `failed: true`, set only when a screen couldn't run (a custom screen that threw or answered with no string, or one the provider doesn't declare). `unheard(routed)` says whether every subscription refused an event on its content, and `refusedOnContent(verdict)` reads one verdict: an `interest: unjudged` refusal, a `failed` one, or `no verdict` is not on content. An app's own reason, or a listed word, that ends in ": failed" still is.
  - **workforce:** a pass's verdict reason is now `passed its screens` (was `passed the config screens`), or `interest: matches` when the model decided it.

  Docs: packages/workforce/README.md (Subscriptions: custom screens on the provider, `interest` and its one call per event, `unjudged`, `unheard`), apps/docs/docs/workforce/messaging-workers.md (Messages from a service: the sentence is read by the `interest` screen when listed; "screens don't read it" no longer holds)

- 4394069: A session, user or org field that a block or capability declares with a default now reads as that default on a fresh or older record, with no restating on the flow (FIX-2576). Three upgrade refusals come with it. `defineFlow` throws when two declarations of one field (the flow's, a block's, a capability's) differ in type or default, naming the field and both declarers. It also throws on a default factory (`.default(() => ...)`) that would never run: one a block or capability declares that isn't the flow's own session factory, and any in user or org state, the flow's own schema included. Use a static default, or declare the factory on the flow's session schema. Reads now fill static defaults only and never run a factory, so a stored record always reads the same value: a factory default runs only when a new session is born. A field whose schema declares a factory default or a `z.lazy` anywhere is read exactly as stored, so a static default nested inside such a field no longer fills on read. A block, capability or user/org declaration whose field holds a `z.lazy` is refused at `defineFlow`. The one behaviour change from before: a stored session that lacks a field the flow defaults with a factory reads that field as missing, where it used to read a fresh value on every read. The server refuses to start when two flows type or default a shared user or org field differently. `hireWorkforce` no longer requires a manager flow to spread the board's `sessionStateShape` into its session schema.

  Docs: apps/docs/docs/fundamentals/state-and-scopes.md (Schema bubbling: block and capability declarations now fill defaults, drop the "only the flow's own stateSchema" paragraph and the restate advice, add the two refusals; Creating sessions: defaults from every declaration the flow reaches) · apps/docs/docs/fundamentals/capabilities.md (a line beside the `sessionStateSchema` row) · packages/workforce/README.md and apps/docs/docs/workforce/delegating-work.md (a manager flow no longer needs to spread `sessionStateShape`)

- 21d31bc: Routines: one name, list and tool set for everything that fires on its own as a user (FIX-2614). A routine has one trigger: a clock (a schedule that files a task) or an event (a subscription to one thread). Stored schedules and subscriptions don't change.

  - **workforce:** four verbs over both triggers, as roster-flow actions for the user and as a worker's tools through the routines capability: `listRoutines`, `saveRoutine({ name?, trigger: { clock } | { event }, task?, worker?, description? })`, `pauseRoutine({ id, paused })` and `deleteRoutine({ id })`, named by `ROUTINE_VERBS` and `LIST_ROUTINES_ACTION`. A routine's id is `clock:<key>` or `event:<subscription id>`. Each listed routine (`listedRoutineSchema`, `ListedRoutine`, also from `./browser`) says who made it (`madeBy`, `routineMakerSchema` / `RoutineMaker`: the user, a worker, or the app). A paused event routine leaves the thread index; a resume turns it back on from its saved subscription, checking read access, and keeps its task and tenant. The user reaches all their routines; a worker reaches only the ones that act through it (`not_yours`).
  - **workforce:** `createRoutinesCapability(installation)` replaces the factory that returned the subscribe and unsubscribe tools: a worker flow adds routine management with `uses: [routines]`, opt-in (`hireWorkforce` adds it to no worker). Its tools are the four verbs; its providers and schedule index are the ones `hireWorkforce` was given, so they're set once. There is no tools-map form: `routineTools`, from this change's drafts, is not shipped. `hireWorkforce`'s `routines: { index?, providers?, declared? }` (`RoutinesOptions`) replaces the option that took a schedule index. `listedRoutineSchema` and `LIST_ROUTINES_ACTION` replace the schema and the action constant that listed clock routines. The roster actions that saved, listed and deleted a clock routine are gone, with no aliases.
  - **workforce:** `routines.declared` (`DeclaredRoutine[]`): the app's own routines, seeded into each user's collections when their roster flow runs a request (or only an entry's `owner`'s), under `declaredRoutineKey(entryId)` and written only when missing or changed. The user may pause one; save and delete refuse with `declared`. A config change keeps the pause. `hireWorkforce` throws on an entry that would never fire. `everyMinutes` must be one of `ROUTINE_CADENCES` (5, 10, 15, 20, 30, 60); a pushed provider ignores it.
  - **workforce:** `subscribe(ctx, providers, input, target?, write?)` takes an optional server-side `SubscribeTarget` `{ sessionId, flow, worker, taskId?, tenantId? }` and `SubscribeWrite` `{ id?, madeBy? }`. Every subscription write and end (`subscribe`, `unsubscribe`, a task's ending) is now decided on the saved subscription: an end other than a pause is final until a fresh `subscribe`, and the thread index holds a subscription only while it is on, under a slot that names its owner. A task's failure or cancel also ends its paused subscriptions. Delivery re-runs the screens on the saved subscription and takes out an index entry it no longer backs. A delivery to a user's not-yet-open conversation with a worker opens it.
  - **scheduled:** a schedule takes an optional `metadata` record, kept and never read by the resolver, the index or dispatch.
  - **shift-manager:** _Scheduled work_ is now **Routines** (`/routines`; `/schedules` still opens it): clock and event routines in one list, each with its maker, paused, resumed or deleted from its line. An app's routine can only be paused.

  Docs: packages/workforce/README.md (a Routines section before Subscriptions: the four verbs and their inputs and answers, who reaches what, `createRoutinesCapability` and `uses: [routines]`, `routines.declared`; the roster paragraph's schedule actions become the routine verbs and `routines: { index }`; Subscriptions' tools become the routines capability and its "ends" list names `deleteRoutine` and pause; the API table rows for `createRoutinesCapability`, `subscribe(…, target?, write?)` with `SubscribeTarget` / `SubscribeWrite`, and `hireWorkforce`'s `routines`), apps/docs/docs/workforce/delegating-work.md ("Recurring work" becomes "Tasks on a clock" on `saveRoutine` / `listRoutines` / `deleteRoutine` / `pauseRoutine` and `routines: { index }`), apps/docs/docs/shift-manager/overview.md (the _Scheduled work_ row becomes _Routines_, with its new link anchor), packages/shift-manager/README.md (the sidebar list names Routines), a new `workforce/routines.md` page after `messaging-workers` with the subscribe section shrunk to a link, and the published glossary's _Routine_ row. The same PR deletes the FIX-2614 published-pages exemption in docs/contributing/glossary.mjs.

- 5f1c26a: **Breaking:** eleven names leave the `@flow-state-dev/workforce` and `@flow-state-dev/workspace` roots, with no alias (FIX-2641). An old import fails to compile with "has no exported member".

  - **workforce:** `taskBriefOf`, `taskBriefMetadata` and the `TaskBrief` type leave the root. They stay on `@flow-state-dev/workforce/browser`, beside `delegateAnswerOf`: a client reads a task's brief with `taskBriefOf(item)`, which answers `{ taskId }` for a message item that is a task's brief and `undefined` for any other. To migrate, import them from `@flow-state-dev/workforce/browser`.
  - **workforce:** the subscription storage internals leave the root and are no longer exported: `SUBSCRIPTIONS_RESOURCE`, `SUBSCRIPTION_CURSORS_RESOURCE`, `SUBSCRIPTION_INDEX_RESOURCE`, `MAX_SCREEN_TERMS`, `screenVerdictsSchema`, and the `ListedScreen` and `SubscriptionCursor` types. A flow declares the subscription resources through `subscriptionResources`; the shapes stay public as `listedScreenSchema`, `subscriptionCursorSchema` and `screenVerdictSchema`, and a `subscribe` input's screens are typed by `SubscribeInput["screens"]`. Nothing persisted changes.
  - **workspace:** `LAND_TIMEOUT_MS` leaves the root and is no longer exported. A landing still defaults to two minutes when `LandRequest.timeoutMs` is unset.

  Docs: packages/workforce/README.md ("Reading a task's lines in a client": a task's brief is read with `taskBriefOf(item)` from `@flow-state-dev/workforce/browser`, which answers `{ taskId }`, next to `delegateAnswerOf`). The other ten names never had a README entry, so no other README changes.

- 5c7de6e: A conversation board task is read as it was stored. Status `blocked` stays `blocked`; it is not shown as `held` (FIX-2833).

  Docs: packages/workforce/README.md

- c7ce9ff: A flow's `reads` are removed; views replace them (FIX-2623).

  - **core, breaking:** `defineFlow` refuses a `reads` key with an error naming views, rather than defining the flow and serving nothing. `ReadConfig` and `ReadEntry` are removed from `@flow-state-dev/core` and `@flow-state-dev/core/types`, with no alias. Declare each read as a session view instead: `views: { name: defineView({ scope: "session", block }) }` (the block declares its `outputSchema`).
  - **engine, breaking:** the read route, `POST /api/flows/:flowKind/:sessionId/reads/:readName`, is gone, and so is `runRead` from `@flow-state-dev/engine/internal`. A session view answers at `POST /api/flows/:flowKind/:sessionId/views/:viewName` with `{ output, topics }`.
  - **client, breaking:** `client.flow(kind).read(name, input, { sessionId })` is removed. Call `client.view(viewRef(flow, name), input, { sessionId })`, or `useView` in React, which also keep the answer current from the topics it names.
  - **orchestration, breaking:** `taskToolReads` is removed from `@flow-state-dev/orchestration/internal`. A board's task list is `taskToolViews(collectionId, resolve)`, watched through `taskListViewRef(flow, board)`.
  - **workforce:** the coordinator, the agent worker flow and `defineSessionBoard` serve the conversation's task list as the session view `listTasks_tasks` only; `defineSessionBoard(...).reads` is gone (spread `views` instead).

  Docs: packages/core/README.md and packages/engine/README.md (reads, `ReadConfig`, the read route and `runRead` leave), packages/client/README.md (`flow(kind).read` leaves; `client.view`), packages/orchestration/README.md (`taskToolReads` leaves), packages/workforce/README.md (`defineSessionBoard`'s `reads` leaves), packages/harness-manager/README.md (the run-changes section: `POST .../reads/changes` becomes the `harnessRunChangesView` session view), apps/docs pages on flow reads (retire; point at Views).

- 1600ca1: A coding task that opens a GitHub pull request hears each review, comment and CI result on it once, through a signed webhook, from `service:github` (FIX-2535).

  - **workforce:** `githubServiceFlow({ provider, installation, trustedBots, agentHandles })` is GitHub's service flow, with the webhook route declared. `githubSubscriptionProvider({ token })` answers who can read a repository and who the user is on GitHub, on the user's own token. `followPullRequest({ providers })` subscribes a coding session to each pull request it records, hearing its reviews, comments and CI until it merges or closes. `normalizeGitHubEvent` maps a webhook payload, or a poll's object of the same shape, to normalized events; `defineSubscriptionServiceFlow` takes `normalize` (declares the webhook route) and `maxOwnerRuns` (the most subscriptions one event reaches, 100 by default).
  - **core:** a webhook provider entry can be a service route, `webhooks: { <provider>: { service: { entry, normalize } } }`, instead of `on`. `WebhookSubscriptionConfig` is now a union of the two, so code that reads `.on` off it must check for `undefined`. The normalized subscription event gains an optional `addressed: true` when it asks the app's agent. `writePullRequests` takes `onRecorded`, called once per newly recorded pull request; `followRecordedPullRequests(ctx, follower)` hands a request's new pull requests to a `PullRequestFollower`.
  - **engine:** the webhook transport routes a service route's events through `routeServiceEvent`, as `service:<provider>`, answering 202 once each owner run is recorded, 503 when one wasn't.
  - **harness-manager:** `harnessManager({ onPullRequestRecorded })` hands each pull request a run records to the follower, mid-turn.
  - **workspace:** the branch check hands the pull requests it records to the request's follower.

  Docs: packages/workforce/README.md (GitHub's service flow, the provider, `followPullRequest`, the webhook mount), packages/core/README.md (the `service` webhook form, `addressed`, `onRecorded`), packages/engine/README.md (the service route in the webhook transport), packages/harness-manager/README.md (`onPullRequestRecorded`), apps/docs/docs/server/webhooks.md (the service route beside bindings), apps/docs/guides/webhooks-github.md (mount the flow; a task follows its pull request; `sessionId` routing for GitHub is gone)

- 556aabe: The roster flow answers a new user view, `inbox` (`inboxViewRef` in `@flow-state-dev/workforce/browser`): what waits on the user across all their sessions, and every row on their conversation boards, as `{ items, tasks }`, built on the server and typed by the view. Each ask names its worker, or none for a run with no conversation; each row names its board owner. It wakes when an ask is raised or answered and when a board row is written, never for a streamed reply or a turn elsewhere (FIX-2774).

  Docs: packages/workforce/README.md (the roster flow's views)

- 41dcd7e: A session can now announce something once on a topic the app declares, and every routine of the same user that follows that topic hears it once, as a message from `service:internal` (FIX-2630). Build the topics with `internalServiceFlow({ installation, topics })`, give its `provider` to `hireWorkforce`'s `routines.providers`, and publish with `publishEvent` (a worker's tool through `capability`, or a function a block calls); an undeclared topic or event kind is refused at publish and at subscribe, and a chain of announcements stops at the message budget.

  Docs: workforce/routines.md (a "Topics your sessions publish" section: declaring topics, `publishEvent` as a tool and a function, following a topic with a routine, own user and tenant only, the message budget as the loop guard), packages/workforce/README.md (`internalServiceFlow` and `publishEvent`), apps/docs/docs/advanced/inbound-transports.md (the one-to-many line beside `dispatcher()`: a published event reaches every routine of its user that follows its topic, where a dispatch reaches one named entry)

- e238e18: A feature can ship as a kit, and an app installs several kits in one list, in any order (FIX-2626).

  - **core:** `defineKit({ name, config, requires, slots, contributes, directory, install })` defines a kit and returns its factory; the app calls the factory with the kit's config, which is checked there. `slot.keyed(schema)` and `slot.list(schema)` declare the places other kits fill. A kit's `contributes({ config, slots })` fills the slots of the kits it requires, by slot key (`workforce.slots.workerFlows`), and sees its own slots already filled. `kit(config).without(slotKey, key?)` drops one kit's contribution, or one entry of it.
  - **engine:** `createFlowState({ kits, fill, root })` installs kits in `requires` order, fills each slot once (a keyed slot takes a record, or entries keyed by their `id`; a list appends, the app's `fill` last) and serves each kit's flows beside `flows`, which is now optional. A list nobody can install throws at construction, naming every problem: a missing or circular requirement, a duplicate key (naming both kits), a fill by a kit that doesn't require the slot's owner. A kit's folder is read at start-up, and a file in it that the kit's reader didn't use stops the app starting, naming each file. A kit's default folder reads against `root` (the working directory unless given); a `directory` in a kit's config reads against the working directory. The new Node-only subpath `@flow-state-dev/engine/folder` carries the walk primitives a kit's folder reader uses.
  - **workforce:** `classify`, `openRoot`, `openStructuralDirectory`, `refusedSymlink`, `unreadable`, `IGNORED_ENTRIES` and their types moved from `@flow-state-dev/workforce/loader` to `@flow-state-dev/engine/folder`, with no alias. Import them from there; `openRoot` now takes a second argument naming the folder (`openRoot(root, "workforce directory")`).

  Docs: a new _Kits_ page in Core → Fundamentals, after _Capabilities_ (`defineKit`, `slot`, `requires`, `contributes`, `directory`, the `fill` and `root` options, one folder per kit and the used-or-refused rule); apps/docs/docs/api/server.md (`createFlowState`'s `kits`, `fill`, `root`; `flows` optional); packages/core/README.md (`defineKit`, `slot`); packages/engine/README.md (`kits`, `fill`, `root`, and the Node-only `@flow-state-dev/engine/folder` subpath); packages/workforce/README.md (the walk primitives row moves to the engine subpath).

- c049036: `createWorkforceCapability` drops the `agents` and `catalog` option types; either is now an unknown option, rejected by TypeScript and ignored at runtime. Pass `roster` and `inventory`; a tool catalog reaches a worker flow through `defineAgentWorkerFlow({ catalog })`. The refusals of `messages.hopLimit` and a worker naming the `handOff` tool, and the reads of a coordinator's saved `handOffs` and `deliveries`, are gone, and the conversation ledger no longer lists a row's `questions` (FIX-2454).

  Docs: none. The old names and shapes are removed outright, with no refusal message.

- 1a2eaf3: Keep a screen current on change notices with one call, `client.live`, the live read (FIX-2551). Every watch in the framework now runs on it, so every live screen behaves the same way.

  - **client:** `client.live(topics, { read, onValue, hear, paths, onStale, onError, pollIntervalMs, readNow })` reads now and again on each notice under `topics` that `hear` (which notices) and `paths` (which resource paths, as roots or roots per scope) let through. One read runs at a time with at most one waiting, however many notices land; a waiting read is handed the notice that woke it, or `null` for several different ones. A value is reported only when it changed, compared by value. A read that fails tries again on its own, 1 s doubling to 30 s, and `onStale(true)` says the screen is stale until a read lands (`onStale(false)`). Where push can miss a change it reads on a timer, every 3 s by default (`pollIntervalMs: null` for none). With `topicsFromResult: true`, `read` returns `{ value, topics }` and the live read re-subscribes when that set of topics changes, then reads once more. Returns `{ refresh(), close() }`. New types: `LiveRead`, `LiveReadOptions`, `LiveReadWithTopicsOptions`, `LiveResult`, `LivePaths`.
  - **react:** a `useSubscription` read that throws, and a live panel's read that fails (`Roster`, `BoardColumns`, `BoardList`, `useSessionList`), now try again on their own, 1 s doubling to 30 s. Before, they waited for the next change, which while push is up may never come. `useSubscription`'s signature is unchanged.
  - **workforce:** `watchRoster` runs on `client.live`: a failed read is tried again on its own, with no change needed. `WorkforceClientSource` now picks `live` from the client instead of `subscribe`; a full client from `createClient` already has it. If you pass a slice of your own, add `live`.
  - **shift-manager:** the snapshot's lapsed read tries again on the client's backoff (1 s, doubling to 30 s), where it used its own (2 s, doubling).

  Docs: apps/docs/guides/realtime.md (keeping a screen current is `client.live`; how `hear` and `paths` decide which notices read, the retry and `onStale`, the 3 s timer, and topics from the last result), packages/client/README.md (a `client.live` row and example beside `subscribe`), apps/docs/docs/api/client.md (same as the client README), apps/docs/docs/client/react.md and apps/docs/docs/api/react.md (where they describe `useSubscription`: it runs on the live read, and a read that throws tries again on its own), packages/workforce/README.md (`watchRoster` retries a failed read; `WorkforceClientSource` needs `live`). No new page.

- ae106d2: Every projects flow built from `defineProjectBlocks` now serves the project setup view and each user's connector keys route, and an app reads the organization and four collections it used to name by hand (FIX-2775).

  - **workforce:** `defineProjectBlocks({ projectCoordinator })` takes the worker each user's project coordinator runs as. Its `views` always carry `projectSetup`, which answers `{ projectCoordinator }`, `null` when the option is absent, read with no session. A browser reads it with `projectSetupView` from `@flow-state-dev/workforce/browser` (`client.view(projectSetupView, {})` or `useView`). Its answer's type is `ProjectSetup`, and the view's definition type is `ProjectSetupView`; both are on the root and on `/browser`.
  - **workforce:** `defineProjectBlocks(...).connectorKeys` is the keys route as an inbound transport adapter: mount it with `createFlowState({ adapters: [projects.connectorKeys] })`. At `CONNECTOR_KEYS_PATH` (`/api/flows/mcp-credentials`, on the root and on `/browser`), `GET` answers each server in `mcpServers` and when the caller set a key for it (`ConnectorKeyStatus[]`, each `{ name, setAt }` with `setAt` `null` when unset; never the key), `POST <path>/<server>` with `{ value }` sets one and `DELETE <path>/<server>` clears it. The caller is the user the projects flow's sign-in verifies; anyone else gets 401 before anything is read. A host that offers no servers serves no route. Keys stay under `mcp-credentials/<server>` in the user's scope. `connectorKeyStatuses(host, cell, servers)`, on the root, reads the same answer on the server from the host's stores for one user's cell, for a host's own start line.
  - **workforce:** `WorkforceClient.organization()` answers the organization the server acts in for the signed-in user, read once per client. A 401 or 403 rejection is a refusal.
  - **workforce:** `@flow-state-dev/workforce/browser` exports `workerInventoryResource`, `projectsResource`, `privateProjectsResource` and `workerMessagesResource`, for `client.resource(def)` or `useResource(def)`, typed by what each collection's browser read publishes.

  Docs: packages/workforce/README.md (`organization()`; the four collection definitions on `/browser`; what `defineProjectBlocks` now serves: the `projectSetup` view with `projectCoordinator`, `ProjectSetup` and `ProjectSetupView`, and the `connectorKeys` route with `CONNECTOR_KEYS_PATH`, `ConnectorKeyStatus`, `connectorKeyStatuses`, its answers and refusals).

  - **workforce:** the connector keys route refuses a set or clear sent from another site (`sec-fetch-site: cross-site`, 403) and a set whose body isn't `application/json` (415), as the engine refuses every other browser write.
  - **contracts:** `isJsonMediaType(contentType)` on `@flow-state-dev/contracts/helpers` says whether a content type's essence is `application/json`; the engine's JSON body rule and the keys route share it.

- 2b3b34d: A project is read and written with no session: a client reads projects by scope and sends a project write to the projects collection, which the projects flow runs; a workstream's report and the repository check are views (FIX-2624).

  - **Breaking:** the projects collections (`projects/*` at org and user scope) take `runBy: { flow: PROJECTS_FLOW }`, and `PROJECTS_FLOW` (`"projects"`) is now a contract: register the project blocks' actions on a flow of that name. A client sends a project write to the collection, `client.resource({ scope, pattern: PROJECTS_PATTERN }).send("createProject", input)`, and it runs on that flow in the writer's own write session, with the same checks as before. A host that serves projects but registers no projects flow refuses the write with `409 runby_flow_missing`. `PROJECTS_FLOW` and `PROJECTS_PATTERN` are exported from the package root and from `/browser`.

  - The roster flow serves a `workstreamReport` view: one workstream entry's latest report, `{ report }` (`null` when it has none), for `{ project, owner, id }`, at user scope with no session. Anyone in the organization reads a shared project's reports; a private project's address reaches only the reader's own. `workstreamReportView` from `@flow-state-dev/workforce/browser` is its handle.
  - **Breaking:** `defineProjectBlocks({ checkRepository })` returns the repository check as `views.checkRepository`, a user-scope view read with no session, in place of `actions.checkRepository`, which is removed. Install it on the projects flow with `views: { ...projects.views }` and read it with `client.view(checkRepositoryView, { repository })`; `checkRepositoryView` from `@flow-state-dev/workforce/browser` is its handle, on `PROJECTS_FLOW`. Its answer is unchanged. `CheckRepositoryView` is its type.
  - `createWorkforceClient` finds and makes no roster session: a lookup by workstream reads its entry by scope. `WorkforceClientSource` no longer needs `resources`.
  - `WORKSTREAMS_PATTERN` is exported from `@flow-state-dev/workforce/browser`.
  - Shift Manager reads the projects, a project's entries and an entry's report with no session, and opens no reading session for any user.

  Docs: apps/docs/docs/workforce/projects.md (register the project blocks on `PROJECTS_FLOW`; a client writes a project by sending to the collection and reads projects by scope; the examples that spell the flow name as a string), apps/docs/docs/orchestration/harness-manager.md (its two projects-flow examples spell the name as a string: use `PROJECTS_FLOW`), packages/workforce/README.md (Projects: `PROJECTS_FLOW` and `PROJECTS_PATTERN`, the collections' `runBy`, the `checkRepository` view in place of the action, and `views` in the `defineProjectBlocks` row; the browser API list gains `workstreamReportView`, `checkRepositoryView`, `PROJECTS_FLOW`, `PROJECTS_PATTERN` and `WORKSTREAMS_PATTERN`; the roster flow's views gain `workstreamReport`), apps/docs/docs/shift-manager/overview.md (projects need no reading session).

- f9daf5a: A flow and its sessions can say what they are, so a flow list reads by who and what instead of by hashed ids (FIX-2875).

  - **core / engine / client:** `defineFlow({ description })` goes out on the flow list as `FlowListEntry.description`. `session.label: ({ id, state }) => string | undefined` names a session on every read of it, as `SessionSummary.label`. It sees only the state the session shows (readonly and exposed fields). A label that throws leaves that session unlabelled, and the server warns once for that flow kind.
  - **react:** `FlowNavigator` reads a session's title, then its `label`, then a shortened id (derived ids such as `dsx_…` shorten too). In every app that uses `FlowNavigator`, a collection flow with one copy whose id is the flow's kind draws one level; a single copy with a different id keeps its own line. Sessions run with no session id of their own (`ephemeral_…`) fold into one closed "One-off runs (N)" line, together with every run they started. An empty session list shows the flow's description, which is also the flow line's tooltip.
  - **devtool:** each session line has a copy button for its id.
  - **workforce:** every worker flow labels a session by its worker's name (a standard worker's `name:`, else the worker id), plus the task id for a task's session. The `agent` worker flow and service flows have descriptions; so do harness manager's `coder` and `harnesses` flows and the Claude Code kit's flow.

  Docs: apps/docs (flow definition: `description`, `session.label`; the DevTool's flow tree)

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

- 269ab76: The roster and the conversation board are views (FIX-2623).

  - **workforce:** the roster flow declares a `roster` view at user scope, keyed by worker id. `rosterView` is the client's handle: `useView(rosterView)` in React, or `client.view(rosterView)`, answers the user's roster with no session. `createWorkforceClient`'s `roster()` and `watchRoster` read it, so reading the roster no longer finds or creates a roster session; hiring, forking, editing and firing still run on one. `watchRoster` follows the topics the view's answer names.
  - **workforce, breaking for a custom host:** `WorkforceClientSource` no longer takes `live`; it takes the client's `view` and `subscribe`. It is now `Pick<Client, "userId" | "flow" | "sessions" | "resources" | "view" | "subscribe">`. A host that passes `createWorkforceClient` a whole `Client` changes nothing. A host that builds the source by hand fails to compile until it passes `view` (runs a view: `client.view`) and `subscribe` (the push subscription: `client.subscribe`), and it can drop `live`.
  - **workforce:** a coordinator's and an agent worker's flow declare the conversation board as a session view, `listTasks_tasks`, beside the read of the same name: `useView(taskListViewRef(flow, "tasks"), {}, { sessionId })` watches a conversation's tasks with no topic named. Its answer is the board's rows, keyed by task id (see orchestration's `taskToolViews`).

  Docs: packages/workforce/README.md (`rosterView`, `RosterView`, `roster()` and `watchRoster` read with no session, `WorkforceClientSource` taking `view` and `subscribe`, the board's `listTasks_tasks` view), apps/docs/docs/workforce/overview.md (the roster and a conversation's tasks watched as views), the new apps/docs "Views" page (workforce's roster as the worked example).

- 8ccec52: Routines are read as a view, with no session, and paused or deleted through the roster flow; an app's declared routines are seeded on a user's first request to any worker (FIX-2624).

  - The roster flow serves a `routines` view: the user's routines, answered as `{ routines }` in `listRoutines`'s shape, at user scope with no session. It also lists the app's declared routines (`routines.declared`) that aren't stored for the user yet, so they show before they are seeded. `routinesView` from `@flow-state-dev/workforce/browser` is its handle. `listRoutines` stays as an action and as a worker's tool.
  - The schedules (`workforce/schedules/*`) and subscriptions (`workforce/subscriptions/*`) collections now take `runBy: { flow: "workforce-roster" }` and a client read of the user's own entries. A client pauses or deletes a routine by sending `pauseRoutine` or `deleteRoutine` to the collection (`client.resource({ scope: "user", pattern: SCHEDULES_PATTERN }).send(...)`), which runs in the user's own write session.
  - An app's declared routines are seeded on the user's first request to any flow of the installation: a worker's turn, as well as a roster request. Each is written once per user; a later request writes nothing. Every worker flow now declares the routine collections through `installation.resources`, which carries them beside the worker collections.
  - `defineScheduleCollection` takes `client` and `runBy`, passed to the collection as `defineResourceCollection` takes them.
  - Shift Manager's Routines reads the view and sends its changes, with no roster session.

  Docs: the Workforce docs have no routines page yet; the release adds one under apps/docs/docs/workforce/ (the `routines` view and its handle, pause and delete as a send to the collection, and the declared routines seeded on a user's first request to any worker), apps/docs/docs/shift-manager/overview.md (Routines needs no roster session), packages/workforce/README.md (`routinesView` in the browser API list), packages/scheduled/README.md (`defineScheduleCollection`'s `client` and `runBy`).

- 6b68a97: A `RunSource` is now handed the run's `BlockContext` instead of a `LooseBlockContext`, so a source can pass it to any helper typed `BlockContext` without a cast (FIX-2609). Code that calls a `RunSource` itself must pass a full `BlockContext`, as harness-manager does. `ProjectChecksResolver` (from `projectChecks()`) is likewise typed `(run: { ctx: BlockContext })` instead of taking `ctx: unknown`.
- 1e58902: A session subscribed to a GitHub pull request or repository hears it with no webhook: the app polls, once per user and pull request (or repository), at most every five minutes, through the same screens and delivery as push (FIX-2536).

  - **workforce:** polling is configured once, on the installation: `hireWorkforce(installation, { routines: { poll: { index, everyMinutes? } } })`, with a schedule index of its own (not `routines.index`, which is refused: one index ticks one flow), and `poll: true` on `defineSubscriptionServiceFlow` or `githubServiceFlow`. Every event routine write (the routine verbs, the roster's routine actions, the declared routines' seed, and `followPullRequest({ providers, installation })`) then schedules the user's poll. An event routine takes `everyMinutes` (5, 10, 15, 20, 30 or 60; anything else is refused), the seed included. `SubscriptionProvider` gains an optional `poll`; `githubSubscriptionProvider` implements it on the user's own token, with conditional requests, reading a long list back from its last page to the mark; a poll that couldn't read everything says so in each session. A delivery the host lost lands on a later poll, once; one that can't land is given up after three polls. A declared event routine whose entry left `routines.declared` ends at its next poll. A poll forwards what no ordinary subscription of that user heard to that user's coordinator that follows the same pull request or repository `unmatched`. A declared event routine whose `unmatched` setting changed is rewritten at the next seed.
  - **scheduled:** `runScheduleTick` and `startScheduleTick` (from `/collection`) claim a schedule index's due entries and dispatch each; `scheduleDispatchRequest` builds the dispatch call.
  - **core:** `SchedulesConfig` takes `index`, the schedule index a host ticks for the flow.
  - **node:** `serve()` ticks each minute for every flow whose `schedules.index` is set, dispatching through its own app (`CRON_SECRET` is sent as the bearer when set).
  - **vercel:** `createScheduleTickHandler` runs the shared tick; its behaviour is unchanged.

  Docs: packages/workforce/README.md (polling: `routines.poll`, the service flow's `poll`, `everyMinutes`, the provider's `poll`), packages/scheduled/README.md (`runScheduleTick`, `startScheduleTick`), packages/node/README.md (`serve()` ticks schedule indexes), apps/docs/docs/server/scheduled.md (the tick a long-lived host runs), apps/docs/guides/webhooks-github.md (polling when the app has no public URL)

- 81c145c: A task filed with files keeps them in its brief, and every run of the task gets them (FIX-2522).

  - **orchestration:** a task has `attachments`, its brief's files as stored references, beside `context`. `createTask` fills it with copies of every file the turn that files the task carried; a model can't set it, and `updateTask` takes no files. Like `context`, the files are fixed once the task starts (`TASK_FIELD_RULES.attachments`). Every run is handed them on its input (`TaskWorkerInput.attachments`). When the turn's files can't be kept (a server with no blob store), `createTask` refuses with `task_files_not_kept` and files nothing.
  - **core:** `attachmentReferenceSchema` (`@flow-state-dev/core/attachments`) reads a stored file's reference and refuses bytes. An action's `userMessage` may return `attachments`: files the flow kept itself, written on the line after the user's own.
  - **engine:** a task's copies belong to the user's own scope, not the conversation, so deleting the conversation leaves them. Any run of that user reads them, in any session; nobody else's does. `GET /api/flows/blobs/:id` serves them to that user only, signed in as the flow that kept them signs them in; anyone else, an anonymous caller included, gets 404.
  - **workforce:** a conversation's task run opens with the brief's files on its brief line, so a generator worker's model reads them with the brief. The board's browser read carries `attachments`.
  - **harness-manager:** a task's coding run hands the harness the brief's files beside the prompt on every attempt. A harness that declares no `accepts` is never handed one: the attempt fails, naming the file.
  - **shift-manager:** every composer (a task's, a workstream's, Inbox's reply, the Shift Coordinator's) takes files by paste, the + button or a drop, and sends them with the line. A line that fails to send keeps its files for Retry. A task's brief shows its files on the task screen and on the brief line in its session.

  Docs: the Shift Manager README gains _Attaching files_ (composers, a task's brief, Retry). The orchestration README's task fields gain `attachments`. The attachments guide gains a line: a task filed from a message keeps its own copy of that message's files.

- bb95ce1: A coordinator can hear what nobody else heard on a PR, issue or repository it follows, and its `inferredWork:` decides what its turn may do with work nobody asked for (FIX-2538).

  - **Subscribing unmatched:** an event routine's trigger takes `unmatched: true`, in a coordinator's conversation only (`not_a_coordinator` elsewhere). Such a subscription hears an event only when no other subscription heard it, and only the event types the app forwards. `defineCoordinatorFlow({ routines: true })` gives the coordinator flow the routine actions (`saveRoutine` and the rest), on the providers `hireWorkforce`'s `routines.providers` names.
  - **Forwarding:** `defineSubscriptionServiceFlow` and `githubServiceFlow` take `forwards`, the event types the app forwards. Without it nothing is forwarded. An event a screen couldn't judge (`interest: unjudged`, or `<screen>: failed`) is never forwarded. The routing entry's output gains `unmatched: { forwarded, dropped? }`, which counts each unheard event and says why none heard it.
  - **The mark:** the delivery marks each forward `addressed` (the event's `addressed`) or `inferred`, on the message's new optional `forward` field. A model never writes it.
  - **`inferredWork:`** on a coordinator's `WORKER.md`: `observe` (the default) runs the turn, and every task it files on an inferred forward waits on the user's yes, a confirm in the Inbox. Only a yes releases it: a No cancels it, no host deadline closes it, a cancelled one can't be retried (`inferred_needs_a_yes`), and the turn its ending wakes files under the same rule. A step for itself, or a message to another worker, is refused on that turn. `auto` runs the turn as any other. `off` lands an inferred forward as a line and runs no model. An addressed event runs in every mode.

  - **orchestration:** a question at filing can be `untimed: true`: no deadline, whatever the host's `userDeadlineMs`, so it closes only on an answer or the task's cancel. Server code sets it; the task tools don't pass it.

  Docs: packages/workforce/README.md (unmatched subscriptions, `forwards`, `inferredWork`), apps/docs/docs/workforce/messaging-workers.md (a forward as a message from the service), the coordinator guide (`inferredWork:` and the confirm)

- d23352d: Subscription usage and worker usage are read as views, with no session, and Re-check is a write through the usage flow (FIX-2624).

  - `harnessUsageFlow({ readers, timeoutMs? })` is the flow a host registers once, at `HARNESS_USAGE_FLOW` (`"harness-usage"`). Its `usage` view answers `{ harnesses }`, the same rows as before, and starts nothing. Its `recheck` action asks each reader, at most once a minute per user and harness, stores the reading, and answers `{ asked }`, the harnesses asked this time.
  - `harnessUsageCollection` (`harness-usage/**`) now names that flow as its `runBy` and allows a client read of the caller's own rows, without `account`, `accountAt`, `noSubscriptionAt` and `lastAttemptAt`, which stay on the server (`secret`). A client re-checks by sending `recheck` to the collection, which runs in the caller's own write session; no session is named or made by the client.
  - From `@flow-state-dev/harness-manager/browser`: `harnessUsageViewRef()`, for `client.view(ref, {})` or `useView(ref)`, and `recheckHarnessUsage(client)`. `HarnessUsageViewDefinition` is the view's type.
  - `harnessUsageAction` is removed, with no alias, and so are `harnessSessionFlow`'s `harnessUsage` action and its `usageReaders` option. Register `harnessUsageFlow({ readers })()` beside your flows instead, and read with `client.view(harnessUsageViewRef(), {})`; replace `{ refresh: true }` with `recheckHarnessUsage(client)` before the read. A harness session flow still records the windows its runs report.
  - The roster flow serves a `workerUsage` view, each worker's tokens over `{ days? }`, answered at user scope with no session; `workerUsageView` from `@flow-state-dev/workforce/browser` is its handle and `WorkerUsageViewDefinition` its type. `hireWorkforce` installs it, so every app with a roster flow has it. `workerUsageAction` and `WORKER_USAGE_ACTION` are removed, with no alias: drop the action from your flow and read the view.
  - Shift Manager's Usage reads both views and opens no reading or usage session of its own.

  Docs: apps/docs/docs/orchestration/harness-manager.md ("Subscription usage": register `harnessUsageFlow`, read the view, Re-check with `recheckHarnessUsage`; the collection is client-readable and written through its `runBy`; drop `harnessUsageAction`), apps/docs/docs/workforce/worker-usage.md (the roster flow's `workerUsage` view in place of `workerUsageAction`), apps/docs/docs/shift-manager/overview.md (the usage and worker usage prerequisites: the usage flow and the roster flow, not actions), packages/harness-manager/README.md, packages/workforce/README.md and packages/shift-manager/README.md (the same swaps in their API lists).

- 1f46aaf: A view can read the caller's own sessions, and workforce serves a user's sessions with a worker and one session's turns as live views (FIX-2725).

  - **core, engine:** the request host's `sessions` gains `list` (the caller's top-level sessions, filtered by flow and by readonly state fields, newest first, at most 100 with a `more` flag, and an `offset` to read on past them) and `turns` (one session's requests, or up to 100 sessions' at once, by status and action: id, action, status, source, times and error, never the words; at most 50 a session). `read` also answers the session's `lineageId`, which is for server reads only. Each answers only the caller's own sessions (same user, tenant and organization); another's reads as one that doesn't exist.
  - **engine:** a user view may now make these reads, as a session view may; an org view still can't. In a view, each session read also passes the per-row check the HTTP session list applies: a session of a flow with its own sign-in answers only when that sign-in accepts this caller, and a write session never. A view hears what changes each read: the list on the caller's session changes and request statuses, a session's turns on its requests and on its deletion or recreation, a session's flow and lineage on its deletion or recreation. None wakes a view once per streamed chunk.
  - **orchestration:** `getOrCreateTaskCollection` takes `readFor` on a resource-backed board: the conversation a view reads the board for, in the running session's place. A user view, which runs in no session, can now read a conversation's board, and hears its first task filed.
  - **workforce:** the roster flow serves two user views. `workerSessionsViewRef()` with `{ worker }` answers the user's conversations with a worker: id, title ("Untitled" until one is set), last change, whether a turn runs in it, its `state` (the exposed and readonly fields the HTTP session list shows the caller), `isDefault` (the default first, then by latest activity), and the tasks of its board waiting on the user, by id and attempt. `sessionTurnsViewRef()` with `{ sessionId }` answers that session's turns, oldest first, by status; the words stay on the session stream. `TURN_ACTIONS` names the actions that run a turn. A client component types a row with `ListedWorkerSession` or `ListedTurn` from `@flow-state-dev/workforce/browser`, or with `@flow-state-dev/client`'s `ViewValueOf` on either ref.
  - **workforce:** `createWorkforceClient`'s `listWorkerSessions` and the `WorkerSessionEntry` type are removed, with no alias. To migrate, watch `workerSessionsViewRef()` with `useView`, or read it once with `client.view(workerSessionsViewRef(), { worker })`; each row's `id` and `isDefault` replace `entry.session.id` and `entry.isDefault`. A row's `state` carries what the HTTP session list shows the caller, not the session's whole state.

  Docs: the Views page gains "reading your sessions" (what a view may read of the caller's sessions, and when it hears a change); apps/docs/docs/workforce/workers-on-disk.md's "all their conversations" section moves from `listWorkerSessions` to the worker sessions view; packages/workforce/README.md (the `listWorkerSessions` paragraph and the `createWorkforceClient` row move to the two views; list `workerSessionsViewRef`, `sessionTurnsViewRef` and `TURN_ACTIONS`); packages/orchestration/README.md (`readFor` on `getOrCreateTaskCollection`).

- b5b52b9: A screen can show a worker's open messages without reading the whole message log, and when a session's last turn ended, failed turns included (FIX-2771).

  - **workforce:** `workerMessagesViewRef()` is a view on the roster flow at user scope, read with `useView(workerMessagesViewRef(), { worker, ids })` or `client.view(...)`. It answers the worker's open messages, sent or received: each one still on its way (`unconfirmed`), and each one whose sender asked for a reply that hasn't come and that was neither refused nor undeliverable (`isOpenMessage`, from `@flow-state-dev/workforce/browser`, is that rule). For each of `ids` (the messages a screen has on screen, at most 50) it also answers that message's row and its answer, open or not, so a line can say whether it was answered. Rows are the message log's own schema (`WorkerMessageResourceState`), oldest first. Every read is in the caller's own user scope, so another user's worker or message id answers as an unknown one does.
  - **workforce:** the message log collection (`workerMessagesCollection`) declares two indexes, `open` and `inReplyTo`, which the view reads through: on SQLite and Postgres an index lookup, never a read of every row. Rows already stored are indexed on the first lookup in each scope; no migration.
  - **workforce:** each entry of the session turns view (`sessionTurnsViewRef()`) has `endedAt`: when the turn ended, completed, failed or aborted, `null` while it runs or waits. A failed turn has no `completedAt`, so `endedAt` is the time to read for "last active".
  - **core / engine:** a session turn read through the request host (`ctx`'s `sessions.turns`) has `endedAtMs`, when it completed, failed or was aborted; absent while it runs or waits.

  Docs: packages/workforce/README.md (the worker messages view and `isOpenMessage`, beside the worker sessions and session turns views; the session turns view's `endedAt`), packages/core/README.md (`SessionTurn.endedAtMs`)

- abfac77: Workers on the built-in `agent` flow and the `coordinator` flow are told today's date, and a worker that holds a skill is shown its skills and told to load one that fits (FIX-2498).

  - **New default, the date block:** after its own prompt (identity, team, its file, its packages), every worker is shown a `date` block: today's date with its weekday and ISO date, read from the server's clock each turn, and the server's time zone named. It is the server's day, not the user's.
  - **Changed default, the skills index:** a worker that holds a skill it can load now gets the skill loader and the list of its skills, plus one line telling it to load a skill that fits the request, even in part, before it answers. No setting is needed. `skills.activateTool` no longer defaults to `false`: unset, it follows the worker's `defaults`. A value the worker sets still wins: `activateTool: false` keeps the old behaviour, and `true` keeps the loader on even for a worker with no skill. A worker that holds no skill is unchanged and pays nothing.
  - **New worker config key, `defaults`:** in a `WORKER.md`, `defaults: false` turns both sections off (the prompt as it was before), and `defaults: { date: false }` or `defaults: { skillsIndex: false }` turns off one. A section name the layer doesn't know is refused at hire. `defaults` is now part of the worker contract: a worker flow that composes `workerConfigSchema()` accepts it with no change, but one that hand-declares the contract's keys must add `defaults`, or it is refused at boot naming the key.
  - **App lines in the date block:** an app adds a fact only it knows, such as the user's time zone, by writing under the `date` context key from a capability it composes, for example `defineAgentWorkerFlow({ uses: [defineCapability({ name: "user-time-zone", presets: { defaults: { context: () => ({ date: "The user's time zone: Europe/Berlin" }) } } })] })`. The line appears inside the worker's date block.
  - **New export, `workerDate`:** the same date block for a generator that isn't a worker: `generator({ ..., context: { date: workerDate } })`.

  Docs: create "What every worker is told" in apps/docs/docs/workforce/, right after workforce/built-in-worker in the Workforce sidebar. Update apps/docs/docs/workforce/built-in-worker.md ("What a worker is told first"; `activateTool` is no longer off by default) and packages/workforce/README.md (the skill loader, the `defaults` contract key, the `workerDate` export).

- 1015669: Workers on the built-in `agent`, `coordinator` and error-reporter flows now summarize older turns of a long conversation by default, so a decision made early is still used after those turns leave the history window (FIX-2500).

  - **New default, the history summary:** before a worker answers, turns about to leave the history window (50 turns by default) are folded into a running summary, which the worker reads as an `<earlier-conversation>` section after its prompt, with only the turns after the summary read word for word. It is core's `historySummary`, with a summarizer told to keep every name, date, code and number word for word and to replace the summary so far rather than append to it. The resource is the session's `historySummary`, as before for an app that wired it.
  - **What it costs:** a short conversation pays one store read per turn and no model call. Past about 38 turns, one extra model call per 12 turns (a quarter of the window), on the worker's own model (the one it answers with), reading up to 12 turns, documents included. A failed fold is a warning; the turn still answers, and the next turn retries.
  - **Turning it off:** `defaults: { historySummary: false }` in a worker's `WORKER.md` stops the fold and the summary for that worker; past the window, old turns drop out as before. `defaults: false` turns it off along with the date block and the skills index, so a long conversation loses its early turns again. There is no app-wide switch: turn it off worker by worker. Switched off after folding, the summary leaves the prompt and the whole window is read again; the stored summary is kept.
  - **An app's own summary replaces it:** an app that passes its own `utility.historySummary(...)` capability in `defineAgentWorkerFlow({ uses })` (with its fold in `beforeAnswer`) keeps its summary, and the default steps aside: no second fold, no second section. It is recognised by core's `historySummaryStateSchema` on a static `uses` entry; a summary passed as a dynamic `uses` entry, or one not built from core's `historySummary`, is not seen and runs beside the default.
  - **A conversation already past its window** when this ships folds on its next turn and marks the summary incomplete (`complete: false`): the turns already gone are not recovered.

  Docs: update "What every worker is told" (apps/docs/docs/workforce/) with the history summary: what it keeps, when it folds, what it costs, how to turn it off, and that `defaults: false` also stops it. Update apps/docs/docs/workforce/built-in-worker.md (the history line: older turns are summarized, not dropped; the `beforeAnswer` and `uses` rows: an app's own summary replaces the default), one line in apps/docs/docs/advanced/generator-context.md → "Summarizing turns past the window" (workforce workers already get one), and the same rows in packages/workforce/README.md.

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

- 091a1dd: A schedule can run every fire in one session: `session: "per-schedule"` on a schedule, or on `createResourceCollectionScheduleResolver` for every row it resolves, and the flow's `session.retention` caps that session's history; leaving it out (`"per-fire"`) keeps one one-off run per fire (FIX-2886). The session's id is derived by the framework under the reserved `fsd-schedule.` prefix: only the scheduled dispatch creates it or runs in it, its owner can list and read it, and retry, continue and resume refuse a request in it. A fire in it can't stop for a user or wait: the stop fails the fire and a wait answers `wait_unavailable`, so a schedule whose fires stop or wait keeps `"per-fire"`. Workforce's subscription poll now keeps one session per poll, with a day of history.

  Docs: apps/docs/docs/server/scheduled.md (new section "Where a fire runs", after "Overlap policy"), apps/docs/docs/server/schedule-index.md (the resolver's `session` option), packages/scheduled/README.md (the option in the resolver's table)

- 2cb6326: A coding task can wait for its pull request to merge before it completes (FIX-2578).

  - **harness-manager:** new option `awaitPullRequests` (off by default). When it is on, a task whose run opened a pull request does not complete at its settle. It waits on its pull requests, and each wake reads them through `gh`: all merged completes the task with no new run; none open with some merged completes it and the output notes the closed ones; all closed without merging cancels it with the reason "its pull request was closed without merging"; any still open runs the wake's words as a steer on the same attempt and session, then waits again. A pull request that can't be read never settles the task: it runs the steer, waits again, and adds a status note. A completed run's output gains `pullRequests` (`{ url, number, title, state }[]`, `null` when no wait ran).
  - **harness-manager:** `pullRequestWait(row, records?)` and `PULL_REQUEST_EVENT`, from the package root and from `./browser`, read a task's open pull-request wait for a screen: the hold, when it opened, and each pull request's number, link and title. `CLOSED_WITHOUT_MERGING` is the cancel reason.
  - **orchestration:** a new row hold, `external`, for a running task that waits on something outside the board. It is the system's (`actor: "system"`), never a question: the filer is not told of it, the Inbox does not list it, and `waitsOnUser` is false. It holds the row as a question does (no lease, unclaimable, the waiting turn cannot settle). Open one from the turn holding the claim with `waitExternally(ctx, ledger, { prompt, events })` (`./task-board`) or `ref.awaitExternal(id, wait, { claim })`. A user's line in the task's session answers it, and so does an answer from `"service"`. New readers `holdActorOf(row)` (`"user"`, `"system"` or `undefined`), `externalHoldOf(row)` and `isExternalHold(hold)` from `./tasks`. A board whose only open rows wait on an event ends with the reason `waiting-on-an-event`.
  - **orchestration:** steers and answers gain the source `"service"`, for words from outside the app, with the sender's handle as `by`. A run reads them quoted as the sender's, never as the user's. The filer's answer through `updateTask` on an `external` hold is refused (`wait_is_not_a_question`).
  - **workspace:** `readPullRequest({ cwd, number, repository?, host? })` reads a pull request's `state` and `merged`, a fork's included. `pullRequestHead` also returns `state` and `merged`.
  - **core:** `writePullRequests` keeps a pull request's `state` current: a sighting's state replaces the stored one. Other fields still fill only when null.
  - **workforce:** a message delivered to a task's session whose task waits on an `external` hold answers that wait, as `"service"` from its sender, instead of queueing behind it.

  Docs: packages/harness-manager/README.md (settling: a section "Waiting on a pull request" for `awaitPullRequests`, the four outcomes, the unreadable case, `pullRequestWait` in the `./browser` list, the `pullRequests` output field), packages/orchestration/README.md (the `external` hold beside questions and confirms, `waitExternally` / `awaitExternal`, `holdActorOf`, the `"service"` steer source, the `waiting-on-an-event` reason), packages/workspace/README.md (`readPullRequest`), packages/workforce/README.md (a message to a task waiting on an outside event answers its wait).

- 2876f11: A flow entry can be its block alone, and an action's description falls back to its block's (FIX-2635).

  - **core:** `actions: { chat, summarize }` works, with the same client input typing as `{ block: chat }`. The shorthand also works in `reads`, in `internal.actions` and `task.actions`, and in an instance's `actions` override. Use the object form when the entry sets anything else (`userMessage`, `mcp`, `concurrency`, hooks, a token budget). Webhook bindings and schedules keep the object form, since they always carry `input` or `cron`.
  - **core:** `inputSchema` on an entry is optional and defaults to the block's own. Set it only when the action's input really differs from the block's: a narrower public contract, an escape hatch such as `z.unknown()`, or richer MCP `.describe()` text.
  - **core:** an action's or read's `description` defaults to its block's `description`. An MCP-exposed action now passes validation when its block has a description and the action sets none; it still fails when neither has one. An action's own description still wins, which is the place for wording written for a public MCP tool.
  - **core:** new types `ActionEntry`, `ReadEntry` and `NormalizedActions`. `defineFlow` publishes every entry in the object form, so code reading `flow.actions.x.block` is unchanged.
  - **workforce:** `defineWorkerRosterFlow` takes bare blocks in its `actions` map too.

  Docs: apps/docs/docs/fundamentals/actions.md (the action example writes bare blocks; `inputSchema` is described as an optional override that defaults to the block's, with when to set it; `description` defaults to the block's, and an MCP tool may still want its own), apps/docs/docs/server/mcp.md (an action's description falls back to its block's), apps/docs/docs/configuration/flow.md (the `actions` entry shape), packages/core/README.md (the `defineFlow` example and action reference show `{ inputSchema, block }`)

- 9dde49f: A steer sent through the board now answers a running task's open `external` wait (FIX-2578).

  - **orchestration:** `updateTask`'s `message` (the Inbox's steer, an app's Steer box) and `ref.steer` answer a running task's open external wait in the same write, as a line typed in the task's session already did: the steer carries `answers`, and the same attempt is owed its turn. A task waiting on its pull request no longer sleeps with an untaken steer. The answer has its place under the steer cap kept, so a full task still takes it.
  - **workforce:** a board steer that answered a task's wait starts the turn it owes, in the task's session.

  Docs: packages/orchestration/README.md (the `external` hold: a board steer answers it, beside a line and a `"service"` answer).

- 3d8d4cb: Clock routines fire under `serve()` when the host passes `hireWorkforce(installation, { routines: { index } })` (FIX-2674). The roster flow now names that index in its `schedules`, so `serve()`'s schedule tick claims its due entries. Before, saved schedules were written to the index but no tick read them, so they never fired.

  Docs: none. The documented setup was right; it now works as written.

- bf4dd7b: Shift Manager draws its conversations from React's conversation model (FIX-2848).

  - **react:** `conversationLines(items, turns, { renderers })` makes no line for a `data` item the given registry has no renderer for, or turns off (`false`): no renderer, no line. A record such as a task board's change no longer takes Retry off the failed turn before it. With no `renderers` given, every `data` item is still a line. `ItemsRenderer` hands a `toolGroupRenderer` the steps line itself as `line` (with `ended` once its turn is over), beside `items` and `live`.
  - **shift-manager:** a worker's failed turn says why with a Retry when the engine retries it, and a turn you stopped says so after its last line. In a task's Session, a failed run says why with a Retry while the task stands failed on its board; Retry runs the task again there, as the task's own Retry does. A filed task's result shows where the board ended it. A message the worker sent is drawn from its own line only; a `sendMessage` call that wrote no line is a quiet tool line like any other.
  - **shift-manager:** a worker's tool calls read in the same words as the other apps' (_Read src/a.ts_, _Read 2 files and searched the code_); a failed call that a later call of the same tool redid reads _Tried …_, and the run doesn't read as failed for it. A message to or from another worker keeps the time it landed and its link to Messages.
  - **workforce:** `sentTargetLabel(to)` from `@flow-state-dev/workforce/browser` words who a sent message went to (a worker's id, `task <id>`, `conversation <id>`, else `another worker`), as the `workforce-lines` registry item's sent line does, for an app drawing its own look over it.
  - **workforce:** a conversation's lines are drawn by two UI registry items, installed with `fsdev ui add conversation-lines workforce-lines`: `conversation-lines` holds the failed, stopped, approval and compact steps lines and one line context (`LineContext`) a screen sets for names, pictures, what a click opens and Retry; `workforce-lines` holds the sent, received, filed task and task ending lines and `withBrief`, which folds a task's brief to one line. `@flow-state-dev/workforce/react` no longer exports line renderers.

- 98b888d: A picker can show where a model's calls would go, and save one setting of a worker without seeing the rest (FIX-2865).

  - **core:** `describeModelRoute(modelString, env?)`, from `@flow-state-dev/core/models`, says where a model string would go with no resolver configuration: `{ available: true, via }` naming a provider's own key, Vercel AI Gateway or OpenRouter, or `{ available: false, reason }` (for example "no key or gateway for xai", or "OPENROUTER_API_KEY is not set" for an `openrouter:` route). It reads env names only and never returns a key. An intent, or a named route that isn't a known gateway, reports its name, since the app's resolver decides it.
  - **workforce:** the roster's `edit` (and `WorkforceClient.edit`) takes `settingsPatch`: the settings it names are set over the stored ones and the rest are kept. Use it when an app sees only its `showSettings` and changes one, such as a worker's `model`; `settings` still replaces them whole. Giving both is refused.

  Docs: packages/core/README.md (models: `describeModelRoute`), packages/workforce/README.md (editing a worker: `settingsPatch`)

- 8e70af6: A pull request followed with `followPullRequest` now reaches the session that follows it when it merges or closes, on push and on poll, whoever merged it, and past the follow's event filter, screens and hourly cap. Then the subscription ends, as before. A coding task waiting on its pull request wakes on the merge instead of staying open. Routines are unchanged: a close still ends them unheard unless their event filter and screens pass it (FIX-2784).

  Docs: packages/workforce/README.md (`followPullRequest`: the close reaches the session), apps/docs/docs/workforce/messaging-workers.md (when a subscription hears the close of what it follows).

- 95d9686: A pull request a coding run follows with `followPullRequest` now stops being followed when the run's task fails or is cancelled, also when the run's session works more than one task. A `PullRequestFollower` is handed a third argument, the run (`FollowingRun`, with its `taskId`), and harness-manager passes it; `subscribe`'s server-side write takes a `taskId` for the same purpose. A session that saves its own routine on a pull request it follows keeps hearing that pull request's merge or close (FIX-2786, FIX-2787).

  Docs: packages/workforce/README.md (`followPullRequest`: a failed or cancelled task ends the follow), packages/core/README.md (`PullRequestFollower`'s `run` argument).

- 3930a0f: `githubSubscriptionProvider` takes `screens`, as the internal-events service flow does: an `interestModel` for the `interest` screen, and the app's `custom` screens. Without an `interestModel`, a GitHub subscription that lists `interest` is still refused with `no_interest_model` (FIX-2779).

  `followPullRequest` takes `screens`, the screens a follow lists, such as a custom screen the GitHub provider declares. Use it when the session acts on what it hears: `githubTrustedReviewersScreen` lets through only an account on a list the app keeps: a listed bot, or a listed user who can write to the repository.

  Docs: packages/workforce/README.md (the `screens` option on `githubSubscriptionProvider`), apps/docs pages that show `githubSubscriptionProvider` options (add `screens`), the `followPullRequest` reference (`screens`).

- cd1a560: Trusted GitHub reviewers come from one stored list, with `GITHUB_REVIEWERS` as its default (FIX-2873). A coding run acts only on comments from an account on that list: a listed bot, or a listed user who can also push to the repository.

  - **workforce:** `githubTrustedReviewers({ operator, judgeModel, holders })` builds the list a host installs. It reads `GITHUB_REVIEWERS` (comma-separated, a bot as `name[bot]`) once, when it is called, as the `github-reviewers` document's default. The default holds only until the list is first saved. After that the saved list wins, an empty one included, so emptying it stops all steering. It returns the `document`, a `read(ctx)` of the listed accounts, the `tool` that is the list's only writer, the same tool as a `capability` (`githubReviewers`, preset `tool`) for a worker that picks it under `capabilities:`, and `follow(github)`, the follower to hand the harness kit's `onPullRequestRecorded`.
  - **workforce:** `setGitHubReviewers`, the tool, changes the list only on the operator's own typed message naming each account, in a session of a worker `holders` names (the host's coordinator, read from the session's server-set worker, so a worker hired later that reaches the tool is refused), after an evaluator reads that message, and after the operator approves the exact change in Inbox. No HTTP action writes the list. Given the list as it already reads while nothing is saved, it saves that list as the operator's own, so `GITHUB_REVIEWERS` stops deciding it. It saves exactly the list the operator approved, and saves nothing if the default changed before the approval was answered. Once saved, the same list again is refused as unchanged. Two approved edits answered at once both land. Once the tool has saved, the list is the document's state, which the screen and the tool both read, and the document's readable view renders from it.
  - **workforce:** `operatorGitHub` takes `reviewers`, which declares the list's custom screen on the provider, and `interestModel`, the model a routine's `interest` screen is judged on.
  - **workforce:** `githubTrustedReviewersScreen` now passes a listed bot (`name[bot]` in the list) without asking GitHub, and still asks GitHub whether a listed user can write. A bot is matched only against listed bots, and anyone else only against listed people, so a user who registers a listed bot's name isn't heard as that bot. `githubLoginsListed` keeps a bot's `[bot]`. `githubReviewersDocument(logins)` builds the body a save stores.
  - **workforce:** a listed bot is heard only on the follow the list builds. `followPullRequest` takes `botsScreenedBy`, the custom screen a bot sender is handed on to past the sender screen. It must be one of the follow's `screens`, or the follow is refused. A model's `subscribe` can't set it. A session that rewrites its own follow (a routine on the same pull request) keeps the screens the host's follow installed and takes its own (an earlier rewrite's drop), and can't take outsiders the follow didn't, so it can narrow what the follow hears but never drop the list screen. The service flow's `trustedBots` is unchanged and stays service-wide.
  - **workforce:** every pull-request follow is now written with `followRev: 2`. A follow saved before it (no `followRev`) fails closed: unless it lists the trusted reviewers' list screen, which reads the shared list and the write check, it hears no one, and its `allow` screen refuses every event on it, naming why, until the run follows its pull request again. Otherwise an old follow's own fixed list, or a follow an old rewrite left with no screens, would keep hearing accounts the operator never listed or has removed, with no write check.
  - **shift-manager:** the trusted reviewers are workforce's list. Set `GITHUB_REVIEWERS` for the default: the folder's `github-reviewers.md` and its seeded login are gone, so with the setting unset, nobody is heard until the list is saved. A list already saved reads as it was. Listed bots are now heard. The public `setGitHubReviewers` action is gone; the Shift Coordinator's tool is the only way to change the list.

  Docs: packages/workforce/README.md (trusted reviewers: `githubTrustedReviewers`, the stored list and `GITHUB_REVIEWERS` as its default, the tool as the only writer, `operatorGitHub`'s `reviewers` and `interestModel`, `followPullRequest`'s `botsScreenedBy`), packages/shift-manager/README.md (`GITHUB_REVIEWERS`), the environment reference page (`GITHUB_REVIEWERS`).

- 7e4bca5: `githubTrustedReviewersScreen` is a custom screen for the GitHub provider that passes an event only when its sender is on a list the app keeps and can write to the event's repository (FIX-2789).

  - **workforce:** the list is read for each event through `reviewers(ctx)`, so an edit applies to the next comment with no restart. `githubLoginsListed(document)` reads the logins a Markdown list names, one per item (`- octocat`, `* @octocat`).
  - **workforce:** write access is asked of GitHub when the event arrives (`admin`, `maintain` and `write` pass). A sender GitHub doesn't know as a collaborator is refused. The token is asked for with the subscription being screened (`token(ctx, entry)`, its owner in `entry.userId`), so an app lends its token only to the subscriptions it chooses; routing runs as the service, not the subscriber. When GitHub can't be asked (no token, a failed call), the screen throws, which refuses the event as `custom:<name>: failed`.
  - **workforce:** a custom screen's `resources` are declared on the routing steps and on delivery, so a screen that reads a document reads it at both.
  - **workforce:** `isUserTurn(ctx)` is exported: whether the running request is a turn a user's own message started, the mark standing rules already check. An app tool that must act only on the user's own word checks it.

  Docs: packages/workforce/README.md (Subscriptions: `githubTrustedReviewersScreen` and `followPullRequest`'s `screens`; `isUserTurn`), apps/docs pages that show `followPullRequest`.

- f5caf94: The harness kit can follow the pull requests its coding runs open. `harnesses({ onPullRequestRecorded })` takes a builder that the kit calls with the installation its coding flow is built on, for example `(installation) => followPullRequest({ providers: [github], installation, screens })` from `@flow-state-dev/workforce`, or `githubTrustedReviewers(...).follow(github)`, which hears only the trusted reviewers. The kit hands the follower it returns to every harness manager it builds, so a run's session hears its pull request's reviews, comments and CI from the moment it opens. Without the option, nothing is followed, as before (FIX-2869).

  - **The `allow` screen takes `bots`.** With it, a bot sender must be one of `bots` and any other sender one of `ids`. GitHub sends a bot's id as its app slug without `[bot]`, the same form as a user's login, so a user who registers a listed bot's name doesn't pass as that bot. Without `bots`, the sender's id alone is checked, as saved subscriptions are. `ids` may now be empty, which allows no user.
  - **`followPullRequest` takes `outsiders: true`**, for use with a screen that names who is heard.

  Docs: packages/harness-manager/README.md (the harness kit's options: `onPullRequestRecorded`), packages/workforce/README.md (following a pull request: `followPullRequest({ outsiders })`, the `allow` screen's `bots`)

- a62f6d0: A steer that can't start a turn on a task with no live run says so (FIX-2859).

  - **orchestration:** `TaskWriteOutcome`'s `recorded` case may carry a `note`, which a wrapping ref sets when the write held but what should follow it didn't. `updateTask` returns it beside `ok: true` when a message's steer carries one.
  - **workforce:** a steer through a conversation board to a task with no run in a session answers `updateTask` with a `note` saying the message was recorded but no turn could be started, so the sender isn't told it is under way. `startOwedSteerTurn` now resolves to whether it started or owed the turn; a start the runtime refused counts as not started.

  Docs: packages/workforce/README.md, if it describes steering a parked task.

- 182fb96: One conversation model: React turns a session's items and turns into the lines a conversation screen draws, and workforce writes its own lines as data items with renderers to match (FIX-2848).

  - **react (breaking):** `buildItemRenderStream` is now `conversationLines(items, turns?, options?)`, with no alias. `ItemRenderSegment` and `BuildItemRenderStreamOptions` are gone; it returns `ItemLine[]` and takes `ConversationLinesOptions` (`renderers`, `deduplicateByKey`, `showSubAgents`). `groupToolCalls` is gone: tool calls and the thinking between them are always one `steps` line, which never spans two turns. Each line has a `kind` (`user`, `assistant`, `steps`, `failed`, `stopped`, `suspension`, `data`, `item`), an `id` that stays the same as it changes, and its `requestId`. `turns` is `LineTurn[]` (`{ id, status, retryable? }`): a `failed` line has `retryable: true` only on the newest turn that drew a line, and only when that turn is `retryable`; a turn that ended `aborted` gets a `stopped` line after its last line; an assistant line is `streaming` while its turn runs and `incomplete` when its turn failed or was stopped. A reply that ended saying nothing is no line. A tool call that wrote a `data` item keyed by that call is drawn as that item, not as a step.
  - **react:** `ItemsRenderer` takes `lines` (computed where the items and turns change); `items` still works and is read as `conversationLines(items)`. A registered renderer receives the line beside the item (`{ item, line }`). The registry has a new `stopped` slot for the stopped line; unset, a plain "Stopped" line draws, and `false` draws none.
  - **core / engine:** `SessionTurn` (from `ctx.sessions.turns`) carries `retryable`: whether the engine's retry route runs that turn again for its caller, decided by the route's own rule with the host's `publicReentrySources`. Offer Retry from it rather than from a copy of the source list.
  - **workforce:** the session turns view carries `retryable` on each turn. `sendMessage` writes a `workforce:sent` line for every send (a refused one says why, and a waited send's line is written again with its answer, or as `failed` with the error when its wait fails), a conversation's filing writes `workforce:task`, and a filed task's ending writes `workforce:result`. All three are client-only data items beside `workforce:received`; their value types (`SentMessageValue`, `FiledTaskValue`, `TaskResultValue`, `ReceivedMessageValue`) and dataType constants come from `@flow-state-dev/workforce/browser`. Their look is the UI registry's `workforce-lines` item (`fsdev ui add workforce-lines`), whose `workforceLineRenderers` go in a registry's `data` slot: `data: { ...workforceLineRenderers, ...appRenderers.data }`. The board's message saying that ending stays in the model's history and no longer reaches a client (`itemVisibility: { client: false, history: true }`), so the ending draws once, as its result line; a client that read the ending from that message (`parseNotice`, `delegateAnswerOf` over session items) reads the `workforce:result` line instead. Conversations stored before this show those three as ordinary steps and messages.

  `PUBLIC_REENTRY_SOURCES` is no longer exported from `@flow-state-dev/engine`. Each turn now carries `retryable`, set by the engine, so a client no longer keeps its own copy of the retry list to check against it. A host's `publicReentrySources` option still extends the list.

  Docs: apps/docs/docs/client/react.md and apps/docs/docs/api/react.md (`conversationLines`, `ItemsRenderer`'s `lines`, the `stopped` slot), apps/docs/docs/workforce/ui.md and apps/docs/docs/workforce/messaging-workers.md (the line types and the `workforce-lines` registry item), packages/react/README.md and packages/workforce/README.md

- 0e0df19: An app on workforce's client can stop one run, upload a file through a worker's flow, change a conversation's delegates and watch them live, without addressing a worker's flow itself (FIX-2776).

  - **workforce:** `WorkforceClient.send` sets each send's request id and resolves to `{ requestId }`, so a screen can match the line and its turn, or stop it, before the turn ends. It takes `taskId`, the task the line is sent from, and passes it only to a door that takes one (the worker inventory's `doorTakesTask` for the session's flow), so a strict door is never handed a key it refuses. A caller that awaited `send` for nothing gets a value it can ignore.
  - **workforce:** `WorkforceClient.stopRun(sessionId, requestId)` stops one run of a session through the flow it runs on; a run that already ended is no failure. `stopTurns` still stops every running turn.
  - **workforce:** `WorkforceClient.upload(worker, request)` uploads a file for a line through the worker's flow, whose sign-in the send runs; a first line with no session yet uploads this way too.
  - **workforce:** `WorkforceClient.addDelegate(sessionId, worker, note?)` and `removeDelegate(sessionId, worker)` change a conversation's delegates through its own actions, rejecting with the coordinator's reason.
  - **workforce:** every flow built on `defineSessionBoard` declares a `delegates` session view (`views`): what `listDelegates` answers, each delegate with what it does and takes, read without writing. Watch it with `useView(delegatesViewRef(flow), {}, { sessionId })` from `@flow-state-dev/workforce/browser`; it hears every change to the list, the coordinator's own tool's included. Reading it never pins the list, `delegates: all`'s included. A flow that builds its own `views` spreads `board.views` to get it.
  - **react:** `UseRequestStreamResult.completedAt` is when the followed request ended (the time of its ending status event), for a screen that follows one request by id rather than a session's latest turn.
  - **orchestration:** `TaskChangeKind`, `TaskBoardCounts` and `TaskBoardMeta`, the values of the `task-change` and `task-board-meta` items a board writes, are exported from `@flow-state-dev/orchestration/tasks`. `TaskChangeKind` is no longer exported from `./internal`. The board's task-list view and `listTasks_<board>` action (never the model's tool) carry a row's `error`, `deps` and brief `attachments`.

  Docs: packages/workforce/README.md (client section: `stopRun`, `upload`, `addDelegate`, `removeDelegate`, `send`'s `taskId` and answer, the delegates view), apps/docs/docs/workforce/delegating-work.md (the view beside `listDelegates`), packages/react/README.md (`useRequestStream`'s `completedAt`)

- d3a6855: A polled GitHub event now comes closer to a webhook delivery of it (FIX-2647, FIX-2648).

  - **workforce:** `maxOwnerRuns` limits polled events too. Before, a poll sent one event to every subscription whose screens passed it, with no cap. The cap counts ordinary and unmatched subscriptions together, as on push. A poll runs once per user for each PR or repository followed, so on a poll the cap applies to one user's subscriptions to that PR or repository; on push it applies to every subscription the event reaches.
  - **workforce:** a repository-wide subscription (`github:owner/repo`) with no webhook now hears new pull request reviews and review comments. Before, the repository poll read only issues and issue comments.

  Docs: none; both match what the webhook path already does and the docs already describe.

- 6407fbf: An action's answer is read with one call, by the request's id, however long its session is (FIX-2455).

  - **client:** `request.result({ pollMs?, timeoutMs?, signal? })` on every request handle polls the request by its id, as `wait()` does, with its stored result, and returns the read that found it settled. It resolves `{ status, output?, outputNotRecorded?, error? }` for every way a request settles: branch on `status`. A failure resolves `failed` with its `error`, and a stop for a user resolves `suspended`. It rejects only past `timeoutMs`, on a transport error, or when `signal` aborts. New types: `RequestResult` and `WaitOptions`. `wait()` takes `signal` too. Stopping either wait never stops the run. `steerRunningTurn` reads the steer's answer by id, so a steer behind 20 newer requests no longer reads as not taken.
  - **react:** `useAction({ action, result: true })`: `execute` resolves to `request.result()`'s shape, `loading` holds until the request settles, and an unmount stops the wait without stopping the run. Without the option, `execute` resolves on acceptance, as before.
  - **react (breaking):** `useReadFence` and `ReadFence` are no longer exported from `@flow-state-dev/react`. They moved to `@flow-state-dev/react/internal`, a subpath for the framework's own packages, with no alias. Apps should not import it.
  - **orchestration:** the Inbox client's board actions and row answers read the board's answer by request id. A session holding more than 2,000 requests no longer rejects an answer the board gave.
  - **workforce:** the Workforce client's roster and project actions (`hire`, `fork`, `edit`, `fire`, the standing rules and the work project) read their answer by request id, so a roster session longer than 100 requests no longer reads a finished action as unread.
  - **shift-manager:** actions, sent lines, interrupts and answered asks wait through the client's one wait and read their answer by request id.

  Docs: packages/client/README.md (a `result()` row in the request handle table, with its resolved shape and the rule that it resolves for every ending; `wait`'s `signal`; the _Sending an action_ example reads `const { status, output, error } = await sent.result()` instead of listing the session's requests), packages/react/README.md (`useAction`'s `result: true` option: what `execute` resolves to and how long `loading` holds; drop `useReadFence`), packages/engine/README.md (the status endpoint's `include_result_output` is what `result()` reads), apps/docs/docs/client/overview.md (_Sending an action_ and the _Requests_ table: `result()`), apps/docs/docs/fundamentals/actions.md (_From the client SDK_: read the answer with `sent.result()`), apps/docs/docs/api/client.md (`result` and `wait`'s `signal`), apps/docs/docs/client/react.md and apps/docs/docs/api/react.md (`useAction`'s `result` option), apps/docs/docs/fundamentals/flows.md (_Reads_: one line pointing at the `useSubscription` recipe in `client/react.md`), the package-roots page FIX-2448 adds, apps/docs/docs/api/package-roots.md (react's row gains `react/internal`: our packages' entry, not for apps)

- 92f6901: The standing-rule write tools (`rules/add`, `rules/change`, `rules/remove`) return `saved: true` when the write landed and `saved: false` with `refused` when it did not. Every refusal reason starts `Not saved:`. Say a rule was saved only when `saved` is true (FIX-2798).

  Docs: apps/docs/docs/workforce/standing-rules.md

- 546603f: A flow with `schedules` fires them and answers on its dispatch endpoint with nothing in the app beyond `schedules` on the flow (FIX-2753).

  - **engine:** the router mounts the scheduled endpoint itself, on every app, beside the HTTP routes: `POST /api/flows/:flowKind/schedules/*scheduleId/dispatch` and `GET /api/flows/:flowKind/schedules`. A flow registered after the router is built is routed too. A registered flow with no `schedules` answers both routes `404 { "error": "flow_not_found" }`, the same as an unknown flow, before any principal resolver runs; before, the listing route ran the resolver and answered an empty list. `createFlowState` no longer refuses to start a flow with schedules and no adapter. An app adapter that registers one of the two paths is refused at startup by the router's route-collision check. `SCHEDULED_TRANSPORT_SOURCE` is exported from `@flow-state-dev/engine`.
  - **scheduled (breaking):** `createScheduledTransportAdapter`, its `basePath` option, `CreateScheduledTransportAdapterOptions`, `SCHEDULED_TRANSPORT_SOURCE` and `findScheduledRequest` are removed. Delete the `adapters: [createScheduledTransportAdapter()]` line and its import; import `SCHEDULED_TRANSPORT_SOURCE` from `@flow-state-dev/engine`. The schedule routes live under `/api/flows` only: an app that serves the flow API under another prefix (`serve({ basePath })`, a Next.js route elsewhere) still fires its schedules from the local cron, but an outside cron or `vercelScheduler()` sending to that prefix gets a 404, as webhooks do. `FIRED_RECORDS_PATTERN` and `firedRecordCollectionKey` move from `@flow-state-dev/scheduled/collection` to `@flow-state-dev/core/types`. The package keeps schedule collections, the resolver, the `ScheduleIndex` contract, `createBadCronWarner`, `parseNextFireAt` and `./testing`, and no longer depends on the engine.
  - **core:** `FIRED_RECORDS_PATTERN` and `firedRecordCollectionKey` are exported from `@flow-state-dev/core/types`.
  - **workforce:** reads the fired-record helpers from core; no behaviour change.

  The pending note that said `createScheduledTransportAdapter` stops refusing `idempotencyWindowMs` and `idempotencyOptions` is superseded: the factory is gone.

  Docs: apps/docs/docs/server/scheduled.md (drop the mount step; the endpoint is always there, under `/api/flows`; a flow with no schedules answers 404; drop the lines that say the adapter throws on `idempotencyWindowMs` or `idempotencyOptions`), apps/docs/guides/keeping-a-flow-running.md, apps/docs/guides/scheduled-dynamic.md, apps/docs/guides/scheduled-vercel-cron.md and apps/docs/docs/workforce/delegating-work.md (drop the adapter line), apps/docs/docs/advanced/inbound-transports.md (the scheduled endpoint is built in), packages/scheduled/README.md (the collections-and-index package; no endpoint, no `basePath`), packages/engine/README.md (drop the commented adapter line; `SCHEDULED_TRANSPORT_SOURCE`).

- 246f0ba: A screen that follows a conversation with `useSessionFeed` can draw where the worker's word-for-word reading begins, and whether the turns before it were summarized, without a `useSession` view (FIX-2772).

  - **workforce:** each row of the session turns view (`sessionTurnsViewRef()`) carries `historyStart: { requestId } | null`: the first turn that turn's history window held, once earlier turns had left it; `null` while none had.
  - **core / engine:** a session turn read in a view (`sessions.turns(...)`, `SessionTurn`) carries the request's optional `historyStart`, the mark the engine already records on each request.
  - **core / workforce:** the history summary's session resource has one exported definition, `historySummaryResource`: from `@flow-state-dev/workforce/browser`, the one a screen on workforce imports, and from `@flow-state-dev/core/types`, where workforce takes it from (core's root is not browser-safe). It is the resource every `historySummary(...)` at its default name installs, worker answers included; its public face is the mark (`throughRequestId`), `complete` and `folds`.
  - **react:** `useResource(def, { sessionId })` reads a session resource by the session's id, for a screen with no `useSession` view: it reads the session's state without its items, again on that session's notice for the resource, and on the client's timer wherever push can miss a change. Pass `client` and `pollIntervalMs` as for a user or org resource. It has no setters. `useResource(def, { session })` reads the `useSession` snapshot as before.

  Docs: packages/react/README.md (`useResource` by `sessionId`), packages/workforce/README.md (the session turns view's `historyStart`; `historySummaryResource`)

- 4698256: The request host's `sessions.list` shows each session's state as the HTTP session list does and can ask for sessions by id, and a worker sessions row carries that state, so a screen names a conversation's work project from the one live read (FIX-2754).

  - **core, engine:** each session `sessions.list` answers carries in `state` the fields the HTTP session list shows the same caller: the ones its flow exposes to the client (`session.client.expose`) as well as the readonly ones. It is display data. The list's `fields` filter still takes readonly fields only, and refuses an exposed one; `sessions.read` still answers readonly state only, since a block that decides on a peer session should decide on fields the server set at birth. A list hears a change to an exposed field while a turn still runs, as soon as the write lands; writes to it, increments and pushes included, are stored the same way as before.
  - **core, engine:** `sessions.list` takes `ids`: only those sessions, at most the first 100, with the other filters (`flowKind`, `flowId`, `fields`, `limit`, `offset`) still applied. Each passes the same rule as the rest of the list: another user's, another tenant's or organization's, a write session, one a view's admission refuses and one that doesn't exist are all left out alike, and nothing in the answer tells them apart. A view that lists by id hears what the list hears, the caller's own session changes, so a session made later under an asked-for id wakes it.
  - **workforce:** a `workerSessionsViewRef()` row's `state` carries the exposed fields too: `workProjectId` once the user sets the conversation's work project, and the app's own `sessionFields`.
  - **workforce:** `workerSessionsViewRef()` lists the default conversation first and marked however many newer sessions the user has with the worker; it reads the default by id when the first page doesn't hold it.

  Docs: the Views page's "reading your sessions" (a listed session's `state` is what the HTTP list shows, exposed and readonly, for display; the `fields` filter and `sessions.read` stay readonly-only; `sessions.list` takes `ids`, under the same rule as the rest of the list); packages/workforce/README.md, where it describes the worker sessions view (a row's `state`, with the work project; the default is listed first whatever the number of newer conversations).

- 246f0ba: Pressing Stop and sending a follow-up straight away no longer stops the follow-up (FIX-2772).

  - `WorkforceClient.send` sets each turn's request id itself and resolves to `{ requestId }` (it resolved to nothing before; `{ stream: true }` still resolves to the streamed `Response`).
  - `WorkforceClient.stopTurns` stops each turn running when it reads them, each turn this client sent before the call among them, and leaves each turn this client sent after the call began.
  - What Stop does not promise: it reads the running turns once, so a turn another client (another tab or device) starts after that read may run. Press Stop again to stop it.

  Docs: packages/workforce/README.md (`send`'s answer; what `stopTurns` stops)

- bb280f4: A subscription a task's session was still saving when the task failed or was cancelled now ends too, instead of staying on and hearing events for a task nobody runs (FIX-2788). Ending a task's subscriptions marks the task's ending first, in a new user-scoped collection (`workforce/subscription-task-endings/*`, part of `subscriptionResources`), and a subscribe for that task that commits afterwards reads the mark, ends with the same reason (`task_errored` or `task_cancelled`), and is refused with an `ended:` reason. A retry of the task is a new attempt, so its own subscribe is not ended by the earlier attempt's mark.

  Docs: none; the behaviour matches what the docs already say about a failed or cancelled task's subscriptions.

- c9d33ff: A model's `createTask` with no assignee files the task only where something will run it (FIX-2735).

  - **orchestration:** with a roster, `createTask` files a task with no assignee unassigned only when the roster sets the new `claimsUnassigned: true` (the board's default worker takes a task naming nobody). Otherwise it files the task for the roster's `soleAssignee()` when it names one, files it unassigned when it is `held: true`, and else answers `assignee_required`, listing the roster, and files nothing. `unknown_assignee` offers to leave the assignee unset only on a `claimsUnassigned` roster. `taskToolActions` are unchanged: an action may still file a task with no assignee. To keep the old behaviour on a board whose default worker claims unassigned tasks, add `claimsUnassigned: true` to its roster.
  - **workforce:** a worker's `createTask` with no assignee, in a conversation with several delegates that take tasks, is refused with `assignee_required` instead of waiting on the board, unassigned, with nothing to start it. `createTask_tasks` is unchanged.

  Docs: packages/orchestration/README.md (the `taskTools` passage on the roster: with a roster, a model's `createTask` with no assignee files the task unassigned when the roster sets `claimsUnassigned: true`, for the roster's one worker when `soleAssignee()` names one, and unassigned when filed `held: true`; otherwise it answers `assignee_required`, listing the roster, and files nothing; `taskToolActions` may still file a task with no assignee, for its caller to assign later), packages/workforce/README.md ("Splitting a task": an unassigned piece goes to the worker's delegate when it has exactly one; with several, `createTask` refuses it with `assignee_required`, listing them, unless it is filed `held: true`), apps/docs/docs/workforce/coordinators.md (after "A task with no assignee goes to the conversation's only delegate…": a worker's own `createTask` with no assignee and no `held: true`, with several delegates, is refused with `assignee_required`, which lists the delegates, and nothing is filed; `createTask_tasks` still files it unassigned), apps/docs/docs/workforce/delegating-work.md (splitting a task: the same refusal for a piece with no assignee when the worker has several delegates, unless held).

- e9722ee: `LooseBlockContext` is removed. Helpers take `BlockContext` (FIX-2740).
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
- Updated dependencies [08f350c]
- Updated dependencies [84b912d]
- Updated dependencies [a27cf26]
- Updated dependencies [9dde49f]
- Updated dependencies [77a6c9b]
- Updated dependencies [5e55476]
- Updated dependencies [81b1693]
- Updated dependencies [8b5801a]
- Updated dependencies [abed271]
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
- Updated dependencies [819c2a5]
- Updated dependencies [fe85f56]
- Updated dependencies [8dfcb2e]
- Updated dependencies [091078d]
- Updated dependencies [f89e8a5]
- Updated dependencies [a06ad2d]
- Updated dependencies [ec679dd]
- Updated dependencies [4394069]
- Updated dependencies [21d31bc]
- Updated dependencies [5f1c26a]
- Updated dependencies [7ddae5c]
- Updated dependencies [44b199d]
- Updated dependencies [5549fd1]
- Updated dependencies [cf185b3]
- Updated dependencies [5c7de6e]
- Updated dependencies [c7ce9ff]
- Updated dependencies [c487501]
- Updated dependencies [95d9686]
- Updated dependencies [1600ca1]
- Updated dependencies [509e54c]
- Updated dependencies [6b360fa]
- Updated dependencies [3973e1f]
- Updated dependencies [a62f6d0]
- Updated dependencies [e5a9596]
- Updated dependencies [556aabe]
- Updated dependencies [41dcd7e]
- Updated dependencies [ae56d59]
- Updated dependencies [2e63b30]
- Updated dependencies [e238e18]
- Updated dependencies [cc91d7a]
- Updated dependencies [3f23173]
- Updated dependencies [a63b662]
- Updated dependencies [e9722ee]
- Updated dependencies [c049036]
- Updated dependencies [c049036]
- Updated dependencies [c049036]
- Updated dependencies [74a7b9d]
- Updated dependencies [b43424c]
- Updated dependencies [182fb96]
- Updated dependencies [1a2eaf3]
- Updated dependencies [3ef3979]
- Updated dependencies [3ef3979]
- Updated dependencies [3ef3979]
- Updated dependencies [3ef3979]
- Updated dependencies [0e0df19]
- Updated dependencies [8d4dd64]
- Updated dependencies [80175df]
- Updated dependencies [b9bb900]
- Updated dependencies [fabd6a7]
- Updated dependencies [42980e4]
- Updated dependencies [030eb14]
- Updated dependencies [ec23e9e]
- Updated dependencies [866945a]
- Updated dependencies [f9daf5a]
- Updated dependencies [de09b77]
- Updated dependencies [2e7c92f]
- Updated dependencies [6407fbf]
- Updated dependencies [995e1a8]
- Updated dependencies [c82adfa]
- Updated dependencies [aa45e92]
- Updated dependencies [da9484b]
- Updated dependencies [8ccec52]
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
- Updated dependencies [714e98f]
- Updated dependencies [91184e2]
- Updated dependencies [95f3cce]
- Updated dependencies [0454257]
- Updated dependencies [1e58902]
- Updated dependencies [81c145c]
- Updated dependencies [3e7d5f3]
- Updated dependencies [13e3970]
- Updated dependencies [c9d33ff]
- Updated dependencies [bb95ce1]
- Updated dependencies [88b65e5]
- Updated dependencies [97c85bc]
- Updated dependencies [556aabe]
- Updated dependencies [ec1fdf9]
- Updated dependencies [1970b12]
- Updated dependencies [c36ffa0]
- Updated dependencies [23bac7e]
- Updated dependencies [1f46aaf]
- Updated dependencies [89b40bc]
- Updated dependencies [b5b52b9]
- Updated dependencies [f63ef40]
- Updated dependencies [d0e892d]
- Updated dependencies [ee91375]
  - @flow-state-dev/core@0.6.0
  - @flow-state-dev/scheduled@0.4.0
  - @flow-state-dev/engine@0.6.0
  - @flow-state-dev/client@0.6.0
  - @flow-state-dev/react@0.6.0
  - @flow-state-dev/workspace@0.5.0
  - @flow-state-dev/orchestration@0.7.0
  - @flow-state-dev/tools@0.3.0

## 0.5.0

### Minor Changes

- 79b03fc: A screen that lists workers can follow the roster instead of reading it once (FIX-2412).

  - **workforce:** `WorkforceClient.watchRoster(onRoster, { onError })`, on `@flow-state-dev/workforce/browser`, hands the user's roster to `onRoster`, and again each time a hire, fork, edit or fire changes it, from any tab or any worker's turn. It listens on the client's `subscribe` (the user's topic) and reads every 3 s only where push can miss a change; it reports only a changed roster and returns its stop function. **Breaking for a hand-built source:** `WorkforceClientSource` now includes `subscribe`. A client from `createClient` works as before.
  - **shift-manager:** Roster, TEAMS, a project's lead picker, worker settings and DELEGATES follow the roster through one watch per connection, so a worker hired elsewhere shows without a reload.

- da4a4bb: A worker's conversation can follow a thread on an outside service, and hears each event on it once, as a message from `service:<provider>` (FIX-2534).

  - **workforce:** `subscriptionTools({ providers })` gives the `subscribe` and `unsubscribe` tools; `defineSubscriptionServiceFlow({ kind, provider, installation, trustedBots?, capPerHour? })` builds a provider's service flow, which routes each event through five code screens (`sender`, `own`, `labels`, `words`, `allow`) and delivers once per conversation, under the subscribing session's tenant. A subscription ends on `unsubscribe`, when the thread it follows closes (a PR's closing leaves a subscription to its repository running), or when the task whose session made it fails or is cancelled. See the README's Subscriptions section.
  - **engine:** `fireOwnerRunThrough(host, run)` starts an internal entry as the user whose stored row it names, only when the row is there, names the same org and tenant, and isn't `enabled: false`; `routeServiceEvent(host, …, { concurrency? })` runs a service flow's entry, reads the owner runs it names, and fires them a few at once, recording each one's failure. `resolveSharedUserCellKey(userId, orgId, flowKind)` is the storage key both read a user's shared rows at.
  - **core:** `subscriptionEventSchema` / `SubscriptionEvent`, the normalized event a webhook or a poll maps into.

- 5f569fd: A task's session tells what a person said from what the task was handed (FIX-2574, FIX-2575).

  - **core / engine:** an action's `userMessage` can return `{ text, metadata }`. The echo is still the request's `user` line, and it carries `metadata` for a client to read. A plain string works as before.
  - **orchestration:** a steer from a person (sent from a screen, or a coding review's request for changes) now shows in the task's session as a `user` line with their words alone, not as an assistant line reading "Message from the user: …". A filer's or the board's steer reads as before. **Breaking:** `showTakenSteers` is now async; await it.
  - **workforce:** a task request's opening `user` line (the task as filed, or re-queued with its steers) is marked as the task's brief. Read it with `taskBriefOf(item)` from `@flow-state-dev/workforce/browser` to draw it as a brief, not as the person's line.

### Patch Changes

- a124a8e: A project's repository can be checked before any run. `localWorkspaceHost` answers `checkRepository(repository, { ignored })` without making anything: whether a run's checkout could be made there, and if not, a sentence naming the fix. The ignore rule is read from the last commit, as a run's checkout gets it, so a rule that is only in uncommitted changes is refused with "commit it". `defineProjectBlocks({ checkRepository })` uses it to refuse `createProject` and `setRepository` with `repository-unusable`, and serves a read-only `checkRepository` action a page can ask before Create. `harness-manager` exports `ASK_MARKER_IGNORED`, the rule coding runs need (FIX-2403).
- 05a7022: An action's optional `taskOf(input)` names the task a request is for, and the request's user message and items carry it as `taskId`; Workforce's built-in doors take an optional `taskId` through `doorTask`, and the inventory row says so as `doorTakesTask` (FIX-2422).
- b9bde3f: A worker flow of your own can open its prompt with the same default layer as the built-in worker flow (FIX-2493).

  - **workforce:** exports `workerIdentityPrompt(ctx, installation)`. Put `(_input, ctx) => workerIdentityPrompt(ctx, installation)` first in a model block's `prompt` and its workers are told who they are, who they can reach, and to work things out themselves first.
  - **shift-manager:** the DevTeam's Engineering Manager now gets that layer ahead of its team's and its own instructions.

- 8d3921e: An app can change a task on a board with one call each, from the browser-safe Inbox entry (FIX-2381).

  - **orchestration:** `createInboxClient(client).board({ flowId, sessionId, board })` returns the board's `cancel(id)`, `steer(id, message)`, `release(id)`, `retry(id)` and `refile(row, overrides?)`. Each resolves when the board says yes and rejects with the board's own words when it refuses. `cancel` resolves to the dependents it cancelled with the task, `refile` to the new task's id. `taskActionName(tool, board)` gives a board action's name. New types: `BoardAt`, `BoardActions`, `RefileRow`, `RefileOverrides`, `TaskActionTool`. A row answer through `answer` / `answerOne` now finds its request past the first 100 in the session, and rejects when the board's answer can't be read instead of resolving.
  - **workforce:** a browser's read of a conversation board now includes each row's `context`, beside `goal`.

- 65ee4c5: Scope state reads with its schema's defaults (FIX-2554).

  `ctx.session.state`, `ctx.user.state` and `ctx.org.state` now hold the default of every defaulted field of the flow's scope `stateSchema` that the stored record lacks, as their `z.infer` type already promised: on a fresh user or session, on a record stored before the field existed, and after a concurrent write. Only missing values are filled in; a stored value is read as stored, and keys the schema doesn't declare are kept, so another flow's fields on a shared user or org record survive. The `/state` projection's `clientData` and the session listing read the same way. A `?? default` fallback on a field the flow's schema defaults can go. A block's or capability's own `sessionStateSchema` still only types `ctx.session.state`.

  An `incState` or `pushState` on a field the stored record lacks builds on the field's default (`count.default(10)` plus 1 is 11), not on the store's empty start.

  `hireWorkforce` refuses a worker flow registered as a manager or coordinator whose session `stateSchema` doesn't default the fields its board and delegates read (`delegates`, `fallback`, `taskNotices`, and a coordinator's rounds). Declare `session: installation.session(board.sessionStateShape)`.

- 58474ba: `answerTextOf(output)` is exported from the root and from `./browser` (FIX-2561): a completed task's answer as text, read from its row's `output` by the rule the conversation lands it by. An agent worker's answer is the output itself, a string; a coding run's is the output's `answer`. A screen that read only `output.answer` showed no result for an agent worker's task.
- c29777f: A built-in agent worker's turn now defaults to 50 model steps instead of core's generator default of 8, so a worker can read several files or make several lookups before it answers. A worker that keeps calling tools can now spend up to 50 model calls per turn. Set `maxSteps: 8` on the flow options to keep the old cap (FIX-2491).
- Updated dependencies [73f8352]
- Updated dependencies [531bf32]
- Updated dependencies [a124a8e]
- Updated dependencies [05a7022]
- Updated dependencies [c67aa49]
- Updated dependencies [8d3921e]
- Updated dependencies [3646a14]
- Updated dependencies [a1386ea]
- Updated dependencies [f1e6315]
- Updated dependencies [3b8c97c]
- Updated dependencies [da4a4bb]
- Updated dependencies [5f569fd]
- Updated dependencies [8788d02]
- Updated dependencies [844a4f9]
  - @flow-state-dev/workspace@0.4.0
  - @flow-state-dev/orchestration@0.6.0
  - @flow-state-dev/core@0.5.0
  - @flow-state-dev/client@0.5.0
  - @flow-state-dev/tools@0.2.2
  - @flow-state-dev/scheduled@0.3.2

## 0.4.1

### Patch Changes

- 996332f: A conversation board's browser read now carries each row's `spend`, the stored ledger of what its runs spent. Fold it with `taskRowView` for the row's harness, model, tokens and cost. Shift Manager draws it: the task inspector's _Harness · tokens · cost_ section shows the spend line, and the Tasks COST column shows the vendor's charge, with no figure for a run billed by subscription (FIX-2398).
- 5bf8332: `listProjects` lists each project's `brief`, and its `forCoding` line no longer makes a coordinator ask which project when every project with a repository shares one: they reach the same code, so it files the task in the one that fits and says which. Shift Manager's coordinator reads "have Cursor (Codex, Claude) do it" as the coding agent its coder runs on, which each coder's description now names, and finds unknown names like "the super app" through the coder instead of asking (FIX-2487).
- 1a05796: A coordinator's routing record now carries `answeredItself: true` when its own turn answered the post and tried no delegate. Shift Manager draws no "routed" note for such a record, so a reply the coordinator answered itself no longer ends with "the coordinator handed it to no delegate". The note still shows when the post went to a worker, when a worker was tried and missed, and when a round's delegates never answered (FIX-2488).
- 8be6d45: A failed or cancelled task can be retried as the same task (FIX-2383). `TaskCollectionRef.retry(id)` (optional, on both built-in backings) puts an `errored` or `cancelled` row back to `pending`, keeping its id, steers, output and spend, with the grant counted in `retryLedger`; it publishes a `retry_requested` change and declines `disallowed`, `settling`, `dependency-ended` or `retry-budget`. `taskToolActions` adds `retryTask_<suffix>`, an action only: a model's task tools are unchanged. Workforce's conversation board starts a retried row at once, as it does a released one.
- 6c4a3b3: A conversation's line about a task now says which task it is, as data, so an app reads it without parsing the words (FIX-2378).

  - `ctx.emit.message(text, { metadata })` attaches `metadata` to the message item. Clients read it; the model never sees it. `EmitMessageOptions` is exported from core.
  - Orchestration adds `noticeMetadata(notice, task)` and `parseNotice(item)` beside `noticeText`. `parseNotice` returns the task, its ending, title and what came back, and still reads lines stored before this from their words.
  - Workforce marks every task line it emits, and a delegate's answer carries the worker and the task it answered. Read it with `delegateAnswerOf(item)`, from the root or `./browser`.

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
  - @flow-state-dev/scheduled@0.3.1
  - @flow-state-dev/tools@0.2.1

## 0.4.0

### Minor Changes

- f45d0b0: A worker flow can say its tasks need a project: `workerFlow(build, { needsProject: true })`, or `needsProject: true` on a `workerFlows` entry. A task for one of its workers filed with no project to work in (no workstream, no project on the conversation, none named in `input.project`) is refused at filing with `no_project`, before any row or run exists, so an app can ask for a project first. `projectWorkspace()`'s `no-project` refusal stays as the backstop, and its message now says to set the conversation's project (`listProjects`, then `setWorkProject`) instead of naming one in `input.project` (FIX-2333).
- 92b2b70: A conversation longer than its history window can keep what it said before the window (FIX-1613). `utility.historySummary({ summarize })` returns a `capability` for the generator that answers and a `fold` step to run before it: the fold writes the turns about to leave the window into a running summary, the capability hands that summary to the model and starts the generator's history after it. A capability preset may now declare `history` (a query added to that generator's history reads; generators only). The engine records `historyStart` on a request when earlier turns are out of view, exposes `ctx.session.window`, `ctx.session.items.turns()` and `history({ afterRequestId })`, and the client's request summary carries `historyStart`. Workforce's `defineAgentWorkerFlow` takes `beforeAnswer`, a block run before the worker answers.
- 11b0ec3: A task on a conversation board that asks a question midway now tells the worker that filed it: one message per question, from the task's worker, landing in the conversation that filed the task (FIX-2241). It names the task and the question's id, so the filer can answer with `updateTask({ id, answers, message })` without reading the task first; a task routed to a workstream says the user answers it from their Inbox instead. The message costs no budget, and a replayed turn sends no second copy. The Inbox item stays the one stop. `sendMessage` takes `exempt: true` for a message your server sends on its own, which spends no budget; never pass it for a model's send.
- 15f7c6b: A worker message lands once (FIX-2240). The recipient's `onMessageReceived` takes a message on its log row before it lands, so a late copy lands nothing, and the sending session's board pass sends a message again, backing off from 2 s to 5 min, until it is delivered, refused or past the host's debt age. A message that can't land after the send returned leaves a line in the sending session, which its next turn reads.

  **Migration.** The `sendMessage` tool answers `{ sent }` only: `unconfirmed` is gone, and `SendOutcome` no longer carries it. A log row's `status` is one of `unconfirmed` (on its way), `delivered` (landed in the recipient's conversation, not just accepted by its host), `refused` or `undeliverable`, and gains `toState`, `takenBy`, `deliveredAs`, `deliveredAt`, `resent` and `toldAt`. `dispatch-rejected`, `no-dispatch-operation` and `flow-not-found` are no longer final. The session's 500-id seen window (`workerMessagesSeen`, `messageReceivedStateShape`) is removed. The server function `sendMessage` takes an optional `{ id }`, so a repeated send under one server-chosen id is one message. Orchestration exports the take rule (`takeRule`, `decideTake`, `TakeRule`, `hasEnded`) and the resend backoff (`nextResendAt`, `NOTICE_RESEND_CAP_MS`) its task notices and worker messages share.

  The filesystem request store's `flushItems` now rejects when an item write failed, as `flushEvents` does, so a resolved flush means the items are stored.

- 24afa6e: A question is one kind of task hold (FIX-2317, FIX-2131, FIX-2133). The two ways to stop for the user are named for what stops, and a task's open stops live in one list.

  - **`suspendForUser`** (new) suspends the request and resumes it with the answer: `ctx.suspendForUser({ kind, prompt, deadline? })` in `core`, `suspendForUserOn`, `createSuspendForUserTool`, `SuspendForUser`, `SuspendForUserOptions`, `SuspendForUserContext`, `SuspendForUserCancelled`, and `SuspendForUserKind` / `suspendForUserKindOf` (`contracts`, re-exported by `core`). `kind` is `"approval"`, `"review"` or `"input"`.
  - **`holdTaskForUser({ question })`** holds the task until the user answers, built with `createHoldTaskForUser`. The turn ends; the next turn on the same attempt spends no retry.
  - **`Task.holds`** lists what stops the task being claimed until the user answers. There is no `kind` field on a hold: an entry is told apart by `source.kind` (`"row"` or `"suspension"`) and `ask.kind` (`question`, `confirm`, `approval`, `review`, `input`). `getTask`, `listTasks` and Inbox items list `holds`.

  `createTask({ questions })` files a task that stays `pending` until each question is answered: a plain string is a question, `{ kind: "confirm", prompt, onNo? }` asks for a yes or a no. Answer with `updateTask({ id, answers, message })`. The Inbox client's `answerOne` takes `questionId`. A deadline applies only when the host sets `userDeadlineMs`.

  **Breaking, from the last publish.** The `parked` status is gone, with `counts.parked`, `TaskCollectionRef.awaitReview` / `unpark`, `board.unparkAndDrain`, a board's `onReview`, and `@flow-state-dev/react`'s `BOARD_STATUS_COLUMNS` `parked` column. Ask for a review with `ctx.suspendForUser({ kind: "review", prompt })`. The filer's hold is unchanged: status `held`, `hold()`, `release()`. `keptOpenBy: "suspended"` means the task's own request is suspended. Stores are reset: a stored `parked` row is not read. Also removed with `parked`: `TaskTransitionOptions.refuseWhenParked`, `CheckBoardOptions.excuseParked`, the `"parked-for-review"` termination reason, the `"review_requested"` change kind, the `"parked"` write-decline reason, `unparkAndDrainInputSchema` / `UnparkAndDrainInput`, and the task-board exports `TaskBoardOnReview` and `assertParkExitSupported`. React no longer maps a legacy `awaiting_review` card status. `TaskClaimTicket.turn` is required: every claim advances the row's `turn`, and a ticket from an earlier turn of the same attempt is declined `lost-claim`.

  A row stored with `questions` still reads as `holds` (`withRetiredShapes` from `@flow-state-dev/orchestration/tasks`). Shift Manager and the DevTool read them as holds.

- 2fab18b: Workers hear a message through the `onMessageReceived` entry, which `hireWorkforce` requires on every worker flow on an installation (FIX-2238). A received message lands as a history line plus its own client item (`workforce:received`, with `from`, `id` and `inReplyTo`). A worker answers with `sendMessage({ inReplyTo })`; its plain text reaches no one. An answer lands in the session the original was sent from, and a message to the worker that filed the sender's task lands in the filing conversation. One budget covers a typed message: 6 messages in all, 3 per request. A task filed held starts a fresh budget when released. Coordinators can be messaged whatever their routing. A worker that hears only in its tasks' sessions (`hears: "task-sessions"`) is refused by name with `task_sessions_only`. Build the entry with `messageReceivedEntry({ installation, flowKind, turn?, hears? })` (or spread the session kit's `entries`), and add `workerMessagesResources` to a flow without the kit.
- 9c0c0b1: The built-in `agent` worker flow now opens every roster worker's system prompt with who it is: its name (its `WORKER.md` `name:`, else its id's worker segment), its team, its role (its `description`), the teammates it can message by id (a teammate that is also its delegate marked as one that takes its tasks, with a line that work for a delegate goes as a task), and any task-only workers to file a task with. One rule on using tools follows. The team's, the worker's own and its packages' instructions come after, unchanged. Off an installation the layer is absent. `RosterWorker` gains `name` and `teamName`; `workerRecipients`, `rosterDisplayName` and `rosterTeamName` are exported from the package root, and `sendMessage`'s recipient list reads the same `workerRecipients` (FIX-2334).
- 71ab534: A worker can read the project its session works in without a coding run (FIX-2285). `projectSourceCapability({ workspace })` has one preset, `read`. A worker names it in its file (`capabilities: { projectSource: [read] }`) to get `globProjectSource`, `readProjectSource` and `grepProjectSource`. Each tool finds the project through the host's run source (`projectWorkspace()`) and returns a refusal as its result, `{ kind: "refused", reason, message }`. Pass the host the app's coding runs use. A host with no `readSource` is refused when the capability is built.

  `projectWorkspace()` now refuses a run in a workstream's session, or in a task filed from one, with `not-a-member` when the workstream's owner is no longer one of the project's members. The project path already did this.

- ad0babd: A person's running turn can hear the tasks that finished while the worker answered (FIX-2159). `defineAgentWorkerFlow({ answerAgain: true })` says each such result in that same request, under the delegate's name, and the worker answers again with it; pass a block instead to change what the worker is told (`finishedTasksAnswerAgain({ message })`, or your own sequencer around `takeFinishedTasks`). The worker's answer after its plan and these share one cap, `MAX_ANSWERS_AGAIN` (3 per request). Orchestration exports `takeOwedNotice`, which takes an owed notice in the running request's name through the same take record `onTaskSettled` uses.
- cfef958: Any worker files tasks for its delegates that take one, not only a coordinator: `delegates:` joins the worker contract (`workerConfigSchema()`), so a worker flow that hand-declares the contract must accept it too, the built-in `agent` flow carries the task tools, the `addTask_tasks`-style actions and the four delegate actions, an app's own worker flow carries them with `defineSessionBoard({ installation, flowKind })`, and a worker none of whose delegates takes a task, a coordinator included, gets no task tools and its actions answer `no_delegation_board` (FIX-1802).
- b9de77e: A `best-fit` coordinator with a `description:` is now one of its own choices, so a post the evaluator picks it for runs the coordinator's own turn; a new `minConfidence:` key (0 to 1, `best-fit` only) sends a delegate pick below it, or one with no reported confidence, to the fallback or the coordinator's turn; the routing record's new `fit` field says why best fit handed a post on; and the coordinator's own turn now reads each delegate's answer under that delegate's name, with each post its routing handed on marked as handled (FIX-1833).
- f97b0ed: The task board's last old words are gone (FIX-2246), with no alias and no old spelling read. Stores written by an earlier version are not upgraded: a request left in flight across the upgrade may not resume.

  - `@flow-state-dev/workforce`: a coordinator's routing record and a routed task's brief name the message by `messageRequestId`.
  - `@flow-state-dev/orchestration`: a task notice's waited-on flag is `waitedOn`, the word `listTasks` uses. A wait gate's id starts `wait:`. The board's dispatch blocks are named `<board>-dispatch-<assignee>` and `<board>-dispatch-fallback`.
  - `@flow-state-dev/core`: `isWaitGate` is true only for a gate with the reason `"wait"`.
  - `@flow-state-dev/engine`: a wait gate the waiting turn's own conversation resolves records `wait:<session>` as its resolver.

- d5ce1e0: A worker can answer a question from another of the user's conversations without waking it (FIX-2173).

  - `requestHost.sessions.history(sessionId, { limit })` reads a session's finished turns, oldest first, with `asOf` and `running`. Like `sessions.read`, it answers only for the caller's own sessions; anything else reads as `undefined`.
  - `utility.consultSessionHistoryTool()` (core) reads that history under a hard token budget (default 24,000) and answers on one tool-less generator, `intent/utility` by default. It returns a reading as of a time, and writes nothing to the other session.
  - `consultSessionsCapability(installation)` (workforce) puts it on a worker's turns as `consultSessionHistory`, with `of` naming a worker, `{ task }` or `{ session }`. Its `consult` preset is off until a worker's `WORKER.md` names `consultSessions: [consult]`. Set `models: { default, intents: { utility: [...] } }` in `createFlowState` to pick the cheaper model.

- 2e1e079: A user's own conversation with a worker can work in a project (FIX-2161). `createWorkforceClient(...).setWorkProject(worker, { visibility, id }, { sessionId? })` sets it on the user's default conversation with the worker, or on another session of theirs with it, such as a new session just created. The conversation's coding runs, and the tasks it files from then on, work in that project through `projectWorkspace()`. A later call replaces the project; tasks already filed keep the one they were filed in.

  The call is refused, storing nothing, for a project the user isn't a member of (a private one: isn't theirs), and on the project coordinator's, a task's, a delegate's or a workstream lead's session. It runs the `setWorkProject` action (`SET_WORK_PROJECT_ACTION`), which the agent, coordinator and Error Reporter flows declare; an app's own worker flow declares `setWorkProjectAction` under that name. The project is kept in the server-owned session field `workProjectId` (`WORK_PROJECT_STATE_KEY`), which a session create can't seed.

- 12bf045: A coordinator conversation keeps its own task board, worked through Orchestration's task tools on the coordinator's turn and as `addTask_tasks`-style actions, for the conversation's delegates that take tasks; each task runs in a new task session of the user's, found with `findWorkerSession({ worker, taskId, filingSessionId })`, and the conversation hears once how it ended (FIX-1794).
- 5492a77: A board can start work on another worker now: on a board that dispatches (a Workforce conversation's, or one built with `{ dispatches: true }`), a task is handed over as soon as it is filed, and one filed held waits until it is released. Filing a task never waits: it refuses `waitForResponse` and `timeoutMs` by name. The wait names are renamed with no alias (`canHoldAsk` → `canHoldWait`, and the rest of the `Ask` names to `Wait`) (FIX-1875).
- 4f2e13e: Add the Error Reporter (FIX-1983): `createErrorReporter`, `defineErrorReporterFlow` and `defineErrorReporterIntakeFlow`. A request that settles failed, a task that ends errored on a conversation's board, or a problem a person describes to the reporter becomes one report per fingerprint, capped per window, drafted by a harness from a redacted dossier, previewed to the operator as an ordinary form, and filed through the tracker project's MCP servers once they answer.
- 2ce15c7: Every ending of a delegated task reaches the session that filed it once, on any flow, and nothing a board owes waits for someone to touch it (FIX-2078).

  - **`onTaskSettled`.** A board that hands rows out records each ending's notice in the ending's own write and sends it to the filing session's `onTaskSettled` internal action. Build that action with `taskSettledEntry({ block })` (exported with `taskSettledInputSchema` from `@flow-state-dev/orchestration`): it takes each notice once, runs your block, and acknowledges it. A filed task now records the session that filed it (`Task.filer`, server-written).
  - **Cancels are heard.** A cancel the filer didn't make itself through its own task tool now sends a `cancelled` notice, and a failure or cancel notice names the dependents it cancelled (`cancelled`). A waited-on task resumes its waiter and sends no notice; a retry sends none.
  - **Due times.** Each owed notice has a due time, two seconds after its ending (`NOTICE_DUE_MS`). The board's pass resends only what is past due, and on a durable host the engine's wake pays it when due, after a crash too. One pass runs at a time per session; a pass asked for while one runs waits its turn.
  - **Workforce:** a final task failure goes to the Error Reporter's intake with its ending, before the notice is acknowledged, as the task occurrence it already dedupes. A report marker stored by an older version is sent once and dropped. A ready row starts on its own, without a touch.
  - **Upgrade.** Call `backfillBoardWakes(stores, { userCell })` (`@flow-state-dev/workforce`) once at host start, after the router is built: it owes a wake for every session holding a notice, report or split settle stored before this release, so its pass pays it without a touch. It is idempotent (a wake coalesces, and a pass that finds nothing clears it), and reads every user's conversation rows, so a host with many users runs it once, as a migration step. Shift Manager calls it at start.
  - **Core:** `RequestHost.wakes` (owe, read, settle, `maxDebtAgeMs`), present on durable hosts whose stores keep wakes, and `TaskBinding.requiresInternal`.
  - **Task tools:** a task's metadata from a caller (a tool call or a `_tasks` action) can't set or clear a notice marker. `cancelTask` answers `{ ok: true, cancelled: [ids] }` when its cancel also cancelled dependents. A notice its entry keeps refusing is resent with a doubling gap, up to 5 minutes.

  Migration, at upgrade, for teams outside the repo:

  - `resumeOwedWaits` is removed: the board's due-time wake pays an owed resume and a cancel owed.
  - A board that hands rows out (a dispatcher assignee, or a delegation board) on a flow with no `onTaskSettled` internal action is refused when the flow is built. Add `internal: { actions: { onTaskSettled: taskSettledEntry({ block }) } }`.
  - An `onTaskSettled` handler now receives `cancelled` endings.

- 04ff39d: The task tools are now five: the filer's `createTask`, `getTask`, `listTasks` and `updateTask`, and the worker's `reportProgress` (FIX-2081). `createTask` takes `followUpOf` to file new work on a finished task in that task's session (FIX-1817). `addTask`, `assignTask`, `completeTask`, `failTask`, `cancelTask` and `readTask` are removed, as tools and as `<tool>_<board>` actions; no tool finishes a task. `updateTask({ id, ...fields })` takes flat fields with one rule each: `goal`, `title`, `context`, `input`, `deps`, `priority`, `labels`, `metadata`, `assignee`, `maxAttempts`, a hold and a release change only before a task first starts, and `status: "cancelled"` lands until it finishes. A refusal names the fields and the state (`field_locked_after_start`, `task_finished`). `reportProgress({ statusNote?, output? })` writes a status note and a checkpoint on the task its turn holds; `createReportProgress` builds it, and a checkpoint stays the task's output when the task completes. A task filed from a task turn carries `filedByTask`, and `listTasks` filters on it.

  In Workforce, a worker gives work only to its delegates, in a task session too: a piece for any other worker is refused with `unknown_assignee`. `delegates: all` delegates to the whole roster, read on each call. A coordinator's own turn has `addDelegate`, `removeDelegate` and `setFallback` only when its file sets `editsOwnDelegates: true`; every worker with a board has `listDelegates`. The DevTool's task row actions follow the new tools.

- a600325: `fsdev gen` no longer depends on `@flow-state-dev/workforce`. It runs the generator a dependency of the app exports on a `./fsdev-gen` subpath (typed as `FsdevGenerator`), and `@flow-state-dev/workforce` now exports its generator there, so a Workforce app runs `fsdev gen` as before. `GenResult` reports `generator`, `entries`, `paths` and `summary` in place of the Workforce discovery lists, and `--root` defaults to the generator's own folder (FIX-1771).
- fe5df7d: A request waits on a task it filed with `getTask({ id, wait: true, deadline? })`, now or in a later request, and gets the task back once it ends or as it stands at the deadline (FIX-2082). The deadline cancels nothing: the task runs on, and an ending that lands while the request still runs reaches it on its next `getTask`; one it never reads goes to `onTaskSettled`, once. A task's own request may wait too, and waits nest up to five deep, counted live. A wait's deadline is a wake on the waiting session, so a restart keeps it. Use `waitOnTask(ctx, board, id, { key })` from `@flow-state-dev/orchestration/task-board` when the wait is in application code rather than a tool.

  - `dispatcher({ wait: true })` waits for the request it starts and outputs `{ status: "completed" | "failed" | "running", output?, error?, requestId }`.
  - On a plan board a row filed `session: "new"` runs in a session of its own through `taskBoard({ newSession })`, and the drain waits on it. A plan board may hold dispatchers, whose rows it waits on; a plan board's dispatcher with `wait: false`, and a delegation board's with `wait: true`, are refused. In Workforce, a worker's step filed `session: "new"` runs in a new session of the same worker.
  - `canHoldWait(ctx)`, `dispatchWaitResultSchema` and `DispatchWaitResult` are exported from `@flow-state-dev/core`; `RequestHost.waits.ended(requestIds)` says whether a request has stopped running its work, and `checkWait` (orchestration) runs a wait's checks alone.
  - Hosts set a wait's deadline bounds with `waitDeadlines: { defaultMs, minMs, maxMs }` (5 minutes, 1 s, 24 h by default). A wait needs a store that keeps wakes. `parkOnWait` takes a `deadline` (epoch ms) and returns the `WaitOutcome`.

- 7da156e: Organization ids are now validated as well-formed, non-blank Unicode everywhere (resolver, `runAction`, dispatch, BullMQ jobs, schedules, `fsdev run --org`) and seat addresses escape any such id, while route segments are decoded exactly once on every host (`parseFlowRoute` now takes decoded segments, built from a raw URL by the new `decodePathSegments`), so escaped seat ids resolve on Next and Vercel and stored rows or queued jobs with a lone-surrogate org id are now refused (FIX-1757).
- 98fa8da: `hiredSeatOwnerPin` now refuses a missing or empty organization id with the same error `registerHiredSeat` throws, instead of returning a pin with an empty `orgId` (FIX-1572).
- a3bfbc2: The worker inventory collection (`defineWorkerInventoryCollection`) declares a browser read (FIX-1502). A session on any flow that installs it can list its rows through the collection-state route, for that session's own organization only, with the row's named fields and nothing else. Every member of an organization can list its registered workers from the browser.
- 3cbab3a: `sendMessage` takes `{ task: id }`, which lands in the session working that task, and `{ session: id }`, which lands in one of the user's own conversations; both are checked before anything is written, and a task filed before this release can't be found by id (FIX-2160).
- ffeee8d: Workers send messages with `sendMessage({ to, text, inReplyTo?, replyRequested?, wait?, deadline? })` (FIX-2318, FIX-2238, FIX-2310). A send that asks for a reply (`replyRequested: true`) goes on; the one answer comes back as a message. A send that waits (`wait: true`) asks the same way and waits in this turn: an answer before the deadline is the tool's result, `{ status: "answered", sent, reply, noAnswer? }`, and does not also land as a message; at the deadline the tool answers `{ status: "running", sent, recipient? }` and the answer arrives later as a message. The result key is `sent`. A waited send to a worker that runs no turn on messages answers `{ status: "answered", noAnswer: true }` when the sender cannot tell up front, or is refused `no_reply` when it can. An answer whose sender still waits cannot itself ask for a reply (`reply_to_waiting`). `to` and `text` are required.

  Shift Manager draws a reply request in Messages as _reply · waiting_, _reply · waiting on the user_, _reply · answered_ or _reply · answered late_, and marks a received message that asks for a reply.

- 02019e2: Seats declared under `org/workers/<name>/` now load as org seats, with the folder name as their id, and `parseDeclaredSeatId` reads any declared seat's id back into its team (if any) and name (FIX-1719).
- 7d4c413: Resource collections can be declared owner-private with `ownerPrivate: { param }`, and `ownerSegment(userId)` builds the owner key segment. Key segments beginning `~` are reserved for owner-private collections in every app, and flow registration refuses a single resource whose key has one. `defineResourceCollection` and flow registration no longer refuse collection patterns on Workforce's account, and `@flow-state-dev/core` no longer exports `assertRosterCollectionIsNotDeep`. Workforce's private roster collection is now owner-private; its refusal messages name the owner-private collection instead of the roster (FIX-1549).
- edc3197: A coordinator's hand-off to each delegate is now one task on the conversation's board, and the board's claim decides that an answer lands once. (FIX-1872) Things for an app to change or expect:

  - A worker file whose `tools:` names `handOff` is refused at load. A coordinator hands a message on by filing a task (see the routed-tasks note in this release). `delegatedAnswerSchema` and `DelegatedAnswer` are removed.
  - A conversation saved with the old delivery ledger reads as if it had none and drops it at its next write. An answer still owed for a post delivered before the upgrade is dropped, and its round closes at its deadline, so a conversation with `rounds:` set can lose one round of answers once.

- 8ecb3e7: `defineWorkstreamBlocks()` adds `editWorkstreamTool`, a tool named `editWorkstream` for a project coordinator: it changes one of the caller's own workstreams by id (title, status, due date, objectives) in the project its conversation belongs to. Naming another project is refused (`other-project`), and an id the caller has no workstream under is refused (`no-such-workstream`). Marking one done takes its delegate off the coordinator in the same turn. `editWorkstreamInputSchema` is exported (FIX-1963).
- b2f2d4c: Each person talks to a project through their own project coordinator (`createWorkerInstallation({ projectCoordinator })`, then `ensureWorkerSession({ worker, projectId })`), whose delegates are their open workstreams there, kept in step by `openWorkstream` and `updateWorkstream`, with `parseWorkstreamEntry` on `@flow-state-dev/workforce/browser` reading an entry the way `readProject` does (FIX-1793).
- 58e92e1: A project can record its git remote (`repository`, set with `createProject` or the new `setRepository`) and keep members-only files in the new `project-files` collection, read with `readProjectFiles` (FIX-1762).
- 0471725: `projectWorkspace()` is a run source for a workspace host: a coding run on a project's workstream works in a branch of the project's repository with the project's files beside it, or on the project's files alone when it has no repository (FIX-1762). It refuses a run whose owner is not a member, or whose workstream no project holds. The block that asks it holds `projectWorkspaceCapability`.
- c2cb231: Projects can be private or shared, and each workstream in a project has one owner (FIX-1793).

  - `createProject` takes `visibility`: `"shared"` (the default) keeps the project in the organization, where everyone reads it; `"private"` keeps the project in the creator's own user scope, where nobody else lists or reads it and it shows only in the organization it was made in. A private project names no other members (`private-has-members`). The answer carries the project's `visibility`.
  - A project's address is its visibility and its id, `{ visibility, id }`. `setRepository` and `readProjectFiles` take `{ project: { visibility, id } }` in place of `projectId`. The private rows and files are `definePrivateProjectsCollection()` and `definePrivateProjectFilesCollection()`, at `projects/*` and `project-files/**` in user scope.
  - `defineWorkstreamBlocks({ installation, leadFlows })` adds `openWorkstream` and `updateWorkstream`. Opening one writes the caller's own entry at `workstreams/<project>/<~owner>/<workstream>` and starts the lead's workstream session, owned by the caller, on a lead from their roster. On a shared project only its members may open one. Everyone who reads the project reads every entry (title, lead, status, due date, objectives, latest report, `writtenBy`); only the owner can change theirs, whichever flow writes. A status is a short label in the owner's own words (at most `WORKSTREAM_STATUS_MAX_LENGTH` characters, `"on-track"` when opened); one label has a meaning, `"done"` (`DONE_STATUS`): a done workstream stays listed, is never stale and is never the next due date. `updateWorkstream` writes the caller's own entry, or the one its `owner` names, which the store refuses for anyone but that owner. `updateWorkstreamTool` lets a lead update the workstream its session leads.
  - A worker flow lets its workers lead a workstream by declaring `workstreamOpenedEntry()` under `internal.actions[WORKSTREAM_OPENED_ENTRY]`. The built-in `agent` flow declares it.
  - `findWorkerSession` and `ensureWorkerSession` take a `workstreamId` criterion: `{ project: { visibility, id }, id }`. They return the one session the caller's entry for that workstream names, and nothing while it names none; `ensureWorkerSession` never starts a workstream's session, since `openWorkstream` does. A worker session naming a workstream is created only for the caller's own entry, with the lead that entry names.
  - `readProject` returns a project's row, every workstream's entry and its progress, from two reads. `projectProgress(entries, now)` works progress out the same way anywhere: how many workstreams carry each status label present, objectives met of total, the next due date, and entries unchanged for `STALE_AFTER_MS` (seven days).
  - `projectWorkspace()` finds a run's project from the workstream its session leads, at the project's visibility, and refuses a run whose owner isn't the workstream's (`not-the-owner`).
  - `sharedResource(pattern, shape, options)` takes the rest of a collection's declaration, a user scope included, and `withWrittenBy(ctx, data)` stamps `writtenBy` for a writer that needs its own write.

- f292079: A task now settles when its turn ends: a message to its session no longer holds it open and isn't part of it (FIX-2103). While the task's turn is running, the message is answered after that turn, with no claim on the task, so it can't report progress and its error doesn't fail the attempt. Steer open work with `updateTask({ message })`.
- 16bb676: A worker no longer gets `runBoard` and a private board's task tools from a skill it holds, because skills can no longer declare `agents:`; a worker skill that still does is reported in `skillErrors` when the tree is read (FIX-1814).
- c4150e7: A person's message on a finished task reopens it: task collections gain `reopen(id)`, the harness manager's door reopens a finished run when its board names `reopenIn`, a worker's reply in a finished task's session on a Workforce conversation board reopens that task, and Shift Manager's task composer takes a message on a finished task (FIX-1764).
- d1a4cab: Workforce says worker and worker flow throughout: the `seat*` exports, configuration keys (`workerId`, `workerSkills`, `workerTools`, `workerPackages`) and stored names say worker, `KindRefusedHireError` is `WorkerFlowRefusedHireError`, `AGENT_KIND` is `AGENT_FLOW`, `fsdev gen` exports its worker flows as `workerFlows` (was `kinds`; run `fsdev gen` again), `discover:` takes `workers`, the loader's `SegmentLabel` `"Kind"` is `"Worker flow"`, and a best-fit coordinator's route question is answered under `worker` (was `member`), so a mocked evaluation model answers `{ worker: … }`; there are no aliases, and records saved under the old names are not read (FIX-1796).
- 2ab7ea2: A coordinator hands each message to a delegate by filing a routed task: an ordinary task on the conversation's board with `session: "ongoing"`, `resultTo: "conversation"` and one attempt, worked on the delegate flow's `work` entry (FIX-2083).

  - A delegate is a worker whose flow takes tasks. Declare `work` with `workerTaskEntry({ name, turn })`; the turn is still handed `{ message }`. `routedTaskHistory` is the `work` turn's generator `history` that shows the model the conversation's recent lines.
  - `listDelegates` says a delegate `takes` `tasks` or `nothing`. A worker on a flow that takes no task can't be added as a delegate.
  - A judgment coordinator hands a message on with `createTask` and the routing settings (`session: "ongoing"`, `resultTo: "conversation"`, and `target` for a workstream's record); the server attaches the message as written. On a turn routing a message, `createTask` refuses a `session` other than `"ongoing"` (`routed_session_ongoing`) and `held`, `deps` or `followUpOf` (`routed_task_starts_now`). `createTask` takes `target`, set at filing only; `updateTask` refuses `session`, `resultTo` and `target` (`filing_setting_fixed`). `getTask` shows a task's `session`, `resultTo` and `target`.
  - On a board that dispatches, `createTask` starts a task as soon as it is filed; release a held one with `updateTask({ id, status: "pending" })`, with its `assignee` in the same write if it needs one, and wait with `getTask({ id, wait: true })`. On a conversation's board, a task filed with no assignee where several delegates take tasks now waits unassigned instead of being refused `assignee_required`.
  - A routed turn is a task turn, and a `taskLedgers` resolver is handed the claimed task's id as its fourth argument.
  - A delegate that files work for a message answers once that work has ended, and a second message to a busy delegate waits until the first ends. A round's deadline is a wake on the coordinator's session where the host keeps wakes, so it survives a restart.
  - The coordinator's line when nobody takes a message reads `Nobody took this message: …`.

- b552b50: A dispatched task now settles once, when its work is over (FIX-2077): after its request, the background work that request started and the background work the flow's `onFinished` started have ended, with no task it filed still open or still owing its ending. Until then the row stays `in_progress`, and `Task.keptOpenBy` says what holds it (`"filed"`, `"suspended"` or `"steer"`). A row that waits has no lease, so a task that stops to ask a person or to wait on an event is no longer reclaimed and run again when its lease runs out. The output is the latest `reportProgress` checkpoint, else the last answer that counts; a message's answer never is.

  Orchestration adds `taskRequestAdmission`, `noteTaskAnswer` and `afterTaskCheck` for a request that works on a waiting task, and `endRules` on `createTaskGate` and `taskLedgers`. Core adds `onRequestEnded` (`@flow-state-dev/core/types`), a framework-facing hook the engine runs after a request's last drain, on every way it ends.

  In Workforce a split task stays running while its pieces are open, and its output is its worker's answer like any task's. Read a piece's result from its own row (`listTasks({ filedByTask })`, `getTask`). A failed piece no longer fails its task by itself: the turn its ending wakes decides, and only a turn that throws fails the attempt. A worker that ignores a failed piece completes its task anyway.

- 8ebab39: A worker given a task can split it: its task session files pieces for its own delegates, its task waits on them and completes from their outputs, or fails naming the pieces that failed for good. A chain of split tasks is at most five boards deep, and one top task has at most 100 tasks under it, finished ones included; `hireWorkforce(installation, { taskChainLimit })` sets an app's own limit. A filing past either is answered `total_task_cap_exceeded`. Cancelling a split task cancels its open pieces, down the chain. A worker flow's `work` entry now holds its session's reply line, so a piece's notice waits for the turn that filed it (FIX-1802).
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

- 6f5a697: A task's session stays open until the task is done and after: a follow-up filed with `createTask({ followUpOf })` runs in the same session (FIX-1817).
- 30aa133: A task can now be handed to the worker its assignee names, including one hired after the host started (FIX-1778).

  - core: a task dispatcher's `flowKind` may be a function of the task (`TaskFlowTarget`), resolved once per hand-over; an empty answer refuses it `flow-not-found`. A task entry may declare `from` to take tasks from more than one ledger; such an entry runs queued unless it sets its own concurrency. A function `flowKind` requires `session: "per-task"`.
  - orchestration: `taskLedgers({ name, resolve })` builds that `from`, resolving each dispatch's ledger by id and refusing an unknown one before any row is read. A board's `defaultWorker` may now be a task dispatcher, handing a task over under its own assignee. Tasks record `createdBy` (the user whose request added them, server-only), which a hand-over passes to a per-task target as `filedBy`.
  - workforce: `createWorkerLookup({ instanceAt, declared })` says which worker a name means for the running caller, from the live registry; its `flowKind` plugs into a board's fallback.

- 7052203: A task now runs by the settings it was filed with, and nothing waits on work that will never finish (FIX-2080).

  - **`held` replaces `blocked`.** A held task is filed but doesn't start until it is released. `TaskCollection.block` / `unblock` become `hold` / `release`, the `"blocked"` status and `listTasks` filter value become `"held"`, `Task.undispatched` / `TaskInit.undispatched` become `held`, change kinds `blocked` / `unblocked` / `dispatched` become `held` / `released`, and the board's `counts.blocked` becomes `counts.held`. Stored `blocked` rows and recorded-not-started rows read as `held`; a `blocked` row's reason moves to `metadata.heldReason`, and a release starts it even if it had been retried.
  - **`blockTask` is removed.** Use `updateTask({ taskId, patch: { status: "held" } })` to hold a task before it starts, and `"pending"` to release it. `addTask` on a dispatching board files the task held.
  - **`patchSettings`** changes `held`, `deps` and `maxAttempts` until a task first starts, and declines `started` after.
  - **Dependencies are checked at filing.** A dependency on another board, on an ended task, or one that closes a loop throws `TaskFilingRefusedError` (`dependency_not_on_board`, `dependency_ended`, `dependency_loop`) and files nothing. To wait on another board, use a wait or a held task. A Workforce batch that names one id twice is refused (`duplicate_task_id`).
  - **Every board cancels the open dependents of a failed or cancelled task**, labelled `skipped`, with `causedBy`. `createCascadeSkipDependents` is removed; drop its `.tap()`. Plan-and-execute and supervisor now also cancel a cancelled step's dependents. A plan whose dependencies name no task, or loop, fails the run; a replanned task that depends on a failed one is filed skipped.
  - **Workforce:** a follow-up into a busy session waits, then runs when the open task ends, instead of being refused. The follow-up refusal code `follow_up_of_unfinished` is now `follow_up_of_unrun`: a follow-up of a task that never ran with a worker is refused, from the tools and from the board's ref alike. Code filing through the board's ref can set `session: "new" | "ongoing"` and `resultTo: "filer" | "conversation"` (one attempt; a wait on it is refused). When a task fails, is retried or is cancelled, the open pieces it filed are cancelled.

- f219769: `WORKER.md` and `TEAM.md` take an optional `name:`, a display name for people (FIX-1959). A team's name rides each of its workers as `teamName`. Both reach the worker inventory rows and the standard workers' roster entries as `name` and `teamName` (`null` when unset). `name` is read by the installation, never handed to a worker flow as a setting.
- fb99119: A worker session create now refuses a caller-set `filingSessionId`, and every worker flow built on `installation.session()` refuses `delegates`, `fallback`, `taskNotices` and `splitParent` by name instead of dropping them; `ensureWorkerSession` no longer creates a session for a `filingSessionId` (FIX-1855, FIX-1895).
- ae72c9d: `hireWorkforce` now takes your worker flows as `workerFlows` (renamed from `kinds`), checks each one against the worker contract before any worker runs, can keep a flow for declared workers, and ships `workerFlowProblems`, `sharedResource` and `writeShared` (FIX-1789).
- ecca6d0: A worker on the built-in `agent` kind with no `tools:` line can now call the tools of the capability presets its file picks under `capabilities:`, where before it got only their context. Write `tools: []` to keep the old reach; a worker that writes a `tools:` line is unchanged. For a worker with no line, the hired seat's `config.tools` is now absent rather than `[]`, and the worker is refused at startup if two presets it picks list different tools under one name (FIX-1459).
- 4cdc088: A worker plans its own work: a task its own turn files naming itself is a step, kept on the session's `plan` ledger and worked by the same request after the turn, one at a time, each a turn of the worker; then the worker answers once more, told how every step ended, and that answer is the request's result. On the built-in `agent` and `coordinator` flows a worker's turn gets the task tools for its steps whatever its delegates; an app's own worker flow wraps its turn in `defineSessionBoard(...).planned(turn)`. A step is filed only by the worker's own turn (an action naming the worker is refused), isn't waited on, completed, failed or blocked by a call, and doesn't trade places with a delegate's task through `assignTask`. Steps count toward the chain's 100 tasks under a top task and add no depth. The conversation board is a `mode: "delegation"` board (FIX-2076).

  Migration, at upgrade: a worker's task for itself used to open a task session of its own and park the filing task on it, which then completed with `{ answer, pieces }`. It is now a step in the same request, and the request answers once, as a string.

- d04f562: Workers can make, find and pick a project from their own turn, and an app can hire, change and fire the user's own workers through the workforce client (FIX-2309).

  - `projectTools(defineProjectBlocks())` returns `listProjects` (with `forCoding`, what to do with a coder's task that names no project), `createProject` and `setRepository` (each waits for the user's approval before it writes a repository), and `setBrief`, as tools for a worker flow's catalog. `setWorkProjectTool` is the `setWorkProject` action as a tool, so a worker can put its own conversation in the project it just created or picked.
  - `projectSourceTools(workspace)` is exported, so a flow whose workers write a `tools:` line can put the three project-source reads in its catalog.
  - `createWorkforceClient(fsd)` gains `hire`, `fork`, `edit` and `fire`, which run the roster flow's actions of the same names on the user's roster session.

- d2b080f: A worker flow now declares its roles where it is registered, `workerFlow(build, { roles })` or `{ flow, roles }` in `workerFlows`: `contributor` (takes tasks on `work`, from `workerTaskEntry`), `manager` (files tasks and runs its board on `dispatch`, with `onTaskSettled`, from `defineSessionBoard`) and `coordinator`. Every hire path refuses a declared role whose entries are missing, weren't built by its factory or refuse their input, and a role factory's piece on a flow that doesn't declare the role, naming the flow, the role, the entry and the fix; the built-in `agent` and `coordinator` declare their own. A flow that spreads `workerTaskEntry` or `defineSessionBoard`'s pieces without declaring the role is refused until it does. Every worker flow's door is now `respond`: the built-in `agent`'s, the coordinator's and the Error Reporter's `run`, and any worker flow's door under another name, are renamed, and a worker flow whose message action has another name is refused, naming the action to rename; apps that send to the inventory's `door` change nothing. A board's pass entry `runTaskBoard` is now `dispatch`. Neither old name is kept as an alias: call `upgradeWorkerEntryNames(runtime.stores, flows, { incarnationOf: resolveRequestIncarnation })` once at host start, with `hireWorkforce`'s copies, before `getRouter()`, so a request an earlier version left unfinished under `run` or `message` resumes as `respond`, and a request or wake under `runTaskBoard` as `dispatch`. Drain BullMQ queues (or let them empty) before deploying this version: a job queued under an old action name fails. `workerFlowProblems` takes the roles as a third argument. Teams outside the repo rename their doors and declare their roles at upgrade (FIX-2084).
- 9d636c0: A coordinator worker hands each post to delegates from its user's own roster: `defineCoordinatorFlow` routes by judgment or best fit, each conversation keeps its own delegates (changed with `addDelegate`, `removeDelegate` and `setFallback`, read with `listDelegates`), and a flow whose `work` entry is built with `workerTaskEntry` can have its workers as delegates; the built-in `agent` flow does. A coordinator's judgment is the agent's own turn, built from the `agent` options you give `defineCoordinatorFlow`, so its workers' `model`, `tools` and `skills` read as an `agent` worker's do. `createWorkerInstallation` now refuses a standard worker whose `delegates:` names a worker that isn't standard. An app finds the session a delegate was given for a conversation with `findWorkerSession({ worker, filingSessionId })`, using the `filingSessionId` that `listDelegates` returns; a lookup naming only `{ worker }` never returns one. `COORDINATOR_KIND`, `COORDINATOR_ROUTE` and `COORDINATOR_JUDGMENT` are on the `./browser` entry (FIX-1791).
- e3c1927: A coordinator can route by `round-robin` (the next delegate in list order) and `everyone` (each delegate that can be reached), and `rounds:` from 1 to 3 is now accepted: a delegate's answer goes back out that many times. Under `best-fit` and `round-robin` each answer is routed again as it lands, never to its own author; under `everyone` each delegate gets the other delegates' answers when the round closes; under `judgment` the coordinator's turn runs once per closed round, and its hand-offs go out in the next round. A round closes when each delegate in it has answered or failed, or at its deadline, which `defineCoordinatorFlow({ roundDeadlineMs })` sets (five minutes by default). The routing record's `by` adds `round-robin` and `everyone`. A round whose delegate says nothing closes on the conversation's next wake after its deadline. A conversation keeps at most 50 rounds open; a message that would open one more is delivered without a round, and its routing record's new optional `note` says why. `roundDeadlineMs` must be a positive whole number of milliseconds (FIX-1791).
- 617aeab: Channels are removed (FIX-1792, FIX-1748): `CHANNEL.md`, `channelFlow`, `openChannels`, `readChannelsDirectory`, `channelBoard`, `channelInstances`, the channel and membership inventory collections (`defineChannelInventoryCollection`, `defineMembershipIndexCollection`), and `fsdev gen`'s channel slot are gone. A coordinator is a `WORKER.md` on the `coordinator` flow. Start from an empty store: a store written with channel rows does not open.
- f6461ea: `createWorkforceClient(fsd)` takes the app's one client from `createClient` and works as its user, over its transport. It no longer takes `{ userId, baseUrl, apiPath, fetcher }`; `WorkforceClientOptions` is removed and `WorkforceClientSource` names what it reads (FIX-2162).
- b255c6b: Every worker runs on one shared copy of the flow it names (FIX-1788). `hireWorkforce(installation)` returns one copy of each worker flow and the roster flow (`workforce-roster`, with `hire`, `fork`, `edit` and `fire`), and mints nothing per worker and pins nothing. A worker flow declares `session: installation.session()` and loads its worker each turn; `workerFlow(...)` builds a flow in its own file on its installation, and `installation.resourceVisibility` narrows each turn's model to its worker's document grants. The built-in `agent` on an installation keeps each worker's skills apart and refuses a turn whose input names a worker.

  Removed from the last publish: `defineHiredRosterCollection`, `reloadHiredSeats`, and `seatAddress` / `splitSeatAddress`. A runtime-hired roster no longer reloads from `workforce/roster/*`; hire and fire write the user's roster through `createWorkerHireBlocks`.

- e9f9316: A worker can now hold packages, folders of a `PACKAGE.md` and a `blocks/` folder found in its own `packages/` folder or taken by name from its team's or the org's through `packages:`: the built-in `agent` kind adds their instructions to its prompt and, when the worker writes no `tools:` line, their blocks to its tools, with `readWorkforce` returning them on each record, `hireWorkforce` taking the generated `packageBlocks`, and a custom kind receiving them under `seatPackages` (FIX-1459).
- e8380b0: Projects name the MCP servers their coding runs get. The row gains `mcpServers` (a row stored before reads `[]`); `createProject` takes it and the new members-only `setMcpServers` replaces it, checked against `defineProjectBlocks({ mcpServers })` (`unknown-mcp-server`, `invalid-mcp-server`). `projectMcpTools(servers, { operator })` resolves a run's servers from the same read as `projectWorkspace()` and relays their tools through FSD's own connection with the run owner's key, read from the new user-scoped `mcp-credentials/*` collection (client read: `setAt` only) (FIX-1905).
- b2f2d4c: Projects: an organization's `projects` collection (`defineProjectsCollection`), and `defineProjectBlocks` for writing rows. `createProject` creates a row owned by the calling session's owner, with its members. Refusals are `ProjectRefusedError` (FIX-1718, part of FIX-1793).
- c364ebb: Each seat's inventory row now names its **door** (FIX-1690), the action that takes a person's message: the one public action its kind declares with `userMessage` and a `{ message }` input. A kind with none publishes `door: null`. A kind with two also publishes `null`, and the hire warns, naming both. `openInventory` reads the door from the seats you pass it, and `InventorySeat` now requires `actions`: pass `hireWorkforce`'s seats as they are, or `actions: {}` for a seat you build by hand that takes no message. Also exports `seatDoorOf(seat)`.

  Rows written before this read `door: null` until the next boot rewrites them.

- b24a0f2: `workerTaskEntry` takes a `block` instead of a `turn` (one or the other): the block is handed the task itself plus `claim`, the board, partition and row incarnation the gate verified (FIX-1866). `conversationLedgers` exports the entry's resolver for a conversation's board, and `filingConversationBoard(ctx)` finds the board of the conversation a task session was opened for, with the entry that runs it there. A conversation's board now copies a project conversation's project onto the task session it hands over (`filingProjectId`, readonly), and `projectWorkspace()` resolves a run's project from the filing workstream, then the filing project, then the task's `input.project` (`{ visibility, id }`, checked against the run's own user); a task naming another project than its conversation's is refused `other-project`.
- 98b90a6: Workers can be data: `createWorkerInstallation` gives a worker flow a create check that names the session's worker once, `resolveWorker` loads it each turn, `createWorkerHireBlocks` writes the user's roster, and `createWorkforceClient` finds or starts a session with a worker. `writeShared` now names the worker the turn loaded, not a `seatId` setting. `createSkillsLibrary` takes `partitionBy` to keep one catalog per party on one flow copy (FIX-1788).
- 2b118ab: A workstream's lead must list delegates: `openWorkstream` refuses a lead whose `delegates:` is empty with `cannot-lead`. `defineWorkstreamBlocks` also returns `listLeadsTool` (`listLeads`), which lists the workers on the caller's roster that can lead, so a project coordinator given it and `openWorkstream` can open a workstream for the person and hand their ask to it in the same turn. `installation.roster(ctx)` reads the user's whole roster, and `RosterWorker` carries its `delegates` (FIX-1793).

### Patch Changes

- 9f237f5: A turn woken by a filed task's ending, and an answer again about tasks that finished mid-turn (`answerAgain`), now read each ending as a `getTask` call and its result for that task, the row in full, instead of a user-role message holding the line with its output cut at 500 characters. The line under the delegate's name is unchanged, and a turn of your own that isn't the built-in generator still gets it as its message. `finishedTasksAnswerAgain`'s default message now names each finished task (`- <taskId> (<worker>): <ending>`) without its result. Orchestration exports `readTaskView(task, rows)`, the read `getTask` returns (FIX-2345).
- 5d31955: A flow can declare `reads`: blocks an app runs on a session to look at something the flow computes, stored nowhere. The engine serves them at `POST /:flowKind/:sessionId/reads/:readName`, answering `200 { output }` with no request record and no concurrency slot; any write a read's block tries is refused with `read_only`, and another user's session answers 404 as the action route does. The client calls one with `flow(kind).read(name, input, { sessionId })`. Orchestration adds `taskToolReads(collectionId, resolve)`, the `listTasks_<suffix>` listing as a read, and Workforce's coordinator and agent-worker flows now serve `listTasks_tasks` as a read, so an app polling a conversation's task board no longer stores a request per poll. The action of the same name is unchanged (FIX-2286).
- 741e900: `hireWorkforce` refuses a worker flow whose model is offered `sendMessage` but that carries no session-board `dispatch` pass, since a message it sent whose first delivery failed would never be sent again. Spread the session kit's `entries(turn)` into `internal.actions` and declare the `manager` role. The Error Reporter's flow now carries the pass, so its messages are sent again until they land, and declares `manager` itself (FIX-2271).
- 8debbfb: A worker flow's registration can name the settings a user may see: `workerFlows: { coder: { flow, showSettings: ["harness"] } }`, or `workerFlow(build, { showSettings })`. Each `roster()` row gains `settings`, which holds only those keys with the worker's own values, for standard workers and a user's own alike (`{}` when its flow shows none). Every other setting stays on the server. `hireWorkforce` refuses a name the flow's `configSchema` doesn't declare, a key every worker carries, or a key the hire reads itself (FIX-2281).
- 1460dc4: When a coordinator's routing (best fit, round robin or everyone) hands a message to a delegate and that delegate's task fails, the conversation now gets one line under the delegate's name: `<delegate> couldn't answer: <the error>`. It wakes no turn. A cancelled task or an empty reply still says nothing (FIX-2266).
- 1cd9821: A harness manager runs a task whose board-minted id isn't a usable identity segment, such as a coordinator's routed task (`routed:<request>:<round>:<delegate>`): a task that names no issue runs under `taskIssueSegment(taskId)`, the id itself when it fits and an `h-` hash otherwise. A session door's `runOf` keys a row's run with the same export. A conversation-result task whose output carries an `answer` string, as a coding run's does, now lands that answer in the conversation, routed or not (FIX-2270).
- 8e67ce5: A worker's call that dies after sending its message and before it parks is continued (FIX-2269). A call (`sendMessage({ wait: true })`) now owes its park through the new optional `RequestWaits.owingPark(work)` before it sends. If the request is then marked `interrupted` while it still owes one, the durability sweeper continues it, and the replay waits on the message it already sent, so the call is answered instead of left waiting forever. A request still owing its park 10 minutes after the first owe is left `interrupted`. History and retention read an interrupted request that owes a park as one that will run again, and stopping it lets the owe go. A repeated call's send now dispatches itself, so the continued call has a request to wait on.
- 0621900: `defineAgentWorkerFlow({ settings })` declares settings of the app's own on the built-in `agent` flow, beside its built-in ones, so a worker's file can set them and `showSettings` can put them on its `roster()` row. A key the flow already declares is refused when the flow is built (FIX-2341).
- 5ab09d4: A seat on the built-in `agent` kind now hands its model the earlier turns of its own conversation, up to the session's history window (the last 50 turns by default) and never another conversation's, so a follow-up keeps its subject (FIX-1612).
- 3221d05: A dispatched task's background work that errors now fails its attempt (FIX-2088), as if its request had thrown: the task runs again while it has attempts left, otherwise it fails with an error naming the step (`Background work "<step>" failed: ...`). It counts in every request working the task, including steps `onCompleted` and `onFinished` start and a step a default `.waitForSideChain()` already drained. The request itself still reports `completed`. A cancel never fails the task this way, and a step that failed before a suspension counts only if its rerun on the resume fails too. Make a step best-effort by catching inside it.

  Core adds `RequestEnding.backgroundFailures` and the `BackgroundFailure` type (`@flow-state-dev/core/types`), and `RequestSideChainPool.failures()`; the engine hands a request's background failures to its request-end hooks. In Workforce, a failed `afterAnswer` step (such as a memory capture) fails a task's attempt too, except in a task filed `resultTo: "conversation"`, where it is logged and the task keeps its answer. Conversation turns are unchanged. A step a timed-out `.waitForSideChain({ timeoutMs })` stopped waiting on is still waited for before the request ends, and its failure counts and is logged, with `failOnError` too; `drainScope` takes an `abandoned` signal for this. The MOAT bash provider's purge of stale containers now logs a failure instead of throwing it.

- dd80e01: A best-fit routing record now carries `evaluationFailed`, the evaluator's error, when that call failed and best fit asked again as a language model (FIX-1925).
- 8485a48: A coordinator that routes by best fit now hears a task it filed end in its own turn, as one that routes by judgment does, so it can file a failed task again and tell the person. Round robin and everyone still show the ending as a line only (FIX-1863).
- a11f57a: Best fit now routes when the coordinator flow's `routeModel` is a language model, such as `openai/gpt-5.4-mini` through Vercel's AI Gateway, by asking the same question once more as a language model when the evaluator call fails (FIX-1889).
- 397cfa7: Boot warnings and the active-profile line now print once per server process, not on every dev hot reload (FIX-1632).
- 4a367f6: A boot now publishes the inventory row of the hire the roster holds over a row left by an interrupted fire, so a replacement hire that stopped before publishing is listed again after the next restart (FIX-1621).
- e8afd98: A delegate's task whose run the user cancels now ends `cancelled` instead of `errored`, so it no longer owes the Error Reporter a report; `ERROR_REPORTER_FLOW` is exported from `@flow-state-dev/workforce/browser` (FIX-2051).
- 43649da: `defineProjectBlocks()` adds `listProjects`: the projects the caller is a member of, each with its address, title and repository. A shared project the caller isn't a member of is left out. The DevTeam Shift Coordinator has it as a tool, with a `forCoding` line saying what a coder's task that names no project does next, so asked to have the coder look at "our repo" it files the task for the one project with a repository without asking, and with two or more asks which one, naming them (FIX-1869).
- 8f604e7: A browser can now read its person's conversation boards through the `tasks` collection, every conversation's rows in one read and none of another person's, and `sessionIdOfFiling` is exported from `@flow-state-dev/workforce/browser` to name the conversation each row was filed in (FIX-1792).
- 4fae894: A coordinator conversation retries its state writes more times before giving up, so when many delegates answer at once a closed round's answers still go back out instead of being lost (FIX-1840).
- 87fb5c0: A worker's `discover:` line now narrows its discovery tool on every worker flow, `coordinator` included, so the DevTeam project coordinator reads workers only through `listLeads` (FIX-1920).
- 5f7dda5: A coordinator's failures now reach the Error Reporter: a delegate's failed post as it ends, and a best-fit crash answered with "Nobody took this post" (FIX-2010).
- 334c1e3: A best-fit coordinator reads each message with its conversation's recent lines, so a follow-up goes to the delegate whose answer it follows, and the delegate handed the message is shown those lines for that turn; a delegate flow of your own shows them by setting its generator's `history` to `routedTaskHistory` (FIX-1828).
- effa822: A coordinator's `handOff` tool now tells the model that a new message is a new post, even when it repeats an earlier ask, so a coordinator no longer declines to hand a repeated ask to the delegate that took it before (FIX-1826).
- 9b4e7b1: `defineCoordinatorFlow` now honours `agent.isolateUserState`: the coordinator flow keys its user-scoped storage by its copy when the judgment turn asks, as the `agent` flow does. Before, the option was accepted and ignored (FIX-1776).

  Shift Manager's DevTeam Shift Coordinator carries the standard memory set (working memory, the rolling digest, `memory/recall`), read-side only unless `DEVTEAM_MEMORY_CAPTURE=1`. It says when it has no memory of something rather than inventing one.

- ef185db: A task notice that reaches a coordinator conversation mid-reply now waits for the replies running when it arrives and any that start within 30 seconds of it, instead of running beside them, while a person's next message still starts at once (FIX-1834).
- 5d94e61: A filing's dependency check reads each dependency as stored now, so a dependency another request failed or cancelled while the filing ran is refused `dependency_ended` at filing, and nothing is stored, as the docs say. Before, the filing was accepted and a cascade cancelled it moments later (FIX-2114).
- 50b5273: The workforce discovery door now leaves out a stored roster row it cannot address, such as one an app's own hire action wrote under the development organization or one whose worker id starts with `~`, instead of dropping the organization's whole worker listing (FIX-1541).
- 6819520: A task board that starts a row on another worker now **dispatches** it; **hand-off** means only passing work that is already under way (FIX-1876).

  - The board's ending for "every remaining row is running in a dispatch run" is now `terminationReason: "dispatched"` (was `"handed-off"`).
  - The row-dispatch block's output is now `{ dispatched: true, taskId, sessionId, requestId, adopted }` (was `handedOff: true`).

  The old exports are gone, with no alias, so an import of one fails to compile and names it:

  - `@flow-state-dev/orchestration`: `createHandOff` → `createRowDispatch`, `HandOffOptions` → `RowDispatchOptions`, `HandOffAssignee` → `DispatchingAssignee`, `handedOffTaskPredicate` → `dispatchedTaskPredicate`, `assertHandOffBoardSupported` → `assertDispatchBoardSupported`, `assertHandOffBlockSupported` → `assertDispatchEntrySupported`, and the board handle's `handedOff` → `dispatchers`.
  - `@flow-state-dev/core` and `@flow-state-dev/engine`: no export changes. Definition-time and run-time refusals say a block "dispatches to task:…" where they said it "hands off to task:…".

  The task-board page's "Assignees that hand off" section is now "Assignees that dispatch"; the old anchor still lands on it.

- b234f0d: A drain cancels a dependent stuck behind a crash-owed cascade before it decides to exit, and a refused batch files nothing (FIX-2096).
- ad5df6f: Durable execution is on by default wherever stores persist (FIX-2063). `createFlowState` over filesystem, SQLite or Postgres stores now installs the checkpoint durability provider without `durable: true`; over in-memory stores it still installs none unless `durable: true` is set. `resolveDurabilityProvider({ stores, durable })` exports the rule for hosts that build `createFlowApiRouter` or call `runAction` themselves, and the in-memory checkpoint and suspension stores declare `persists: false`.

  `ctx.suspend()` on a host without durable execution now throws an error that names the rule and the setting to change, instead of "requires a DurabilityProvider". The durability sweeper arms for a pending stop's deadline as it does for a wait's, and reads the store's deadlines once at start.

  A no-config `fsdev run` now writes to `.fsdev/data/fsdev.db` (the SQLite file `fsdev dev` reads) instead of JSON files under `.fsdev/data`, and runs as `devuser`, the DevTool's default user (exported as `DEFAULT_LOCAL_USER_ID` from `@flow-state-dev/core`), instead of `cli-user`. `fsdev run` and `fsdev chat` use `devuser` as the default user with a config too. A run that stops for a person exits 0 with a `suspended` NDJSON event, `result.suspended` in `--capture`, and a waiting report on stderr. The no-config `fsdev dev` router is durable and sweeps. `--store filesystem` on `fsdev run` and `fsdev dev` keeps the JSON-file store, single-process.

  **Migration.** An app on persisting stores that never set `durable` now:

  - writes a checkpoint at every step of every sequencer (sequencers already default to `durable: true`),
  - resumes a request that crashed instead of rerunning it,
  - holds a raw `ctx.suspend()` until it is answered, where it used to fail the request,
  - runs the durability sweeper wherever it serves a router: a lease and a scan of pending stops on each tick, even when nothing waits.

  Set `durable: false` on `createFlowState` to keep the old behavior. Sessions a no-config `fsdev run` wrote as JSON files are not read by the SQLite default; pass `--store filesystem` to read them. Scripts that look up CLI sessions by `cli-user` should use `devuser`, or pass `--user cli-user`.

- ee1d251: Standing rules (FIX-1945): workers on `agent` and coordinators keep notes a user asks them to keep, one list per worker per user, read on every turn. The worker edits them with `rules/read`, `rules/add`, `rules/change` and `rules/remove`, offered only on a turn the user started, and each write shows a line in the conversation. Both flows declare a `standingRules` action, and `createWorkforceClient().standingRules(worker, input)` reads and edits the list for the signed-in user, and a worker's inventory row carries `rules`, true when its flow declares that action. Limits: 20 rules of up to 300 characters, one line each; every write names the version it read.
- f12089e: A follow-up task's result now goes where its root task's went: a follow-up of a task filed `resultTo: "conversation"` lands as the delegate's reply, with one attempt, and a follow-up that names `resultTo` is refused `follow_up_takes_no_result_to`. In a Workforce conversation, the failure or cancel of a conversation-result task with no routed brief, such as that follow-up, now shows as a line, and wakes the coordinator's turn under judgment or best-fit routing (FIX-2122).
- 35bec56: A follow-up task now runs in the session its root task ran in when that task was filed `session: "ongoing"` or for a workstream: its row carries the root's `session`, `target` and `targetSessionId`, and a follow-up that names a `target` is refused `follow_up_takes_no_target` (FIX-2111).
- 90a5e64: A task's notice held while the request that filed the task was running now reaches the filer about two seconds after that request parks on a person or a wait, rather than at the notice's next resend, which could be up to 5 minutes away once its backoff had grown. The park owes the filer's pass one wake and reads no row. In Workforce, a drain parked on a step that runs in a session of its own now resumes within seconds when the step ends while the drain is still parking, rather than at the wait's deadline (FIX-2149).
- 01b29f0: A hired seat stays with the organization and user that hired it, so another organization or roster peer cannot list, open, or run that seat (FIX-1529).
- 85696dd: The `hire` tool's description and `settings` field now tell a model that a kind may require settings, and a hire the kind's settings schema refuses now says nothing was written and to call `hire` again with the setting (FIX-1758).
- b154c7d: A worker message sent from a task now counts on in the chain of the turn that filed the task, including a task filed `session: "ongoing"`, which runs in the delegate's existing session (FIX-2106). Before, a message from such a task started a new count, so a chain could get past `messages.budget` by passing through one. The filing writes its count on the row, under the `filedAtHop` metadata key, which a caller can't set or change. If you write in the filing conversation before the task starts, your line still starts a new count for it. A row filed before this change runs at its session's count, as it did.
- 046d8cc: `openWorkstreamTool`'s lead-fit check also asks whether a workstream's title and objectives say what sort of work it is, and no longer refuses work they don't, such as a bare name (FIX-2019).
- eede477: A lead's `updateWorkstream` tool (`updateWorkstreamTool`) no longer takes `title`, so a worker leading several workstreams can't write one's name onto another: `updateOwnWorkstreamInputSchema` is status, due date, objectives and report. A call with `title` fails validation. A workstream is renamed by its owner through `updateWorkstream`, or by their project coordinator's `editWorkstream` (FIX-1968).
- be3016d: The workforce client gains `listWorkerSessions(worker)`: the caller's conversations with one worker on its current flow, as `WorkerSessionEntry` rows (`{ session, isDefault }`). The default conversation, the one `ensureWorkerSession` returns, comes first; the rest follow by latest activity. A task's session, a conversation's delegate session, a workstream lead's session and the project coordinator's session for a project are left out, and listing never creates a session (FIX-2158).
- 718e84c: Adds `mergeSeatFlows(flows, seats)`, which refuses a hired seat whose id is already a flow's instead of replacing that flow, and exports `newIncarnation()` and `tagIncarnation()` so a host that writes roster rows itself can stamp its hires (FIX-1719).
- 467f3fb: `defineWorkstreamBlocks({ leadFit: { model } })` now checks a worker's pick of lead with the same fit check a coordinator's `best-fit` routing uses, so the two can't disagree about whether a worker fits some work. The check is asked about the chosen lead with three choices: the lead, _none fits_, or _the work doesn't say its sort_. It refuses the open with `lead-doesnt-fit` only on _none fits_; a bare-name workstream and a lead with a broad description still pass, and a failed check still lets the open through. The model is asked as an evaluation model first and, on a model string, once more as a language model when that fails. A borderline lead may now get a different verdict than before. `leadFit: { model }` and the `leadFit` record on the tool's answer keep their shape; the record's `unanswered:` reason can also name an answer that wasn't one of the choices. Tests that scripted the old check as the generator `workstream-lead-fit` answering `{ says, fits }` now script an evaluator of that name answering a `worker` choice (the lead, `~none-fits` or `~sort-unsaid`), and its language-model ask as `workstream-lead-fit-ask` (FIX-2083).
- 24744af: On a Workforce conversation's board, a task runs one turn at a time in its session: while one of its turns waits on a step it filed for itself in a session of its own, a notice's turn and a steer's turn wait until it answers, instead of planning beside it and stalling the task. `taskSettledEntry` takes `defer`, and `resendNowPatch` is exported (FIX-2113).
- 0d6278e: Each worker's token usage is recorded per person and day, with harness runs reporting their spend through `reportHarnessSpend`, read through the `workerUsage` query, and shown on Shift Manager's Usage view (FIX-2145).
- 4c501cf: A worker whose last plan step ran in a session of its own (`session: "new"`) now gets its answering turn once that step ends, and its request returns that answer. Before, the request finished with the turn's earlier answer and the step's result never reached it (FIX-2110).
- 315f7f3: `projectWorkspace({ checkouts })` runs a listed shared project's coding runs in worktrees of a checkout on the server's machine, with the project's kept files beside each worktree, which `localWorkspaceHost`'s `localRepositories` now supports (FIX-1906).
- ca2f7ea: A project coordinator's `readProject` tool now marks each workstream `yours: true` when the session's user owns it, so the coordinator can tell its user's workstreams from other members' (FIX-2005).
- 30904d4: A project's coordinator can now manage its own project: `defineProjectBlocks()` adds `setBrief`, and `setBrief` and `setRepository` take an optional `project` that defaults to the conversation's linked project (FIX-1900).
- 6a3ecf5: `@flow-state-dev/client` exports `readEveryCollectionPage`, one collection read with a single 1,000-page ceiling that fails when the server repeats a cursor, and the workforce panels, the DevTool Inventory tab, the Shift Manager and the workforce roster read now use it, so a repeated cursor ends a read with an error instead of 1,000 wasted page reads, a partial list shown as whole, or a read that never stops (FIX-1674).
- dd2563b: A conversation board now shows a browser the question a task waits on (`Task.holds`). Shift Manager's shift summary lists tasks held on a question for the user under Needs you, and its DevTeam chief of staff answers from what a finished task found (FIX-1972).
- eb831f8: A schedule in the user's schedule collection files an ordinary task on the named worker's board each time it is due, through the roster flow's new `saveSchedule`, `deleteSchedule` and `listSchedules`, and Shift Manager lists them on a Scheduled work screen (FIX-2085).
- 1cfd80c: `defineResource` and `defineResourceCollection` take a `secret` list of state fields the engine never sends to a client or returns from the debug routes, and Workforce marks a stored MCP key's `value` secret so the debug routes no longer show it (FIX-1955).
- 3311cc2: `HIRED_ROSTER_BROWSER_PATTERN` and `HIRED_ROSTER_PRIVATE_PATTERN` are now exported from `@flow-state-dev/workforce` instead of `@flow-state-dev/core/types`, and `@flow-state-dev/core` no longer exports `HIRED_ROSTER_PRIVATE_BRAND`, `markHiredRosterPrivateCollection` or `isHiredRosterPrivateCollection` (FIX-1549).
- ef72c19: A routed task that a coordinator's own turn filed (under `judgment`, or `best-fit` when it takes a message itself) now tells the conversation when it fails: the failure lands once as the delegate's line, naming the task and its error, and wakes the coordinator's turn so it can file the work again. A routed task a routing policy filed still ends only that delegate's part of the round, with no line (FIX-2115).
- 92a8b49: The session routes now send a session as a client may see it (FIX-1588). `GET /sessions/:id`, the session listing, and the create and metadata-edit responses carry only the `state` fields the flow names in `session.client.expose` or declares readonly (empty when there are none), and no longer include the record's `journal` or stored `resources`. Server-side code that needs the whole record reads the session store.
- 3d30b70: A split task whose failed piece is filed again, in the turn that failure woke, now completes once the retry does, and fails naming the retry only if the retry fails for good too (FIX-1802).
- eb66ddd: A worker on a task can split it into pieces for any worker on the user's roster that takes tasks, not only its own delegates; an unassigned piece still goes to its only delegate, and the chain limits still apply. A split task now completes with `{ answer, pieces }`: the answer of the turn the last piece's ending woke, with the pieces' outputs under it. It settles only once every piece has ended and its ending has been heard. When it settles with no such turn (a settle replayed after a restart), the output is `{ pieces }` alone, as before. On a task turn, a worker files its pieces and ends the turn: each piece's ending wakes the task (FIX-1997).
- 3f92a61: The turn a steer starts while a task waits on work it filed now shows the steer in the task's session as a line from its sender, so the turn that answers after that work ends reads it too (FIX-2113).
- e11764a: `ctx.suspend()` takes an optional `title`, a short heading for the ask, carried onto the suspension record and the `suspension` item; `message` is then the body under it. The Error Reporter's preview now sends a short title with its count and questions as a markdown body (FIX-2030).
- 2e8f640: A handed-off task now names the run working it: its row carries `run: { sessionId, requestId, attempt }`, written by the run before its worker starts and published as a `run_linked` task change (FIX-1668). `TaskCollectionRef` gains a required `linkRun` verb, so a hand-written collection must implement it.
- 9af8ce5: A dispatched task records what its runs spent on its row (`spend`), every attempt counted, rising while a run works: the board writes it every 2 s and as the request ends, through the new `recordSpend` verb on `TaskCollectionRef`. `listTasks` from `taskToolActions` returns it folded (`taskSpendView`: harness, model, input and output tokens, `null` until reported). Harness runs report spend as they go, keyed by a `runId` with the model the run named, each report replacing the run's last; `readRequestSpend(ctx)` reads a running request's spend so far, and `requestSpendSources` moves from Workforce into core (FIX-2288).
- 912ae98: A durable task board's task tools can now run as flow actions (`taskToolActions(board)`), and the DevTool's Tasks tab opens a task's full record and runs those actions from the row, showing a refusal as a refusal (FIX-1629).
- 7a1932d: A worker filing tasks from a workstream or a project's conversation is told that conversation's project in its task tools' context, and to leave `project` out of a task's `input`, so it no longer guesses one (FIX-1970).
- b36a8a5: A hand-built worker manifest with `tools: undefined` is now treated as having no `tools:` line everywhere (FIX-1459). Before, every turn already granted it its picked presets' tools, but the startup check read it as a written line and skipped the clash refusal, so a preset tool-name clash surfaced mid-turn instead of at hire.
- 78178a9: The project workspace now reads the bare user id, not the user record's storage key, so a person is recognized as a project member (FIX-1790).
- 49d2aca: A stop that waits for a user holds its task and ends exactly once (FIX-2129).

  - **`ctx.suspendForUser({ kind, prompt, deadline? })`** (`core`): stop the request for an `approval`, a `review` or an `input`. It returns the answer, or `{ cancelled: true }` when the task was cancelled while it waited. At its deadline an approval reads as a no (`deadline: true`) and a review or an input throws `SuspensionTimeoutError`, which the block may catch. With no `deadline`, the host's `userDeadlineMs` applies, else none: the stop waits until it is answered, stopped or cancelled. The model's tool is `suspendForUser`; the task's open stop is listed on `Task.holds`.
  - **The answer route** (`engine`): `POST /api/flows/:flowKind/requests/:requestId/answer` answers a user's stop in any run, a task board's included, after the resume path's ownership checks; a request handle's `answer` (`client`) calls it. Who answered is the signed-in caller.
  - **`userDeadlineMs`** (`createFlowState`, `engine`): the host's deadline for a user's stop, unset by default.
  - **Cancel one stop:** `RequestHost.resumeWait({ suspension: { requestId, suspensionId }, outcome: { cancelled: true } })`.
  - `contracts` exports `isUserSuspension` and `suspendForUserKindOf`, and `SuspensionStatus` gains `"cancelled"`.

  A raw `ctx.suspend` with `user_approval` or `user_input` now gets the same mark, cancel and stop as `suspendForUser`. A raw `user_input` stop past its `timeoutMs` now resumes its block with `SuspensionTimeoutError` instead of staying parked, and a cancelled one throws `SuspensionRejectedError` with `cancelled: true`. A filing by a cancelled task is refused (`TaskFilingRefusedError`, rule `parent_cancelled`). Shift Manager answers every ask through the answer route.

- 96ff077: A turn waiting on another worker's task says **wait** (FIX-1876). `@flow-state-dev/core` exports `WAIT_GATE_REASON`, `isWaitGate`, `WaitGateBinding`, `WaitOutcome`, `WaitEndingErrorCode`, `parkOnWait`, `ParkOnWaitInput`, `parseWaitOutcome`, `recordedWaitOutcome`, `RequestHost.resumeWait`, `RequestHost.hasWaitSweeper`, `ResumeWaitInput` and `ResumeWaitResult`. `@flow-state-dev/orchestration` exports `waitGateId`; a row's wait slot is `Task.wait`, and `listTasks` marks a waited-on row `waitedOn: true`. `@flow-state-dev/engine`: the request host's `waitResume` and `waitSweeper` (`RuntimeConfig.requestHost`).
- 2ce8d58: `setWorkProject(worker, project, { sessionId })` now refuses a session that runs a worker other than `worker`, storing nothing (FIX-2161). A follow-up of a task filed before tasks recorded their project, and such a task still waiting on the board, now stay in the project the task was filed in after the conversation's project is set or changed.
- 721a811: A task-board worker can now read its own claim (FIX-1047). `currentWorkerClaim(ctx)` returns the ticket inside a worker the board runs inline and inside a worker reached through a task entry, and `undefined` outside one. A worker's task-tool writes are limited to the task it holds, so a write naming a different task is refused. The observation ledger and the tool cache's `sourceTask` now record the worker's task.

  `currentWorkerClaim` takes the block context. A claim reads back only in the request that took it: a request the worker starts or resumes in the same process (a message, a dispatch, a resumed turn) gets `undefined`. Code that called `currentWorkerClaim()` with no argument must pass its `ctx`.

  `taskLedgers` takes `taskTurn: false` for an entry whose run answers the user rather than the task's filer. Such a run keeps its claim but is not a task turn: it can wait on work it dispatches.

- f90171c: `workerTaskEntry` is exported, so a worker flow you write can take the tasks a coordinator files for its workers. A delegate whose flow's `work` entry takes tasks only from another board is now reported by `listDelegates` as taking `nothing`, and a task filed for it is refused instead of waiting forever (FIX-1842).
- 1f2650b: Add a `@flow-state-dev/workforce/browser` subpath that exports the roster keys, session helpers and message names (`SEND_MESSAGE_TOOL`, `MESSAGE_RECEIVED_ENTRY`, `RECEIVED_MESSAGE_COMPONENT`) without reaching any Node built-in, so client components can import them where the server-only package root would fail to compile (FIX-1605).
- d67de66: A coordinator's `listDelegates` (the action and its turn's tool) now gives each delegate `description`, its worker's own description, and `takes`: `posts`, `tasks`, `both`, or `nothing` when it has been fired or its flow takes neither, read from the flow it runs on. A delegate that takes nothing, or a worker with no description, has a `description` of `null`. The type of `takes` is exported as `DelegateTakes`. A `handOff` refused for a delegate that can't take the post now ends by naming the delegates in the conversation that can, as in `Delegates here that take posts: eng.em.`, or `No delegate here takes posts.` A `hire`, `edit` or turn refused for a skill the installation doesn't register now names the skills it does, as in `Skills it registers: "cite", "summarize".`, or says `It registers no skills.` (FIX-1826).
- f94ba22: A worker session's read now shows `workProjectId`, the project `setWorkProject` put the conversation in, so a screen can name it. It stays server-owned: a client still can't write it. (FIX-2278, found while wiring FIX-2153)
- 848020a: A `defineFlow(...)` worker flow passed in `workerFlows` now typechecks in an app compiled with `strict: true`; it was refused with TS2322 before. The routing record of a best-fit post that nobody took, after the coordinator's own turn failed too, now carries `fit` with why best fit missed (FIX-1909, FIX-1912).
- c2168ec: `defineWorkstreamBlocks` takes an optional `leadFit: { model }` and returns `openWorkstreamTool`: a worker's open first checks, with one model call, that the lead's description says it does the work, and is refused `lead-doesnt-fit` when it doesn't. A user's own `openWorkstream` is never checked (FIX-1920).
- e602014: A task filed from a workstream or a project's conversation now names that conversation's project in `input.project`, whatever project the filer named (FIX-1969). Before, a lead that guessed a wrong project id got every coding run refused `other-project`.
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
- Updated dependencies [585b75b]
- Updated dependencies [06ea781]
- Updated dependencies [2ffc03c]
- Updated dependencies [646f8d2]
- Updated dependencies [16a8dab]
- Updated dependencies [49852d9]
- Updated dependencies [698e06b]
- Updated dependencies [456fe85]
- Updated dependencies [62133c4]
- Updated dependencies [f282bcb]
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
- Updated dependencies [60d1bf4]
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
- Updated dependencies [7725f5c]
- Updated dependencies [2348dbd]
- Updated dependencies [3cbab3a]
- Updated dependencies [3cbab3a]
- Updated dependencies [d5f5bba]
- Updated dependencies [849f6ec]
- Updated dependencies [028af6f]
- Updated dependencies [a965a50]
- Updated dependencies [eb831f8]
- Updated dependencies [859f621]
- Updated dependencies [f6461ea]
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
- Updated dependencies [6a3ecf5]
- Updated dependencies [dd2563b]
- Updated dependencies [839e915]
- Updated dependencies [f5b5457]
- Updated dependencies [02ee032]
- Updated dependencies [16bb676]
- Updated dependencies [16bb676]
- Updated dependencies [c4150e7]
- Updated dependencies [65ddb90]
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
- Updated dependencies [b7c523b]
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
- Updated dependencies [e8380b0]
- Updated dependencies [69ba29c]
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
  - @flow-state-dev/client@0.3.0
  - @flow-state-dev/workspace@0.2.0
  - @flow-state-dev/tools@0.2.0
  - @flow-state-dev/scheduled@0.3.0

## 0.3.0

### Minor Changes

- 0f812c9: Skills, seats and channels now answer the agent discovery door and a seat narrows what it sees with its worker file's `discover:` key (FIX-817) — **breaking:** `createWorkforceCapability` no longer accepts `agents` (pass `roster` and `inventory`) or `catalog` (pass it to `defineAgentWorkerFlow({ catalog })` instead), each now a type error naming its replacement.
- 8faf08e: A `CHANNEL.md` can declare `boards:`, durable task ledgers the channel holds, with `fileTask` and `readBoard` actions on the channel and a `channelBoard()` helper for the worker that drains them (FIX-1385).
- 17e9748: Workers can call custom tools written as files. A `blocks/` folder registers a block name for the workers that can see it — the app's own folder for everyone, a team's for that team, a worker's own for that one seat — and a worker's `tools:` resolves a name nearest first. Registering does not grant use: the worker still names the block. `fsdev gen` exports the per-seat map as `seatBlocks`, which `hireWorkforce` now takes.

  Migration: a worker kind that hand-declares the admission contract instead of composing `workerConfigSchema()` must add the new `seatTools` key, or it refuses its roster at startup naming that key (FIX-1416).

- 3e43c96: A flow can now be registered and unregistered after the runtime is built — `FlowState.register(flow)` admits one instance and `FlowState.unregister(id)` releases one address, both running exactly the checks construction runs, and a flow registered this way is served from the next request onward without cancelling one already running (FIX-1475).

  A workforce hired at runtime now survives a restart: `defineHiredRosterCollection()` declares the org-scoped roster at `workforce/roster/*`, `reloadHiredSeats({ stores, orgIds, kinds })` reads a whole one back at boot as `{ seats, problems }` for the caller to register a seat at a time, and `seatAddress(orgId, seatId)` is the address a hired seat answers on (FIX-1475).

  Migration: `meta.flowKeys` now reads the registry rather than the construction options, so it lists the instance ids actually being served. An app whose `flows` record keys differ from its instance ids will read different values there than before.

- 1a3a009: A workforce root spelled with a `..` that steps back through an earlier segment — `/srv/app/current/../workforce`, where `current` is a release symlink — is now refused wherever a reader opens a root; pass the path it resolves to instead (FIX-1375).
- 8291951: `splitResourceModules` turns the generated `resourceModules` map into the two things a flow already takes (FIX-1388).

  ```ts
  const { capabilities, resources } = splitResourceModules(resourceModules);

  const agent = defineAgentWorkerFlow({ uses: capabilities /* ... */ });
  const flowResources = { ...resourcesFromDocs(documents), ...resources };
  ```

  A capability goes to the worker kind's `uses`, where the resources it declares for itself reach the flow; a plain resource or collection merges into the one resource map, under its own ref. Nothing is installed for you — spread both at your own call site. An entry that can be neither is refused, naming its ref.

- b48158a: Organization identity is now required on every request (FIX-1442).

  A session, request, dispatched child and scheduled job each carry an
  organization, and the server checks it on reads and execution alongside the
  user. It comes from a configured `resolvePrincipal`, or — when an app
  configures no resolver — from the new reserved `DEFAULT_ORG_ID` exported by
  `@flow-state-dev/core`. A caller-supplied `orgId` is never authoritative.

  **What you need to change**

  - A resolver must return a verified `orgId`. Returning none, a blank one, or
    `DEFAULT_ORG_ID` is refused with 401. A machine transport may return
    `{ orgId }` alone and let `defaultUserId` name its system user.
  - Direct `runAction` calls must pass `orgId` — your verified organization, or
    `DEFAULT_ORG_ID` for single-organization development.
  - `authentication.requireOrg` and a block's `requireOrg` are removed.
    Organization is unconditional, so the declaration had nothing left to say;
    a config that still carries either is rejected at definition time rather
    than ignored.
  - Client and React session APIs no longer take an `orgId` — the server owns
    it. `SessionDetail.orgId` is now required on the way back.
  - `openChannels` no longer takes an `orgId`; the server binds the channel.
  - A queued BullMQ job that carries no organization now fails terminally
    instead of being retried: a worker runs below principal resolution, so no
    later attempt could supply one. Subscribers receive an error terminal rather
    than waiting for a job that never completes.

  **The schedule index stores the organization.** `schedule_index` gains a
  nullable `org_id` column in both the SQLite and PostgreSQL adapters, so the
  organization a schedule fires into survives a round trip through the database.
  The column is added for you on the next schema init — there is no manual DDL
  step. Existing rows read back with no organization and are quarantined rather
  than dispatched, so a schedule written before this upgrade does not fire until
  it is attributed; rewriting it stamps the organization of the execution that
  writes it.

  **Upgrading a store with existing data.** Records written before this carry no
  organization. They are preserved and refused (`409 migration-required`) rather
  than guessed at, and listings and scheduler scans skip them. Attribute them
  offline first — the procedure, including dynamic schedules, index rebuild and
  the reserved-id collision check, is in the persistence guide under "Which
  organization a record belongs to".

- f7e98d9: A worker file can now name which of its kind's capabilities that seat wants, and which of their presets (FIX-1388).

  ```md
  ---
  description: Fields questions about how the desk is running this week.
  capabilities:
    research: [briefing]
  ---
  ```

  Read by the built-in `agent` kind. Selecting **adds** to what the kind installed; a seat that names nothing carries every installed capability's own defaults, exactly as before. The whole selection is validated when the roster is hired, so a typo is a refusal at boot rather than a failed turn — including a capability the kind does not carry, a preset the capability does not declare, a preset the app turned off at install, a preset on a capability with open config, and a preset whose surface has to exist before a request runs.

  `SeatCapabilitySelection` is exported as the parsed shape of that key.

- 8bfb08c: `fsdev gen` now finds the TypeScript in a workforce tree's `resources/` folders and exports it as a fourth map, `resourceModules` (FIX-1388).

  **Your committed `workforce.gen.ts` goes stale on upgrade**, whether or not your tree has any `resources/` modules: the file gains the fourth map and a line of its header. `fsdev gen --check` stays red until you run `fsdev gen` and commit the result.

  `renderWorkforceCode` takes the discovered modules as a second argument.

- c315362: A workforce tree can declare read-only documents in `references/` beside the writable ones in `resources/`. A reference's body is served from its file on every execution context rather than from a stored row, so editing the file is the edit; `writable`, `llmWritable`, `render` and `flowIsolation` are derived by the folder and refused in frontmatter. A seat reaches the references at or above its place in the tree — the org's, its own team's and its own folder's — with no install-side filter, narrowed further by a `references:` list in its `WORKER.md`. Installing references on a kind without also passing them to `hireWorkforce` as `references` is refused at hire, naming the option: the wall is derived against that catalog, so omitting it would leave every seat reaching every team's references with nothing to say so. `resources/` behaviour is unchanged. `clearShadowedReferences({ references, orgId, content, installedOn })` migrates a tree where a document was written before it moved — `installedOn` names the flow so the stored content is addressed where it actually lives rather than guessed at (FIX-1467).
- 68d836a: A `WORKER.md` can declare `resources:`, the documents that seat may touch — naming one grants read, `rw` grants write — and the app supplies its documents through a new `documents` option on `hireWorkforce` (FIX-1381).

  Migration: `resources` is now read by the hire step rather than passed on as a setting, so a worker kind that declared a `resources` setting of its own must rename that setting before upgrading — it no longer receives an authored value. A seat that declares no `resources:` key keeps the reach it has today.

- caffe1c: A team can say once what all its seats are told: an optional `TEAM.md` at `teams/<teamId>/` carries the team's `description` and, in its body, the instructions every seat on that team is given (FIX-1377).

  Two things a consumer can trip over:

  - **`readWorkforce`'s result grows two fields**, `teams` and `teamErrors`. Treat a non-empty `teamErrors` as fatal alongside `errors` and `skillErrors` — a team file that failed is a whole team's seats running without instructions someone wrote for them.
  - **A hired seat's settings bag can now carry `teamInstructions`.** Every kind that composes `workerConfigSchema()` already declared the key, so nothing new refuses; but a kind that reads its config exhaustively will see a key it did not see before, for seats whose team wrote a `TEAM.md`. It is absent — never empty — for every other seat, so a tree with no `TEAM.md` anywhere behaves exactly as it did.

  A seat's own instructions and its team's stay two separate settings and are never merged. On the built-in `agent` kind both go into the prompt, the team's first and the seat's own last. That order is fixed, and it is a position rather than a ranking: nothing in the prompt path resolves a contradiction between the two.

### Patch Changes

- 68fb69c: `openChannels` accepts an `orgId`, so a channel's session is opened under the org its documents are scoped to (FIX-1412).
- 0508765: `readDeclaredRoster(root)` on `@flow-state-dev/workforce/loader` reads a whole workforce tree in one call — workers, teams, documents and channels — and returns one flattened `problems` list, each entry tagged with the layer that reported it. Problems are collected rather than thrown, so the caller decides what is fatal. It throws on the `root` and nothing else: a path that cannot be read, a path that is a symlink, or one spelled with an interior `..` that steps back through an earlier segment (FIX-1405).
- 4cd4f13: `openInventory` fills the live workforce inventory at boot: one row per hired seat, and one per open channel written by that channel itself from its own session state. `channelInstances({ inventory: true })` builds the built-in channel kind carrying the writer, and `inventoryWriterActions(kind)` puts the same two actions on a hand-rolled channel kind (FIX-1405).
- d49f255: `defineSeatInventoryCollection()`, `defineChannelInventoryCollection()` and `defineMembershipIndexCollection()` declare the org-scoped resource collections for the live workforce inventory, addressed with `membershipKey` and `membershipPrefix` (FIX-1405).
- 0056b97: The hired roster and a channel board's ledger can now be read by a browser, so a UI can draw them without an action in between. Both are organization-scoped, so a read returns only the reading session's own organization's rows. Each publishes an explicit allowlist rather than the stored row: a roster row crosses as its seat id, flow kind and instructions, withholding the settings bag, and a board row crosses as `CHANNEL_BOARD_CLIENT_FIELDS`, withholding the claim, lease, retry ledger, write log and the task's own payloads (FIX-1477).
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

## 0.2.1

### Patch Changes

- b56e7d1: Every package can be imported again: 0.1.1 shipped JavaScript whose relative imports were missing the file extensions Node's ESM resolver requires, so importing any 0.1.1 package failed with `ERR_MODULE_NOT_FOUND` (FIX-1431).
- Updated dependencies [b56e7d1]
  - @flow-state-dev/core@0.1.2
  - @flow-state-dev/orchestration@0.2.1

## 0.2.0

### Minor Changes

- 3c15e14: Rename the channel kind factory from `createChannelFlow` to `defineChannelFlow` (FIX-1386).
- 33c8d10: New `hireWorkforce`: turn worker records into one configured flow copy each, with a worker's instructions handed to its flow as an `instructions` setting (FIX-1325).
- 23bc757: Each worker on a roster now holds its own skills, seeded from its own org, team and worker folders instead of one shared bucket — a catalog already seeded under the shared key is re-seeded under the worker's own and its old rows are left behind (FIX-1362).
- 2f74e07: Removed the Agent factory — `defineAgent`, `createAgentRegistry`, `materializeAgent`, `agentBlock`, `AgentCapabilityError` and `AGENT_CAPABILITY_UNRESOLVED` are no longer exported, so declare a worker as a `WORKER.md` record and hire it with `hireWorkforce`, and supply your own `agentRegistry`/`materializeAgent` to `createSkillsLibrary` for any skill that staffs a seat with `agent-ref` (FIX-1344).
- 70f787e: Hiring now hands every worker seat the same settings — its instructions and the skills its folders declared, plus a reserved `teamInstructions` key nothing populates yet — so a custom worker kind must accept them by composing the new `workerConfigSchema()` into its `configSchema`, or it refuses the whole roster at startup (FIX-1367).
- f9a3626: Ship a built-in worker kind, so a worker file that names no `flow:` hires instead of being refused (FIX-1363).

  `defineAgentWorkerFlow()` called with no arguments is that built-in; the same call with a tool catalog, skills or a default model builds the flow you register under `agent` to replace it for every seat. Its settings are `instructions`, `model`, `tools` and a switch for up-front skill matching (off by default). Tool names are resolved against the catalog your app supplies and refused at the hire, by name, when it carries no such key.

  Two behaviour changes on `hireWorkforce`: `kinds` is now optional, and a record with no `flow:` resolves to the built-in rather than refusing. A `flow:` that is present but empty or whitespace-only still refuses — only an absent key means the default — and every other refusal stands unchanged, with the unknown-kind message now listing `agent` among the kinds available.

- af6d6b9: A name anywhere in a workforce tree — team, worker, channel, document, kind or block — may no longer be one Windows reserves for a device (`con`, `prn`, `aux`, `nul`, `com1`–`com9`, `lpt1`–`lpt9`), since a tree holding one cannot be checked out on Windows whatever the extension (FIX-1357).
- d46fb72: The `./loader` subpath publishes the walk every workforce-tree reader shares — `openRoot`, `walkTeams`, `classify`, `openStructuralDirectory`, `refusedSymlink`, `unreadable` and `IGNORED_ENTRIES` — so a new convention calls the walk instead of copying it (FIX-1389).

  Two changes existing code can trip over:

  - **A symlinked workforce root is now refused by every reader.** `readWorkforceDirectory` and `readSeatSkills` followed the link and loaded the tree behind it; they now throw `Symlinked workforce directory "<root>" — refused for safety`, which `readChannelsDirectory` and `readResourcesDirectory` already did and all four readers' docs already promised. The refusal holds with a trailing separator or without, and in the published `classify` and `openStructuralDirectory` primitives as much as in the four readers. It does not reach a root named through a `.` segment, and nothing above the root is checked, so a path that passes through a symlink on its way in still reads. If you point a root at a symlink deliberately, pass the path it resolves to instead.
  - **Every `readWorkforceDirectory` failure now carries a `kind`.** `ReadWorkforceDirectoryResult["errors"]` entries gain a required tag — `unreadable-slot`, `worker-load-failed` or `refused-declaration` — matching the other three readers, so a caller can tell the conditions apart without matching on `error.message`. Reading `errors` is unaffected; constructing the type (a mock, a fixture) now needs the tag.

### Patch Changes

- cee0c62: `defineAgentWorkerFlow` accepts three new optional options — `uses` for capabilities every worker carries, `afterAnswer` for a block that runs after the answer, and `isolateUserState` to give each worker its own storage — so an app can compose memory or any other capability into the built-in worker kind (FIX-1364).
- 8270f00: Add channels: a built-in `channel` flow kind, plus `channelInstances` and `openChannels` to register it and open one named session per channel record (FIX-1311).
- efd4981: Channels can be declared in files: `readChannelsDirectory(root)` on the `@flow-state-dev/workforce/loader` subpath reads each `teams/<id>/channels/<name>/CHANNEL.md` into a `ChannelManifest` that `channelInstances` and `openChannels` already take, collecting per-path failures instead of throwing (FIX-1352).
- d195a90: When `readWorkforceDirectory` reports a worker folder that holds no `WORKER.md`, the error names the route for a worker whose behavior differs: define the flow in your app, pass it to `hireWorkforce` in `kinds`, and name it in that worker's `flow:` (FIX-1342).
- 2b728c2: Custom flow kinds and blocks now register from the file tree: `fsdev gen` walks `workforce/flows/workers/`, `workforce/flows/channels/` and `workforce/blocks/` and writes a committed module exporting the `kinds`, `channelKinds` and `blocks` maps that `hireWorkforce`, `channelInstances` and a task board already take, so adding one no longer needs a startup line (FIX-1357).
- bbecd2d: Read a worker's own `resources/` folder as a third document root (FIX-1368).

  `readResourcesDirectory` now walks `workers/<name>/resources/` under both `org/` and every team,
  alongside the org and team roots it already read. A document there is addressed by the folders above
  it — `teams/<teamId>/workers/<worker>/<name>`, or `workers/<worker>/<name>` for an organization-level
  worker — so two seats can each have a `runbook` without their authors agreeing on a name.

  The org and team roots are unchanged: same documents, same order, same errors. A worker folder's
  documents load whether or not the folder holds a `WORKER.md`, and a `workers/` level or worker folder
  that is symlinked or unreadable is reported under its own path with the existing `unreadable-slot`
  kind. No new error kind.

  A worker's folder is a namespace, not a visibility boundary. To give one seat a document of its own,
  put `flowIsolation: true` in that document's frontmatter: each seat then gets its own rows, and a
  sibling seat asking for the same document reads its own empty copy.

- 119936d: New `@flow-state-dev/workforce/loader` subpath: `readWorkforceDirectory(root)` scans `teams/<id>/workers/<name>/` and returns one neutral manifest per worker, so a workforce can be declared in files instead of wired by hand (FIX-1335). `orchestration` gains `splitFrontmatter` and `parseFrontmatterYaml`, the frontmatter dialect `SKILL.md` and `WORKER.md` share; parsed frontmatter records now have no prototype, so a `__proto__:` key in a hand-written file is carried as an ordinary key instead of silently replacing the record's prototype.
- 7986a48: Documents can be declared in files: `readResourcesDirectory(root)` on the `@flow-state-dev/workforce/loader` subpath reads `org/resources/<name>.md` and `teams/<id>/resources/<name>.md` into one record each, and `resourcesFromDocs(documents)` turns those records into the resource map you spread into `defineFlow({ resources })` (FIX-1354). A resource is a file rather than a folder, and where the file sits decides the document's scope and ref — so `scope`, `ref`, `stateSchema`, `default`, the content sources and a lazy `prefetchMode` are refused by name in frontmatter rather than quietly ignored.
- 8a1173a: New `readSeatSkills(root, { team, worker })` on `@flow-state-dev/workforce/loader`: reads the skills one seat can see — the org's, its own team's, and any sitting beside the worker, which are included without being listed — and returns the same `InitialSkill[]` `initialSkills` takes. A name reaching one seat from more than one of those levels is refused, and its error entry carries every colliding path in `paths`; two teams may each carry the same name. Anything that should have reached the seat and did not lands in `errors`, each entry tagged with a `kind` naming which condition it is, so a caller can tolerate one class and refuse another without reading the message text (FIX-1356).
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

- b3e6e22: Initial release (FIX-1187).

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
