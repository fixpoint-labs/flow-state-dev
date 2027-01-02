# @flow-state-dev/tools

## 0.6.0

### Minor Changes

- bd1d6dc: A connector can sign in with the browser instead of a key (FIX-3545). `defineConnector({ signIn: true, server })` is for an outside service whose MCP server takes OAuth. Its plugin's panel on the Plugins page has a _Sign in_ button that opens the service's own page, and the tools appear once the user is back. Each user signs in for themselves, teammates then work in the service as that user, and _Sign out_ forgets it. The sign-in renews by itself, is kept on the server, and is never shown to a model or a page.

  For a connector's own screens, `serverOf(ctx)` is the service's client as the user asking. `server` stays as it was for a connector with a key. An MCP server's transport also takes an `authProvider` and a `fetch`.

  Opened from another machine, Workstation needs its own web address for this: `address` in its settings, or `WORKSTATION_ADDRESS`, such as `https://team.example.com`. Another app says it with `connectors({ address })`. A sign-in comes back nowhere else. Signing in needs `@ai-sdk/mcp` 2.0.65 or later.

  Docs: the connectors part of the plugins page (`signIn`), the Workstation page (signing in and out of a connector)

- 71c47a9: A tool's `timeoutMs` now stops the tool, not only the wait for it (FIX-3432). At the limit the attempt's `ctx.signal` aborts and the call fails with `tool "<name>" timed out after <n>` (such as `30s`), where it said `tool:<name> timed out after <n>ms`. A retry starts only once the attempt before it was aborted, a late result is dropped, and a person's stop still reads as a stop and runs no retry. `withDeadline` is exported from core for a block that bounds its own work the same way.

  MCP tool calls, and each server's connect and tool listing, give up after 60 seconds; a server that misses it is marked errored and the other servers' tools are kept. Set `timeoutMs` on `MCPServerConfig`, or on a project's `ProjectMcpServerConfig`, to change it, or `false` for none. `fetch` gives up after 30 seconds and `search` after 60, each with a `timeoutMs` option (`false` for none), and both pass the stop to the provider's request. `fetchValidated` accepts `timeoutMs: false`.

  Docs: reference/tools.md, catalog/tools/fetch.md, catalog/tools/search.md, catalog/tools/mcp.md, reference/generators.md

- 3335c1d: A plugin can bring an outside service into the app as a connector, and you choose what teammates may do with each of its tools (FIX-3509). `defineConnector`, from the new `@flow-state-dev/tools/connectors`, turns a service's MCP server into tools for the worker that picks them. A tool that only reads runs by itself, and any other asks you first, showing everything it will send. The plugin's page under Plugins lists the tools, and sets each to _Use without asking_, _Ask me first_ or _Off_, from the next call, with no restart.

  A task that waits on an approval can now be answered from its card and its sheet, with Approve or Don't. Before, both said Workstation couldn't answer this kind of wait yet.

  `getCatalog()` in `@flow-state-dev/tools/mcp` also gives each tool's `title` and whether the server says it only reads (`readOnly`).

- 4cda6f5: Text from outside can be checked for attempts to misuse the agent that reads it (FIX-3452). Build one check with `utility.outsideTextCheck({ model: "typesafe-ai/jev" })` and pass it as `outsideText` to `operatorGitHub`, `fetch`, `search`, `crawl`, `createBashTool`, `createMcpManager`, `claudeCodeAgent` or `claudeCodeHarness`. A flagged text still arrives, with a warning beside it, and the conversation gets an `outside-text` line naming its source, author and score. When no model can answer, the text arrives marked as not checked. Without the option nothing is checked and nothing is said. Workstation turns it on for everyone. It is a warning, not a limit on what an agent may do: files in a checkout, output a command saved to a file, a command Claude Code leaves in the background or watches, and provider-run web search are not checked. Docs: new page `build/outside-text`, after Human in the loop; the fetch, search, crawl, bash and MCP tool pages; the Claude Code page; the core, tools and workforce READMEs.

### Patch Changes

