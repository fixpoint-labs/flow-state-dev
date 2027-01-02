# @flow-state-dev/workspace

## 0.8.0

### Minor Changes

- fa896c5: A coding task that changes no code can work in a temp folder (FIX-3506): file it with `workIn: "temp-folder"`. It gets an empty folder of its own in place of a worktree, so nothing is checked out, no setup command or check runs, and uncommitted changes don't stop it. It is told where the project is and reads it there. Claude Code and Codex are held to writing in the folder; Cursor can't be, so it is only told. The task's output names the folder in `path`. The folders are kept under `.temp` in the runs folder, and once there are more than 50 the oldest that nobody used for 30 days go, so a `taskSettled` hook copies what has to last. A run source can answer the same with `{ kind: "folder" }`.
- a83d72e: A coding task says where it works and where its work goes when it is filed (FIX-2297, FIX-3109, FIX-3110). With the `harnesses` kit's `destination` set, a task's `workIn` is `"worktree"` or `"current-branch"`, and its `landOn` is `"pull-request"` or `"local-branch"`; `destination` holds the defaults. A pull request is opened when the run finishes, with nobody asked. In the current branch a run works in the repository's own checkout: one at a time, never over uncommitted changes, and stopped if the branch is switched under it. `localRepoWorkspaceHost({ live: { userId } })` allows it, for that user alone. In an app that sets `destination`, a task filed before this release and not yet started is refused as `task_outdated`: file it again. Without it, neither field is offered.

  The host's commit of a contained run's changes leaves the coding tools' own folders (`.claude/`, `.codex/`, `.cursor/`) out.

  Workstation sets both defaults under Settings → Coding: _Where a coding task works_ (`codingWorkIn`) and _When a task finishes_ (`codingLandOn`), which is hidden while tasks work in the current branch. They are a worktree and a new pull request until you change them, so a finished task opens its pull request without the review card's button.

  Docs: `packages/harness-manager/README.md` (`destination`, `workIn`, `landOn`), `packages/workspace/README.md` (`live`, `commitTurn`'s `own`), `packages/workstation/README.md` (the two settings).

- 0521a20: A coding task a teammate files for a wider place than the app's own waits for the user's yes before it starts (FIX-3462). Wider is the user's current branch, a pull request in an app that keeps work off GitHub, or an open pull request the app's own GitHub account didn't open, or that it can't tell. A No cancels the task. The default place and a local branch start as before, and so does any task the user files. This applies where the `harnesses` kit's `destination` is set, as Workstation sets it.

  A worker flow can hold its own tasks the same way: `taskInputSchema`'s `confirm` returns what the user is asked before a task that a worker's turn files starts, or `undefined`. Each task a routine files is held the same way when a worker saved the routine, and starts as before when the user or the app did. A worker's edit that would need a yes the task wasn't filed with is refused as `needs_a_yes`.

  `WorkspaceHost.openedPullRequest(repo, number)` says whether the account the host pushes as opened a pull request, and `readPullRequest` answers its `author`.

  Docs: `packages/workforce/README.md` (`confirm`), `packages/harness-manager/README.md` (what waits for a yes under `destination`), `packages/workspace/README.md` (`openedPullRequest`, `author`), `packages/workstation/README.md` (a teammate's wider task waits).

- 195771b: Workstation removes the worktrees of finished coding tasks by itself (FIX-3505). Each time a coding task ends, it takes back that user's worktrees whose tasks and follow-ups all ended at least a day ago, whose branch merged or has no commit of its own, and which hold nothing uncommitted. Files git ignores go with it only when they are output something makes again (`node_modules`, `dist`, `.next` and the like); a worktree holding any other ignored file, a design mockup say, is kept. Unmerged work and anything it can't tell is kept. The branch and the coding agent's conversation stay, so a retry, a follow-up or a message makes the worktree again in the same place and goes on, and a removed run's changes still open.

  Another app turns it on with the `harnesses` kit's `removeWorktrees: { afterMs }`; without it, every worktree is kept, as before. `removeMergedWorktrees` takes `finished` (whether whoever a worktree was made for is done with it), `takeUnchanged` and `removal`, and a host's `remove` takes `confirm`, asked under its locks just before anything is removed, and `keepHarnessState`. `readRunCommits` takes `head`, a ref to read instead of the checkout's.

  Docs: `packages/harness-manager/README.md` (`removeWorktrees`), `packages/workspace/README.md` (`removeMergedWorktrees`, `remove`), `packages/workstation/README.md` (finished worktrees).

- af9dcfb: Removing finished worktrees in bulk no longer takes files you made by hand that git ignores (FIX-3505). Workstation's automatic removal and `fsdev worktrees --remove-merged` both keep a worktree that holds one, such as a design mockup in an ignored `ideas/` folder, and the sweep's report names the file. Only known rebuildable output (`node_modules`, `dist`, `build`, `.next`, `.turbo` and similar) goes with a worktree; an ignored file it can't place, or one it can't read, keeps it. This makes the released `--remove-merged` sweep more cautious: a worktree it used to remove with such a file in it is now kept. A deliberate `fsdev worktrees --remove <dir>` still takes the ignored files with the worktree.

  `removeMergedWorktrees` takes `rebuildable`, folders your app writes and makes again that may go too (`--remove-merged` passes a run's own files, `.flow-state/data/harness-manager`, spelled by core's new `HARNESS_MANAGER_DIR`), and checks again under the host's locks just before removing, reporting the file it found as `hand-made-ignored`.

  A host's `remove` now refuses a worktree `git worktree lock` holds, as `locked`, before it stops any process running in it. Before, the processes were stopped and then git refused the removal, on every sweep. `ListedWorktree` has a new `locked` field, and a dry run reports a locked worktree as kept.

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

- 2189e5d: A coding task can work on a pull request that is already open: `input: { pullRequest: 6933 }` (FIX-3444). Its run's branch starts at that pull request's latest commit, and its accepted work is pushed there, never forced and never to a second pull request. A pull request that is merged, closed or from a fork refuses the task. Hosts implement `WorkspaceHost.pullRequestStart` and read `LandTarget.pullRequest`; a manager takes `pullRequestOf`. A coding task filed before this version and not yet started is refused as `task_outdated`: file it again. Docs: `packages/harness-manager/README.md`, `packages/workspace/README.md`.
- bd1d6dc: A connector can sign in with the browser instead of a key (FIX-3545). `defineConnector({ signIn: true, server })` is for an outside service whose MCP server takes OAuth. Its plugin's panel on the Plugins page has a _Sign in_ button that opens the service's own page, and the tools appear once the user is back. Each user signs in for themselves, teammates then work in the service as that user, and _Sign out_ forgets it. The sign-in renews by itself, is kept on the server, and is never shown to a model or a page.

  For a connector's own screens, `serverOf(ctx)` is the service's client as the user asking. `server` stays as it was for a connector with a key. An MCP server's transport also takes an `authProvider` and a `fetch`.

  Opened from another machine, Workstation needs its own web address for this: `address` in its settings, or `WORKSTATION_ADDRESS`, such as `https://team.example.com`. Another app says it with `connectors({ address })`. A sign-in comes back nowhere else. Signing in needs `@ai-sdk/mcp` 2.0.65 or later.

  Docs: the connectors part of the plugins page (`signIn`), the Workstation page (signing in and out of a connector)

- 71c47a9: A tool's `timeoutMs` now stops the tool, not only the wait for it (FIX-3432). At the limit the attempt's `ctx.signal` aborts and the call fails with `tool "<name>" timed out after <n>` (such as `30s`), where it said `tool:<name> timed out after <n>ms`. A retry starts only once the attempt before it was aborted, a late result is dropped, and a person's stop still reads as a stop and runs no retry. `withDeadline` is exported from core for a block that bounds its own work the same way.

  MCP tool calls, and each server's connect and tool listing, give up after 60 seconds; a server that misses it is marked errored and the other servers' tools are kept. Set `timeoutMs` on `MCPServerConfig`, or on a project's `ProjectMcpServerConfig`, to change it, or `false` for none. `fetch` gives up after 30 seconds and `search` after 60, each with a `timeoutMs` option (`false` for none), and both pass the stop to the provider's request. `fetchValidated` accepts `timeoutMs: false`.

  Docs: reference/tools.md, catalog/tools/fetch.md, catalog/tools/search.md, catalog/tools/mcp.md, reference/generators.md

- 4a09c9a: A pull request that `gh pr create` opened but reported as failed (or printed no link for) is now the landing, when it is open from the branch just pushed (FIX-3561). Before, the run said opening it failed and recorded nothing, so no task followed the pull request and its reviews and failing checks reached nobody. When no pull request is open, the landing still fails with `gh`'s own message.
- acb70ec: A resource's content can be a file (FIX-367). Save one with `ref.writeFile({ bytes, mediaType, filename })` and read it back with `ref.readFile()`; a page gets it as a `Blob` with `client.resources.getCollectionResourceFile(sessionId, ref, topic)` or `getResourceFile(sessionId, ref)`. Whoever can read the resource can read its file, and the file goes when the resource, its entry or its session is deleted. An agent's content tools say that a resource is a file, and refuse to write text over one.

  `ResourceContentResponse.content` is typed `string | null`: it is `null` for a file, whose type, name and size are in `file`. An attachment that is not a PNG, JPEG, WebP or GIF now downloads instead of opening in the browser. On a host that loses its disk, a block that keeps a file on that disk is refused with `attachments_unavailable`, as an upload already was. Pass `resourceContentOf(stores)` from `@flow-state-dev/engine/host` to `clearShadowedReferences` in place of `stores.content`, so a reference stored as a file is deleted with its bytes. A run that outlives its session's delete can no longer change that session's resource content: the write is refused with `session_not_found`.

  Docs: `concepts/resources.md`, `build/send-files-with-a-message.md`, `reference/resources.md`, `reference/client.md`, `reference/http-api.md`.

- 216d15e: A coding run whose first `git worktree add` failed, or was killed right after it, can now finish on a retry (FIX-3428). Before, the retry found the branch with no recorded base, so its finished work was refused every time. A failed `worktree add` now says why, and a run refused for changing `.flow-state/` names the branch, folder and pull request its work is on.

  Docs: none, a bug fix with no new surface.

- 6aa1e8f: Codex and Cursor can be warned about malicious text they read themselves, as Claude Code is (FIX-3453). Pass the check from `utility.outsideTextCheck` as `outsideText` to `codexAgent`, `codexHarness`, `cursorAgent` or `cursorHarness`: what a command (`gh`, `curl`, `wget`) or an MCP tool brings from outside is checked, a flagged text reaches the agent with a warning beside it, and the conversation gets an `outside-text` line. Nothing checks their own web tools (Codex's web search, Cursor's web search and web fetch), and a run is told so at its start. A repository's hooks stay off, and hooks you trusted in Codex still run; a `PostToolUse` hook or `hooks.state` set in the Codex block's own `client` settings is replaced. An MCP answer that Cursor saves to a file for being long (over about 40 KB) always gets the warning, because Cursor gives the check nothing to read; so does one with an empty text. When the agent won't start the check, the run goes on and the conversation says nothing was checked. `cursorAgent` needs `env` and its sandbox off for this, and refuses it beside the `user` or `all` settings sources; write paths out in full there, since `~/` leads Cursor's own tools to another folder. Workstation turns it on for everyone. Docs: Outside text, the Codex and Cursor pages, the codex and cursor READMEs.
- 56bd242: Workstation runs your own Claude Code and Codex when they are newer than the ones it carries (FIX-3571), so Settings → Coding lists new models, and tasks can run on them, as soon as those apps update. It looks for `claude` and `codex` on your PATH and in `~/.local/bin`, and keeps its own copy when yours is older, is a prerelease, has another major version, or can't say its version. A version newer than ours is one we haven't tested. In an app of your own, turn it on with `claudeCodeHarness({ preferInstalled: true })` and `codexHarness({ preferInstalled: true })`; it is off by default.

  Docs: `preferInstalled` on the Claude Code and Codex harness pages; which copy runs, on the Workstation settings page (Coding: Models).

- 51fadb2: `localWorkspaceHost`'s `baseTip` now asks the remote for its default branch with the names in `remotes.pass`, as the host's other remote calls do (FIX-3400). A credential helper that needed one of them failed there, so a run started from `HEAD` had no base tip.
- a31e9ce: Shift Manager and the Claude Code-style starter are gone; Workstation is the app a Workforce team is worked through (FIX-3457). `@flow-state-dev/shift-manager` gets no further releases, and the versions already published keep working against the packages they were released with. `labs/claude-code-style` is no longer in the repository; a fork made from it keeps its own copy.

  - `deriveSuspensions` leaves `@flow-state-dev/react/internal`, which only Shift Manager read it from. `useSuspensions` is unchanged.
  - Unchanged, and now named in their READMEs because no app here shows them: `projectSourceMixin` (with `ProjectSourceMixinOptions`), which gives a worker read-only tools over its session's project; `CreateProjectOutput` and `createProjectOutputSchema`, what the projects flow's `createProject` action answers; and `listedRepository`, which maps a repository address to the local path a workspace host lists.

  Docs: remove the Shift Manager and Claude Code-style starter pages, with redirects to the Workstation starter page; take both out of the starters list, Run a starter, the glossary (its Shift Manager section, its layer figure and the Shift Coordinator entry) and the pages that link them (Projects, Error reporter, Messaging, the Workforce and CLI references, the catalog index), and the generated API reference entry; `packages/projects/README.md` and `packages/workspace/README.md` name the exports above.

- Updated dependencies [da6920a]
- Updated dependencies [de92161]
- Updated dependencies [383b010]
- Updated dependencies [f6c8a58]
- Updated dependencies [71c47a9]
- Updated dependencies [aa6d125]
- Updated dependencies [eec6b94]
- Updated dependencies [6f10f68]
- Updated dependencies [af4fbf4]
- Updated dependencies [acb70ec]
- Updated dependencies [98336be]
- Updated dependencies [664355e]
- Updated dependencies [ee0f09a]
- Updated dependencies [42dfbfa]
- Updated dependencies [da7293a]
- Updated dependencies [d68c099]
- Updated dependencies [aa20a8e]
- Updated dependencies [9a1b278]
- Updated dependencies [3ac22ee]
- Updated dependencies [41c8dc7]
- Updated dependencies [853c6bc]
- Updated dependencies [141389c]
- Updated dependencies [9624bf3]
- Updated dependencies [36f1eb1]
- Updated dependencies [4cda6f5]
- Updated dependencies [56bd242]
- Updated dependencies [af9dcfb]
- Updated dependencies [54f0930]
- Updated dependencies [cf8632d]
- Updated dependencies [97d5158]
- Updated dependencies [354c6ec]
- Updated dependencies [e2af370]
- Updated dependencies [7c58d74]
- Updated dependencies [4cda6f5]
- Updated dependencies [c339072]
- Updated dependencies [31b8225]
- Updated dependencies [2e1b3ec]
- Updated dependencies [f18e0de]
- Updated dependencies [ed7e95c]
- Updated dependencies [3efc5a5]
- Updated dependencies [1f57d63]
- Updated dependencies [a006454]
- Updated dependencies [244d8f9]
  - @flow-state-dev/core@0.9.0

## 0.7.0

### Minor Changes

- cbd536e: `.fsdev/` is replaced by `.flow-state/data/<app>/`, and a coding run's files stay out of git with no `.gitignore` line (FIX-3177).

  - **One data folder per app.** `createFlowState({ dataRoot })` names it; `createAppCli` passes `dataDir(workingRoot, app)`. A durable profile's default attachments go under `<dataRoot>/blobs/<profile>`, and every block reads the folder as `ctx.dataRoot`. An app that names none uses `<cwd>/.flow-state/data/app/` (`flowStateDataPath(cwd, "app")` from `@flow-state-dev/core/flow-state-dir`).
  - **fsdev** keeps its local store in `.flow-state/data/fsdev/` (`fsdev.db`, or the JSON files with `--store filesystem`); `fsdev dev --app` names the folder for the app it serves.
  - **Bash workspaces** sit under `<dataRoot>/workspaces/`, read from `ctx.dataRoot`. The sweep of dead `run` folders runs on a tool's first use, per data root, not when the tools are built. The keep marker is `.flow-state-keep`. `workspacesRoot(root)` is `<root>/workspaces`: pass the data root.
  - **`.fsdev/` is refused by name** where a host starts (`fsdev run`, `dev`, `chat`, `serve`, an app's `init`, `start` and `doctor`, `createFlowState` with no `dataRoot`, and a coding run's checkout). Nothing reads, moves or migrates it: move what you keep and delete it. `OLD_LAYOUT` and `oldLayoutProblem` are exported from `@flow-state-dev/core/flow-state-dir`, and `createAppCli({ oldLayout })` adds an app's own old paths to the list.
  - **Coding runs need no `.gitignore` line.** A run's question and reply files live in `<checkout>/.flow-state/data/harness-manager/`. The host writes `/.flow-state/data/harness-manager` into the repository's `info/exclude` before it provisions and before it commits a contained turn (`commitTurn({ exclude })`). A branch with any commit of the run's own that touches `.flow-state/` (each commit read, after the completion check's commands ran; changes the base made don't count) is refused when the run settles, and landing lands only the commit that check passed: `LandTarget.checkedCommit`, refused `moved-since-check` when the branch moved since. A repository is still refused when it tracks a run file, or when its own `.gitignore` un-ignores the folder. `checkRepository` counts the host's line. The rule's export is removed from `@flow-state-dev/harness-manager`: no repository needs the line any more. A landing a check passed carries that commit through the merge or push, so a commit made since never lands.

  Docs: the app kit's folder story (FIX-3176's) says `data/<app>/` holds the store, attachments and bash workspaces, and that `.fsdev/` is refused by name. The harness-manager and coding-run pages drop the `.gitignore` line target repositories needed, and say what settlement refuses. The fsdev reference names `.flow-state/data/fsdev/` as the local store.

- 7b69b87: `teammates serve` now runs on the app kit's own sign-in, on one port (FIX-3188).

  - **`teammates serve`** is `teammates start` with the sign-in required: it still refuses (exit 2) without `TEAMMATES_PASSWORD_HASH`, on any host, and keeps its flags, defaults (every address, `$PORT` then 4400, no browser) and variables. The install script's service, the Docker image and `compose.yaml` need no change. It now listens on one port only. Behind an HTTPS proxy on the same machine that keeps the public `Host` header, a loopback `serve` needs `TEAMMATES_TRUST_PROXY=1`, as `install.sh` already says; without it every request gets 403, and `serve` says so when it starts.
  - **A Settings save no longer signs anyone out**, and the session cookie keeps its name for a folder.
  - **No "Teammates is starting" page.** While the server starts or restarts, nothing answers on its port, and a page opened then shows a connection error until it is back. The tab that saved Settings waits and reloads by itself, as before; `GET /healthz` answers 503 until the server is ready.
  - **`createAppCli({ signInName })`** (`@flow-state-dev/app/host`) names the sign-in page for the folder `start` serves (Teammates shows the team's name); it defaults to the app's name. With the sign-in on, every page `start` serves carries `<meta name="<app>-sign-in" content="1">`, so a page can offer Sign out (`POST /sign-out`); `signInMeta(app)`, from `./react`, gives that name. And `start` prints `Sign-in: on. Sessions end when this command stops.`
  - **The password's hash stays out of the server's environment.** The restart parent hands it to each server it starts over its private channel, with the cookie key, so nothing the server starts (a coding run included) inherits it.
  - **Removed: `freePort` from `@flow-state-dev/workspace`'s root.** Teammates' gateway was its only user outside the package.

### Patch Changes

- 044eadf: When git itself fails while `land` checks a run's branch (a timeout, or a repository it can't read), `land` now says so (FIX-3400). It used to read the failure as "no": it refused a good branch as `off-branch` or `branch-gone`, or opened a second pull request beside the run's own. When git finished a merge but can't be asked whether it took, nothing is undone, and the `merge-failed` message says so with git's error. `existingPullRequest` rejects, or leaves out `tip`, instead of answering `diverged`.
- 187964b: `freePort()` is exported: a loopback port nothing listens on now (FIX-3155).
- b513c6a: A host place can delete a file with `remove(path)`, which refuses a path outside its folder or through a link as `read` and `write` do, and resolves `false` when nothing was there (FIX-3161).
- 08247ca: `readFolderSource(root, request)` is exported from the package root: it answers a glob, read or grep over a folder on the host, skipping hidden names, `node_modules` and links below the top, within `SOURCE_READ_LIMITS` (FIX-3321).
- Updated dependencies [822a0c6]
- Updated dependencies [d9c3ded]
- Updated dependencies [858493a]
- Updated dependencies [43e34a2]
- Updated dependencies [9576300]
- Updated dependencies [f2a5353]
- Updated dependencies [0352b81]
- Updated dependencies [0b8c802]
- Updated dependencies [ebbfe5f]
- Updated dependencies [cf0bc25]
- Updated dependencies [cbd536e]
- Updated dependencies [ec17d9d]
- Updated dependencies [95895e4]
- Updated dependencies [ae65366]
- Updated dependencies [bc0c1a9]
- Updated dependencies
- Updated dependencies [b184af8]
- Updated dependencies [0a38494]
- Updated dependencies [e3bdb68]
- Updated dependencies [2b83ae3]
- Updated dependencies [08e5a3f]
- Updated dependencies [a382ce4]
- Updated dependencies [b63162a]
- Updated dependencies [45e409f]
- Updated dependencies [0fbd956]
- Updated dependencies [1768743]
- Updated dependencies [6488ec2]
  - @flow-state-dev/core@0.8.0

## 0.6.0

### Minor Changes

- 59e8192: A worktree's long-running process (a dev server, say) belongs to the workspace host now, and one user's runs can work in the live checkout (FIX-2251).

  - **Host processes.** `localWorkspaceHost({ processes })` declares the commands a host may run in its worktrees, by name: `{ dev: { command: ["pnpm", "dev"], port: true, pass: [...] } }`. `host.startProcess(target, name)` starts one in a worktree the host lists, in a process group of its own, on a free loopback port it is told as `PORT`, with its output in a log. It keeps running after the caller (and the host process) ends, until `host.stopProcess(target, name)` or the worktree's removal. Its environment is the host's child environment plus the names `pass` lists, never the server's whole environment. `host.processes()` lists what runs, from a registry under the host's root, so a restarted host and `fsdev worktrees` see it; a process that ended, or whose id now names another process, is dropped. A name the host does not declare is refused, `undeclared-process`.
  - **Removal stops them first.** `host.remove` stops the worktree's processes (SIGTERM, then SIGKILL) once every refusal check has passed, then removes the worktree. A refused removal stops nothing.
  - **`fsdev worktrees <root> --serve <dir> --name <name>`** starts the process a host on that root declared, and **`--stop <dir> --name <name>`** ends it. The listing shows each worktree's processes with their port and log, and `--json` adds them as `processes`.
  - **The live checkout.** A run source can answer `{ kind: "repo", repo, live: true }` for a repository the host lists: the run works in that checkout itself, with no worktree and no branch cut. It is refused while the checkout is on a preview branch (`preview-on`), and `host.remove` refuses the checkout (`live-checkout`). `projectWorkspace`'s checkout entries take `live: { userId }`, naming the one user whose runs work there, matched on the run's verified user; every other user still gets a worktree. The preview build is refused, `checkout-in-use`, while a run holds the checkout in use.
  - **The turn's brief.** A harness session's place carries the session's verified `userId`, and `HarnessSessionWorkspace.processes(place)` names what the host runs where the session works, with its address, in each turn's brief.
  - **`stopProcessGroups` and `signalProcessGroup`** are exported from `@flow-state-dev/workspace`; the local bash sandbox stops its background jobs through them.

  Docs: apps/docs/docs/reference/cli.md (`fsdev worktrees --serve`, `--stop`, and the processes in the listing) and apps/docs/docs/reference/harness-runs.md (host-owned processes, and the live checkout)

- 990ebc5: Where a bash scope keeps its files, and how a projection is opened and flushed, are each written once, in `@flow-state-dev/workspace` (FIX-2935).

  - **New in `@flow-state-dev/workspace`:** `scopeFolder(root, scope, principal)`, the folder one scope instance keeps its files in (`root/.fsdev/workspaces/<scope>/…`). The bash tools use it, and every existing bash folder resolves to the same path as before.
  - **New:** `projectionSession({ place, mounts })` opens a projection, hydrates it, and flushes it back. A place that could not be read settles as `{ readable: false, error }`; a store failure rejects. Bash and the Claude Code workspace use it.
  - **New:** `encodeSegment` and `tenantSegment` (the harness checkout encoder, unchanged), `readableSegment`, and `segmentDigest` (the 12-hex digest in a bash folder and MOAT run name) are exported from `@flow-state-dev/workspace`. `@flow-state-dev/harness-manager/checkout` still exports the first two.
  - **Breaking:** `FileEntryState` is removed from `@flow-state-dev/tools` and `@flow-state-dev/tools/bash`. Use `ProjectedEntryState` from `@flow-state-dev/workspace`; it is the same shape. No alias.

  Docs: packages/workspace/README.md (`scopeFolder`, `projectionSession`) · packages/tools/README.md and apps/docs/docs/tools/bash.md (`FileEntryState` becomes `ProjectedEntryState` from workspace)

- 1c21194: Coding agents can act on GitHub as an account of their own instead of as the user whose machine runs them (FIX-2979). Nothing changes for a host that sets none of these.

  - **`gitHubAccountEnv({ token, name, email })`** (`@flow-state-dev/core/harness`) builds the variables that make a run's git and `gh` act on github.com as that account: `GH_TOKEN` and `GITHUB_TOKEN`, the commit author and committer, github.com's credential helpers replaced by one that answers with the token, and `git@github.com:` / `ssh://git@github.com/` remotes reached over https so the user's ssh key isn't used. `GH_TOKEN_CREDENTIAL_HELPER` is that helper. `gitHubAccountFrom(settings, names)` reads an account from three named settings, all or none, and throws naming the missing ones when only some are set.
  - **`extraEnv`** on `claudeCodeHarness`, `cursorHarness` and `codexHarness`: variables set on every run over the harness's pass-list, such as `gitHubAccountEnv(account)`.
  - **`pullRequestsAs: { token }`** on `localWorkspaceHost` and `localRepoWorkspaceHost`: `land` pushes a run's branch to its pull request's repository over https with that token, and `gh` opens the pull request with it. github.com only: a pull request whose repository is on any other host is refused as `pull-request-host` before anything is pushed or `gh` starts. A local merge is unchanged.
  - **`agentToken`** on `operatorGitHub`: a subscription's self is the account that token belongs to, so the own screen drops the agents' comments and hears the operator's. Reads still use the operator's token. A follow saved before this keeps the self it was saved with.

  Docs: packages/core/README.md and apps/docs/docs/concepts/coding-harnesses.md (`gitHubAccountEnv` beside `harnessEnv`; a host giving its agents their own GitHub account) · packages/claude-code, cursor and codex READMEs and apps/docs/docs/catalog/harnesses/ (`extraEnv`) · packages/workspace/README.md (`pullRequestsAs`) · packages/workforce/README.md (`operatorGitHub`'s `agentToken`) · apps/docs/docs/catalog/starters/teammates.md (the `TEAMMATES_AGENT_*` settings and adding the operator to the trusted reviewers)

- 8ddda9c: A run's commits come with their log, and a git read in a run's checkout runs none of the checkout's commands (FIX-2983).

  - **A commit log beside the subjects.** `readRunCommits(cwd, base, cut, { log: true })` adds `log`: each commit newest first as `{ sha, subject, author, at, merge }` (`RunCommitEntry`, `runCommitEntrySchema`). The run changes view's `commits` and the stored review data (`ReviewDetail.log`, `round.log`, as `ReviewCommit`) carry it. A review stored before this reads `log: null`; fall back to `subjects`.
  - **No command from the checkout runs on a read.** A coding run can write its checkout's git config and attributes at any moment, and some git reads run a command named there. Every read harness-manager makes in a run's checkout (the diff, each file's patch, the working-tree reads, the commit log, and the coder flow's end-of-run check of whether a run changed files) now runs only commands that never read a working-tree file through git, each command taking only the argument shapes these reads use (a bundled, abbreviated or later-wins flag is refused), with every diff and log under `--no-ext-diff --no-textconv`, the excludes file, diff order file and submodule diffs pinned, fsmonitor, signature checks and transports switched off, and no system or global config. The working tree is read from disk, raw and never through a link, and its lines are counted in a scratch directory with no repository. Before, opening a run's changes, or a run ending, could run a command the run had named, in the server process.
  - **Working-tree reads are bounded.** A file whose size differs from its blob's counts as changed unread; the rest are hashed up to 50,000 files, 512 MB and 8 seconds a read (kept between reads while a file is unchanged, so a large checkout is finished over the next polls). Past a limit, the changes view answers `verified: false`, and the coder flow's run-end check counts the run as having changed files, so its checks run. A file copied for its lines is read no further than 4 MB.
  - **Working-tree reads count raw content.** A checkout that converts line endings on commit (`core.autocrlf`, an `eol` attribute) can read a file as changed where `git status` wouldn't.
  - **workspace: `runBytes`.** `run`, with standard output as bytes, for output that isn't text (a blob's content). Same wall clock and environment allowlist as `run`.
  - **Where these live.** The run reader is in `@flow-state-dev/workspace` (see the FIX-2930 note), so `readRunCommits`, `readRunDiff`, `readRunFilePatch`, `RunFileNotChanged`, `MAX_COUNTED_FILES`, `runCommitEntrySchema` and `RunCommitEntry` are imported from there, not from harness-manager.

  Docs: packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (`log` on `readRunCommits`, the view's `commits` and the review data; the note that reads in a run's checkout run no checkout-named command); packages/workspace/README.md (`runBytes`)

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

- bb38c77: What a run committed and changed is read by one reader, in the workspace package, and a worktree row counts what a review counts (FIX-2930).

  - **The reader is in `@flow-state-dev/workspace`.** `readRunCommits`, `readRunDiff`, `readRunFilePatch`, `readRunChanges`, `effectiveCut`, `headCommit`, `mergedBaseOf` and `turnDiffStart`, with `runDiffSchema`, `runFilePatchSchema`, `runChangesSchema`, `MAX_COMMIT_SUBJECTS`, `MAX_DIFF_FILES`, `MAX_PATCH_CHARS` and the `RunCommits`, `RunDiff`, `RunDiffFile`, `RunDiffOptions`, `RunFilePatch` and `RunChanges` types. A host built without the harness manager reads a run's work the same way the manager does. What each read returns, and its limits, are unchanged.
  - **Breaking: harness-manager no longer exports them.** `MAX_DIFF_FILES`, `MAX_PATCH_CHARS`, `runChangesSchema`, `runDiffSchema`, `runFilePatchSchema`, `RunChanges`, `RunDiff`, `RunDiffFile` and `RunFilePatch` come from `@flow-state-dev/workspace`, with no alias.
  - **A worktree row's commit count leaves out a merged-in base.** `WorkspaceHost.recordCheckout` takes the run's `baseRef` beside its `place`. Given it, the host moves the row's cut to its own fetched tip of that branch first, so a run that merged the moved-on base counts only its own commits, the same number its review shows. The harness manager passes the run's base. Without `baseRef`, or when the host can't fetch the tip, the row counts from the cut as before. Stored rows need no migration.

  Docs: packages/workspace/README.md gains the run reader (commits, diff, one file's patch, and the base rule); packages/harness-manager/README.md points the diff schemas and limits at workspace; the worktree list docs say a row's count is the run's own commits, base merges left out.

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

- 3da55a3: A coding run's review no longer offers a push onto a pull request that already holds the run's work (FIX-2986).

  - **`ExistingPullRequest.tip`** (`@flow-state-dev/workspace`): the pull request open from a run's branch now says how the branch's tip stands against its head, as the new `PullRequestTip` type: `pushed` when the head is the tip or already contains it, `ahead` when the tip has commits the head lacks, `diverged` when the head has commits the tip lacks (or one the repository doesn't have). Absent when GitHub gives no head.
  - **`ReviewDetail.openPullRequestTip`** (`@flow-state-dev/harness-manager`), with the new `ReviewPullRequestTip` type: the same answer on the review's data, `null` when no pull request is open or it couldn't be told.
  - **The review offers no way to land when the tip is `pushed` or `diverged`.** Neither a push nor a local merge is offered; the review's prompt says the work is already on the pull request, or that the pull request has commits the branch lacks. A plain accept completes the task, and Request changes stays. A tip that is `ahead` is offered the push as before. A pull request this task landed on before is no longer pushed to unasked when it diverged; the person is asked instead.

  Docs: apps/docs/docs/reference/harness-runs.md and apps/docs/docs/catalog/starters/teammates.md (the review's landing choices: no push when the open pull request already holds the work or has diverged, and `openPullRequestTip` on `ReviewDetail`); packages/workspace/README.md (`ExistingPullRequest.tip`).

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

- 9930b5e: The package has one entry point (FIX-2934). `refreshLock` and `privateTempRoot` are on the root export, and the `@flow-state-dev/workspace/internal` subpath is gone, with no alias.

  - **`refreshLock(lease)`** marks a held lock live now, beside `acquireLock` and `releaseLock`. For a holder that refreshes as its work goes rather than on a timer.
  - **`privateTempRoot(name, purpose)`** returns a temp folder private to this OS user, for files a harness hands its agent outside any checkout.
  - **Breaking:** import both from `@flow-state-dev/workspace`.

  Docs: apps/docs/docs/tools/workspace.md (the two functions, in its API list) and packages/workspace/README.md

- a8c9519: One way to hand the harness manager a workspace (FIX-2933).

  - **New: `localRepoWorkspaceHost({ root, repo, baseRef?, setup?, pullRequestRepo?, provisionTimeoutMs? })`** in `@flow-state-dev/workspace` returns a workspace host whose every run is a worktree of one repository on this machine, its branch kept in that repository. A relative `repo` is resolved. A host whose source changes per run, or that cuts from several repositories, still calls `localWorkspaceHost`.
  - **Breaking:** `harnessManager({ workspace })` takes a `WorkspaceHost` only. The `{ root, sourceRepo, baseRef }` object form is gone: pass `localRepoWorkspaceHost({ root, repo: sourceRepo, baseRef })`. `WorkspaceConfig` and `hostForConfig` are removed, with no alias. A mode's `doneWhen.validate` receives the host.
  - **Breaking:** in `@flow-state-dev/harness-manager/checkout`, `checkoutPathFor(root, location)` takes the host's root, and `provisionCheckout(host, answer, location)` takes the host and the run source's answer.

  Docs: packages/workspace/README.md (the new helper) · packages/harness-manager/README.md (its `workspace: { root, sourceRepo, baseRef }` example becomes `localRepoWorkspaceHost({ root, repo, baseRef })`)

- 83a3f9d: Removes root exports nothing outside `@flow-state-dev/workspace` used (FIX-3099). The package still uses each one inside. No replacement for any of them:

  - `runToEnd` and its `RunToEndResult` type. Run a command with `run` or `runBytes`, or run a project's checks with `runCheckoutCommands`.
  - `identityFromCommonDir`. Use `repositoryIdentity(dir)`.
  - `worktreeName`, `worktreeAttachedSchema`, `worktreePullRequestSchema` and `worktreeStatusSchema`. A worktree row's shape is `worktreeResourceStateSchema`, and its key is `worktreeKey`.
  - The constants `BRANCH_PULL_REQUESTS_TIMEOUT_MS` (30 000 ms, `recordBranchPullRequests`'s default `timeoutMs`), `CHECK_OUTPUT_TAIL_CHARS` and `SOURCE_READ_FRESH_MS`.

- 096f58d: `sleep` is no longer exported from `@flow-state-dev/workspace`; import it from `@flow-state-dev/core/helpers`, which takes the same `(ms, signal)` and also an option to reject on abort (FIX-3099).

  `abortableSleep` is no longer exported from `@flow-state-dev/engine/host`; use `sleep` from `@flow-state-dev/core/helpers`, which resolves on abort the same way (FIX-3099).

  Docs: packages/core/README.md (name `SuspensionRejectedError` beside `ctx.suspend`: a reject, an expired gate or a cancel throws it, and `ctx.suspendForUser` catches it for you).

- e2837fe: `workspacesRoot(root)` returns the folder every scope's folder sits under, `root/.fsdev/workspaces` (FIX-3014). `scopeFolder` builds on it, and so does the bash run ledger, so a package that keeps its own records beside the scope folders reads the root from one place. No folder moves on disk.

  Docs: packages/workspace/README.md names `workspacesRoot` beside `scopeFolder`.

### Patch Changes

- a31b3ec: The turn-end pull-request check no longer runs `gh` inside a run's checkout (FIX-2890).

  - `recordBranchPullRequests` takes a new `repository` option (`host/owner/name`). `gh` runs in an empty directory and is told that repository, the way landing a run already does, so a run can't steer which repository the host's credentials are used against by changing its checkout's remotes. Without `repository`, nothing is asked and the check returns `unavailable`. Before, `gh` read the repository from the checkout.
  - New optional `WorkspaceHost.pullRequestRepository({ cwd, baseRef, remote? })`: the GitHub repository for a checkout, or `undefined`. For a worktree of a listed repository it is the one the host pinned for the base. For a worktree of the host's clone of a remote it is `remote`, the run record's remote, when that remote is allowed and the checkout is a worktree of its clone. `localWorkspaceHost` implements it. The harness manager passes it to the check.
  - New optional `HarnessSessionWorkspace.pullRequestRepository(place)`. A session workspace without it skips the turn-end check, with a note. Implement it with the host's `pullRequestRepository` to keep the check.

  Docs: packages/workspace/README.md (`recordBranchPullRequests` options, `WorkspaceHost.pullRequestRepository`) and packages/harness-manager/README.md (`HarnessSessionWorkspace.pullRequestRepository`)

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

- 0103b70: A run whose own branch is gone no longer pushes onto a branch that already exists on the remote (FIX-2992). When the branch its checkout is on has no pull request of the run's open from it, landing first asks the remote whether that branch is already there. If it is, nothing is pushed, no pull request is opened, and the landing is refused `foreign-branch`, naming the branch: it may be someone else's work in progress. If the remote can't be asked, nothing is pushed either (`foreign-branch`). The push itself also only creates the branch (`--force-with-lease` with no expected value), so a branch that appears after the check, or one the check couldn't see, is left as it is and refused the same way.

  - A renamed branch the run never pushed still lands as before.
  - A branch the run renamed and pushed itself is refused too, since nothing records it as the run's. One of the run's own pull requests open from it (`LandTarget.ownPullRequests`) is that record, and lands as before.

  Docs: packages/workspace/README.md (landing: the moved-branch fallback and the `foreign-branch` refusal reason)

- d75ab56: A run whose own branch is gone no longer lands onto someone else's pull request (FIX-2973). When a run's branch no longer exists, landing pushes the branch its checkout is on, as before, but first asks GitHub which pull requests are open from that branch, into any base. If one of them isn't the run's own, nothing is pushed and the landing is refused `foreign-pull-request`, naming the pull request and the branch. If GitHub can't be asked, nothing is pushed either (`pull-request-failed`).

  - **`LandTarget.ownPullRequests`** names the run's own pull requests by `pullRequestKey`. It is read only for a branch the run moved its work to. Absent, no pull request open from such a branch is the run's.
  - **The harness manager** passes the pull requests an accept on the task already landed on (`landedPullRequests`). A pull request the coding session opened itself from a renamed branch is refused like any other, since nothing records it as the run's: keep the run's own branch, or rename it without opening a pull request, to land.
  - A renamed branch with no pull request open from it still lands as before.

  Docs: packages/workspace/README.md (landing: the moved-branch fallback and the new refusal reason)

- a763ebb: A local merge of a run whose branch is gone now lands the branch its checkout is on only when the run's branch was renamed to it. Any other branch, which may be someone else's, is refused `moved-branch` and nothing is merged; the message says to rename the branch back or open a pull request (FIX-2991).
- 74392c1: A run's commits and files are read against the base its pull request goes to (FIX-3018).

  - `effectiveCut` also takes the base branch's tip when the run merged the base in after a cut the base never had (a run cut from a preview branch). Before, it took the tip only when the tip had the recorded cut in its history, so such a run counted every commit the base brought in. A run that never merged the base keeps its cut.
  - `readRunCommits` takes `cut`, the recorded cut, and leaves its history out beside the effective one: a run counts only its own commits, never the preview's.
  - `WorkspaceHost.baseTip` (and `recordCheckout`) take `baseBranch`, the branch the base named at the cut. A base named only as `HEAD` whose branch has no upstream (a local preview branch, or none recorded) is read as the pinned remote's default branch, asked once per repository. It never reads the branch the repository has checked out now.

  Docs: packages/workspace/README.md (`baseTip`'s `baseBranch` and the `HEAD` fallback; `effectiveCut`'s rule; `readRunCommits`'s `cut`).

- f876503: A run that switched to a branch of its own and opened its pull request there is reviewed on that pull request (FIX-3021).

  - **`existingPullRequest` looks at the branch the checkout switched to.** When no pull request is open from the run's branch and its checkout is on a branch it named, a pull request open from that branch is returned with `branch` set to it and the new `unreachable: true`: a landing pushes the run's branch, so it never reaches that pull request.
  - **`switchedBranch(target)`** (on `@flow-state-dev/workspace/internal`, for FSD's own packages) names the branch a run's checkout switched to beside the run's branch, read as a landing reads it (`null` when that branch diverged, HEAD is detached, or the run's branch is gone).
  - **The review offers no push to it and opens no second one.** An `unreachable` pull request takes no pull-request landing, whatever its tip. A recorded pull request whose head is the run's `switchedBranch` now counts as the work's pull request (`pullRequest` on the review data).
  - **No local merge beside an open pull request.** The review's `lands` no longer includes `merge` while a pull request open from the run's branch, or the work's pull request, is open (or its state couldn't be read).

- e84541a: A coding run's review reads as its pull request would (FIX-2920).

  - **A run cut from the checked-out branch is read against that branch's tip.** A host that names no base cuts each run from whichever branch the repository has checked out (`baseRef: "HEAD"`). A review of such a run that had merged the moved-on base in counted the base's commits and files as the run's own. The workspace host now records the branch `HEAD` was on at the cut (`WorkspacePlace.repo.baseBranch`), the run record keeps it, and the review reads the base's tip from that branch. A run recorded before this keeps the old reading.
  - **The review names the pull request the work is already on.** `ReviewDetail.pullRequest` is the pull request open from the run's branch, else a recorded one verified against the checkout's repository and run branch, as GitHub has it when the review is asked: its `state` (`open`, `merged` or `closed`), `null` when it couldn't be read. `ReviewDetail.lands` offers no new pull request beside one that is merged or closed, and a push only onto the branch's open PR.

  Custom `WorkspaceHost` implementations must return `WorkspacePlace.repo.baseBranch` when cutting a branch from `HEAD` to use the updated diff comparison. Without it, reviews keep the previous behavior.

- 538a19f: An open review of a coding run settles on the work's landing when the task's pull request merges outside it, or when it is accepted after the work reached its base (FIX-3022, FIX-3062).

  - The review's stop names what ends it: every pull request recorded on the task, and the one open from the run's branch. When a pull request's news ends the stop, the manager reads again. A pull request of the task's that merged after the review was asked closes the review with no answer, and the task completes; so does finding, on that read, the run's head on its base branch's tip (`WorkspaceHost.baseTip`) when it wasn't there at the ask. Otherwise the review is asked again.
  - An accept of a review whose work reached its base after it was asked, by whichever way to land the card offered, lands nothing more: the review settles as accepted with `landed: { kind: "in-base", base, commit }`. A review whose work reached its base with no pull request, and that nobody answers, stays open.
  - Whether a merged pull request holds the run's head is asked of GitHub, which has commits the run's checkout never fetched. Only GitHub saying its head lacks the run's head keeps the review; a head that can't be read (no checkout, a removed one, `gh` failing) closes it on the merge.
  - Only a landing that appears while the review waits counts. Work already on the base, or a pull request already merged, when the review is asked gets the review as normal: the run holds the credentials that push and merge, so that landing may be its own.
  - A review closed unanswered records no accept: the task's output has `review: null` with `landed` set, as an unasked landing has. A merged pull request is `landed: { kind: "pull-request", ..., existing: true, state: "merged" }`, the base's case `landed: { kind: "in-base", base, commit }`. `landedOf` reads `in-base`, and the review card's done state says "Landed on <base>".
  - A pull request the review names that reads closed without merging is dropped from what ends it, and the review is asked again without it. A cancelled task's review never closes as landed.
  - `@flow-state-dev/workspace`: new `headInBase(cwd, tip)`, the run's head commit when a base tip already has it in its history. `readPullRequest` also names the branch a pull request merges into (`base`) and when it merged (`mergedAt`).

  Docs: packages/harness-manager/README.md (`reviewChanges`: the review closes when the task's pull request merges elsewhere, and an accept of work already on its base settles there); packages/workspace/README.md (`headInBase`, `readPullRequest`'s `base` and `mergedAt`).

- 923f1f6: Two runs on one listed repository no longer fail now and then with `fatal: failed to read .git/worktrees/<id>/commondir`. Git does not keep two concurrent `git worktree add` calls on one repository apart, so a local workspace host now runs them one at a time per repository; the rest of each provision still runs at once. The queue lives in one process: two separate host processes on one repository can still collide (FIX-3099).
- Updated dependencies [ffaee03]
- Updated dependencies [837c908]
- Updated dependencies [a773670]
- Updated dependencies [c5e6759]
- Updated dependencies [60c2c3f]
- Updated dependencies [b6cbda2]
- Updated dependencies [2a694b8]
- Updated dependencies [bad8114]
- Updated dependencies [e8c6a5c]
- Updated dependencies [57512a6]
- Updated dependencies [1c21194]
- Updated dependencies [a79076d]
- Updated dependencies [b668ed2]
- Updated dependencies [b0b9aa1]
- Updated dependencies [3a21218]
- Updated dependencies [73b98c3]
- Updated dependencies [8950097]
- Updated dependencies [019b156]
- Updated dependencies [b8bc878]
- Updated dependencies [81387f7]
- Updated dependencies [3925920]
- Updated dependencies [572d549]
- Updated dependencies [fad96df]
- Updated dependencies [9b18dd4]
- Updated dependencies [896bb14]
- Updated dependencies [3cc2bc2]
- Updated dependencies [4d46510]
- Updated dependencies [a29aa99]
- Updated dependencies [136e348]
- Updated dependencies [16e6852]
- Updated dependencies [d12e899]
- Updated dependencies [d714b9f]
- Updated dependencies [6968618]
- Updated dependencies [6a33d3f]
- Updated dependencies [aec3d83]
- Updated dependencies [c51d3e6]
- Updated dependencies [60ea736]
  - @flow-state-dev/core@0.7.0

## 0.5.0

### Minor Changes

- ffbe992: An app can follow and drive its users' worker sessions through package hooks and calls, with no stream, subscription or flow address of its own (FIX-2757).

  - **client:** a session feed's snapshot has `historyLoaded`, `true` once the history read has landed, so an empty session can be told from one still being read. `request(id).stream({ reconnect: true })` keeps following until the request ends: a failed connection opens again after the client's backoff (1 s, doubling, at most 30 s), resuming after the last event, without reporting it; five empty answers in a row (a request that already ended) or a 401, 403 or 404 still end it with `onError`, and `close()` ends it, a reconnect waiting on its backoff included. A user or org collection's handle has `listAll()`, every entry page after page, stopping with `CollectionReadStoppedError` on a repeated cursor or past 1,000 pages.
  - **react:** `useSessionFeed(sessionId, { itemTypes, client })` follows one session live (its items once the history lands, `[]` for an empty session even while its stream is still connecting; its unfinished runs and connection state, `loadEarlier`, and `followResponse` for a streamed send). `useRequestStream` takes `reconnect: true`, handed to the client's stream above, a `client` of the host's own, and asks for no flow while `enabled: false`. `useResource` takes `client` and `pollIntervalMs` at user and org scope.
  - **workforce:** the workforce client opens a new session with a worker (`startSession(worker, { fields })`, writing the app's session fields at open), sends to it (`send`, or `send(..., { stream: true })` for the streamed `Response`), each on the instance of its flow that owns the session, stops its running turns (`stopTurns`, resolving to the ids it stopped) and runs a failed turn again (`retryTurn`). `operatorGitHub({ operator, token })` and `operatorGitHubToken()` give a single-user host GitHub routines on the operator's own token, for the operator alone.
  - **harness-manager:** each coding board row names `runFlow`, the flow its run's session runs on, so a screen reads that run's own stream without looking the session up.
  - **workspace:** `sessionRepositorySource({ field, repositories, check })` is the run source for a host whose sessions each work in one repository a session field names; `listedRepository` maps a path or `file://` remote to the listed repository it is. `setupCommandFrom(value, setting)` reads a setup command from a setting, beside `checkCommandsFrom`.
  - **store-sqlite:** `sqliteScheduleIndex({ filename })` is a schedule index on a SQLite file of its own.

  Docs: packages/client/README.md (the session feed snapshot's `historyLoaded`; `request(id).stream`'s `reconnect`; a collection handle's `listAll`), packages/react/README.md (`useSessionFeed`; `useRequestStream`'s `reconnect` and `client`; `useResource`'s `client` and `pollIntervalMs`), packages/workforce/README.md (the client's `startSession`, `send`, `stopTurns`, `retryTurn`; `operatorGitHub`), packages/harness-manager/README.md (the coding board row's `runFlow`), packages/workspace/README.md (`sessionRepositorySource`, `listedRepository`, `setupCommandFrom`), packages/store-sqlite/README.md (`sqliteScheduleIndex`)

- 5f1c26a: **Breaking:** eleven names leave the `@flow-state-dev/workforce` and `@flow-state-dev/workspace` roots, with no alias (FIX-2641). An old import fails to compile with "has no exported member".

  - **workforce:** `taskBriefOf`, `taskBriefMetadata` and the `TaskBrief` type leave the root. They stay on `@flow-state-dev/workforce/browser`, beside `delegateAnswerOf`: a client reads a task's brief with `taskBriefOf(item)`, which answers `{ taskId }` for a message item that is a task's brief and `undefined` for any other. To migrate, import them from `@flow-state-dev/workforce/browser`.
  - **workforce:** the subscription storage internals leave the root and are no longer exported: `SUBSCRIPTIONS_RESOURCE`, `SUBSCRIPTION_CURSORS_RESOURCE`, `SUBSCRIPTION_INDEX_RESOURCE`, `MAX_SCREEN_TERMS`, `screenVerdictsSchema`, and the `ListedScreen` and `SubscriptionCursor` types. A flow declares the subscription resources through `subscriptionResources`; the shapes stay public as `listedScreenSchema`, `subscriptionCursorSchema` and `screenVerdictSchema`, and a `subscribe` input's screens are typed by `SubscribeInput["screens"]`. Nothing persisted changes.
  - **workspace:** `LAND_TIMEOUT_MS` leaves the root and is no longer exported. A landing still defaults to two minutes when `LandRequest.timeoutMs` is unset.

  Docs: packages/workforce/README.md ("Reading a task's lines in a client": a task's brief is read with `taskBriefOf(item)` from `@flow-state-dev/workforce/browser`, which answers `{ taskId }`, next to `delegateAnswerOf`). The other ten names never had a README entry, so no other README changes.

- 7ddae5c: A file a workspace saves keeps that workspace's path, content hash, and `updatedAt`, which is an ISO timestamp. `entryState` and bash `createState` can still add other fields. A `path`, `hash`, or `updatedAt` they return is ignored (FIX-2749).

  Docs: apps/docs/docs/tools/workspace.md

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

- 6b68a97: A `RunSource` is now handed the run's `BlockContext` instead of a `LooseBlockContext`, so a source can pass it to any helper typed `BlockContext` without a cast (FIX-2609). Code that calls a `RunSource` itself must pass a full `BlockContext`, as harness-manager does. `ProjectChecksResolver` (from `projectChecks()`) is likewise typed `(run: { ctx: BlockContext })` instead of taking `ctx: unknown`.
- 9f8b8d3: A coding task's branch and worktree folder are now one short name made from the task's title, so its pull request can be pushed to GitHub (FIX-2657).

  - **harness-manager:** a board run's branch is `conductor/<name>` and its folder `<root>/<name>`, where the name is a slug of the task's title (led by the tracker issue when the task names one, at most 32 characters) and 6 hex of the run's identity, for example `conductor/fix-2657-cap-failed-at-five-3f9a1c`. The full ref stays under 100 bytes. Before, the branch spelled the tenant, organization, user and board out as full digests, and a run on a conversation's board pushed a ref over GitHub's 255-byte limit, which GitHub refused (`GH005`). When another run holds the name, or another worktree or branch already has it, a new run takes `-2`, `-3` and so on. A run already under way keeps the branch and folder its record names. The worktree's `name` in the `worktrees` resource is the same name. New exports from `@flow-state-dev/harness-manager/checkout`: `runName`, `freeRunLocation`, `worktreeNameFor`, `runIdentityKey`, `locationFor`. **Behaviour change for hosts deriving a run's place themselves:** `branchFor`, `checkoutPathFor` and `provisionCheckout` now give the short shape. For a run recorded in the old long shape, find its location with `locationFor(location, recordedBranch)`, or pass `nested: true`.
  - **workspace:** `WorkspaceHost.reserve` reserves a place's and branch's names for one run, atomically, refusing a name another run holds or a worktree or branch already has. The local host keeps the holder in a `<place>.holder` file beside the place. A host without it gives a run its derived name as it is. `WorktreeRecording.name` sets a worktree's name when the caller already named the worktree.

  Docs: packages/harness-manager/README.md (where a run's checkout and branch are, and what they are named), packages/workspace/README.md (`reserve`, `WorktreeRecording.name`)

- 89b40bc: A coding run whose branch already has a pull request open from it puts its work there, with no review asking how to land it (FIX-2781).

  - **workspace:** `WorkspaceHost.existingPullRequest(target)` answers the pull request already open from the branch `land` would land, into the base it would land on (`{ url, number, branch }`), or `null` when there is none. It rejects when git or GitHub can't be read. `existingPullRequest(host, target)` is the same check for a `LandHost`. A `pull-request` landing onto a pull request that was already open now says so with `existing: true` on its `Landed`. A pull request open from a fork's branch of the same name, or into another base, is no longer taken as the run's. A `pull-request` landing with `onlyExisting: true` pushes only to that open pull request: when none is open it is refused `pull-request-gone`, pushing nothing and opening nothing.
  - **harness-manager:** with `reviewChanges` on, a run whose branch has an open pull request that a person's accept on this task already landed on is not held for "Review the run's changes". Its branch is pushed to that pull request, the stream says "Pushed <branch> to pull request #N", and with `awaitPullRequests` the task waits on it as before. The output's `review` stays `null`, since nobody reviewed it here. If the push fails, the person is asked with the error (the coding session isn't handed it) and offered only that pull request, never a second one or a local merge. If that pull request closed before the push, nothing is pushed or opened and the person is asked with every way to land. If GitHub can't say whether one is open, the stream says so and the review is asked as usual. Any other pull request open from the branch, including one the coding session opened itself, is never pushed to unasked: the stream says so and the review is asked as usual, and accepting "Open a PR" puts the work on that pull request rather than opening a second. The run record keeps the accepted pull requests in a new `landedPullRequests` field (`null` on older records, read as none).

  Docs: packages/workspace/README.md (`existingPullRequest` beside `land` and `landWays`), packages/harness-manager/README.md (the `reviewChanges` section: a branch with an open pull request lands there unasked)

- d0e892d: Child processes the workspace starts no longer inherit the host's whole environment (FIX-2687). A setup command, a project check (`runCheckoutCommands`, and harness-manager's `commandCheck`), and `run`/`runToEnd` now start from an allowlist: `PATH`, `HOME`, the shell's own variables, locale, proxy and CA settings (`WORKSPACE_BASE_PASS`), plus whatever the caller sets in `env`. A secret such as `GITHUB_TOKEN` or a model gateway key reaches one only when the host names it. To migrate, pass any variable a setup or check needs, a private registry token say, through `setup.env` (or the check's `env`): `setup: { command, env: { NPM_TOKEN: process.env.NPM_TOKEN! } }`.

  The host's own git starts with its git settings: `GIT_CONFIG_GLOBAL`, identity including `EMAIL`, and the `GIT_CONFIG_COUNT` pairs less any `http.*`, `credential.*`, `url.*` or `remote.*` one, which can carry a credential. Only its remote calls (fetch, push, `ls-remote`, `gh`) get credentials and transport settings: `GH_TOKEN`, `GITHUB_TOKEN`, `SSH_AUTH_SOCK`, gh's config, `XDG_CACHE_HOME`, git's `GIT_SSL_*` and HTTP proxy variables, and every config pair. Fetching a cloned remote now runs in a repository of its own, so nothing a run writes into the clone's config is read by it. Landing and fetching work as before. If your credential helper reads other variables, CodeCommit's `AWS_*` say, list their names in `remotes.pass` and only the remote calls see them. `GIT_SSL_NO_VERIFY` and `GIT_ASKPASS` are not passed. `run` and `runToEnd` take `pass`, names to pass from the host's environment.

### Patch Changes

- 2cb6326: A coding task can wait for its pull request to merge before it completes (FIX-2578).

  - **harness-manager:** new option `awaitPullRequests` (off by default). When it is on, a task whose run opened a pull request does not complete at its settle. It waits on its pull requests, and each wake reads them through `gh`: all merged completes the task with no new run; none open with some merged completes it and the output notes the closed ones; all closed without merging cancels it with the reason "its pull request was closed without merging"; any still open runs the wake's words as a steer on the same attempt and session, then waits again. A pull request that can't be read never settles the task: it runs the steer, waits again, and adds a status note. A completed run's output gains `pullRequests` (`{ url, number, title, state }[]`, `null` when no wait ran).
  - **harness-manager:** `pullRequestWait(row, records?)` and `PULL_REQUEST_EVENT`, from the package root and from `./browser`, read a task's open pull-request wait for a screen: the hold, when it opened, and each pull request's number, link and title. `CLOSED_WITHOUT_MERGING` is the cancel reason.
  - **orchestration:** a new row hold, `external`, for a running task that waits on something outside the board. It is the system's (`actor: "system"`), never a question: the filer is not told of it, the Inbox does not list it, and `waitsOnUser` is false. It holds the row as a question does (no lease, unclaimable, the waiting turn cannot settle). Open one from the turn holding the claim with `waitExternally(ctx, ledger, { prompt, events })` (`./task-board`) or `ref.awaitExternal(id, wait, { claim })`. A user's line in the task's session answers it, and so does an answer from `"service"`. New readers `holdActorOf(row)` (`"user"`, `"system"` or `undefined`), `externalHoldOf(row)` and `isExternalHold(hold)` from `./tasks`. A board whose only open rows wait on an event ends with the reason `waiting-on-an-event`.
  - **orchestration:** steers and answers gain the source `"service"`, for words from outside the app, with the sender's handle as `by`. A run reads them quoted as the sender's, never as the user's. The filer's answer through `updateTask` on an `external` hold is refused (`wait_is_not_a_question`).
  - **workspace:** `readPullRequest({ cwd, number, repository?, host? })` reads a pull request's `state` and `merged`, a fork's included. `pullRequestHead` also returns `state` and `merged`.
  - **core:** `writePullRequests` keeps a pull request's `state` current: a sighting's state replaces the stored one. Other fields still fill only when null.
  - **workforce:** a message delivered to a task's session whose task waits on an `external` hold answers that wait, as `"service"` from its sender, instead of queueing behind it.

  Docs: packages/harness-manager/README.md (settling: a section "Waiting on a pull request" for `awaitPullRequests`, the four outcomes, the unreadable case, `pullRequestWait` in the `./browser` list, the `pullRequests` output field), packages/orchestration/README.md (the `external` hold beside questions and confirms, `waitExternally` / `awaitExternal`, `holdActorOf`, the `"service"` steer source, the `waiting-on-an-event` reason), packages/workspace/README.md (`readPullRequest`), packages/workforce/README.md (a message to a task waiting on an outside event answers its wait).

- abed271: `checkCommandsFrom(value, setting)` reads a host's checks from one `;`-separated setting, such as an environment variable: each command trimmed, blanks dropped, and each checked with `checkoutCommandProblem`. It returns `undefined` when the value names no command, and throws `<setting>: <problem>` for the first command that would need a shell (FIX-2628).

  Docs: packages/workspace/README.md (`checkCommandsFrom` beside `checkoutCommandProblem`, with the `;`-separated form and the error's setting prefix)

- 091078d: A failed turn's reason reads as plain text. When a thrown error's message carries terminal colour codes, as the AI SDK's "Unauthenticated request to AI Gateway" error does when no gateway key is set, the engine removes them as it normalizes the error, so the turn's `error` item, the request's recorded error and every surface that shows them get the words without the codes (FIX-2558).

  - **engine:** `normalizeError` strips ANSI colour and style codes from the message of the `FlowError` it returns, on every path (a plain throw, a thrown `FlowError`, a classified AI SDK error). The original error, kept as `cause`, is unchanged.
  - **engine:** the `details.cause` of a failed `block_trace` and of the terminal `error` item now leaves out only the layer the engine itself adds around a plain throw. A `FlowError` you throw always shows its own `cause`, even when the cause's message is exactly the same as yours. Before, that one case lost a level.
  - **core:** `stripAnsi(text)` is exported from `@flow-state-dev/core/helpers`: the text with its ANSI control sequences removed, colon-form colour codes (`ESC[38:2::255:0:0m`) included.
  - **workspace:** the output tail of a checkout command (`runCheckoutCommands`) uses the same helper, so colon-form colour codes no longer stay in it.

  Docs: packages/core/README.md (Helpers section: a `stripAnsi(text)` entry beside `toError`)

- 1600ca1: A coding task that opens a GitHub pull request hears each review, comment and CI result on it once, through a signed webhook, from `service:github` (FIX-2535).

  - **workforce:** `githubServiceFlow({ provider, installation, trustedBots, agentHandles })` is GitHub's service flow, with the webhook route declared. `githubSubscriptionProvider({ token })` answers who can read a repository and who the user is on GitHub, on the user's own token. `followPullRequest({ providers })` subscribes a coding session to each pull request it records, hearing its reviews, comments and CI until it merges or closes. `normalizeGitHubEvent` maps a webhook payload, or a poll's object of the same shape, to normalized events; `defineSubscriptionServiceFlow` takes `normalize` (declares the webhook route) and `maxOwnerRuns` (the most subscriptions one event reaches, 100 by default).
  - **core:** a webhook provider entry can be a service route, `webhooks: { <provider>: { service: { entry, normalize } } }`, instead of `on`. `WebhookSubscriptionConfig` is now a union of the two, so code that reads `.on` off it must check for `undefined`. The normalized subscription event gains an optional `addressed: true` when it asks the app's agent. `writePullRequests` takes `onRecorded`, called once per newly recorded pull request; `followRecordedPullRequests(ctx, follower)` hands a request's new pull requests to a `PullRequestFollower`.
  - **engine:** the webhook transport routes a service route's events through `routeServiceEvent`, as `service:<provider>`, answering 202 once each owner run is recorded, 503 when one wasn't.
  - **harness-manager:** `harnessManager({ onPullRequestRecorded })` hands each pull request a run records to the follower, mid-turn.
  - **workspace:** the branch check hands the pull requests it records to the request's follower.

  Docs: packages/workforce/README.md (GitHub's service flow, the provider, `followPullRequest`, the webhook mount), packages/core/README.md (the `service` webhook form, `addressed`, `onRecorded`), packages/engine/README.md (the service route in the webhook transport), packages/harness-manager/README.md (`onPullRequestRecorded`), apps/docs/docs/server/webhooks.md (the service route beside bindings), apps/docs/guides/webhooks-github.md (mount the flow; a task follows its pull request; `sessionId` routing for GitHub is gone)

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

- 8d4dd64: Open a PR works when the branch a run was started from is gone from the remote, the normal state of a checkout after its own pull request merged and GitHub deleted the branch (FIX-2858).

  - **workspace:** a pull-request landing asks the pinned remote whether the base branch is still there. When it is gone, the pull request goes into the remote's default branch, and the `Landed` result carries `baseGone` with the branch that was gone. `existingPullRequest` looks into the same base. The default branch is taken only when it holds the commit the run was cut at: a base merged by squash or rebase would bring its changes into the pull request again. That case, and a remote that names no default branch, are refused with a new reason, `base-gone`, before anything is pushed.
  - **harness-manager:** a landing GitHub refuses (`pull-request-failed`, `pull-request-gone`, `base-gone`) is no longer handed to the coding session to fix. The person sees the failure on the review asked again, and only the landing opens the pull request. A refused push is still handed to the coding session, as before. The landed line says when the pull request went into the default branch instead.

  Docs: none. No docs page or README documents a landing's base or its refusal reasons.

- 714e98f: A harness run that is still working is no longer stopped at a short limit on how long it has run. Coding runs and harness session turns are stopped once the harness has sent nothing for 20 minutes, and they fail with a message that names the harness, such as "No output from Claude Code for 20 mins; stopped." A cap on total run time, 4 hours by default, stops a run that loops while still sending events. (FIX-2794)

  - **Coding runs.** `harnessManager` and the harness kit take `idleTimeoutMs` (default 20 minutes). `runTimeoutMs` is now an optional cap on a run's total time, 4 hours by default; pass `0` to turn it off. Before, it was required, and the kit capped every run at 20 minutes. A run stopped at its cap fails saying so, such as "Claude Code ran for 1 hr, its cap on run time; stopped.", not with the harness's aborted error. `harnessManager` also takes `harnessLabel`, the harness's name in the stop message, which the kit fills from each harness's `label`. `codingDrainBudgetMs` takes `idleTimeoutMs` too. A shutdown waits out a cap you set; with the default cap, or with it off, `codingDrainBudgetMs` gives a run's harness 20 minutes before the run is cancelled.
  - **Session turns.** `harnessSessionFlow` takes `idleTimeoutMs` (default 20 minutes) and `harnessLabel`. `turnTimeoutMs` is now an optional cap, 4 hours by default; pass `0` to turn it off. Before, every turn was capped at 60 minutes. A turn stopped at its cap ends with the same words as a coding run's cap. A turn stopped for silence is recorded as `timedOut`, like one stopped at the cap.
  - **The harness contract.** A new optional feed, `onEvent` (type `HarnessEventHook`, helper `reportHarnessEvent` in `@flow-state-dev/core/harness`), is called on every event a run sends. `claudeCodeAgent`, `codexAgent` and `cursorAgent` call it, and `codexHarness()` and `cursorHarness()` pass it on. **If you write your own harness slot and pick feeds by name, pass `onEvent` on too.** A harness that never calls it is stopped after the idle window, however busy it is.
  - **Checkout locks.** A coding run's checkout lock is marked live on its events, so a long run keeps its lock. The stale window is sized from the idle window rather than from a run's length.

  Docs: apps/docs/docs/orchestration/harness-manager.md (`runTimeoutMs` is an optional cap, 4 hours by default, `0` for none; `idleTimeoutMs` and `harnessLabel`; the drain budget's run term), the harness kit page (the `idleTimeoutMs` key; `runTimeoutMs` 4 hours by default, `0` for none), the session flow's `turnTimeoutMs` (4 hours by default, `0` for none), apps/docs/docs/tools/codex.md and cursor.md (`onEvent` on the block's options), the harness contract reference (`onEvent`, `HarnessEventHook`, `reportHarnessEvent`).

- Updated dependencies [091a1dd]
- Updated dependencies [04812f3]
- Updated dependencies [61efa05]
- Updated dependencies [ec99b11]
- Updated dependencies [4b4a7d4]
- Updated dependencies [8e111c9]
- Updated dependencies [d30f516]
- Updated dependencies [f888e69]
- Updated dependencies [2cb6326]
- Updated dependencies [2876f11]
- Updated dependencies [a27cf26]
- Updated dependencies [aa28006]
- Updated dependencies [e3ca793]
- Updated dependencies [7a2bb7e]
- Updated dependencies [ad80d4e]
- Updated dependencies [9d8f2be]
- Updated dependencies [0b56b1c]
- Updated dependencies [e505adf]
- Updated dependencies [98b888d]
- Updated dependencies [5b2bd16]
- Updated dependencies [fe85f56]
- Updated dependencies [8dfcb2e]
- Updated dependencies [091078d]
- Updated dependencies [a06ad2d]
- Updated dependencies [ec679dd]
- Updated dependencies [4394069]
- Updated dependencies [c7ce9ff]
- Updated dependencies [95d9686]
- Updated dependencies [1600ca1]
- Updated dependencies [6b360fa]
- Updated dependencies [41dcd7e]
- Updated dependencies [e238e18]
- Updated dependencies [e9722ee]
- Updated dependencies [c049036]
- Updated dependencies [b43424c]
- Updated dependencies [182fb96]
- Updated dependencies [3ef3979]
- Updated dependencies [030eb14]
- Updated dependencies [f9daf5a]
- Updated dependencies [de09b77]
- Updated dependencies [c82adfa]
- Updated dependencies [aa45e92]
- Updated dependencies [546603f]
- Updated dependencies [4a6643c]
- Updated dependencies [246f0ba]
- Updated dependencies [4698256]
- Updated dependencies [0454257]
- Updated dependencies [85ca2a3]
- Updated dependencies [714e98f]
- Updated dependencies [91184e2]
- Updated dependencies [1e58902]
- Updated dependencies [81c145c]
- Updated dependencies [13e3970]
- Updated dependencies [1970b12]
- Updated dependencies [c36ffa0]
- Updated dependencies [23bac7e]
- Updated dependencies [1f46aaf]
- Updated dependencies [b5b52b9]
  - @flow-state-dev/core@0.6.0

## 0.4.0

### Minor Changes

- 73f8352: Accepting a coding run's review can now land its work: **Open a PR** pushes the run's branch and opens a pull request, and **Merge locally** merges it into the base branch where your checkout has it (FIX-2543).

  - **harness-manager:** with `reviewChanges`, an accept can name `land: "pull-request" | "merge"` (`harnessReviewAnswerSchema`). The review's data lists the ways this host offers (`lands`). If the landing fails, the task doesn't complete: the review is asked again with the error (`landFailed: { land, message }`), so the user can retry or pick the other way, and the run's branch and commits are kept. The output gains `landed`: `{ kind: "pull-request", url, number, branch, base, remote }` or `{ kind: "merge", branch, commit, checkout, from }`, `null` unless the work landed. A pull request is written to the run session's `observed-pull-requests` record. `ReviewDetail` gains optional `lands` and `landFailed`, and `ReviewLand` is exported from the `browser` entry. A plain `{ verdict: "accepted" }` completes the task without landing anything.
  - **workspace:** `WorkspaceHost.land(target, request)`, implemented by `localWorkspaceHost` for a repository in `localRepositories`. A pull request pushes to the remote pinned at start (the base's upstream, else `origin`), never force-pushes, and returns the pull request already open for the branch instead of opening a second. A merge lands the run's commits on the base by fast-forward or a merge commit, whatever the repository's squash or no-commit settings say, never overwrites an ignored file, and never resolves a conflict. A base that names a pinned remote's branch (`origin/main`, `refs/remotes/origin/main`) targets that branch on the remote for a pull request and the local branch tracking it for a merge; a local branch named `origin/main` stays that branch. A refusal is a `WorkspaceRefusedError` whose `reason` is `land-unsupported`, `base-unknown`, `no-push-remote`, `remote-repointed`, `push-failed`, `pull-request-failed`, `base-not-checked-out`, `checkout-dirty`, `checkout-busy` (the checkout is mid-merge, rebase, cherry-pick or revert, and is left alone), `merge-conflict` (aborted, naming the files) or `merge-failed`; after a merge refusal the checkout is as it was. New exports: `LAND_TIMEOUT_MS`, `Landed`, `LandRequest`, `LandTarget`.
  - **ui registry (`review-hold`):** with `lands`, Accept is two buttons, **Open a PR** and **Merge locally**, and a review asked again with `landFailed` shows the error and **Retry**. Pass the stop's suspension id, or the hold's id, as `holdId`, so a retry that fails with the same error still shows Retry. `LandedOutcome` draws where accepted work went and what to do next.

  Docs: apps/docs/docs/orchestration/harness-manager.md, packages/harness-manager/README.md, packages/workspace/README.md, packages/ui/README.md

### Patch Changes

- a124a8e: A project's repository can be checked before any run. `localWorkspaceHost` answers `checkRepository(repository, { ignored })` without making anything: whether a run's checkout could be made there, and if not, a sentence naming the fix. The ignore rule is read from the last commit, as a run's checkout gets it, so a rule that is only in uncommitted changes is refused with "commit it". `defineProjectBlocks({ checkRepository })` uses it to refuse `createProject` and `setRepository` with `repository-unusable`, and serves a read-only `checkRepository` action a page can ask before Create. `harness-manager` exports `ASK_MARKER_IGNORED`, the rule coding runs need (FIX-2403).
- Updated dependencies [531bf32]
- Updated dependencies [05a7022]
- Updated dependencies [c67aa49]
- Updated dependencies [f1e6315]
- Updated dependencies [da4a4bb]
- Updated dependencies [5f569fd]
- Updated dependencies [844a4f9]
  - @flow-state-dev/core@0.5.0

## 0.3.0

### Minor Changes

- cc0ab62: Choose where a coding session starts, and remove what it left on disk (FIX-2419).

  - `@flow-state-dev/workspace`: a `baseRef` naming a pinned remote's branch (`origin/main`) in a listed repository is fetched before the cut, and refused as `remote-unreadable` when the fetch fails. `PlaceRequest.existing` checks a branch out instead of cutting one, making it from the remote's when absent (`no-such-branch` when there is none). `localWorkspaceHost` gains `list()` and `remove(target, { deleteBranch?, force? })`, the one removal path, which refuses uncommitted work (`uncommitted-work`), a place mid-provision (`place-busy`) and, unless forced, deleting a branch that holds the only copy of a commit, or removing a detached HEAD that does (`unique-commits`). `pullRequestHead` resolves a same-repository pull request to its head branch. `occupyWorktree` holds a worktree in use (`<dir>.lock`), and `remove` refuses one a run holds (`in-use`); `checkedOutBranch` reads the branch a worktree is on.
  - `@flow-state-dev/harness-manager`: harness session state gains `start` (`{ base } | { branch } | { pullRequest } | { worktreeOf }`, fixed at create like `model`) and a server-owned `workspace` record. `HarnessSessionWorkspace.provision(place, { start })` may return `{ path, branch }`; the turn-end pull-request check reads the recorded branch. A `removeWorktree` action, refused while a turn runs, calls the workspace's optional `remove`. `resolveHarnessSessionStart` maps a start to a workspace host's request. `{ worktreeOf: sessionId }` attaches a session to another session's worktree and branch: refused at create (404) when that worktree isn't there in the caller's tenant and at its turn when it isn't in the user's own list of worktrees, each turn holds the same in-use lock as the owner's, only the owner may `removeWorktree`, and an attached turn that leaves the worktree on another branch is recorded as failed. The workspace record carries `owner`.
  - `@flow-state-dev/fsdev`: `fsdev worktrees <root>` lists a workspace host's worktrees and removes one with `--remove`.

- cb395b2: `localWorkspaceHost({ setup: { command, env? } })` runs a setup command, such as `pnpm install`, in each new repository checkout before handing it over. It runs again on later provisions until it succeeds, and it counts against `provisionTimeoutMs`. `PlaceRequest.onSetup` is called when it starts, and `WorkspacePlace.setup` reports `done`, or `failed` with the tail of the output. A failure doesn't refuse the provision. In harness-manager, `WorkspaceConfig.setup` is passed through to the host, and task-board runs show the setup on their stream. The session flow's `provision(place, request)` may return `{ path, setup }` and pass `request.onSetup` to the host, and the turn record gains `setup` (FIX-2420).
- cc0ab62: Add a shared list of worktrees (FIX-2439).

  - `@flow-state-dev/workspace`: `worktreesCollection` is a user-scoped, `llmReadable` collection with one row per worktree a host made. A row holds `name`, `path`, `branch`, `repo`, `baseCommit`, `owner`, `attached`, `state`, `commits`, `lastTurnAt` and `pullRequests`. To have the host write rows, give it the collection: `PlaceRequest.worktrees` writes `provisioning`, then `ready`; the new `host.attach` adds a session or run to `attached` (`{ kind, id, lastTurnAt }`); the new `host.recordCheckout` writes the branch and commit count together at a turn's end and returns what it read; and `RemoveOptions.worktrees` marks the row `removed`. `recordBranchPullRequests` takes `worktree: { collection, key }`. `WorkspacePlace.worktree` is the row's key.
  - `@flow-state-dev/harness-manager`: the session flow declares the collection and passes it to `HarnessSessionWorkspace`: on `provision` and `remove`, and on the new optional `attach` and `recordCheckout`. It stores the row's key as `state.workspace.worktree`, and marks `worktrees` read-only to the model's resource tools. The board manager writes a row for each run's checkout.

### Patch Changes

- 488b203: `@flow-state-dev/workspace` exports `parseCheckoutCommand(command)`, which checks and splits a command in one call: `{ words }` with the program first, or `{ problem }` with the same sentence `checkoutCommandProblem` gives. Use it where a setting becomes a command to run, such as a host's setup command (FIX-2387).
- Updated dependencies [e0daf6e]
- Updated dependencies [151309c]
- Updated dependencies [824ce87]
- Updated dependencies [7d92efe]
- Updated dependencies [387bee2]
- Updated dependencies [6c4a3b3]
  - @flow-state-dev/core@0.4.0

## 0.2.0

### Minor Changes

- 71ab534: A workspace host can read a run source's files without a run (FIX-2285). `WorkspaceHost.readSource(answer, request)` is an optional method that lists paths by a glob, reads a range of one file's lines, or searches with grep. `localWorkspaceHost` implements it. It reads a repository from its shared clone at the remote's default branch, never a run's branch. It reads a checkout listed in `localRepositories` at the base a new run there would be cut from, and kept files from their collection. It makes no place. A read fetches the clone at most once a minute and never waits on the clone's lock. Results are capped by `SOURCE_READ_LIMITS` (500 paths; 2,000 lines or 256 KB; 200 matches with 200-character snippets) and say when they were cut. A path that is not a plain repository path is refused as `invalid-path`. `tryAcquireLock` is new: it tries the host's lock once and does not wait. The host now keeps `<root>/.clones/<key>.fetched.json` beside each clone, naming when it was fetched and the default branch and commit that fetch landed on, which reads serve. `run` takes an `onLine` option that hands standard output over line by line instead of buffering it.
- 0d55d46: A session keeps a record of the pull requests it opened (FIX-2268). Core adds the `observed-pull-requests` collection (`observedPullRequestsCollection`), one writer (`writePullRequests`), a replaceable GitHub rule (`githubPullRequestRule`, `DEFAULT_PULL_REQUEST_RULES`) and the recorder: `recordPullRequests(ctx)` for a block, and `pullRequestRecorder()` for a flow with no harness to add as a `.tap` step. A `gh pr create` command or a `create_pull_request` tool whose output holds the link is one row, written as the call settles. Each row carries the `requestId` that opened it.

  The Codex, Claude Code and Cursor blocks record by default; `recordPullRequests: false` turns it off. Workspace adds `recordBranchPullRequests`, a host-side check that asks GitHub through `gh` which pull requests a checkout's branch has. The harness manager declares the record and runs that check before its verdict and when a run fails.

  **Migration.** A Codex, Claude Code or Cursor block now declares the `observed-pull-requests` session collection by default. A test that asserts the block declares no resources must pass `recordPullRequests: false`.

- 06ea781: A checkout handed back off its run's branch is no longer refused. The host moves it back onto the run's branch and keeps what the run made elsewhere: a fast-forward when the checkout's commit contains the branch, and otherwise a checkout of the branch. It reports this as `place.repo.movedBack`. A checkout with uncommitted changes on a branch that lacks the run's commits is handed back as it is and reported as `place.repo.offBranch`, because those changes are the run's to commit, stash or discard; harness-manager refuses that attempt with the message. A half-done git operation, or the branch checked out in another worktree, is refused as the typed `WorkspaceRefusedError` `checkout-moved`, naming the git command that clears it. A run that switches its own branch no longer strands its session (FIX-2211).
- ba74f01: `harnessManager({ workspace })` accepts a workspace host from `@flow-state-dev/workspace` as well as a fixed `{ root, sourceRepo, baseRef }`, and provisions every run through the host either way. A run keeps the repository and base it started on (recorded on its run record) when its source later changes, and a run that started with no repository stays on its kept files. Its kept files are saved at the end of each turn, when it asks a question, and when the harness fails, and a run is not completed while its last save failed. A run its workspace refuses (the source answers `refused`, or the host won't provision the remote) is cancelled on its first attempt instead of being retried, and `HarnessRunRefused` is exported. `localWorkspaceHost` gains `localRepositories`, for a repository on the machine that runs are cut from directly, with no clone and no fetch, and a place request can name a directory the checkout's repository must keep out of git, which a run with no repository also leaves out of its saved files. A provision's `provisionTimeoutMs` now covers its waits for other provisions of the same place or clone, and `save` refuses a place handle that a later provision of the same place has replaced. `run`, `GIT_TIMEOUT_MS` and `CHECKOUT_CLEANUP_TIMEOUT_MS` from `@flow-state-dev/harness-manager/checkout` are now re-exported from `@flow-state-dev/workspace` (FIX-1762).
- 2348dbd: A repository listed in `localRepositories` now fetches the base's upstream and cuts a new run's branch from whichever of local and upstream is newer, refusing a base whose two copies have each moved as `base-diverged` and recording the commit cut at as `place.repo.baseCommit`, which the run record keeps and `readRunCommits` now counts a run's commits from (FIX-1927).
- 9510a03: Requests now carry `ctx.request.incarnation`, a token that stays the same across a request's retries and resumes and that request-scoped workspace keys and local `scope: "run"` bash directories now include, so a request reusing a deleted request's id starts empty; existing run workspaces move once on upgrade, and a run in flight at deploy continues in an empty directory (FIX-1286).
- 57a859d: A workspace host can now hold a repository run's commits and uncommitted files off the machine, and rebuild the checkout on another host. Off by default: pass `heldWork: fileHeldWorkStore({ dir })` (or your own `HeldWorkStore`) to `localWorkspaceHost`, and have the run source answer a `heldPrefix`. `checkpoint(place, recorded?)` now returns the hold (or `null`) instead of nothing; new `dropHeld`, `hostId` and `holds` on the host; `provision` takes the run's `recorded` place and hold, returns `origin`, and rejects with `HeldWorkMismatchError` when held work disagrees with the record. A host without a store rejects a recorded hold with `field: "disabled"` instead of starting the run over (FIX-1766).
- 707b340: Add `localWorkspaceHost`, which turns a run source's answer into a place a worker edits (a fresh branch of an allowed remote in `checkout/` with kept files in `project/`, or kept files alone in `workspace/`) and saves the kept files back, plus a `scope` on `Mount` that confines a projection to one key prefix of its collection (FIX-1762).

### Patch Changes

- 8628a54: `redactRemote` is exported so a caller can show a git remote with its userinfo removed (FIX-1762).
- f2f8527: A repository listed in `localWorkspaceHost`'s `localRepositories` now keeps the remote URLs and branch upstreams the host pinned across restarts, so a run that rewrites the repository's config can't aim a later host's fetch. A remote that no longer matches its pin is not fetched, and the warning names the pin file to delete to accept a deliberate change. A fetch that fails or is skipped now starts the run from the local base instead of the remote-tracking ref (FIX-1934).
- 315f7f3: `projectWorkspace({ checkouts })` runs a listed shared project's coding runs in worktrees of a checkout on the server's machine, with the project's kept files beside each worktree, which `localWorkspaceHost`'s `localRepositories` now supports (FIX-1906).
- c4d14f6: The local workspace host no longer runs the repository's git hooks while it makes or hands back a checkout (`-c core.hooksPath=/dev/null` on its worktree git calls). A `post-checkout` hook that builds, such as `pnpm packages:build`, used to fail `git worktree add` in the fresh tree and fail the provision with it (FIX-1947).
- Updated dependencies [92b2b70]
- Updated dependencies [20aa58f]
- Updated dependencies [5d31955]
- Updated dependencies [bea14a0]
- Updated dependencies [24afa6e]
- Updated dependencies [f8df86f]
- Updated dependencies [82eea02]
- Updated dependencies [e2c190e]
- Updated dependencies [0d55d46]
- Updated dependencies [1abab86]
- Updated dependencies [8e67ce5]
- Updated dependencies [dd353e2]
- Updated dependencies [3221d05]
- Updated dependencies [58ffc93]
- Updated dependencies [f97b0ed]
- Updated dependencies [397cfa7]
- Updated dependencies [53b50f0]
- Updated dependencies [646f8d2]
- Updated dependencies [16a8dab]
- Updated dependencies [456fe85]
- Updated dependencies [62133c4]
- Updated dependencies [9d02ac6]
- Updated dependencies [d5ce1e0]
- Updated dependencies [8dc242e]
- Updated dependencies [89af7db]
- Updated dependencies [7d4158f]
- Updated dependencies [5492a77]
- Updated dependencies [6819520]
- Updated dependencies [ad5df6f]
- Updated dependencies [211679a]
- Updated dependencies [dd80e01]
- Updated dependencies [2ce15c7]
- Updated dependencies [5181ddb]
- Updated dependencies [2969b30]
- Updated dependencies [a74429a]
- Updated dependencies [e71ea1a]
- Updated dependencies [49d6397]
- Updated dependencies [a55d07f]
- Updated dependencies [7db4d13]
- Updated dependencies [9e3b823]
- Updated dependencies [df3de3b]
- Updated dependencies [fe5df7d]
- Updated dependencies [423a405]
- Updated dependencies [08a9b05]
- Updated dependencies [7da156e]
- Updated dependencies [01b29f0]
- Updated dependencies [712dc22]
- Updated dependencies [afb512f]
- Updated dependencies [f9995b1]
- Updated dependencies [a7f1c41]
- Updated dependencies [3a6c910]
- Updated dependencies [80f6e25]
- Updated dependencies [3cbab3a]
- Updated dependencies [849f6ec]
- Updated dependencies [028af6f]
- Updated dependencies [a965a50]
- Updated dependencies [eb831f8]
- Updated dependencies [41638f3]
- Updated dependencies [311a6d5]
- Updated dependencies [7d4c413]
- Updated dependencies [27b198a]
- Updated dependencies [db7df1c]
- Updated dependencies [0d6278e]
- Updated dependencies [968faa6]
- Updated dependencies [653549d]
- Updated dependencies [839e915]
- Updated dependencies [02ee032]
- Updated dependencies [16bb676]
- Updated dependencies [9510a03]
- Updated dependencies [adbcf0b]
- Updated dependencies [1027b98]
- Updated dependencies [1cfd80c]
- Updated dependencies [3b0161c]
- Updated dependencies [385d01e]
- Updated dependencies [d1a4cab]
- Updated dependencies [3311cc2]
- Updated dependencies [7c9e932]
- Updated dependencies [60c8192]
- Updated dependencies [0503c38]
- Updated dependencies [8195995]
- Updated dependencies [295e96a]
- Updated dependencies [97894aa]
- Updated dependencies [334c1e3]
- Updated dependencies [9ed6b29]
- Updated dependencies [b552b50]
- Updated dependencies [a021cd1]
- Updated dependencies [cd180d7]
- Updated dependencies [68b8957]
- Updated dependencies [e11764a]
- Updated dependencies [872a088]
- Updated dependencies [9cd314d]
- Updated dependencies [9af8ce5]
- Updated dependencies [30aa133]
- Updated dependencies [407964a]
- Updated dependencies [5708f16]
- Updated dependencies [50edfd4]
- Updated dependencies [d97031f]
- Updated dependencies [49d2aca]
- Updated dependencies [3c10d9d]
- Updated dependencies [96ff077]
- Updated dependencies [84cc226]
  - @flow-state-dev/core@0.3.0

## 0.1.3

### Patch Changes

- Updated dependencies [b597600]
- Updated dependencies [6b8bfe4]
- Updated dependencies [b48158a]
- Updated dependencies [f25f03c]
- Updated dependencies [e4c443e]
- Updated dependencies [bff5e06]
  - @flow-state-dev/core@0.2.0

## 0.1.2

### Patch Changes

- b56e7d1: Every package can be imported again: 0.1.1 shipped JavaScript whose relative imports were missing the file extensions Node's ESM resolver requires, so importing any 0.1.1 package failed with `ERR_MODULE_NOT_FOUND` (FIX-1431).
- Updated dependencies [b56e7d1]
  - @flow-state-dev/core@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [7c52923]
- Updated dependencies [a8e22c4]
  - @flow-state-dev/core@0.1.1

## 0.1.0

### Minor Changes

- b3e6e22: Initial release (FIX-1187).

### Patch Changes

- Updated dependencies [67b4157]
- Updated dependencies [527c5ca]
- Updated dependencies [4e562d0]
- Updated dependencies [afcac3d]
- Updated dependencies [3cbc411]
- Updated dependencies [b3e6e22]
- Updated dependencies [ce85e80]
- Updated dependencies [d7208f7]
- Updated dependencies [1b94521]
- Updated dependencies [5fa52aa]
- Updated dependencies [2c4b0f5]
- Updated dependencies [4054c64]
- Updated dependencies [fda9b15]
  - @flow-state-dev/core@0.1.0

## 0.0.0

- Initial release. The file projection between resource collections and
  wherever an agent works: `createProjection({ mounts, place })` hydrates
  mounted collections into a place and flushes them back, reporting an
  outcome for every path it reached. A path two writers touched comes back
  as a `conflict` carrying what the projection last committed, what the
  collection holds, and what the place holds — the three values needed to
  tell "I changed this" from "somebody else changed this". Ships
  `createHostPlace` (a real directory, contained, symlinks neither listed
  nor followed) and `createMemoryPlace` (a `Map`, for tests).
