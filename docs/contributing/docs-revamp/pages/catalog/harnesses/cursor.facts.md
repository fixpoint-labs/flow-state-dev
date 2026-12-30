# Facts for Cursor (K-17, catalog)

Every fact the page may state, with file and line. Sources are limited to what a fact sheet may cite: existing user docs, the exported surface and its doc comments, the package README, tests, `goals/`, and one example that uses it (the lab). No spec, no `docs/internal/`, no `CLAUDE.md`. The page plan's Sources line names `tools/cursor`; that is an existing doc and citable.

Paths are from the repo root. Abbreviations:

- `cu` = `apps/docs/docs/tools/cursor.md`
- `ca` = `apps/docs/docs/tools/coding-agents.md`
- `hm` = `apps/docs/docs/orchestration/harness-manager.md`
- `agent` = `packages/cursor/src/agent.ts`
- `hv` = `packages/cursor/src/harness.ts` (the `cursorHarness()` value)
- `cap` = `packages/cursor/src/mixin.ts`
- `idx` = `packages/cursor/src/index.ts`
- `pass` = `packages/cursor/src/env-pass.ts`
- `sign` = `packages/cursor/src/sign-in.ts`
- `ml` = `packages/cursor/src/model-list.ts`
- `err` = `packages/cursor/src/errors.ts`
- `types` = `packages/cursor/src/types.ts`
- `cost` = `packages/cursor/src/cost.ts`
- `alias` = `packages/cursor/src/workspace-alias.ts`
- `probe` = `packages/cursor/src/sandbox-probe.ts`
- `readme` = `packages/cursor/README.md`
- `pkg` = `packages/cursor/package.json`
- `hk` = `packages/harness-manager/src/harness.ts` (the `Harness` value)
- `kit` = `packages/harness-manager/src/kit/harnesses-kit.ts`
- `hs` = `packages/core/src/helpers/harness-steering.ts`
- `henv` = `packages/core/src/helpers/harness-env.ts`
- `lab` = `labs/claude-code-style/host.mts`, with `labs/claude-code-style/workforce/teams/desk/workers/coder-cursor/WORKER.md`
- `goals` = `goals/cursor-harness/`

Legend: **[page]** the page states it. **[ref]** it belongs on a Reference page (`reference/harness-runs` or the generated `@flow-state-dev/cursor` page); the page links, does not state it. **[verify]** not confirmed against a running Cursor; keep off the page or soften. **[contradiction]** two sources disagree; the ruling is given. **[Qn]** answers the sitemap question n: Q1 what credential it needs and how to check before a run, Q2 how to continue yesterday's session, Q3 what it emits while it works.

The page's cast: the lab's real names. The worker `desk.coder-cursor` (`lab` WORKER.md: `flow: coder`, `harness: cursor`, a description, nothing else) and the harness id `cursor`. For the step example the page declares its own app names (a flow, a block file) and keeps them out of this sheet.

## Read this first: corrections and things the page cannot say

1. **Images are supported; the existing page says they are not.** `cu:427` lists "No images and no structured output" under Limitations. The code takes images: `CURSOR_ACCEPTS = ATTACHMENT_IMAGE_TYPES` (`agent:131`), the block is stamped `{ accepts: CURSOR_ACCEPTS }` (`agent:599`), and a turn's images go to the SDK as base64 beside the prompt (`agent:504-509`). `packages/cursor/test/turn-images.spec.ts:82-90` pins the accepted types: `image/png`, `image/jpeg`, `image/webp`, `image/gif`. The code wins. A document (PDF, text-like file) reaches Cursor as its text after the prompt (`agent:130`, `agent:503`; `turn-images.spec.ts:119-147`). A type it can't take refuses the run before an agent opens, naming the file: `Cursor can't take "photo.heic"` (`turn-images.spec.ts:149-160`). **[contradiction: state that a turn can carry images and documents; do not repeat "no images". "No structured output" has no code or test contradicting it and nothing confirming it beyond `cu:427`; leave it off or **[verify]**.] [page, one sentence; detail ref]**
2. **`harnessEnv` and `harnessSteering` import from `@flow-state-dev/core/harness`, not `@flow-state-dev/core`.** `cu:238-239`, `cu:261` and `cu:348` and `ca:620` write `@flow-state-dev/core`. The core root index exports neither (`packages/core/src/index.ts`, no `harness` export; the only `export *` is `utility`, line 251). They are exported from `packages/core/src/harness/index.ts:140` (`HARNESS_BASE_PASS`, `harnessEnv`) and `:143` (`harnessSteering`), and core's `package.json:39-42` publishes the `./harness` subpath. The harness's own source imports `harnessEnv` from `@flow-state-dev/core/harness` (`hv:58`). **[contradiction: the code wins. Every example uses `@flow-state-dev/core/harness`. The existing page and `ca` need the fix too.]**
3. **What happens with no `cwd` is not "the host process's own directory".** `cu:206-207` says so. The option's doc comment says "Omit it and the SDK picks its own default, which is almost never what a host wants" (`agent:144-145`). The code passes no `local.cwd` when `cwd` is unset (`agent:707`, `agent:825-833`). **[contradiction: state only "the SDK picks its own default"; the page never needs to say more, since the harness slot always supplies `cwd`.]**
4. **The existing page's claim that the package is "installed with `pnpm add @flow-state-dev/cursor @cursor/sdk@1.0.40`" is right**, but `@cursor/sdk` is an optional peer pinned to exactly `1.0.40` (`pkg:60-66`), with five platform packages as optional dependencies, also `1.0.40` (`pkg:68-74`). `TESTED_CURSOR_SDK` is `{ harness: "Cursor", sdk: "@cursor/sdk", range: "1.0.40" }` (`types:43`). **[page]**
5. **`cursorHarness()` is a plain value, not a kit.** It returns a `Harness` (`hv:73-96`), which the app puts in `fill` (`lab:202-207`). Claude Code is the one that is a kit (see the Claude Code sheet, K-15). Same shape as `codexHarness()`. **[page]**
6. **The page plan says "Questions: as K-15".** K-15's questions are written for Claude Code (credential, continuing yesterday's session, what it emits). They are answered here as Q1, Q2, Q3 for Cursor. **[page]**

## What it is