- 1ccc610: A connector checks a call against the tool's input schema before it asks you to approve it (FIX-3563). A call the service would refuse goes back to the teammate to correct, and you are asked only about one that fits. An approval you answered now shows its first line as formatted text, and names a connector's tool in words, such as _Linear: Update issue_.
- acb70ec: A resource's content can be a file (FIX-367). Save one with `ref.writeFile({ bytes, mediaType, filename })` and read it back with `ref.readFile()`; a page gets it as a `Blob` with `client.resources.getCollectionResourceFile(sessionId, ref, topic)` or `getResourceFile(sessionId, ref)`. Whoever can read the resource can read its file, and the file goes when the resource, its entry or its session is deleted. An agent's content tools say that a resource is a file, and refuse to write text over one.

  `ResourceContentResponse.content` is typed `string | null`: it is `null` for a file, whose type, name and size are in `file`. An attachment that is not a PNG, JPEG, WebP or GIF now downloads instead of opening in the browser. On a host that loses its disk, a block that keeps a file on that disk is refused with `attachments_unavailable`, as an upload already was. Pass `resourceContentOf(stores)` from `@flow-state-dev/engine/host` to `clearShadowedReferences` in place of `stores.content`, so a reference stored as a file is deleted with its bytes. A run that outlives its session's delete can no longer change that session's resource content: the write is refused with `session_not_found`.

  Docs: `concepts/resources.md`, `build/send-files-with-a-message.md`, `reference/resources.md`, `reference/client.md`, `reference/http-api.md`.

- aa20a8e: A worker that needs what a teammate holds, such as an issue in Linear, puts a question to that teammate. Before, a worker with no `delegates:` tried to file a task, was refused, and told the user the teammate wasn't available. Its prompt, the `askSession` tool and the refusal of such a task now all say to use `askSession`. A worker whose teammates all take its tasks is told nothing new, and still files lookups as tasks.

  A worker answering a question, or told something with `tell` on the board it shares with the sender, can no longer change anything in a connected service. That turn is given only the connector's tools that read, even when the user lets a changing tool run without asking. A change has to be filed as a task. Which tools read is what the service itself says (`readOnlyHint`), so this is as good as the service's own marks; a tool the user turned off or wants to approve stays that way. Tools a plugin gives its worker without `defineConnector` aren't held to this. FIX-3589

- e3a18b6: The built-in `fetch` provider now reads JSON and plain-text responses (FIX-3514). A JSON answer, such as a package's entry on the npm registry, or any `text/*` response other than HTML comes back in `markdown` exactly as the server sent it, with an empty `title`. Before, a body with no HTML in it failed with an unclassified error. The request's `Accept` header now names JSON and other text after HTML. HTML pages read as before.
- 7f92d7c: The built-in `fetch` provider now refuses binary responses, such as images, PDFs, archives and `application/octet-stream`, with a `fetch_unsupported_content` error (`errorType: "unsupported"`, not retryable) that names the content type in its message and in `details.contentType`. The body isn't downloaded. Before, the bytes were decoded as text and parsed as HTML, so the page came back garbled or failed with an unclassified error (FIX-3525). HTML, XML, JSON and other text responses read as before.
- Updated dependencies [da6920a]
- Updated dependencies [fa896c5]
- Updated dependencies [2189e5d]
- Updated dependencies [a83d72e]
- Updated dependencies [bd1d6dc]
- Updated dependencies [de92161]
- Updated dependencies [383b010]
- Updated dependencies [f6c8a58]
- Updated dependencies [71c47a9]
- Updated dependencies [aa6d125]
- Updated dependencies [4a09c9a]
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
- Updated dependencies [0521a20]
- Updated dependencies [aa20a8e]
- Updated dependencies [9a1b278]
- Updated dependencies [3ac22ee]
- Updated dependencies [41c8dc7]
- Updated dependencies [853c6bc]
- Updated dependencies [141389c]
- Updated dependencies [9624bf3]
- Updated dependencies [36f1eb1]
- Updated dependencies [6aa1e8f]
- Updated dependencies [4cda6f5]
- Updated dependencies [56bd242]
- Updated dependencies [195771b]
- Updated dependencies [af9dcfb]
- Updated dependencies [54f0930]
- Updated dependencies [cf8632d]
- Updated dependencies [51fadb2]
- Updated dependencies [97d5158]
- Updated dependencies [354c6ec]
- Updated dependencies [e2af370]
- Updated dependencies [7c58d74]
- Updated dependencies [4cda6f5]
- Updated dependencies [c339072]
- Updated dependencies [31b8225]
- Updated dependencies [a31e9ce]
- Updated dependencies [2e1b3ec]
- Updated dependencies [f18e0de]
- Updated dependencies [ed7e95c]
- Updated dependencies [3efc5a5]
- Updated dependencies [1f57d63]
- Updated dependencies [a006454]
- Updated dependencies [244d8f9]
  - @flow-state-dev/core@0.9.0
  - @flow-state-dev/workspace@0.8.0

## 0.5.0

### Minor Changes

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

### Patch Changes

