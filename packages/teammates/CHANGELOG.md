# @flow-state-dev/teammates

## 0.1.0

### Minor Changes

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

- a824cf6: `@flow-state-dev/app/react` adds `PluginManager`, a Plugins screen over the list `useAppSettings` reads, and `PluginApproval`, the one view a batch of plugin changes is approved in; Teammates' Settings screen shows it (FIX-3227).

  - **`<PluginManager settings={useAppSettings()} onRestart={…} />`** lists each plugin with Turn off, Remove and Export (enabled) or Turn on and Remove (not enabled); a plugin in an untrusted folder is listed with nothing offered, and an untrusted folder offers no install. A pack file is staged and previewed; a git address field appears only where the settings view's `canStageGit` holds. Nothing changes on a click: each change joins a batch shown in `PluginApproval` (each tree's hash, what it replaces, its source and every file it adds), and approving makes the changes, at most one Apply by the previewed hash, then calls `onRestart` once. Without `onRestart`, the screen says the next restart applies the batch.
  - `useAppSettings()` now answers `canStageGit` and `folderTrusted`, and the settings view answers `folderTrusted`. A plugin change (Apply, on, off, remove) now counts as waiting for a restart in the settings view's `changed`, so an app's restart wait sees it.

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

- 430632d: Plugins can be installed, exported and turned off, on or away from an app's own page, behind a secret made at each start (FIX-3227).

  - **The start secret.** `start` makes a random secret each time it runs, writes it to `.flow-state/data/<app>/start-secret` (readable by your account only), opens the page with it in the address (`?fsd-start-secret=…`, also printed on the `App:` line), and hands it to each server it starts. A launcher on `FSDEV_LAUNCHER=ipc` gets it as `startSecret` on every `ready` event. On the page, `withStartSecret` (from `@flow-state-dev/app/react`) wraps the client's fetch: it keeps the secret for the tab's session, takes it off the address bar, and sends it as `x-fsd-start-secret` on the admin flows' requests.
  - **A guarded admin flow.** `restart` moves from `app-admin` to a new flow, `app-admin-guarded` (`APP_ADMIN_GUARDED_FLOW`), beside `stagePlugin`, `previewPlugin`, `applyPlugin`, `turnPluginOn`, `turnPluginOff` and `removePlugin`. Each needs the folder's operator and the start secret. On a host that runs the framework's development-default resolver (no `resolvePrincipal`), every one of them is refused; its settings views and saves work as before. `appAdmin(...)` and `opened.admin(...)` now answer `flows` (both flows) in place of `flow`: pass `...admin.flows` to `createFlowState`.
  - **Stage, preview, Apply.** A pack's bytes are posted to `APP_PLUGIN_UPLOAD_PATH` (read up to the 20 MB plugin limit, then refused with nothing kept), or, only where the server is your own machine (loopback, one person, no `<APP>_TRUST_PROXY`), a git address is staged with `stagePlugin`. Nothing is installed or enabled until `applyPlugin` names the hash `previewPlugin` showed; a tree changed since is refused. A change applies on the restart you approve.
  - **Export.** `APP_PLUGIN_EXPORT_PATH` answers an enabled plugin's tree as a `.fsd-plugin`, unbuilt, so added in another folder it enables the same hash.
  - `add` from git now caps a clone at the plugin limit while it downloads and sizes its files before writing them. An enable records where its tree came from (`source` on `PluginEnable`); `disablePlugin` drops one.
  - Teammates opens its page with the start secret and sends it on every admin request, so _Restart now_ keeps working; a Teammates page opened without it (an old bookmark) is refused a restart until it is reopened from `teammates start` or the desktop app.

- 730f6bb: `PluginManager` takes `openPreview`: on mount it previews the tree another window staged and offers it as the batch's install, behind the same one Approve. Teammates opens its Settings screen that way at `?screen=settings&plugins=preview`, and takes `plugins=preview` off the address once read (FIX-3227).
- 636b4e0: **Code with**, and its warning that the picked coder can't run here, shows only in the conversation of a teammate that can start coding tasks (one whose delegates include the coder). Researcher, Writer and hired teammates no longer show it. A pick a conversation already holds is kept (FIX-3294).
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
- Updated dependencies [a8362be]
- Updated dependencies [f9ad82a]
- Updated dependencies [d9c3ded]
- Updated dependencies [ffe148d]
- Updated dependencies [858493a]
- Updated dependencies [9576300]
- Updated dependencies [706801a]
- Updated dependencies [f2a5353]
- Updated dependencies [28ba4b3]
- Updated dependencies [a824cf6]
- Updated dependencies [1c8d8c7]
- Updated dependencies [92085d2]
- Updated dependencies [b4dd8ff]
- Updated dependencies [8df268c]
- Updated dependencies [1e37284]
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
- Updated dependencies [ae65366]
- Updated dependencies [3552710]
- Updated dependencies [ae65366]
- Updated dependencies [fde45a5]
- Updated dependencies [06edd17]
- Updated dependencies [bc0c1a9]
- Updated dependencies [e5237cf]
- Updated dependencies
- Updated dependencies [e5237cf]
- Updated dependencies [b184af8]
- Updated dependencies [bf9e441]
- Updated dependencies [c1d353a]
- Updated dependencies [187964b]
- Updated dependencies [a9a7178]
- Updated dependencies [0fb8882]
- Updated dependencies [ea53c2e]
- Updated dependencies
- Updated dependencies [430632d]
- Updated dependencies [730f6bb]
- Updated dependencies [0f58984]
- Updated dependencies [5818e2e]
- Updated dependencies [3288692]
- Updated dependencies [08e5a3f]
- Updated dependencies [323aac7]
- Updated dependencies [a382ce4]
- Updated dependencies [912da55]
- Updated dependencies [f2f4217]
- Updated dependencies [c9064a2]
- Updated dependencies [71ca438]
- Updated dependencies [7b69b87]
- Updated dependencies [238cc5c]
- Updated dependencies [b63162a]
- Updated dependencies [1b4463e]
- Updated dependencies [32cb32c]
- Updated dependencies [5083980]
- Updated dependencies [e3bfe8e]
- Updated dependencies [e0e1f98]
- Updated dependencies [e332eaa]
- Updated dependencies [0fbd956]
- Updated dependencies [08247ca]
- Updated dependencies [187964b]
- Updated dependencies [b513c6a]
- Updated dependencies [08247ca]
- Updated dependencies [6488ec2]
  - @flow-state-dev/core@0.8.0
  - @flow-state-dev/app@0.1.0
  - @flow-state-dev/engine@0.8.0
  - @flow-state-dev/workforce@2.1.0
  - @flow-state-dev/store-sqlite@0.6.1
  - @flow-state-dev/harness-manager@0.8.0
  - @flow-state-dev/tools@0.5.0
  - @flow-state-dev/workspace@0.7.0
  - @flow-state-dev/memory@0.4.0
  - @flow-state-dev/claude-code@0.6.0
  - @flow-state-dev/codex@0.5.0
  - @flow-state-dev/cursor@0.5.0
  - @flow-state-dev/node@0.5.0
  - @flow-state-dev/client@0.7.1