7. **`@flow-state-dev/cursor` runs Cursor's coding agent as a block.** The block starts or resumes a Cursor agent in a directory the host resolved, sends one prompt, mirrors what the run says and does into the item stream, and returns the framework's neutral harness handle plus Cursor's extras. `agent:1-9`; `idx:1-12`; `pkg:4`; `cu:9-13`. **[page]**
8. **It drives Cursor's local runtime through the Cursor SDK.** The editor is not needed; the SDK brings its own runtime. `cu:46-47`; `agent:3-4`. **[page]**
9. **Cursor owns its own loop.** The framework does not drive it step by step or re-implement its tools. `cu:25-30`. **[page: one sentence]**
10. **It is one of three coding agents that return the same handle.** Claude Code and Codex are the others, and a step that reads the handle runs any of them. `cu:20-24`, `cu:431-433`; `ca:31`. **[page: one clause, link to the harness model on C-23]**
11. **Local agents only.** A `cloud` bag on `agent` or `send` is refused when the block is built. `agent:376-379`, `agent:388-392`; `cu:425-426`; `cu:123`. **[page: one sentence]**
12. **One run per call.** The block sends a prompt, watches the run to its end, and returns. `cu:423-424`. **[page: fold into "limit" sentence]**

## Install, and what it needs from the machine [Q1]