- ebbfe5f: Core and tools now depend on AI SDK 7.1 (`ai@^7.1.16`), and the evaluator calls `experimental_decide` (FIX-3363).

  - **AI SDK 7.1.** When a generator streams and the stream reports a retryable provider error before any output, such as an OpenAI overload event, the call is now retried under the SDK's `maxRetries`. Evaluators still make one attempt, with no retry.
  - **`EvaluationModel.supportedQuestionTypes` is `readonly string[]`.** A current TypeSafe AI decision model also lists `box` questions, and passing it as an evaluator's `model` failed to type-check. The evaluator still asks only choice, score and boolean questions, and `EvaluationQuestionType` now comes from `@flow-state-dev/core/types` only, not the package root.

  Docs: none. The evaluator reference names no SDK call.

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
- Updated dependencies [044eadf]
- Updated dependencies [0a38494]
- Updated dependencies [e3bdb68]
- Updated dependencies [2b83ae3]
- Updated dependencies [08e5a3f]
- Updated dependencies [a382ce4]
- Updated dependencies [7b69b87]
- Updated dependencies [b63162a]
- Updated dependencies [45e409f]
- Updated dependencies [0fbd956]
- Updated dependencies [1768743]
- Updated dependencies [187964b]
- Updated dependencies [b513c6a]
- Updated dependencies [08247ca]
- Updated dependencies [6488ec2]
  - @flow-state-dev/core@0.8.0
  - @flow-state-dev/workspace@0.7.0

## 0.4.0

### Minor Changes

- 28e37c7: `createBashBlocks()` now runs in the just-bash emulator when no `provider` is given, the same default as `createBashCapability()` and `createBashTool()` (FIX-2818).

  - **Breaking: the host shell is an explicit choice.** It was the default. A caller that relied on it passes `provider: { type: "local" }`. There is no alias for the old default.
  - **Install `just-bash` to run commands on the default.** It is an optional peer dependency of `@flow-state-dev/tools`. Without it, the default sandbox still reads and writes files but refuses commands, with `install just-bash for full bash support` on stderr. That is the same fallback `createBashCapability()` and `createBashTool()` already have.

  Docs: apps/docs/docs/reference/tools.md (the "Default provider" column for `createBashBlocks` reads `just-bash`, not `local`).

- 990ebc5: Where a bash scope keeps its files, and how a projection is opened and flushed, are each written once, in `@flow-state-dev/workspace` (FIX-2935).

  - **New in `@flow-state-dev/workspace`:** `scopeFolder(root, scope, principal)`, the folder one scope instance keeps its files in (`root/.fsdev/workspaces/<scope>/…`). The bash tools use it, and every existing bash folder resolves to the same path as before.
  - **New:** `projectionSession({ place, mounts })` opens a projection, hydrates it, and flushes it back. A place that could not be read settles as `{ readable: false, error }`; a store failure rejects. Bash and the Claude Code workspace use it.
  - **New:** `encodeSegment` and `tenantSegment` (the harness checkout encoder, unchanged), `readableSegment`, and `segmentDigest` (the 12-hex digest in a bash folder and MOAT run name) are exported from `@flow-state-dev/workspace`. `@flow-state-dev/harness-manager/checkout` still exports the first two.
  - **Breaking:** `FileEntryState` is removed from `@flow-state-dev/tools` and `@flow-state-dev/tools/bash`. Use `ProjectedEntryState` from `@flow-state-dev/workspace`; it is the same shape. No alias.

  Docs: packages/workspace/README.md (`scopeFolder`, `projectionSession`) · packages/tools/README.md and apps/docs/docs/tools/bash.md (`FileEntryState` becomes `ProjectedEntryState` from workspace)

- dc01275: The `fetch` and `crawl` tools take an `allowedHosts` option (FIX-2747).

  - `fetch({ allowedHosts: ["docs.example.com"] })` and `crawl({ allowedHosts })` limit the tool to those hostnames. The list is checked on the URL the model asks for and on every redirect hop, so an allowed site can no longer redirect the tool to any other public host. Hosts match exactly: `example.com` does not allow `www.example.com`.
  - A refusal is `fetch_blocked_url` (not retryable), and its message names the host and the hop: the starting URL or `redirect hop <n>`. A crawl skips a refused page.
  - Only the built-in provider can check redirect hops, so setting `allowedHosts` selects it even when a Firecrawl or Jina key is set, and naming a hosted provider with `allowedHosts` throws.
  - Unset, nothing changes.

  Docs: apps/docs/docs/reference/tools.md (fetch and crawl config tables gain `allowedHosts`; the fetch network section says the list is checked on every hop and selects the built-in provider).

