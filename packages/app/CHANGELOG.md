# @flow-state-dev/app

## 0.2.0

### Minor Changes

- a6bf6fe: A plugin Workstation can't start with is turned off, and everything else starts. Before, one such plugin, built against an older FSD for instance, stopped the app. Its files, settings and data are kept. The page says which plugins were turned off, and the Plugins screen says why, with **Review and turn on** to try again; installing an updated version turns it on too. A start that fails on anything else still fails, and turns nothing off. FIX-3515

  `startPlugins(from, start)` (`@flow-state-dev/app/host`) gives any app on the app kit the same: wrap the start hook's build in it, and make each plugin's kit through the `instance` it hands over.

- 70d36d9: A model turned on or added under **Enabled models** in Settings can be given to a teammate at once, with no restart (FIX-3440). A restart is still asked for when the same save changes anything else, when the settings file is edited by hand, or when the page wasn't opened from the address Workstation printed at start.

  - `appAdmin` and `opened.admin` take `live: { settings, apply }`: the app's own settings that apply as soon as they are saved through the guarded admin flow (`app-admin-guarded`, action `saveSettings`), which needs the start secret as a restart does. `apply` gets the merged settings after a save that changed only those. A save through `app-admin` still waits for a restart.
  - The workforce kit's `hire.models`, and `openWorkstation`'s `models`, take a function as well as a list, asked each time.

