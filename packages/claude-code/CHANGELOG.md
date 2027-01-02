# @flow-state-dev/claude-code

## 0.7.0

### Minor Changes

- d0bb753: Settings → Coding lists each coding agent's current models again (FIX-3570). Claude Code and Codex list only the models their installed version knows, so both move up: `@flow-state-dev/claude-code` now needs `@anthropic-ai/claude-agent-sdk` `>=0.3.358 <0.4.0`, and `@flow-state-dev/codex` needs `@openai/codex-sdk` exactly `0.180.0`. An app that installs either itself must update it, or the block refuses to start and says which version to install. Cursor's whole list now shows: a list over 64 KB was cut short and lost, which left only Composer 2.5. A Codex run that takes several turns reports the tokens of all of them, not of the last alone. A Codex run still refuses a request to leave its sandbox unless the host sets `thread.approvalPolicy`: Codex 0.180 stopped refusing by itself, so the block now asks for it. The first choice in each menu reads "Its own default (Opus 5.6)", so it no longer looks like a second copy of that model.

  Docs: the two version numbers in `packages/codex/README.md`, `apps/docs/docs/catalog/harnesses/codex.md` and `apps/docs/docs/reference/harness-runs.md`.

- 56bd242: Workstation runs your own Claude Code and Codex when they are newer than the ones it carries (FIX-3571), so Settings → Coding lists new models, and tasks can run on them, as soon as those apps update. It looks for `claude` and `codex` on your PATH and in `~/.local/bin`, and keeps its own copy when yours is older, is a prerelease, has another major version, or can't say its version. A version newer than ours is one we haven't tested. In an app of your own, turn it on with `claudeCodeHarness({ preferInstalled: true })` and `codexHarness({ preferInstalled: true })`; it is off by default.

  Docs: `preferInstalled` on the Claude Code and Codex harness pages; which copy runs, on the Workstation settings page (Coding: Models).