- df074bb: The built-in `fetch` and `crawl` tools are bounded (FIX-2821).

  - **Breaking: the app's crawl limits are ceilings.** `crawl({ maxPages, maxDepth })` now sets the most one crawl may visit (default 20 pages, depth 2). The model can ask for less in the tool call, never more. Before, the input schema filled in 20 and 2 and the config values were never used, so a model (or a crawled page steering it) could ask for any number. The tool input's `maxPages` and `maxDepth` are now optional, with no default, so the crawl tool's input JSON schema no longer has `default` on either field and `CrawlInput` types them as optional.
  - **Time limit.** A built-in fetch, and each page a built-in crawl reads, has 30 seconds for every redirect hop and the body together. Running out throws `fetch_transport_error` with `errorType: "timeout"` (retryable). Cancelling the run aborts the request (`errorType: "abort"`) and ends a crawl.
  - **Size limit.** A body is streamed and cut off past 5 MiB. The fetch tool throws the new `fetch_response_too_large` code, `errorType: "too_large"`, not retryable. A crawl skips that page. A non-2xx response keeps its `fetch_http_error` and retry choice even when its body is too large to read; only the body excerpt is dropped. A crawl does not read the body of a page it skips for its status or content type.
  - **DNS rebinding is closed.** A hostname is resolved once, when the socket connects, and refused unless every address is public; the connection uses that answer. A name that answers public to one lookup and private to the next can no longer reach a private address. The refusal is `fetch_blocked_url`, as before.
  - `FetchProviderAdapter` and `CrawlProviderAdapter` options gain an optional `signal`.

  Docs: apps/docs/docs/reference/tools.md (fetch: the rebinding caveat goes, add the time and size limits and the `too_large` row; crawl: `maxPages`/`maxDepth` are ceilings set in config, drop the "config values never apply" note) and apps/docs/docs/reference/errors.md (list `fetch_response_too_large`).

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

- c6f5a95: - **The `upstash` bash provider and the `UpstashBoxClient` type are removed.** It was a placeholder that always threw `Upstash Box adapter is not yet implemented.` Use `vercel`, `moat`, `just-bash`, `local`, or a `custom` sandbox (FIX-3099).

### Patch Changes

- 59e8192: A worktree's long-running process (a dev server, say) belongs to the workspace host now, and one user's runs can work in the live checkout (FIX-2251).

  - **Host processes.** `localWorkspaceHost({ processes })` declares the commands a host may run in its worktrees, by name: `{ dev: { command: ["pnpm", "dev"], port: true, pass: [...] } }`. `host.startProcess(target, name)` starts one in a worktree the host lists, in a process group of its own, on a free loopback port it is told as `PORT`, with its output in a log. It keeps running after the caller (and the host process) ends, until `host.stopProcess(target, name)` or the worktree's removal. Its environment is the host's child environment plus the names `pass` lists, never the server's whole environment. `host.processes()` lists what runs, from a registry under the host's root, so a restarted host and `fsdev worktrees` see it; a process that ended, or whose id now names another process, is dropped. A name the host does not declare is refused, `undeclared-process`.
  - **Removal stops them first.** `host.remove` stops the worktree's processes (SIGTERM, then SIGKILL) once every refusal check has passed, then removes the worktree. A refused removal stops nothing.
  - **`fsdev worktrees <root> --serve <dir> --name <name>`** starts the process a host on that root declared, and **`--stop <dir> --name <name>`** ends it. The listing shows each worktree's processes with their port and log, and `--json` adds them as `processes`.
  - **The live checkout.** A run source can answer `{ kind: "repo", repo, live: true }` for a repository the host lists: the run works in that checkout itself, with no worktree and no branch cut. It is refused while the checkout is on a preview branch (`preview-on`), and `host.remove` refuses the checkout (`live-checkout`). `projectWorkspace`'s checkout entries take `live: { userId }`, naming the one user whose runs work there, matched on the run's verified user; every other user still gets a worktree. The preview build is refused, `checkout-in-use`, while a run holds the checkout in use.
  - **The turn's brief.** A harness session's place carries the session's verified `userId`, and `HarnessSessionWorkspace.processes(place)` names what the host runs where the session works, with its address, in each turn's brief.
  - **`stopProcessGroups` and `signalProcessGroup`** are exported from `@flow-state-dev/workspace`; the local bash sandbox stops its background jobs through them.

  Docs: apps/docs/docs/reference/cli.md (`fsdev worktrees --serve`, `--stop`, and the processes in the listing) and apps/docs/docs/reference/harness-runs.md (host-owned processes, and the live checkout)