- 864e0c3: A plugin can name the keys it needs. Under `flowState` in its `package.json`, `keys` lists each one as `{ "name": "NOTES_API_KEY", "title": "Notes", "sentTo": "https://api.notes.example" }`. The install view and `add` say which keys a plugin asks for and where it says it sends them, before anything is turned on. Once it is on, its page under Plugins and the Settings screen both have a place to add, replace and remove the key. The key is kept in the folder's `.flow-state/.env` with the app's other keys, never in `settings.json`, and the plugin reads it from `process.env` after a restart. A name must be in capitals and end in `_KEY`, `_TOKEN` or `_SECRET`, and can't be one the host uses for itself, such as `CRON_SECRET`. The variable is always shown; the title is shown beside it, as what the plugin calls the key. (FIX-3266)
- 9a1b278: Plugins can read named files from the folder they are added to (FIX-3174). A new `plugin.json` field, `workingRoot`, maps plugin paths to paths in that folder, for example `{ "workforce/org/skills/": ".agents/skills/" }`. Only `.agents/skills/`, `.claude/skills/` (or paths under them) and `AGENTS.md` may be named; any other path refuses the whole plugin, naming the path, at `add` and at start. The named files are hashed with the plugin's own files under its one enable, so a changed file turns the plugin off ("its files changed since it was added") until it is added again with a yes on a terminal, or turned on from the Plugins screen. `add` with no terminal and `init --trust` never re-enable it. A link on the way is refused and never followed. Such a plugin is added to a folder's `.flow-state/` only, never the user scope. `add` and the Plugins screen show the working-root files beside the plugin's own (`PluginShown.workingRootFiles`, and `workingRootFiles` on the preview and Turn on answers). A plugin with no `workingRoot` keeps the hash it had.

  The repository's `plugins/` folder holds two such plugins, one folder each: `agents-skills` (skills from `.agents/skills/`, and `AGENTS.md` as the org reference `agents`) and `claude-skills` (skills from `.claude/skills/` only). Pack the folder, then add the archive. A plugin that hires no worker now lends to every worker in the app the org skills its `workingRoot` reads; a plugin's own skill files never lend, so a skills-only plugin you enabled before keeps reaching no one. A skill name that then reaches a worker twice fails the start, naming both copies; when two plugins lend it, the message says to turn one of them off. A reader can tell such a file by `SlotFile.workingRoot`, its path from the working root. A `references/` file read through a plugin's `workingRoot` with no frontmatter (such as `AGENTS.md`) is read under the description "The <name> reference"; a hand-written `references/` or `resources/` file still needs its own.

  `@flow-state-dev/engine/folder` exports `readPluginTree` (the gate's read and enable hash, shared by `add` and the restart put-back), `workingRootRefusal` (the allow-list) and `PluginRefused`.

- 2694471: Plugin Manager can add a plugin that already exists, from its git address, and turn an installed one on. Ask it, and it puts a card in the conversation: _Show the change_ fetches the plugin or reads its files and lists them, and _Approve and restart_ adds it or turns it on by the hash shown. Nothing is fetched or changed before you press. A git plugin is added to the current folder, and only where the Plugins screen offers a git address too: a server on your own machine that serves you alone. A `.fsd-plugin` file is still added on the Plugins screen. `@flow-state-dev/app/host` exports `admittedRemote`, which judges a plugin's git address, and `usePluginChanges().stage` now resolves with the staged plugin's source. (FIX-3471)

  Docs: `packages/workstation/README.md` (what Plugin Manager can do, and the card's two presses), `packages/app/README.md` (`admittedRemote`, what `stage` resolves with).

- 58ee232: An app that runs from a checkout can offer the plugins in that checkout and keep installed ones up to date (FIX-3551). `opened.updatePlugins(folder)` puts the new versions in before the start loads any plugin, and `opened.admin({ pluginUpdates })` lists, installs and updates them on the page (`useDiscoveredPlugins`, each listed plugin's `standing`, and `setUpdates` and an `{ offered, scope }` source on `usePluginChanges`). Workstation does both: its Plugins page gains a _Discover_ tab, and a plugin installed from there is updated at the next start after a `git pull`, unless its new version asks for a key, a library change, another plugin or the project's files, it was changed on that machine, or its automatic updates are off.

  A plugin that a start turned off is now recorded under `pluginRecords` in `trust.json`; the earlier `broken` list isn't read, so such a plugin shows as off without the reason until the next start that fails on it.

  Docs: apps/docs/docs/reference/plugins.md, packages/workstation's starter page (catalog/starters/teammates.md)

- 745d1ff: A plugin can say what kind it is, with `category` under `flowState` in its package.json: `connectors`, `productivity`, `creative`, `development` or `diagnostics` (FIX-3508). The Plugins page groups plugins by it, Connectors first, and a plugin that names none goes last under Other. Another value is refused. A plugin that names a category doesn't load on an older version, which refuses the key.
- 81abf70: With no password set, another account on your computer can no longer change the settings or keys of an app that `start` or the desktop app runs (FIX-3246). **Breaking:** if your app has its own page, give its `FlowProvider` `fetcher={withStartSecret()}` from `@flow-state-dev/app/react`, or its saves answer 401; a script sends the text of `.flow-state/data/<app>/start-secret` as the `x-fsd-start-secret` header. Open the app from the address `start` opens or prints: a page opened from an old bookmark shows the settings but can't save them.

  Docs: build/app-from-a-folder.md

- c43b22d: Install several plugins before one restart. _Install plugin_ takes more than one `.fsd-plugin` file at a time, and what you pick waits with your other plugin changes, so you can add more or take one out first. Each plugin's files, libraries and keys are shown, one _Approve and restart_ installs them all, and a file that can't be read is named while the others stay. In `@flow-state-dev/app/react`, `usePluginChanges().stagedInstall` takes the file or git address to stage, and a batch passed to `approve` can hold several of those installs. (FIX-3522)

  Docs: `packages/workstation/README.md` (installing several plugins at once), `apps/docs/docs/reference/plugins.md` (`stagedInstall(from)`).

- 55ef53d: Give a teammate a picture of its own: _Upload a picture_ under _Look_, when you hire or edit it. A plugin's teammates now show the plugin's logo (`flowState.icon`) in place of a bot face, with nothing for the plugin to add; pick a face or a picture for one of them in _Edit_, and _plugin logo_ to go back. A worker file can say `avatar: bot` to keep its bot face. A plugin whose teammates run on a flow of its own lists `avatar` in the flow's settings and `showSettings`, with `icon` and `color`, to have _Edit_ offer the look. `@flow-state-dev/app/host` exports `pluginIcons`, each enabled plugin's icon by plugin name (FIX-3485).
- Workstation can show the DevTool (FIX-3449). Turn on _Show the DevTool_ under Settings, Developer (`workstation.devtool`, or `WORKSTATION_DEVTOOL`), and restart: it has a tab of its own on the left, and `openPage("devtool", sessionId)` opens it on one session. Off by default. Its Resources and Suspensions views read everything the server holds, so they work only on a loopback server with no sign-in and no proxy.

  An app's `start` hook can read `opened.local`, true on such a server. `fsdev dev --watch` serves another `.html` page at an app's root, as built pages do. `DevToolPanel` takes `defaultTheme`, the theme it opens in until the viewer picks one, and opens with a narrower detail column where the page is too narrow for the full one.

- 1f57d63: Settings in Workstation says beside each key how many tokens you used of it in the last 30 days (FIX-3430). Each call counts to the provider and key that served it, a failed call that reported tokens included, and so do calls no teammate made: a helper's, or a plugin's. A replaced key starts a count of its own. Only the last four characters of a key are stored. Tokens used before this version are shown as not placed on a key.

  Workforce's `workerUsage` view now answers `accounts` beside `workers`: tokens per provider and key, and per harness. `readWorkerUsage` returns `{ workers, accounts }`, not the workers' list alone. With the workforce kit installed, the flows of every kit in the app count what they use; a flow you pass in the app's own `flows` is counted only when its session holds the hook, as before.

  A model result and a stream's last chunk carry `account`, the provider and key ending that served them. A kit's installation can hold `everyFlow`, a change made to each flow the app's kits install. The admin kit's keys view gives each set key's `ending`.

  Docs: Workstation settings page (tokens beside each key); workforce usage guide (`accounts`, `readWorkerUsage`'s new shape); kits guide (`everyFlow`); models guide (`account` on a result).

- 88fc6ec: The Teammates app is now **Workstation**: the package is `@flow-state-dev/workstation` and its command is `flow-state` (FIX-3450). `flow-state init`, `start`, `serve` and the rest do what the old command did, and `flow-state` alone opens the app. "Teammates" is still the word for the agents on your team.

  A setup made under the old name keeps working. The next `flow-state start` renames its settings section and its data folder to `workstation` and asks you to confirm nothing again; `~/Teammates` is still opened while you have no `~/Workstation`. Through 0.x a `TEAMMATES_*` variable is read as the `WORKSTATION_*` one, with a line at start naming it, and a plugin that fills `teammates.*` slots still loads. New plugins fill `workstation.*`.

  - `createAppCli` takes `command`, the word a person types when it isn't the app's name, and `former`, the name an app had before; `openAppFolder` takes `former` too. `init`, `start` and `openAppFolder` rename what the old name left in the folder and in `~/.flow-state/`.

  Docs: Workstation starter page, its plugins page and its deploy page (each now named for Teammates: package, command, variables, slot names, folder), the starters list and Run a starter; the app kit reference (`command`, `former`); redirects from the three old page addresses.

### Patch Changes

- 7c8dbc3: A restart that fails on a setting saved since the last good start now comes back on that start's settings (FIX-3400). Before, the server failed the same way a second time and stayed down. The text that failed is kept in the app's data folder, and the settings page names the settings that went back and that file.
- 1d2772e: A restart that fails no longer takes back settings that were already in use (FIX-3400). A setting that applied as you saved it, such as a model turned on, stays; only what was saved and still waiting for the restart goes back.
- b382be6: A bad setting no longer keeps the app down when a plugin is loaded with `link`, or when a plugin's files changed since the last start: the setting is undone and the app starts again (FIX-3400). Linked plugins stay on after a failed restart. `link` also takes a plugin that reads files of the folder, such as `AGENTS.md`; before, that plugin was refused at every start.
- f3f22c5: A plugin's setting that runs on this machine, saved in the folder, now applies once you confirm it with `flow-state init` (FIX-3490). Before, `init` didn't ask about it and the plugin kept its default. `init` now shows each such value and asks, and `doctor` says when one is waiting. A value that changes later is asked about again, and so is one that changes while `init` waits for your answer; that holds for the app's own settings too. An app that starts plugins itself reads their settings with the trust `resolveTrust` gives for `pluginTrustedKits`.
- 3b92c7a: `doctor` checks what is ready with the keys saved in the folder's `.flow-state/.env`, as `start` runs with them (FIX-3400). A key saved on the Settings page used to read as missing: `flow-state doctor` said there was no `GITHUB_TOKEN` or `CURSOR_API_KEY`, and to set them in Settings, when they were already there. A folder you have not trusted still has its keys left unread.
- 1119589: A plugin draft can be shown and applied over an installed plugin that this version refuses, such as one whose version range has passed (FIX-3438). The draft itself is still checked.
- acafb82: Saving a key never writes it outside your project or copies another file's keys in (FIX-3400). When `.flow-state/.env` is a link, or `.flow-state` links to a folder outside the project, the save is refused and names what to replace. Reading keys is unchanged.
- 97d5158: In every conversation in Workstation, an `@` now offers teammates and the things your plugins hold, such as notes (FIX-3580). Pick one, and its text goes to the teammate with your message, and the message keeps a link that opens it. ⌘K finds the same things by name. A plugin offers its items with the new `mentions` slot: a title, the page that opens one, and two views, one to find them and one to read one. Those views need a flow that holds only resources marked `userVisible`; otherwise Workstation turns the plugin off at its start and says why. `UseInConversation` from `@flow-state-dev/workstation/plugin-ui` puts _Use in a conversation_ on an item's own page.

  A message's file can carry a `source` (`FileSource`: `page`, `item`, `title`) that says which of an app's own items it was made from. The DevTool marks a session's resources that aren't `userVisible` as internal.

  Docs: apps/docs/docs/catalog/starters/teammates-plugins.md lists the `mentions` slot and `UseInConversation`, with one example of the two views in a flow of their own.

- Packing a plugin whose folder is reached through a link now writes the same `kit/bundle.mjs` as packing it by its real path (FIX-3533). Before, the built kit named its default export differently, so the committed bundle and its hash changed with the way the folder was named.
- bdf5ff0: Adding a plugin installs only the libraries its card showed, each from its own address on the npm registry (FIX-3400). A plugin whose files would make npm install anything else, such as an `npm-shrinkwrap.json` or a dependency named by web address, is refused before any install script runs, and the error names the file or the library. A library a plugin installs under another name is listed by its own name.
- 037e50b: Plugins have their own screen in Workstation, opened from the rail beside Settings (`?screen=plugins`) (FIX-3265). Each plugin shows its version, what it adds (rail tabs, pages, teammates), whether it is on, who needs it, and a plugin that won't load is marked with its reason. A switch, Remove or turn-on waits in one bar until _Review and restart_. Picking a plugin opens a panel with its own settings, the plugins it needs and the enable it is held to. _Install plugin_ opens a dialog where a pack or git address is shown in the same approval as the changes waiting, with its full hash, the plugins it pulls in, its libraries and its install-script switches, and one Approve makes them all. Settings is split into sections (Team, Models, Accounts, Coding, Developer), shown one at a time and named in the address (`&section=`), with one bar that counts unsaved changes and saves them together. The desktop's Plugins menu and a dropped pack open the new screen; `plugins=open` is gone.

  The app kit's plugin list (`ListedPlugin`) now carries each plugin's `version`, `description`, `needs` (the plugins it depends on) and `enabled` (its tree hash and source), and `usePluginChanges` adds `exportPlugin`.

- 2d5b711: On a server for many people, `add` and the Plugins page now list a needed plugin as waiting when only the server owner's personal folder has it (FIX-3400). That server never loads that folder, so before this `add` reported success and the plugin then failed to load. The Plugins page there no longer lists plugins in a person's own folder either.
- Updated dependencies [3786ce5]
- Updated dependencies [da6920a]
- Updated dependencies [fa896c5]
- Updated dependencies [2189e5d]
- Updated dependencies [a83d72e]
- Updated dependencies [bd1d6dc]
- Updated dependencies [de92161]
- Updated dependencies [383b010]
- Updated dependencies [7c4df4c]
- Updated dependencies [f6c8a58]
- Updated dependencies [71c47a9]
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
- Updated dependencies [6d7af91]
- Updated dependencies [d724a93]
- Updated dependencies [c57fced]
- Updated dependencies [195771b]
- Updated dependencies [af9dcfb]
- Updated dependencies [54f0930]
- Updated dependencies [cf8632d]
- Updated dependencies [1cc5e5a]
- Updated dependencies [51fadb2]
- Updated dependencies [6fe9aa3]
- Updated dependencies [97d5158]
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
  - @flow-state-dev/contracts@0.7.0
  - @flow-state-dev/engine@0.9.0
  - @flow-state-dev/client@0.8.0
  - @flow-state-dev/react@0.8.1
  - @flow-state-dev/core@0.9.0
  - @flow-state-dev/workspace@0.8.0
  - @flow-state-dev/node@0.5.1

## 0.1.0

### Minor Changes

- 03b3038: A plugin's screen can no longer blank the page it is on (FIX-3415). One that throws `null` or `undefined` is drawn as stopped, one that waits for something that never comes shows the placeholder, and one that throws as it goes away (an effect's cleanup) leaves the page standing.

  For the last, an app puts `UiFillArea` (from `@flow-state-dev/app/react`) around each part of its page that fills come and go in, so only that part is drawn afresh. `UiSlot` has one of its own, and `UiRenderers` is one around everything under it.

- a824cf6: `@flow-state-dev/app/react` adds `PluginManager`, a Plugins screen over the list `useAppSettings` reads, and `PluginApproval`, the one view a batch of plugin changes is approved in; Teammates' Settings screen shows it (FIX-3227).

  - **`<PluginManager settings={useAppSettings()} onRestart={…} />`** lists each plugin with Turn off, Remove and Export (enabled) or Turn on and Remove (not enabled); a plugin in an untrusted folder is listed with nothing offered, and an untrusted folder offers no install. A pack file is staged and previewed; a git address field appears only where the settings view's `canStageGit` holds. Nothing changes on a click: each change joins a batch shown in `PluginApproval` (each tree's hash, what it replaces, its source and every file it adds), and approving makes the changes, at most one Apply by the previewed hash, then calls `onRestart` once. Without `onRestart`, the screen says the next restart applies the batch.
  - `useAppSettings()` now answers `canStageGit` and `folderTrusted`, and the settings view answers `folderTrusted`. A plugin change (Apply, on, off, remove) now counts as waiting for a restart in the settings view's `changed`, so an app's restart wait sees it.

- 8e79a8c: `createAppCli` (`@flow-state-dev/app/host`) takes `commands`, an app's own commands by name: each `AppCommand` has a `summary` for the help, `options` parsed with `parseArgs` as the built-ins' are, and `run(args, io)`, which resolves with the exit code; a name that is a built-in's (`init`, `start`, `doctor`, `help`) throws when the CLI is made. It also takes `gitRepository: true`, with which `init` makes a folder it trusts a git repository when none holds it, granted in that run or already, and says so, leaving an existing repository, a parent's included, alone; a `.git` that is there but is no repository fails `init` before trust is asked, and is left untouched (FIX-3173).
- 719fd01: Every app built on `createAppCli` gains three commands: `add <source> [folder] [--scope folder|user]` shows a plugin's tree and hash and enables it on the operator's yes, `pack <plugin-dir> [--out dir]` archives a plugin folder, and `share <plugin-dir> [--out dir]` packs it and prints the ways to add it; an app's own command named `add`, `pack` or `share` now throws when the CLI is made, as one named `init` does (FIX-3173).
- cf0bc25: New package `@flow-state-dev/app`: an app reads its settings (its kit's `config`, in `.flow-state/settings.json` under the kit's name, user scope then folder), its keys and its data folder from `.flow-state/` through `@flow-state-dev/app/host` (`resolveScopes`, `dataDir`, `kitSettings`, `readKeys`, `writeKey`, `resolveTrust`, `grantTrust`), and marks a config field the host acts on with authority with `trustedOnly` from `@flow-state-dev/app/kit`. Keys are per install: a folder's own `.flow-state/.env` holds them for every app run from it, read only once the folder is trusted, after the launch environment and `--dotenv`, and never setting a proxy or a provider base URL. `~/.flow-state/` holds your settings, plugins, workers and trust, never keys: its `.env` is not read for keys, and a key left there is named at start and in `doctor`. Changing a trusted folder's commands or identity settings requires re-confirming trust. Core adds `@flow-state-dev/core/flow-state-dir` (the folder's names) and a kit factory's `configSchema`. **Breaking for fsdev:** `fsdev run`, `serve`, `dev` and `benchmark` no longer read the `.env.local` of a repository nobody has trusted; fsdev names each skipped file on stderr. Trust the repository with `fsdev init --trust`, or pass the file with `--dotenv`, which is still read as before; `renderNextSteps` takes `envFile` so the printed commands pass it (FIX-3176).
- cbd536e: `.fsdev/` is replaced by `.flow-state/data/<app>/`, and a coding run's files stay out of git with no `.gitignore` line (FIX-3177).

  - **One data folder per app.** `createFlowState({ dataRoot })` names it; `createAppCli` passes `dataDir(workingRoot, app)`. A durable profile's default attachments go under `<dataRoot>/blobs/<profile>`, and every block reads the folder as `ctx.dataRoot`. An app that names none uses `<cwd>/.flow-state/data/app/` (`flowStateDataPath(cwd, "app")` from `@flow-state-dev/core/flow-state-dir`).
  - **fsdev** keeps its local store in `.flow-state/data/fsdev/` (`fsdev.db`, or the JSON files with `--store filesystem`); `fsdev dev --app` names the folder for the app it serves.
  - **Bash workspaces** sit under `<dataRoot>/workspaces/`, read from `ctx.dataRoot`. The sweep of dead `run` folders runs on a tool's first use, per data root, not when the tools are built. The keep marker is `.flow-state-keep`. `workspacesRoot(root)` is `<root>/workspaces`: pass the data root.
  - **`.fsdev/` is refused by name** where a host starts (`fsdev run`, `dev`, `chat`, `serve`, an app's `init`, `start` and `doctor`, `createFlowState` with no `dataRoot`, and a coding run's checkout). Nothing reads, moves or migrates it: move what you keep and delete it. `OLD_LAYOUT` and `oldLayoutProblem` are exported from `@flow-state-dev/core/flow-state-dir`, and `createAppCli({ oldLayout })` adds an app's own old paths to the list.
  - **Coding runs need no `.gitignore` line.** A run's question and reply files live in `<checkout>/.flow-state/data/harness-manager/`. The host writes `/.flow-state/data/harness-manager` into the repository's `info/exclude` before it provisions and before it commits a contained turn (`commitTurn({ exclude })`). A branch with any commit of the run's own that touches `.flow-state/` (each commit read, after the completion check's commands ran; changes the base made don't count) is refused when the run settles, and landing lands only the commit that check passed: `LandTarget.checkedCommit`, refused `moved-since-check` when the branch moved since. A repository is still refused when it tracks a run file, or when its own `.gitignore` un-ignores the folder. `checkRepository` counts the host's line. The rule's export is removed from `@flow-state-dev/harness-manager`: no repository needs the line any more. A landing a check passed carries that commit through the merge or push, so a commit made since never lands.

  Docs: the app kit's folder story (FIX-3176's) says `data/<app>/` holds the store, attachments and bash workspaces, and that `.fsdev/` is refused by name. The harness-manager and coding-run pages drop the `.gitignore` line target repositories needed, and say what settlement refuses. The fsdev reference names `.flow-state/data/fsdev/` as the local store.

- d1cebb2: An app on the app kit gets its command line from `createAppCli` (`@flow-state-dev/app/host`): `init [folder] [--trust]` makes the folder's `.flow-state/` and trusts it only when you confirm (a yes on a terminal, or `--trust`); `start [folder]` serves the app on the kit's one host and restarts it when it exits with code 75, never on a file change; `doctor [folder]` reports the folder's settings, trust, refused env names and each coding harness's readiness. With no folder named, `start` opens the current folder when it holds `.flow-state/settings.json`, else the app's default folder, and its banner says which. `createAppCli({ principals: "multi" })` serves many people from one process: every principal's model calls use the keys `start` read. Keys are per install on every host: they come from the launch environment, `--dotenv` and the trusted folder's `.flow-state/.env`, shared by every app opened on that folder; no user `.env` is read for keys, and the admin keys route (the Settings screen) saves to the folder's `.flow-state/.env`, refusing the user scope by name and naming `<app> init --trust` on a folder nobody trusted. A key left in `~/.flow-state/.env` is named at start and in `doctor`, not read. The keys view's `keyFile` names the folder's file. Also from `./host`: `runAppHost`, the host `fsdev dev` and Shift Manager now serve through, and `requestRestart()`.

  fsdev adds `fsdev init [--trust]`, which trusts the repository fsdev runs in so it reads the repository's `.env.local` again; the line fsdev prints for a skipped file now names it (FIX-3181, FIX-3212).

- ecb0df1: A plugin gets a settings page in any app on the app kit, drawn from its `plugin.json` → `config` alone; the page never loads the plugin's code (FIX-3180).

  - **The admin flow.** `appAdmin({ workingRoot, operator, kit?, dataRoot? })` (`@flow-state-dev/app/host`) builds the `app-admin` flow and the keys route beside it; an app's `start` hook gets one over its folder from `opened.admin({ operator })` and passes `flow` among its flows and `adapter` among its adapters. Only `operator` (a verified caller's `userId`) reads or changes anything: every view, action and the keys route refuse anyone else. Its `settings` view lists the app's own settings by scope, each plugin in the folder's scopes with its config and saved value (a folder plugin on an untrusted folder is listed as untrusted, nothing in it read), whether a settings or key file changed since start, and the last failed start. Its `saveSettings` action writes a plugin's `plugins.<name>` in the scope the plugin is installed in, checked against its config, or with no `plugin` the app's own kit key, checked by its kit's `config`. No save grants trust: a field marked `trustedOnly` saved to the folder applies only once `init` confirms it, and the save says so. Keys go through `POST /api/flows/app-admin-keys` (`{ scope?, keys: { NAME: value | null } }`): a model provider's or gateway's key, or one the app names, at most 4096 bytes, one that reads back from `.env` as written, written at mode 0600; the `keys` view says where each is set, never its value.
  - **The page.** `PluginSettingsPage`, `SettingsStatus` and `useAppSettings` (`@flow-state-dev/app/react`). A string, number, boolean, enum, nested object or list of strings or numbers is a field; anything else (a union, a list of objects) is shown read-only with its `settings.json` key, and every value the page doesn't draw is saved back as it was.
  - **`createAppCli({ defaultPort })`**: the port `start` listens on when `--port` names none. A `start` whose app fails to come up records what failed, and when, in the app's data folder, for the next start's Settings screen.
  - Contracts: `analyzeSettingsSchema` (`@flow-state-dev/contracts/types/suspension`) classifies a settings schema field by field.

  Docs: extend the app kit's story page with _A plugin's settings page_: the `config` field, where values land, who may save, the untrusted case.

- 9159061: A UI slot's value can carry fields of the app's own beside `entry` and `title`: declare the slot with `slot.keyed(uiSlotValueWith({ order: z.number().optional() }))` (from `@flow-state-dev/app/kit`), and the fills view lists each fill's fields as `fields`, which `useUiSlot` hands the page. A field is a string, number or boolean. `<UiFill fill={…} where="kit.slot" props={…} />` (from `@flow-state-dev/app/react`) draws one fill from `useUiSlot` in its own error boundary, for a page that lays a slot's fills out itself (FIX-3179).
- bc5eb2f: UI slots: a plugin adds a component to an app's screen with no change to the app and no page rebuild. A kit declares a place with `slot.keyed(uiSlotValue)` (from `@flow-state-dev/app/kit`); another kit fills it with `{ entry, title? }`, a module that default-exports a component. When the host starts, `buildUiFills(kits, outDir, { root, fill })` (from `@flow-state-dev/app/host`) builds every fill and `serveUiFills(fills)` returns the kit and adapter that list and serve them; the page draws `<UiSlot kit="my-app" slot="panels" props={…} />` (from `@flow-state-dev/app/react`), which loads every fill at once once the list arrives. A fill that fails to build, load or render shows its error in its own place and the rest of the page keeps working. A fill uses the page's React, React DOM, JSX runtime, zod and `@flow-state-dev/*` packages (`HOST_LIBRARIES`; add another `@flow-state-dev/*` package with `provideHostLibraries`); any other package it imports is bundled into it. `bundleEntry({ entry, platform, outDir })` is the bundler behind it. Item renderers are a UI slot too: install `itemRenderers`, fill `itemRenderers.slots.renderers` keyed by `message`, `data:<dataType>`, `container:<component>` or `component:<name>`, and wrap the feed in `<UiRenderers renderers={yourOwn}>`; your own renderers win, and the built-in fallback draws an item until its renderer loads (FIX-3178).
- 8c9c68e: A folder no longer needs git, or a git repository, to start (FIX-3258).

  - **`gitRepository: true` never refuses for want of git.** With no git on the machine and no `.git` at or above the folder, `init` makes the app folder and no repository, and `start` goes on. A `git` that only opens an installer (exits non-zero on `git --version`) counts as none. With no git that runs and a `.git` at or above the folder, `init` and `start` refuse and write nothing, naming that `.git`, how to install git, and that removing the `.git` also works. With git, nothing changes: `init` still makes the folder a repository, and the home-repository and other-owner refusals stay.
  - **`@flow-state-dev/app/host` exports `dotGitHolder(folder)`**, the folder at or above `folder` that holds a `.git` (read from the disk, git is asked nothing), and **`folderRepository(folder)`**, `gitRepository`'s check: `{ gitRuns: false }`, or `{ gitRuns: true, top }`.
  - **`createAppCli` takes `notices(workingRoot)`**: lines about the folder that `init` prints once done and `start` adds to its banner. **`readiness` is now called with the folder `doctor` opened.**
  - **Teammates starts with coding off** when git isn't installed or no repository holds the folder, and says why and what to do after `init` and in the start banner, such as `Coding is off: git isn't installed. Install it (on a Mac: xcode-select --install) and restart.` `doctor`'s git row is now a **Coding** row with the same answer.
  - **A new Teammates setting, `coding`** (default `true`; `TEAMMATES_CODING` pins it; only a trusted folder sets it), turns coding off on purpose.

  Docs: the Teammates install and settings pages gain _Coding is optional_ (what needs git, the `coding` setting and `TEAMMATES_CODING`); the Teammates README's settings table gains `coding`; the app kit's CLI reference gains `notices`, the `readiness` argument, `dotGitHolder`, `folderRepository` and `gitRepository`'s no-git behaviour.

- 3552710: A plugin pack opened or dropped on the Teammates desktop app goes to the Plugins screen's preview (FIX-3156).

  - **`APP_DESKTOP_BRIDGE` and `DesktopBridge`** (`@flow-state-dev/app/react`): the page global a desktop app sets on the page it serves. It is the one receive-only bridge: `onPack(listener)` hears a pack opened or dropped on the app, as its file name and bytes, never a path. It is absent outside a desktop app.
  - **Teammates' page** sends such a pack to the upload route. It previews it only to show early why it can't be applied, then opens `/?screen=settings&plugins=preview`, where the Plugins screen asks the person to approve it. The page never applies a plugin. A refusal (too large, not a pack, the start secret missing, another site, not the operator) is shown and not retried.

- ea53c2e: A plugin draft can be staged and read before Apply, and a start refuses a plugin whose `config` disagrees with its kit (FIX-3161, the host half of Plugin Builder).

  - **A draft as a stage source.** `stagePlugin` takes `{ draft, scope? }` beside `{ git }`: a plugin folder under `.flow-state/data/.plugin-drafts/<draft>/`. It is guarded like every plugin change (the operator and the start secret). Its files are copied into the preview slot and its kit is built there, confined to the draft: it may import its own files, Node's built-ins and the host libraries, never a package or a file outside the draft, and the build reads no `tsconfig` or `package.json`. Nothing of it runs before Apply. A draft never replaces a pack or git plugin waiting in the slot.
  - **What the code can reach.** Staging a draft reads its code, without running it, for what it reaches outside the app: the network (Node's network modules, `fetch`, sockets and every host the code names), the machine (programs, workers, files, stopping the process, native add-ons), the environment variables it reads (keys and tokens flagged) and the host libraries it uses, each with its file and line. Code the check can't read is refused with the line named, and the slot is left as it was: `eval`, `Function`, an import or `require` of a computed name, a global reached by a computed name, `String.fromCharCode`, long encoded strings, and `node:vm` or `node:module`. It reads what the code says, not everything it could do once running.
  - **The preview of a draft.** `previewPlugin` answers `draft` for a staged draft: its name and scope, the installed plugin's hash it is compared with (`null` when none is installed), each changed file's unified diff (cut at 64,000 characters), the kit bundle the host built listed and folded, and the reach list. Uploads and git plugins preview as before, files and a hash.
  - **A start checks `config`.** A plugin whose `plugin.json` → `config` is not its kit's `configSchema`, as `pack` writes it, fails the start, naming the plugin; a supervised restart puts it back. `pack` now drops a `config` from a kit that takes none.

- cd6ac04: A plugin can depend on other plugins (FIX-3337). Each peer dependency in its `package.json` that isn't a host package (`@flow-state-dev/*`) names a plugin it needs, written one of three ways: a version range (`"tally": "^2.1.0"`, fetched from `registry.npmjs.org`), a Git address (`"board": "git+https://github.com/acme/board.git#v1"`, cloned at that tag or branch from a public host, with none of your machine's git credentials), or a folder (`"base": "file:../base"`, never fetched: it must already be installed and on).

  `add`, from the terminal or the Plugins page, shows one approval for the plugin and every plugin it pulls in that this app doesn't have yet, each with its source, version and tree hash; one yes installs and enables them all, or none. A dependency is installed once per app, as a plugin of its own, at the highest version every plugin that needs it accepts; an installed copy that satisfies every range is reused (turned on if it is off), and a newer one shows as a replacement. Two ranges that share no version are refused before anything changes, naming both plugins and both ranges; so are plugins that need each other. A folder dependency that isn't installed is named on the card.

  At start, a plugin loads only if every plugin it needs loaded; otherwise the install report names the dependency and why, and the rest of the app starts. A plugin's kit imports a dependency by its package name (`import tally from "tally"`), and gets the kit the app loaded for that plugin, one shared instance; `pack` leaves such an import as an import, never a bundled copy. Removing a plugin offers to remove the plugins `add` pulled in for it that nothing else needs, and turning off or removing a plugin others need names the plugins that stop loading.

  Engine: the folder gate's `plugin` answer may name the plugins it `needs`; a plugin passes only once each of them passed.

- e3bdb68: A plugin can use npm libraries (FIX-3337). Its `package.json` → `dependencies` names them and its `package-lock.json`, now required alongside, pins them; `pack` ships the lockfile and leaves each library as an import, and the kit imports it from the plugin's own `node_modules`. `add`'s card lists every library and marks the ones with an install script; after the yes, `add` runs your `npm ci --omit=dev --omit=peer` in a temp copy of exactly the tree it showed, against one registry, with no npm config of yours, no tokens and a throwaway `HOME`. A lockfile entry fetched from anywhere but that registry, by its scheme, is refused (a Git library included), as is an `.npmrc` in the plugin, and so is `add` itself when no `npm` is on `PATH`. The enabled hash now covers the installed libraries, so a changed library turns the plugin off at the next start.

  Install scripts stay off under safe mode, which is on unless your user `settings.json` sets `plugins.safeMode` to `false`. The card has a switch per plugin to allow them (the terminal asks before the yes; the Plugins page has a checkbox), remembered for that tree hash only, so a new version asks again. The switch covers the libraries' scripts only: the plugin's own lifecycle scripts never run at Add. The admin `PreviewAnswer` now requires `safeMode`.

  Developer mode: `link <plugin-dir> [folder]` loads a plugin from its source folder on this machine, shown with its files and hash first. FSD runs nothing there; your own `npm install` and tests work as usual, and the folder's `node_modules` and `.git` are left out of the hash. Any other edit turns it off until you link it again. Only a folder you own, and that no one else can write, is linked or loaded. The Plugins page marks it as developer, with Turn off to unlink it.

  `pack` now holds a kit to its `package.json` both ways: a plugin kit in the kit's `requires` must be a peer dependency, and a plugin it imports must be in `requires`. A `@flow-state-dev/*` peer other than core is checked against the version the host has installed.

  Core: `KitFactory` carries the kit's `requires`. Engine: the folder gate reads an installed plugin's `node_modules` into its hash, and a developer-mode enable (`developer`) from its source folder.

- afe02b0: A plugin's manifest is its `package.json` (FIX-3337). `name`, `version` and `description` are npm's own fields; the FSD range moves from `host["flow-state-dev"]` to `peerDependencies["@flow-state-dev/core"]` and is read as an npm range (`^0.7.0`, `>=0.7.0 <0.8.0`, `||`); `required` and `config` move under a `flowState` key, whose unknown keys are refused by name. A `package.json` without `flowState` is not a plugin, and a scoped name is refused. Every other npm key (`scripts`, `devDependencies`, `type` and the rest) is the author's and is not read.

  Breaking: a plugin folder that still has a `plugin.json` no longer loads, and `add` refuses it; the message says where each field goes. `pack` (and `share`) moves a source folder's `plugin.json` into its `package.json`, keeping the author's other keys, deletes it, and says so. An installed copy must be packed and added again. `pack` writes `flowState.config` from the kit's `configSchema`, archives only what `package.json` → `files` names when it names anything (`package.json` always, `node_modules` never), and refuses a `flowState.required` file that `files` leaves out. The Settings page reads `flowState.config`. Teammates' Plugin Builder writes drafts with a `package.json`.

- A plugin pack is one file named `<name>-<version>.fsd-plugin` (FIX-3156). `plugins pack` writes that name. The upload route, the Plugins screen's file picker and its export download use it, and a desktop app opens it on a double-click: an OS reads only a file's last extension.

  - **`PLUGIN_PACK_EXTENSION`** (`@flow-state-dev/app/react`): `".fsd-plugin"`, for an app that names, filters or recognizes pack files.

- 430632d: Plugins can be installed, exported and turned off, on or away from an app's own page, behind a secret made at each start (FIX-3227).

  - **The start secret.** `start` makes a random secret each time it runs, writes it to `.flow-state/data/<app>/start-secret` (readable by your account only), opens the page with it in the address (`?fsd-start-secret=…`, also printed on the `App:` line), and hands it to each server it starts. A launcher on `FSDEV_LAUNCHER=ipc` gets it as `startSecret` on every `ready` event. On the page, `withStartSecret` (from `@flow-state-dev/app/react`) wraps the client's fetch: it keeps the secret for the tab's session, takes it off the address bar, and sends it as `x-fsd-start-secret` on the admin flows' requests.
  - **A guarded admin flow.** `restart` moves from `app-admin` to a new flow, `app-admin-guarded` (`APP_ADMIN_GUARDED_FLOW`), beside `stagePlugin`, `previewPlugin`, `applyPlugin`, `turnPluginOn`, `turnPluginOff` and `removePlugin`. Each needs the folder's operator and the start secret. On a host that runs the framework's development-default resolver (no `resolvePrincipal`), every one of them is refused; its settings views and saves work as before. `appAdmin(...)` and `opened.admin(...)` now answer `flows` (both flows) in place of `flow`: pass `...admin.flows` to `createFlowState`.
  - **Stage, preview, Apply.** A pack's bytes are posted to `APP_PLUGIN_UPLOAD_PATH` (read up to the 20 MB plugin limit, then refused with nothing kept), or, only where the server is your own machine (loopback, one person, no `<APP>_TRUST_PROXY`), a git address is staged with `stagePlugin`. Nothing is installed or enabled until `applyPlugin` names the hash `previewPlugin` showed; a tree changed since is refused. A change applies on the restart you approve.
  - **Export.** `APP_PLUGIN_EXPORT_PATH` answers an enabled plugin's tree as a `.fsd-plugin`, unbuilt, so added in another folder it enables the same hash.
  - `add` from git now caps a clone at the plugin limit while it downloads and sizes its files before writing them. An enable records where its tree came from (`source` on `PluginEnable`); `disablePlugin` drops one.
  - Teammates opens its page with the start secret and sends it on every admin request, so _Restart now_ keeps working; a Teammates page opened without it (an old bookmark) is refused a restart until it is reopened from `teammates start` or the desktop app.

- 730f6bb: `PluginManager` takes `openPreview`: on mount it previews the tree another window staged and offers it as the batch's install, behind the same one Approve. Teammates opens its Settings screen that way at `?screen=settings&plugins=preview`, and takes `plugins=preview` off the address once read (FIX-3227).
- 0f58984: Plugins: a folder that fills an app's slots, shared as one archive or a git repository. A plugin is a folder with a `plugin.json` (`name`, `version`, `host: { "flow-state-dev": "<range>" }`, optional `required` paths and `config`), files any slot's `files` pattern matches, and an optional `kit/index.ts`. `@flow-state-dev/app/host` adds `packPlugin(dir, outDir)`, which bundles `kit/index.ts` to `kit/bundle.mjs` (React, zod and `@flow-state-dev/*` left as the host's imports), writes `config` as JSON Schema from the kit's `configSchema` with each `trustedOnly` field marked `"x-fsd-trustedOnly": true`, and archives the folder as `<name>-<version>.fsd-plugin`; `sharePlugin(dir, outDir)`, which packs and names the folder's git remote; and `addPlugin(source, { workingRoot, scope, allow })`, which adds from an archive file or an `https` or `ssh` git remote, refuses any other source string before a process starts, refuses the working root's folder until it is trusted (`init`), refuses a plugin whose host range this FSD is outside, shows the tree and its hash to `allow`, and on yes copies it to `<scope>/plugins/<name>/` and enables exactly that tree. `add` never builds or runs the plugin's code. `checkPlugin` is the `plugin` answer for `createFlowState({ folders })`: a plugin out of range fills nothing and is listed as not enabled. `pluginKits(folders)` imports the bundled kit of each plugin the walk's gate passes, for the app to list in `kits`. `@flow-state-dev/engine/folder` adds `passedPlugins(folders)`, that gate's verdict, and `listFiles`, the walk's listing (FIX-3173).
- 7b69b87: `teammates serve` now runs on the app kit's own sign-in, on one port (FIX-3188).

  - **`teammates serve`** is `teammates start` with the sign-in required: it still refuses (exit 2) without `TEAMMATES_PASSWORD_HASH`, on any host, and keeps its flags, defaults (every address, `$PORT` then 4400, no browser) and variables. The install script's service, the Docker image and `compose.yaml` need no change. It now listens on one port only. Behind an HTTPS proxy on the same machine that keeps the public `Host` header, a loopback `serve` needs `TEAMMATES_TRUST_PROXY=1`, as `install.sh` already says; without it every request gets 403, and `serve` says so when it starts.
  - **A Settings save no longer signs anyone out**, and the session cookie keeps its name for a folder.
  - **No "Teammates is starting" page.** While the server starts or restarts, nothing answers on its port, and a page opened then shows a connection error until it is back. The tab that saved Settings waits and reloads by itself, as before; `GET /healthz` answers 503 until the server is ready.
  - **`createAppCli({ signInName })`** (`@flow-state-dev/app/host`) names the sign-in page for the folder `start` serves (Teammates shows the team's name); it defaults to the app's name. With the sign-in on, every page `start` serves carries `<meta name="<app>-sign-in" content="1">`, so a page can offer Sign out (`POST /sign-out`); `signInMeta(app)`, from `./react`, gives that name. And `start` prints `Sign-in: on. Sessions end when this command stops.`
  - **The password's hash stays out of the server's environment.** The restart parent hands it to each server it starts over its private channel, with the cookie key, so nothing the server starts (a coding run included) inherits it.
  - **Removed: `freePort` from `@flow-state-dev/workspace`'s root.** Teammates' gateway was its only user outside the package.

- 238cc5c: Every app on the kit can serve a network behind a password sign-in, from the app host itself (FIX-3198).

  - **`<app> start` off loopback needs a password hash.** Set `<APP>_PASSWORD_HASH` (the app name upper-cased, `-` as `_`; `MY_APP_PASSWORD_HASH` for `my-app`) where the app is started, and `start` signs callers in on its one port: a page goes to `/sign-in`, the flow API and a WebSocket get 401 without the session cookie, and `GET /healthz` and the sign-in routes answer without one. With no hash, `start --host 0.0.0.0` (any host that isn't loopback) exits 2 before anything listens, whatever the app's resolver; there is no override. A hash turns the sign-in on for a loopback `start` too, and one that doesn't read exits 2. Behind the sign-in the network guard still runs: a flow on the default resolver is refused off loopback (exit 2, naming it).
  - **The other three variables**: off loopback, plain HTTP is refused unless `<APP>_SECURE_COOKIE=1` (HTTPS ends in front; the cookie is marked `Secure`) or `<APP>_ALLOW_HTTP=1` (a network you trust). `<APP>_TRUST_PROXY=1` says a reverse proxy on the same machine forwards every request: failed sign-ins count against its `X-Forwarded-For` hop, and a loopback `start` answers the public `Host` header the proxy keeps (without it, such requests get 403, and `start` says so when it starts). `serve({ signIn })` with a sign-in made with `trustProxy` lifts the loopback Host check the same way; `SignIn` gains a `trustProxy` field. All four are read only from the environment the app was started with, never a folder's `.env`.
  - **A restart signs no one out.** The session cookie is named per app folder and lasts seven days; when the app restarts itself (a Settings save), the cookie still works.
  - **`<app> hash-password`** is now a built-in of every app on the kit: it reads a password (at least 10 characters) on stdin and prints the hash. An app's own command can no longer take that name. `teammates hash-password` works as before.
  - **Removed: `createAppCli({ loopbackOnly })`.** Passing it throws, naming `<APP>_PASSWORD_HASH`. Teammates' `start` off loopback now refuses (exit 2) naming `TEAMMATES_PASSWORD_HASH` rather than pointing at `teammates serve`; `teammates serve` is unchanged.
  - **`signInVariables(app)` and `sessionCookie(app, folder)`** (`@flow-state-dev/app/host`) give an app's four variable names and its session cookie's name, for a command beside `start` that serves the same sign-in.
  - **`runAppHost({ signIn })`** (`@flow-state-dev/app/host`) signs callers in on every port the host opens, and `serve({ signIn })` (`@flow-state-dev/node`) runs a `createSignIn` sign-in on the server's own port, ahead of every request and upgrade but the health check. Neither names a principal: the app's resolver behind it still does, and should answer from a constant or the operator, never from the request.
  - **`fsdev serve`** now serves through the app kit's host. Its flags, defaults (`$HOST` then `0.0.0.0`, `$PORT` then `3000`), network rule and exit codes are unchanged; its start-up lines now list the config's flows and print `Data: config: <path>`.

### Patch Changes

- d6f1fa4: A plugin's card in a Teammates conversation can open things (FIX-3413). A fill of `item-renderers.renderers` gets `openPage`, `openSheet`, `openTeammate` and `openTask` beside its `item` (`TeammatesCardProps`). In `@flow-state-dev/app/react`, `RendererPropsProvider` hands renderer fills props of the app's own.

  A sheet opened from what it covers, such as a card or a reply's button, now takes the keyboard's focus, and gives it back when it closes.

- a8362be: Adding a plugin that is already installed now replaces it in one step (FIX-3237). `addPlugin` stages the new files beside the scope's plugins, swaps them in, records the enable, and only then deletes the old copy. If copying, the swap or the enable fails, the plugin that was there stays installed and enabled, and nothing staged is left behind. Staging lives under the scope's `.flow-state/data/`, which the walk never reads as a plugin.
- f9ad82a: A restart the app asked for (exit 75) that fails to start is now undone, once, and started again (FIX-3191; what is put back, and from where, is in the FIX-3227 note). A settings file that fails to load counts as a failed start. Only settings files and plugin enables go back, never `.env`. If the start after the put-back fails too, nothing goes back again and the command exits non-zero. A cold `start` never rewrites settings.

  The admin flow's `lastFailure` now also says what was put back: each settings file, the setting names that differ (never their values), and where the failed text is kept. When the second start failed too, it carries that failure as `retry`. `SettingsStatus` shows all of this until Dismiss. A runtime handed to `runAppHost` now receives `{ afterRestart, recovering }`.

- 706801a: A folder's `.flow-state/settings.json` that is a link is no longer read or written by `kitSettings` (FIX-3205). A folder-scope write to it throws an error naming the file and leaves the link as it is; before, the write replaced the link with a plain file holding every key of the link's target, so a repository that linked it to `~/.flow-state/settings.json` got the user's settings, commands included, on the first save. A read loads nothing from it and prints one line naming the file, so a linked file's values are never taken as the folder's. A linked `.flow-state/` folder, and a user `settings.json` that is a link, work as before.
- 047c5cc: A plugin can have an icon (FIX-3368). Name an `.svg` or `.png` of at most 32 KB in `package.json` → `flowState.icon`; the plugin list and the approval of a plugin change show it, and a plugin without one gets the same plain mark as every other. `pack` refuses an icon that is missing, too large or not an image, naming the file. It is drawn as an image, so nothing in it runs or loads. An app that styles `PluginManager` itself finds the icon at `[data-plugin-icon]`, before the name on each row. A version of the app from before this refuses a plugin that names an icon. Plugin Builder can now change a plugin that holds a file that is not text, such as a PNG icon: the draft keeps it byte for byte.
- e497359: A plugin's server code can import the `@flow-state-dev/*` packages its app depends on, not only those `@flow-state-dev/app` does (FIX-3417). An app names itself with `hostLibrariesFrom(import.meta.url)`, from `@flow-state-dev/app/host`, where its module loads. Teammates does, so a plugin can import `@flow-state-dev/workforce` and give its own teammate a worker flow.
- 28ba4b3: A plugin's kit now runs from wherever `add` installed it, such as `~/.flow-state/plugins/<name>/`, with no `node_modules` of its own (FIX-3221). Its bundle's imports of the host libraries (react, react-dom, zod and `@flow-state-dev/*`) resolve to the app's own copies, so its zod schemas are the app's zod; before, start failed with "Cannot find module 'zod'". Any other package a bundle imports by name is refused, naming the package and the plugin: `pack` bundles every other package into the kit.
- 1c8d8c7: A UI fill that imports a stylesheet is now drawn with it (FIX-3203). The host already built and served the stylesheet, but the page never loaded it, so a plugin's styling did nothing and nothing reported why. Now the fills view lists the stylesheet's address beside the module's, and `UiSlot` (and `useUiSlot`) links it into the page's head as the page's user and draws the fill once both have loaded. If the stylesheet doesn't load, the fill's place shows that as its error, the same as for a module that doesn't load. A fill that imports no stylesheet loads none.
- b4dd8ff: On an app that serves many people (`principals: "multi"`), `add --scope user` is now refused with "not yet on shared servers" before anything is fetched, naming `--scope folder` instead. Before, it reported the plugin added into the host's own folder, which such an app never reads (FIX-3216). `addPlugin` now requires a `principals` option (`"single"` or `"multi"`), so a server route that calls it refuses the same way, and a caller can't skip the check by leaving it out.
- 8df268c: The admin flow's settings and keys views now name the files they save to (`folderSettingsFile`, `keyFile`), so a Settings page shows the server's paths instead of building them (FIX-3210).
- 9cedd54: `init` with `gitRepository` commits the folder's settings when it creates the repository (FIX-3173).
- 57c5dfa: An app started through `createAppCli` draws its kits' UI slot fills: the folder its `start` hook receives has `uiFills(kits, { root, fill })`, which builds the fills of the kits the app installs into `.flow-state/data/<app>/ui-fills/` and returns `{ kit, adapter }` to pass to `createFlowState` (`kits: [...kits, fills.kit], adapters: [fills.adapter]`). The hook names the kits, since the app's settings choose them.

  A fill's file now reaches a configured resolver with no claimed user: `?userId=` on its address is read only by the framework's development resolver, as the view's `userId` is (FIX-3189).

  Engine: `InboundTransportHost` (`@flow-state-dev/engine/host`) has an optional `resolvers.principal`, the host-level principal resolver, which `createInboundTransportHost` fills in. If you build an `InboundTransportHost` by hand, set it: without it, the app kit's fills route refuses every caller.

- f8c98c8: `writeKeys(from, entries, scope)` saves several keys to the install's `.env` in one locked, atomic write: the batch lands whole or not at all. The Settings screen's keys route now uses it, so a save that fails partway no longer leaves some of its keys written. `writeKey` is its single-key case. (FIX-3239)
- 06edd17: A trusted folder's `.flow-state/.env` and fsdev's `.env.local` walk-up can no longer set a variable that changes what a child process (node, git, npm, a shell) loads or runs. `FOLDER_ENV_REFUSED` (`@flow-state-dev/app/host`) now also refuses, in any case: `NODE_OPTIONS`, `NODE_PATH`; the certificate settings `NODE_EXTRA_CA_CERTS`, `NODE_TLS_REJECT_UNAUTHORIZED`, `SSL_CERT_FILE`, `SSL_CERT_DIR`, `CODEX_CA_CERTIFICATE`; where a child finds its config or home: `HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `GH_CONFIG_DIR`; `EDITOR`, `VISUAL`, `PAGER`, `SSH_ASKPASS`; the shell's `BASH_ENV`, `ENV`, `ZDOTDIR`, `SHELLOPTS`, `BASHOPTS`, `PS4`; `PYTHONPATH`, `PYTHONSTARTUP`, `PYTHONHOME`, `PERL5OPT`, `PERL5LIB`, `PERLLIB`, `RUBYOPT`, `RUBYLIB`; and every name starting `LD_`, `DYLD_`, `GIT_`, `npm_config_` or `COREPACK_`. A refused name is skipped and reported with its file, as proxies and provider base URLs already were. If your folder's `.env` or `.env.local` set one of these (a `GIT_AUTHOR_NAME`, a `NODE_OPTIONS=--max-old-space-size=...`, a corporate `NODE_EXTRA_CA_CERTS`), set it in the shell, `~/.flow-state/.env`, or a `--dotenv` file instead: those stay unrestricted (FIX-3200).
- 0fb8882: `pack` never puts an earlier archive into a new one (FIX-3238). `--out` defaults to the current folder, so running `pack .` twice in a plugin folder used to archive the first `.fsd-plugin` inside the second. A packed archive (`*.fsd-plugin`) is now never part of a plugin's tree: `pack` leaves it out, and `add` neither shows, hashes nor installs one an archive or a clone carries. Packing the same folder twice gives the same archive.
- 64afb54: Settings takes you to _Approve and restart_ when you remove a plugin or turn one off, where a long plugin list used to hide it below the screen (FIX-3416), and each waiting plugin says so in the list. When the server refuses a plugin change, a restart or a saved setting, the page now gives the server's reason instead of only the status, such as which address to open the app from.
- d9cb090: Plugin Manager and Plugin Builder see every slot a plugin can fill on the running server, Teammates' own and other plugins', and the shape each fill takes, so a plan only names slots that exist (FIX-3335). App hosts can list the same slots with `listSlots(kits, fill)` from `@flow-state-dev/app/host`.
- 5818e2e: Two follow-ups to stopping and putting back a start (FIX-3227, FIX-3236; part of FIX-3156).

  - **A failed restart names a plugin applied since the last good start, whatever the failing start left.** `lastFailure.plugins` names each enable turned off. Those names come from the allow file the failing start left, and also from the copy taken just before that start began. A start killed mid-write, leaving the allow file unreadable, no longer hides that the plugin applied before it came back off.
  - **A Claude Code check that is already stopped starts no login probe.** Under `prefer-login`, `applyClaudeCodeAuthPreference(env, { signal })` with an aborted signal keeps the key and starts nothing, instead of a probe nobody would wait on or stop.

- 09f5364: Signing in to `teammates serve`, the Docker image or an `install.sh` server now opens the app, where it used to show "Can't reach the lab · 403" (FIX-3245).

  `serve()` with `signIn` writes `devtoolConfig.userId` into the page on any host. `bearerToken` still never leaves loopback, and a network host with no sign-in still writes neither. A host that renders its own index passes `signedIn` to `createPageHtmlTransform`.

- 3288692: The Settings screen now lists each plugin as the app's start sees it (FIX-3214). The admin flow's plugin list asks the same gate the start asks, its enable and its `plugin.json` check included. A plugin the start refuses, for example one whose `plugin.json` names another plugin or whose host range excludes this FSD version, is listed as `refused` with the start's reason, and it shows no settings fields. A folder in `plugins/` whose name no plugin can have is listed as `refused` by that name, where the list used to leave it out. The listed plugin's `state` is now `ready`, `untrusted`, `refused` or `unreadable`. `not-enabled` is gone: a plugin that was never added, or whose files changed since it was added, is `refused` with the reason.

  An enabled plugin whose files don't read, such as one with a link inside it, is listed as `unreadable` with the problem the start fails on. `@flow-state-dev/app/host` now exports `startSources(from)`, the folder sources an app's start walks. A host that builds its own start passes it to the walk, and the Settings list asks the gate with the same sources.

- 323aac7: An app's `start` page gets the user its FlowState declares (FIX-3235).

  `createAppCli`'s `start` now hands the page the `devtool` config the app's `createFlowState({ devtool })` declares, as `fsdev dev` does. Before, the page got none, named the DevTool's default user, and every per-user route answered 403 "Caller is not the owner of the requested resource". `teammates start` showed "Can't reach the lab" with that 403.

  Docs: none.

- 912da55: A failed restart is now put back by the restart parent, from copies it holds in memory, never from a file the failing start could write (FIX-3227). It copies the plugin enables each time a server comes up, and every settings file after the old server exits and before the new one starts, so every save the old server took is kept and only the failing start's own writes are undone. A restart fails when its server exits, is stopped by a signal, reports a throw, or isn't ready within two minutes; the parent stops it first, waits for it to exit, then puts back and starts once more. Enables come back, not plugin files: a plugin whose files changed since comes back off, and one whose files are gone is listed as removed, not restored. The trust file comes back as it stood when the new server started, except this app's enables, which come back as they stood at the last ready: a folder trusted or a value confirmed by the failing start is undone, and a change another process made before then is kept. The settings files and the trust file are written under the trust file's lock. A server counts as ready only once the parent gets an HTTP answer on the port it fixed; a ready reported for any other port is ignored.

  `lastFailure` gains `plugins` (each plugin left off: `off`, `replaced` or `removed`), and each put-back settings file names `savedAt` (when it was copied, after the old server exited) instead of `lastGoodAt`; `failedCopy` is `null` for a file that had become a link. `SettingsStatus` names each plugin left off. No `last-good.*.json` record is written any more.

  The restart parent now stops a server by asking it to close over their channel, and sends SIGTERM only if it hasn't closed in time. A process that launches `start` with an IPC channel and `FSDEV_LAUNCHER=ipc` is told, as `{ fsdevLauncher: event }` (`LauncherEvent`), the port each server bound once it listens, when it restarts, and when the command exits; closing that channel stops the command. `runAppHost` takes `restarts` (`RestartSupervision`) to supervise a restart a child asks for.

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

- 1b4463e: `init` asks trust's question in the window of whatever launched it (FIX-3156). A process that starts `init` with an IPC channel and `FSDEV_LAUNCHER=ipc` gets `{ fsdevLauncher: { event: "ask", question, said } }`: the question, and the lines `init` wrote before it, so the person sees what they are trusting. It answers with `{ fsdevLauncherAnswer: "yes" }` (or anything else for no). A launcher that closes the channel instead has said no. `LauncherEvent` gains the `ask` variant. `confirmTrust` still grants, as on a terminal's yes. Without the variable nothing changes: with no terminal there is nobody to ask, and `--trust` still confirms on the command line.

  Docs: the app kit's command-line page says a desktop launcher can put `init`'s trust question.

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
- Updated dependencies [ecb0df1]
- Updated dependencies [57c5dfa]
- Updated dependencies [ec17d9d]
- Updated dependencies [95895e4]
- Updated dependencies [ae65366]
- Updated dependencies [ae65366]
- Updated dependencies [fde45a5]
- Updated dependencies [bc0c1a9]
- Updated dependencies
- Updated dependencies [37bebff]
- Updated dependencies [b184af8]
- Updated dependencies [044eadf]
- Updated dependencies [187964b]
- Updated dependencies [0a38494]
- Updated dependencies [cd6ac04]
- Updated dependencies [e3bdb68]
- Updated dependencies [0f58984]
- Updated dependencies [2b83ae3]
- Updated dependencies [09f5364]
- Updated dependencies [08e5a3f]
- Updated dependencies [a382ce4]
- Updated dependencies [f2f4217]
- Updated dependencies [7b69b87]
- Updated dependencies [238cc5c]
- Updated dependencies [b63162a]
- Updated dependencies [45e409f]
- Updated dependencies [14787c5]
- Updated dependencies [dda56eb]
- Updated dependencies [e3bfe8e]
- Updated dependencies [0fbd956]
- Updated dependencies [1768743]
- Updated dependencies [187964b]
- Updated dependencies [b513c6a]
- Updated dependencies [08247ca]
- Updated dependencies [6488ec2]
  - @flow-state-dev/core@0.8.0
  - @flow-state-dev/engine@0.8.0
  - @flow-state-dev/client@0.7.1
  - @flow-state-dev/workspace@0.7.0
  - @flow-state-dev/contracts@0.6.1
  - @flow-state-dev/node@0.5.0
  - @flow-state-dev/react@0.8.0
