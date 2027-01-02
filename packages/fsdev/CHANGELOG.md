# @flow-state-dev/fsdev

## 0.6.1

### Patch Changes

- af9dcfb: Removing finished worktrees in bulk no longer takes files you made by hand that git ignores (FIX-3505). Workstation's automatic removal and `fsdev worktrees --remove-merged` both keep a worktree that holds one, such as a design mockup in an ignored `ideas/` folder, and the sweep's report names the file. Only known rebuildable output (`node_modules`, `dist`, `build`, `.next`, `.turbo` and similar) goes with a worktree; an ignored file it can't place, or one it can't read, keeps it. This makes the released `--remove-merged` sweep more cautious: a worktree it used to remove with such a file in it is now kept. A deliberate `fsdev worktrees --remove <dir>` still takes the ignored files with the worktree.

  `removeMergedWorktrees` takes `rebuildable`, folders your app writes and makes again that may go too (`--remove-merged` passes a run's own files, `.flow-state/data/harness-manager`, spelled by core's new `HARNESS_MANAGER_DIR`), and checks again under the host's locks just before removing, reporting the file it found as `hand-made-ignored`.

  A host's `remove` now refuses a worktree `git worktree lock` holds, as `locked`, before it stops any process running in it. Before, the processes were stopped and then git refused the removal, on every sweep. `ListedWorktree` has a new `locked` field, and a dry run reports a locked worktree as kept.

- Updated dependencies [7c8dbc3]
- Updated dependencies [a6bf6fe]
- Updated dependencies [3786ce5]
- Updated dependencies [da6920a]
- Updated dependencies [fa896c5]
- Updated dependencies [2189e5d]
- Updated dependencies [a83d72e]
- Updated dependencies [bd1d6dc]
- Updated dependencies [de92161]
- Updated dependencies [1d2772e]
- Updated dependencies [383b010]
- Updated dependencies [7c4df4c]
- Updated dependencies [f6c8a58]
- Updated dependencies [71c47a9]
- Updated dependencies [b382be6]
- Updated dependencies [70d36d9]
- Updated dependencies [864e0c3]
- Updated dependencies [f3f22c5]
- Updated dependencies [aa6d125]
- Updated dependencies [4a09c9a]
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
- Updated dependencies [6d7af91]
- Updated dependencies [d174e8d]
- Updated dependencies [d724a93]
- Updated dependencies [3b92c7a]
- Updated dependencies [1119589]
- Updated dependencies [c57fced]
- Updated dependencies [195771b]
- Updated dependencies [af9dcfb]
- Updated dependencies [54f0930]
- Updated dependencies [cf8632d]
- Updated dependencies [acafb82]
- Updated dependencies [51fadb2]
- Updated dependencies [97d5158]
- Updated dependencies [354c6ec]
- Updated dependencies [e2af370]
- Updated dependencies [c2f69fb]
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
- Updated dependencies [a31e9ce]
- Updated dependencies [2e1b3ec]
- Updated dependencies [2d5b711]
- Updated dependencies [81abf70]
- Updated dependencies [f18e0de]
- Updated dependencies [c43b22d]
- Updated dependencies [55ef53d]
- Updated dependencies
- Updated dependencies [ed7e95c]
- Updated dependencies [3efc5a5]
- Updated dependencies [1f57d63]
- Updated dependencies [a006454]
- Updated dependencies [244d8f9]
- Updated dependencies [88fc6ec]
  - @flow-state-dev/app@0.2.0
  - @flow-state-dev/engine@0.9.0
  - @flow-state-dev/core@0.9.0
  - @flow-state-dev/workspace@0.8.0
  - @flow-state-dev/claude-code@0.7.0
  - @flow-state-dev/devtool@0.6.0
  - @flow-state-dev/cursor@0.6.0
  - @flow-state-dev/store-sqlite@0.7.0
  - @flow-state-dev/node@0.5.1
  - @flow-state-dev/testing@0.4.3

## 0.6.0

### Minor Changes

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

### Patch Changes

- 0352b81: A model call that fails partway through its answer with a retryable provider error (an overload, a 5xx, a 429) now starts that step again once, after about two seconds or the provider's `retry-after`, and the half answer is replaced rather than kept (FIX-3375). A fallback list that moves to its next model mid-answer replaces the half answer the same way. No step starts again once one of its tools has run. An error that is not retried now ends the call with an error that names the provider's message, instead of finishing normally with the half answer.

  Readers see the replacement as a second `content.added` for the same part, which replaces its text: the client store, the stored request, text-to-speech (text not yet spoken is dropped) and `fsdev chat` all follow it, and `fsdev run` prints a `content_added` line.

  Docs: concepts/when-something-fails.md, concepts/models.md (When a model fails), reference/models.md (Fallback and retry), reference/items.md