13. **Install line.** `pnpm add @flow-state-dev/cursor @cursor/sdk@1.0.40`. `cu:33-35`. **[page]**
14. **Building the block against any other installed SDK version fails at once, naming both versions.** There is no option to override. The way to take a newer Cursor is a new release of `@flow-state-dev/cursor`. `cu:37-41`; `agent:451-454` (`assertTestedSdkVersion`); `agent:291-302` (the version reader is reachable only by a symbol the package does not export); `packages/cursor/test/version-gate.spec.ts:34-66` (peers a bounded range; builds inside it; builds when no SDK is installed; refuses a version that can't be read). **[page: one sentence; error row ref]**
15. **No SDK installed: the block still builds, and the first run fails with `CursorSdkNotInstalledError` and an install hint.** `err:111-124`, `err:119-121`; `version-gate.spec.ts:58-60`. **[ref]**
16. **An SDK whose version can't be read refuses the build** (Yarn PnP or a custom loader). `cu:43-44`; `version-gate.spec.ts:62-64`. **[ref]**
17. **The credential is `CURSOR_API_KEY`, or a stored login.** The block reads the key from the run's environment, or `agent.apiKey` carries one. `cu:46-48`; `agent:269-270`; `sign:1-13`. **[page] [Q1]**
18. **`cursorSignIn(env)` says whether Cursor is signed in, with no run started.** It returns `{ status: "key" }` when `env` has a non-empty `CURSOR_API_KEY`; `{ status: "login" }` when there is no key and the SDK reports a stored login; `{ status: "none", reason }` otherwise. `sign:20-33`; `readme:168-188`; `packages/cursor/test/sign-in.spec.ts`. **[page: the three results; signature in ref] [Q1]**
19. **A key answer needs nothing from the SDK.** `sign:24`; `readme:176-180`. **[ref]**
20. **A stored login is the key `Cursor.auth.login()` saves to `~/.cursor/sdk/auth.json` after a browser sign-in; it is looked up under the `HOME` of the process that calls `cursorSignIn`, and `env.HOME` is not used.** A run with `env` set reads its stored login under `env.HOME`, so when the two differ a `login` answer says nothing about that run. `login` means the file is there and unexpired, not that Cursor still accepts the key. `readme:190-198`; `sign:5-9`. **[ref; page: "keep `HOME` the same for the check and the run" if the check is shown]**
21. **`checkCursorReadiness(env)` answers as core's `HarnessReadiness`.** `{ ready: true }` for a key or a stored login; `{ ready: false, reason, remedy }` with `CURSOR_SIGN_IN_REMEDY` (`"Set CURSOR_API_KEY, or sign in to Cursor"`) for neither; not ready with remedy `"Install @cursor/sdk"` when the SDK can't be loaded or answer, checked even when a key is set. It also refuses an SDK outside the tested range first. It never throws. `sign:35-36`, `sign:48-75`; `readme:200-204`. **[page: one sentence, since the slot runs it for the reader; signature ref] [Q1]**
22. **The harness slot runs that check before each coding task.** The harnesses kit's `harnesses` flow has a `readiness` view with one row per filled harness; a worker naming a harness that cannot run here fails at once with the reason and remedy, never falling back to another agent. `kit:16-18`, `kit:65-77`; `hv:92` (`readiness: () => checkCursorReadiness(env())`); `docs/contributing/docs-revamp/pages/concepts/coding-harnesses.md` "Choosing a harness" last paragraph; `labs/claude-code-style/README.md:108-110`. **[page: one sentence, link to C-23 and K-14] [Q1]**
23. **The check reads the environment the run gets, so it checks the sign-in the run will use.** `hv:74`, `hv:92`; `pass:94-95`. **[page: one clause]**
24. **Cursor needs a model.** Its SDK refuses to open a local agent without one. `cu:73-74`; `agent:201-203`, `agent:211-213`. **[page]**
25. **`model` takes an id, or `{ id, params: [{ id, value }] }`, or a resolver returning either, called once per run.** The result goes to the agent on create and on resume alike. `cu:73-79`; `agent:190-205`; `agent:527` (resolved once, before the agent opens), `agent:533`. **[page: id and resolver; the params form one sentence]**
26. **A resolver that returns `null`, `undefined` or an empty id names no model.** With no model from `model` or `agent.model`, the SDK refuses and the run fails. `cu:81-83`; `agent:119-124`, `agent:200-203`. **[ref]**
27. **`model` beside `agent.model` or `send.model` throws when the block is built.** `agent:456-460`; `cu:84-85`. **[ref]**
28. **Model ids are Cursor's own** (`composer-2.5`, `claude-4.5-sonnet`), not framework model ids. `cu:66-67`, `cu:380-381`; `cost:12-15`. **[page: one clause]**
29. **`listCursorModels({ env })` lists the models the signed-in account can run, with no run.** Returns `{ status: "models", models }` or `{ status: "failed", reason }`; never throws. Each model has `id`, `label`, optional `description`, `isDefault` (always `false`, since Cursor's catalog marks a default variant within a model and no default model) and `variants`, each with `params`, `label`, optional `description`, `isDefault`. A variant's `params` go into the model selection as they are. It asks in a separate process whose environment is exactly `env`, so the list is the account the run signs in as. Default wait 10 000 ms (`timeoutMs`). `ml:1-16`, `ml:23-43`, `ml:67-83`; `packages/cursor/test/model-list.spec.ts`. **[ref; page: one sentence naming it]**

## As a harness [Q1, Q2, Q3]

30. **`cursorHarness(options?)` returns one `Harness` value for the harness kit's `harnesses` slot.** Its id is `cursor` and its label `Cursor`; a worker's `harness: cursor` line names it. `hv:73-79`; `packages/cursor/test/harness.spec.ts:17-24`; `lab` WORKER.md line 3. **[page]**
31. **Fill the slot with `fill`.** The lab: `fill: { [harnesses.slots.harnesses]: [codexHarness(), cursorHarness()] }` (`lab:202-207`), `harnesses` imported from `@flow-state-dev/harness-manager/kit` (`docs/contributing/docs-revamp/pages/concepts/coding-harnesses.md`, the `fill` example; `kit:93` comment shows the same line). `cursorHarness` is imported from `@flow-state-dev/cursor` (`lab:43`). **[page: this is the "filling the harnesses slot with Cursor" example]**
32. **A worker uses it with a `WORKER.md` of `flow: coder` and `harness: cursor`.** `labs/claude-code-style/workforce/teams/desk/workers/coder-cursor/WORKER.md:1-5`. Other coding workers are one more `WORKER.md`, never another flow (`packages/harness-manager/src/kit/coder-flow.ts:9-12`). **[page]**
33. **A worker naming a harness nobody filled is refused when the app starts, and the refusal names the harness.** `packages/harness-manager/test/harnesses-kit.spec.ts:106-118`. **[page: one sentence, linked to K-14 if the page says "name it by id"]**
34. **The options it takes are the block's, less what each run feeds it.** `CursorHarnessOptions = Omit<CursorAgentOptions, "cwd" | "resume" | "onSession" | "onSteerable" | "onActivity">`. `hv:65-66`. The manager supplies `cwd`, `resume`, `onSession`, and the optional `onSteerable` and `onActivity`. `hv:86-90`; `hm:70`. **[page: one sentence: what is set for you and what you can still set, e.g. `model`]**
35. **Defaults the harness sets: the model is `"default"` (Cursor's own pick) unless the options name one, the mode is `"agent"`, and Cursor's sandbox is off.** `hv:3-5`, `hv:81-84`. The sandbox is off because a coding run already works in its own checkout (`hv:3-5` comment: "a coding run already works in its own worktree"). Options spread after the defaults, so `options.model` and `options.agent.mode` win; `agent.local` keys are merged over `{ sandboxOptions: { enabled: false } }`. `hv:81-84`. **[page: the three defaults; how to turn the sandbox on is one sentence: `agent: { local: { sandboxOptions: { enabled: true } } }`] [ref: the merge order]**
36. **The environment is Cursor's own, always.** `env: harnessEnv({ pass: CURSOR_PASS })`, built per call, applies to each run, the readiness check and the model list. It is set after the spread of `options`, so it cannot be overridden through them. `hv:49-54`, `hv:74`, `hv:85`, `hv:92-94`. **[page: one sentence]**
37. **`pass` lists the variable names the run is given, beside the base ones.** `hv:93` (`pass: CURSOR_PASS`); `hk:29-30`. **[ref]**
38. **`CURSOR_PASS` is `PATH`, `HOME`, `USER`, `SHELL`, `TMPDIR`, the proxy settings in upper and lower case (`HTTPS_PROXY`, `HTTP_PROXY`, `ALL_PROXY`, `NO_PROXY`), `CURSOR_API_KEY`, and `NODE_EXTRA_CA_CERTS`.** `pass:97`; `henv:26-40`. The existing page says "the proxy and CA settings a proxied network needs, in upper and lower case" (`cu:256-258`); the CA setting is `NODE_EXTRA_CA_CERTS` only, with no lower-case form in the list. **[ref: the list; page: "Cursor's own environment, the key included"]**
39. **The harness also reports `models`** through `listCursorModels({ env: env() })`, so a manager can offer the account's models. `hv:94`; `hk:33-34`. **[ref]**
40. **There is no `usage` reader for Cursor.** The `Harness` value's `usage` is optional (`hk:31-32`) and `cursorHarness()` sets none (`hv:76-95`). **[ref or cut]**
41. **Where the model's own name is set in a harness run.** Pass it in the options: `cursorHarness({ model: "composer-2.5" })`. `CursorHarnessOptions` includes `model` (`hv:66`, since it is not omitted), and `...options` follows the `"default"` (`hv:81-82`). **[page: this is how the reader picks a model on the harness path; **[verify]** not run against a manager, only read from the spread order]**
42. **A coding task that opens a pull request is recorded.** `recordPullRequests` is on by default for the block, so a harness run's pull requests reach the session's pull-request record. `agent:251`, `agent:445`. **[page: one sentence, link to the harness runs reference; the record's rows ref]**

## As a step

43. **`cursorAgent(options)` is a handler block.** Import `{ cursorAgent }` from `@flow-state-dev/cursor`; step it in a sequencer. `cu:90-109`; `agent:434-449`, `agent:472`. **[page]**
44. **Its input is the prompt and nothing else.** The input schema is core's `harnessRunInputSchema`: `prompt: string` and optional `attachments` (stored file references; bytes never ride on the input). `agent:480`; `packages/core/src/types/harness.ts:139-143`. An empty or whitespace-only prompt throws `CursorAgentRunError` before anything opens. `agent:493-496`. **[page: the input is the prompt; the empty-prompt row is ref]**
45. **Where a run writes, which conversation it continues and which model it runs are configuration, not input.** The block is also exposed to a model as a tool by its mixin, and a field on the input is a field the model could set. `agent:11-14`; `cu:111-114`. **[page: one sentence]**
46. **`cwd` is a function of the block context, called once per run before anything opens.** It is handed the context and never the prompt. `agent:136-146`; `agent:707`; `cu:202-205`. **[page]**
47. **The output is `CursorAgentHandle`**: the neutral handle (`source: "cursor/sdk"`, `status`, `sessionId`, `url`, `dispatchedAt`, `outcome`, `finalMessage`, `usage`, `cost`) plus `cursorUsage` and `failureMessage`. `types:84-90`, `types:99-112`; `agent:1011-1026`; `readme:206-210`. `url` is always `null` (`agent:1015`). **[page: the neutral fields in a clause; the Cursor extras one sentence; fields ref]**
48. **An example, from the `cu` page:** `sequencer({ name: "do-the-work" }).step(cursorAgent({ cwd, resume, onSession, model, agent: { mode: "agent", local: { sandboxOptions: { enabled: true } } } }), { abortSignal: () => AbortSignal.timeout(runTimeoutMs) })`. `cu:90-109`. The two free names there (`workspacePathFor`, `rememberAgentId`, `runTimeoutMs`, `modelPickedFor`, `previousAgentIdFor`) are not declared; the page's example declares or avoids them. **[page: the step example; type-check against `CursorAgentOptions`, `agent:134-289`]**
49. **`agent` and `send` are Cursor's own option bags, forwarded as they are.** `agent` goes to the create-or-resume call and `send` to the prompt. `agent:206-224`; `cu:116-118`. **[page: one sentence; contents ref]**
50. **Four keys are refused when the block is built (`CursorAgentConfigError`):** `agent.agentId` (`resume` decides), `agent.local.cwd` (`cwd` decides), `agent.cloud` and `send.cloud` (cloud agents are not supported), and `model` beside `agent.model` or `send.model`. `agent:368-393`, `agent:456-460`; `cu:120-125`. **[ref]**
51. **`uses` forwards mixins to the block; `name` defaults to `"cursor-agent"`; the harness sets it to `"cursor"`.** `agent:285-288`, `agent:448`; `hv:81`; `packages/cursor/test/harness.spec.ts:21-22`. **[ref]**
52. **A cancelled step: the block races the caller's signal against Cursor's stream, asks the runtime to stop, releases it, and throws `CursorAgentAbortedError` carrying the agent id on `sessionId`.** `agent:852-915` (`mirrorRun`), `agent:1092-1109` (`cancelQuietly`, a 5-second grace, `CANCEL_GRACE_MS` at `agent:1082`), `err:202-217`; `cu:410-415`. The deadline bounds Cursor, not what Cursor ran: a command Cursor started can outlive the runtime being released, and the sandbox setting bounds that. `cu:417-419`. **[page: one sentence on what a cancelled step throws and that the agent id is on the error; grace period ref]**
53. **A deadline that has already fired throws before a runtime starts.** `agent:497-499`. **[ref]**
54. **A step used as a model tool: `createCursorAgentMixin(options)` returns a mixin named `cursor-agent` whose `tools` preset (on by default) exposes the agent block to a generator.** Installing it is the explicit declaration that a process may start Cursor's local runtime. It forwards every option to `cursorAgent`, so the version gate refuses at build here too. `cap:1-10`, `cap:121-133`; `cu:52-71`. It declares no session state: the agent a run continues belongs to the app. `cap:11-20`. **[page: the plan names only the harness and the step; this belongs one sentence in "As a step" or on Reference. **[ref]**]**

## Continuing a session [Q2]

55. **Cursor calls the durable conversation an agent, and each prompt is one run inside it.** `sessionId` on the handle is the agent id, not a run id, and the agent id is what `resume` takes. `agent:993-995`; `cu:296-298`; `readme:212-214`. **[page] [Q2]**
56. **Continuing one is two halves you write: `resume` reads the agent id, `onSession` writes it.** `resume: (ctx) => ...` returns the id, or `null`, `""` or `undefined` to open a fresh agent. `onSession: (id, ctx) => ...` is called with the id the moment the SDK opens the agent, before the prompt is sent. `agent:147-167`, `agent:707-722`; `cu:300-314`. **[page] [Q2]**
57. **The package keeps no session state of its own.** The agent id lives wherever the app puts it. `cap:11-20`; `cu:309`, `cu:323-325`. **[page: one sentence]**
58. **A run that is later cancelled is still resumable,** because `onSession` runs before the prompt is sent and the thrown error also carries the agent id. `agent:15-18`, `agent:168-170` (comment: "the only carrier that survives a cancelled run"), `agent:155-166`; `err:210-212`; `cu:313-314`, `cu:414-415`. **[page: one sentence] [Q2]**
59. **A resume Cursor refuses throws instead of opening an agent, so the id you hold is left as it was.** When Cursor doesn't know the agent, the error is a `CursorAgentRunError` and `harnessFailureKind(error)` reads `"unknown-conversation"`; any other failure reads `null`, including one after Cursor has resumed the agent. `agent:743-760`, `agent:161-166`; `err:145-173`, `err:175-189` (matches Cursor's code `agent_not_found`); `cu:316-321`, `cu:401`. **[page: the `"unknown-conversation"` sentence; `harnessFailureKind` import is `@flow-state-dev/core/harness`, **[verify]** check its export before the page shows it] [ref: other codes]**
60. **`HOME` must be the same for the run that made the agent and the run that resumes it.** Cursor keeps its agents and stored login under it. `agent:268-270`; `cu:250-252`. **[page: one sentence, since `cursorHarness()` always passes `HOME`]**
61. **Cursor's per-workspace state is kept under `~/.cursor/projects/<name>`, `<name>` being the working directory flattened.** A directory whose flattened name is over 255 bytes is handed to the SDK through a short link: `<tmpdir>/fsd-cursor-<uid>/<digest of the path>`, pointing at the real directory. The agent's files and commits land in the real directory. The same path makes the same link, so a resumed agent finds its state. `alias:1-18`, `alias:20-23`, `alias:34-61`. **[ref; page: nothing, or one clause "deep checkout paths work"]**
62. **A different agent on a different `cwd` doesn't continue the old one.** Not claimed anywhere; do not state.

## What it emits while it works [Q3]

63. **Item table.** Assistant text becomes `message`; thinking becomes `reasoning`; a tool call becomes `tool_output`, opened when the call starts and settled with its result; a change to Cursor's to-do list is a `tool_output` like any call; run and task lifecycle become transient `status`; run end becomes a kept `status`; errors become `error`. `cu:129-137`; `packages/cursor/src/translate.ts:48-94` (message types), `translate.ts:60-62` (thinking), `translate.ts:65`, `translate.ts:151-162` (tool call and result). **[page: the table is ref; the page names message, reasoning, tool output and status in one sentence] [Q3]**
64. **Run end statuses:** `Cursor run completed in <duration>.` on a finished run; `Cursor run errored (<reason>).` otherwise, both kept in session history. `agent:1028-1033`; `cu:136`. **[page: one sentence with the finished form]**
65. **On open, a status `Cursor agent <id>` names the agent.** `agent:731`. **[ref]**
66. **Every item carries provenance, so the devtool shows the trace of what the run did.** `cu:139-140`. **[page: one sentence, **[verify]** not run in the devtool here]**
67. **Output the package doesn't recognise becomes a status note rather than an error.** `translate.ts:89-94` ("Cursor emitted an unrecognised message: ..."). `cu:142-143`. **[ref]**
68. **Token counts never reach the stream; they ride the handle.** `cu:145`. **[page: one clause]**
69. **Cursor's own `onStep` and `onDelta` observers pass through `send` untouched, and the item stream is built from the run's messages, not from them.** Taking both shows the same run twice. With `env` set a function in `send` is refused. `cu:147-151`; `agent:403-425`. **[ref]**
70. **`onActivity` reports each tool call the run starts, not assistant text.** Not awaited; a throw is logged and swallowed. Cursor streams text in pieces, and a piece is not a line a person can read. `agent:183-189`, `agent:896`; `hm:377`; `ca:538`. **[ref; page: one clause if the manager's progress note is mentioned]**
71. **The run's outcome comes from the SDK's terminal record, not from the stream.** Lifecycle messages arrive as status notes. `agent:24-28`, `agent:918-942`; `cu:354-357`; `readme:219-222`. **[page: one sentence: don't read the outcome off status items]**
72. **`outcome` is `"finished"` or `"failed"`; `status` is `"completed"` on a finished run and `"errored"` otherwise.** A run Cursor reports as cancelled reads `"failed"` with the reason on `failureMessage`. `"stopped-at-limit"` never appears. A returned handle is terminal, so `"running"` and `"dispatched"` never appear. A run your own deadline stopped throws and returns no handle. `agent:972-977`, `agent:1013-1018`; `types:84-90`; `cu:358-365`; `readme:216-218`. **[page: one sentence on `outcome`; the rest ref]**
73. **`outcome` is `null` when the SDK can't settle (`supports("wait") === false`)**, and then `status` reads `"errored"`. `agent:943-956`, `agent:1013`. **[ref: edge case of the SDK seam; likely unreachable with the real SDK, **[verify]**]**
74. **A run Cursor itself fails is a handle with `status: "errored"`, `outcome: "failed"` and Cursor's message on `failureMessage`; it does not throw. Nothing retries.** `cu:406-408`; `agent:976-977`. **[page: one sentence]**
75. **Errors that throw:** empty prompt (`CursorAgentRunError`); SDK not installed (`CursorSdkNotInstalledError`, first run); different SDK version (`CursorSdkVersionMismatchError` when the block is built); refused key or `env` conflicts (`CursorAgentConfigError`, at build); unknown agent (`CursorAgentRunError`, `harnessFailure: "unknown-conversation"`); SDK throws opening, sending or streaming (`CursorAgentRunError`); runtime process can't start or dies with `env` set (`CursorAgentRunError`); signal fires (`CursorAgentAbortedError`, agent id on `sessionId`). Codes: `CURSOR_SDK_NOT_INSTALLED`, `CURSOR_AGENT_CONFIG_INVALID`, `CURSOR_AGENT_RUN_FAILED`, `CURSOR_AGENT_ABORTED`. `err:115-123`, `err:131-136`, `err:145-173`, `err:202-217`; `cu:394-404`. **[contradiction: `cu:398` names `CursorSdkVersionMismatchError`, which `err` does not define and `idx:44-48` does not export (the four exported classes are `CursorAgentAbortedError`, `CursorAgentConfigError`, `CursorAgentRunError`, `CursorSdkNotInstalledError`). The version refusal is core's `HarnessSdkVersionMismatchError`, thrown by `assertTestedSdkVersion` (`agent:38`, `agent:451`; `packages/core/src/helpers/harness-sdk-version.ts:136-145`). The page says "building the block fails, naming both versions" and names no class. The table is ref.]**
76. **Usage and cost.** The handle carries `inputTokens` and `outputTokens`, plus `cursorUsage` with `inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `totalTokens`, `reasoningTokens`. Reasoning tokens are a subset of the output count and the total already excludes them, so adding them double-counts. `types:46-60`, `types:102-112`; `cu:369-372`; `readme:206-210`. **[ref; page: one sentence naming `cursorUsage`]**
77. **`cost` is always an estimate (`basis: "estimated"`), from core's model price table, and `null`, never `0`, when the model is unknown, when the table has no priced row for it, or when the run reported no usage.** Most Cursor runs report no cost, because Cursor's own model ids are not in the table. `cost:1-30`, `cost:59-78`; `cu:374-382`; `readme:225-243`. **[page: one sentence: most runs report `cost: null`; read `cursorUsage`] [ref: the rest]**
78. **Cursor's own `agent.getUsage()` dollar figure is not used.** For a local agent it totals the whole agent and is eventually consistent. `cost:21-29`; `cu:384-386`. **[ref]**
79. **The run's spend is reported to the request as it goes.** Once the run is sent (configured model, `null` tokens), at the end of each turn (running total), and when the run ends however it ends; `harness: "cursor"`, `costUsd: null`, `billing: null`; one run id per run, `cursor:<uuid>`. `agent:519`, `agent:548-554`, `agent:616-627`, `agent:595`; `readme:245-247`; `ca:484`. **[ref]**
80. **Images and documents.** See item 1. A turn's files are all read before a runtime starts; a file that can't be read stops the turn rather than running it without the file. `agent:500-505`. **[ref]**
81. **Plan record, opt-in.** With `recordPlan: true` the block records Cursor's to-do list in the run's plan record, the `observed-plan` collection with its `observed-plan-list` marker. Each row is one to-do item: `title` and Cursor's status word (`pending`, `inProgress`, `completed` or `cancelled`; read as text, a later Cursor may add one). The record holds the whole list as Cursor last confirmed it; the update Cursor sends is never written, since it can name only part of the list; an update Cursor rejects changes nothing. Written through core's `replacePlanList`. Default `false`. `agent:225-241`, `agent:889-895`, `agent:774-802`; `cu:153-198`; `packages/cursor/test/plan-record.spec.ts:96-143`. **[ref (the plan record is a Reference topic); page: one sentence naming `recordPlan` and where to read more]**
82. **Pull-request record, on by default.** `recordPullRequests: true` declares `observed-pull-requests` and starts core's recorder, which reads Cursor's shell calls as they settle: a `gh pr create` whose result names a pull request is a row; a `gh pr view` is not. `false` declares and records nothing. `agent:243-251`, `agent:510`; `readme:159-166`; `packages/cursor/test/pull-requests.spec.ts:79-100`; `ca:190-256`. **[ref; page: one sentence]**
83. **Neither record is session state, so a task board can still dispatch the block.** The plan record and pull-request record are session resources. `agent:30-36`, `agent:482-490`; `cu:197-198`; `cap:11-20`. **[page: one clause where the harness path is explained, since a board dispatches the harness]**

## Steering a running turn

84. **A message can join a turn while it's still running.** Pass `onSteerable`; once the prompt is sent the block calls it with a `steer` function, and calls it again with `null` when the turn is over. `agent:168-181`, `agent:555`, `agent:561-564`, `agent:591`, `agent:643-681`; `cu:327-338`. **[page] [steering]**
85. **`steer(text)` resolves `"delivered"` when Cursor took the line into the turn in flight, and `"refused"` when Cursor said the line should wait for the next turn, when the call failed, or when the turn had already ended.** A refused line was not taken: send it as the next prompt. `agent:652-663` (`complete_delivered` is the only delivered answer; `revert_to_followup`, a throw, and a line sent after the offer was withdrawn are refused); `cu:340-343`; `packages/cursor/test/agent.spec.ts:1103-1140`. **[page]**
86. **When the run ends on its own, the block waits for every `steer` call still in flight to answer before it returns; a run stopped by its deadline doesn't wait.** `agent:174-180`, `agent:561-564`, `agent:671-679`; `cu:343-345`. **[ref]**
87. **Only runs whose SDK offers steering get a `steer`; otherwise `onSteerable` is never called.** The check is that the run has a `steer` function. It is not gated on the SDK's `supports` probe, which answers `false` for steer on every run at the tested version. `agent:639-648`; `agent.spec.ts:1142-1170`; `cu:347-348`. The doc comment says "a local run" (`agent:169-173`), and cloud runs are refused anyway. **[page: "a run whose SDK offers steering"; the probe detail is ref]**
88. **To steer from a session, hand `harnessSteering().onSteerable` to the block and declare `steering.action()` beside the turn action.** `const steering = harnessSteering(); cursorAgent({ cwd, resume, onSession, onSteerable: steering.onSteerable }); defineFlow({ kind: "coder", actions: { turn: { block: turn, concurrency: "defer" }, steer: steering.action() } })`. `hs:69-79`; `ca:620-635`. Declare the turn `defer` so a turn sent while one runs waits however long it takes; a `queue` turn gives up after 30 seconds. `ca:637-639`. **[page: the example; import from `@flow-state-dev/core/harness` (item 2); `turn` is an app block the page declares]**
89. **The `steer` action takes `{ prompt }` and answers `{ taken, live }`.** `live: false, taken: false` when no offer is held (no turn running here). `hs:95-106`; `ca:644`. **[page: one sentence]**
90. **Offers live in the server process.** A line that reaches another process finds none and runs as the next turn. `ca:650-652`. **[page: one sentence]**
91. **On the page, `sendHarnessLine` from `@flow-state-dev/client` sends a line to `steer` first and as the next turn if it is not taken; `useHarnessLines(session)` from `@flow-state-dev/react` puts that together.** `ca:644-651`. **[ref or link only; the page links to Coding agents / C-23 for it]**
92. **On a task board, the harness manager hands a task's new messages to the running step through this same hook.** The step keeps going with it: no stop, no extra step, no new attempt. A message the run turns away goes to the next step, and one still unanswered when the step ended also goes to the next step, with a note that the agent may already have it. Those owed messages are held in the server's memory, so a server that dies mid-step loses them. `hm:70`, `hm:365`. Cursor is the one harness that takes a line live today; Claude Code and Codex don't. `hm:365`; `ca:616-618`. **[page: the first two sentences and "Cursor today"; the owed-message detail ref]**
93. **A harness-path run is steered through the manager.** `cursorHarness()` passes the manager's `onSteerable` feed straight to the block only when the manager supplies one. `hv:89`. **[page: one clause]**
94. **Verified against real Cursor in three legs:** Kitchen Sink's Cursor mode, a manager's task, and a turn waiting on background work. The verdict log reads "NOT YET RUN" (no `CURSOR_API_KEY` in the implementing session). `goals/takes-a-steer-mid-turn/goal.md`. **[verify: do not state that steering is proven against a live Cursor; the mechanism is covered by `agent.spec.ts:1077-1170`.]**

## Where the run works, and the environment

95. **`cwd` is a working directory, not a fence.** The run can still address paths outside it; `local.sandboxOptions` on `agent` is the fence. `cu:209-210`. **[page: one sentence]**
96. **Cursor fails a run whose sandbox can't start rather than running without it.** `cu:212`. **[ref]**
97. **`probeCursorSandbox({ cwd, env })` reports whether Cursor's sandbox can start, with no run.** Returns `{ supported: true }` or `{ supported: false, reason }`. Synchronous; takes about a second; a 30 000 ms limit; call it once from a startup or health check. `probe:1-6`, `probe:14-18`, `probe:30-53`; `cu:213-222`. **[ref; page: one sentence only if the page turns the sandbox on]**
98. **The sandbox needs a helper binary from Cursor's platform package (`@cursor/sdk-<platform>-<arch>`), which this package installs.** With `env` set no extra dependency is needed; without `env`, under pnpm, add it to the app's dependencies or the sandbox can't start. `cu:224-227`; `pkg:68-74`. **[ref]**
99. **Cursor's SDK runs in the server's process, and every shell command it runs gets a copy of that process's whole environment.** The SDK has no option to narrow it, and its sandbox limits files and network, not environment variables. `cu:231-234`; `agent:252-262`. **[page: this is why the harness always sets `env`; two sentences]**
100. **Set `env` and the runtime runs in a separate Node process whose environment is exactly what you pass, nothing inherited.** Build it with `harnessEnv({ pass: [...] })`. Name `PATH`, `HOME` and `CURSOR_API_KEY` (unless `agent.apiKey` carries the key). `agent:252-271`; `cu:236-253`; `henv:42-79`. **[page: for the step path, one example: `env: harnessEnv({ pass: CURSOR_PASS })`; the harness path does it for the reader]**
101. **Anything passed is readable by every command the run starts,** so the model can print it, and it can end up in a log or a commit. `cu:269-270`. **[ref]**
102. **With `env` set, a function anywhere in `agent` or `send` (`onStep`, `onDelta`, custom tools) is refused when the block is built, and so is a custom `resolveCursorClient`.** If the process can't start or dies, the run fails with the reason; it never falls back to the server's process. `agent:272-277`, `agent:403-425`; `cu:272-278`. **[ref]**
103. **`env` is not a security boundary.** The separate process runs as the same OS user as the server, and on Linux a command can read any same-user process's environment through `/proc/<pid>/environ`. Run the server or Cursor's runtime as a separate user or in a container when that matters. `agent:263-267`; `cu:280-285`; `goals/keeps-the-servers-environment-from-its-commands/goal.md` ("Not claimed"). **[page: one sentence; it is the limit a reader would otherwise assume away]**
104. **Verified: with `env` set, a command Cursor runs starts without a variable the server holds; without it, the command sees it.** `goals/keeps-the-servers-environment-from-its-commands/goal.md`; verdict log not run. `packages/cursor/test/env-fence.spec.ts`. **[verify live; the mechanism is tested with a scripted SDK in `env-fence.spec.ts`]**

## Stored parts (four questions each)

Cursor stores several things in or around the app. The page may state the answers marked **[page]**; the rest is Reference.

105. **The agent id (the conversation).**
    - *Owner:* the app. This package keeps no session state; the app's `resume` reads the id and `onSession` writes it. On the harness path the manager records it. `cap:11-20`; `cu:309`; `hm:70`.
    - *Visible to:* whoever the app shows it to; it is `sessionId` on the handle and on a thrown `CursorAgentAbortedError`. `agent:1013`; `err:202-217`.
    - *Stored:* wherever the app writes it in `onSession`. Cursor itself keeps the agent under `HOME` (`~/.cursor`), so a resume needs the same `HOME`. `agent:268-270`.
    - *How many:* one agent per conversation; each prompt is one run in it; a fresh agent each time `resume` returns `null`. `agent:993-995`; `cu:296-298`.
    **[page]**
106. **The plan record (opt-in).** Collections `observed-plan` and `observed-plan-list`, declared on the block only when `recordPlan` is on.
    - *Owner:* core's collection definitions, written by the block. `packages/core/src/types/harness-plan.ts:100-110`, `:147-157`.
    - *Visible to:* the client reads it (`client.state.read: true`) and sees `title`, `status`, `previousStatus`, `lastOutcome`, `lastTouchedAt`, `requestId` on rows and `status`, `count`, `reason`, `conversation` on the marker; it is live, so an open page sees changes as they happen. Nothing the client sends writes it. `harness-plan.ts:105-109`, `:152-156`.
    - *Stored:* session scope. `harness-plan.ts:101`, `:149`.
    - *How many:* one row per place in the list, keyed under `conversation/<agent id>`, so a later run of the same agent updates the list an earlier run recorded and a different agent has its own plan; one marker per conversation; one pointer per run under its own namespace (`<requestId>/<run>`). `agent:786-790`; `harness-plan.ts:413-415`; `cu:177-183`; `plan-record.spec.ts:169`.
    **[ref; the page links]**
107. **The pull-request record (on by default).** Collection `observed-pull-requests`.
    - *Owner:* core's collection definition, written by the block's recorder. `packages/core/src/types/pull-requests.ts:98-108`.
    - *Visible to:* the client reads it and sees `host`, `repository`, `number`, `url`, `title`, `state`, `branch`, `requestId`, `source`, `firstSeenAt`; live. `pull-requests.ts:103-107`.
    - *Stored:* session scope. `pull-requests.ts:100`.
    - *How many:* one row per pull request, keyed by host, owner, repository and number, so one seen twice is one row. `ca:219-221`.
    **[ref; page: one sentence]**
108. **The short link for a deep working directory.**
    - *Owner:* this package. `alias:1-18`.
    - *Visible to:* local to the machine; a link in a private temp root `fsd-cursor`. `alias:42`.
    - *Stored:* `<tmpdir>/fsd-cursor-<uid>/<digest of the path>`. `alias:15-17`.
    - *How many:* one per distinct deep working directory; none for a directory whose state name fits in 255 bytes. `alias:34-41`.
    **[ref]**
109. **The handle.** Returned as the block's output; it is recorded as a block's output is. It is not stored by this package. **[page: nothing; do not state a storage claim beyond "the handle is the block's result"]**

## Slots and views (kit-template fields)

110. **Opens: none.** Cursor is a plain value; it opens no slot. `idx:13-48` exports no kit or slot. **[page: "slots it opens: none"]**
111. **Fills: the `harnesses` slot of the harness kit, one keyed value with id `cursor`.** `hv:76-95`; `kit:100` (`slots: { harnesses: slot.keyed(harnessSchema) }`); `hk:39-50` (the shape the slot checks each entry against). **[page]**
112. **Serves no view of its own.** The harness kit serves the `readiness` view, with a row per filled harness, and Cursor's row comes from its `readiness` function. `kit:16-18`, `kit:114`. **[page: one sentence in "slots it fills and views it serves"]**
113. **Change it.** Move a worker onto Cursor by changing its `harness:` line to `cursor` and filling the slot with `cursorHarness()`. Drop `cursorHarness()` from `fill`, and any worker naming `cursor` is refused at start. `lab` WORKER.md line 3; `lab:202-207`; `harnesses-kit.spec.ts:106-118`. **[page]**
114. **Install-time checks that need no network:** building `cursorHarness().agent(...)` runs the version gate, so a wrong SDK refuses when the block is built for a run, not at app start. **[verify]** `hv:79-91` builds the block inside `agent: (feeds) => ...`, so the gate runs when the manager builds it. Do not state when.

## Exported surface (for the Reference link and the example imports)

115. **`@flow-state-dev/cursor` exports:** `cursorAgent`, `CursorAgentOptions`, `createCursorAgentMixin`, `CURSOR_PASS`, `cursorHarness`, `CursorHarnessOptions`, `listCursorModels` (and its types), `createDefaultResolveCursorClient`, `CursorSdkImporter`, `probeCursorSandbox` (and its types), `checkCursorReadiness`, `cursorSignIn`, `CURSOR_SIGN_IN_REMEDY` (and types), `CURSOR_SOURCE`, `cursorAgentHandleSchema`, the handle and wire types, and the four error classes. `idx:13-48`. **[ref]**
116. **`resolveCursorClient` is the seam for a scripted client.** It is not allowed together with `env`. `agent:279-284`; `readme:249-266`. **[ref]**

## Examples the page shows (each must type-check against the surface above)

- **Filling the slot.** `fsdev.config.ts` with `workforce`, `harnesses`, and `fill: { [harnesses.slots.harnesses]: [cursorHarness({ model: "composer-2.5" })] }` (items 31, 41). Needs `workspace` declared as on C-23 (`coding-harnesses.md`, the `localWorkspaceHost` example); the page says what it is in a clause. `model: "composer-2.5"` is the doc's own model id (`cu:67`, `goals/…/goal.md` "Model"). **[verify the `model` option reaches a harness run: item 41]**
- **The block as a step.** A flow block file `src/flows/<flow>/blocks/<name>.ts` exporting one `cursorAgent({...})`, with `cwd`, `resume`, `onSession`, `model`. Free names (`workspacePathFor`, `previousAgentIdFor`, `rememberAgentId`) must be declared by the page, or the page uses a plain state read. `cu:90-109`.
- **Steering.** Item 88's example, imported from `@flow-state-dev/core/harness`.
- **Checking the sign-in.** `cursorSignIn(runEnv)` returning `key`, `login` or `none`; or `checkCursorReadiness(env)`. `readme:171-176`.

## Unconfirmed or to keep off the page

- Cursor's own cloud agents: refused here; the page does not describe them.
- "No structured output": no code to confirm it (item 1).
- A live run against real Cursor: every goal's verdict log reads NOT YET RUN in the repository (`goals/cursor-harness/*/goal.md`). The page states behaviour pinned by the scripted specs, not "verified against Cursor".
- `readme:3` / `pkg:3` version is `0.2.1`; the page does not name a package version.

## 123. Moved to Reference (R-27 `reference/harness-runs`, R-11 `reference/kits`), revise round 1

The page states none of these; it links the Reference page. Items cited above stay true.

R-27:
- Option `cloud`: refused when the block is built; local runtime only (items 11, 50).
- SDK version: exactly `@cursor/sdk@1.0.40`; any other refuses at build, naming both versions (items 14-16).
- `cursorSignIn(env)`: `{ status: "key" }`, `{ status: "login" }`, `{ status: "none", reason }`; no run; sources `CURSOR_API_KEY` and a stored login under `HOME`, which must match between check and run (items 17-23, 60). The page keeps one sentence naming the two credentials.
- `cursorHarness({ model })`: Cursor's own id, optional, default `"default"` (items 24-28, 35, 41).
- Harness defaults: sandbox off (turn on with `agent: { local: { sandboxOptions: { enabled: true } } }`), Cursor-only environment, sign-in checked per coding task, immediate failure with reason and remedy, no fallback (items 22, 35, 36).
- `cursorAgent` input is `{ prompt }`; `cwd`, resume and model are configuration; `cwd` called once per run, not a fence (items 44-46, 95).
- Conversation handles: `sessionId` is the agent id, `resume`, `onSession` before the prompt, cancelled runs resumable, the package stores nothing, unknown resume throws with `harnessFailureKind(error)` reading `"unknown-conversation"` (items 55-60).
- Failure shapes: errored handle with `failureMessage`, no throw, no retry; `CursorAgentAbortedError` with the agent id; `outcome` from the handle; `cost` usually `null`, `cursorUsage` for tokens (items 52, 71-77).
- `onSteerable`: called with `steer` after the prompt is sent and with `null` at turn end; `"delivered"` or `"refused"`; a refused line is sent as the next prompt (items 84-87).
- `harnessSteering().action()`: takes `{ prompt }`, answers `{ taken, live }`; offers live in the server process, so a line reaching another process runs as the next turn; declare the turn `concurrency: "defer"` (items 88-90). The meanings of `taken` and `live` beyond "no offer held gives `false, false`" are unconfirmed (item 89), so the page does not define them.

R-11:
- Startup refusal: a worker whose `harness:` id has no filled `harnesses` value is refused at start, naming the harness (items 33, 113).

Page changes this round: the config example declares `workspace` with `localWorkspaceHost` (as on Coding harnesses); the steering sentence reads "Of the three coding agents, only Cursor accepts a message into a turn that is already running"; the intro says "How the shared result and harnesses fit together". The step example's `resume` and `onSession` were never in the example; items 55-58 are Reference.

Revise round 2: the page now states flat that Cursor runs only on the local machine and a cloud agent is refused at build (items 11, 50). The task-board sentence reads: a message sent while Cursor works joins the running turn, the run is not stopped, and a message Cursor turns away goes to the task's next step (item 92; `hm:365`). The intro drops "already".

Revise round 3: the page now carries Q1 to Q3 and the failure answers in four short sections ("Moving a worker to a new server", "Continuing a conversation", "What a run gives back", "When a run stops or fails"), restating items 17-23, 55-60, 63-64, 68, 71-77 and 52, 58, 74, 59. The sign-in example is `cursorSignIn(env)` (item 18); the step example now sets `resume` and `onSession` (item 56), reading and writing an id file. `harnessFailureKind` is imported from `@flow-state-dev/core/harness` (core `harness/index.ts` exports it; item 59 [verify] resolved). The Reference page still holds the tables, signatures and the rest.