- 8bbf0d1: The bash tool no longer mounts collections it cannot project (FIX-3099). A read-through projected collection made the run fail before its first command, and a collection with a parameterized pattern (`notes/[id]/body`) was mounted at the folder before its first parameter while nothing written there was saved. Both are now skipped, as the Claude Code workspace already skipped them, and the bash capability's prompt no longer lists them. `createBashTool` warns, naming the collection.
- 302364e: Bash workspace folders and MOAT run names no longer collide for ids that differ only in lone UTF-16 surrogates (FIX-2939). Ids like `"\ud800"`, `"\udfff"` and `"�"` used to resolve to one folder, so a caller who controlled a user, org, tenant or session id could share another principal's files. Each now gets its own folder and container.

  Ids that are valid Unicode, which is every ordinary id, keep the exact folder and run name they had, so existing workspaces stay where they are. The rare id with a lone surrogate gets a new, empty folder; its old folder was shared and is left untouched on disk.

  Docs: none (no public API changes)

- dbab225: A `run`-scoped local bash workspace is now removed when its request ends (FIX-1287). Before, every request left its folder under `.fsdev/workspaces/run/` for good.

  - The folder goes once the request's background work has drained, on every way a request ends except `suspended`: a parked request keeps its folder for its resume. A request stopped while it is parked never resumes, so its folder stays; delete it by hand.
  - `session`, `user` and `org` workspaces, and a `cwd` you name, are never removed.
  - On start, the bash tool removes the `run` folders of requests whose process died before they ended. It finds them through a ledger at `.fsdev/workspaces/run-ledger/` and a lease beside each folder, never by listing `run/`, so a live request's folder in another process (another tenant's included) is left alone. Folders written before this version have no ledger entry and are not removed; delete them by hand.

- 7b0cc61: `search()` now honours `maxResults` and `topic` from its config (FIX-3099).

  - **`SearchConfig.maxResults` and `SearchConfig.topic` are the tool's input defaults.** They were declared and never read: the tool always asked the provider for 5 results on the `general` topic unless the model said otherwise. They now default the tool's `maxResults` and `topic` inputs, so `search({ maxResults: 10, topic: "news" })` searches news for 10 results when the model leaves them out. A value the model passes still wins.

- Updated dependencies [ffaee03]
- Updated dependencies [837c908]
- Updated dependencies [a773670]
- Updated dependencies [c5e6759]
- Updated dependencies [60c2c3f]
- Updated dependencies [59e8192]
- Updated dependencies [b6cbda2]
- Updated dependencies [2a694b8]
- Updated dependencies [990ebc5]
- Updated dependencies [bad8114]
- Updated dependencies [a31b3ec]
- Updated dependencies [e8c6a5c]
- Updated dependencies [57512a6]
- Updated dependencies [1c21194]
- Updated dependencies [8ddda9c]
- Updated dependencies [a79076d]
- Updated dependencies [b668ed2]
- Updated dependencies [b0b9aa1]
- Updated dependencies [9937129]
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
- Updated dependencies [fad1db5]
- Updated dependencies [0103b70]
- Updated dependencies [d75ab56]
- Updated dependencies [a763ebb]
- Updated dependencies [896bb14]
- Updated dependencies [3cc2bc2]
- Updated dependencies [4d46510]
- Updated dependencies [bb38c77]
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
- Updated dependencies [d714b9f]
- Updated dependencies [538a19f]
- Updated dependencies [cd1678c]
- Updated dependencies [e4575bc]
- Updated dependencies [6968618]
- Updated dependencies [6a33d3f]
- Updated dependencies [7a70d2e]
- Updated dependencies [aec3d83]
- Updated dependencies [c51d3e6]
- Updated dependencies [60ea736]
- Updated dependencies [923f1f6]
- Updated dependencies [9930b5e]
- Updated dependencies [a8c9519]
- Updated dependencies [83a3f9d]
- Updated dependencies [096f58d]
- Updated dependencies [e2837fe]
  - @flow-state-dev/core@0.7.0
  - @flow-state-dev/workspace@0.6.0

## 0.3.0

### Minor Changes