- 06edd17: A trusted folder's `.flow-state/.env` and fsdev's `.env.local` walk-up can no longer set a variable that changes what a child process (node, git, npm, a shell) loads or runs. `FOLDER_ENV_REFUSED` (`@flow-state-dev/app/host`) now also refuses, in any case: `NODE_OPTIONS`, `NODE_PATH`; the certificate settings `NODE_EXTRA_CA_CERTS`, `NODE_TLS_REJECT_UNAUTHORIZED`, `SSL_CERT_FILE`, `SSL_CERT_DIR`, `CODEX_CA_CERTIFICATE`; where a child finds its config or home: `HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `GH_CONFIG_DIR`; `EDITOR`, `VISUAL`, `PAGER`, `SSH_ASKPASS`; the shell's `BASH_ENV`, `ENV`, `ZDOTDIR`, `SHELLOPTS`, `BASHOPTS`, `PS4`; `PYTHONPATH`, `PYTHONSTARTUP`, `PYTHONHOME`, `PERL5OPT`, `PERL5LIB`, `PERLLIB`, `RUBYOPT`, `RUBYLIB`; and every name starting `LD_`, `DYLD_`, `GIT_`, `npm_config_` or `COREPACK_`. A refused name is skipped and reported with its file, as proxies and provider base URLs already were. If your folder's `.env` or `.env.local` set one of these (a `GIT_AUTHOR_NAME`, a `NODE_OPTIONS=--max-old-space-size=...`, a corporate `NODE_EXTRA_CA_CERTS`), set it in the shell, `~/.flow-state/.env`, or a `--dotenv` file instead: those stay unrestricted (FIX-3200).
- a6f5a11: `executeDevCommand` takes `devtool: false`, for a command that serves its app's pages through `fsdev dev` and shows its users no DevTool: no DevTool port, no DevTool address in the pages, and the anonymous debug surface and verbose tracing stay off on loopback too (FIX-3152).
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

- 238cc5c: Every app on the kit can serve a network behind a password sign-in, from the app host itself (FIX-3198).

  - **`<app> start` off loopback needs a password hash.** Set `<APP>_PASSWORD_HASH` (the app name upper-cased, `-` as `_`; `MY_APP_PASSWORD_HASH` for `my-app`) where the app is started, and `start` signs callers in on its one port: a page goes to `/sign-in`, the flow API and a WebSocket get 401 without the session cookie, and `GET /healthz` and the sign-in routes answer without one. With no hash, `start --host 0.0.0.0` (any host that isn't loopback) exits 2 before anything listens, whatever the app's resolver; there is no override. A hash turns the sign-in on for a loopback `start` too, and one that doesn't read exits 2. Behind the sign-in the network guard still runs: a flow on the default resolver is refused off loopback (exit 2, naming it).
  - **The other three variables**: off loopback, plain HTTP is refused unless `<APP>_SECURE_COOKIE=1` (HTTPS ends in front; the cookie is marked `Secure`) or `<APP>_ALLOW_HTTP=1` (a network you trust). `<APP>_TRUST_PROXY=1` says a reverse proxy on the same machine forwards every request: failed sign-ins count against its `X-Forwarded-For` hop, and a loopback `start` answers the public `Host` header the proxy keeps (without it, such requests get 403, and `start` says so when it starts). `serve({ signIn })` with a sign-in made with `trustProxy` lifts the loopback Host check the same way; `SignIn` gains a `trustProxy` field. All four are read only from the environment the app was started with, never a folder's `.env`.
  - **A restart signs no one out.** The session cookie is named per app folder and lasts seven days; when the app restarts itself (a Settings save), the cookie still works.
  - **`<app> hash-password`** is now a built-in of every app on the kit: it reads a password (at least 10 characters) on stdin and prints the hash. An app's own command can no longer take that name. `teammates hash-password` works as before.
  - **Removed: `createAppCli({ loopbackOnly })`.** Passing it throws, naming `<APP>_PASSWORD_HASH`. Teammates' `start` off loopback now refuses (exit 2) naming `TEAMMATES_PASSWORD_HASH` rather than pointing at `teammates serve`; `teammates serve` is unchanged.
  - **`signInVariables(app)` and `sessionCookie(app, folder)`** (`@flow-state-dev/app/host`) give an app's four variable names and its session cookie's name, for a command beside `start` that serves the same sign-in.
  - **`runAppHost({ signIn })`** (`@flow-state-dev/app/host`) signs callers in on every port the host opens, and `serve({ signIn })` (`@flow-state-dev/node`) runs a `createSignIn` sign-in on the server's own port, ahead of every request and upgrade but the health check. Neither names a principal: the app's resolver behind it still does, and should answer from a constant or the operator, never from the request.
  - **`fsdev serve`** now serves through the app kit's host. Its flags, defaults (`$HOST` then `0.0.0.0`, `$PORT` then `3000`), network rule and exit codes are unchanged; its start-up lines now list the config's flows and print `Data: config: <path>`.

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
- Updated dependencies [0b8c802]
- Updated dependencies [1c8d8c7]
- Updated dependencies [b4dd8ff]
- Updated dependencies [8df268c]
- Updated dependencies [ebbfe5f]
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
- Updated dependencies [ec17d9d]
- Updated dependencies [f18e4cd]
- Updated dependencies [95895e4]
- Updated dependencies [8c9c68e]
- Updated dependencies [ae65366]
- Updated dependencies [3552710]
- Updated dependencies [ae65366]
- Updated dependencies [fde45a5]
- Updated dependencies [06edd17]
- Updated dependencies [bc0c1a9]
- Updated dependencies [e5237cf]
- Updated dependencies
- Updated dependencies [37bebff]
- Updated dependencies [b184af8]
- Updated dependencies [044eadf]
- Updated dependencies [187964b]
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
- Updated dependencies [5818e2e]
- Updated dependencies [09f5364]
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
- Updated dependencies [45e409f]
- Updated dependencies [dda56eb]
- Updated dependencies [0fbd956]
- Updated dependencies [1768743]
- Updated dependencies [187964b]
- Updated dependencies [b513c6a]
- Updated dependencies [08247ca]
- Updated dependencies [6488ec2]
  - @flow-state-dev/core@0.8.0
  - @flow-state-dev/app@0.1.0
  - @flow-state-dev/engine@0.8.0
  - @flow-state-dev/store-sqlite@0.6.1
  - @flow-state-dev/workspace@0.7.0
  - @flow-state-dev/claude-code@0.6.0
  - @flow-state-dev/cursor@0.5.0
  - @flow-state-dev/node@0.5.0
  - @flow-state-dev/devtool@0.5.1
  - @flow-state-dev/testing@0.4.2

## 2.0.0

### Minor Changes

- 59e8192: A worktree's long-running process (a dev server, say) belongs to the workspace host now, and one user's runs can work in the live checkout (FIX-2251).

  - **Host processes.** `localWorkspaceHost({ processes })` declares the commands a host may run in its worktrees, by name: `{ dev: { command: ["pnpm", "dev"], port: true, pass: [...] } }`. `host.startProcess(target, name)` starts one in a worktree the host lists, in a process group of its own, on a free loopback port it is told as `PORT`, with its output in a log. It keeps running after the caller (and the host process) ends, until `host.stopProcess(target, name)` or the worktree's removal. Its environment is the host's child environment plus the names `pass` lists, never the server's whole environment. `host.processes()` lists what runs, from a registry under the host's root, so a restarted host and `fsdev worktrees` see it; a process that ended, or whose id now names another process, is dropped. A name the host does not declare is refused, `undeclared-process`.
  - **Removal stops them first.** `host.remove` stops the worktree's processes (SIGTERM, then SIGKILL) once every refusal check has passed, then removes the worktree. A refused removal stops nothing.
  - **`fsdev worktrees <root> --serve <dir> --name <name>`** starts the process a host on that root declared, and **`--stop <dir> --name <name>`** ends it. The listing shows each worktree's processes with their port and log, and `--json` adds them as `processes`.
  - **The live checkout.** A run source can answer `{ kind: "repo", repo, live: true }` for a repository the host lists: the run works in that checkout itself, with no worktree and no branch cut. It is refused while the checkout is on a preview branch (`preview-on`), and `host.remove` refuses the checkout (`live-checkout`). `projectWorkspace`'s checkout entries take `live: { userId }`, naming the one user whose runs work there, matched on the run's verified user; every other user still gets a worktree. The preview build is refused, `checkout-in-use`, while a run holds the checkout in use.
  - **The turn's brief.** A harness session's place carries the session's verified `userId`, and `HarnessSessionWorkspace.processes(place)` names what the host runs where the session works, with its address, in each turn's brief.
  - **`stopProcessGroups` and `signalProcessGroup`** are exported from `@flow-state-dev/workspace`; the local bash sandbox stops its background jobs through them.

  Docs: apps/docs/docs/reference/cli.md (`fsdev worktrees --serve`, `--stop`, and the processes in the listing) and apps/docs/docs/reference/harness-runs.md (host-owned processes, and the live checkout)

- a79076d: Root exports nothing imports are removed from `@flow-state-dev/fsdev` (FIX-3099): `program`, `resolveBlock`, `isBlockDefinition`, `resolveFlow`, `discoverFlows`, `getSearchedDirs`, `isFlowInstance`, `declaredDevtoolConfig`, `parseInputArg`, `formatOutput`, the `register*Command` functions, `executeGenCommand`, `executeServeCommand`, `executeChatCommand`, `executeWorktreesCommand`, `resolveGenerator`, `GENERATOR_SUBPATH`, `DEVTOOL_URL_META`, and the types `DiscoverFlowsOptions`, `FlowImportFailure`, `BlockExecResult`, `GenCommandOptions`, `GenResult`, `FlowRunResult`, `FlowEvent`, `ChatCommandOptions`, `ParsedInput`, `FlowActionTarget`, `ChatRenderer` and `WorktreesCommandOptions`. Run the `fsdev` command for what they did. The root keeps `loadFsdevConfig`, `locateConfig`, `executeDevCommand`, the `EXIT_*` codes, the generator contract types `FsdevGenerator` and `GeneratedModule` (a package exports its generator on `./fsdev-gen`), and the next-steps block (`CANONICAL_NEXT_STEPS`, `renderNextSteps`, `assertCanonicalNextSteps`).
- c8a703f: One preview of every in-flight branch, in the repository's primary checkout (FIX-2905).

  - **`fsdev worktrees <root> --preview`** moves the primary checkout to a local-only `preview/<user>` branch, resets it to a fresh fetch of `main` (`--base`), and merges each in-flight branch: those listed in `git config preview.branch`, then each worktree under the root, less any whose work merged. Uncommitted edits in the primary are kept; a rebuild stops rather than overwrite one.
  - **Each branch left out is named, with why:** it holds a commit made on the preview (cut from the preview, not from `main`), it changes a lockfile (install owed; `--opt-in <branch>` brings it in with the app stopped, and the tool never installs), its checks (`--checks`, `;`-separated) are red at its tip, it conflicts with what merged before it, or the merged tree doesn't boot with it in.
  - **The boot:** `--boot <module>` names a module whose `PREVIEW_BOOTS` export lists the apps to boot on the merged tree, each on a free port with a scratch folder for its store. The module is read once the primary holds the fresh base, so a branch that breaks it can't stop the next build; one that can't be read is reported and the build goes on unbooted. When the combination fails to load, the branch that breaks it is found by merging one at a time; when the base alone doesn't load, no branch is blamed and the preview stays where it was.
  - **One writer.** A second build while one runs is refused, naming who holds it and since when. A rebuild is refused while the preview holds a commit no listed branch and no build made. `--preview --status` reports the last build against the branches now, and changes nothing.
  - The branch the primary was on when the preview turns on is added to `preview.branch`, so it stays in flight with no checkout holding it.
  - Only green check results are kept by tip; a red or timed-out one runs again next build.
  - From code: `buildPreview` and `previewStatus`, with `PreviewBoot`, `PreviewOptions`, `PreviewReport`, `PreviewLeftOut`, `PreviewLeftOutReason` and `PreviewStatus`; and `remoteDefaultBranch(root, repository)`, the pinned remote's default branch as the remote names it now (`origin/main`), or `undefined` when the repository pins no remote; it throws when the remote doesn't answer. It never reads `origin/HEAD`, which any worktree can repoint.
  - A conflict git's recorded resolutions replay is committed only when each file holds what a merge made on the preview holds; a resolution planted in the shared `rr-cache` leaves the branch out as a conflict.

  Docs: packages/workspace/README.md (the preview: `buildPreview`, `previewStatus` and their types; `remoteDefaultBranch`) and packages/fsdev/README.md (`fsdev worktrees --preview` and its options)

- a29ccea: Removing a worktree can now take the agent state Cursor and Claude Code kept for its path (FIX-2252).

  - **`onRemoved` on `localWorkspaceHost` and `localRepoWorkspaceHost`.** A list of hooks `remove` calls with the removed directory, after git has removed it and while it still holds the place. `RemovedWorktree` gains `leftBehind: { path, reason }[]`: what a hook could not take, and any hook that threw. A hook never fails a removal that already happened. `removeMergedWorktrees` reports each removed worktree's `leftBehind`.
  - **`cursorStateRemover({ env? })`** from `@flow-state-dev/cursor`: deletes the agent store Cursor's SDK names for that exact path (and for the short link a deep path reached Cursor through), the transcripts of that store's agents, and the link. A path that flattens to the same project folder (`/a/b` and `/a-b`) keeps its state. `env` is the environment the runs get; their `HOME` is where the store is. Default: this process's environment.
  - **`claudeCodeStateRemover({ env? })`** from `@flow-state-dev/claude-code`: deletes Claude Code's project folder for the path (under `CLAUDE_CONFIG_DIR`, or `.claude` in `HOME`) only when every transcript in it ran in that path or below it. A folder that another path's transcripts share, or one with no transcript that says, is kept and named as left behind.
  - **`fsdev worktrees --remove` and `--remove-merged`** register both removers, under the account's own home, and print each `left behind` path with its reason.
  - Codex keeps its sessions by date rather than by path, so it has no remover. A worktree removed with plain `git worktree remove` keeps its state.

  Docs: apps/docs/docs/reference/harness-runs.md (what removing a worktree takes for each harness, and how a host registers `onRemoved`), and the CLI reference for `fsdev worktrees` (`--remove` reports anything left behind).

- 2df01e0: Reclaim worktrees whose work has merged (FIX-2904). `fsdev worktrees <root> --remove-merged` removes every worktree a workspace host made whose branch has merged, keeping the branch so a later run can cut the worktree again, and lists every worktree it keeps with the reason. `--dry-run` says what it would remove and removes nothing; `--gh <path>` names the `gh` it asks GitHub with.

  A worktree is removed only on proof: its branch has a commit of its own past where it was cut, no pull request on it is open, and either a merge commit on the default branch brought its tip in, or a pull request on it merged into the default branch with nothing past its head. Everything else stays: a worker that has just started, a branch cut at another branch's tip, commits added after the merge, a fast-forward merge (it leaves no merge to see), uncommitted changes, a worktree a run is using, the directory the command runs from. Nothing is fetched. A merge commit counts only if it is on the default branch's tip as GitHub reports it, or as the remote does when GitHub can't be read; for a host's clone, the tip its last fetch recorded. The repository's own `origin/main` is never trusted, since any run's worktree can move it. A tip the repository hasn't fetched yet proves nothing. With neither GitHub nor the remote answering, nothing is removed, and the output says how many it couldn't read.

  From code, `@flow-state-dev/workspace` exports `workMerged` (the proof, per branch), `mergeTarget` (what a host's repository is judged against) and `removeMergedWorktrees` (the sweep over a host's `list` and `remove`). New branches a host cuts now keep a reflog entry for where they were cut, which the proof reads.

  Docs: packages/workspace/README.md (a "Removing merged worktrees" section: `workMerged` with `WorkMergedOptions` and the `MergedProof` it returns, including each `UnmergedCode`; `mergeTarget` and its `MergeTarget`; `removeMergedWorktrees` with `RemoveMergedOptions`, its `RemoveMergedReport` and each `SweptWorktree`), and the fsdev command reference for `fsdev worktrees --remove-merged`, `--dry-run` and `--gh`.

### Patch Changes

- Updated dependencies [ffaee03]
- Updated dependencies [837c908]
- Updated dependencies [7fc2a86]
- Updated dependencies [bc19c3d]
- Updated dependencies [a773670]
- Updated dependencies [c5e6759]
- Updated dependencies [60c2c3f]
- Updated dependencies [d9bf42c]
- Updated dependencies [59e8192]
- Updated dependencies [b6cbda2]
- Updated dependencies [1bf85a9]
- Updated dependencies [2a694b8]
- Updated dependencies [990ebc5]
- Updated dependencies [4019a0d]
- Updated dependencies [bad8114]
- Updated dependencies [a31b3ec]
- Updated dependencies [cd7d286]
- Updated dependencies [c502c54]
- Updated dependencies [35dd5bc]
- Updated dependencies [2b53ca2]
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
- Updated dependencies [7ffd582]
- Updated dependencies [bd13d50]
- Updated dependencies [9937129]
- Updated dependencies [3a21218]
- Updated dependencies [a5be901]
- Updated dependencies [d845fdc]
- Updated dependencies [eb0661f]
- Updated dependencies [df943f1]
- Updated dependencies [a9b3497]
- Updated dependencies [023a3d4]
- Updated dependencies [c9e90c3]
- Updated dependencies [a79076d]
- Updated dependencies [73b98c3]
- Updated dependencies [b0b9aa1]
- Updated dependencies [a526595]
- Updated dependencies [9b9ca55]
- Updated dependencies [c67075e]
- Updated dependencies [8950097]
- Updated dependencies [019b156]
- Updated dependencies [b8bc878]
- Updated dependencies [81387f7]
- Updated dependencies [3925920]
- Updated dependencies [572d549]
- Updated dependencies [fad96df]
- Updated dependencies [9b18dd4]
- Updated dependencies [fad1db5]
- Updated dependencies [0103b70]
- Updated dependencies [d75ab56]
- Updated dependencies [a763ebb]
- Updated dependencies [896bb14]
- Updated dependencies [61dc2da]
- Updated dependencies [ee2d624]
- Updated dependencies [2450cfb]
- Updated dependencies [3cc2bc2]
- Updated dependencies [409cd9f]
- Updated dependencies [4d46510]
- Updated dependencies [2f1597b]
- Updated dependencies [bb38c77]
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
- Updated dependencies [6968618]
- Updated dependencies [6a33d3f]
- Updated dependencies [7a70d2e]
- Updated dependencies [7a6b090]
- Updated dependencies [aec3d83]
- Updated dependencies [c51d3e6]
- Updated dependencies [93781d9]
- Updated dependencies [60ea736]
- Updated dependencies [e6236d8]
- Updated dependencies [923f1f6]
- Updated dependencies [9930b5e]
- Updated dependencies [a8c9519]
- Updated dependencies [83a3f9d]
- Updated dependencies [096f58d]
- Updated dependencies [e2837fe]
  - @flow-state-dev/core@0.7.0
  - @flow-state-dev/claude-code@0.5.0
  - @flow-state-dev/cursor@0.4.0
  - @flow-state-dev/engine@0.7.0
  - @flow-state-dev/workspace@0.6.0
  - @flow-state-dev/store-sqlite@0.6.0
  - @flow-state-dev/testing@0.4.1
  - @flow-state-dev/devtool@0.5.0
  - @flow-state-dev/node@0.4.1

## 1.0.0

### Patch Changes

- 819c2a5: **Breaking:** `getAssetPath()` is renamed `getDevToolAssetPath()`, so the name no longer means two things across published packages (FIX-2449). `getAssetPath()` stays the name an app package exports for `fsdev dev --app`. No deprecated alias. `fsdev`'s optional peer on `@flow-state-dev/devtool` is now a caret range on this release, so an older DevTool no longer satisfies it.

  Docs: packages/devtool/README.md (the `getAssetPath(): string` section and its example become `getDevToolAssetPath()`)

- 44b199d: FIX-2805: Every host now refuses to serve an app that still trusts `body.userId`, on any `NODE_ENV`, including when it is unset. `serve()` throws before listening on a non-loopback host, and a flow registered after that still gets a 500. Lambda, Next, and Vercel do the same on each request. The 500 body is `Internal server error`; the flow kinds are logged once. A loopback bind (`127.0.0.1`, `localhost`) is unchanged. `allowUnauthenticated: true`, and `fsdev serve` / `fsdev dev --allow-unauthenticated`, is the override.

  A network `serve()` initializes stores before the port opens, so `/healthz` is not up during that cold start.

  Docs: packages/node/README.md (the quick start `await serve(flowState)` and `await serve(flowState, { pushSecret })` throw on the default host `0.0.0.0` unless every flow has a resolver or the call passes `host: "127.0.0.1"` or `allowUnauthenticated: true`; the network-bind section should say `serve()` runs the check itself, keeps checking after `register()`, and that Lambda, Next, and Vercel return a generic 500 with the kinds only in the log), apps/docs/docs/server/host-adapters.md (`await serve(flowstate, { basePath: "/flows" })` needs a resolver or a loopback host), apps/docs/docs/configuration/client.md (the `serve(flowstate, { basePath: "/flows" })` comment, same), apps/docs/guides/deployment.md (a hand-written `serve()` runs the same guard as `fsdev serve`), apps/docs/guides/realtime.md (`serve(flowstate, { pushSecret })` needs a resolver or `host: "127.0.0.1"`). `apps/docs/docs/workforce/overview.md` already sets `resolvePrincipal`, so that `serve(flowState, { port: 3000 })` sample keeps working.

- 3973e1f: An idle view stops re-reading on changes that can't touch what it shows (FIX-2695).

  - **client:** `client.live` with `topicsFromResult` now applies a result's `hears` (a view's answer, from `client.view`): a notice under the answer's topics that its hearings don't admit reads nothing. `LiveResult` gains an optional `hears`. Before, only `useView` applied it; a screen that passed `client.view`'s answer to `client.live` re-read on every notice under the topics, including each chunk of a reply streaming in the session.
  - **client:** when a live read's answer names new topics, it subscribes them before it lets go of the old ones, so a client whose only subscription is that live read keeps its socket instead of closing it and opening another.
  - **engine:** a view that reads a session's state hears only that session's `state` notices. A reply streaming in the session (`items`, `request`) and a request stamping the session record (`run`) no longer wake it. A view that reads the session itself (its items, metadata, window or journal, or another session through the request host) still hears every kind but `resource` and `board`.
  - **engine:** `publishScopeChange` is exported from `@flow-state-dev/engine/host`, for a host that writes a scope's state outside a run.
  - **fsdev:** `fsdev run --seed-session` on an existing session publishes a `state` notice on that session, so a live view that read its state reads again.

  Docs: none for users beyond the client reference's `client.live` entry (`hears` on a `topicsFromResult` result), if it lists `LiveResult`'s fields.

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
- Updated dependencies [a27cf26]
- Updated dependencies [77a6c9b]
- Updated dependencies [5e55476]
- Updated dependencies [81b1693]
- Updated dependencies [abed271]
- Updated dependencies [aa28006]
- Updated dependencies [e3ca793]
- Updated dependencies [7a2bb7e]
- Updated dependencies [ad80d4e]
- Updated dependencies [9d8f2be]
- Updated dependencies [0b56b1c]
- Updated dependencies [e505adf]
- Updated dependencies [98b888d]
- Updated dependencies [819c2a5]
- Updated dependencies [8523060]
- Updated dependencies [5b2bd16]
- Updated dependencies [819c2a5]
- Updated dependencies [fe85f56]
- Updated dependencies [8dfcb2e]
- Updated dependencies [091078d]
- Updated dependencies [f89e8a5]
- Updated dependencies [a06ad2d]
- Updated dependencies [ec679dd]
- Updated dependencies [78daf33]
- Updated dependencies [4394069]
- Updated dependencies [5f1c26a]
- Updated dependencies [7ddae5c]
- Updated dependencies [44b199d]
- Updated dependencies [5549fd1]
- Updated dependencies [cf185b3]
- Updated dependencies [58db1c3]
- Updated dependencies [c7ce9ff]
- Updated dependencies [c487501]
- Updated dependencies [95d9686]
- Updated dependencies [1600ca1]
- Updated dependencies [6b360fa]
- Updated dependencies [3973e1f]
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
- Updated dependencies [3ef3979]
- Updated dependencies [3ef3979]
- Updated dependencies [3ef3979]
- Updated dependencies [8d4dd64]
- Updated dependencies [42980e4]
- Updated dependencies [030eb14]
- Updated dependencies [f9daf5a]
- Updated dependencies [de09b77]
- Updated dependencies [2e7c92f]
- Updated dependencies [c82adfa]
- Updated dependencies [aa45e92]
- Updated dependencies [6b68a97]
- Updated dependencies [546603f]
- Updated dependencies [4a6643c]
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
- Updated dependencies [5ce9228]
- Updated dependencies [7a2bb7e]
- Updated dependencies [298aae0]
- Updated dependencies [13e3970]
- Updated dependencies [ec1fdf9]
- Updated dependencies [1970b12]
- Updated dependencies [c36ffa0]
- Updated dependencies [23bac7e]
- Updated dependencies [1f46aaf]
- Updated dependencies [89b40bc]
- Updated dependencies [b5b52b9]
- Updated dependencies [d0e892d]
- Updated dependencies [ee91375]
  - @flow-state-dev/core@0.6.0
  - @flow-state-dev/engine@0.6.0
  - @flow-state-dev/store-sqlite@0.5.0
  - @flow-state-dev/devtool@0.4.0
  - @flow-state-dev/node@0.4.0
  - @flow-state-dev/workspace@0.5.0
  - @flow-state-dev/testing@0.4.0

## 0.5.0

### Minor Changes

- 7871b26: `fsdev` now loads `fsdev.config.ts` / `fsdev.config.mts` itself on any Node 22, so the config and the files it imports use extensionless relative imports (`./src/flows/chat/flow`) and your `tsconfig` path aliases (`@/...`) like the rest of the app, with no tsx, no `allowImportingTsExtensions` and no Node 22.18 requirement; `jiti` is now a runtime dependency, and `fsdev.config.js` / `.mjs` load with a plain Node import as before (FIX-2451). The app's runtime lives in one file: default-export `createFlowState(...)` from `fsdev.config.ts`, which both `fsdev` and the app's route import, and mount it in Next.js with one optional catch-all route, `src/app/api/flows/[[...path]]/route.ts` exporting `GET, POST, PATCH, DELETE` from `createNextHandler`, which also answers the bare `/api/flows`.

  Docs: apps/docs/docs/getting-started/quick-start.md, apps/docs/docs/getting-started/your-first-flow.md, apps/docs/docs/getting-started/installation.md, apps/docs/docs/getting-started/project-structure.md, apps/docs/docs/getting-started/setting-up-models.md, apps/docs/docs/getting-started/existing-project.md, apps/docs/docs/cli/configuration.md, packages/cli/README.md, packages/next/README.md

### Patch Changes

- c67aa49: `fsdev run` says why an `intent/*` model has nothing to resolve to when no `fsdev.config.*` is found (FIX-2451). After the run's error, stderr names the directory searched, says that the file which calls `createFlowState` is not read, and points at default-exporting `createFlowState(...)` from `fsdev.config.ts` or passing `--config <path>`. `--quiet` suppresses it. Runs that load a config, and failures of any other kind, are unchanged.

  `@flow-state-dev/core` now throws that resolver failure as `UnresolvedIntentError`, a `FlowError` with `code: UNRESOLVED_INTENT_CODE` (`"unresolved_intent"`) and `details.intent`, so callers can recognise it without matching the message. Both are exported from the `@flow-state-dev/core/errors/unresolved-intent-error` subpath, not the package root. The message is unchanged.

- Updated dependencies [73f8352]
- Updated dependencies [531bf32]
- Updated dependencies [a124a8e]
- Updated dependencies [05a7022]
- Updated dependencies [c67aa49]
- Updated dependencies [4d3f49e]
- Updated dependencies [a1386ea]
- Updated dependencies [46e4297]
- Updated dependencies [d3eaa00]
- Updated dependencies [f1e6315]
- Updated dependencies [45c158b]
- Updated dependencies [bc65135]
- Updated dependencies [65ee4c5]
- Updated dependencies [dabee4a]
- Updated dependencies [da4a4bb]
- Updated dependencies [5f569fd]
- Updated dependencies [844a4f9]
  - @flow-state-dev/workspace@0.4.0
  - @flow-state-dev/engine@0.5.0
  - @flow-state-dev/core@0.5.0
  - @flow-state-dev/store-sqlite@0.4.0
  - @flow-state-dev/devtool@0.3.2
  - @flow-state-dev/node@0.3.0
  - @flow-state-dev/testing@0.3.2

## 0.4.0

### Minor Changes

- cc0ab62: Choose where a coding session starts, and remove what it left on disk (FIX-2419).

  - `@flow-state-dev/workspace`: a `baseRef` naming a pinned remote's branch (`origin/main`) in a listed repository is fetched before the cut, and refused as `remote-unreadable` when the fetch fails. `PlaceRequest.existing` checks a branch out instead of cutting one, making it from the remote's when absent (`no-such-branch` when there is none). `localWorkspaceHost` gains `list()` and `remove(target, { deleteBranch?, force? })`, the one removal path, which refuses uncommitted work (`uncommitted-work`), a place mid-provision (`place-busy`) and, unless forced, deleting a branch that holds the only copy of a commit, or removing a detached HEAD that does (`unique-commits`). `pullRequestHead` resolves a same-repository pull request to its head branch. `occupyWorktree` holds a worktree in use (`<dir>.lock`), and `remove` refuses one a run holds (`in-use`); `checkedOutBranch` reads the branch a worktree is on.
  - `@flow-state-dev/harness-manager`: harness session state gains `start` (`{ base } | { branch } | { pullRequest } | { worktreeOf }`, fixed at create like `model`) and a server-owned `workspace` record. `HarnessSessionWorkspace.provision(place, { start })` may return `{ path, branch }`; the turn-end pull-request check reads the recorded branch. A `removeWorktree` action, refused while a turn runs, calls the workspace's optional `remove`. `resolveHarnessSessionStart` maps a start to a workspace host's request. `{ worktreeOf: sessionId }` attaches a session to another session's worktree and branch: refused at create (404) when that worktree isn't there in the caller's tenant and at its turn when it isn't in the user's own list of worktrees, each turn holds the same in-use lock as the owner's, only the owner may `removeWorktree`, and an attached turn that leaves the worktree on another branch is recorded as failed. The workspace record carries `owner`.
  - `@flow-state-dev/fsdev`: `fsdev worktrees <root>` lists a workspace host's worktrees and removes one with `--remove`.

### Patch Changes

- e0daf6e: Stores profiles take a `bus` slot: a change bus that carries notices that something under a session, user or org changed (`ChangeBus`, `ChangeNotice`, `BusTopic`, `createInMemoryBus`). Every request and session write publishes on its session's topic, through `withChangeBus`, which `resolveStores`, `createFlowState`, `runAction`, BullMQ's job processor and `fsdev run` / `chat` apply. The session stream (`GET /sessions/:id/stream`) now reads when a notice wakes it, at most once a second; on a bus that crosses processes it reads nothing while the session is idle. The in-memory bus, the default and the only one that ships today, keeps the once-a-second read as well, so nothing changes for a deployment that sets no `bus`. A `bus` adapter declares `"bus"` in its capabilities and resolves `{ bus }`. `@flow-state-dev/contracts` (re-exported by core) adds `ChangeKind` and the wire topic constructors `topic.session(id)`, `topic.user()` and `topic.org()` (FIX-2426).
- Updated dependencies [e0daf6e]
- Updated dependencies [70f09b5]
- Updated dependencies [b9e6dd0]
- Updated dependencies [151309c]
- Updated dependencies [9a355b2]
- Updated dependencies [488b203]
- Updated dependencies [824ce87]
- Updated dependencies [cc0ab62]
- Updated dependencies [7d92efe]
- Updated dependencies [387bee2]
- Updated dependencies [8469809]
- Updated dependencies [6c4a3b3]
- Updated dependencies [cb395b2]
- Updated dependencies [cc0ab62]
  - @flow-state-dev/engine@0.4.0
  - @flow-state-dev/core@0.4.0
  - @flow-state-dev/devtool@0.3.1
  - @flow-state-dev/workspace@0.3.0
  - @flow-state-dev/node@0.2.1
  - @flow-state-dev/store-sqlite@0.3.1
  - @flow-state-dev/testing@0.3.1

## 0.3.0

### Minor Changes

- b75c1ed: `fsdev run` and `fsdev chat` now run as whoever the app's resolver names (new `FlowState.resolveInProcessPrincipal`, with `source: "cli"` reserved for it), stop with exit 2 before writing anything when that resolver or a seat's pin refuses the terminal (a `--session` owned by another user or organization now also exits 2 instead of 1), and take `--org`/`--user` to name the identity locally (FIX-1551).
- ad5df6f: Durable execution is on by default wherever stores persist (FIX-2063). `createFlowState` over filesystem, SQLite or Postgres stores now installs the checkpoint durability provider without `durable: true`; over in-memory stores it still installs none unless `durable: true` is set. `resolveDurabilityProvider({ stores, durable })` exports the rule for hosts that build `createFlowApiRouter` or call `runAction` themselves, and the in-memory checkpoint and suspension stores declare `persists: false`.

  `ctx.suspend()` on a host without durable execution now throws an error that names the rule and the setting to change, instead of "requires a DurabilityProvider". The durability sweeper arms for a pending stop's deadline as it does for a wait's, and reads the store's deadlines once at start.

  A no-config `fsdev run` now writes to `.fsdev/data/fsdev.db` (the SQLite file `fsdev dev` reads) instead of JSON files under `.fsdev/data`, and runs as `devuser`, the DevTool's default user (exported as `DEFAULT_LOCAL_USER_ID` from `@flow-state-dev/core`), instead of `cli-user`. `fsdev run` and `fsdev chat` use `devuser` as the default user with a config too. A run that stops for a person exits 0 with a `suspended` NDJSON event, `result.suspended` in `--capture`, and a waiting report on stderr. The no-config `fsdev dev` router is durable and sweeps. `--store filesystem` on `fsdev run` and `fsdev dev` keeps the JSON-file store, single-process.

  **Migration.** An app on persisting stores that never set `durable` now:

  - writes a checkpoint at every step of every sequencer (sequencers already default to `durable: true`),
  - resumes a request that crashed instead of rerunning it,
  - holds a raw `ctx.suspend()` until it is answered, where it used to fail the request,
  - runs the durability sweeper wherever it serves a router: a lease and a scan of pending stops on each tick, even when nothing waits.

  Set `durable: false` on `createFlowState` to keep the old behavior. Sessions a no-config `fsdev run` wrote as JSON files are not read by the SQLite default; pass `--store filesystem` to read them. Scripts that look up CLI sessions by `cli-user` should use `devuser`, or pass `--user cli-user`.

- 211679a: New core block kind: `evaluator` (FIX-1554). It asks an evaluation model typed questions (`choice`, `score`, `boolean`) and returns typed answers, with the model's confidence when it reports one. Model strings resolve through your existing providers and gateways; models that can only generate are refused before any call. `BlockKind` and the trace's `blockKind` gain `"evaluator"`: code that switches on block kind should handle it. `ai` minimum raised to the first release with evaluation. `@ai-sdk/typesafe-ai` is an optional peer. `ModelResolver` gains an optional `resolveEvaluationModel`; a custom resolver without it runs generators as before and refuses evaluator model strings. Evaluation through Vercel's AI Gateway needs `@ai-sdk/gateway` 4.0.85 or later. `@flow-state-dev/testing` adds `mockEvaluationModel`.
- a600325: `fsdev gen` no longer depends on `@flow-state-dev/workforce`. It runs the generator a dependency of the app exports on a `./fsdev-gen` subpath (typed as `FsdevGenerator`), and `@flow-state-dev/workforce` now exports its generator there, so a Workforce app runs `fsdev gen` as before. `GenResult` reports `generator`, `entries`, `paths` and `summary` in place of the Workforce discovery lists, and `--root` defaults to the generator's own folder (FIX-1771).
- e9f9316: `fsdev gen` now finds the blocks in every package's `blocks/` folder and writes them to a new `packageBlocks` export, so `fsdev gen --check` reports a generated file that predates them as out of date (FIX-1459).
- 7da156e: Organization ids are now validated as well-formed, non-blank Unicode everywhere (resolver, `runAction`, dispatch, BullMQ jobs, schedules, `fsdev run --org`) and seat addresses escape any such id, while route segments are decoded exactly once on every host (`parseFlowRoute` now takes decoded segments, built from a raw URL by the new `decodePathSegments`), so escaped seat ids resolve on Next and Vercel and stored rows or queued jobs with a lone-surrogate org id are now refused (FIX-1757).
- 97894aa: A flow can check every new session's initial state with `session.createCheck`, refuse caller-seeded fields with `session.serverOwned`, and fix a field for a session's life by declaring it `.readonly()` in its session `stateSchema`; `listSessions({ state })` and the list route's `state.<field>` filter select sessions by a readonly field. On a flow that binds its sessions this way (a readonly field or a create check), an initial state that fails the `stateSchema` is refused on every path that creates a session; other flows keep it as sent. A dispatcher's `session: { key, state }` and a task dispatcher's `state` create the child session with that state. `ensureSessionRecord` now takes the create request beside the record it builds (FIX-1788).

### Patch Changes

- 204860e: `declaredDevtoolConfig(flowState)` is now exported: the `devtool` block (user and bearer) an app's `fsdev.config.*` declares, or `undefined` when the block is empty, exactly as `fsdev dev` reads it. A host that serves its own pages through `serve()` can hand the same config to them (FIX-1662).
- 7f892f6: `fsdev dev` gains `--app <package|dir>`, which serves an app's built pages at the root of the port beside the flow API and moves the DevTool to a port of its own, handing each page its address as the `fsdev-devtool-url` meta; and `--host` with `--allow-unauthenticated`, where a non-loopback host runs `fsdev serve`'s authentication check, refuses a config that hands its page a bearer token, and keeps the debug surface closed. `--port` now refuses a value that isn't a whole number, and `executeDevCommand` resolves with a handle to close the server (FIX-1770).
- 9cc903f: `fsdev dev --app` also takes the path of a package's module file, `locateConfig` is exported so a wrapping command finds the config the way `fsdev dev` does, and a `--watch` restart exits after at most 3 seconds instead of waiting on runs still going (FIX-1770).
- 83c48a7: `fsdev dev` gains `--watch`: the server restarts on the same port when a file the config loaded, or a file in the config's folder, is saved, and the pages open on it reload by themselves; a failed restart waits for the next save, and it binds loopback only. With `--app`, a package that also exports `getSourceRoot()` is served from that folder through the Vite its own install resolves, falling back to its built pages (FIX-1770).
- 82ec64e: `fsdev ui add a b c` installs every component in one shadcn call. It used to call shadcn once per component, so a later component that shared a dependency with an earlier one stopped at an overwrite prompt for the file the earlier call had just written (FIX-1655).
- 65ddb90: Each request's record now stores its action result (`output` as JSON, and/or `error`) with its final status, `listSessionRequests` returns it (the output with `includeResultOutput`), the DevTool task row reads it instead of reconstructing it from traces, and a run a completion hook failed after the action answered now reports that answer as `output` (including `fsdev run`'s result, where it was `null`) (FIX-1661).
- Updated dependencies [92b2b70]
- Updated dependencies [20aa58f]
- Updated dependencies [5d31955]
- Updated dependencies [bea14a0]
- Updated dependencies [15f7c6b]
- Updated dependencies [24afa6e]
- Updated dependencies [f8df86f]
- Updated dependencies [82eea02]
- Updated dependencies [e2c190e]
- Updated dependencies [0d55d46]
- Updated dependencies [1abab86]
- Updated dependencies [8e67ce5]
- Updated dependencies [920adc3]
- Updated dependencies [283fb2a]
- Updated dependencies [dd353e2]
- Updated dependencies [3221d05]
- Updated dependencies [58ffc93]
- Updated dependencies [f97b0ed]
- Updated dependencies [397cfa7]
- Updated dependencies [9f06d39]
- Updated dependencies [452b702]
- Updated dependencies [53b50f0]
- Updated dependencies [e4fb1f1]
- Updated dependencies [538cd1a]
- Updated dependencies [585b75b]
- Updated dependencies [3b5266a]
- Updated dependencies [2ffc03c]
- Updated dependencies [646f8d2]
- Updated dependencies [16a8dab]
- Updated dependencies [b75c1ed]
- Updated dependencies [698e06b]
- Updated dependencies [25ac53a]
- Updated dependencies [456fe85]
- Updated dependencies [6453d2c]
- Updated dependencies [62133c4]
- Updated dependencies [f282bcb]
- Updated dependencies [651c87e]
- Updated dependencies [9d02ac6]
- Updated dependencies [d5ce1e0]
- Updated dependencies [55c62a6]
- Updated dependencies [8dc242e]
- Updated dependencies [89af7db]
- Updated dependencies [85b2965]
- Updated dependencies [1355483]
- Updated dependencies [7d4158f]
- Updated dependencies [9490722]
- Updated dependencies [a3bfbc2]
- Updated dependencies [f6461ea]
- Updated dependencies [f469423]
- Updated dependencies [2c213b4]
- Updated dependencies [5492a77]
- Updated dependencies [6819520]
- Updated dependencies [099906a]
- Updated dependencies [ad5df6f]
- Updated dependencies [5902deb]
- Updated dependencies [2ce15c7]
- Updated dependencies [4f2e13e]
- Updated dependencies [211679a]
- Updated dependencies [dd80e01]
- Updated dependencies [2ce15c7]
- Updated dependencies [5181ddb]
- Updated dependencies [2969b30]
- Updated dependencies [a74429a]
- Updated dependencies [04ff39d]
- Updated dependencies [e71ea1a]
- Updated dependencies [60d1bf4]
- Updated dependencies [49d6397]
- Updated dependencies [bb1c224]
- Updated dependencies [a55d07f]
- Updated dependencies [7db4d13]
- Updated dependencies [9e3b823]
- Updated dependencies [df3de3b]
- Updated dependencies [42bfbe6]
- Updated dependencies [fe5df7d]
- Updated dependencies [423a405]
- Updated dependencies [08a9b05]
- Updated dependencies [57323b9]
- Updated dependencies [7da156e]
- Updated dependencies [8a55e23]
- Updated dependencies [01b29f0]
- Updated dependencies [712dc22]
- Updated dependencies [afb512f]
- Updated dependencies [430db1b]
- Updated dependencies [21ffcbb]
- Updated dependencies [f9995b1]
- Updated dependencies [5a55080]
- Updated dependencies [a7f1c41]
- Updated dependencies [3a6c910]
- Updated dependencies [80f6e25]
- Updated dependencies [2d2518b]
- Updated dependencies [c57890d]
- Updated dependencies [3cbab3a]
- Updated dependencies [3cbab3a]
- Updated dependencies [b2d2679]
- Updated dependencies [bb16f3a]
- Updated dependencies [849f6ec]
- Updated dependencies [028af6f]
- Updated dependencies [a965a50]
- Updated dependencies [008c63e]
- Updated dependencies [7f892f6]
- Updated dependencies [83c48a7]
- Updated dependencies [eb831f8]
- Updated dependencies [41638f3]
- Updated dependencies [311a6d5]
- Updated dependencies [7d4c413]
- Updated dependencies [27b198a]
- Updated dependencies [a64132b]
- Updated dependencies [db7df1c]
- Updated dependencies [0d6278e]
- Updated dependencies [968faa6]
- Updated dependencies [653549d]
- Updated dependencies [0abbcd9]
- Updated dependencies [d9d00a4]
- Updated dependencies [c6b2db9]
- Updated dependencies [6a3ecf5]
- Updated dependencies [839e915]
- Updated dependencies [711ed0e]
- Updated dependencies [72c5b17]
- Updated dependencies [02ee032]
- Updated dependencies [16bb676]
- Updated dependencies [65ddb90]
- Updated dependencies [47a02d0]
- Updated dependencies [e0f10e2]
- Updated dependencies [9083569]
- Updated dependencies [9510a03]
- Updated dependencies [0935a47]
- Updated dependencies [d2f77fc]
- Updated dependencies [0995afe]
- Updated dependencies [adbcf0b]
- Updated dependencies [d9d00a4]
- Updated dependencies [1027b98]
- Updated dependencies [1cfd80c]
- Updated dependencies [229de7a]
- Updated dependencies [4ca0e99]
- Updated dependencies [3b0161c]
- Updated dependencies [d86c7db]
- Updated dependencies [385d01e]
- Updated dependencies [fa7b22e]
- Updated dependencies [a4e626b]
- Updated dependencies [d1a4cab]
- Updated dependencies [d1a4cab]
- Updated dependencies [83cd9c2]
- Updated dependencies [3311cc2]
- Updated dependencies [2ab7ea2]
- Updated dependencies [7c9e932]
- Updated dependencies [637b6d5]
- Updated dependencies [60c8192]
- Updated dependencies [0503c38]
- Updated dependencies [8195995]
- Updated dependencies [71b0174]
- Updated dependencies [295e96a]
- Updated dependencies [8b8ba8d]
- Updated dependencies [97894aa]
- Updated dependencies [3c2ab06]
- Updated dependencies [334c1e3]
- Updated dependencies [64b3ed7]
- Updated dependencies [92a8b49]
- Updated dependencies [9ed6b29]
- Updated dependencies [9f32967]
- Updated dependencies [b7c523b]
- Updated dependencies [b7c523b]
- Updated dependencies [6bf61dc]
- Updated dependencies [b552b50]
- Updated dependencies [a021cd1]
- Updated dependencies [0d02bcf]
- Updated dependencies [c8c8b38]
- Updated dependencies [1f2dadd]
- Updated dependencies [cd180d7]
- Updated dependencies [6306a75]
- Updated dependencies [68b8957]
- Updated dependencies [e11764a]
- Updated dependencies [2c43888]
- Updated dependencies [872a088]
- Updated dependencies [9cd314d]
- Updated dependencies [9af8ce5]
- Updated dependencies [30aa133]
- Updated dependencies [912ae98]
- Updated dependencies [7052203]
- Updated dependencies [6e1a819]
- Updated dependencies [5f9980c]
- Updated dependencies [387f95c]
- Updated dependencies [0d6278e]
- Updated dependencies [407964a]
- Updated dependencies [5708f16]
- Updated dependencies [50edfd4]
- Updated dependencies [a26e426]
- Updated dependencies [69ba29c]
- Updated dependencies [d97031f]
- Updated dependencies [f741004]
- Updated dependencies [49d2aca]
- Updated dependencies [3c10d9d]
- Updated dependencies [ce8f765]
- Updated dependencies [96ff077]
- Updated dependencies [84cc226]
  - @flow-state-dev/core@0.3.0
  - @flow-state-dev/engine@0.3.0
  - @flow-state-dev/devtool@0.3.0
  - @flow-state-dev/store-sqlite@0.3.0
  - @flow-state-dev/testing@0.3.0
  - @flow-state-dev/node@0.2.0

## 0.2.0

### Minor Changes

- 17e9748: Workers can call custom tools written as files. A `blocks/` folder registers a block name for the workers that can see it — the app's own folder for everyone, a team's for that team, a worker's own for that one seat — and a worker's `tools:` resolves a name nearest first. Registering does not grant use: the worker still names the block. `fsdev gen` exports the per-seat map as `seatBlocks`, which `hireWorkforce` now takes.

  Migration: a worker kind that hand-declares the admission contract instead of composing `workerConfigSchema()` must add the new `seatTools` key, or it refuses its roster at startup naming that key (FIX-1416).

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

- 8bfb08c: `fsdev gen` now finds the TypeScript in a workforce tree's `resources/` folders and exports it as a fourth map, `resourceModules` (FIX-1388).

  **Your committed `workforce.gen.ts` goes stale on upgrade**, whether or not your tree has any `resources/` modules: the file gains the fourth map and a line of its header. `fsdev gen --check` stays red until you run `fsdev gen` and commit the result.

  `renderWorkforceCode` takes the discovered modules as a second argument.

### Patch Changes

- Updated dependencies [0f812c9]
- Updated dependencies [b597600]
- Updated dependencies [8faf08e]
- Updated dependencies [68fb69c]
- Updated dependencies [17e9748]
- Updated dependencies [0508765]
- Updated dependencies [795b550]
- Updated dependencies [9062055]
- Updated dependencies [802c053]
- Updated dependencies [6b8bfe4]
- Updated dependencies [3e43c96]
- Updated dependencies [4cd4f13]
- Updated dependencies [d49f255]
- Updated dependencies [1a3a009]
- Updated dependencies [8291951]
- Updated dependencies [b48158a]
- Updated dependencies [0056b97]
- Updated dependencies [f7e98d9]
- Updated dependencies [f25f03c]
- Updated dependencies [8bfb08c]
- Updated dependencies [c315362]
- Updated dependencies [68d836a]
- Updated dependencies [e4c443e]
- Updated dependencies [caffe1c]
- Updated dependencies [bff5e06]
- Updated dependencies [e4b6576]
  - @flow-state-dev/workforce@0.3.0
  - @flow-state-dev/core@0.2.0
  - @flow-state-dev/devtool@0.2.0
  - @flow-state-dev/engine@0.2.0
  - @flow-state-dev/testing@0.2.0
  - @flow-state-dev/store-sqlite@0.2.0
  - @flow-state-dev/node@0.1.3

## 0.1.2

### Patch Changes

- b56e7d1: Every package can be imported again: 0.1.1 shipped JavaScript whose relative imports were missing the file extensions Node's ESM resolver requires, so importing any 0.1.1 package failed with `ERR_MODULE_NOT_FOUND` (FIX-1431).
- Updated dependencies [b56e7d1]
  - @flow-state-dev/core@0.1.2
  - @flow-state-dev/devtool@0.1.2
  - @flow-state-dev/engine@0.1.2
  - @flow-state-dev/node@0.1.2
  - @flow-state-dev/store-sqlite@0.1.2
  - @flow-state-dev/testing@0.1.2
  - @flow-state-dev/workforce@0.2.1

## 0.1.1

### Patch Changes

- 2b728c2: Custom flow kinds and blocks now register from the file tree: `fsdev gen` walks `workforce/flows/workers/`, `workforce/flows/channels/` and `workforce/blocks/` and writes a committed module exporting the `kinds`, `channelKinds` and `blocks` maps that `hireWorkforce`, `channelInstances` and a task board already take, so adding one no longer needs a startup line (FIX-1357).
- Updated dependencies [7c52923]
- Updated dependencies [cee0c62]
- Updated dependencies [8270f00]
- Updated dependencies [efd4981]
- Updated dependencies [3c15e14]
- Updated dependencies [d195a90]
- Updated dependencies [33c8d10]
- Updated dependencies [2b728c2]
- Updated dependencies [a8e22c4]
- Updated dependencies [bbecd2d]
- Updated dependencies [23bc757]
- Updated dependencies [119936d]
- Updated dependencies [2f74e07]
- Updated dependencies [7986a48]
- Updated dependencies [8a1173a]
- Updated dependencies [70f787e]
- Updated dependencies [f9a3626]
- Updated dependencies [af6d6b9]
- Updated dependencies [d46fb72]
  - @flow-state-dev/core@0.1.1
  - @flow-state-dev/workforce@0.2.0
  - @flow-state-dev/devtool@0.1.1
  - @flow-state-dev/engine@0.1.1
  - @flow-state-dev/node@0.1.1
  - @flow-state-dev/store-sqlite@0.1.1
  - @flow-state-dev/testing@0.1.1

## 0.1.0

### Minor Changes

- b3e6e22: Initial release (FIX-1187).

### Patch Changes

- afcac3d: A flow declares its `cardinality` — `"singleton"` (the default: `myFlow()` is the one instance, addressed by its kind, and `myFlow({ id: "default" })` now throws) or `"collection"` (several configured copies, each registered under its own required `id`) — every address (the action, stream, resume, retry and continue routes, `fsdev run`, dispatchers, BullMQ jobs, MCP, webhook and schedule dispatch) is the exact instance id with no first-registered fallback, every session and request records its owning `flowId` and is refused when reached through another instance (`FlowInstanceBindingMismatchError`; `409 wrong-instance-session` / `wrong-instance-request` / `migration-required` on the routes), and SQLite and Postgres add a nullable indexed `flow_id` column with no backfill (FIX-1321, FIX-1322).
- Updated dependencies [67b4157]
- Updated dependencies [527c5ca]
- Updated dependencies [e2fda9d]
- Updated dependencies [4e562d0]
- Updated dependencies [afcac3d]
- Updated dependencies [3cbc411]
- Updated dependencies [b3e6e22]
- Updated dependencies [ce85e80]
- Updated dependencies [af40427]
- Updated dependencies [d7208f7]
- Updated dependencies [1b94521]
- Updated dependencies [5fa52aa]
- Updated dependencies [229da65]
- Updated dependencies [2c4b0f5]
- Updated dependencies [4054c64]
- Updated dependencies [fda9b15]
  - @flow-state-dev/core@0.1.0
  - @flow-state-dev/engine@0.1.0
  - @flow-state-dev/devtool@0.1.0
  - @flow-state-dev/store-sqlite@0.1.0
  - @flow-state-dev/node@0.1.0
  - @flow-state-dev/testing@0.1.0

## Pre-1.0 history

Captured from the project's pre-Changesets development log (root `changelog.md`,
deleted on FIX-653). Entries are listed newest-first.

### 2026-05-01 — `fsdev run` as primary CLI dev loop (FIX-490)

`fsdev run` now emits `[flow-state] *` runtime events to stderr by default at `info` level — action lifecycle, block lifecycle, retries, errors. New `--quiet` and `--log-level <debug|info|warn|error>` flags. New `--capture <path>` writes the full structured run output to a JSON file (`{ command, events, result }`). The CLI always passes an explicit logger so the server's `console.*`-backed default never corrupts the NDJSON stream.

### 2026-04-26 — Org scope rename (FIX-428) [BREAKING]

CLI seed flags and resolved-flow contracts renamed `project` → `org` (`--seed-org`).

### 2026-04-11 — DevTool: `fsdev dev` command (FIX-261)

Added `fsdev dev` command — starts an HTTP dev server that serves both the flow API routes and the DevTool UI from a single port. Auto-discovers flows from conventional directories, registers them in an in-memory `FlowRegistry`, and creates filesystem stores at `.fsdev/data/`. Bridges Node.js `http` to the Web API `Request`/`Response` interface, with SSE streaming support. Options: `--port` (default 4200), `--flow-dir` (repeatable), `--model`, `--no-open`. `@flow-state-dev/devtool` listed as an optional peer dependency.

### 2026-03-09 — CLI: `fsdev run` (FIX-212)

Added `fsdev run <flowKind> <action>` for executing flow actions from the terminal with real-time NDJSON streaming to stdout. New `resolve-flow.ts` with `discoverFlows()` (`src/flows/`, `flows/`) and explicit `resolveFlow()`. NDJSON event types: `item_added`, `content_delta`, `state_change`, `flow_complete`, `error`. Supports session reuse, model override, and state seeding via inline JSON or file.