- cf8632d: A coding agent never runs on a key you keep for direct model calls (FIX-3430). Claude Code, Codex and Cursor each run on their own sign-in or their own key, and the direct keys (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `OPENROUTER_API_KEY`, `AI_GATEWAY_API_KEY` and the other providers') are left out of the process they start in, also when your `env` names one.

  **If Claude Code ran on `ANTHROPIC_API_KEY`, act once:** sign in with `claude`, or set the new `CLAUDE_CODE_API_KEY`. A key set there is used ahead of a sign-in. `FSD_CLAUDE_CODE_AUTH` is gone, and a server that still sets it is told to remove it.

  Removed from `@flow-state-dev/claude-code`: the `defaultAuth` option and the exports that read `FSD_CLAUDE_CODE_AUTH`. Added to `@flow-state-dev/core/harness`: `DIRECT_API_KEY_NAMES` and `withoutDirectApiKeys`, and `parseHarnessPass` also returns the direct keys it was given, in `direct`.

  A `cursorAgent` given no `env` runs inside your server's own process, so nothing can be left out there: set `env`.

  Docs: Claude Code harness page (Sign-in: `CLAUDE_CODE_API_KEY`, no `defaultAuth` or `FSD_CLAUDE_CODE_AUTH`); environment reference (add `CLAUDE_CODE_API_KEY`, remove `FSD_CLAUDE_CODE_AUTH`); harness runs reference (which keys a run gets).

- 4cda6f5: Text from outside can be checked for attempts to misuse the agent that reads it (FIX-3452). Build one check with `utility.outsideTextCheck({ model: "typesafe-ai/jev" })` and pass it as `outsideText` to `operatorGitHub`, `fetch`, `search`, `crawl`, `createBashTool`, `createMcpManager`, `claudeCodeAgent` or `claudeCodeHarness`. A flagged text still arrives, with a warning beside it, and the conversation gets an `outside-text` line naming its source, author and score. When no model can answer, the text arrives marked as not checked. Without the option nothing is checked and nothing is said. Workstation turns it on for everyone. It is a warning, not a limit on what an agent may do: files in a checkout, output a command saved to a file, a command Claude Code leaves in the background or watches, and provider-run web search are not checked. Docs: new page `build/outside-text`, after Human in the loop; the fetch, search, crawl, bash and MCP tool pages; the Claude Code page; the core, tools and workforce READMEs.
- 1f57d63: Settings in Workstation says beside each key how many tokens you used of it in the last 30 days (FIX-3430). Each call counts to the provider and key that served it, a failed call that reported tokens included, and so do calls no teammate made: a helper's, or a plugin's. A replaced key starts a count of its own. Only the last four characters of a key are stored. Tokens used before this version are shown as not placed on a key.

  Workforce's `workerUsage` view now answers `accounts` beside `workers`: tokens per provider and key, and per harness. `readWorkerUsage` returns `{ workers, accounts }`, not the workers' list alone. With the workforce kit installed, the flows of every kit in the app count what they use; a flow you pass in the app's own `flows` is counted only when its session holds the hook, as before.

  A model result and a stream's last chunk carry `account`, the provider and key ending that served them. A kit's installation can hold `everyFlow`, a change made to each flow the app's kits install. The admin kit's keys view gives each set key's `ending`.

  Docs: Workstation settings page (tokens beside each key); workforce usage guide (`accounts`, `readWorkerUsage`'s new shape); kits guide (`everyFlow`); models guide (`account` on a result).

### Patch Changes

- d526240: `claudeCodeAgent` and `claudeCodeHarness` take `readTools` (FIX-3549): tools the host vouches change nothing outside the run, served to a `read-only` run, which otherwise has no shell and no network. The host is the judge of "reads only". A run at any other level is handed `mcpTools` alone, as before.
- 664355e: A coding run that stops because Claude Code refused one of its calls with no one to ask now waits for a go-ahead instead of showing as done (FIX-3531). Claude Code's refusal text tells the model "the user doesn't want to take this action" and to stop, though a permission mode decided. The run's handle lists such calls in `declined`, with what refused each, and a harness manager holds the task on a question that names the call and the decider. Answering resumes the same session. Permission rules are unchanged.
- f18e0de: A Claude Code tool or sub-agent that fails with content blocks keeps those blocks as its item's error message, instead of `[object Object]` (FIX-3400). That message is what the UI shows and what a later model turn reads.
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

## 0.6.0

### Minor Changes

- ec17d9d: **Breaking: capabilities are now mixins (FIX-3256).** `defineCapability` is `defineMixin`, and a block reads a mixin's fns at `ctx.fns.<name>` instead of `ctx.cap.<name>`. Nothing else changes: blocks still list mixins in `uses`, configure them with `.with()`, and a mixin's helpers are still declared under `fns`. There is no alias, so update every import and call:

  - `defineCapability` → `defineMixin`; `@flow-state-dev/core/capability` → `@flow-state-dev/core/mixin`.
  - Types: `DefinedCapability`, `ConfiguredCapability`, `CapabilityRef` → `DefinedMixin`, `ConfiguredMixin`, `MixinRef`, and every other `Capability` type the same way (`CapabilityConfig` → `MixinConfig`, `InferCapabilitySessionState` → `InferMixinSessionState`, …). The type of `ctx.fns` is `InferMixinFns`.
  - Shipped mixins drop `Capability` for `Mixin`: `createMemoryCapability` → `createMemoryMixin`, `workingMemoryCapability` → `workingMemoryMixin`, `createBashCapability` → `createBashMixin`, `createMcpCapability` → `createMcpMixin`, `createTaskBoardCapability` → `createTaskBoardMixin`, `createWorkforceCapability` → `createWorkforceMixin`, `attachmentsCapability` → `attachmentsMixin`, `createClaudeCodeAgentCapability` → `createClaudeCodeAgentMixin`, `createCodexAgentCapability` → `createCodexAgentMixin`, `createCursorAgentCapability` → `createCursorAgentMixin`, and the rest, with their option types (`*CapabilityOptions` → `*MixinOptions`).
  - The renamed root exports, by package: memory `createWorkingMemoryMixin`, `workingMemoryMixin`, `createEpisodicMemoryMixin`, `episodicMemoryMixin`, `createSemanticMemoryMixin`, `semanticMemoryMixin`, `createDigestMemoryMixin`, `digestMemoryMixin`, `EpisodicMemoryMixinConfig`, `SemanticMemoryMixinConfig`, `DigestMemoryMixinConfig`, `MEMORY_MIXIN_PRESETS`, `MemoryMixinPreset`; orchestration `createTaskToolsMixin`; workforce `createWorkforceMixin`, `WorkforceMixinOptions`, `createRoutinesMixin`, `consultSessionsMixin`, `CONSULT_SESSIONS_MIXIN`, `hireWorkersMixin`, `sourceReadMixin`, `SourceReadMixinOptions`, `mcpCredentialsMixin`, `projectMcpMixin`, `PROJECT_MCP_MIXIN`, `ProjectMcpMixinOptions`, `projectWorkspaceMixin`, `PROJECT_SOURCE_MIXIN`, `WorkerMixinSelection`; harness-manager `harnessReadinessMixin`; claude-code `createClaudeCodeWorkspaceMixin`, `ClaudeCodeWorkspaceMixinOptions`; codex `createCodexAgentMixin`; cursor `createCursorAgentMixin`.
  - A board's and a memory system's handle is `.mixin`, not `.capability`: `uses: [board.mixin]`, `uses: [mem.mixin.with({ recall: false })]`.
  - A worker file picks presets under `mixins:` instead of `capabilities:`, and a stored worker's settings carry `mixins`.

  Store adapters keep their `capabilities` slots, and `GET /capabilities` and `PushCapability` are unchanged.

  Docs: every page that shows `defineCapability`, `ctx.cap`, a `*Capability` export or a worker's `capabilities:` key; the Capabilities concept, reference and "write a capability" pages become Mixins pages; packages/memory/README.md, packages/orchestration/README.md, packages/workforce/README.md, packages/harness-manager/README.md, packages/claude-code/README.md, packages/codex/README.md, packages/cursor/README.md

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

- e5237cf: `claudeCodeAgent` takes `hooks` instead of `onErrored` (FIX-3133). Pass `hooks: { blockErrored: [block] }`: blocks, not a function, run in order when the run throws, and `blockCompleted` when it returns. `onErrored` is refused by name. The workspace mixin's own reconcile runs first on that list and a caller's fills join it after; a reconcile that throws is reported on the request's logger and the caller's fills still run.

  Docs: the Claude Code reference's `claudeCodeAgent` options and the workspace mixin's failure path.

- 0a38494: `createClaudeCodeAgentMixin`, `createCodexAgentMixin`, `createCursorAgentMixin` and core's `harnessAgentMixin` declare no resources of their own: the flow registers the agent's collections because the agent is one of the generator's tools (FIX-3400). With the agent switched off (`.with({ tools: false })`, or a generator whose own `tools` leave the agent out), the flow registers none of them, since nothing would write them. `testBlock` on a generator holding one of these mixins doesn't register them either, as with any other tool; `testFlow` runs it through a flow, where they are registered.

### Patch Changes

- 5818e2e: Two follow-ups to stopping and putting back a start (FIX-3227, FIX-3236; part of FIX-3156).

  - **A failed restart names a plugin applied since the last good start, whatever the failing start left.** `lastFailure.plugins` names each enable turned off. Those names come from the allow file the failing start left, and also from the copy taken just before that start began. A start killed mid-write, leaving the allow file unreadable, no longer hides that the plugin applied before it came back off.
  - **A Claude Code check that is already stopped starts no login probe.** Under `prefer-login`, `applyClaudeCodeAuthPreference(env, { signal })` with an aborted signal keeps the key and starts nothing, instead of a probe nobody would wait on or stop.

- a382ce4: Stopping an app ends the coding-harness readiness checks it started (FIX-3236).

  - **`KitStartedHost.signal`** (optional). A kit's `onStarted` gets an `AbortSignal` that aborts as `dispose()` begins; the engine always passes it. A kit whose work starts a process, or waits on one, ends it then, so it never outlives the app. `dispose()` still gives start-up work up to five seconds before the stores close. Code that builds a `KitStartedHost` itself, a test double for instance, can pass a `signal`; without one, its kits get no stop notice.
  - **The harness kit ends every readiness check when the app stops**, whichever read started it: the start log, the readiness view, or a task's check. Claude Code's check no longer keeps running, and writing under `$HOME`, after the host stops.
  - **`harnesses({ logReadiness: true })` checks once the app serves**, as the kit's start-up work, not while the kit installs, so `dispose()` waits for it. A process that only resolves the runtime (`fsdev run`, chat) no longer prints the table. A stopped app prints no table.
  - **Claude Code's check closes its login probe when stopped.** Under `prefer-login` with `ANTHROPIC_API_KEY` set, the check first asks Claude Code whether a login works without the key. That probe now hears the check's `signal` too (`applyClaudeCodeAuthPreference(env, { signal })`), so a stop closes it instead of leaving it running for up to ten seconds. A stopped probe answers unknown: the key is kept and nothing is remembered.
  - **`harnessReadiness(slots, { signal })`**: the host's stop. Once it aborts, every running check is aborted and reads as unanswered; a check started after it reads that way at once.

  Docs: the harness kit's `logReadiness` option says the checks run once the app serves and end when it stops. The kit reference's `onStarted` host gains `signal`.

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

## 0.5.0

### Minor Changes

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

- cd7d286: `FSD_CLAUDE_CODE_AUTH` chooses whether a server's `ANTHROPIC_API_KEY` reaches Claude Code (FIX-2954). Claude Code always signs in with a key it finds over a `claude` sign-in, so a server that keeps the key for direct model calls billed every harness run to it.

  - `api-key` (default, unchanged): the key is passed when set.
  - `prefer-login`: the key is held back when Claude Code finds a sign-in without it, and passed when it finds none. Asked once per process; restart after signing in.
  - `login-only`: the key is never passed to Claude Code.

  Any other value is refused. It applies to every Claude Code process the package starts: runs, `probeClaudeCodeAccount` / `checkClaudeCodeReadiness`, and `listClaudeCodeModels`. `applyClaudeCodeAuthPreference`, `readClaudeCodeAuthPreference` and `CLAUDE_CODE_AUTH_VAR` are exported for hosts that start Claude Code themselves.

  Docs: packages/claude-code/README.md (environment / sign-in section) and the Claude Code harness page under apps/docs.

- 2b53ca2: `claudeCodeAgent()` now starts a run with a filtered environment and every hook off when the host doesn't say otherwise (FIX-2820). These were the harness kit's settings already; a direct `claudeCodeAgent()` now gets the same.

  - **`env` defaults to Claude Code's pass list**, `harnessEnv({ pass: CLAUDE_CODE_PASS })`, read when each run starts. It used to be the server's whole `process.env`. A host that needs more variables passes its own list; passing `process.env` restores the old behaviour. The list covers signing in with `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN`; a host that signs in another way must add those names, for example `harnessEnv({ pass: [...CLAUDE_CODE_PASS, "ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN"] })` for a gateway, `CLAUDE_CODE_USE_BEDROCK` with its `AWS_*` variables, `CLAUDE_CODE_USE_VERTEX` with its `GOOGLE_*` and `CLOUD_ML_REGION` variables, or `CLAUDE_CONFIG_DIR`.
  - **Hooks are off by default.** The run's settings start from `{ disableAllHooks: true }` and the host's `settings` are laid over it, so a repository's hooks don't run unless the host passes `settings: { disableAllHooks: false }`.

  Docs: packages/claude-code/README.md and apps/docs/docs/catalog/harnesses/claude-code.md (the `env` and `settings` defaults; any example that leaves `env` unset to inherit the server's environment)

- 1c21194: Coding agents can act on GitHub as an account of their own instead of as the user whose machine runs them (FIX-2979). Nothing changes for a host that sets none of these.

  - **`gitHubAccountEnv({ token, name, email })`** (`@flow-state-dev/core/harness`) builds the variables that make a run's git and `gh` act on github.com as that account: `GH_TOKEN` and `GITHUB_TOKEN`, the commit author and committer, github.com's credential helpers replaced by one that answers with the token, and `git@github.com:` / `ssh://git@github.com/` remotes reached over https so the user's ssh key isn't used. `GH_TOKEN_CREDENTIAL_HELPER` is that helper. `gitHubAccountFrom(settings, names)` reads an account from three named settings, all or none, and throws naming the missing ones when only some are set.
  - **`extraEnv`** on `claudeCodeHarness`, `cursorHarness` and `codexHarness`: variables set on every run over the harness's pass-list, such as `gitHubAccountEnv(account)`.
  - **`pullRequestsAs: { token }`** on `localWorkspaceHost` and `localRepoWorkspaceHost`: `land` pushes a run's branch to its pull request's repository over https with that token, and `gh` opens the pull request with it. github.com only: a pull request whose repository is on any other host is refused as `pull-request-host` before anything is pushed or `gh` starts. A local merge is unchanged.
  - **`agentToken`** on `operatorGitHub`: a subscription's self is the account that token belongs to, so the own screen drops the agents' comments and hears the operator's. Reads still use the operator's token. A follow saved before this keeps the self it was saved with.

  Docs: packages/core/README.md and apps/docs/docs/concepts/coding-harnesses.md (`gitHubAccountEnv` beside `harnessEnv`; a host giving its agents their own GitHub account) · packages/claude-code, cursor and codex READMEs and apps/docs/docs/catalog/harnesses/ (`extraEnv`) · packages/workspace/README.md (`pullRequestsAs`) · packages/workforce/README.md (`operatorGitHub`'s `agentToken`) · apps/docs/docs/catalog/starters/teammates.md (the `TEAMMATES_AGENT_*` settings and adding the operator to the trusted reviewers)

- 019b156: A harness is a core value, and the harness packages no longer depend on the harness manager (FIX-2928).

  - **`@flow-state-dev/core/harness` exports `Harness`, `harnessSchema` and `HarnessFeeds`**, beside `HarnessBlock`, plus the tool-approval feed's types (`HarnessToolApprovalHook`, `HarnessToolApprovalRequest`, `HarnessToolApprovalDecision`). A harness package, or a harness of your own, imports these from core.
  - **One feed type.** A task run and a session turn both hand a harness `HarnessFeeds`. Required: `cwd`, `resume`, `onSession`, `onUsage` and `worktree` (the run's directory, for a fence that names it; a task run now hands it too). Optional: `model` (a session turn's pick), `onSteerable`, `onActivity`, `onEvent`, `onToolApproval`.
  - **Breaking:** `@flow-state-dev/harness-manager` no longer exports `Harness`, `HarnessFeeds`, `HarnessSessionFeeds` or the tool-approval feed types. Import them from `@flow-state-dev/core/harness`; `HarnessSessionFeeds` is `HarnessFeeds`. No alias.
  - **Breaking: `claudeCode()` is gone; fill `claudeCodeHarness()` instead,** the way you fill `codexHarness()` and `cursorHarness()`: `fill: { [harnesses.slots.harnesses]: [claudeCodeHarness(), claudeCodeHarness({ plan: true })] }`. `plan: true` gives the `claude-code-plan` value. A run's work collections (`observed-file-ops`, `observed-gaps`, the plan record) are served by the flow that runs it, so there is no `claude-code` flow.
  - `@flow-state-dev/codex` and `@flow-state-dev/cursor` drop their dependency on `@flow-state-dev/harness-manager`.

  Docs: packages/claude-code/README.md · packages/harness-manager/README.md · apps/docs/docs/reference/kits.md, apps/docs/docs/reference/harness-runs.md and apps/docs/docs/build/webhooks/github-reviews.md (every `claudeCode()` becomes `claudeCodeHarness()` in the `harnesses` fill; the `claude-code` flow is gone)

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

- a29ccea: Removing a worktree can now take the agent state Cursor and Claude Code kept for its path (FIX-2252).

  - **`onRemoved` on `localWorkspaceHost` and `localRepoWorkspaceHost`.** A list of hooks `remove` calls with the removed directory, after git has removed it and while it still holds the place. `RemovedWorktree` gains `leftBehind: { path, reason }[]`: what a hook could not take, and any hook that threw. A hook never fails a removal that already happened. `removeMergedWorktrees` reports each removed worktree's `leftBehind`.
  - **`cursorStateRemover({ env? })`** from `@flow-state-dev/cursor`: deletes the agent store Cursor's SDK names for that exact path (and for the short link a deep path reached Cursor through), the transcripts of that store's agents, and the link. A path that flattens to the same project folder (`/a/b` and `/a-b`) keeps its state. `env` is the environment the runs get; their `HOME` is where the store is. Default: this process's environment.
  - **`claudeCodeStateRemover({ env? })`** from `@flow-state-dev/claude-code`: deletes Claude Code's project folder for the path (under `CLAUDE_CONFIG_DIR`, or `.claude` in `HOME`) only when every transcript in it ran in that path or below it. A folder that another path's transcripts share, or one with no transcript that says, is kept and named as left behind.
  - **`fsdev worktrees --remove` and `--remove-merged`** register both removers, under the account's own home, and print each `left behind` path with its reason.
  - Codex keeps its sessions by date rather than by path, so it has no remover. A worktree removed with plain `git worktree remove` keeps its state.

  Docs: apps/docs/docs/reference/harness-runs.md (what removing a worktree takes for each harness, and how a host registers `onRemoved`), and the CLI reference for `fsdev worktrees` (`--remove` reports anything left behind).

### Patch Changes

- c5e6759: A running coding task's note says what its run is doing now, in words a person reads, the same for every harness (FIX-2984).

  - **`HarnessActivity` gains `{ kind: "thinking" }`.** A harness reports a whole block of reasoning as thinking, with no text: a host can say the run is thinking, never what the model reasoned. `harnessActivityOf` maps Codex's and Cursor's `reasoning` event and Claude Code's `reasoning_complete` to it; reasoning deltas are still not activity. Claude Code reports each thinking block, and Cursor its reasoning, beside the tool calls they already reported. A host that switches over `activity.kind` handles a third kind.
  - **The task's `statusNote` reads as a sentence.** harness-manager writes a tool call as what the run is doing to what: `Running pnpm test`, `Editing src/a.ts`, `Reading README.md`, `Searching "codename"`, `Fetching https://…`, `Updating the plan`, else `Using <tool>` and what it touches. Thinking reads `Thinking…`; a message still reads as its first line. It was `<tool>: <what it touches>` (`Edit: src/a.ts`).
  - **The run's own phases are noted too.** A run notes `Preparing worktree…` as it starts, and `Checking the work…` while its mode's completion check runs, through the same fenced write, so a replaced attempt's note still declines. A retried task no longer shows its last attempt's note while the new one starts, and a completed task's last note is its last phase.

  Docs: packages/core's harness reference (`HarnessActivity`, the `thinking` kind and what each harness reports) and apps/docs's harness-manager page (what a task's `statusNote` says while it runs, with the phase notes).

- 60c2c3f: A message on a coding task whose pull request merged or closed is answered by a read-only run, held by the harness itself, not by the prompt (FIX-2900).

  - **Harness access.** `@flow-state-dev/core/harness` adds `HarnessAccess` (`"full" | "read-only"`), an optional `access` feed on `HarnessFeeds`, and `HarnessBlock.enforcesReadOnly`: a harness's word that it holds a `read-only` run with its vendor's own limit. With no feed, or `"full"`, every harness builds the options it built before.
  - **The harness manager** feeds `read-only` to the run that answers a person's message on a task whose pull requests merged or closed, and to a retry of that turn. An open pull request, a first turn, and a wake whose pull request couldn't be read from GitHub keep full access. A harness that doesn't declare `enforcesReadOnly` gets no run there: the task settles with a note that a change needs a new task. The scripted stub harness declares it, and does nothing in its checkout on a read-only run.
  - **Claude Code** (`claudeCodeAgent({ access })`): a read-only run is offered `Read`, `Grep` and `Glob` only, in `dontAsk`, with no approval seam, no relayed or checkout MCP server and no checkout settings (`settingSources: []`), so it doesn't load the checkout's `CLAUDE.md` either.
  - **Codex** (`codexAgent({ access })`): a read-only run runs in Codex's `read-only` sandbox, never asks, and has no network. Its shell can still read (`git log`).
  - **Cursor** (`cursorAgent({ access })`): a read-only run is offered reading tools only (`read`, `grep`, `glob`, `ls`, `semSearch`, `readLints`, `readTodos`), with no MCP server, custom tool, subagent or checkout settings.
  - On a read-only run, each harness's limit wins over anything its own options set. The three shipped harnesses declare `enforcesReadOnly` and take the feed from the harness kit.

  Docs: apps/docs/docs/reference/harness-runs.md (_Talking to a run_: a message once the work is done is answered read-only, and what each harness can still do; _Per-agent options_: `access` on each agent, `enforcesReadOnly`), and the core, harness-manager, claude-code, codex and cursor READMEs.

- c502c54: A Claude Code run's `usage.inputTokens` now counts cached input (FIX-1178). It was only the uncached part of the prompt, so a run that read from the prompt cache under-reported its tokens while `cost` charged for all of them. Cache reads and cache writes are both counted as input, matching what the run's spend report already did.

  Docs: packages/claude-code/README.md (wherever the handle's `usage` is described)

- 35dd5bc: `claudeCodeHarness()` accepts `extraAllowedTools`, tools added to its default `Read`, `Write`, `Edit` and `Bash` list, so a host can offer `Skill`, `Grep` or `Glob` without writing its own harness. Pre-approving `Grep` or `Glob` skips path prompts, including outside the working directory. The harness still loads project settings only, with hooks off. Optional `disableSkillShellExecution` fences inline shell snippets in skill files when a host needs that (FIX-2877).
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

## 0.4.0

### Minor Changes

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

- 5b2bd16: Documents: PDFs, text, Markdown, CSV and code files reach every model and harness (FIX-2520).

  - **contracts / core:** the attachment list takes text-like files (`ATTACHMENT_TEXT_TYPES`: text, Markdown, CSV, JSON, YAML, HTML, XML; source files as `text/plain`) beside images and PDFs. Each counts as a document against the five per message. `attachmentMediaType({ name, type })` types a picked file by its extension for text-like files (a browser types `.ts` as video); `ATTACHMENT_ACCEPT` is the `<input accept>` list for everything the list takes. `attachmentSentAs(mediaType, accepts)` says how a file reaches a target: a text-like file always as text headed `### <filename>` (`formatAttachmentText`), a PDF as a file where the target's `accepts` lists it and as its text elsewhere, an image only as a file. `AttachmentTextTooLargeError` (`code: "pdf_text_too_large"`) names a PDF whose text is over 200 KB.
  - **core:** a generator's model calls send a PDF as a file where the model's provider reads PDFs (Anthropic, OpenAI, Google) and as its extracted text for any other provider; `ModelResolver.prepareMessages` takes an optional `{ accepts }` target. The provider is read from `providerOf`, so a resolver that maps its own model aliases should map `providerOf` too. From `@flow-state-dev/core/harness`: `readHarnessTurnFiles(harness, ctx, accepts, files)` refuses, reads and splits a turn's files into those the harness reads and the text of the rest, and `promptWithTurnText(prompt, turn)` puts that text after the prompt. `HarnessAttachmentBytes` gains `text()`. `refuseUnacceptedAttachments` now passes a PDF or text-like file to a harness that declares `accepts`, since it can take the document's text.
  - **engine:** the upload route checks a document before storing it: a text-like file must be UTF-8 with no NUL bytes and at most 200 KB, refused over it with its size, never cut (413 `attachment_text_too_large`, 415 `attachment_not_text`); a PDF must open and have at most 100 pages (413 `pdf_too_many_pages`, 415 `pdf_unreadable`). A PDF's text is extracted once at upload, page by page, a page with no text layer saying so, and kept in the blob store beside the PDF, claimed and deleted with it. A turn whose target gets a PDF's text fails before the target is called when that text is over 200 KB. New dependency: `unpdf`.
  - **claude-code:** reads PDFs as document blocks; a text-like file goes as text after the prompt.
  - **codex / cursor:** a PDF and a text-like file go as their text after the prompt. A scanned page has no text to hand over, and says so.
  - **ui:** the composer takes every type the list takes by default, types text-like files by name, and refuses a text file over 200 KB, and a PDF the server counts over 100 pages, by name.

  Docs: the documents table in the attachments guide (each type by target: a generator by provider, Claude Code, Codex, Cursor; that a scanned page has no text for Codex, Cursor and a provider that can't read PDFs; text files whole up to 200 KB, refused over it; PDFs to 100 pages; Word, Excel and PowerPoint refused); the limits line for PDFs and text files in packages/contracts/README.md; `readHarnessTurnFiles` and `promptWithTurnText` in packages/core/README.md; a line in packages/claude-code/README.md, packages/codex/README.md and packages/cursor/README.md on documents; the composer's default `accept` in the ui registry docs.

- c7c2a14: `@flow-state-dev/claude-code` has one entry, the package root, and every name on it says `ClaudeCode`, the way Codex's say `Codex` and Cursor's say `Cursor`. The three harnesses keep their translation and emitter internals off their public entries (FIX-2458).

  - **claude-code:** import from `@flow-state-dev/claude-code`. The `./sdk` and `./cli` entries are gone. `./cli` (`defaultResolveClaudeCli`, `defaultClaudeCliExec` and their types) is removed outright.
  - **claude-code renames, with no alias:**
    - `SDK_SESSION_ID_KEY` → `CLAUDE_CODE_SESSION_ID_KEY` and `SDK_AGENT_RUNS_KEY` → `CLAUDE_CODE_AGENT_RUNS_KEY`. The stored key values are unchanged.
    - `claudeAgentSessionStateSchema` → `claudeCodeSessionStateSchema`.
    - `SandboxSettings` → `ClaudeCodeSandboxSettings`.
    - `defaultResolveClaudeAgent` → `defaultResolveClaudeCodeAgent`, `createDefaultResolveClaudeAgent` → `createDefaultResolveClaudeCodeAgent`, and `SdkImporter` → `ClaudeCodeSdkImporter`.
    - `CLAUDE_SIGN_IN_REMEDY` → `CLAUDE_CODE_SIGN_IN_REMEDY`, `probeClaudeAccount` → `probeClaudeCodeAccount`, `ClaudeAccountProbe` → `ClaudeCodeAccountProbe`, and `ProbeClaudeAccountOptions` → `ProbeClaudeCodeAccountOptions`.
    - `createClaudeAgentSessionProvider` → `createClaudeCodeSessionProvider` and `ClaudeAgentSession` → `ClaudeCodeSession`.
    - `CLAUDE_SDK_SOURCE` → `CLAUDE_CODE_SOURCE`. Its value, `claude-code/sdk`, is unchanged.
    - Handle and wire types: `sdkAgentHandleSchema` → `claudeCodeAgentHandleSchema`, `SdkAgentHandle` → `ClaudeCodeAgentHandle`, `SdkResultSubtype` → `ClaudeCodeResultSubtype`, and `SdkMessageLike` → `ClaudeCodeSdkMessage`.
    - Resolver and query types: `ResolveClaudeAgent` / `ResolvedClaudeAgent` → `ResolveClaudeCodeAgent` / `ResolvedClaudeCodeAgent`, `ClaudeAgentQuery` / `ClaudeAgentQueryOptions` → `ClaudeCodeQuery` / `ClaudeCodeQueryOptions`, `ClaudeAgentSettingSource` → `ClaudeCodeSettingSource`, and `ClaudeAgentSystemPrompt` → `ClaudeCodeSystemPrompt`.
    - Approval types: `ToolApprovalRequest` / `ToolApprovalDecision` → `ClaudeCodeToolApprovalRequest` / `ClaudeCodeToolApprovalDecision`.
    - Work record: `OBSERVED_FILE_OPS` → `CLAUDE_CODE_FILE_OPS` and `OBSERVED_GAPS` → `CLAUDE_CODE_GAPS`. Their storage keys are unchanged.
    - Work record, continued: `observedFileOpsCollection`, `observedGapsCollection`, `observedFileOpStateSchema`, `workRecorderResources` and `ObservedFileOpKind` → `claudeCodeFileOpsCollection`, `claudeCodeGapsCollection`, `claudeCodeFileOpStateSchema`, `claudeCodeWorkRecorderResources` and `ClaudeCodeFileOpKind`.
    - Errors: `ClaudeAgentSdkNotInstalledError` → `ClaudeCodeSdkNotInstalledError` and `ClaudeAgentRunError` → `ClaudeCodeAgentRunError`. Their `code` values are unchanged.
    - Usage: `readClaudeUsage` / `ReadClaudeUsageOptions` → `readClaudeCodeUsage` / `ReadClaudeCodeUsageOptions`.
    - Workspace capability and options: `createWorkspaceAgentCapability` → `createClaudeCodeWorkspaceCapability`, `containmentSandbox` → `claudeCodeContainmentSandbox`, and `WorkspaceAgentCapabilityOptions` / `WorkspaceCollectionSpec` → `ClaudeCodeWorkspaceCapabilityOptions` / `ClaudeCodeWorkspaceCollectionSpec`.
    - Workspace outcomes: `WORKSPACE_OUTCOMES` → `CLAUDE_CODE_WORKSPACE_OUTCOMES`, with its storage key unchanged. `workspaceOutcomesCollection`, `workspaceOutcomeStateSchema` and `workspaceResources` → `claudeCodeWorkspaceOutcomesCollection`, `claudeCodeWorkspaceOutcomeStateSchema` and `claudeCodeWorkspaceResources`.
  - **claude-code: newly on the entry.** Every type a public option names is now exported too: `ClaudeCodeCanUseTool` and `ClaudeCodeSdkToolDecision` (`ClaudeCodeQueryOptions.canUseTool`) and `ClaudeCodeSpawnOptions` (`ClaudeCodeQueryOptions.spawnClaudeCodeProcess`). An option callback's context is core's `HarnessCallbackContext`, from `@flow-state-dev/core/harness`.
  - **cursor:** `CursorAgentOptions.model` spells out its type, `string | CursorModelSelection` or a resolver of one, instead of naming a type the entry didn't export.
  - **claude-code: removed from the entry, with no alias:**
    - The plan record names, which were re-exported from core: `OBSERVED_PLAN`, `OBSERVED_PLAN_LIST`, `observedPlanCollection`, `observedPlanListCollection`, `observedPlanItemStateSchema` and `ObservedOutcome`. Import them from `@flow-state-dev/core/harness`.
    - `runNamespace`, which was core's `harnessRunNamespace` under a second name.
    - The translation layer and the item emitter: `createTranslateState`, `drainUnsettledObservations`, `translateSdkMessage`, `TranslateState`, `createEmitState`, `emitTranslatedEvent`, `closeStreamingItems`, `finalizeOpenItems`, `EmitState` and `TranslatedEvent`.
    - The work recorder, `createWorkRecorder`, `WorkRecorder` and `WorkRecorderOptions`. It reads the translation layer's events, so no host could feed it. The block records its own work with `recordWork`, and the two collections it writes stay on the entry.
    - Internal helpers: `canonicalFilePathKey`, `UpsertableCollection` and `usageWindowOf`.
  - **codex, cursor:** the translation layer and the item emitter leave the public entry, with no alias: `translateCodexEvent`, `translateCursorMessage`, and both packages' `createEmitState`, `emitTranslatedEvent`, `finalizeOpenItems` and `EmitState`. No app imports them. A host reads a run through its block's items and handle.

  Docs: packages/claude-code/README.md (one entry, `@flow-state-dev/claude-code`; every renamed name; the `/cli` paragraph goes; the plan record is imported from `@flow-state-dev/core/harness`), packages/codex/README.md and packages/cursor/README.md (no translation or emitter names on the entry), apps/docs/docs/tools/claude-code-sdk.md (the entry and the renamed names), apps/docs/docs/orchestration/harness-manager.md (`readClaudeCodeUsage`), apps/docs/docs/workforce/projects.md (the renamed Claude Code names it shows), apps/docs/docs/api/package-roots.md (rows for claude-code, codex and cursor: each root runs one vendor's coding agent as a block, through one public entry, and shared shapes come from `@flow-state-dev/core/harness`), packages/shift-manager/README.md (the claude-code import path)

- a06ad2d: The three coding harnesses list their models in one shape, and build their environment from one base (FIX-2458).

  - **core:** `@flow-state-dev/core/harness` exports `HarnessModelInfo` and `HarnessModelList`, the shape every harness's model list answers in, and `HARNESS_BASE_PASS`, the 13 variables every harness's child process needs (`PATH`, `HOME`, `USER`, `SHELL`, `TMPDIR` and the proxy settings in both cases). Build a harness environment of your own with `harnessEnv({ pass: [...HARNESS_BASE_PASS, "MY_KEY"] })`.
  - **cursor:** `listCursorModels({ env })` asks the Cursor SDK which models the signed-in account can run, with no run. It asks in a process whose environment is exactly `env`, as a run with that `env` runs, so the list is the account that run signs in as (its `CURSOR_API_KEY`, or else the stored login under its `HOME`), never the server's own key. It answers a `HarnessModelList` whose models carry the variants Cursor runs each at (`CursorModelVariant`: the `params` to hand the block's model selection). It never throws: a list it can't read is `failed` with the reason. `ListCursorModelsOptions` is its options. If your app stores a variant pick as one string, the reference app's form is `model?param=value` (`grok-4.7?reasoning_effort=high`). A pick stored in an older `model:variant` form (`grok-4.7:high`) reaches Cursor as an unknown model id, and Cursor refuses the run with its own error. It never runs another model.
  - **claude-code:** `listClaudeModels` is renamed to `listClaudeCodeModels`, and `ListClaudeModelsOptions` to `ListClaudeCodeModelsOptions`. `ClaudeModelInfo` and `ClaudeModelList` are removed; use `HarnessModelInfo` and `HarnessModelList` from `@flow-state-dev/core/harness`. The old names are removed, with no alias.
  - **codex:** `CodexModelInfo` and `CodexModelList` are removed; `listCodexModels` answers a `HarnessModelList` from `@flow-state-dev/core/harness`. The old names are removed, with no alias.
  - **claude-code, codex, cursor:** `CLAUDE_CODE_PASS`, `CODEX_PASS` and `CURSOR_PASS` are `HARNESS_BASE_PASS` plus each harness's own keys and certificates. Their names are unchanged.

  Docs: packages/core/README.md (`HarnessModelInfo`, `HarnessModelList` and `HARNESS_BASE_PASS` on the harness subpath), packages/cursor/README.md (a model-list section for `listCursorModels`, its variants and its never-throws contract), packages/claude-code/README.md (`listClaudeCodeModels` for `listClaudeModels`; the list answers core's `HarnessModelList`), packages/codex/README.md (`listCodexModels` answers core's `HarnessModelList`; the pass-list is the base plus Codex's names), apps/docs/docs/tools/coding-agents.md (the model list and the shared environment base, the same for all three), apps/docs/docs/tools/claude-code-sdk.md (`listClaudeCodeModels` in "Choosing the model"), apps/docs/docs/tools/codex.md (`HarnessModelList` in its model-list section), apps/docs/docs/tools/cursor.md (`listCursorModels` and picking a variant)

- ec679dd: The three coding harnesses refuse an SDK they weren't tested against, the same way, and their readiness checks say so first (FIX-2458).

  - **claude-code:** the peer range for `@anthropic-ai/claude-agent-sdk` is `>=0.3.316 <0.4.0` instead of `*`. `claudeCodeAgent` now refuses to build against an installed SDK outside that range, as Codex and Cursor already did. A different SDK version can change the wire this package translates, which shows up as malformed items. Install a version in the range.
  - **claude-code, codex, cursor:** each readiness check now reports the SDK first. An SDK outside the tested range answers `ready: false` with a reason naming both versions. A missing SDK answers `ready: false` too. Either way the remedy is to install the tested range. `checkClaudeCodeReadiness`, `checkCodexReadiness` and `checkCursorReadiness(env, options)` take `readInstalledSdkVersion` for a host's own check. The block always reads the installed SDK, and there is still no option to bypass its refusal. New option types: `ClaudeCodeReadinessOptions`, `CodexReadinessOptions` and `CursorReadinessOptions`.
  - **codex, cursor:** the version helpers leave the public entry: `TESTED_SDK_VERSION`, `assertTestedSdkVersion`, `readInstalledCodexSdkVersion` and `readInstalledCursorSdkVersion`, the `InstalledSdkVersion` and `InstalledSdkVersionReader` types, and `CodexSdkVersionMismatchError` and `CursorSdkVersionMismatchError`. They are removed, with no alias. To ask whether the SDK will run, call the package's readiness check. All three packages now throw the same refusal from core's SDK gate. Its `code` is `HARNESS_SDK_VERSION_MISMATCH`, replacing `CODEX_SDK_VERSION_MISMATCH` and `CURSOR_SDK_VERSION_MISMATCH`. The refusal is thrown when the block is built, never written into an item or stored.
  - **core, claude-code, codex, cursor:** `engines.node` is now `>=22.3.0` (was `>=22`). Core's SDK gate reads the installed SDK through `process.getBuiltinModule`, which Node added in 22.3. On an older Node, the gate can't read the version and refuses the SDK.
  - **codex, cursor:** `TranslatedEvent`, the type of the translation layer's output, leaves the public entry. No app imports it. Removed, with no alias.

  Docs: packages/claude-code/README.md (the peer range, the build-time refusal, and readiness reporting the SDK), packages/codex/README.md and packages/cursor/README.md (the version helpers and mismatch classes are gone; readiness answers whether the SDK will run; the refusal's code is `HARNESS_SDK_VERSION_MISMATCH`), apps/docs/docs/tools/coding-agents.md (an unusable SDK is a readiness answer, the same for all three), apps/docs/docs/tools/cursor.md (the failure table names `HARNESS_SDK_VERSION_MISMATCH`, not a Cursor version class), apps/docs/docs/tools/claude-code-sdk.md (the supported SDK range)

- 5e9123d: A stopped run reads as a stop in all three coding harnesses, whatever stopped it (FIX-2458).

  - **claude-code, codex, cursor:** the error a stopped run throws is abort-like to core's `isAbortLike`, whether the signal fired with no reason, a deadline's `TimeoutError` or a plain `Error`. The root of its `cause` chain is an `AbortError` whose message is the reason. Tell a stop from a failure with `isAbortLike(err)`, the same way for all three. A harness block used as a generator's tool now stops the generator when its run is stopped, where before the model was handed a failed call.
  - **claude-code:** a stopped run throws the new `ClaudeCodeAgentAbortedError` (`code: "CLAUDE_CODE_AGENT_ABORTED"`), with `sessionId`, the session to resume, and `reason`, the signal's own reason. Before, it threw the signal's reason itself. If you compared the thrown error with your signal's reason, or checked it for `TimeoutError`, read `err.reason` instead. The error item a stopped run shows is unchanged.
  - **codex, cursor:** `CodexAgentAbortedError` and `CursorAgentAbortedError` take the signal's reason as a second constructor argument and expose it as `reason`. Their `sessionId`, `code` and message are unchanged.

  Docs: packages/claude-code/README.md (`ClaudeCodeAgentAbortedError` among the errors; a stop is read with `isAbortLike`), packages/codex/README.md and packages/cursor/README.md (their stop errors are abort-like whatever the reason, with `reason`), apps/docs/docs/tools/coding-agents.md (telling a stop from a failure with `isAbortLike`, the same for all three), apps/docs/docs/tools/claude-code-sdk.md (a stop throws `ClaudeCodeAgentAbortedError`, no longer the signal's reason)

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

- f9daf5a: A flow and its sessions can say what they are, so a flow list reads by who and what instead of by hashed ids (FIX-2875).

  - **core / engine / client:** `defineFlow({ description })` goes out on the flow list as `FlowListEntry.description`. `session.label: ({ id, state }) => string | undefined` names a session on every read of it, as `SessionSummary.label`. It sees only the state the session shows (readonly and exposed fields). A label that throws leaves that session unlabelled, and the server warns once for that flow kind.
  - **react:** `FlowNavigator` reads a session's title, then its `label`, then a shortened id (derived ids such as `dsx_…` shorten too). In every app that uses `FlowNavigator`, a collection flow with one copy whose id is the flow's kind draws one level; a single copy with a different id keeps its own line. Sessions run with no session id of their own (`ephemeral_…`) fold into one closed "One-off runs (N)" line, together with every run they started. An empty session list shows the flow's description, which is also the flow line's tooltip.
  - **devtool:** each session line has a copy button for its id.
  - **workforce:** every worker flow labels a session by its worker's name (a standard worker's `name:`, else the worker id), plus the task id for a task's session. The `agent` worker flow and service flows have descriptions; so do harness manager's `coder` and `harnesses` flows and the Claude Code kit's flow.

  Docs: apps/docs (flow definition: `description`, `session.label`; the DevTool's flow tree)

- f082d06: Stopping a coding-agent run now ends the commands the agent started, not only the agent's own process (FIX-2671). Before, a stopped run (an abort, a deadline, a steer, a held tool approval) could leave a `tsc`, a test worker, a dev server or an install the agent was running in the background, holding its memory.

  - `claudeCodeAgent`: off Windows the Claude Code process runs in its own process group. The SDK's abort-time `SIGTERM` and the block's `SIGKILL` after `abortExitGrace` go to the whole group.
  - `cursorAgent` with `env` set: off Windows the runtime's child process runs in its own process group. When a cancelled run is closed, the group gets `SIGTERM` at once and `SIGKILL` after the existing 10s close grace. A run that finishes normally is closed the way it was before.
  - These processes no longer receive a terminal's Ctrl-C aimed at the server. They still exit when the server exits: Claude Code when its stdin closes, Cursor's child when its IPC channel closes.
  - Windows: unchanged. The signals reach the agent's process alone.
  - Codex (`@flow-state-dev/codex`) is unchanged. Its SDK spawns the CLI itself and exposes no process to signal.

  Docs: none needed beyond the JSDoc on `abortExitGrace`, `claudeCodeAgent` and the Cursor child runtime.

- 714e98f: A harness run that is still working is no longer stopped at a short limit on how long it has run. Coding runs and harness session turns are stopped once the harness has sent nothing for 20 minutes, and they fail with a message that names the harness, such as "No output from Claude Code for 20 mins; stopped." A cap on total run time, 4 hours by default, stops a run that loops while still sending events. (FIX-2794)

  - **Coding runs.** `harnessManager` and the harness kit take `idleTimeoutMs` (default 20 minutes). `runTimeoutMs` is now an optional cap on a run's total time, 4 hours by default; pass `0` to turn it off. Before, it was required, and the kit capped every run at 20 minutes. A run stopped at its cap fails saying so, such as "Claude Code ran for 1 hr, its cap on run time; stopped.", not with the harness's aborted error. `harnessManager` also takes `harnessLabel`, the harness's name in the stop message, which the kit fills from each harness's `label`. `codingDrainBudgetMs` takes `idleTimeoutMs` too. A shutdown waits out a cap you set; with the default cap, or with it off, `codingDrainBudgetMs` gives a run's harness 20 minutes before the run is cancelled.
  - **Session turns.** `harnessSessionFlow` takes `idleTimeoutMs` (default 20 minutes) and `harnessLabel`. `turnTimeoutMs` is now an optional cap, 4 hours by default; pass `0` to turn it off. Before, every turn was capped at 60 minutes. A turn stopped at its cap ends with the same words as a coding run's cap. A turn stopped for silence is recorded as `timedOut`, like one stopped at the cap.
  - **The harness contract.** A new optional feed, `onEvent` (type `HarnessEventHook`, helper `reportHarnessEvent` in `@flow-state-dev/core/harness`), is called on every event a run sends. `claudeCodeAgent`, `codexAgent` and `cursorAgent` call it, and `codexHarness()` and `cursorHarness()` pass it on. **If you write your own harness slot and pick feeds by name, pass `onEvent` on too.** A harness that never calls it is stopped after the idle window, however busy it is.
  - **Checkout locks.** A coding run's checkout lock is marked live on its events, so a long run keeps its lock. The stale window is sized from the idle window rather than from a run's length.

  Docs: apps/docs/docs/orchestration/harness-manager.md (`runTimeoutMs` is an optional cap, 4 hours by default, `0` for none; `idleTimeoutMs` and `harnessLabel`; the drain budget's run term), the harness kit page (the `idleTimeoutMs` key; `runTimeoutMs` 4 hours by default, `0` for none), the session flow's `turnTimeoutMs` (4 hours by default, `0` for none), apps/docs/docs/tools/codex.md and cursor.md (`onEvent` on the block's options), the harness contract reference (`onEvent`, `HarnessEventHook`, `reportHarnessEvent`).

- Updated dependencies [091a1dd]
- Updated dependencies [04812f3]
- Updated dependencies [61efa05]
- Updated dependencies [ffbe992]
- Updated dependencies [c105282]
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
- Updated dependencies [abed271]
- Updated dependencies [3d8d4cb]
- Updated dependencies [e5a9596]
- Updated dependencies [c064858]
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
- Updated dependencies [c7ce9ff]
- Updated dependencies [8e70af6]
- Updated dependencies [95d9686]
- Updated dependencies [3930a0f]
- Updated dependencies [cd1a560]
- Updated dependencies [1600ca1]
- Updated dependencies [7e4bca5]
- Updated dependencies [f5caf94]
- Updated dependencies [dde9a4b]
- Updated dependencies [6b360fa]
- Updated dependencies [a62f6d0]
- Updated dependencies [556aabe]
- Updated dependencies [41dcd7e]
- Updated dependencies [1d23553]
- Updated dependencies [2e63b30]
- Updated dependencies [e238e18]
- Updated dependencies [cc91d7a]
- Updated dependencies [3f23173]
- Updated dependencies [e9722ee]
- Updated dependencies [c049036]
- Updated dependencies [c049036]
- Updated dependencies [c049036]
- Updated dependencies [74a7b9d]
- Updated dependencies [b43424c]
- Updated dependencies [23517c7]
- Updated dependencies [182fb96]
- Updated dependencies [1a2eaf3]
- Updated dependencies [3ef3979]
- Updated dependencies [0e0df19]
- Updated dependencies [8d4dd64]
- Updated dependencies [d3a6855]
- Updated dependencies [ae106d2]
- Updated dependencies [2b3b34d]
- Updated dependencies [030eb14]
- Updated dependencies [33c4312]
- Updated dependencies [f9daf5a]
- Updated dependencies [3c22491]
- Updated dependencies [de09b77]
- Updated dependencies [6407fbf]
- Updated dependencies [c82adfa]
- Updated dependencies [aa45e92]
- Updated dependencies [4fdcaed]
- Updated dependencies [269ab76]
- Updated dependencies [8ccec52]
- Updated dependencies [92f6901]
- Updated dependencies [03be7e4]
- Updated dependencies [6b68a97]
- Updated dependencies [546603f]
- Updated dependencies [4a6643c]
- Updated dependencies [e77c376]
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
- Updated dependencies [13e3970]
- Updated dependencies [c9d33ff]
- Updated dependencies [bb95ce1]
- Updated dependencies [d23352d]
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
  - @flow-state-dev/harness-manager@0.6.0
  - @flow-state-dev/workspace@0.5.0

## 0.3.1

### Patch Changes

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

## 0.3.0

### Minor Changes

- 151309c: Harness readiness: which coding harnesses can run on this machine, and what to do about one that can't. Core adds the neutral `HarnessReadiness` and `HarnessReadinessCheck`. Each integration ships a check: `checkClaudeCodeReadiness`, `checkCodexReadiness` and `checkCursorReadiness`, each with its sign-in remedy. `@flow-state-dev/harness-manager` adds `harnessReadiness(slots)`, which checks once and re-checks on request. It also adds `harnessReadinessAction` for a read with Re-check, `harnessReadinessCapability` for the coordinator's context, `formatHarnessReadiness` for the start log, and `refusal(harness)` for a coding flow's pre-start gate (FIX-2391).

### Patch Changes

- 7abb994: `claudeCodeAgent` leaves no error item when its run is stopped after an `onToolApproval` feed held a call. The stop is the wait for the user's answer, so only the "Waiting on approval" status shows; the run still throws its signal's reason for the host to read. A stop after any other decision still shows its error item (FIX-2472).
- 1fb64c9: `harnessManager({ approveTools: true })` makes a run's tool call that isn't pre-allowed wait for a person's approval as the task's hold, then resumes the same coding session on Allow, Allow for this run, or Deny; claude-code's `onToolApproval` gains a `held` decision, and react's `useApproval` gains `approveWith`, `rejectWith` and `approveOptionsOf` (FIX-2389).
- 0a4bbf2: `claudeCodeAgent` takes `settings`, a settings layer in Claude Code's `settings.json` shape that sits above every source `settingSources` loads. `settingSources: ["project"]` with `settings: { disableAllHooks: true }` loads a trusted repository's `CLAUDE.md` and skills with its hooks off. With `mcpTools` set, `disableClaudeAiConnectors: true` is still merged in. `@flow-state-dev/cursor` exports `CURSOR_PASS`, the environment pass-list a Cursor run needs, for `harnessEnv({ pass: CURSOR_PASS })` (FIX-2421).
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

- 0d55d46: A session keeps a record of the pull requests it opened (FIX-2268). Core adds the `observed-pull-requests` collection (`observedPullRequestsCollection`), one writer (`writePullRequests`), a replaceable GitHub rule (`githubPullRequestRule`, `DEFAULT_PULL_REQUEST_RULES`) and the recorder: `recordPullRequests(ctx)` for a block, and `pullRequestRecorder()` for a flow with no harness to add as a `.tap` step. A `gh pr create` command or a `create_pull_request` tool whose output holds the link is one row, written as the call settles. Each row carries the `requestId` that opened it.

  The Codex, Claude Code and Cursor blocks record by default; `recordPullRequests: false` turns it off. Workspace adds `recordBranchPullRequests`, a host-side check that asks GitHub through `gh` which pull requests a checkout's branch has. The harness manager declares the record and runs that check before its verdict and when a run fails.

  **Migration.** A Codex, Claude Code or Cursor block now declares the `observed-pull-requests` session collection by default. A test that asserts the block declares no resources must pass `recordPullRequests: false`.

- 0f83922: `claudeCodeAgent` now starts a run from Claude Code's own system prompt when `systemPrompt` is left out, the same one the `claude` CLI uses, instead of an empty one. It also accepts the Agent SDK's other prompt shapes, including the preset with `append` to add instructions. Runs that relied on starting with no system prompt pass `systemPrompt: ""` (FIX-1185).
- e8380b0: `claudeCodeAgent({ mcpTools })` hands a run tools your process serves, as in-process MCP servers: each tool is a name, a description, a JSON Schema and a `call`, with no field for an address or headers. A value, or a resolver called once per run. Set, even to `{}`, it is the run's whole MCP set (`strictMcpConfig`, and no claude.ai connectors); the tools are allowed without asking, and each server's `close` runs when the run ends, once even when several servers share it; an abort while the resolver is connecting stops the wait and closes what it answers later. Unset, the SDK call is unchanged (FIX-1905).
- 63b7b1d: Remove the experimental `claude --remote` dispatch path from `@flow-state-dev/claude-code/cli` (FIX-1174).
  These exports are gone: `claudeRemoteDispatch`, `ClaudeRemoteDispatchOptions`,
  `claudeRemoteTasksSchema`, `CLAUDE_REMOTE_TASKS_KEY`, `createClaudeCliCapability`,
  `CreateClaudeCliCapabilityOptions`, `scriptPtyClaudeCliExec`, `resolvePtyClaudeCli`, `stripAnsi`,
  `parseRemoteDispatchOutput`, `ParsedRemoteDispatch`, `CLAUDE_CLI_REMOTE_SOURCE`,
  `claudeRemoteHandleSchema`, `ClaudeRemoteHandle`, `ClaudeCliNotFoundError` and
  `ClaudeRemoteDispatchError`. Handles already written to `claudeRemoteTasks` in session state are
  no longer read by anything in this package.

  There is no drop-in replacement. The nearest alternative is `claudeCodeAgent` from
  `@flow-state-dev/claude-code/sdk`, which runs the agent in-process and streams its work instead of
  handing it to a cloud session. The `/cli` resolver seam (`defaultResolveClaudeCli`,
  `defaultClaudeCliExec` and their types) is unchanged.

- 02ee032: Remove backward-compatibility paths (FIX-1804, FIX-850): stores read only the current on-disk and table layouts with no migration of older data, `@flow-state-dev/claude-code` drops its package-root entry and deprecated handle aliases, `@flow-state-dev/patterns` drops `legacyWorkerAdapter` and `executableTaskSchema`, and removed options such as `clientData`, `requireOrg`, `presets`, `preset/*` model strings, `prefer` and `fileFilter`/`syncMode` are no longer refused by name.

### Patch Changes

- bea14a0: A coding harness's plan now lasts as long as its conversation. Core adds `harnessConversationNamespace(conversationId)`, `planConversationPrefix(conversationId, key?)` and `readPlanTarget(requestId, markers)`, which finds a request's plan from the pointer its run left (`conversation` on the run's `observed-plan-list` marker) or falls back to the request's own per-run rows. Plan rows gain a nullable `requestId`, the request that last wrote them, and `replacePlanList` takes it as an option. The Claude Code block (`recordWork`) keys plan rows by its session id and the Cursor block (`recordPlan`) by its agent id, so a later turn keeps the titles and progress an earlier one recorded; file-operation rows stay per run (FIX-2259).
- 82eea02: A running coding task now says how it's doing. The harness contract gains an optional `onActivity` hook (`HarnessActivityHook`), called with each completed assistant message and each tool call a run starts; `claudeCodeAgent`, `codexAgent` and `cursorAgent` (tool calls only) take it, and `reportHarnessActivity` / `harnessActivityOf` in `@flow-state-dev/core` map a harness's events to it. `harnessManager` hands the feed and keeps the task's `statusNote` set to the run's latest activity: the first at once, then at most one write per `PROGRESS_NOTE_MS` (30 s), fenced by the run's claim. A slot that builds its harness from named feeds must pass `onActivity` through to get notes (FIX-2290).
- f14cc4a: `claudeCodeAgent` now waits, for up to 5 seconds, for the agent's process to exit after an abort before it rejects, so a run stopped right after it starts can be resumed instead of failing with "No conversation found" (FIX-1742).
- 3857508: `@flow-state-dev/claude-code/sdk` exports `CLAUDE_CODE_PASS`, the environment variables a Claude Code run needs, for `harnessEnv({ pass: CLAUDE_CODE_PASS })` from `@flow-state-dev/core` (FIX-2014): `PATH`, `HOME`, `USER`, `SHELL`, `TMPDIR`, `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, and the proxy and CA settings a proxied network needs, in both upper and lower case.
- 958aac2: `claudeCodeAgent` now reports a failed run when the Agent SDK ends a turn with a `success` result flagged `is_error` (how the SDK reports an API error). The handle's `status` is `"errored"` and its `outcome` is `"failed"`, and an `error` item carries the SDK's error text; previously the run was recorded as completed (FIX-1175).
- 77b08f7: A Claude Code run inside a container now shows its top-level steps, including its sub-agent boxes, inside that container, as Codex and Cursor runs already do; steps inside a sub-agent still show inside the sub-agent (FIX-1701).
- 968faa6: The `observed-plan` names exported from `@flow-state-dev/claude-code/sdk` are now re-exports of `@flow-state-dev/core`'s, the same objects, and plan entries stream to an open page as they change. With `recordWork`, the agent also declares `observed-plan-list` and marks a run's plan `incomplete` there when a plan entry fails to write. A run that fails because Claude Code doesn't know the conversation it was asked to resume now throws a `ClaudeAgentRunError` with `harnessFailure: "unknown-conversation"`, which `harnessFailureKind` from `@flow-state-dev/core` reads (FIX-1915).
- 8f826f5: The Claude Code block now recognises a subscription sign-in, no longer emits empty thinking or a "session started" line, and shows each tool call as a live status that clears when the tool ends (FIX-1946).
- 646f8d2: A harness can declare `stopsOnAbort` on the block it returns (an optional field on core's `HarnessBlock`): when its abort signal fires, the block returns only after its process has exited. `claudeCodeAgent` declares it, and now kills its agent process with `SIGKILL` if it is still running 5 seconds after the abort, then waits for it to exit. A harness manager built without `stopsOnAbort` now reads the harness's declaration, so a line typed into a running Claude Code task stops the run and the same request continues its session with the line. Set `stopsOnAbort: false` on the manager to keep the old behavior, where the line waits for the run's own end (FIX-2312).
- f469423: `claudeCodeAgent` now puts the task's id on every item it emits when it runs inside a task, as the Codex and Cursor harnesses do, so a task's own view shows the run's messages, reasoning and tool calls (FIX-1692).
- 21598f4: `claudeCodeAgent` now offers every run Claude Code's to-do tools (`TaskCreate`, `TaskUpdate`, `TaskGet`, `TaskList`) by adding them to the `allowedTools` you pass. On newer models Claude Code offers them outside its terminal only when they are named there, so a run that named none couldn't keep a to-do list and its plan record stayed empty. They ask no permission. A run with `permissionMode: "bypassPermissions"` also gets the search tools `Grep` and `Glob`, which are gated the same way; in other modes they are left to you, since naming them approves searches outside the working directory without asking. To keep a run from any of these, list them in `disallowedTools` (FIX-1947).
- 16a8dab: See how much of Claude Code's subscription is used. Core's `HarnessUsageWindow` gains `level` (`ok`, `warning`, `reached`, or `null`) and its `usedPercent` may be `null` when a harness sends no percent; core adds `HarnessUsageHook` and `HarnessUsageReport`, the run-time twin of `HarnessSessionHook`. `claudeCodeAgent` takes `onUsage` and hands it each window a run's `rate_limit_event` reports, with the run's account; `readClaudeUsage` reads who is signed in for the usage query, and `probeClaudeAccount` takes a `signal` that stops and closes the probe, and marks a `none` it got no answer for with `unanswered: true`. `@flow-state-dev/harness-manager` feeds `onUsage` at both of its harness slots (`HarnessFeeds.onUsage`, now required, so code that builds `HarnessFeeds` itself must add it), writing into the run owner's usage record, and keeps a stored record's account and windows together across a sign-in change. Codex windows now carry `level: null`. Shift Manager's Usage view shows Claude Code's windows, saying "limit reached" or "under Claude Code's warning line" where there is no percent (FIX-2142).
- 701f00d: Each harness block takes a `model` option: a fixed id, or a resolver asked once per run like `cwd` and `resume`, so one block can run a different model per session. The harness gets it on a fresh run and a resumed one alike. Codex's `thread.model` and Cursor's `agent.model` still work for a fixed id; setting one beside `model` (or Cursor's `send.model`) is refused when the block is built. `@flow-state-dev/claude-code/sdk` adds `listClaudeModels`, which asks Claude Code for the models it offers without a model turn, each under the concrete id its alias resolves to (FIX-1952).
- adc3219: A settled item keeps the `itemIndex` it was added with. Both emitters re-read `ctx.response.getItemCount()` when closing an item the stream already held — a tool call settling with its result, and in `@flow-state-dev/claude-code` a streamed message or reasoning item closing, or a sub-agent container closing. The count does not grow when an existing item is closed, so the re-read returned the index the NEXT item was about to take, and two items in one request ended up sharing one. `itemIndex` orders a request's items and core's replay picks among same-id traces by the highest one, so the collision made that order a guess. `@flow-state-dev/cursor` already carried the opened index forward; these two now do the same.
- 0d6278e: Each worker's token usage is recorded per person and day, with harness runs reporting their spend through `reportHarnessSpend`, read through the `workerUsage` query, and shown on Shift Manager's Usage view (FIX-2145).
- 9f9b0bb: `@flow-state-dev/claude-code/sdk` exports `probeClaudeAccount({ env, timeoutMs })`, which asks Claude Code whether it has an API key or a sign-in to run on, without starting a model turn, so a host can refuse to start with no credential (FIX-1904).
- 9af8ce5: A dispatched task records what its runs spent on its row (`spend`), every attempt counted, rising while a run works: the board writes it every 2 s and as the request ends, through the new `recordSpend` verb on `TaskCollectionRef`. `listTasks` from `taskToolActions` returns it folded (`taskSpendView`: harness, model, input and output tokens, `null` until reported). Harness runs report spend as they go, keyed by a `runId` with the model the run named, each report replacing the run's last; `readRequestSpend(ctx)` reads a running request's spend so far, and `requestSpendSources` moves from Workforce into core (FIX-2288).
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

- 3cbc411: A shared contract for coding-agent harnesses (LAB-152), so a harness package no
  longer has to be built against another vendor's internals.

  `@flow-state-dev/core` now exports the shape a harness block is handed and the
  handle it returns — `harnessRunInputSchema` and `harnessRunHandleSchema` (plus
  `harnessRunEnvelopeSchema` for a fire-and-forget dispatch), with
  `HarnessRunInput`, `HarnessRunHandle`, `HarnessBlock`, `HarnessResolver` and
  `HarnessSessionHook` on `@flow-state-dev/core/types`. The handle names how a run
  ended (`outcome`: finished, stopped at a limit, or failed), its final message,
  usage, and cost — including whether that cost was reported by the agent or
  estimated. The input is the prompt alone: a working directory or a session to
  resume reaches a harness through a resolver the host supplies, not through a
  schema a model calling the block as a tool can see.

  `@flow-state-dev/claude-code`'s handles are the neutral ones plus Claude's own
  `resultSubtype` and `toolsObserved`. Two visible changes: `source` now reads
  `claude-code/sdk` and `claude-code/cli-remote` (the `<package>/<door>`
  convention every harness follows) and handles saved under the old `sdk` /
  `cli-remote` spellings still load; and the SDK handle carries `outcome` and
  `cost` alongside the existing `costUsd`, which stays for now. The package's
  `RemoteAgentTaskHandle`, `RemoteAgentSource`, `RemoteAgentStatus` and
  `remoteAgentTaskHandleSchema` are deprecated aliases of the core shapes.

- b3e6e22: Initial release (FIX-1187).
- 1b94521: Background Claude Code runs can continue a previous conversation (LAB-154).

  `claudeCodeAgent` and `createClaudeCodeAgentCapability` take `resume` (which
  session this run continues — return `null` to start fresh) and `onSession`
  (called during the run when the agent names its session, so a cancelled run's id
  is not lost). Both are background-path only and throw at construction without
  `detached: true`.

  Three things existing code can trip over:

  - **Every resolver option is now handed the block context alone.** `cwd`,
    `sandbox` and `resume` on `claudeCodeAgent`, and `root` on
    `createWorkspaceAgentCapability`, used to receive the run's input as a first
    argument. Drop it: `cwd: (_input, ctx) => …` becomes `cwd: (ctx) => …`.
  - **`costUsd` is gone from the SDK handle.** Read `cost.usd`. Handles already
    persisted with the old field still load.
  - **`HarnessResolver` in `@flow-state-dev/core/types` matches**, and its context
    keeps its types where it previously widened them to `any` — a resolver body
    reading an undeclared scope-state field no longer compiles.

### Patch Changes

- 9d6cdbe: A deadline on a `claudeCodeAgent` step now ends the run the instant it fires (FIX-1301), instead of waiting for the SDK's stream to settle first.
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