- 08f350c: Bash sandboxes no longer leave processes and containers running after they are released (FIX-2678, FIX-2679).

  - **Local provider:** releasing a sandbox stops every background job its commands started (SIGTERM, then SIGKILL after a 2-second grace). A job still outlives the command that started it, so the agent can start a server and use it in its next command. If your flow wires `bashCap.cleanupBlock` into `request.onFinished`, a background job now stops when the request finishes; a job started with `setsid` or as a daemon leaves its process group and is not stopped.
  - **Idle release:** a sandbox no command has used for 30 minutes is released automatically, for every provider. Flows that never wire `cleanupBlock` are reaped too. The timer never holds the process open.
  - **MOAT provider:** a persisting container (`persist` defaults to on) still survives `cleanupBlock`, but once idle for 30 minutes it is stopped and destroyed; the next command in that session starts a fresh container. A command that times out is now stopped inside the container, not only the host `moat` process. `moat exec` output is capped at 10 MB per stream, as the local provider's is; a command that overruns is stopped and returns exit code 1.

  Docs: packages/tools/README.md (the persistent-containers paragraph: the cleanup block no longer means the container lives until `moat stop`; idle stop after 30 minutes; local background jobs stop on release or after 30 idle minutes), apps/docs/docs/tools/bash.md (the persistent MOAT section, "becomes a no-op" and "outlives the framework process" bullets; the exec-timeout bullet: the command inside the container is stopped too, and the 10 MB output cap; the local provider's background-job lifetime)

- 7ddae5c: A file a workspace saves keeps that workspace's path, content hash, and `updatedAt`, which is an ISO timestamp. `entryState` and bash `createState` can still add other fields. A `path`, `hash`, or `updatedAt` they return is ignored (FIX-2749).

  Docs: apps/docs/docs/tools/workspace.md

### Patch Changes

- Updated dependencies [091a1dd]
- Updated dependencies [04812f3]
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
- Updated dependencies [abed271]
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
- Updated dependencies [5f1c26a]
- Updated dependencies [7ddae5c]
- Updated dependencies [c7ce9ff]
- Updated dependencies [95d9686]
- Updated dependencies [1600ca1]
- Updated dependencies [6b360fa]
- Updated dependencies [41dcd7e]
- Updated dependencies [2e63b30]
- Updated dependencies [e238e18]
- Updated dependencies [cc91d7a]
- Updated dependencies [3f23173]
- Updated dependencies [e9722ee]
- Updated dependencies [c049036]
- Updated dependencies [b43424c]
- Updated dependencies [182fb96]
- Updated dependencies [3ef3979]
- Updated dependencies [8d4dd64]
- Updated dependencies [030eb14]
- Updated dependencies [f9daf5a]
- Updated dependencies [de09b77]
- Updated dependencies [c82adfa]
- Updated dependencies [aa45e92]
- Updated dependencies [6b68a97]
- Updated dependencies [546603f]
- Updated dependencies [4a6643c]
- Updated dependencies [246f0ba]
- Updated dependencies [4698256]
- Updated dependencies [9f8b8d3]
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
- Updated dependencies [89b40bc]
- Updated dependencies [b5b52b9]
- Updated dependencies [d0e892d]
  - @flow-state-dev/core@0.6.0
  - @flow-state-dev/workspace@0.5.0

## 0.2.2

### Patch Changes

- 3b8c97c: `search({ includeDomains, excludeDomains })` now filters on Brave and Perplexity Sonar too, where the domains were ignored before. Brave writes them into the query as `site:` / `-site:` operators, as Serper does; Sonar sends them as `search_domain_filter`, as the Perplexity Search API does. Perplexity's filter takes an include list or an exclude list, not both, so on Perplexity and Sonar a search that sets both now sends the include list alone, where before it sent both and the request was not valid (FIX-2496).
- Updated dependencies [73f8352]
- Updated dependencies [531bf32]
- Updated dependencies [a124a8e]
- Updated dependencies [05a7022]
- Updated dependencies [c67aa49]
- Updated dependencies [f1e6315]
- Updated dependencies [da4a4bb]
- Updated dependencies [5f569fd]
- Updated dependencies [844a4f9]
  - @flow-state-dev/workspace@0.4.0
  - @flow-state-dev/core@0.5.0

## 0.2.1

### Patch Changes

- Updated dependencies [e0daf6e]
- Updated dependencies [151309c]
- Updated dependencies [488b203]
- Updated dependencies [824ce87]
- Updated dependencies [cc0ab62]
- Updated dependencies [7d92efe]
- Updated dependencies [387bee2]
- Updated dependencies [6c4a3b3]
- Updated dependencies [cb395b2]
- Updated dependencies [cc0ab62]
  - @flow-state-dev/core@0.4.0
  - @flow-state-dev/workspace@0.3.0

## 0.2.0

### Minor Changes

- 7725f5c: The `local` bash provider no longer passes the server's full environment to commands: they get `PATH`, `HOME`, `USER`, `LANG`, `LC_ALL`, `TERM`, `TMPDIR` and `TZ`, plus anything named in the new `env` option. That stops commands inheriting the server's secrets by accident; it is not an isolation boundary, since commands still run as the server's user. Use the `moat` provider or a container for untrusted commands. Commands now stop after 60 seconds (configurable with `execTimeoutMs`): the command's process group is killed (a process that detaches into its own session, such as a daemon, can survive) and the result reports `exitCode: 124`. `exitCode` is now always a number — a command killed by a signal reports `128 + signal` instead of `0` (FIX-1709).
- 02ee032: Remove backward-compatibility paths (FIX-1804, FIX-850): stores read only the current on-disk and table layouts with no migration of older data, `@flow-state-dev/claude-code` drops its package-root entry and deprecated handle aliases, `@flow-state-dev/patterns` drops `legacyWorkerAdapter` and `executableTaskSchema`, and removed options such as `clientData`, `requireOrg`, `presets`, `preset/*` model strings, `prefer` and `fileFilter`/`syncMode` are no longer refused by name.
- 9510a03: Requests now carry `ctx.request.incarnation`, a token that stays the same across a request's retries and resumes and that request-scoped workspace keys and local `scope: "run"` bash directories now include, so a request reusing a deleted request's id starts empty; existing run workspaces move once on upgrade, and a run in flight at deploy continues in an empty directory (FIX-1286).

### Patch Changes

- 3221d05: A dispatched task's background work that errors now fails its attempt (FIX-2088), as if its request had thrown: the task runs again while it has attempts left, otherwise it fails with an error naming the step (`Background work "<step>" failed: ...`). It counts in every request working the task, including steps `onCompleted` and `onFinished` start and a step a default `.waitForSideChain()` already drained. The request itself still reports `completed`. A cancel never fails the task this way, and a step that failed before a suspension counts only if its rerun on the resume fails too. Make a step best-effort by catching inside it.

  Core adds `RequestEnding.backgroundFailures` and the `BackgroundFailure` type (`@flow-state-dev/core/types`), and `RequestSideChainPool.failures()`; the engine hands a request's background failures to its request-end hooks. In Workforce, a failed `afterAnswer` step (such as a memory capture) fails a task's attempt too, except in a task filed `resultTo: "conversation"`, where it is logged and the task keeps its answer. Conversation turns are unchanged. A step a timed-out `.waitForSideChain({ timeoutMs })` stopped waiting on is still waited for before the request ends, and its failure counts and is logged, with `failOnError` too; `drainScope` takes an `abandoned` signal for this. The MOAT bash provider's purge of stale containers now logs a failure instead of throwing it.

- d5f5bba: The MOAT bash sandbox now keeps file reads and writes inside the workspace bind mount. A path under the mount whose `..` segments climb out of it is now rejected, and a symlink in the mount that points outside it is resolved inside the container rather than followed on the host. The `bashWriteFile` tool, which writes to the bind mount without booting the container, now rejects both cases with `MoatPathEscapeError` (FIX-1708).
- e8380b0: `createMcpManager` gains `callTool(name, args, { signal })`, which calls one tool by its namespaced name on its server's connection, and each catalog tool carries its input JSON Schema as plain JSON (`jsonSchema`). A connection failure's message no longer carries the server's header values or any credential word in them, however short, in the catalog or the log line; `redactSecrets(text, secrets)` applies the same rule to other MCP error text (FIX-1905).
- Updated dependencies [92b2b70]
- Updated dependencies [20aa58f]
- Updated dependencies [5d31955]
- Updated dependencies [bea14a0]
- Updated dependencies [71ab534]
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
- Updated dependencies [06ea781]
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
- Updated dependencies [8628a54]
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
- Updated dependencies [ba74f01]
- Updated dependencies [08a9b05]
- Updated dependencies [7da156e]
- Updated dependencies [01b29f0]
- Updated dependencies [712dc22]
- Updated dependencies [afb512f]
- Updated dependencies [f9995b1]
- Updated dependencies [a7f1c41]
- Updated dependencies [3a6c910]
- Updated dependencies [80f6e25]
- Updated dependencies [2348dbd]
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
- Updated dependencies [f2f8527]
- Updated dependencies [968faa6]
- Updated dependencies [653549d]
- Updated dependencies [315f7f3]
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
- Updated dependencies [57a859d]
- Updated dependencies [707b340]
- Updated dependencies [c4d14f6]
  - @flow-state-dev/core@0.3.0
  - @flow-state-dev/workspace@0.2.0

## 0.1.3

### Patch Changes

- Updated dependencies [b597600]
- Updated dependencies [6b8bfe4]
- Updated dependencies [b48158a]
- Updated dependencies [f25f03c]
- Updated dependencies [e4c443e]
- Updated dependencies [bff5e06]
  - @flow-state-dev/core@0.2.0
  - @flow-state-dev/workspace@0.1.3

## 0.1.2

### Patch Changes

- b56e7d1: Every package can be imported again: 0.1.1 shipped JavaScript whose relative imports were missing the file extensions Node's ESM resolver requires, so importing any 0.1.1 package failed with `ERR_MODULE_NOT_FOUND` (FIX-1431).
- Updated dependencies [b56e7d1]
  - @flow-state-dev/core@0.1.2
  - @flow-state-dev/workspace@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [7c52923]
- Updated dependencies [a8e22c4]
  - @flow-state-dev/core@0.1.1
  - @flow-state-dev/workspace@0.1.1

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
  - @flow-state-dev/workspace@0.1.0

## Pre-1.0 history

Captured from the project's pre-Changesets development log (root `changelog.md`,
deleted on FIX-653). Entries are listed newest-first.

### 2026-05-17 — Bash tool: working bash on Vercel without operator setup (FIX-587)

The kitchen-sink `selectBashProvider()` auto-detect on Vercel now requires the `VERCEL_TOKEN` + `VERCEL_TEAM_ID` + `VERCEL_PROJECT_ID` triple before picking the Vercel provider; without it, falls back to `just-bash`. New `BASH_PROVIDER` env var for explicit opt-in. The Vercel adapter's `enrichVercelError` now recognizes `VercelOidcContextError` / `LocalOidcContextError` and wraps every adapter method, not just `Sandbox.create()` / `get()`. Default `destination` for the Vercel provider is now `/vercel/sandbox/workspace`.

### 2026-05-15 — Bash tool fixes (consolidated)

A series of bash-tool fixes shipped together. `routeWrittenFile` strips a leading `./` before matching mount prefixes, so paths the model supplies with `./artifacts/foo.md` route correctly into collections. New `purgeOldRuns` helper and `bash-purge-stale-containers` block bound the `fsdev-*` MOAT container pool when `persist: true`. MOAT containers persist across requests within a session by default (`provider.persist: true`). `stripMountsTargeting` now strips _and_ injects the `/workspace` mount declaration. Artifact content now persists on first write via `getOrCreate` + `patchState` + `writeContent`. `bashCommand` runs with PWD = workspace root so the agent never has to know about `/workspace`. New `frameworkManaged` flag on `resolveMoatSandbox`. `flush()` warns on zero-file walks. Default MOAT workspace path aligned with `local` (`.fsdev/workspaces/session/<sessionId>`). Default `runName` is now session-stable (`fsdev-${sessionId}`). `moat run` early-exit detected within the readiness poll with captured stderr tail.

### 2026-05-15 — Bash tool: host-fs sync for bind-mount providers + cold-boot status sequencer

`createMoatAdapter`'s `readFile` and `writeFile` resolve container-side paths against the bind-mount source and operate on the host filesystem directly when the path is under `mountTarget`. New `resolveMountSource` helper reads the workspace yaml's `mounts:`. `flush()` walks via host fs when `sandbox.hostMountSource` is set. `bashCommand` and `bashReadFile` under setup-needing providers are now sequencer-wrapped, with the boot/connect step gated by a runtime "registry is empty" predicate. New exports: `resolveMountSource`, `probeMoatRun`. New optional `Sandbox.hostMountSource` property.

### 2026-05-14 — Bash tool: MOAT 0.5.x compat

`moat version` text-output fallback. `moat run` no longer uses the removed `-d` detach flag — the framework spawns detached on the host and appends `-- sleep infinity`. Every MOAT subprocess now runs with `cwd: workspace`. Default readiness timeout bumped from 10s → 180s. `moat list --json` parser now reads both PascalCase and lowercase keys. `MOAT_RUNTIME` env var is derived from the workspace `moat.yaml`'s `runtime:` field and injected into every MOAT subprocess. `startDetached` pipes `moat run` stdout/stderr through the parent process with a `[moat:<runName>]` prefix.

### 2026-05-14 — Bash tool: scope `flush()` walk

`flush()` no longer runs `find . -type f` from the destination root, which under bind-mount providers traversed the entire user repo. The walk is now scoped to each mount's prefix (`./artifacts`, `./skills`, `./tmp`) plus the scratch directory. Hydrate seeds an empty `.keep` marker into each mount-prefix directory so `find` doesn't error on collections that start with zero refs; the flush deletion pass skips this marker.

### 2026-05-12 — Bash tool: MOAT sandbox adapter (FIX-584)

New `moat` provider for the bash tool, alongside `local`, `just-bash`, `vercel`, and `upstash`. Runs commands inside a MOAT-managed container on the same host. `createBashCapability` now returns a `cleanupBlock` to wire into `request.onFinished`. Provider-aware system-prompt context guidance. `provider.persist: true` opts into reusing one MOAT container across requests; generated `moat.yaml` files carry an `# fsdev-managed` marker so a stale file from a prior persistent session is recognized as reusable. Closes a pre-existing concurrency race in the module-level sandbox registry by sharing in-flight sandbox creation across concurrent same-scope requests.

### 2026-04-26 — Org scope rename (FIX-428) [BREAKING]

Tool-side resource scopes renamed `project` → `org`.
