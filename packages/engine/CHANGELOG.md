# @flow-state-dev/engine

## 0.9.0

### Minor Changes

- acb70ec: A resource's content can be a file (FIX-367). Save one with `ref.writeFile({ bytes, mediaType, filename })` and read it back with `ref.readFile()`; a page gets it as a `Blob` with `client.resources.getCollectionResourceFile(sessionId, ref, topic)` or `getResourceFile(sessionId, ref)`. Whoever can read the resource can read its file, and the file goes when the resource, its entry or its session is deleted. An agent's content tools say that a resource is a file, and refuse to write text over one.

  `ResourceContentResponse.content` is typed `string | null`: it is `null` for a file, whose type, name and size are in `file`. An attachment that is not a PNG, JPEG, WebP or GIF now downloads instead of opening in the browser. On a host that loses its disk, a block that keeps a file on that disk is refused with `attachments_unavailable`, as an upload already was. Pass `resourceContentOf(stores)` from `@flow-state-dev/engine/host` to `clearShadowedReferences` in place of `stores.content`, so a reference stored as a file is deleted with its bytes. A run that outlives its session's delete can no longer change that session's resource content: the write is refused with `session_not_found`.

  Docs: `concepts/resources.md`, `build/send-files-with-a-message.md`, `reference/resources.md`, `reference/client.md`, `reference/http-api.md`.

- 9a1b278: Plugins can read named files from the folder they are added to (FIX-3174). A new `plugin.json` field, `workingRoot`, maps plugin paths to paths in that folder, for example `{ "workforce/org/skills/": ".agents/skills/" }`. Only `.agents/skills/`, `.claude/skills/` (or paths under them) and `AGENTS.md` may be named; any other path refuses the whole plugin, naming the path, at `add` and at start. The named files are hashed with the plugin's own files under its one enable, so a changed file turns the plugin off ("its files changed since it was added") until it is added again with a yes on a terminal, or turned on from the Plugins screen. `add` with no terminal and `init --trust` never re-enable it. A link on the way is refused and never followed. Such a plugin is added to a folder's `.flow-state/` only, never the user scope. `add` and the Plugins screen show the working-root files beside the plugin's own (`PluginShown.workingRootFiles`, and `workingRootFiles` on the preview and Turn on answers). A plugin with no `workingRoot` keeps the hash it had.

  The repository's `plugins/` folder holds two such plugins, one folder each: `agents-skills` (skills from `.agents/skills/`, and `AGENTS.md` as the org reference `agents`) and `claude-skills` (skills from `.claude/skills/` only). Pack the folder, then add the archive. A plugin that hires no worker now lends to every worker in the app the org skills its `workingRoot` reads; a plugin's own skill files never lend, so a skills-only plugin you enabled before keeps reaching no one. A skill name that then reaches a worker twice fails the start, naming both copies; when two plugins lend it, the message says to turn one of them off. A reader can tell such a file by `SlotFile.workingRoot`, its path from the working root. A `references/` file read through a plugin's `workingRoot` with no frontmatter (such as `AGENTS.md`) is read under the description "The <name> reference"; a hand-written `references/` or `resources/` file still needs its own.

  `@flow-state-dev/engine/folder` exports `readPluginTree` (the gate's read and enable hash, shared by `add` and the restart put-back), `workingRootRefusal` (the allow-list) and `PluginRefused`.

- 853c6bc: An app can say which models it runs, and which account to try first for one of them (FIX-3430). `createFlowState`'s `models` and `createModelResolver` take `allow`, a list of `maker/model` names: a call for any other model is refused by name before it is made, whoever asks, backup models and `openrouter:…` names included. `allow` can also be a function, asked at each call, for a list that changes while the app runs. `routeFirst` gives a model its own first account, then the rest of `routeOrder`. Set neither and nothing changes.

  `MODEL_LIST` is the list of current models the framework ships, for `allow` or a picker, and `modelKey` compares two spellings of a model's name.

  Workforce's `hire` checks take the app's `routeFirst`, and match a model in either spelling. A `retiredSettings` entry can be `{ name, drops }`, to retire only some of a setting's values.

  Docs: models guide (`allow`, `routeFirst`, `MODEL_LIST`); `createFlowState` reference (`models.allow`, `models.routeFirst`); workforce kit reference (`retiredSettings` entries).

- d724a93: The DevTool has a Coordination tab: how a session worked with others, request by request (FIX-3474). Each request is a band with a lane per worker. Opening one shows what it handed over, the messages it sent and got, and the results that came back, in order. It reads every session this one started, however many there are, and the user's message log where the flow lets a browser read it. What can't be tied to a request is shown as such.

  A dispatched request's `metadata.dispatch.from` now also carries `requestId`, the request that sent it. Requests stored before this have none.

  Docs: build/debug-a-run.md (a Coordination section: bands, lanes, the filters, opening the other session, and that it reads when opened, when the session moves on and on Refresh), reference/background-work.md (the `metadata.dispatch` table's `from` row: add `requestId`)

- 54f0930: A flow's `tools: { defaults: { retry, timeoutMs } }` now applies to every tool call in the flow, where it used to reach only a generator that was itself an action's or another entry's block (FIX-1584). If your flow sets these defaults, tool calls in a generator inside a sequencer, a router or another generator's tool now retry and time out too. Setting `tools` also no longer sends a mixin's `context` entries to the model twice or drops a generator's `.connectOutput()` mapper.

  Docs: the Flows reference's `tools` row lists the entry blocks the defaults reach; it is every generator that runs in the flow. The Generators (`flowTools`) and Webhooks (action policy) references say the defaults merge into a generator; the merge happens at the tool call.

- 354c6ec: `createModelResolver` and `createFlowState`'s `models` take `routeOrder` (who is asked to serve a model: your own key, OpenRouter, Vercel) and `backupModels`, so a call whose account is out of budget moves to the next one, and the answer's `fellBackFrom` says what it moved on from (FIX-3430). A list of models now moves on only when a provider is spent, unavailable, unreachable, doesn't have the model or rejects the key; a bad request or a policy block stops at once instead of going to the next model.
- c2f69fb: Stored records from old builds are now refused on every route (FIX-3400). A session with no organization answers `409 migration-required` on the state, manifest, children and resource routes, also in an app where nothing authenticates. A request with no `source` can no longer be retried, continued or resumed on the in-memory and filesystem stores: those routes answer `404`, and a session's list of turns leaves it out.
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

- 1f57d63: Settings in Workstation says beside each key how many tokens you used of it in the last 30 days (FIX-3430). Each call counts to the provider and key that served it, a failed call that reported tokens included, and so do calls no teammate made: a helper's, or a plugin's. A replaced key starts a count of its own. Only the last four characters of a key are stored. Tokens used before this version are shown as not placed on a key.

  Workforce's `workerUsage` view now answers `accounts` beside `workers`: tokens per provider and key, and per harness. `readWorkerUsage` returns `{ workers, accounts }`, not the workers' list alone. With the workforce kit installed, the flows of every kit in the app count what they use; a flow you pass in the app's own `flows` is counted only when its session holds the hook, as before.

  A model result and a stream's last chunk carry `account`, the provider and key ending that served them. A kit's installation can hold `everyFlow`, a change made to each flow the app's kits install. The admin kit's keys view gives each set key's `ending`.

  Docs: Workstation settings page (tokens beside each key); workforce usage guide (`accounts`, `readWorkerUsage`'s new shape); kits guide (`everyFlow`); models guide (`account` on a result).

### Patch Changes

- 3786ce5: Workstation's chat opens a busy worker's conversation on its newest lines (FIX-3517). Records that draw nothing, such as a task board's, no longer fill the page, so _Load earlier_ adds lines each time. The item types a session read takes (`itemTypes`, `item_types`) can name one `dataType` as `data:<dataType>`, and react's `conversationItemTypes(renderers)` gives the types a conversation can draw, for `useSessionFeed`. Docs: `packages/react/README.md`.
- de92161: A streamed reply the provider cut off (the AI SDK's finish reason `interrupted`: the stream ended with no completion signal) no longer completes as if it were whole (FIX-3436). A generator's step clears the half answer and asks once more; a fallback list applies its own retry rules; otherwise the turn fails with `provider_unavailable_error`, its message naming the cut-off. A reply that stopped at `maxTokens` or at the provider's content filter still completes, and its `message` item now carries `finishReason: "length"` or `"content-filter"`. The field is absent on a normal reply and never sent to a model.

  A provider error reported while a reply streams is now classified by its cause: a 5xx or 529 is `provider_unavailable_error`, a 429 `rate_limit_error`, a timeout `timeout_error`, each retryable, where it was `execution_error`. A fallback list that failed on every model this way gets the same code.

  Docs: reference/generators.md (A model call that fails partway; the `maxTokens` row), reference/items.md (the `message` item's `finishReason`), reference/errors.md

- 7c4df4c: A view no longer fails with `read_only` ("A view can't write to the user store") when it runs while a new user's or organization's first action is still storing their record (FIX-3467).
- 6f10f68: The queue no longer runs a turn again once it called a tool (FIX-3476, FIX-3497). A job that failed with a retryable error ran the whole turn again from its start, up to `retry.attempts` times, so a tool that had finished ran again too. Such a job now fails at once, with the same error code and message, and goes to the dead-letter queue if there is one. A tool from `providerTools` counts too, from the moment it starts. A tool the provider runs itself counts only once its result came back, in a generator that shows its items. A turn that called no tool still gets its attempts. It applies to every retryable error, one you throw yourself included. A step that does its work outside a tool still runs again: guard it with `ctx.runOnce`.

  Docs: reference/background-work.md (Retry and dead letter, the Retried and Not retried rows), build/background-jobs-bullmq.md (A retry while the client reconnects), reference/errors.md (Which errors are retried, the BullMQ row)

- af4fbf4: A turn whose provider refused every try now fails with the documented code: `rate_limit_error`, `timeout_error` or `provider_unavailable_error`, each `retryable` (FIX-3466). It was `execution_error`, not retryable, once the AI SDK had used up its own retries, which is how most rate limits and outages end a turn. A provider that can't be reached, or a connection lost mid-answer, is `provider_unavailable_error` too. A turn on the BullMQ queue that fails this way now gets the job's remaining attempts, unless it called a tool. An account out of budget is `execution_error`, not retryable, also where its 429 was called `rate_limit_error` before.

  `isRetryableError` agrees with the rule a model list moves on by: an error with only a 408 or any 5xx status, a dropped connection or an unknown host is retryable, and an account out of budget is not, even when its 429 says so.

  Docs: reference/errors.md (Models and tools), reference/models.md (What is retryable)

- d68c099: A generator's model call now gives up when the model sends nothing for 4 minutes, before its first output or between outputs (or before an unstreamed call returns), and fails the turn with a `timeout_error` that names the limit; a fallback list moves to the next model when the stalled one had sent nothing. Set `timeout: { firstChunkMs, chunkMs, stepMs }` on a generator to change a limit, or `timeout: false` for none; a limit past 5 minutes also needs a provider built with its own `fetch` (FIX-861).

  Docs: generators reference (Options: the `timeout` option and its defaults); models concept page (When a model fails: a stall moves a fallback list on before output, and fails the turn after).

- 74af4a9: A key that a browser sends for a collection entry is read the way a block's key is (FIX-3400). Before, a write through the default write flow could store an entry under a key such as `files/a//b` or `files/../x`, which no block can read. Now `files/a//b` means `files/a/b`, a key with `..` or a control character is refused (`400` on the session routes), and the session routes take a short topic on a pattern with a parameter, such as `notes/[id]`.
- b63f512: A browser can write and delete only the keys a collection's pattern matches (FIX-3400): with client writes allowed on `notes/*`, a `PATCH`, `DELETE` or `POST` naming `secret/a` now answers `400`, where it used to reach a key of `notes/secret/*`. A `POST` also takes the full storage key as its topic, as the other routes do: `files/a` on `files/**` creates `files/a`, not `files/files/a`.
- 36f1eb1: A user can close a session with a worker without losing it (FIX-3168): `closeSession(sessionId)` on the workforce client marks it, each entry of `workerSessionsViewRef()` says whether it is `closed`, and `send` opens a closed one again. The view's `waiting` is removed: read what waits on the user in each session from `inboxViewRef()`.
- 6d7af91: The debug reads can list every user and org resource stored for the caller, across all flows, with no session (FIX-3447).

  - `client.debug.listStored()` answers each resource and collection with the flows that declare it, how many records it holds and their size, and the records no running flow declares any more, by key and size. `client.debug.listStoredRecords(flow, ref, { limit, cursor, topic })` pages one's records by name and size, `client.debug.fetchStoredRecord(flow, ref, storageKey)` reads one record, and `client.debug.fetchStoredContent(flow, ref, storageKey)` reads its text.
  - They answer only where the debug endpoints are on (`debugEndpointsEnabled`). `secret` fields and other users' rows are left out.
  - The listings read no record's value on SQLite and Postgres: `ContentStore` and `ResourceStateStore` gain an optional `sizes(scopeType, scopeId, keyPrefix)`, the stored keys with their sizes. A store without it is measured by reading the values.

- c57fced: A speech request that passes its 15-second limit is now stopped (FIX-3463). The signal given to a voice provider's `speak()` aborts at the limit, where the engine only stopped waiting and the request ran on. The debug listing of a session's collection finds a name in any case, as the listing of stored records does.
- 97d5158: In every conversation in Workstation, an `@` now offers teammates and the things your plugins hold, such as notes (FIX-3580). Pick one, and its text goes to the teammate with your message, and the message keeps a link that opens it. ⌘K finds the same things by name. A plugin offers its items with the new `mentions` slot: a title, the page that opens one, and two views, one to find them and one to read one. Those views need a flow that holds only resources marked `userVisible`; otherwise Workstation turns the plugin off at its start and says why. `UseInConversation` from `@flow-state-dev/workstation/plugin-ui` puts _Use in a conversation_ on an item's own page.

  A message's file can carry a `source` (`FileSource`: `page`, `item`, `title`) that says which of an app's own items it was made from. The DevTool marks a session's resources that aren't `userVisible` as internal.

  Docs: apps/docs/docs/catalog/starters/teammates-plugins.md lists the `mentions` slot and `UseInConversation`, with one example of the two views in a flow of their own.

- e2af370: A tool with a `mapModelOutput` mapper now reads the same to the model on later turns as it did when it ran, where history sent the tool's raw output before (FIX-3400).

  Docs: the Generators reference's `mapModelOutput(mapper)` row can say the model reads the mapped string on later turns too.

- ddaf170: The retry, continue and resume routes no longer say that a request they never run again, such as a webhook's, exists (FIX-3400). They answer `404`, the same as for an id nobody has used, where they could answer `409` with its status or `400` naming the flow that owns it. One answer stays: where the app authenticates, a request's own user still gets `409 migration-required` for one stored with no organization.
- 2e1b3ec: `defineResource`, `defineResourceCollection` and `defineProjectedResourceCollection` take `userVisible: true`, which says that users may be offered the resource in a list or a search (FIX-3580). Without it a resource is internal, such as memory or an index. It changes no permission. The debug list of stored resources reports it as `userVisible`. Docs: the resources reference.
- 244d8f9: A generator's `block_trace` row now always says what the call spent and which model answered (FIX-869). Before, `modelUsage` or `model` was missing for a generator that ran in a sequencer or a router, was called as a tool, or failed after its model had answered. The DevTool's usage totals now include those calls.
- Updated dependencies [3786ce5]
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
- Updated dependencies [6d7af91]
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
  - @flow-state-dev/contracts@0.7.0
  - @flow-state-dev/core@0.9.0

## 0.8.0

### Minor Changes

- 858493a: A hook is placed as a block (FIX-3196). Place a point with the verbs any block uses, `.tap(h.block)`, `.sideChain(h.block)` or `.step(h.block)`, or with `h.handler({ execute(input, ctx, { fills, hook }) })` for a placement that decides; `hook(fill, value)` runs one of the placement's fills as a traced child of the hook block. Fills still come from the placing block's `hooks` config, then its `uses` mixins, then kits, in that order; `.at(name)` now names the hook block (`h.block.as({ name })`, or `name` on `.handler()`).

  - **`outputSchema` on `defineHook`.** A hook whose fills answer: every fill's output is checked against it, and `h.block` returns its one fill's answer, or `outputSchema.parse({})` when nothing fills it. Two fills on that default block, or none with a schema that can't parse `{}`, are refused as the flow is built.
  - **A failed fill** writes one `warn` to the request's logger and its own trace node shows failed. With several fills the rest still run and the hook block succeeds; with one, the hook block fails, and `.rescue()` on the step recovers it.
  - **Removed, each refused by name:** a sequencer's `.hook()` and its `alongside` and `rescue` options, a handler's `declares`, `ctx.hook()`, and the `HookDeclarationOptions`, `HookRescue` and `HookDeclarationInput` types. Move `.hook(h)` to `.tap(h.block)`, `.hook(h, { alongside: true })` to `.sideChain(h.block)`, and a handler that called `ctx.hook(h, value)` to `h.handler()`.
  - **New types** on `@flow-state-dev/core` (and `/hooks`): `HookDefinition` (now with `outputSchema`, `block` and `handler`), `HookInput`, `HookPoint` (a hook's identity and schemas, as a kit's `HookSlotFill` carries it), `HookBlock`, `HookPlacement` (the `{ fills, hook }` an `execute` gets), `HookAnswer`, `HookHandlerConfig` and `HookHandlerBuilder`.
  - Workforce's `answerStarted` fills follow the default rule: with several fills, one that throws is logged and no longer fails the turn. A request suspended before this change runs its hook fills again on resume.

  Docs: packages/core/README.md gains the hook types above. The hooks page (FIX-3133's, written at release) describes placing a hook as a block, `h.handler()`, `outputSchema` and the failure rule; the Mixins reference's `hooks` preset field says "places" for "declares".

- f2a5353: A durable task board reads what its open work costs, however many finished tasks it holds (FIX-3306).

  - **A request reads the tasks in play.** On a resource-backed board, `list()` and `listTasks(filter)` answer the open tasks (queued, running, waiting), the finished ones still owed to their filer, and every task the request read since. A finished task is read by id: `getCommitted(id)` and `getTask` read it, and `load(ids)` reads several. `getTask` reads a task's follow-ups too, so it shows the latest result. `get(id)` stays synchronous and answers only what the request has read. A board in memory still holds every task.
  - **History a page at a time.** `listTasks({ status: "done", limit, cursor })` returns `{ tasks, next }`: newest first, 50 by default, at most 200 (more is refused). The filter applies within a page, so a page can be short while `next` is set. `listPage(filter, { limit, cursor })` on the board's handle. The task tools' `listTasks` returns the tasks in play and the newest page, with `next`; pass it as `cursor` for the page after. With `under`, it returns the whole tree, finished tasks included, and no `next`.
  - **Task ledgers keep five indexes** (`parent`, `phase`, `causedBy`, `runSession`, `followUpOf`), and are lazy at every scope. A resource-backed board over a collection that doesn't declare them is refused by name: declare it with `defineTaskCollection`.
  - **`ResourceCollectionRef.findPage(index, value, { limit, after, order })`** reads a declared index a page at a time, returning `{ entries, next }` (core). The in-memory store keeps index entries as the SQL stores do, and every store's index lookup takes a page (engine, store-sqlite, store-postgres).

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

- ae65366: `guardSecretRoute` is exported from `@flow-state-dev/engine/host`, for an adapter route that sets or clears a secret (FIX-3154). It refuses a request a browser marks cross-site (403), a caller the host's principal resolver refuses (with that refusal's own 4xx, where it used to surface as a server error), and a body that isn't `application/json` (415), each as `{ error, message }` JSON with the words the route gives. It returns the caller's principal, or the `Response` that refuses the request. The cross-site and body checks are each optional, for a read or a route with no body.

  `@flow-state-dev/engine/host` also exports `createKeyedAsyncGate` (with its `KeyedAsyncGate` and `GateLease` types): a first-in, first-out lock per string key, for an adapter that must take writes to one file or record in turn (FIX-3154).

- **The lifecycle points are hooks now, each taking an ordered list of blocks (FIX-3133).** Every old field is refused by name, naming its replacement (no alias).

  - **`request: { hooks: { requestStarted: [...], requestFinished: [...] } }`** replaces `request.onStarted` / `request.onFinished`. A `requestStarted` fill that throws fails the request, as before.
  - **An entry's `hooks: { actionErrored: [...] }`** replaces the entry's `onErrored`. It runs on actions, internal and task entries, webhook bindings and static schedules alike.
  - **A block's `hooks: { blockCompleted: [...], blockErrored: [...] }`** replaces the `onCompleted` / `onErrored` callbacks: fills are blocks, not functions. Every block has the two points without declaring them. `blockCompleted` gets the output (a fill that throws fails the block); `blockErrored` gets the error and never runs for a suspension. A generator's `onCompleted` `meta` argument goes with it, and `GeneratorCompletedMeta` leaves core's exports.
  - **There are no completion points.** `request.onCompleted`, `request.onErrored` and an entry's `onCompleted` are refused by name, pointing at `request.hooks.requestFinished` (it runs with `status: "completed"` or `"failed"` and the error) or the entry's `hooks.actionErrored`.
  - **Once the action's block has returned, no fill fails the request.** A `requestFinished` or `actionErrored` fill that throws, or a `blockErrored` one, writes one `warn` on the request's logger (naming the point and the fill), and the next fill still runs. Before, a completion hook's throw failed a request whose work was done, and an error-path hook's throw was swallowed with nothing said. A flow that must fail a finished request does it with a request-end verdict.
  - **Completion-time model identity is retired.** A generator's `onCompleted` third argument (`meta.model`) has no replacement on `blockCompleted`; nothing in the repo read it.
  - **A generator's statically installed mixin tools are walked** like its own `tools` array, so their fills resolve and their dispatchers are checked when the flow is built.
  - **A `.connectOutput()` copy runs its `blockCompleted` fills on the authored output**, before the mapper.
  - A request point's fill runs on its own path beside the action's block: `observer[requestStarted]`, then `observer[requestStarted.1]` for the second.

  ```ts
  defineFlow({
    request: { hooks: { requestFinished: [bash.cleanupBlock, flushLogs] } },
    actions: {
      report: { block: report, hooks: { actionErrored: [releaseClaim] } },
    },
  });
  handler({
    name: "review",
    hooks: { blockErrored: [discardScreenshots] },
    execute,
  });
  ```

  Docs: at release, the Hooks concept and reference pages and the blocks and flows reference pages are to name `request.hooks`, an entry's `hooks.actionErrored`, and a block's `hooks.blockCompleted` / `hooks.blockErrored`, and drop the old lifecycle fields (`/release-docs` writes them).

- b184af8: Kits and plugins add short, signed lines to a worker's instructions through slots its `WORKER.md` declares (FIX-3329).

  - **`instructionSlots:` in `WORKER.md`.** A map of slot name to a one-line title: `instructionSlots: { workers: "Workers your plugins add" }`. Teammates' coordinator declares `workers`.
  - **Filling a slot.** A plugin adds a file at its worker's path plus `slots/<slot>.md` (`workforce/teams/<team>/workers/<worker>/slots/<slot>.md`); a kit fills `workforce.slots.instructionFills` with `{ worker, slot, text }`. At most 250 characters, folded to one line; a longer or empty fill stops the start, naming who gave it. A fill for a slot the worker doesn't declare stops the start too; a fill for a worker the app doesn't have is skipped with one warning line.
  - **What the worker reads.** Each filled slot, after the worker's own instructions and before the user's additional instructions: the slot's title as a heading, one line saying the lines come from installed kits and plugins, then `- From <author>: <text>` per fill. A slot nothing fills draws nothing, so the prompt is unchanged.
  - **The author is the slot merge's.** `slot.list(schema, { authored: true })` hands each entry to the kit's install as `{ author, value }`: `kit "<name>"` for a kit's `contributes`, `the app` for the app's `fill`, `plugin "<name>"` for a plugin's file, and `the user folder` or `the working folder` for a scope folder's own file. An entry can't name its own author. `AuthoredEntry` and `AuthoredListSlot` are exported from `@flow-state-dev/core`. `authored` on a keyed slot is refused.

  Docs: the worker-file page gains `instructionSlots:` and the `slots/` file; the plugins guide gains filling the Teammates coordinator's slot; the kits reference gains `authored` on `slot.list`.

- 0f58984: Plugins: a folder that fills an app's slots, shared as one archive or a git repository. A plugin is a folder with a `plugin.json` (`name`, `version`, `host: { "flow-state-dev": "<range>" }`, optional `required` paths and `config`), files any slot's `files` pattern matches, and an optional `kit/index.ts`. `@flow-state-dev/app/host` adds `packPlugin(dir, outDir)`, which bundles `kit/index.ts` to `kit/bundle.mjs` (React, zod and `@flow-state-dev/*` left as the host's imports), writes `config` as JSON Schema from the kit's `configSchema` with each `trustedOnly` field marked `"x-fsd-trustedOnly": true`, and archives the folder as `<name>-<version>.fsd-plugin`; `sharePlugin(dir, outDir)`, which packs and names the folder's git remote; and `addPlugin(source, { workingRoot, scope, allow })`, which adds from an archive file or an `https` or `ssh` git remote, refuses any other source string before a process starts, refuses the working root's folder until it is trusted (`init`), refuses a plugin whose host range this FSD is outside, shows the tree and its hash to `allow`, and on yes copies it to `<scope>/plugins/<name>/` and enables exactly that tree. `add` never builds or runs the plugin's code. `checkPlugin` is the `plugin` answer for `createFlowState({ folders })`: a plugin out of range fills nothing and is listed as not enabled. `pluginKits(folders)` imports the bundled kit of each plugin the walk's gate passes, for the app to list in `kits`. `@flow-state-dev/engine/folder` adds `passedPlugins(folders)`, that gate's verdict, and `listFiles`, the walk's listing (FIX-3173).
- 08e5a3f: Slots can be filled from files. `slot.keyed(schema, { files, read, required })` and `slot.list(...)` name a glob (`"notes/*.md"`) and a reader handed one file at a time (`path`, `scope`, `plugin`, `text`, and `neighbour(path)` for a file beside it, confined to the same folder). `createFlowState({ folders: { scopes, trusted, enables, plugin } })` fills them at start-up from every scope the host hands over, the user's `.flow-state/` and the working root's, and the enabled plugins under each `plugins/`: the working root's folder wins a shared key, and two files in one scope giving one key stop the app. A folder scope is read only when `trusted` says so (omitted, none is), and a plugin only when its `treeHash` (from `@flow-state-dev/engine/folder`) matches the hash `enables` recorded and `plugin` accepts it. A file no slot reads no longer stops anything: it is listed in an install report, grouped by folder with a count, printed to stderr on every start and returned on `getRuntime().installReport`, with the folders not trusted and the plugins not enabled. `required: true` fails the install when nothing fills the slot, as does a plugin file the host marks required that no slot reads. `slot.hooks(points, { files, read })` takes files too: the reader returns blocks by point name, and each fill it gives carries `origin` (`path`, `scope`, `plugin`). A fill from a file for a point the slot doesn't take, or that no flow its kit installed declares, never runs; it is listed under `deadHookFills` in the install report, and stops the app only when its plugin requires that file. Core adds `PLUGINS_DIR`, `PLUGIN_MANIFEST` and `PLUGIN_KIT_DIR` to `@flow-state-dev/core/flow-state-dir` (FIX-3171).
- b63162a: Tool observers and the engine's internal execution seams are removed (FIX-3133).

  - **`tools.onToolStarted`, `tools.onToolCompleted` and `tools.onToolErrored` are gone.** A flow definition, a flow copy's options, or a generator's `flowTools` that sets one is refused when it is built, naming the field. There is no alias. To observe tool calls, read their `block_trace` items; to run work around one, do it in the tool block or fill a point it declares through its own `hooks`. `tools.defaults` (timeout and retry) is unchanged.
  - **`HookHandler` and `ToolLifecycleEvent` are no longer exported from `@flow-state-dev/core`.**
  - **`executeBlock` and `runAction` no longer take `internalSeams`**, and refuse the option by name. The seams (input, output and error interceptors, generator and action lifecycle signals) were never set outside engine tests.

  Docs: the tools, flows, generators, blocks and errors reference pages drop the tool observers; the _Hooks_ pages carry the replacement.

- dda56eb: The durability sweeper reads a wait's deadline in one place, its wake (FIX-3400). A request that parked on a wait before engine 0.3.0, which kept the deadline as the suspension's expiry, and is still parked is not resumed with `wait_timed_out`: its suspension is marked `expired` and the request stays `suspended` until it is stopped. Every later wait resumes at its deadline as before.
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

### Patch Changes

- ffe148d: A hook fill no flow runs stops the app at start (FIX-3185). A fill an app gives a kit's hooks slot in `fill`, or a kit gives it in `contributes`, used to be accepted when no flow that kit installs declares its point, and then never ran. Now `ready()` rejects with one `FlowStateConfigError` that names every such fill: the point, the slot, who filled it (`the app`, or the kit), the fill's block, and the points the kit's flows do declare. A fill that runs in one of the kit's flows and not another is fine. The check runs once every kit has installed, so an install that throws is still the error you see. A fill from a plugin's `hooks/` file is unchanged: an install-report line, refused only when its plugin requires the file.

  Docs: the kits reference page in apps/docs (the `hooks` slot) gains that a fill no flow of the kit runs is refused at start, and when, beside the existing refusal of a point the slot doesn't take.

- 43e34a2: A kit's `contributes` is handed `hasSlot(slotKey)`, which says whether an installed kit declares a slot (FIX-3345). A plugin that also runs beside a version of the other kit without that slot can fill another one there, where filling it would have been refused.
- 9576300: A kit fills hooks: a `hooks` slot puts blocks on named points in every flow the kit installs (FIX-3135).

  - **`slot.hooks({ point: hook, ... })`** declares a kit slot of hook fills. The kit's factory gives one slot key per point (`workforce.slots.hooks.taskSettled`), and `.at("<block>")` before the point narrows a fill to the one declaring block with that name (`workforce.slots.hooks.at("task-settled").taskSettled`). An app fills it with `fill: { [workforce.slots.hooks.taskSettled]: [notify] }`; another kit through `contributes`. Each point's fills run in install order, the app's last, after the declaring block's own fills. A fill of a point the slot doesn't take, or of the slot whole, is refused at construction, naming it. `.at(name)` that matches no declaring block in a flow, or more than one (block names can repeat), is refused as the flow is built, naming the blocks; `.at()` on `requestStarted` or `requestFinished` is refused, since the request raises them, not a block. `HooksSlot`, `HookSlotFill` and `HookSlotKeys` are exported.
  - **`orchestration.taskSettled`**: a filer is hearing a task's ending, and its notice is being settled. An app fills it through a kit's hooks slot by its key (`workforce.slots.hooks.taskSettled`); the hook object is framework-internal. `taskSettledEntry` raises it after the notice is taken and before the flow's block, with `{ notice, task, board }`, in a step named `task-settled`. Its fills wait, and one that throws fails the step, so the notice stays owed and is sent again. An ending no conversation hears raises nothing: it reaches the board's `onUndeliverable`.
  - **The workforce kit's `hooks` slot** takes `requestStarted`, `requestFinished` and `taskSettled`, on every worker flow, built-in or the app's own (any flow that spreads `installation.session()`). Workforce's own fills run first on each point: a user's message on a worker's `respond` door is marked a user's turn, the app's declared routines are seeded when a worker request ends, and a task that failed for good is reported to the Error Reporter and its subscriptions end as its conversation settles the notice. A custom worker flow no longer marks its door: its `respond` door is marked for it, and a door tapped with the old mark step should drop the tap. An answer point is not in this slot: add a mixin to `workforce.slots.uses` instead.
  - **The devteam EM** takes the tasks that finished while it answered in the same request as a user's line, as the built-in agent flow does.

  Docs: packages/workforce/README.md (the kit's `hooks` slot: its three points, what Workforce's own fills do on each, `.at()`, and that a custom worker flow's door is marked for it) and the kits reference page in apps/docs (the `hooks` slot, `slot.hooks`, `.at()` before the point and its refusals), beside the hooks story FIX-3133's changeset carries; the orchestration page that documents `taskSettledEntry` gains `orchestration.taskSettled`, the `{ notice, task, board }` a fill takes, and that it is filled through a kit's hooks slot.

- 0352b81: A model call that fails partway through its answer with a retryable provider error (an overload, a 5xx, a 429) now starts that step again once, after about two seconds or the provider's `retry-after`, and the half answer is replaced rather than kept (FIX-3375). A fallback list that moves to its next model mid-answer replaces the half answer the same way. No step starts again once one of its tools has run. An error that is not retried now ends the call with an error that names the provider's message, instead of finishing normally with the half answer.

  Readers see the replacement as a second `content.added` for the same part, which replaces its text: the client store, the stored request, text-to-speech (text not yet spoken is dropped) and `fsdev chat` all follow it, and `fsdev run` prints a `content_added` line.

  Docs: concepts/when-something-fails.md, concepts/models.md (When a model fails), reference/models.md (Fallback and retry), reference/items.md

- 57c5dfa: An app started through `createAppCli` draws its kits' UI slot fills: the folder its `start` hook receives has `uiFills(kits, { root, fill })`, which builds the fills of the kits the app installs into `.flow-state/data/<app>/ui-fills/` and returns `{ kit, adapter }` to pass to `createFlowState` (`kits: [...kits, fills.kit], adapters: [fills.adapter]`). The hook names the kits, since the app's settings choose them.

  A fill's file now reaches a configured resolver with no claimed user: `?userId=` on its address is read only by the framework's development resolver, as the view's `userId` is (FIX-3189).

  Engine: `InboundTransportHost` (`@flow-state-dev/engine/host`) has an optional `resolvers.principal`, the host-level principal resolver, which `createInboundTransportHost` fills in. If you build an `InboundTransportHost` by hand, set it: without it, the app kit's fills route refuses every caller.

- fde45a5: `atomicWriteFile` is exported from `@flow-state-dev/engine/host`, for a store or host that keeps state in files (FIX-3152). It writes through a temporary file and a rename, so a crash leaves the old file whole; `{ mode: 0o600 }` makes a new file readable by its owner only, and `{ fsync: true }` syncs before the rename.

  Docs: packages/harness-manager/README.md names `assertPositiveInt` among the guards a host runs at its own door: it refuses a timer setting (`runTimeoutMs`, `maxAttempts`, `workspace.provisionTimeoutMs`) that is not a whole number from 1 to `MAX_TIMER_MS`, before any task is claimed.

- 37bebff: A keyed `data` item now updates in place: a later `ctx.emit.data(..., { key })` snapshot keeps the first one's position in the feed instead of moving below items emitted after it (FIX-3322).
- cd6ac04: A plugin can depend on other plugins (FIX-3337). Each peer dependency in its `package.json` that isn't a host package (`@flow-state-dev/*`) names a plugin it needs, written one of three ways: a version range (`"tally": "^2.1.0"`, fetched from `registry.npmjs.org`), a Git address (`"board": "git+https://github.com/acme/board.git#v1"`, cloned at that tag or branch from a public host, with none of your machine's git credentials), or a folder (`"base": "file:../base"`, never fetched: it must already be installed and on).

  `add`, from the terminal or the Plugins page, shows one approval for the plugin and every plugin it pulls in that this app doesn't have yet, each with its source, version and tree hash; one yes installs and enables them all, or none. A dependency is installed once per app, as a plugin of its own, at the highest version every plugin that needs it accepts; an installed copy that satisfies every range is reused (turned on if it is off), and a newer one shows as a replacement. Two ranges that share no version are refused before anything changes, naming both plugins and both ranges; so are plugins that need each other. A folder dependency that isn't installed is named on the card.

  At start, a plugin loads only if every plugin it needs loaded; otherwise the install report names the dependency and why, and the rest of the app starts. A plugin's kit imports a dependency by its package name (`import tally from "tally"`), and gets the kit the app loaded for that plugin, one shared instance; `pack` leaves such an import as an import, never a bundled copy. Removing a plugin offers to remove the plugins `add` pulled in for it that nothing else needs, and turning off or removing a plugin others need names the plugins that stop loading.

  Engine: the folder gate's `plugin` answer may name the plugins it `needs`; a plugin passes only once each of them passed.

- e3bdb68: A plugin can use npm libraries (FIX-3337). Its `package.json` → `dependencies` names them and its `package-lock.json`, now required alongside, pins them; `pack` ships the lockfile and leaves each library as an import, and the kit imports it from the plugin's own `node_modules`. `add`'s card lists every library and marks the ones with an install script; after the yes, `add` runs your `npm ci --omit=dev --omit=peer` in a temp copy of exactly the tree it showed, against one registry, with no npm config of yours, no tokens and a throwaway `HOME`. A lockfile entry fetched from anywhere but that registry, by its scheme, is refused (a Git library included), as is an `.npmrc` in the plugin, and so is `add` itself when no `npm` is on `PATH`. The enabled hash now covers the installed libraries, so a changed library turns the plugin off at the next start.

  Install scripts stay off under safe mode, which is on unless your user `settings.json` sets `plugins.safeMode` to `false`. The card has a switch per plugin to allow them (the terminal asks before the yes; the Plugins page has a checkbox), remembered for that tree hash only, so a new version asks again. The switch covers the libraries' scripts only: the plugin's own lifecycle scripts never run at Add. The admin `PreviewAnswer` now requires `safeMode`.

  Developer mode: `link <plugin-dir> [folder]` loads a plugin from its source folder on this machine, shown with its files and hash first. FSD runs nothing there; your own `npm install` and tests work as usual, and the folder's `node_modules` and `.git` are left out of the hash. Any other edit turns it off until you link it again. Only a folder you own, and that no one else can write, is linked or loaded. The Plugins page marks it as developer, with Turn off to unlink it.

  `pack` now holds a kit to its `package.json` both ways: a plugin kit in the kit's `requires` must be a peer dependency, and a plugin it imports must be in `requires`. A `@flow-state-dev/*` peer other than core is checked against the version the host has installed.

  Core: `KitFactory` carries the kit's `requires`. Engine: the folder gate reads an installed plugin's `node_modules` into its hash, and a developer-mode enable (`developer`) from its source folder.

- 09f5364: Signing in to `teammates serve`, the Docker image or an `install.sh` server now opens the app, where it used to show "Can't reach the lab · 403" (FIX-3245).

  `serve()` with `signIn` writes `devtoolConfig.userId` into the page on any host. `bearerToken` still never leaves loopback, and a network host with no sign-in still writes neither. A host that renders its own index passes `signedIn` to `createPageHtmlTransform`.

- a382ce4: Stopping an app ends the coding-harness readiness checks it started (FIX-3236).

  - **`KitStartedHost.signal`** (optional). A kit's `onStarted` gets an `AbortSignal` that aborts as `dispose()` begins; the engine always passes it. A kit whose work starts a process, or waits on one, ends it then, so it never outlives the app. `dispose()` still gives start-up work up to five seconds before the stores close. Code that builds a `KitStartedHost` itself, a test double for instance, can pass a `signal`; without one, its kits get no stop notice.
  - **The harness kit ends every readiness check when the app stops**, whichever read started it: the start log, the readiness view, or a task's check. Claude Code's check no longer keeps running, and writing under `$HOME`, after the host stops.
  - **`harnesses({ logReadiness: true })` checks once the app serves**, as the kit's start-up work, not while the kit installs, so `dispose()` waits for it. A process that only resolves the runtime (`fsdev run`, chat) no longer prints the table. A stopped app prints no table.
  - **Claude Code's check closes its login probe when stopped.** Under `prefer-login` with `ANTHROPIC_API_KEY` set, the check first asks Claude Code whether a login works without the key. That probe now hears the check's `signal` too (`applyClaudeCodeAuthPreference(env, { signal })`), so a stop closes it instead of leaving it running for up to ten seconds. A stopped probe answers unknown: the key is kept and nothing is remembered.
  - **`harnessReadiness(slots, { signal })`**: the host's stop. Once it aborts, every running check is aborted and reads as unanswered; a check started after it reads that way at once.

  Docs: the harness kit's `logReadiness` option says the checks run once the app serves and end when it stops. The kit reference's `onStarted` host gains `signal`.

- f2f4217: A task filed from another task's turn names that task in `parent`, which replaces `filedByTask`, and `listTasks({ under: id })` lists the whole tree below a task (FIX-3302). A worker's own steps are now tasks filed for `"self"` on its board, replacing the `plan` ledger: rename `filedByTask` reads to `parent`, and file a step with `createTask({ assignee: "self", ... })`. `planned(turn, answerAgain)` now requires its answer-again source; a flow with none mounts its turn as it is, in place of `planned(turn)`. A Workforce task's brief carries the results of the tasks it depends on. In the engine, a same-value write against a row another request keeps writing no longer fails with `concurrent_modification`.

  Docs: apps/docs/docs/concepts/tasks-and-boards.md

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
- Updated dependencies [ecb0df1]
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
  - @flow-state-dev/contracts@0.6.1

## 0.7.0

### Minor Changes

- d9bf42c: A view can read another session through `ctx.resources.at({ session })` (FIX-2942). It used to throw "A view reads its own resources".

  - **Reads only.** A session, user or org view reads the named session's collections and single resources (`list`, `get`, `getOptional`, `count`, `findBy`; `readState`, `readContent`, `readContentRaw`). A write through the handle refuses with `read_only`, as every write in a view does.
  - **Admitted as an action is.** The same owner admission runs: a session the caller may not reach answers as an id no one holds, with `SessionNotFoundError`. A user or org view, which has no session of its own, is admitted by its caller alone.
  - **The view stays live.** Each read is recorded like the view's own resource reads, so the answer's `topics` and `hears` name the session it read, and a write there tells the view to read again. A refused session is never named.

  Docs: apps/docs/docs/concepts/resources.md and apps/docs/docs/concepts/views.md (a view may read another session's resources through `ctx.resources.at({ session })`, reads only; it hears a change there)

- b6cbda2: A read across sessions can name one session (FIX-2946): `ctx.resources.acrossSessions().<name>.list({ where: { session } })`, alone or beside a `key` or `index` filter.

  - The store answers it in the same query, narrowed to that session, still joined on the owner and admitted per session. A session the caller can't reach answers an empty page, exactly as one that holds nothing does.
  - A cursor is bound to the session it was read for, and opens under no other filter.
  - This is how a user-scope view reads one conversation's session-scoped rows: a view still can't use `ctx.resources.at`.
  - `ResourceStateStore.listAcrossSessions` takes an optional `session` (the session's storage key). A custom store implements it as a narrowing of its owner query.

  - `resolveUserStorageKey` stays on the root: a host reading a user's stored records by hand (an upgrade step of its own) names the user's cell with it.

  Docs: apps/docs/docs/reference/resources.md (the `acrossSessions().list` filters gain `session`, and how it combines with `key` and `index`), packages/engine/README.md (`resolveUserStorageKey`, for a host reading a user's stored records).

- 2a694b8: `ctx.resources.at({ session })` reaches another session's single resources as well as its collections (FIX-2942). Naming a single resource there used to throw.

  - **An async handle.** A single resource's state is a property in the run's own session. In another session every verb waits on that session's admission first, so `ctx.resources.at({ session }).prefs` is a `NamedSessionResourceRef`: `patchState`, `setState`, `updateState`, `incState`, `pushState`, `getOrPatchState`, `readContent`, `readContentRaw` and `writeContent`, each returning a Promise, and `readState()` for the state. `get("prefs")` hands out the same handle. Naming the run's own session hands out the same async handle too, over its own resource, so code that names a session it was handed meets one shape.
  - **Admitted as collections are.** A session the caller may not reach answers every verb as an id no one holds does, with `SessionNotFoundError`. A turn a webhook delivery started is refused with `UntrustedReachError`, and a machine's run reaches no other session.
  - **Writes.** A write is heard on the named session's topic, never the writer's. A session-scoped single resource now takes `wakeEntry`, as a collection does: a write from another session owes a wake on that session's entry before it is written, and a burst of writes starts one turn there.
  - **Types.** `at()`'s type exposes each single resource as `NamedSessionResourceRef<State>`. New exported types: `NamedSessionResourceRef`, `NamedSessionResources`, `NamedSessionRegistry`. `ctx.resources.acrossSessions()` still reads collections only.

  Docs: apps/docs/docs/concepts/resources.md and apps/docs/docs/reference/resources.md (another session's resources: single resources are reachable through `ctx.resources.at({ session })` as an async handle, read with `readState()`; `defineResource` takes `wakeEntry`)

- df943f1: The DevTool header shows how much space the store takes ("DB 42.3 MB"), with the store kind and what was measured in its tooltip (FIX-2975).

  - **`StoreRegistry.storageSize()`**, optional: a store answers its own size as `{ kind, bytes, location? }` (`StorageSize`, from `@flow-state-dev/engine/host`). An adapter that leaves it out keeps compiling, and the readout stays hidden for it.
  - **SQLite** counts the database file plus its `-wal` and `-shm` files; `location` is the file's path. A `:memory:` database offers no reading.
  - **Filesystem** (`filesystemStores` / `createFilesystemStores`) counts every file under `rootDir`, attachments under `<rootDir>/blobs` included; `location` is the folder.
  - **Postgres** sums `pg_total_relation_size` (table, indexes and TOAST) over the store's own tables only, never other tables in the same database; `location` is the database name, never the connection string.
  - **In memory**: no reading, and the DevTool shows nothing rather than a number.
  - **`GET /api/flows/debug/storage`** answers `200 { storage }` (`null` when the store can't measure itself). It sits behind the same debug gate as the other debug routes (`debugEndpointsEnabled` / `FSDEV_DEBUG_ENDPOINTS=1`, loopback or allow-listed origin) and the host's authentication. `client.debug.storage()` reads it (`DebugStorageResponse`).
  - The DevTool reads it on open, when its tab regains focus, and once a minute.

  Docs: apps/docs/docs/reference/stores.md (the optional `storageSize()` on a registry, what each built-in store counts), apps/docs/docs/reference/http-api.md (the `/api/flows/debug/storage` row under the debug routes), apps/docs/docs/reference/client.md (`client.debug.storage()`), apps/docs/docs/build/embed-the-devtool.md (the header's store-size readout and when it is hidden).

- a79076d: `encodeStreamEvent` is removed from `@flow-state-dev/engine/internal` (FIX-3099). Only the engine's own tests read it there; the subpath is not public API. The engine still encodes every SSE event itself; no replacement.
- b0b9aa1: A suspension stored without `allow` is refused, not read as `["approve", "reject"]` (FIX-3099). The resume and answer routes answer 409 for such a record, and its expiry is not continued. A store adapter or fixture that writes `SuspensionRecord`s must now pass `allow`, e.g. `allow: ["approve", "reject"]`; the store conformance suites' fixtures do.
- a526595: Removes unused public API (FIX-3099).

  - **`ResponseEmitter.emitItemOneShot` is removed** from `@flow-state-dev/engine/host`. Its only caller was already gone. Emit with `emitItemAdded` and `emitItemDone` (FIX-3099).

- 572d549: Hooks: define a point, declare it in any block, fill it from the block's config (FIX-3133).

  - **`defineHook({ name, inputSchema })`** makes a point. Exported from `@flow-state-dev/core` and the new `@flow-state-dev/core/hooks` subpath.
  - **A sequencer declares a point with `.hook(h, options?)`.** The step raises the point with the running value and passes the value on; each fill runs as a tap (its output is dropped).
  - **A handler declares points with `declares: [h | { hook: h, ...options }]`** and raises one mid-execute with `await ctx.hook(h, value)`. Raising a point the handler does not declare throws.
  - **Any block fills the points it declares with `hooks: { [name]: [block, ...] }`**, an ordered list. A fill for a point the block does not declare, and two different hooks with one name, are refused as the flow is built.
  - **The declaration decides how a point runs, never a fill.** By default each fill is waited for in order and a failure fails the step, as `.tap()` does. `alongside: true` runs the fills as side-chain work that drains before the request ends. `rescue: "report"` logs a failed fill as one `warn` on the request's logger (naming the point and the fill) and runs the next; `rescue: [handlers]` uses `.rescue()`'s handlers.
  - The raised value is checked against the hook's `inputSchema`.
  - **`BlockContext` has a new required member, `hook`.** A block's context gets it from the runtime; a hand-written mock context typed as `BlockContext` needs one (for example `hook: async () => undefined`) to typecheck.

  ```ts
  const reviewed = defineHook({ name: "reviewed", inputSchema: reviewSchema });
  sequencer({ name: "review", hooks: { reviewed: [notify] } })
    .step(judge)
    .hook(reviewed);
  handler({
    name: "settle",
    declares: [reviewed],
    execute: async (r, ctx) => {
      await ctx.hook(reviewed, r);
    },
  });
  ```

  Docs: at release, packages/core/README.md is to name `defineHook`, `.hook()`, `declares`, `ctx.hook()`, the `hooks` config and the `@flow-state-dev/core/hooks` subpath (not edited in this PR; `/release-docs` writes it). The epic's story lands with the rest of FIX-3133 (a _Hooks_ concept page after _Composition_ and a reference page after _Flows_; the sequencer methods and blocks reference pages gain `.hook()`, `declares`, `ctx.hook()` and `hooks`).

- 896bb14: A scope decides who shares a resource; the owner decides who may look; name a session to reach its resources (FIX-2942).

  - **`ctx.resources.at({ session }).<name>`.** A block reads, lists and writes another session's session-scoped collections, with its own flow's definition at that session's address: `ctx.resources.at({ session: launchChatId }).notes.list()`. Every verb acts on that one session's entries. Writes are versioned like a local write; two sessions writing one entry conflict the way two local writers do, with no cross-session lock.
  - **Only the owner's sessions.** The session is reached only when the HTTP routes would admit the run's principal to it. A session of another user, org or tenant, one with no org, one an own-resolver flow refuses, and an id no one holds all answer every verb the same way: rejected with `SessionNotFoundError`. The owner is the only boundary: a run in a session a host opened, or a schedule's fire, reaches what its owner reaches, and schedules that run as the gateway share one owner. A turn a webhook delivery started, and the runs it fires, reach no session but their own (`UntrustedReachError`).
  - **The session written hears it.** A write publishes on that session's change-bus topics, as its own write would, never on the caller's. It starts a turn there only when the collection declares `wakeEntry: "<internal entry>"`: the write owes a wake on that session and entry before it is written, and writes under one resolver that land before it runs fold into one turn. That entry reads what changed and settles its wake like any wake entry. If the wake can't be owed, nothing is written and the write rejects; a write that fails after its wake was owed leaves one turn that finds nothing new. A turn that runs before the writing request's lease is up and finds nothing new holds its wake to the lease, so expect one more, empty turn then. A write into a session whose flow doesn't declare the entry is refused, naming the entry. The session's `reactTo` blocks don't run inside the writer's turn.
  - **Webhook turns are fenced.** A turn a webhook delivery started, or a run it fired, can name no session but its own: every verb is refused with `UntrustedReachError`. Both errors are exported from `@flow-state-dev/engine`, so a block can catch them by type.
  - **Single resources and projected collections** can't be reached this way yet; naming one throws, and with declared resources it doesn't compile: `at()` is typed to the session-scoped collections (a collection ref now carries its declared scope, `ResourceCollectionRef<State, "session">`).
  - **Flow construction checks.** `at` is a reserved resource accessor, and two session collections whose patterns overlap can't name different `wakeEntry`s.
  - **Use `ctx.sessions`** for what isn't a resource: another session's flow, readable state, history and turns.
  - **Wakes are kept per resolver.** A wake's key is now (tenant, session, entry, `resolvedBy`), with no resolver a key value of its own: `WakeKey` carries an optional `resolvedBy`, and `get`, `move` and `clear` act on that one wake. A woken run carries its wake's `resolvedBy` for the whole turn and reaches the own-resolver sessions that resolver admits; it reads and settles only its own resolver's wake. The cost: a burst of writes from principals of different resolvers starts one turn per resolver, not one in total. A burst under one resolver is still one turn. A `WakeStore` adapter outside this repo must key its wakes the same way.
  - **Schema migration for `wakes`.** SQLite and Postgres re-key `wakes` on start, adding `resolved_by` (`''` for none) to the primary key; SQLite rebuilds the table in one transaction. A wake stored before names no resolver, keeps coalescing with the other such wakes, and reaches no own-resolver session.
  - **Sessions record a per-birth `incarnationToken`.** It tells a session id deleted and taken again apart from the session it replaced, even within one millisecond. Every session store's `set` writes it once and keeps it (the memory and filesystem stores through `withWriteOnceSessionFields`, the SQL stores inside the write statement, through `writeOnceJsonKeys`). A store adapter outside this repo must do the same. A session from before the field has none and is compared by its birth time and lineage.

  - **The two errors, for `packages/engine/README.md`.** `SessionNotFoundError`: a named session this run may not reach, or that no one holds, with one message for both. `UntrustedReachError`: a turn a webhook delivery started named a session other than its own.

  Docs: packages/engine/README.md (`SessionNotFoundError`, `UntrustedReachError`), apps/docs resource guides (a "Reaching another session's resources" section beside `ctx.sessions`, with `wakeEntry` and the webhook fence), and the store adapters' schema notes for the `wakes` key, which now includes `resolved_by`.

- 409cd9f: One definition per name, in every scope (FIX-2943). A server now refuses to start when two flows declare one session-scoped resource name with incompatible shapes, and the error names both flows and the name; rename one, or reconcile the shapes. At user and org scope, a collection pattern now meets a resource or collection whose key it can reach (`files/*` meets `files/a`), so an incompatible pair there is refused too. Two flows may now declare one index name at two versions when the collections are isolated to their flows.

  A server also refuses to start when two flows declare one shared user- or org-scoped resource (the same `ref`, or the same collection `pattern`) with different client settings (`client`, owner rules, `secret`), `runBy` or `canWrite`. The error's reason is `client-config-mismatch` and it names both flows. Before, the app started and every read or write of that resource by its address answered 409. `canWrite` and `client.data` are compared by identity, so declare the resource once and share the one definition between the flows, or set `flowIsolation: true` on one of them.

  Docs: docs/architecture/state-and-scopes.md (cross-flow schema registry)

- ad800d9: Reaching another session is decided by its owner alone (FIX-2942). A run reaches the sessions its owner (user, organization and tenant) holds, whoever opened the session it runs in and whatever started it: a worker session a host opened for a user reaches that user's other sessions, and schedules that run as the scheduler's gateway share one owner and reach each other's sessions. A schedule naming a person runs as that person. A turn a webhook delivery started, and the runs it fires, still reach no session but their own (`UntrustedReachError`).

  Breaking: `PrincipalKind` is no longer exported from `@flow-state-dev/engine/host`, and `Principal`, `SessionRecord`, `RequestRecord`, the runner's envelope and `runAction`'s options carry no `kind` / `principalKind`. Drop it where you set it. A stored record that still has `principalKind` is read as before; the field is ignored. A session store no longer keeps `principalKind` write-once; `incarnationToken` is the one write-once field.

  Docs: the authentication reference (the owner as the only boundary, and untrusted input fenced at its own door), and the resources guide on reaching another session.

- 16e6852: One read of a collection across every session its owner has, in one query a page, heard on one change topic (FIX-2945).

  - **`ctx.resources.acrossSessions().<name>.list({ after, where })`.** A block, a user-scope view's included, reads one session-scoped collection across all of the run's owner's sessions: `const page = await ctx.resources.acrossSessions().notes.list()`. Each entry in `page.entries` is `{ session, key, value }`: the session it belongs to (as `ctx.resources.at({ session })` takes it), its storage path there, and its state. Read-only.
  - **Paging.** A page holds up to 50 entries. Pass `page.next` as `after` for the next one, and stop only when `next` is absent: a page can be short, even empty, while `next` is set. Treat `next` as a token to hand back; it marks the last row read, which can be in a session the read left out. An `after` that isn't a cursor is refused with `AcrossSessionsCursorError`, which a view call answers as `400 invalid_cursor`: start the listing again.
  - **Filters.** `where: { key }` reads the entry at that path in each session; `where: { index, value }` reads a collection's declared index. A field with no declared index is refused, naming it: declare the index in the collection's `indexes` to filter on it. A session's declared indexes are now built at its first write that carries them; in a session written before this release, a filtered read checks every entry, so it stays correct, and keeps paying for that scan until the session is written to or looked up by index in it.
  - **Only the owner's sessions.** A session is answered only when `ctx.resources.at` would reach it: the same user, organization and tenant, and the same admission (an own-resolver flow's sessions, a machine's run). Any other session is left out as though it held nothing. A turn a webhook delivery started is refused with `UntrustedReachError`. A collection whose entries are lineage-shared can't be read this way.
  - **Notices.** In a view, the read is heard on one change topic per collection pattern and owner. Every write to any session's resources at a key the pattern covers wakes it, whatever the writing flow declares, so the view wakes for an entry filed in a session made after it ran. A deleted session's entries leave the view too. A client sees it as the user topic narrowed to `/sessions/<view flow>/<collection pattern>`; the same user in another organization never hears it, a write in a session the read would leave out (a flow whose own sign-in didn't sign the caller in for this view, or a pin they fail) wakes nothing, and a notice on it names no session id, no entry key and no request.
  - **Reserved accessor.** `acrossSessions`, like `at`, is a reserved resource accessor: a flow that declares a resource under that key is refused at definition. The registry `ctx.resources.at({ session })` returns has no `acrossSessions`.
  - **For store and bus adapters.** `ResourceStateStore` gains an optional `listAcrossSessions(query)`, one page joined to the session store on the full owner; without it the read is refused. `createInMemoryResourceStateStore` and `createFilesystemResourceStateStore` take `{ sessions }` for it (the registry factories pass it). A change-bus topic's `scope` can now be `"owner"`, the bus's own scope for these change topics; an adapter that treats the scope as an opaque string needs nothing.
  - **Schema.** SQLite adds `idx_sessions_owner`; Postgres adds `idx_sessions_owner` and `idx_sessions_tenant_owner`, built concurrently on start.

  - **The error, for `packages/engine/README.md`.** `AcrossSessionsCursorError`: an `after` that isn't a cursor this read hands back.

  Docs: packages/engine/README.md (`AcrossSessionsCursorError`), apps/docs resource guides (a "Looking across sessions" section beside the one on reaching another session's resources: the call, paging with `next` and restarting on `invalid_cursor`, the two filters, the reserved accessor, and that a view using it hears sessions made later).

- 6968618: A worker session is born with the names a reader calls it by (FIX-2881).

  - **A create check can fill in fields.** `session.createCheck` may answer `{ ok: true, state }`: the fields it derived from what it read, written over the session's initial state as it is created, on every path that creates a session. A check that returns them should refuse a create that seeds them.
  - **Worker sessions carry `workerName` and `taskTitle`.** The workforce installation's create check writes the worker's display name (a hired worker's roster name, or a standard worker's file `name:`) into readonly `workerName`. A task's session also carries `taskTitle`, the task's title (else its goal), written when the board hands the task over. A create that sets either is refused.
  - **The session label uses them**, so the developer tool's flow tree shows "Tess · Audit licenses" for a hired worker's task session instead of its ids. A session created before this falls back as before.

  Docs: none beyond the API reference for `session.createCheck` (its result may carry `state`).

- 6a33d3f: Following a session no longer holds a connection per session (FIX-3078). A notice on the client's one push socket wakes a short read of what changed, so a page that follows any number of sessions holds the socket and nothing else. Before, each followed session held its own stream, and a browser's six connections per host ran out at six sessions: later feeds and every other read on the page waited.

  - **Breaking: the session stream is gone.** `GET /api/flows/sessions/:sessionId/stream` and `client.sessions.stream` are removed, with the `SessionStreamEvent` types (`SessionItemEvent`, `SessionRunsChangedEvent`, `SessionPingEvent`, `SessionEventBase`) from `contracts` and `core`, and `SessionStreamOptions`, `SessionSSECallbacks` and `SessionStreamHandle` from `client`. The engine's `createSessionStreamConformanceTests` and `sessionStreamReads` (`@flow-state-dev/engine/testing`) are now `createSessionChangesConformanceTests` and `sessionChangesReads`.
  - **New: the changes read.** `GET /api/flows/sessions/:sessionId/changes`, called as `client.sessions.changes(sessionId, { since, sessionCreatedAt, itemTypes, openRuns, cursor, signal })`, answers `SessionChanges`: the finished items kept since `since`, the session's unfinished runs, the server time to hand back as the next `since`, and a `cursor` when the open runs are more than a page (`SESSION_RUNS_PAGE`, 50). It resumes by time, with a few seconds of overlap, so a caller dedupes by request id and item id. `sessionFeed`, `useSessionFeed` and `useSession(id, { live: true })` make these reads for you.
  - **New: push coverage.** `client.subscribe` and `client.live` take `onCoverage`, called with a `PushCoverage`: `covered`, `lost` (push covered the topics and stopped), or `unavailable` (this host has no push, as on Next and Vercel).
  - **Feeds of one session share one follow.** On one client object, every `sessionFeed` and `useSessionFeed` of a session shares one follow, whatever its `itemTypes`; each still reads its own history. Both now have `retry()`, for a feed that gave up (`stopped`, or `lapsed` for long): it starts the follow over, and the history of every feed that shares it.
  - **`reconnecting` means more.** A feed says `reconnecting` while push has stopped covering its session and its timer reads still land, so what it shows is at most a few seconds behind. Before, it said `reconnecting` only while its stream reconnected. On a host without push, a feed is `live` once its first read lands.
  - Shift Manager follows its sessions the same way: one connection per tab, however many sessions are open.

  Docs: packages/contracts/README.md (`SessionChanges`, `SESSION_RUNS_PAGE`, as `core` re-exports them). apps/docs/docs pages that describe the session stream or `client.sessions.stream` (what the browser sees on the wire, the client reference's sessions section, live updates) become the changes read and the push socket. packages/client/README.md (`sessions.stream` → `sessions.changes`, `onCoverage`, `retry()`) and packages/react/README.md (`useSessionFeed` sharing and `retry`).

- 096f58d: `sleep` is no longer exported from `@flow-state-dev/workspace`; import it from `@flow-state-dev/core/helpers`, which takes the same `(ms, signal)` and also an option to reject on abort (FIX-3099).

  `abortableSleep` is no longer exported from `@flow-state-dev/engine/host`; use `sleep` from `@flow-state-dev/core/helpers`, which resolves on abort the same way (FIX-3099).

  Docs: packages/core/README.md (name `SuspensionRejectedError` beside `ctx.suspend`: a reject, an expired gate or a cancel throws it, and `ctx.suspendForUser` catches it for you).

### Patch Changes

- bc19c3d: A session whose worker was fired no longer starts a new request every 30 seconds forever. A refused session is terminal and is never retried (FIX-2849).

  - **engine:** a request whose `request.onStarted` throws now ends the way a request whose action throws does. It is recorded `failed`, with the error, and `request.onErrored` and `request.onFinished` run. `runAction` still rejects with the error. Before, it stayed `in_progress` until the stale sweep marked it interrupted. A resumed request is still left for the stale sweep to retry, unless the start was refused for good. A stop accepted while `onStarted` ran ends the request `aborted`, as the caller was told. A refusal for good is an error whose `code`, or its `cause`'s, is `worker-turn-refused`. A wake whose run is refused that way is cleared instead of fired again, once it is past its fence (`landBy`). Inside the fence it fires once more, so a debt that lands late keeps a wake. A debt owed after the fire also keeps its wake. Any other failure is still retried.
  - **workforce:** when a turn is refused, the session first settles every notice its board still owes it as undeliverable. This happens whether its worker was fired ("its worker was fired") or can no longer run there (for example, it was moved to another flow). The record is the same one a conversation that is gone gets, A task that failed for good is reported to the Error Reporter once, under the board it is on, before its notice is settled. A report the intake doesn't take leaves the notice owed. Every other debt is paid by the board's own repair, as its pass would: a cancel owed, a cascade, a resume owed (the resumed turn is then refused for good and ends `failed`), and reports an older version stored. So are the messages the session sent or owes an answer to. The session then lets its own `dispatch` wake go. A claimed task's lease end keeps no wake: its ending owes a wake of its own. Before, those notices stayed owed. This also covers a task that ends after the refusal started. If the notices can't all be settled, the turn fails with an ordinary error instead, and the wake stays, so the next turn tries again. `WorkerTurnRefusedError` gains `fired`.
  - **orchestration:** `undeliverableRecord` is exported from `@flow-state-dev/orchestration/internal`. `payBoardDebts` takes `leases: false`, which leaves a claimed row's lease end out of the next due time it answers.

  A store already stuck in the loop needs no migration. The next time the wake fires, the refused turn settles what it is owed and the wake is cleared.

  Docs: none for users; the behaviour change is in the fired-worker note on the Workforce page, which already says a new turn on a fired worker's session is refused.

- a773670: A coding run's review shows the screens it changed, before and after (FIX-3045).

  - **`commandCheck(mode, { screenshots })`** runs the project's screenshot command once the checks pass, at the run's head in its checkout and at its base in a copy, and keeps the PNGs it wrote in the user's files. Each command names `{ command, paths }`, and runs only when a file the run changed matches one of its `paths` globs. The command is told where to write in `FSD_SCREENSHOTS_DIR`, and screens are matched by file name. A screen is `changed`, `unchanged`, `added` or `removed`, with changed screens first and at most 12 kept; the rest are counted. A command that fails, times out or writes nothing gives the reason as `problem`, and never changes the verdict. `screenshots.timeoutMs` is added to the check's time.
  - **The review carries them.** `ModeDoneVerdict.screenshots` is kept on the run's decision and put on the review as references, and `reviewDetail(...)` reads them as `screenshots: { screens, leftOut, problem } | null`. A review kept before this release reads as `null`.
  - **The coder kit's `screenshots` option** (`{ commands?, timeoutMs?, env? }`, default time 10 minutes): the commands to run, or, on a project host, the project's own (`projectScreenshots()`). The time is reserved in the drain budget only on a host that names it.
  - **A project names its screenshot commands.** A project gets `screenshots: [{ command, paths }]` (default none), set when it is created or with the new `setScreenshots` action, refused `invalid-screenshot` when a command is empty or one a shell would read as more than one program, or names no paths.
  - **`keepBytesForUser(ctx, files)`** (core, `@flow-state-dev/core/internal`) keeps bytes a block made in the user's files, all or nothing, and returns their references. The engine refuses a file over the attachment size limit before it keeps any.

  Only the user who started the run can load its images. On an organization board, everyone else sees "Couldn't load".

  Docs: packages/harness-manager/README.md (the `screenshots` option on `commandCheck`), packages/workforce/README.md (`projectScreenshots()`, a project's screenshot commands for `commandCheck`), apps/docs/docs/reference/kits.md (the coder kit's `screenshots` option), apps/docs/docs/reference/workforce.md (a project's `screenshots` setting)

- 1bf85a9: `openInventory` writes through a session of its own per writer flow, org and user, so two apps can open their inventories on one store (FIX-3141).

  - **The default writer session is `fsd-internal.inventory-binder-<digest>`**, where the digest is 32 hex characters made from the writer flow's kind, the org and the user. It was `inventory-binder` for every caller, and a session belongs to one user, one org and one flow, so the second app to open on a shared store was refused with `Session inventory-binder belongs to another user`. A `workerWriter.sessionId` you pass is used as given.
  - **Session ids starting `fsd-internal.` are reserved to the server (engine).** The default writer session's id can be computed by anyone who knows the flow, org and user, so a client that created the session first would have kept the owner's boot from writing its roster. It is now an internal session: `POST /:flowKind/sessions` and an action send naming an id under `fsd-internal.` answer `400 reserved-session-id` on every flow, whether or not the session exists, and a transport dispatch naming one is refused unless its source is `internal`. An in-process `runAction` door is unaffected, and the session's owner still lists and reads it. A `workerWriter.sessionId` of your own is not reserved.
  - **Breaking: `INVENTORY_WORKER_WRITER_SESSION` is removed.** Nothing replaces it on the package root. To know the session id, pass your own `workerWriter.sessionId`.
  - On a store an earlier version opened, the first boot creates the new session and writes the same rows. The old `inventory-binder` session stays in the store, unused.

  Docs: the workforce reference's inventory section names the writer session.

- 0514f84: A request stream resumed with a cursor no longer sends the content of a client-hidden item whose `item.added` came before the cursor, and `GET /sessions/:id/requests?include_items=true` lists only client-visible items unless trace observability is on (outside production, or with `FSDEV_TRACE_OBSERVABILITY=true`) (FIX-2912).
- e8c6a5c: _Code with_: a user picks the coder and model for their conversation's coding work, and every coding task filed from it runs on that pick (FIX-2879).

  - **`codeWith`, the harness kit's session field.** The harness kit fills workforce's `sessionFields` slot with `codeWith: { harness, model?, plan? }`, written by each of the user's turns (`written: "turn"`): send it as `client.send(sessionId, text, { fields: { codeWith: { harness: "codex", model: "gpt-6-luna" } } })`, or write it with `setSessionFields`. It stays on the conversation, so a reload, and a turn no user started, read it. The kit exports `CODE_WITH_FIELD`, `codeWithSchema` and the `CodeWith` type from `@flow-state-dev/harness-manager/kit`. `plan` is stored but not read yet.
  - **Checked where it is written.** A harness the app didn't fill, a model its harness doesn't list (a variant's params included), or a `plan` that isn't a boolean refuses the whole request: neither the pick nor the message is stored. A harness's own `defaultModel` is taken without asking its list.
  - **The run settings a coding task carries** now come from the pick. Filed from the user's conversation, a task carries its `codeWith`; filed from a task's or a delegate's session, it carries the current `codeWith` of the conversation that session's work traces to, not a copy taken when the session opened. With no pick, the server's default applies as before. A filing whose conversation can no longer be found (deleted, or made again under its id) is refused with `no_root`, and nothing is filed. Inside a coding run, a task still carries that run's settings. Below one (a task a coding run filed, directly or through tasks and plan steps that code nothing), it carries that run's settings too, `plan` included, whatever the conversation's pick: the run writes them on its session in the session field `codingRun`, which no request can set, and each task filed below it carries them. A filing below a run whose conversation can no longer be found is still refused with `no_root`. A filing from a workstream lead's or project coordinator's session still takes the default.
  - **The harnesses flow's `models` view** answers one harness's model list and its own default model, for a picker: `client.view(harnessModelsViewRef(), { harness })` from `@flow-state-dev/harness-manager/browser`, `refresh: true` to read the list again. A harness whose list failed offers only its default. A harness the app didn't fill is refused.
  - **The coordinator's context names the pick.** Under the readiness rows, the conversation's pick replaces the default coder's line, by the harness's label: coding work runs there, and a coder the user names in words is picked in _Code with_.
  - **An action's input is parsed asynchronously** (engine), so a schema with an async check refuses the input before the user's line is stored.
  - **`ctx.requestRuntime.startedAtMs`** (core): when the running request started, the same on each attempt and resume.

  Docs: harness-manager README and its docs page (_Choosing the harness_: a user's pick reaches the task through `codeWith`; _Which harnesses can run here_: the `models` view), the workforce overview's _Serving it to your users_ (`codeWith` as an example of a turn field)

- 73aa85a: A screen can keep a whole user or org collection current without re-reading every entry, and can read one newest-first, one page at a time (FIX-2845). Shift Manager's message log shows the newest messages first and loads older ones as you scroll.

  Docs: apps/docs/docs/shift-manager/overview.md (the message log), apps/docs/docs/resources/client-access.md (`useResource` on a user or org collection: `all` and `newest`).

- f442cb5: The constant-time compare behind secret and signature checks no longer reveals the expected value's length (FIX-3099). The bearer-secret resolver, the HMAC and webhook signature verifiers, and push-ticket verification compared the caller's value padded to the longer of the two inputs, so sending ever-longer values changed the work done. The compare now always runs over the expected value's length. Which values match is unchanged.
- c9e90c3: A dynamic schedule's fire is never run again, because its handler isn't stored (FIX-2895). Retry, continue and resume refuse it with `404`, like any request they won't re-enter, and a session's request list marks it `retryable: false`; a retry used to answer `202` and then crash a Node host, and `/continue` answered `409`. A dynamic fire also can't stop or wait: `ctx.suspend()` and its user stops fail the fire before anything is held, and waits answer `wait_unavailable`. Before, such a fire parked and an answer was accepted, but it never ran again. Declare a schedule under `schedules.static` when its fires stop or wait.

  Docs: apps/docs/docs/reference/http-api.md and apps/docs/docs/reference/durable-execution.md (the dynamic scheduled dispatch refusal is `404`, and applies to retry and resume too), and the scheduled actions page (a dynamic schedule's fires can't stop or wait)

- 73b98c3: Stored dispatch stamps, write sessions and request records are read only in their current shape (FIX-3099).

  - **A dispatch stamp in an earlier shape is refused.** One that stores its entry as `target`, or names its sender with no `lineageId`, can't be read. A queued or in-flight delivery carrying one is dropped and reconciled, never run (`unreadable_dispatch_stamp`), and a `{ from: true }` reply from it is refused as `no-sender`. A parent waiting on such a request is not resumed by its end and waits until its deadline.
  - **A default write session that names no admitting instance is refused.** Its write fails as `not_writable` and its records have no governing flow; the next write from the resource route makes a session in the current shape.
  - **Retention keeps a request record stored with no `finalizedAtMs`.** It is read like `null`, a run that never said it finished, and is never evicted: such a record from an earlier release is abandoned, not migrated.
  - **`RequestSpendSeam` (`@flow-state-dev/core/internal`) requires `pending()` and `total()`.** A custom spend seam must implement both.

- c67075e: FIX-3103: a stored session, user or org state field whose value fails its schema is now abandoned when read. It reads as the field's static default, or as no value when the field has none, instead of reaching the flow as stored. Before 1.0 an old stored shape is not migrated or tolerated, and the next full-record write drops it. Only the failing value is replaced: inside a declared object, just the failing child, so its siblings and keys the flow does not declare are kept, and inside a declared array, just the failing elements, so a stored list is never read as unset, unless what is left breaks the array's own rules, when the whole list is replaced. A refined or strict object that fails is replaced whole. A field whose schema declares a default factory or a `z.lazy` is still read as stored.
- 61dc2da: A task filed on another session's board through `ctx.resources.at({ session })` (FIX-2946) is now heard by that board's open views: its insert notice goes out on the named session's topic, as a row filed by that session's own run does. Before, it published nothing, and a view of that board saw the row only on its next read.

  Docs: none; this is how a view of a board already behaves.

- 2f1597b: A run carries one principal, set at the door (FIX-2942). `host.resolvePrincipal` now returns a `Principal` (exported from `@flow-state-dev/engine/host`): the user and organization as before, plus `resolvedBy`, the identity of the resolver that answered with the settings the host applied. Dispatch, sub-flows, owner runs, wakes, schedules and webhooks carry it unchanged. A schedule that names a real person runs as that person. A retried request runs under the original's `resolvedBy`.

  The owner check that request-control routes, request listings and a view's session reads apply is now exact on user, organization and tenant. A request record from before organizations has no organization to compare, and none is read for it from its session, so it is no one's: its owner gets `409 migration-required` and anyone else the unknown-id answer.

  Docs: the authentication reference (the principal's `resolvedBy` and the one owner comparison).

- a29aa99: A lost schedule index heals itself, and GitHub polling says why it stops (FIX-2920).

  - **Kits get a start-up hook.** A kit's `install` may return `onStarted(host)`. It runs once per process, once the app serves (its router is built, or a job-queue worker starts processing), and never on `getRuntime()` alone. `host.userCells()` lists every user cell in the store and `host.readUserResources(cell, prefix)` reads one.
  - **`ScheduleIndex.ensure(entry)` is required.** It inserts an entry only when the index holds none for its cell and key, so a row still there keeps its due fire. The SQLite, Postgres and Vercel indexes implement it, and the conformance suite checks it. A custom `ScheduleIndex` must add it. `reassertSchedules` puts every enabled schedule of one cell back into an index through it.
  - **The workforce kit heals its indexes.** Once the app serves, every user's enabled clock routines and poll schedules go back into `routines.index` and `routines.poll.index`. A deleted or reset index file no longer leaves routines that never fire.
  - **GitHub polling says why it stops.** `readOperatorGitHubToken` is `operatorGitHubToken` plus where the token came from (`GITHUB_TOKEN`, which wins, or `gh auth token`) and why `gh` gave none. `checkGitHubToken` makes one `GET /user` call and returns the login, or why GitHub refused. A failing poll logs its reason once, and logs again when it works.
  - **The local cron logs a lease renewal that throws**, instead of idling without a word.

  Docs: apps/docs/docs/reference/schedules.md (`ensure` on the `ScheduleIndex` contract, and `reassertSchedules`), packages/scheduled/README.md (the new export), apps/docs/docs/build/webhooks/github-reviews.md (`readOperatorGitHubToken` and `checkGitHubToken` beside `operatorGitHubToken`), apps/docs/docs/concepts/kits-and-slots.md (the `onStarted` hook)

- 9365f1e: A request record stored before organizations were required is refused at every entry point and never takes its session's organization (FIX-2942): its owner gets `409 migration-required` from the request routes (status, stream, abort, retry, continue, resume, answer) and from an action that reuses its request id, and a direct `host.dispatch` or `runAction` reusing that id throws `UnattributedOrgError`; anyone else gets the unknown-id answer, and the request listings leave the record out. In an app where nothing authenticates, every request route answers `409 migration-required` for such a record and the listings leave it out. Nothing is written to it. Reset such data; no migration is provided.

  Docs: the authentication reference (a request from before organizations is refused to its owner as `migration-required`, including when an action reuses its id).

- d714b9f: A coding task's review of work already on a pull request now ends when that pull request merges or closes (FIX-3008).

  - **Merged:** the review settles as accepted and the task completes. Nothing more is pushed or opened.
  - **Closed without merging:** the review is asked again without that pull request, offering every way to land the work.
  - **A follow-up task hears its session's pull requests.** Each run follows the session's open pull requests again for its own task, so a follow-up hears their reviews, CI and merge. A pull request whose close the session already heard isn't followed again.
  - **`suspendForUser({ closedBy })`.** A stop can name events that end it unanswered (`{ event, key }`). The task's hold carries them (`source.closedBy`), and a followed pull request's close (`closes` on the message) ends a stop that names the same; the call then returns `{ cancelled: true }` with the task still running.
  - **`PULL_REQUEST_EVENT` moved to `@flow-state-dev/core/harness`.** It is no longer exported from `@flow-state-dev/harness-manager` or its `./browser` entry; import it from `@flow-state-dev/core/harness`.

  Docs: packages/harness-manager/README.md (the review's pull-request behaviour), packages/core/README.md (`PULL_REQUEST_EVENT` on `./harness`, and `suspendForUser`'s `closedBy`).

- 7a6b090: Streamed `state_change` items for session, user and org state now carry only the fields the scope's `client.expose` lists, the same fields client data shows. A field kept out of `expose` no longer reaches the browser through the request stream, a replay of it, or a `?include=trace` stream. A change to an unexposed field still streams a `state_change` (so views know the scope changed) with no `path` or `delta`. A flow with no `expose` list streams no state values (FIX-2730).
- 60ea736: A tool retry under `tools.defaults.retry` now follows the same rules as a block's retry policy: a `FlowError` with `retryable: false` is not retried, the backoff is capped at 5 seconds unless `maxDelayMs` says otherwise, and an aborted request stops the retries. Block and action retries no longer retry a rejected or timed-out suspension (FIX-3099).
- e6236d8: Trace and other client-hidden items are served over HTTP only while trace observability is on (outside production, or with `FSDEV_TRACE_OBSERVABILITY=true`): with it off, `?include=trace` on a request's stream and on `/continue` is ignored and the caller gets the client view, and `item_types` on the session snapshot and session stream filters only among client-visible items. The server logs once when it ignores such a request (FIX-2911).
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
- Updated dependencies [b0b9aa1]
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
  - @flow-state-dev/contracts@0.6.0

## 0.6.0

### Minor Changes

- 04812f3: A server block can read the running user's pending asks across every session in one call, `sessions.userSuspensions({ flowKinds })`, and a view that reads it wakes only when a suspension changes (FIX-2770).

  - **engine (breaking for custom stores):** `SuspensionStore` has a new required method, `listPendingForUser(query)`: one query that joins each suspension to its request and applies the user, tenant, organization, flow, pending status, expiry and waits-on-a-person checks inside it, returning rows built with `projectUserSuspension`. A custom suspension store gets a type error until it implements it; run `createPendingUserSuspensionsConformanceTests` from `@flow-state-dev/engine/testing` against it. `createInMemorySuspensionStore({ requests })` and `createFilesystemSuspensionStore(rootDir, { requests })` take the request store they join to; built without it, the method throws a `FlowStateConfigError`. `createInMemoryStores` and `createFilesystemStores` pass it for you.
  - **core:** the request host's `sessions` gains `userSuspensions({ flowKinds, after? })`: the principal's pending suspensions on 0 to 50 named flow kinds (more throws `FlowStateConfigError`), oldest first, 200 a page, with `more` and a `next` cursor `{ createdAt, requestId, suspensionId }` to pass back as `after`. Each row carries the ids, flow, session, kind, card shape, title, message, allowed actions, schema, render and times, never the run's `stepInput`, `resumeData` or `data`. A user or session view may call it; an org view may not.
  - **contracts / client:** a new change kind, `"suspension"`, published on a user's topic when a suspension waiting on them is written or deleted (never for a wait gate or an outside event's stop). A client that switches over every `ChangeKind` gets a new case.
  - **core:** `suspensionShape`, `SuspensionShape` and `USER_SUSPENSION_REASONS` (every stored reason that waits on a person) are exported from `@flow-state-dev/core/types`, beside `isUserSuspension`, along with `projectUserSuspension` and the row and query types a store builds. `@flow-state-dev/react` still exports `suspensionShape`, `SuspensionShape`, `SchemaField` and `SuspensionValueKind`, the same functions and types it had.
  - **contracts:** the card shape and schema analysis (`suspensionShape`, `analyzeResumeSchema`) and `USER_SUSPENSION_REASONS` live on the `@flow-state-dev/contracts/types/suspension` subpath, which core and react re-export from.

  Docs: packages/core/README.md (request host section: `sessions.userSuspensions`), packages/engine/README.md (the store method an adapter implements), apps/docs/docs/api/client.md (the `suspension` notice kind)

- 61efa05: The app fires its own schedules (FIX-2752). One tick in the engine fires every schedule of every flow, static and dynamic, once per scheduled time. A long-lived server or `fsdev dev` needs no outside cron, several servers on one store tick from one process, and a serverless host adds one route. The five old ways to fire a schedule are removed, with no aliases.

  - **engine:** `createFlowState` takes `scheduler`. Omitted, a built-in local cron ticks each minute in a process that serves the app (`ready()`, `getRouter()`, `serve()`, `fsdev dev`) or works a job queue, never in `fsdev run`, `fsdev chat` or `fsdev block`, and only when a flow declares a static schedule or a schedule index. It ticks only while it holds a lease in `stores.leases`, so one process ticks across servers that share a SQLite or Postgres store; if that process dies, another takes over within three minutes. In production on in-memory or filesystem stores it warns at start: run one server, or use SQLite or Postgres. `scheduler: false` fires nothing; a `SchedulerAdapter` (from `@flow-state-dev/engine/host`, with `ScheduleTicker` and `ScheduleTickReport`) decides when the tick runs. After downtime each schedule fires once, late, for the latest time it missed; earlier missed times are dropped. On Vercel with the local default, startup warns to pass `vercelScheduler()`.
  - **vercel:** `vercelScheduler({ secret? })` is the scheduler for Vercel: pass it as `scheduler` and export its `route` as the `GET` of one route that one Vercel Cron entry calls (`CRON_SECRET` by default; an empty secret refuses every call). Each call fires every due schedule of every flow, each as its own request to the deployment the call reached, and answers 500 when a schedule index fails so the next beat retries. `createGetToPostCronShim` and `createScheduleTickHandler` are removed, with the `@flow-state-dev/vercel/schedules` entry: replace each per-schedule cron entry and route, and each per-flow tick route, with the one route. A once-a-minute beat needs Vercel Pro; a daily beat (Hobby) fires each schedule once a day, late.
  - **bullmq:** `registerStaticSchedules`, `createScheduleDispatchProcessor` and `createBullmqScheduleIndex` are removed, with the `@flow-state-dev/bullmq/schedules` entry. A BullMQ deployment wires nothing for schedules: the local cron runs in its job-queue processes too, elected by the shared store's lease. A static schedule's fire is enqueued like any action, with the queue's retries; a dynamic schedule's fire runs in the process that ticked, since its block can't ride a job, so it has no queue retries and a crash mid-run loses it. Dynamic schedules use the SQLite or Postgres schedule index. The pending rename of `createScheduleDispatchWorker` to `createScheduleDispatchProcessor` in this release ends in this removal.
  - **node:** `serveScheduleTicks` is removed. `serve()` no longer ticks schedule indexes itself; the app's local cron fires static and dynamic schedules alike.
  - **scheduled:** `runScheduleTick`, `startScheduleTick` and `scheduleDispatchRequest` are removed from `@flow-state-dev/scheduled/collection` (the tick is the engine's), and `formatScheduleId` from the package root (it is core's). The pending note that added the first three in this release is superseded by this removal.
  - **core:** `formatScheduleId(orgId, userId, key)` is exported from `@flow-state-dev/core`. `ScheduleDueEntry` names `cron` and `timezone`, so a custom schedule index returns the cron and zone each row already carries.

  Docs: apps/docs/docs/server/scheduled.md (rewritten: the app fires its own schedules; the local cron, the lease, and what one server on in-memory or filesystem stores means; after downtime, once late for the latest missed time; the Vercel route; `scheduler: false`), apps/docs/docs/server/schedule-index.md (drop the "bring a cron" section; the tick claims the index), apps/docs/guides/scheduled-vercel-cron.md (the one-route walkthrough with `vercelScheduler()`, one cron entry, the Pro and Hobby beats), apps/docs/guides/scheduled-dynamic.md (no tick handler; the app's tick claims the index), apps/docs/guides/background-jobs-bullmq.md (drop the schedule wiring), apps/docs/guides/keeping-a-flow-running.md (drop the outside-cron mention), packages/vercel/README.md (`vercelScheduler` replaces the `./schedules` helpers), packages/bullmq/README.md (drop the `./schedules` section and `createBullmqScheduleIndex`), packages/scheduled/README.md (the tick is the engine's; no `runScheduleTick` or `startScheduleTick`), packages/node/README.md (`serve()` no longer ticks indexes itself), packages/engine/README.md (the `scheduler` option, `SchedulerAdapter`, `ScheduleTicker`), packages/core/README.md (`formatScheduleId`; `ScheduleDueEntry`'s `cron` and `timezone`).

- ec99b11: A file attached to a message is uploaded once and travels by reference. Its bytes stay out of session reads and survive a restart wherever the sessions do (FIX-824).

  - **engine:** `POST /api/flows/blobs` takes one file as the raw request body. `POST /api/flows/<flow>/blobs` does the same under that flow's own sign-in: use it when a flow sets `authentication.resolvePrincipal`, so the file is held for the user its sends resolve. The `content-type` header is the file's type, and the `filename` query parameter is its name. It answers 201 `{ attachment }`, a `FileContent` whose `data` is a reference (`fsd-blob:<id>`), not the bytes. It refuses an unsupported type (415 `attachment_type_refused`), a file over the limit (413 `attachment_too_large`), an empty body (400 `attachment_empty`) and an app with nowhere to keep files (501 `attachments_not_configured`).
  - **engine:** an action request takes `attachments: FileContent[]` beside `input`. Each listed file moves from its uploader to the session the message is sent into. A file that is not the caller's or is gone answers 404 `attachment_not_found`, a file another session already holds answers 409 `attachment_already_sent`, and attachments with no session id answer 400 `attachments_need_session`. A refused send hands its files back to their uploader, except a file another send into the same session still relies on or was admitted with.
  - **engine:** `GET /api/flows/blobs/:blobId` returns the file's bytes to a caller who can read the session that holds it. Anyone else, and a file no session holds yet, gets 404 `attachment_not_found`. Deleting a session deletes its files. A file no message claims is deleted after 24 hours.
  - **engine:** files are kept where the sessions are. When the active profile's stores persist (SQLite, Postgres), files go to `.fsdev/blobs/<profile>` under the working directory. `filesystemStores({ rootDir })` keeps them under `<rootDir>/blobs`. Memory stores keep them in memory. A profile's `blobs` slot overrides this; `localBlobStores({ rootDir })` is a store adapter that keeps files on local disk. A database backup does not include the file bytes, so back up the blob folder too.
  - **vercel:** a function's disk does not last between requests, so an upload to a blob store that keeps files on the local disk is refused with 501 `attachments_unavailable`. Configure a hosted `blobs` slot to accept attachments there.
  - **client:** `client.upload({ data, mediaType?, filename? })` uploads one file and resolves to its `FileContent` reference. `client.flow(address).upload(...)` uploads through that flow's route. Send that reference, not the bytes.
  - **contracts / core:** a new `./attachments` subpath (`@flow-state-dev/core/attachments`) carries `ATTACHMENT_LIMITS` (10 images and 5 documents per message, 20 MB per file), the accepted types (PNG, JPEG, WebP, GIF, PDF), and `toBlobRef` / `parseBlobRef` / `isBlobId` for the reference form.

  Docs: packages/engine/README.md (the upload and read routes, `attachments` beside `input` and its refusals, where files are kept by default, the `blobs` slot and `localBlobStores` with `LocalBlobStoreOptions`, the backup note), packages/client/README.md (`client.upload` and `client.flow(address).upload`), packages/vercel/README.md (the 501 for a local blob store), packages/core/README.md (the `./attachments` subpath and its limits), packages/contracts/README.md (the limits set), apps/docs/docs/persistence/overview.md (a new section "Attachments: where the bytes live": the default, the durability rule, a serverless deploy needs a hosted adapter, a database backup misses the bytes on disk; drop the line that calls `blobs` forward-compatible), apps/docs/docs/configuration/runtime.md (the `blobs` slot row and the "forward-compatible" paragraph: `blobs` now resolves a blob store)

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

- 8e111c9: A message's files reach the model, and the conversation shows them on the person's line (FIX-2517).

  - **client:** `flow(address).send(action, input, { sessionId, attachments })` sends the message's files beside the input. Each is the `FileContent` that `upload` returned, in the order attached. The flow's input schema never sees them.
  - **react:** `useSession().sendAction(action, input, { userMessage, attachments })` sends them the same way. The line the view shows at once holds the files after the text, as the server's copy will.
  - **engine:** an action with `userMessage` takes files. The user line it writes holds a `file` part per file after the text, as references, so a reload shows them. An action without `userMessage` refuses files with 400 `attachments_not_accepted`. A message over the limits answers 400 `attachment_limit` (with the `index` of the file that went over and the `limit`), a type off the list answers 400 `attachment_type_refused`, and a file named as another type than it was uploaded as answers 400 `attachment_invalid`. Nothing is claimed or run on a refusal.
  - **engine:** a generator with `history` gets the files as image parts (PDFs as file parts) with the bytes inline, on the person's turn. Later turns still carry earlier files: counting back from the newest message, up to 10 images and 5 documents, the same limits as one message. An older file is named on its turn as `[image: shot.png, not re-sent]`. A file that can no longer be read is named as `no longer available` instead of failing the call. Re-sent files are billed as input on every call; prompt caching (on by default) keeps that cost down.
  - **engine:** retrying a turn (`POST …/requests/:id/retry`) carries its files: the retried line, its record and the model get the same references.
  - **core:** `ModelResolver.prepareMessages(messages)`, optional: a generator passes the messages of every model call through it. The engine's run sets it to read the person's files at the call, so a run's records (a generator's trace, a tool loop's prelude) hold references and never the bytes. A custom model resolver needs nothing new.
  - **core:** `ctx.request.attachments` lists the request's files as references, for a block that hands files on itself. Empty when the message carried none. A generator whose `user` slot repeats the person's words no longer sends the turn twice when that turn carries files.
  - **contracts / core:** `attachmentLimitRefusal(files)` in `@flow-state-dev/core/attachments` checks one message against the limits set, the same check the server makes, so a composer can refuse before send.
  - **bullmq:** a queued job carries the request's files to its worker.

  Docs: a new guide page, "A user turn can carry files": sending files from the client and React, what the model receives, the history rule (newest files up to one message's limits, older ones named), the limits and the named refusals, `ctx.request.attachments`. packages/client/README.md (`attachments` on `send`), packages/react/README.md (`attachments` on `sendAction`), packages/engine/README.md (the user line's file parts and the refusals), packages/core/README.md (`ctx.request.attachments`, `attachmentLimitRefusal`), packages/contracts/README.md (`attachmentLimitRefusal`).

- d30f516: The model can read a document an earlier turn sent, on request, and a long chat stops re-sending every recent document (FIX-2636).

  - **core:** `attachmentsCapability` (`@flow-state-dev/core/attachments`) goes in a generator's `uses`, beside `recordAttachments` as a step before it. It gives the model a `readAttachment` tool that takes a document's id or its file name, a list of the session's newest documents in context, and a history rule: an earlier turn's document is named with its id instead of being sent again. The tool reads only this conversation's files. Its recorded output holds the file's reference, never its text. Images are not read on request, and still follow the newest-files window.
  - **core:** `ItemQuery.earlierDocuments` (`"window"` or `"named"`) chooses how a `history()` read carries an earlier turn's documents. The default, `"window"`, is unchanged. The capability sets `"named"`.
  - **engine:** a flow without the capability sends the same calls as before.

  Docs: the "A user turn can carry files" guide page (a _Let the model read an earlier file_ section beside the session file list section), packages/core/README.md (`attachmentsCapability` and `readAttachment` in the `@flow-state-dev/core/attachments` subpath), the session-items reference page (the `earlierDocuments` key on `ItemQuery`)

- 5e55476: A long-running request no longer holds every transient item it has emitted in memory (FIX-2672). The response emitter keeps every durable item and every in-progress transient item, but only the newest `maxBufferSize` (default 10,000) done transient items, such as `resource_change`, transient `block_trace` and `state_snapshot`. Their `item.added` / `item.done` events still reach clients and the events log, and `itemIndex` values never repeat.

  - `response.getItems()` and the entry check of `.waitForCondition` (and so `whenResourceChanged` / `whenResourceMatching`) see only those newest done transient items. A request that emits fewer than 10,000 of them sees no difference.

  Docs: the JSDoc on `ResponseEmitterHandle.getItems()`, `.waitForCondition` and the resource-change predicates, and `docs/architecture/streaming.md` ("Items (the record)").

- 81b1693: A request's SSE stream no longer holds the whole request in memory for a reader that is slow or absent (FIX-2675).

  - **engine:** a request stream (the inline `Accept: text/event-stream` POST response and the `GET /requests/:id/stream` live tail) holds at most 4 MiB its reader has not taken yet. A reader that falls further behind gets what was already written, then the stream ends with no terminal event. Resume it from the last event id it received (`Last-Event-ID` or `starting_after`), as after any disconnect; every event is delivered. Code that treats the end of a stream as the end of the request should check for a terminal `request.*` event and resume when there was none.
  - **engine:** a route that answers `202` (action, resume, answer, continue, retry) no longer fills a live stream for that request, and neither do continuations nothing streams (the durability sweeper, a wait's resume, a parked stop). Their events are read through the GET stream as before.

  Docs: apps/docs streaming / resume page (a request stream ends when its reader falls 4 MiB behind; resume from the last event id), packages/engine/README.md if it describes inline streaming.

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

- 5b2bd16: Documents: PDFs, text, Markdown, CSV and code files reach every model and harness (FIX-2520).

  - **contracts / core:** the attachment list takes text-like files (`ATTACHMENT_TEXT_TYPES`: text, Markdown, CSV, JSON, YAML, HTML, XML; source files as `text/plain`) beside images and PDFs. Each counts as a document against the five per message. `attachmentMediaType({ name, type })` types a picked file by its extension for text-like files (a browser types `.ts` as video); `ATTACHMENT_ACCEPT` is the `<input accept>` list for everything the list takes. `attachmentSentAs(mediaType, accepts)` says how a file reaches a target: a text-like file always as text headed `### <filename>` (`formatAttachmentText`), a PDF as a file where the target's `accepts` lists it and as its text elsewhere, an image only as a file. `AttachmentTextTooLargeError` (`code: "pdf_text_too_large"`) names a PDF whose text is over 200 KB.
  - **core:** a generator's model calls send a PDF as a file where the model's provider reads PDFs (Anthropic, OpenAI, Google) and as its extracted text for any other provider; `ModelResolver.prepareMessages` takes an optional `{ accepts }` target. The provider is read from `providerOf`, so a resolver that maps its own model aliases should map `providerOf` too. From `@flow-state-dev/core/harness`: `readHarnessTurnFiles(harness, ctx, accepts, files)` refuses, reads and splits a turn's files into those the harness reads and the text of the rest, and `promptWithTurnText(prompt, turn)` puts that text after the prompt. `HarnessAttachmentBytes` gains `text()`. `refuseUnacceptedAttachments` now passes a PDF or text-like file to a harness that declares `accepts`, since it can take the document's text.
  - **engine:** the upload route checks a document before storing it: a text-like file must be UTF-8 with no NUL bytes and at most 200 KB, refused over it with its size, never cut (413 `attachment_text_too_large`, 415 `attachment_not_text`); a PDF must open and have at most 100 pages (413 `pdf_too_many_pages`, 415 `pdf_unreadable`). A PDF's text is extracted once at upload, page by page, a page with no text layer saying so, and kept in the blob store beside the PDF, claimed and deleted with it. A turn whose target gets a PDF's text fails before the target is called when that text is over 200 KB. New dependency: `unpdf`.
  - **claude-code:** reads PDFs as document blocks; a text-like file goes as text after the prompt.
  - **codex / cursor:** a PDF and a text-like file go as their text after the prompt. A scanned page has no text to hand over, and says so.
  - **ui:** the composer takes every type the list takes by default, types text-like files by name, and refuses a text file over 200 KB, and a PDF the server counts over 100 pages, by name.

  Docs: the documents table in the attachments guide (each type by target: a generator by provider, Claude Code, Codex, Cursor; that a scanned page has no text for Codex, Cursor and a provider that can't read PDFs; text files whole up to 200 KB, refused over it; PDFs to 100 pages; Word, Excel and PowerPoint refused); the limits line for PDFs and text files in packages/contracts/README.md; `readHarnessTurnFiles` and `promptWithTurnText` in packages/core/README.md; a line in packages/claude-code/README.md, packages/codex/README.md and packages/cursor/README.md on documents; the composer's default `accept` in the ui registry docs.

- 819c2a5: **Breaking:** engine's exports are split across three entries by who imports them (FIX-2449). No deprecated aliases: an import from the wrong entry fails to compile with "has no exported member".

  - **`@flow-state-dev/engine`, the root,** carries what an app imports: `createFlowState`, the store adapters (`inMemoryStores`, `filesystemStores`; the registry factories and per-store constructors are on `engine/host`, see the store-roots changeset), `StoresConfig`, `createFlowApiRouter`, `createInProcessFetch`, `runAction`, `executeBlock`, `continueRequest`, `createFlowRegistry`, and the principal, webhook and durability helpers an app wires in.
  - **`@flow-state-dev/engine/host`, new,** carries what a host, transport or store adapter author needs, and the types the root's functions take and return: the inbound transport contract (`InboundTransportAdapter`, `InboundTransportHost`, `createInboundTransportHost`, `InboundDispatchHandle`), the flow runner and stream bridge (`FlowRunner`, `RunnerHandle`, `StreamBridge`, `StreamBridgeEvent`), the store contracts (`SessionStore`, `RequestStore`, `ResourceStateStore` and the rest), the lease and concurrency planners, and the options and result types such as `CreateFlowStateOptions` and `FlowApiRouter`. Public and semver-covered.
  - **`@flow-state-dev/engine/internal`, new,** carries seams only FSD's own packages read. It has no semver promise.
  - `FlowDispatchHandle` is renamed `RunnerHandle`, beside `FlowRunner`.
  - The `unstable_` resource helpers are on `engine/internal` without the prefix (`listExposedResources`, `findResourceConfig`, `getPersistedData`, `renderContent`). `unstable_isCollectionConfig` is gone: import `isCollectionConfig` from `@flow-state-dev/core/types`.
  - Engine no longer re-exports core's names (`createModelResolver` and the other model helpers, `FlowError`, `ExpectedVersion`, `RequestStatus`, `ResolvePrincipalFn`, `ResolvedPrincipal`, `PrincipalResolutionContext`, `InboundSource`, `AuthenticationConfig`). Import them from `@flow-state-dev/core`, `@flow-state-dev/core/types` or `@flow-state-dev/core/helpers`.
  - Error classes: `ConcurrentModificationError` and `PrincipalResolutionError` stay on the root. These move to `@flow-state-dev/engine/host`: `ConcurrencyLeaseLostError`, `ConcurrencyQueueTimeoutError`, `ConcurrencyRejectedError`, `OrgBindingMismatchError`, `OrgRequiredError`, `ReadonlySessionStateError`, `RequestOwnerMismatchError`, `SessionCreateRefusedError`, `StoreSubscriptionError`, `UnattributedOrgError` and `UserBindingMismatchError`. `FlowError` is imported from `@flow-state-dev/core`. These are no longer exported: `AmbiguousBlockNameError`, `ConcurrencyDeferLimitError`, `ContextLengthError`, `CrossFlowSchemaConflictError`, `FlowIdentityConflictError`, `FlowInstanceBindingMismatchError`, `FlowStateConfigError`, `FlowStateDisposedError`, `ModelError`, `NetworkError`, `ProviderUnavailableError`, `RateLimitError`, `ResourceAlreadyExistsError`, `ResourceDeletedError`, `ScopeMutationTimeoutError`, `TenantBindingMismatchError`, `TimeoutError`, `ToolExecutionError`, `TransportRouteCollisionError`, `UnknownReadError` and `ValidationError`.
  - The other names nothing outside engine imported are no longer exported, among them `BoundedQueue`, `replayRequestEvents`, `serializeSSEFrame`, `runWithCAS`, `normalizeError`, `retryWithPolicy`, the TTS helpers, and `createDurabilitySweeper`.

  Docs: packages/engine/README.md (split _Public API_ into the root and `@flow-state-dev/engine/host`; name `StoresConfig`, what `createFlowState({ stores })` takes; `RunnerHandle` replaces `FlowDispatchHandle`; `ChangeBus`, `ChangeNotice` and `BusTopic` are imported from `@flow-state-dev/engine/host`), apps/docs/docs/advanced/inbound-transports.md (import `InboundTransportAdapter` from `@flow-state-dev/engine/host`), apps/docs/docs/server/authentication.md (import `ResolvePrincipalFn` from `@flow-state-dev/core/types`), apps/docs/docs/server/host-adapters.md (adapter imports come from `@flow-state-dev/engine/host`), the package-roots page (engine's row: the root, `engine/host`, `engine/internal`)

- 8dfcb2e: Every request names its session, from the first write of its record (FIX-2907). The engine no longer makes up a session for a run that names none.

  - **Breaking: a send needs a session id.** `client.flow(f).send(action, input, { sessionId })` and `useAction`'s `execute(input, sessionId)` require it, and so does `runAction` (`sessionId`) and a custom transport's `host.dispatch` envelope. An HTTP send with none is refused `400 { error: "session-required" }` before anything is written, and the route stays registered; `runAction`, `createExecutionContext` and `host.dispatch` throw `SessionRequiredError` (from `@flow-state-dev/engine/host`). Pass the conversation's id (`client.flow(f).createSession()`), or, for a one-shot send, `oneOffSessionId()` from `@flow-state-dev/core/helpers`: the same one-off run as before, folded under "One-off runs" in the navigator.
  - **No behaviour change for runs with no conversation.** A webhook binding that names no session, a `per-fire` schedule fire and an MCP `tools/call` with no session directive still run in a fresh one-off session; the webhook route, the scheduled endpoint and the MCP adapter now make its id before they dispatch, so the request record and its gates name it. A one-off webhook session is born with `metadata.source: "webhook"` like a named one.
  - **Requests recorded with no session before this release** stay readable and stoppable (a stop settles a parked one `aborted`). Running one again is refused by name: a resume, continuation, retry or wake answers `legacy-sessionless-request` (`409` over HTTP), and a queued BullMQ job with no session is settled failed under `LegacySessionlessRequestError` and not retried.
  - `ConcurrencyKeyContext.sessionId` is now always set.

  Docs: apps/docs/docs/client/overview.md (`send` takes a session id and how to get one; drop the "no session" sentences), apps/docs/docs/fundamentals/state-and-scopes.md (the "sent without a session id" line under the create check: such a send is refused), apps/docs/docs/server/connection-resilience.md (the snapshot's `sessionId` is absent only on a request recorded before sessions were required), apps/docs/docs/server/mcp.md and apps/docs/docs/server/scheduled.md (a one-off run gets a fresh session made for it, no behaviour change), packages/client/README.md and packages/react/README.md (`sessionId` on `send` and `execute`)

- 4394069: A session, user or org field that a block or capability declares with a default now reads as that default on a fresh or older record, with no restating on the flow (FIX-2576). Three upgrade refusals come with it. `defineFlow` throws when two declarations of one field (the flow's, a block's, a capability's) differ in type or default, naming the field and both declarers. It also throws on a default factory (`.default(() => ...)`) that would never run: one a block or capability declares that isn't the flow's own session factory, and any in user or org state, the flow's own schema included. Use a static default, or declare the factory on the flow's session schema. Reads now fill static defaults only and never run a factory, so a stored record always reads the same value: a factory default runs only when a new session is born. A field whose schema declares a factory default or a `z.lazy` anywhere is read exactly as stored, so a static default nested inside such a field no longer fills on read. A block, capability or user/org declaration whose field holds a `z.lazy` is refused at `defineFlow`. The one behaviour change from before: a stored session that lacks a field the flow defaults with a factory reads that field as missing, where it used to read a fresh value on every read. The server refuses to start when two flows type or default a shared user or org field differently. `hireWorkforce` no longer requires a manager flow to spread the board's `sessionStateShape` into its session schema.

  Docs: apps/docs/docs/fundamentals/state-and-scopes.md (Schema bubbling: block and capability declarations now fill defaults, drop the "only the flow's own stateSchema" paragraph and the restate advice, add the two refusals; Creating sessions: defaults from every declaration the flow reaches) · apps/docs/docs/fundamentals/capabilities.md (a line beside the `sessionStateSchema` row) · packages/workforce/README.md and apps/docs/docs/workforce/delegating-work.md (a manager flow no longer needs to spread `sessionStateShape`)

- 5549fd1: FIX-2806: The router refuses browser cross-site mutations (`Sec-Fetch-Site: cross-site` on POST, PUT, PATCH or DELETE) with 403; inbound transport routes are left to their adapters. A Node server bound to loopback refuses requests whose Host header is not a loopback name with 403, which stops DNS rebinding. JSON routes refuse a non-empty body that isn't sent as `content-type: application/json` with 415, so a browser can't skip the CORS preflight with a `text/plain` post. Callers that post a body must send that header; `@flow-state-dev/client` already does.

  Docs: apps/docs/docs/server/setup.md (the two `curl -X POST ... -d` examples under the instance-session section need `-H "content-type: application/json"`; any page showing a `curl -d` or bare `fetch` POST to a flow route must send that header). FIX-2806.

- c7ce9ff: A flow's `reads` are removed; views replace them (FIX-2623).

  - **core, breaking:** `defineFlow` refuses a `reads` key with an error naming views, rather than defining the flow and serving nothing. `ReadConfig` and `ReadEntry` are removed from `@flow-state-dev/core` and `@flow-state-dev/core/types`, with no alias. Declare each read as a session view instead: `views: { name: defineView({ scope: "session", block }) }` (the block declares its `outputSchema`).
  - **engine, breaking:** the read route, `POST /api/flows/:flowKind/:sessionId/reads/:readName`, is gone, and so is `runRead` from `@flow-state-dev/engine/internal`. A session view answers at `POST /api/flows/:flowKind/:sessionId/views/:viewName` with `{ output, topics }`.
  - **client, breaking:** `client.flow(kind).read(name, input, { sessionId })` is removed. Call `client.view(viewRef(flow, name), input, { sessionId })`, or `useView` in React, which also keep the answer current from the topics it names.
  - **orchestration, breaking:** `taskToolReads` is removed from `@flow-state-dev/orchestration/internal`. A board's task list is `taskToolViews(collectionId, resolve)`, watched through `taskListViewRef(flow, board)`.
  - **workforce:** the coordinator, the agent worker flow and `defineSessionBoard` serve the conversation's task list as the session view `listTasks_tasks` only; `defineSessionBoard(...).reads` is gone (spread `views` instead).

  Docs: packages/core/README.md and packages/engine/README.md (reads, `ReadConfig`, the read route and `runRead` leave), packages/client/README.md (`flow(kind).read` leaves; `client.view`), packages/orchestration/README.md (`taskToolReads` leaves), packages/workforce/README.md (`defineSessionBoard`'s `reads` leaves), packages/harness-manager/README.md (the run-changes section: `POST .../reads/changes` becomes the `harnessRunChangesView` session view), apps/docs pages on flow reads (retire; point at Views).

- c487501: `createFlowState` takes its flows as a list: `flows: [chat, support]`. Each flow is served under its own id, as before, so the keys of the old record were never read. The keyed record form is removed with no alias (FIX-2626), and passing one throws a `FlowStateConfigError` that names the list form. To migrate, replace `flows: { chat: chatFlow }` with `flows: [chatFlow]`, and a record you build elsewhere with `Object.values(record)`.

  Docs: every `createFlowState({ flows: { … } })` example becomes `flows: [ … ]` (apps/docs/docs/api/server.md first, then the getting-started, server, configuration, persistence, advanced and workforce pages and the deployment and webhook guides that show the call); package READMEs that show the call change the same way.

- 1600ca1: A coding task that opens a GitHub pull request hears each review, comment and CI result on it once, through a signed webhook, from `service:github` (FIX-2535).

  - **workforce:** `githubServiceFlow({ provider, installation, trustedBots, agentHandles })` is GitHub's service flow, with the webhook route declared. `githubSubscriptionProvider({ token })` answers who can read a repository and who the user is on GitHub, on the user's own token. `followPullRequest({ providers })` subscribes a coding session to each pull request it records, hearing its reviews, comments and CI until it merges or closes. `normalizeGitHubEvent` maps a webhook payload, or a poll's object of the same shape, to normalized events; `defineSubscriptionServiceFlow` takes `normalize` (declares the webhook route) and `maxOwnerRuns` (the most subscriptions one event reaches, 100 by default).
  - **core:** a webhook provider entry can be a service route, `webhooks: { <provider>: { service: { entry, normalize } } }`, instead of `on`. `WebhookSubscriptionConfig` is now a union of the two, so code that reads `.on` off it must check for `undefined`. The normalized subscription event gains an optional `addressed: true` when it asks the app's agent. `writePullRequests` takes `onRecorded`, called once per newly recorded pull request; `followRecordedPullRequests(ctx, follower)` hands a request's new pull requests to a `PullRequestFollower`.
  - **engine:** the webhook transport routes a service route's events through `routeServiceEvent`, as `service:<provider>`, answering 202 once each owner run is recorded, 503 when one wasn't.
  - **harness-manager:** `harnessManager({ onPullRequestRecorded })` hands each pull request a run records to the follower, mid-turn.
  - **workspace:** the branch check hands the pull requests it records to the request's follower.

  Docs: packages/workforce/README.md (GitHub's service flow, the provider, `followPullRequest`, the webhook mount), packages/core/README.md (the `service` webhook form, `addressed`, `onRecorded`), packages/engine/README.md (the service route in the webhook transport), packages/harness-manager/README.md (`onPullRequestRecorded`), apps/docs/docs/server/webhooks.md (the service route beside bindings), apps/docs/guides/webhooks-github.md (mount the flow; a task follows its pull request; `sessionId` routing for GitHub is gone)

- 41dcd7e: A session can now announce something once on a topic the app declares, and every routine of the same user that follows that topic hears it once, as a message from `service:internal` (FIX-2630). Build the topics with `internalServiceFlow({ installation, topics })`, give its `provider` to `hireWorkforce`'s `routines.providers`, and publish with `publishEvent` (a worker's tool through `capability`, or a function a block calls); an undeclared topic or event kind is refused at publish and at subscribe, and a chain of announcements stops at the message budget.

  Docs: workforce/routines.md (a "Topics your sessions publish" section: declaring topics, `publishEvent` as a tool and a function, following a topic with a routine, own user and tenant only, the message budget as the loop guard), packages/workforce/README.md (`internalServiceFlow` and `publishEvent`), apps/docs/docs/advanced/inbound-transports.md (the one-to-many line beside `dispatcher()`: a published event reaches every routine of its user that follows its topic, where a dispatch reaches one named entry)

- ae56d59: The queue integration is now called a job queue, so its names no longer collide with Workforce workers (FIX-2751). This is a breaking rename with no aliases.

  - **engine:** the `createFlowState` option `worker` is now `jobQueue`. Passing `worker` throws and names `jobQueue`. `WorkerAdapter` is `JobQueueAdapter`, `WorkerMode` is `JobQueueMode`, and `WorkerHandle` is `ProcessingHandle`. The adapter's `startWorker(runtime)` method is `startProcessing(runtime)`.
  - **engine:** the modes are `"enqueue-only"` (was `"dispatch-only"`), `"process-only"` (was `"worker-only"`) and `"colocated"`. An unknown mode throws at `createFlowState` rather than running as `colocated`.
  - **bullmq:** `bullmqWorker(...)` is `bullmqJobQueue(...)`, with `BullmqJobQueueOptions` and `BullmqJobQueueAdapter`. The lower-level factories follow: `createFlowWorker` is `createJobProcessor` (with `CreateJobProcessorOptions` and `JobProcessorDeps`), `createWorkerRunner` is `createJobQueueRunner` (with `CreateJobQueueRunnerOptions`), `resolveWorkerConnection` is `resolveProcessorConnection`, and the runtime handle's `createWorker` is `createJobProcessor`. From `@flow-state-dev/bullmq/schedules`, `createScheduleDispatchWorker` is `createScheduleDispatchProcessor`. The `@flow-state-dev/bullmq/worker` subpath is `@flow-state-dev/bullmq/job-processor`.

  To migrate: `createFlowState({ jobQueue: bullmqJobQueue({ connection, mode: "enqueue-only" }) })`, and rename any `FSD_WORKER_MODE`-style environment switch to the new mode values.

  Docs: packages/bullmq/README.md (the `jobQueue: bullmqJobQueue(...)` setup, the three modes, `createJobProcessor`, `createJobQueueRunner`, `resolveProcessorConnection`, `createScheduleDispatchProcessor`, the `./job-processor` subpath row), packages/engine/README.md (the `JobQueueAdapter` / `ProcessingHandle` / `JobQueueMode` entry and the `jobQueue` option), packages/core/README.md (the queue example), packages/claude-code/README.md (`JobQueueAdapter.leaseBackend`), apps/docs/guides/background-jobs-bullmq.md, apps/docs/guides/background-work.md, apps/docs/guides/keeping-a-flow-running.md, apps/docs/docs/configuration/runtime.md (the `jobQueue` option and the mode table), apps/docs/docs/server/background-work.md, apps/docs/docs/cli/overview.md (the `process-only` section and its anchor), apps/docs/docs/advanced/concurrency-policies.md, apps/docs/docs/tools/claude-code-sdk.md. Say "job queue" in prose where these pages say "worker adapter" or "queue worker".

- e238e18: A feature can ship as a kit, and an app installs several kits in one list, in any order (FIX-2626).

  - **core:** `defineKit({ name, config, requires, slots, contributes, directory, install })` defines a kit and returns its factory; the app calls the factory with the kit's config, which is checked there. `slot.keyed(schema)` and `slot.list(schema)` declare the places other kits fill. A kit's `contributes({ config, slots })` fills the slots of the kits it requires, by slot key (`workforce.slots.workerFlows`), and sees its own slots already filled. `kit(config).without(slotKey, key?)` drops one kit's contribution, or one entry of it.
  - **engine:** `createFlowState({ kits, fill, root })` installs kits in `requires` order, fills each slot once (a keyed slot takes a record, or entries keyed by their `id`; a list appends, the app's `fill` last) and serves each kit's flows beside `flows`, which is now optional. A list nobody can install throws at construction, naming every problem: a missing or circular requirement, a duplicate key (naming both kits), a fill by a kit that doesn't require the slot's owner. A kit's folder is read at start-up, and a file in it that the kit's reader didn't use stops the app starting, naming each file. A kit's default folder reads against `root` (the working directory unless given); a `directory` in a kit's config reads against the working directory. The new Node-only subpath `@flow-state-dev/engine/folder` carries the walk primitives a kit's folder reader uses.
  - **workforce:** `classify`, `openRoot`, `openStructuralDirectory`, `refusedSymlink`, `unreadable`, `IGNORED_ENTRIES` and their types moved from `@flow-state-dev/workforce/loader` to `@flow-state-dev/engine/folder`, with no alias. Import them from there; `openRoot` now takes a second argument naming the folder (`openRoot(root, "workforce directory")`).

  Docs: a new _Kits_ page in Core → Fundamentals, after _Capabilities_ (`defineKit`, `slot`, `requires`, `contributes`, `directory`, the `fill` and `root` options, one folder per kit and the used-or-refused rule); apps/docs/docs/api/server.md (`createFlowState`'s `kits`, `fill`, `root`; `flows` optional); packages/core/README.md (`defineKit`, `slot`); packages/engine/README.md (`kits`, `fill`, `root`, and the Node-only `@flow-state-dev/engine/folder` subpath); packages/workforce/README.md (the walk primitives row moves to the engine subpath).

- c049036: `createFlowState` no longer refuses `middleware`, `detachedDrainTimeoutMs` or `maxWorkstreamListLimit` by name; no published engine accepted them, and each is now an unknown option. `ctx.suspend({ reason: "human_approval" })` and `{ reason: "human_input" }` throw, naming `user_approval` or `user_input`, instead of suspending under a custom reason that never reaches the Inbox; a stop core 0.2.0 stored under either still resumes, as a user's stop (FIX-2454).

  Docs: apps/docs/docs/advanced/durable-execution.md (a new `human_*` reason throws, naming its `user_*` replacement). The removed options go outright, with no refusal message.

- b43424c: A change notice names what changed, so a screen can re-read only those rows (FIX-2625).

  - **contracts / client:** `WireNotice` gains `ids?: string[]`: the ids of what changed, never its data. Absent means read everything. A `board` notice names the tasks whose rows changed, a collection entry's `resource` notice names the entry's storage key (only when its path may be named: never an owner-private row or a user-scope entry), a `run` notice on a parent session's topic names the child session (on a user's own topic it names nothing, since that topic spans the user's orgs), and a `request` notice names the request. `items`, `state` and `resync` name nothing. `client.live` and `client.subscribe` pass them through; notices of one topic and kind waiting on a read union their ids, up to 100, past which a notice names none.
  - **engine:** `createFlowState({ noticeIds: { org: false } })` (also on `createFlowApiRouter`) turns ids off for a topic scope, for an app where even the timing of an org's changes is sensitive. No notice of that scope reaches a browser with ids, and a resource notice reaches a scope-wide subscription with no path, so every resource watcher in that scope reads everything on any resource change. On by default. A key other than `session`, `user` or `org`, or a non-boolean value, is refused at startup.
  - **store-postgres:** the Postgres bus carries ids across processes; a notice too large for `NOTIFY` drops its ids before it is widened to its scope.
  - **orchestration:** a task board's change notice names the task.

  A client from before this change ignores `ids` and reads everything, as before.

  Docs: apps/docs/guides/realtime.md (ids on a notice; turning them off per scope with `noticeIds`), apps/docs/docs/api/client.md (`WireNotice.ids`), apps/docs/docs/persistence/overview.md (what the Postgres bus carries), packages/client/README.md (`WireNotice.ids`), packages/engine/README.md (`noticeIds`), packages/core/README.md (notice ids)

- 182fb96: One conversation model: React turns a session's items and turns into the lines a conversation screen draws, and workforce writes its own lines as data items with renderers to match (FIX-2848).

  - **react (breaking):** `buildItemRenderStream` is now `conversationLines(items, turns?, options?)`, with no alias. `ItemRenderSegment` and `BuildItemRenderStreamOptions` are gone; it returns `ItemLine[]` and takes `ConversationLinesOptions` (`renderers`, `deduplicateByKey`, `showSubAgents`). `groupToolCalls` is gone: tool calls and the thinking between them are always one `steps` line, which never spans two turns. Each line has a `kind` (`user`, `assistant`, `steps`, `failed`, `stopped`, `suspension`, `data`, `item`), an `id` that stays the same as it changes, and its `requestId`. `turns` is `LineTurn[]` (`{ id, status, retryable? }`): a `failed` line has `retryable: true` only on the newest turn that drew a line, and only when that turn is `retryable`; a turn that ended `aborted` gets a `stopped` line after its last line; an assistant line is `streaming` while its turn runs and `incomplete` when its turn failed or was stopped. A reply that ended saying nothing is no line. A tool call that wrote a `data` item keyed by that call is drawn as that item, not as a step.
  - **react:** `ItemsRenderer` takes `lines` (computed where the items and turns change); `items` still works and is read as `conversationLines(items)`. A registered renderer receives the line beside the item (`{ item, line }`). The registry has a new `stopped` slot for the stopped line; unset, a plain "Stopped" line draws, and `false` draws none.
  - **core / engine:** `SessionTurn` (from `ctx.sessions.turns`) carries `retryable`: whether the engine's retry route runs that turn again for its caller, decided by the route's own rule with the host's `publicReentrySources`. Offer Retry from it rather than from a copy of the source list.
  - **workforce:** the session turns view carries `retryable` on each turn. `sendMessage` writes a `workforce:sent` line for every send (a refused one says why, and a waited send's line is written again with its answer, or as `failed` with the error when its wait fails), a conversation's filing writes `workforce:task`, and a filed task's ending writes `workforce:result`. All three are client-only data items beside `workforce:received`; their value types (`SentMessageValue`, `FiledTaskValue`, `TaskResultValue`, `ReceivedMessageValue`) and dataType constants come from `@flow-state-dev/workforce/browser`. Their look is the UI registry's `workforce-lines` item (`fsdev ui add workforce-lines`), whose `workforceLineRenderers` go in a registry's `data` slot: `data: { ...workforceLineRenderers, ...appRenderers.data }`. The board's message saying that ending stays in the model's history and no longer reaches a client (`itemVisibility: { client: false, history: true }`), so the ending draws once, as its result line; a client that read the ending from that message (`parseNotice`, `delegateAnswerOf` over session items) reads the `workforce:result` line instead. Conversations stored before this show those three as ordinary steps and messages.

  `PUBLIC_REENTRY_SOURCES` is no longer exported from `@flow-state-dev/engine`. Each turn now carries `retryable`, set by the engine, so a client no longer keeps its own copy of the retry list to check against it. A host's `publicReentrySources` option still extends the list.

  Docs: apps/docs/docs/client/react.md and apps/docs/docs/api/react.md (`conversationLines`, `ItemsRenderer`'s `lines`, the `stopped` slot), apps/docs/docs/workforce/ui.md and apps/docs/docs/workforce/messaging-workers.md (the line types and the `workforce-lines` registry item), packages/react/README.md and packages/workforce/README.md

- 3ef3979: **Breaking:** engine's names that another package also exports for something else are renamed or no longer exported, so one name means one thing (FIX-2449). No deprecated aliases: an old import fails to compile with "has no exported member".

  - `DispatchHandle`, what an inbound transport host's `dispatch` returns, is renamed `InboundDispatchHandle`. Core's dispatcher-block result keeps the name `DispatchHandle`.
  - The bridge frame `StreamEvent` is renamed `StreamBridgeEvent`. The stream item from contracts and core keeps the name `StreamEvent`.
  - The policy-aware retry predicate (`isRetryableError(error, policy)`) is no longer exported. Core's one-argument helper of that name is unchanged.
  - `ChildSessionStatus` and `ChildSessionSummary` are no longer exported from engine; import them from `@flow-state-dev/client`.
  - `enginePackageMarker` is removed.

  Docs: packages/engine/README.md (the bridge list names `StreamBridgeEvent`, not `StreamEvent`)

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

- aa45e92: A user or org resource is read by scope and key with no session, and a client writes it only through the flow it names (FIX-2624).

  - **core:** `defineResource` takes `runBy` and `canWrite`. `runBy: "default"` lets a client write the resource through the framework's default write flow, which checks the schema, the owner and `canWrite({ prev, next, userId, orgId })`, and writes at the version the client read. `runBy: { flow }` names a flow of your app that writes it instead. With no `runBy`, a client can't write the resource; server flows still write it from their actions. User or org scope only, and with a `client` config.
  - **core:** an org resource with `runBy: "default"` and no `canWrite` is a definition error: your app refuses to start until you declare who may write it, even everyone (`canWrite: () => true`). A user resource needs no rule: it is its owner's. Also refused at definition: `runBy` on a session resource, with `flowIsolation: true` or with no `client` config, `runBy: "default"` with a computed `client.data`, `writable: false`, or (any `runBy`) a `client` config that projects no state, and `canWrite` without `runBy: "default"`.
  - **engine:** three routes. `GET /api/flows/resources/:scope/:key` reads the caller's copy (`{ value, version }`) with no session and no request, projected exactly as the session snapshot projects it: a resource with no `expose`, `exclude` or `data` (content-only) returns no `value`. `POST /api/flows/resources/:scope/:key/actions/:action` writes through the resource's `runBy` flow, in a session the server keeps per writer; it records a request like any action. `GET /api/flows/:flow/identity` answers the user and org the server acts as under that flow's sign-in. Each resolves the caller through the declaring flows' own sign-in (a send to `runBy: { flow }` through that flow's, as a direct call to its action would), never the body, query or headers. Until a caller is signed in by every flow that declares the key, and admitted by one declaring instance's pin, every answer is the `404` an unknown key gets. If the declaring flows' sign-in resolves one request to different users or orgs, the read or write is refused (`500 resolver_disagreement`). A key two flows declare with different sign-ins or client settings is refused per request, naming both. Write sessions are the server's: no route or transport takes one from a client (session create included), the default write flow answers as an unknown flow, and no listing shows a write's session or request.
  - **bullmq:** the job processor runs default writes too. A worker started through `createFlowState({ worker: bullmqWorker(...) })` is given the host's `resolvePrincipal` itself (on `FlowStateRuntime`); one built directly with `createFlowWorker` takes `resolvePrincipal` in its deps, the same host-level resolver your web host is given, so the worker decides whether two flows that declare one resource agree exactly as the host does. Default: the development resolver.
  - **client:** `client.resource(def)` returns a handle with `read()`, `state()`, `set(value, { version })` and `update(updater)`. `update` reads, applies your updater and writes at that version; when another write landed first it reads again and re-applies, three times at most, then rejects with `ResourceWriteError` (`code: "stale_version"`). `client.flow(kind).identity()` returns `{ userId, orgId }`.

  - **core (definition error):** `runBy` of either kind on a single resource whose `client` config projects no state (neither `expose`, `exclude` nor `data`, for example `client: {}`) now throws at definition. With no state projection a client reads none of the resource's state, so it has nothing to write back. To fix it, list the fields the client reads and writes: `client: { expose: ["pinned"] }` (or `exclude: [...]`). A resource with no `runBy` and no state projection (content-only) is not served by the direct read: it answers as an unknown key.

  Docs: apps/docs/docs/resources/client-access.md (reading a user or org resource by scope with `client.resource`; the three routes in the endpoint table), new apps/docs/docs/resources/client-writes.md after `client-access` in the Resources sidebar (`runBy`, the default write flow and its checks, `canWrite` and the org-resource startup error, versions and `update`'s retry), apps/docs/docs/client/overview.md (`client.resource`, `flow().identity()`), packages/core/README.md (`runBy`, `canWrite`), packages/engine/README.md (the three routes), packages/client/README.md (`client.resource`, `identity()`, `ResourceWriteError`), packages/bullmq/README.md (the worker deps' `resolvePrincipal`)

- 546603f: A flow with `schedules` fires them and answers on its dispatch endpoint with nothing in the app beyond `schedules` on the flow (FIX-2753).

  - **engine:** the router mounts the scheduled endpoint itself, on every app, beside the HTTP routes: `POST /api/flows/:flowKind/schedules/*scheduleId/dispatch` and `GET /api/flows/:flowKind/schedules`. A flow registered after the router is built is routed too. A registered flow with no `schedules` answers both routes `404 { "error": "flow_not_found" }`, the same as an unknown flow, before any principal resolver runs; before, the listing route ran the resolver and answered an empty list. `createFlowState` no longer refuses to start a flow with schedules and no adapter. An app adapter that registers one of the two paths is refused at startup by the router's route-collision check. `SCHEDULED_TRANSPORT_SOURCE` is exported from `@flow-state-dev/engine`.
  - **scheduled (breaking):** `createScheduledTransportAdapter`, its `basePath` option, `CreateScheduledTransportAdapterOptions`, `SCHEDULED_TRANSPORT_SOURCE` and `findScheduledRequest` are removed. Delete the `adapters: [createScheduledTransportAdapter()]` line and its import; import `SCHEDULED_TRANSPORT_SOURCE` from `@flow-state-dev/engine`. The schedule routes live under `/api/flows` only: an app that serves the flow API under another prefix (`serve({ basePath })`, a Next.js route elsewhere) still fires its schedules from the local cron, but an outside cron or `vercelScheduler()` sending to that prefix gets a 404, as webhooks do. `FIRED_RECORDS_PATTERN` and `firedRecordCollectionKey` move from `@flow-state-dev/scheduled/collection` to `@flow-state-dev/core/types`. The package keeps schedule collections, the resolver, the `ScheduleIndex` contract, `createBadCronWarner`, `parseNextFireAt` and `./testing`, and no longer depends on the engine.
  - **core:** `FIRED_RECORDS_PATTERN` and `firedRecordCollectionKey` are exported from `@flow-state-dev/core/types`.
  - **workforce:** reads the fired-record helpers from core; no behaviour change.

  The pending note that said `createScheduledTransportAdapter` stops refusing `idempotencyWindowMs` and `idempotencyOptions` is superseded: the factory is gone.

  Docs: apps/docs/docs/server/scheduled.md (drop the mount step; the endpoint is always there, under `/api/flows`; a flow with no schedules answers 404; drop the lines that say the adapter throws on `idempotencyWindowMs` or `idempotencyOptions`), apps/docs/guides/keeping-a-flow-running.md, apps/docs/guides/scheduled-dynamic.md, apps/docs/guides/scheduled-vercel-cron.md and apps/docs/docs/workforce/delegating-work.md (drop the adapter line), apps/docs/docs/advanced/inbound-transports.md (the scheduled endpoint is built in), packages/scheduled/README.md (the collections-and-index package; no endpoint, no `basePath`), packages/engine/README.md (drop the commented adapter line; `SCHEDULED_TRANSPORT_SOURCE`).

- 4a6643c: A scope's `client.derived` is removed; a value computed for a screen is a view (FIX-2623).

  - **core, breaking:** `ScopeClientConfig` has only `expose`. `defineFlow` refuses a `derived` key on `session.client`, `user.client` or `org.client` with an error naming views, rather than defining the flow and sending nothing. `ClientDataComputeFn` and `ClientDataContext` are removed from `@flow-state-dev/core/types`, with no alias. To move a derived value, declare it as a view: `views: { modeStatus: defineView({ scope: "session", block }) }`, where `block` reads `ctx.session.state` (or `ctx.user`, `ctx.org`, or resources) and declares its `outputSchema`, and read it with `useView(viewRef<typeof modeStatus>(flow, "modeStatus"), {}, { sessionId })` or `client.view`. A value that only copies a state field can stay client data with `expose: ["field"]`.
  - **core:** a view whose answer is one object, not a list, is now a flow's `views` entry with no cast in strict TypeScript. Its `key` was typed as a function over `never`, which `strictFunctionTypes` refused.
  - **engine:** the session state route returns only `expose`d fields as client data. A resource write publishes on its scope's topic when the resource has a `client` config, or when any flow on the host declares a view.
  - **react:** a live session view no longer re-reads state on every resource change of a scope that has client data. Client data is exposed state, which a resource change can't move.

  Docs: apps/docs pages on scope client data (`derived` retires; `expose` stays; computed values point at Views), packages/core/README.md (the `client` config and its example), packages/engine/README.md (what publishes on a scope's topic), packages/react/README.md (`useClientData` without `client.derived` values).

- 95f3cce: **Breaking:** each store package's root carries what an app author imports, and a new `./host` entry carries what a host or adapter author builds with (FIX-2452). Nothing is deleted, and there are no aliases: an import from the root of a name that moved fails to compile with "has no exported member". Change the import path to `/host`.

  - **`@flow-state-dev/store-sqlite`** keeps `sqliteStores`, `SQLiteStoreOptions` and `createSQLiteScheduleIndex`. Moved to **`@flow-state-dev/store-sqlite/host`**: `createSQLiteStores`, `SQLiteStoreRegistry`, the per-store constructors (`createSQLiteSessionStore`, `createSQLiteRequestStore`, `createSQLiteUserStore`, `createSQLiteOrgStore`, `createSQLiteActiveRequestRegistry`, `createSQLiteCheckpointStore`, `createSQLiteTraceStore`, `createSQLiteSuspensionStore`, `createSQLiteLeaseStore`, `createSQLiteWakeStore`), `SQLiteTraceStoreOptions`, `CreateSQLiteRequestStoreOptions`, `initializeSchema`, `initializeSchemaDDL` and `applyConnectionPragmas`.
  - **`@flow-state-dev/store-postgres`** keeps `postgresStores`, `PostgresStoreOptions`, `PoolConfig` and `createPostgresScheduleIndex`. Moved to **`@flow-state-dev/store-postgres/host`**: `createPostgresStores`, `PostgresStoreRegistry`, the per-store constructors (`createPostgresSessionStore`, `createPostgresRequestStore`, `createPostgresUserStore`, `createPostgresOrgStore`, `createPostgresActiveRequestRegistry`, `createPostgresContentStore`, `createPostgresResourceStateStore`, `createPostgresCheckpointStore`, `createPostgresSuspensionStore`, `createPostgresLeaseStore`, `createPostgresWakeStore`), `initializeSchema`, `createPgPoolTx`, `QueryExecutor`, `TxClient` and `PostgresBus`.
  - **`@flow-state-dev/engine`** keeps the adapters `inMemoryStores` and `filesystemStores`, and `StoreAdapter`, `StoresConfig`, `CapabilitySlot` and `CapabilitySlotMap`. Moved to **`@flow-state-dev/engine/host`**: the registry factories `createInMemoryStores` and `createFilesystemStores`, and the per-store constructors (`createInMemorySessionStore`, `createInMemoryRequestStore`, `createInMemoryUserStore`, `createInMemoryOrgStore`, `createInMemoryContentStore`, `createInMemoryResourceStateStore`, `createInMemoryTraceStore`, `createInMemorySuspensionStore`, `createInMemoryLeaseStore`, `createInMemoryWakeStore`, and the `createFilesystem…Store` constructors for session, request, user, org, content, resource state, trace and wake).

  The two `initializeSchema` functions, one per store package, are no longer both on a package root.

  Docs: FIX-2452. packages/store-sqlite/README.md and packages/store-postgres/README.md: the root's names, then a _For host and adapter authors_ section listing `./host` and its names. packages/engine/README.md: the store factories and per-store constructors listed under `@flow-state-dev/engine/host`, `inMemoryStores` and `filesystemStores` on the root. packages/vercel/README.md and packages/fsdev/README.md: any `createPostgresStores` or `createSQLiteStores` import comes from `/host`. `server/schedule-index.md` and `streaming/trace-channel.md`: the `./host` import paths. The package-roots page: the store-sqlite and store-postgres rows (the root for app authors, `./host` for host and adapter authors, the rule `engine/host` follows), and engine's row names its store factories on `engine/host`.

- 0454257: `createFlowState`'s `stores` is optional, and takes one adapter as well as named profiles (FIX-2452).

  - **Omitted:** the app runs in memory, as the `default` profile. The startup line says so (`active profile: "default" (no \`stores\` set: the app runs in memory, ...)`), and with `NODE_ENV=production`it also warns once per process, naming`stores`as the fix. Nothing persists across a restart.`FSD_QUIET_WARNINGS=1` silences the production warning.
  - **One adapter:** `stores: sqliteStores({ filename })` is exactly `{ default: { primary: sqliteStores({ filename }) } }`. A primary that declares `bus` backs the bus, and an `FSD_ENV` naming another profile still refuses.
  - **Named profiles:** unchanged, for an app that picks a store per environment.

  **Breaking:** the `queue` and `scheduler` profile slots are removed from `CapabilitySlotMap` (and so from `CapabilitySlot`). Neither backed anything. A typed profile that names one fails to compile: delete the line. Queues come from a worker adapter (`worker:` on `createFlowState`, e.g. `@flow-state-dev/bullmq`); schedules come from the schedule index (`createSQLiteScheduleIndex`, `createPostgresScheduleIndex`, or the Vercel adapter's `scheduleIndex`). `blobs` stays, reserved for the attachment store.

  Docs: FIX-2452. Getting-started pages (`getting-started/installation.md`, `quick-start.md`, `your-first-flow.md`, `project-structure.md`, `setting-up-models.md`) drop the `stores` line and its `inMemoryStores` import, and drop the empty `session: { stateSchema: z.object({}) }` blocks. `server/setup.md`, `configuration/runtime.md`, `persistence/overview.md` and `api/server.md` show the bare form first (`stores: sqliteStores({ filename })`), say an app with no `stores` runs in memory and production warns, keep named profiles for per-environment stores, drop `queue` and `scheduler` from the slot list, and keep `blobs` as reserved. Every other guide or page that writes `stores: { default: { primary: inMemoryStores() } }` drops it. packages/engine/README.md, packages/fsdev/README.md and packages/shift-manager/README.md: the same.

- 81c145c: A task filed with files keeps them in its brief, and every run of the task gets them (FIX-2522).

  - **orchestration:** a task has `attachments`, its brief's files as stored references, beside `context`. `createTask` fills it with copies of every file the turn that files the task carried; a model can't set it, and `updateTask` takes no files. Like `context`, the files are fixed once the task starts (`TASK_FIELD_RULES.attachments`). Every run is handed them on its input (`TaskWorkerInput.attachments`). When the turn's files can't be kept (a server with no blob store), `createTask` refuses with `task_files_not_kept` and files nothing.
  - **core:** `attachmentReferenceSchema` (`@flow-state-dev/core/attachments`) reads a stored file's reference and refuses bytes. An action's `userMessage` may return `attachments`: files the flow kept itself, written on the line after the user's own.
  - **engine:** a task's copies belong to the user's own scope, not the conversation, so deleting the conversation leaves them. Any run of that user reads them, in any session; nobody else's does. `GET /api/flows/blobs/:id` serves them to that user only, signed in as the flow that kept them signs them in; anyone else, an anonymous caller included, gets 404.
  - **workforce:** a conversation's task run opens with the brief's files on its brief line, so a generator worker's model reads them with the brief. The board's browser read carries `attachments`.
  - **harness-manager:** a task's coding run hands the harness the brief's files beside the prompt on every attempt. A harness that declares no `accepts` is never handed one: the attempt fails, naming the file.
  - **shift-manager:** every composer (a task's, a workstream's, Inbox's reply, the Shift Coordinator's) takes files by paste, the + button or a drop, and sends them with the line. A line that fails to send keeps its files for Retry. A task's brief shows its files on the task screen and on the brief line in its session.

  Docs: the Shift Manager README gains _Attaching files_ (composers, a task's brief, Retry). The orchestration README's task fields gain `attachments`. The attachments guide gains a line: a task filed from a message keeps its own copy of that message's files.

- ec1fdf9: Watch a view from a screen, with no topics to name (FIX-2623).

  - **client:** `viewRef<typeof myView>(flow, name)` names a view for the client, typed by the view through a type import, so the view's block never reaches the browser bundle. `client.view(ref, input?, { sessionId? })` runs it once and resolves to `{ value, topics, keys? }`: the answer, typed as `ViewOutput` of the view, the change topics of what its run read, and a keyed view's row keys in order. Pass `sessionId` for a session view; a user or org view takes none. Types `ViewRef`, `ViewResult`, `ViewCallOptions`, `ViewValueOf` and `ViewInputOf`.
  - **react:** `useView(ref, input?, { sessionId?, enabled?, pollIntervalMs? })` returns `{ value, stale }`. `value` is `undefined` until the first answer. The hook listens to the topics each answer names and reads again on a change; it reads again on its own after a failure, and `stale` is `true` until a read lands. Every component watching the same view with the same input and session shares one read. A keyed view's rows that didn't change keep their object identity across answers.
  - **engine:** a keyed view's answer carries `keys`, the rows' keys in order.

  Docs: packages/client/README.md (`viewRef`, `client.view` and its answer, `ViewResult`, `ViewValueOf`, `ViewInputOf`), packages/react/README.md (`useView`, `{ value, stale }`, shared reads, keyed rows keeping identity), the new apps/docs "Views" page (watching a view from React and from the client), apps/docs/docs/api/client.md and apps/docs/docs/api/react.md (the same, as reference).

- 1970b12: A keyed view can answer for just the rows a change touched, and a collection read re-reads just the entries that changed (FIX-2625).

  - **core:** in a view's run, `ctx.view.changed` is the notice that woke its watcher: its topic, kind and `ids`. It is set only when the notice named ids and the view declares a `key`. Return `ctx.view.partial(rows, { removed })` to answer for just those rows. A view that never calls it answers whole, as before. `partial` throws on a run with no change, or in a view with no `key`. A partial answer never reorders rows: answer whole wherever a change could move a row. A partial answer that brings a row the screen doesn't hold makes the screen read the view whole, since only a whole run says where it goes. New types: `ViewChange`, `ViewRunContext`.
  - **engine:** the view routes take `changed` in the body. A partial answer comes back as `{ output, topics, keys, partial: { removed } }`.
  - **client:** `client.view(ref, input, { changed })` sends the notice, and `ViewResult.partial` marks a partial answer. `watchView` (and so `useView`) asks a keyed view for just the rows a notice names, and places the answer by key over the rows it holds. In development and tests, it compares each partial answer with a whole run, logs the view's name when they differ, and shows the whole run.
  - **react:** `useResource` on a user or org collection re-reads just the entries a notice names, when it shows them all. A new entry, a notice with no ids, or an org with ids turned off still reads the collection.
  - **orchestration:** the board's task-list view (`taskToolViews`) answers a board notice with just the named tasks' rows and the rest of their follow-up chains.

  Docs: the Views page FIX-2623 adds at release (answering for the rows that changed: `ctx.view.changed`, `ctx.view.partial`, the never-reorder rule, the development check), apps/docs/guides/realtime.md (what a screen re-reads on a notice with ids), packages/core/README.md (`ctx.view`), packages/client/README.md (`client.view`'s `changed`, `ViewResult.partial`), packages/react/README.md (`useResource` re-reads named entries)

- c36ffa0: Views: a block a screen watches, at the scope its data lives in, with no session at user or org scope (FIX-2623).

  - **core:** `defineView({ scope, block, inputSchema?, key?, description? })` declares a view, and `defineFlow({ views: { name: view } })` installs it. `scope` is `"session"`, `"user"` or `"org"`. The block must declare an `outputSchema`; `defineView` refuses one that doesn't (or declares `z.any()` / `z.unknown()`), so `ViewOutput<typeof view>` is the answer's type and never `unknown`. `ViewInput<typeof view>` is its input. With `key: (row) => string` the answer is a list whose rows have distinct string keys. `defineFlow` refuses a `views` entry `defineView` didn't make.
  - **engine:** `POST /api/flows/:flow/views/:name` runs a user or org view and `POST /api/flows/:flow/:sessionId/views/:name` a session view, each with `{ input }`, answering `200 { output, topics }`. A user or org view runs with no session: none is loaded, made or stored, the caller's user and org come from the flow's own sign-in, and a block that reaches for `ctx.session` fails the call with `422 view_no_session`. A session view runs on a session that exists and can't make one. A view writes nothing (`409 read_only`) and calls no model: a generator, or any model the view resolves, fails the call with `422 view_model_call`. Compute a model's answer in an action and read it in the view. A read no change topic covers (the request host's liveness read) fails the call with `422 view_unrecorded_read`.
  - **engine:** `topics` names the change topics of what the view's run read (the session's, the user's, the org's), deduped and sorted. The engine records the reads; nothing about a view's dependencies is declared. Listen to those topics with `client.subscribe` or `client.live` to stay current.
  - **engine:** once any flow you register declares a view, every resource write publishes a change notice on its scope's topic, whichever flow writes it, so a view's watcher hears a change to anything the view read.
  - **engine:** a flow's `reads` now run through the same runner, so a read also refuses a model call.

  Docs: packages/core/README.md (`defineView` and a flow's `views`; `ViewOutput` and `ViewInput`; the output-schema rule; `key`), packages/engine/README.md (the two view routes, their answer and refusals, the publish rule once a host has a view), a new apps/docs page "Views" (what a view is, the three scopes, no session at user or org, no writes and no model calls, `topics` and staying current, keyed rows), apps/docs/docs/api/core.md and apps/docs/docs/api/engine.md (the same, as reference). The read and `derived` pages retire when reads and `derived` are removed, in a later release.

- 23bac7e: A view's watcher reads again only on a change to what the view read, and a task board's view re-reads only the tasks a change named (FIX-2625).

  - **engine:** a view's answer adds `hears`: for each of its topics, the kinds of change that may touch what its run read and, for a resource, the storage roots a change's path must fall under. A write to another resource of the same scope, or a run's own bookkeeping, no longer wakes it. A user-scope collection entry's change notice now names its collection's root (the static prefix of its pattern), never the entry's key, so a screen of another user resource can skip it.
  - **core:** new type `ViewHearing`, the shape of each `hears` entry: a topic, its `kinds`, and for a resource its `paths`.
  - **client:** `ViewResult.hears` carries it (`ViewHearing[]`), and `watchView` (and so `useView`) reads again only on a notice it admits, through the same path rule `client.live` uses. An answer from a server that sends no `hears` reads on every notice under its topics, as before.
  - **react:** a session collection list (`useResourceCollection`, `useResourceCollectionList`) reads once for one change. It holds each change signal (a named change, its count moving) for 50 ms and reads once after the last, and at least every 250 ms while signals keep coming. A list now shows a change up to 50 ms later than before.
  - **orchestration:** a view that reads a task board through its task collection hears the board's own notices, which name the tasks that changed, and no longer hears its ledger's notices on the user topic, which can't. Every write to a task ledger publishes the board notice.

  Docs: the Views page (what a view's watcher reads again on), apps/docs/guides/realtime.md (a user-scope entry's notice names its collection's root; a board view hears its board's notices), packages/core/README.md (`ViewHearing`, the shape of a view answer's `hears`), packages/client/README.md (`ViewResult.hears`)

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

### Patch Changes

- 091a1dd: A schedule can run every fire in one session: `session: "per-schedule"` on a schedule, or on `createResourceCollectionScheduleResolver` for every row it resolves, and the flow's `session.retention` caps that session's history; leaving it out (`"per-fire"`) keeps one one-off run per fire (FIX-2886). The session's id is derived by the framework under the reserved `fsd-schedule.` prefix: only the scheduled dispatch creates it or runs in it, its owner can list and read it, and retry, continue and resume refuse a request in it. A fire in it can't stop for a user or wait: the stop fails the fire and a wait answers `wait_unavailable`, so a schedule whose fires stop or wait keeps `"per-fire"`. Workforce's subscription poll now keeps one session per poll, with a day of history.

  Docs: apps/docs/docs/server/scheduled.md (new section "Where a fire runs", after "Overlap policy"), apps/docs/docs/server/schedule-index.md (the resolver's `session` option), packages/scheduled/README.md (the option in the resolver's table)

- a27cf26: A task board open for one conversation no longer re-reads when a task is filed in another conversation of the same user (FIX-2750).

  - **contracts:** `WireNotice` gains an optional `partition`: on a `board` notice for a row added to a partitioned ledger, an opaque key for the partition the row went into. `ViewHearing` gains an optional `partitions`, the keys of the partitions a view's run read. `hearsNotice` skips a `board` notice whose `partition` the answer didn't read. A notice with no `partition`, or an answer that lists none, hears every board notice, as before.
  - **engine:** the push socket and the view route send a partition only as an HMAC-SHA256 key under the router's push secret, over the tenant and the partition. A key names no session and can't be matched by hashing guessed ids. Every process behind one address must share the push secret (`FSD_PUSH_SECRET`, or `serve({ pushSecret })`), which tickets already require. A host with no push names no partition in its answers. When the push secret changes while a socket is open (`secret: () => string`), the socket sends a `resync` on its topics before the first key made under the new secret, so every open view reads again.
  - **orchestration:** a partitioned task ledger (`partitionBy`) names its partition on each row-added notice and on each board read, so a conversation board hears only its own conversation's new rows.
  - **client:** a `partition` on a socket frame that isn't a string is dropped; the notice is kept.
  - **store-postgres:** the Postgres bus carries a notice's partition across processes, and drops it with the ids when the payload is too large.

  Docs: apps/docs/docs/api/client.md (the `onChange` notice can carry `partition` on a `board` notice: an opaque key to compare, never a session id)

- 77a6c9b: A task board's view now shows a row filed from a session it hadn't seen yet, and an org board's view no longer names other members' sessions (FIX-2625).

  - **orchestration:** every row added to a resource-backed task board publishes a board notice on the board's own scope topic (the session's, the user's or the org's). A board view hears it, so a row filed from another session or by another member shows without a reload. On the user topic the notice names no task.
  - **engine:** a view that reads an org-scope task board hears the org topic only: the board's notices for added rows, and its ledger's own change notices. Its answer's `topics` and `hears` no longer name the sessions rows were filed from. A session- or user-scope board still hears the sessions its rows were filed from, and now also the board's notices for added rows on its scope topic.

  Docs: apps/docs/guides/realtime.md (what a board view hears, by its ledger's scope)

- fe85f56: The Error Reporter keeps a history of what it saw and what it did, and workers can read it with the general resource tools (FIX-2793).

  - **workforce:** every occurrence the reporter takes in (past a report's five kept occurrences, and a held request by its task) and every status change of a report (with the issue's identifier and link once filed) is written to an hourly history in the reporter's own `error-reports` collection, at most 250 entries an hour (the rest counted as cut), kept 90 days. A new read-only collection, `defineErrorHistoryCollection({ reporter })` (resource name `ERROR_HISTORY_RESOURCE`), shows it as one record per report a day at `error-history/<YYYY-MM-DD>/<ref>`: its title, status in words, counts, task ids, issue and entries. It is `llmReadable`, so `searchResources` (narrow by day with the prefix `error-history/<YYYY-MM-DD>`) and `readResourceContent` reach it. The operator reads every report; a user reads only reports of their own failures, and other reports read as unknown. `ErrorReporter` gains `readHistory(days)`.
  - **core / engine:** `readResourceContent` reads a record of a projected collection that opted in with `llmReadable`, by the uri `searchResources` returned; a projected ref carries the collection's `config.llmReadable`.
  - **shift-manager:** the DevTeam's Shift Coordinator and error-reporter answer "what was reported, and was it filed?" by searching and reading the error history themselves.

  Docs: packages/workforce/README.md (Error Reporter: the history and `defineErrorHistoryCollection`), packages/core/README.md (`readResourceContent` over projected collections), packages/shift-manager/README.md (asking what was reported)

- 091078d: A failed turn's reason reads as plain text. When a thrown error's message carries terminal colour codes, as the AI SDK's "Unauthenticated request to AI Gateway" error does when no gateway key is set, the engine removes them as it normalizes the error, so the turn's `error` item, the request's recorded error and every surface that shows them get the words without the codes (FIX-2558).

  - **engine:** `normalizeError` strips ANSI colour and style codes from the message of the `FlowError` it returns, on every path (a plain throw, a thrown `FlowError`, a classified AI SDK error). The original error, kept as `cause`, is unchanged.
  - **engine:** the `details.cause` of a failed `block_trace` and of the terminal `error` item now leaves out only the layer the engine itself adds around a plain throw. A `FlowError` you throw always shows its own `cause`, even when the cause's message is exactly the same as yours. Before, that one case lost a level.
  - **core:** `stripAnsi(text)` is exported from `@flow-state-dev/core/helpers`: the text with its ANSI control sequences removed, colon-form colour codes (`ESC[38:2::255:0:0m`) included.
  - **workspace:** the output tail of a checkout command (`runCheckoutCommands`) uses the same helper, so colon-form colour codes no longer stay in it.

  Docs: packages/core/README.md (Helpers section: a `stripAnsi(text)` entry beside `toError`)

- f89e8a5: The SQLite and Postgres request stores no longer keep a finished request's items in memory for the life of the server (FIX-2676).

  - **store-sqlite, store-postgres:** while a request runs, the store remembers what it last wrote for each item so the next write carries only what changed. That memory is now dropped once the request's run has ended, however it ended. Before, writes after the terminal status (`request.onFinished`, side-chain work, request-end hooks, the observer's own trace with trace observability on) or a failed terminal write left a serialized copy of the request's whole item log behind.
  - **engine:** `RequestStore` gains an optional `releaseItemTracking(requestId)`. The runtime calls it once the last live run of a request in the process has ended. A custom store that keeps per-request item state in memory implements it to drop that state; a store that keeps none omits it.

  Docs: packages/engine/README.md and apps/docs custom-store pages, if they list the `RequestStore` methods: add the optional `releaseItemTracking`.

- 44b199d: FIX-2805: Every host now refuses to serve an app that still trusts `body.userId`, on any `NODE_ENV`, including when it is unset. `serve()` throws before listening on a non-loopback host, and a flow registered after that still gets a 500. Lambda, Next, and Vercel do the same on each request. The 500 body is `Internal server error`; the flow kinds are logged once. A loopback bind (`127.0.0.1`, `localhost`) is unchanged. `allowUnauthenticated: true`, and `fsdev serve` / `fsdev dev --allow-unauthenticated`, is the override.

  A network `serve()` initializes stores before the port opens, so `/healthz` is not up during that cold start.

  Docs: packages/node/README.md (the quick start `await serve(flowState)` and `await serve(flowState, { pushSecret })` throw on the default host `0.0.0.0` unless every flow has a resolver or the call passes `host: "127.0.0.1"` or `allowUnauthenticated: true`; the network-bind section should say `serve()` runs the check itself, keeps checking after `register()`, and that Lambda, Next, and Vercel return a generic 500 with the kinds only in the log), apps/docs/docs/server/host-adapters.md (`await serve(flowstate, { basePath: "/flows" })` needs a resolver or a loopback host), apps/docs/docs/configuration/client.md (the `serve(flowstate, { basePath: "/flows" })` comment, same), apps/docs/guides/deployment.md (a hand-written `serve()` runs the same guard as `fsdev serve`), apps/docs/guides/realtime.md (`serve(flowstate, { pushSecret })` needs a resolver or `host: "127.0.0.1"`). `apps/docs/docs/workforce/overview.md` already sets `resolvePrincipal`, so that `serve(flowState, { port: 3000 })` sample keeps working.

- cf185b3: FIX-2807: Reject empty or non-string secrets in HMAC, webhook, HS256 JWT and push helpers. Static secrets fail at construction; lazy secrets fail when resolved. Push still generates a random key when the secret option is omitted, but explicitly invalid values throw.
- 3973e1f: An idle view stops re-reading on changes that can't touch what it shows (FIX-2695).

  - **client:** `client.live` with `topicsFromResult` now applies a result's `hears` (a view's answer, from `client.view`): a notice under the answer's topics that its hearings don't admit reads nothing. `LiveResult` gains an optional `hears`. Before, only `useView` applied it; a screen that passed `client.view`'s answer to `client.live` re-read on every notice under the topics, including each chunk of a reply streaming in the session.
  - **client:** when a live read's answer names new topics, it subscribes them before it lets go of the old ones, so a client whose only subscription is that live read keeps its socket instead of closing it and opening another.
  - **engine:** a view that reads a session's state hears only that session's `state` notices. A reply streaming in the session (`items`, `request`) and a request stamping the session record (`run`) no longer wake it. A view that reads the session itself (its items, metadata, window or journal, or another session through the request host) still hears every kind but `resource` and `board`.
  - **engine:** `publishScopeChange` is exported from `@flow-state-dev/engine/host`, for a host that writes a scope's state outside a run.
  - **fsdev:** `fsdev run --seed-session` on an existing session publishes a `state` notice on that session, so a live view that read its state reads again.

  Docs: none for users beyond the client reference's `client.live` entry (`hears` on a `topicsFromResult` result), if it lists `LiveResult`'s fields.

- a63b662: A view of a session task board shared to its lineage (`sharedToLineage`) now shows a row another session in the lineage files after the view opened (FIX-2733).

  - **engine:** on a host with a view, a row added to a lineage-shared session board also publishes a board notice on the session owner's user topic, narrowed to the board and naming no task, where a lineage-shared resource's write already publishes. A view of such a board hears `board` notices on that topic, so its answer's `topics` and `hears` include the user topic. A session board not shared to its lineage publishes on the running session only, as before.

  Docs: apps/docs/guides/realtime.md (what a board view hears, by its ledger's scope)

- 74a7b9d: What you read from FSD no longer names our internal issue tracker (FIX-2453). Editor hovers in every package, error messages and UI copy say what the code does instead of pointing at a ticket you can't open.

  - **engine:** the store conformance suites (`createSessionStreamConformanceTests`, the request-store suite) drop the ticket suffix from their test titles, so an adapter's test report reads the behaviour under test. The error for two collections that share a storage prefix with conflicting isolation flags no longer ends in an issue id. No behaviour changes.
  - **harness-manager:** the refusal for a malformed issue (`TRACKER_ISSUE_REFUSED`) uses `ENG-142` as its sample key.
  - **shift-manager:** placeholder copy for surfaces that are not built yet says it arrives in a later release instead of naming an issue.

  Docs: not yet rewritten; /release-docs rewrites these, since this PR may not edit them. packages/core/README.md (the `keyedRouter` entry cites BP-013 and the `assertStrictCompatible` note cites BP-016: state each rule instead), packages/patterns/README.md (the workers section cites BP-011 and BP-013: say no handler wraps the worker and adapters connect inside the router), packages/harness-manager/README.md (two places) and apps/docs/docs/orchestration/harness-manager.md (the sample issue key `FIX-2165` becomes `ENG-142`, the neutral key the refusal text and JSDoc now use).

- 42980e4: A view that reads another of the user's sessions with `sessions.read` now reads again when that session is created or deleted, and no longer each time one of its turns starts or ends. A board view that names its conversation no longer reads again while a reply streams there (FIX-2773).
- 2e7c92f: A long-running server on Node 22 no longer grows and slows with every request it runs (FIX-2643). Each request made two `AsyncLocalStorage` instances; on Node 22 a used one stays in a process-wide list for good, and every later `await` in the process walks that list. A server that had run a few thousand requests spent seconds on work that took milliseconds at start. Requests now share one storage per process. Nothing to change in your code.

  Docs: none (no public surface changes).

- 18adad9: A session's request list says whether the server runs each request again when the caller retries it (FIX-2853).

  - **engine:** each entry of `GET /sessions/:sessionId/requests` carries `retryable`, the retry route's own rule with the host's `publicReentrySources`: the same answer a session's turns carry. A request a notification started is `false`, so a screen offers no Retry that the server would refuse.
  - **client:** `SessionRequestSummary.retryable?: boolean`, so `useSession`'s `latestRequest` carries it. Absent from a server that predates it; read absent as not retryable.

  Docs: apps/docs/docs/api/client.md (the `SessionRequestSummary` fields)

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

- 85ca2a3: `GET /api/flows/:flowKind/requests/:requestId/status?include_result_output=true` returns the request's stored action result, read by the request's id, so a caller holding a request id reads what the action answered without listing the session's requests (FIX-2455). The snapshot gains an optional `result` (`output`, `outputNotRecorded`, `error`, `hasOutput`), the same projection `GET /sessions/:id/requests` sends with that flag; `RequestStatusSnapshot` in `@flow-state-dev/core/types` declares it. Without the flag the snapshot is unchanged and carries no `result`.

  Docs: packages/engine/README.md (the read-only status endpoint row: `include_result_output=true` adds the stored `result`, same shape as the session request list), apps/docs/docs/server/connection-resilience.md (the status endpoint step: the optional `result` behind the flag), apps/docs/docs/api/client.md (the `RequestStatusSnapshot` shape gains an optional `result`)

- 91184e2: A stopped request settles the task it works when it ends, not when the task's lease lapses (FIX-2795).

  - **orchestration:** when a person stops a task's own request (the abort route, `ctx.session.stopRequest`), the request ends `aborted` and its task is **cancelled**, with the reason "The request working the task was stopped." The cancel is an ending like any other: rows that depend on the task are cancelled too, and the filer hears it. An answer the request gave before the stop is not taken. Before, the task was meant to fail its attempt, so the work the person stopped would run again.
  - **orchestration:** a person's stop of a later request admitted for a task (a steer's turn, a notice) fails nothing and cancels nothing, and its own answer is never taken. The steers it read are given back for the next turn. The task is then checked as it stands now: it waits again on what still holds it, or it owes a steer's turn.
  - **orchestration:** when nothing holds the task any more (its filed work ended under the stopped turn, say), a stopped later turn can now let the task complete on the answer its own request gave earlier.
  - **orchestration:** a stop from inside the process (`abortRequest(id)`, such as a host's shutdown) ends the request `interrupted`, and its attempt fails at once, so the task is free for its next claim, or fails if it has no attempts left. Before, the task stayed `in_progress` until its lease lapsed, and a durable continuation of the interrupted request could still settle it on the same attempt. Now that continuation finds its claim gone and writes nothing on the next attempt's row.
  - **orchestration:** `RecorderKind` gains `"cancel"`, the recorder named on a recorder-failure report when the cancel a stopped request owes its task fails to write. A `switch` over every kind gets a new case.
  - **core:** `onRequestEnded(ctx, hook, options?)` and `RequestEndSeam.add(hook, options?)` take `RequestEndHookOptions` (`{ writesOutliveAbort?: boolean }`, exported from `@flow-state-dev/core/internal`). A hook added with `writesOutliveAbort: true` keeps its resource writes when the request was stopped. Off by default.
  - **engine:** the request-end registry runs a hook added with `writesOutliveAbort` with its writes not stopped by the abort. A registry built without a way to do that refuses such a hook when it is added, rather than run it as any other.

- ee91375: A client's resource write no longer makes every open session list read again (FIX-2864). The write runs in a session no listing shows, so its writes no longer publish a `run` notice on the user's topic. `useSessionList` and `FlowNavigator` read again only for a change a list can show: a session made, titled or deleted, or a request in one starting or ending.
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

## 0.5.0

### Minor Changes

- 531bf32: A task board's change reaches every open view of the board, from whichever session or process settles the task (FIX-2429).

  - **orchestration:** every change to a board built by `getOrCreateTaskCollection` also publishes a `board` change notice on the topic of the session that filed the row (`Task.filer`, else the ledger's legacy filer, else the running session), narrowed to the board's `collectionId`. A screen subscribes `topic.session(conversationId, { resource: "tasks" })` and reads again. Nothing to wire: the `task-change` item is unchanged. The board's `listTasks` action (a client's read, not the model's tool) also answers each row's `updatedAt`, so a client holding a row from two sources keeps the newer.
  - **engine:** the block context carries the seam that publishes a board notice on the running request's bus, under its tenant, with the request as `origin`.
  - **react:** **Breaking for a hand-built client slice:** a live `BoardList`'s `client` takes `subscribe` in place of `sessions.stream`. A client from `createClient` works as before. The list now hears a task that settles in another session or process, never wakes on a reply streaming in the session, and reads every 3 s where push can miss a change. `useSubscription` takes `client`, for an app that builds its own client, and hands `read` an `AbortSignal` that aborts when the subscription ends.
  - **core / contracts:** `ChangeKind` gains `"board"`; `publishBoardChange` and `BOARD_NOTICE_SEAM` (framework-facing) in `@flow-state-dev/core/types`.
  - **shift-manager:** the conversation's task panel and task cards read on board notices; they keep their 3 s timer only while a task is open, and only where push can miss a change.

- a1386ea: A list of sessions stays current, and each row says whether its session needs you (FIX-2411).

  - **engine:** every write to a session or a request, except items and state field deltas, also publishes a `run` change notice on the owner's user topic, so a screen subscribed to `topic.user()` hears a session it doesn't list yet: created in another tab, by a script, or by `fsdev run`. `GET /sessions?include=status` adds `requestStatus` to each row: the status of the session's latest request, where one still running or stopped wins over a later one that ended, and, for a stopped one, `requestWaitsForUser`: whether it waits for the user or on other work. `include` takes a comma-separated list, so `include=dispatch-runs,status` combines both.
  - **client:** `sessions.list({ include })` takes `"status"`, or an array of includes. `SessionSummary` gains optional `requestStatus` and `requestWaitsForUser`.
  - **react:** new `useSessionList({ flowKind | flowId, includeDispatchRuns?, includeStatus?, enabled?, client? })` reads a flow's sessions with their state, again on a `run` notice on the user's topic and when the page becomes visible. `FlowNavigator` reads its open leaves through it, so its session rows are live when the client passes `subscribe` (a narrowed client without it reads once per opening, as before), and each row draws a state mark (running, waiting on you, waiting on other work, interrupted, failed, incomplete) and how long ago it changed. `sessionLabel`, `sessionRowState` and `sessionAge` are exported for a host that draws its own rows.

- f1e6315: Resource collections can declare field indexes and look rows up by them with `findBy` (FIX-2532).

  - **core:** `defineResourceCollection` takes `indexes: { name: (key, state) => value }`, or `{ version, value }` to version an index. `ResourceCollectionRef` gains `findBy(index, value)`, which returns the matching instances in key order. New types `ResourceIndexDeclaration`, `ResourceIndexFunction`, `ResourceIndexValue`. `findBy` is a required member of `ResourceCollectionRef`, so a hand-written object typed as one (a test double, a partition view) needs it too.
  - **engine:** the stores `createFlowState` resolves, and those a router built with `createFlowApiRouter` resolves, write every resource row with the entries of every registered index whose scope and pattern match it. On SQLite and Postgres `findBy` reads the index, building it from the collection's rows on the first lookup in each scope; on the memory and filesystem stores it scans. Registration refuses one index name at two versions on collections in one scope whose patterns can match the same keys. `FlowRegistry` gains `indexedCollections()`. `createFindByConformanceTests` in `@flow-state-dev/engine/testing` runs the shared `findBy` cases against a store registry.

- 45c158b: Resource state stores can keep index entries, so a collection can later be looked up by a declared field without reading its rows (FIX-2532, first of three changes).

  - **engine:** `ResourceStateStore.set` takes an optional sixth argument, `{ indexEntries }`, and the store may have an optional `indexes` member (`state`, `beginBuild`, `completeBuild`, `findKeys`). New types: `ResourceIndexEntry`, `ResourceStateSetOptions`, `ResourceIndexBuildState`, `ResourceIndexBuildEntry`, `ResourceStateIndexes`. Both are optional, so an existing adapter or test double still type-checks and behaves as before. `createResourceStateStoreConformanceTests` takes `indexes: true` to run the index cases against a store that implements them. The memory and filesystem stores implement no index verbs.
  - **store-sqlite / store-postgres:** implement the index verbs, with two new tables, `resource_index` and `resource_index_built`, created on open like every other table. Every resource write now also maintains them in the same commit, so **a database opened with `skipSchemaInit: true` must have had `initializeSchema` run against this version first**, or resource writes fail. On Postgres a successful `set` then runs one more statement that clears build markers its write could not see, so it costs one extra round trip.

- bc65135: A live view hears other sessions' changes to the user and org state and the resources it reads (FIX-1506).

  - **engine:** a session, user or org state write, and a write to a resource a client can read, publishes a `state` or `resource` notice on its scope's topic once it lands, from any run, with or without a stream, naming the request that made it. The resource routes publish the session's topic too.
  - **react:** `useSession(id, { live: true })` subscribes its session, user and org topics: a state notice reads state again without the item history, a resource notice makes the resource hooks read again, and a notice from the view's own request is skipped. `Roster` and `BoardColumns` take `live` and read their collection again on another session's change to it.
  - **contracts:** `ChangeKind` gains `"state"` and `"resource"`; a `switch` over it that lists every kind needs the two new cases. `getPatternPrefix` is exported from `@flow-state-dev/contracts/helpers` (still re-exported from `@flow-state-dev/core/types`).

- da4a4bb: A worker's conversation can follow a thread on an outside service, and hears each event on it once, as a message from `service:<provider>` (FIX-2534).

  - **workforce:** `subscriptionTools({ providers })` gives the `subscribe` and `unsubscribe` tools; `defineSubscriptionServiceFlow({ kind, provider, installation, trustedBots?, capPerHour? })` builds a provider's service flow, which routes each event through five code screens (`sender`, `own`, `labels`, `words`, `allow`) and delivers once per conversation, under the subscribing session's tenant. A subscription ends on `unsubscribe`, when the thread it follows closes (a PR's closing leaves a subscription to its repository running), or when the task whose session made it fails or is cancelled. See the README's Subscriptions section.
  - **engine:** `fireOwnerRunThrough(host, run)` starts an internal entry as the user whose stored row it names, only when the row is there, names the same org and tenant, and isn't `enabled: false`; `routeServiceEvent(host, …, { concurrency? })` runs a service flow's entry, reads the owner runs it names, and fires them a few at once, recording each one's failure. `resolveSharedUserCellKey(userId, orgId, flowKind)` is the storage key both read a user's shared rows at.
  - **core:** `subscriptionEventSchema` / `SubscriptionEvent`, the normalized event a webhook or a poll maps into.

- 5f569fd: A task's session tells what a person said from what the task was handed (FIX-2574, FIX-2575).

  - **core / engine:** an action's `userMessage` can return `{ text, metadata }`. The echo is still the request's `user` line, and it carries `metadata` for a client to read. A plain string works as before.
  - **orchestration:** a steer from a person (sent from a screen, or a coding review's request for changes) now shows in the task's session as a `user` line with their words alone, not as an assistant line reading "Message from the user: …". A filer's or the board's steer reads as before. **Breaking:** `showTakenSteers` is now async; await it.
  - **workforce:** a task request's opening `user` line (the task as filed, or re-queued with its steers) is marked as the task's brief. Read it with `taskBriefOf(item)` from `@flow-state-dev/workforce/browser` to draw it as a brief, not as the person's line.

- 844a4f9: Screens can read again when something they show changes, without polling on the Node host (FIX-2428).

  - **client:** `fsd.subscribe(topics, { onChange, pollIntervalMs? })` calls `onChange` with the notice that woke it (`{ topic, kind, origin? }`), or `null` for a connect, a reconnect or a timer tick. Build topics with `topic.session(id)`, `topic.user()` and `topic.org()`, now exported from the client too. On a host with push, one WebSocket per client carries the notices, signed in through the client's fetcher; elsewhere `onChange(null)` runs every `pollIntervalMs`. `FlowCapabilities` gains `push`. **Breaking:** `fsd.stream()` is removed. It never worked (the server answered 501); use `fsd.subscribe()`. `UserStreamOptions`, `UserSSECallbacks` and `UserStreamHandle` are removed with it. Migration: replace `fsd.stream({ onResourceChanged, onScopeStateChanged, ... })` with `fsd.subscribe([topic.user(), topic.org()], { onChange: () => reread() })`, and read what you show in `onChange`. A notice carries no rows, so the read is what tells you what changed.
  - **react:** `useSubscription(topics, read, { pollIntervalMs?, enabled? })` runs a screen's read again on a change, one read in flight and one waiting.
  - **node:** `serve()` serves the change-notice WebSocket at `<basePath>/users/:userId/stream`. New options: `push` (default `true`) and `pushSecret` (default `FSD_PUSH_SECRET`, then a random key), which every process behind one address must share.
  - **engine:** `GET /capabilities` answers `{ userStream: false, push }`. `POST /users/:userId/stream` checks each topic with its scope's read check and answers a short ticket for the granted ones; a refused topic is left out, as a missing session is. `GET /users/:userId/stream` answers 426 instead of 501. `enablePushDelivery(router, { secret? })` turns push on for a host that serves the socket.
  - **contracts / core:** the push wire types (`PushCapability`, `PushMintAnswer`, `PushServerFrame`, `PushClientFrame`, `WireNotice`). **Breaking:** the user-stream event types `UserStreamEvent`, `UserEventBase`, `UserResourceChangedEvent`, `ResourceContentUpdatedEvent`, `ResourceContentCreatedEvent`, `ResourceContentDeletedEvent`, `ScopeStateChangedEvent`, `UserDebugEvent` and `UserPingEvent` are removed; `StreamEvent` is `RequestStreamEvent`.

### Patch Changes

- 05a7022: An action's optional `taskOf(input)` names the task a request is for, and the request's user message and items carry it as `taskId`; Workforce's built-in doors take an optional `taskId` through `doorTask`, and the inventory row says so as `doorTakesTask` (FIX-2422).
- 4d3f49e: The default in-memory change bus now reports `crossesProcesses: true`. It is the bus for an app that runs as one process, where every change is made where its subscribers are. On it, an open session stream no longer reads the store once a second, and a client subscription with `pollIntervalMs` stops its fallback timer while its socket is open. Updates arrive on change notices instead. An app that writes its stores from several processes needs a bus that crosses, such as the Postgres bus that Postgres stores fill by default. On the in-memory bus, a change written by another process (a second server on the same SQLite file, or `fsdev run` / `fsdev chat` writing the file a running `fsdev dev` serves) reaches an open page only at its next read (FIX-2545).
- 46e4297: A turn that runs while another request in its session waits on a call (`dispatcher({ wait: true })`) now reads that request's history as far as it got, its settled items plus a line naming what it still waits on; a request stopped for its user or waiting on a task stays out (FIX-2279).
- d3eaa00: `postgresStores` now backs the `bus` slot, so on a host with more than one process over one Postgres a session view open on one process sees a change saved on another as soon as it is saved, and an idle view costs the database nothing. Each process with an open view holds one listening connection from `liveTailPool` and pings itself through it every 2 s; it reports `crossesProcesses: true` only while the ping comes back, so behind a transaction pooler (or after a silent drop) views keep the once-a-second read, and the process logs one warning naming the fix (a `liveTailPool` on a direct connection string). `createPostgresStores` returns the bus as `registry.bus`, and `close()` hands its connection back before ending the pools. Without a tail pool (`liveTailPool: null`, `{ pool }` without one, `{ executor }`) the bus stays in process. In `@flow-state-dev/engine`, `withChangeBus` now refuses stores that already publish to a different bus instead of publishing to both, a write's notice reaches subscribers one microtask sooner, and a notice that can't be assembled is debug-logged (FIX-2427).
- 65ee4c5: Scope state reads with its schema's defaults (FIX-2554).

  `ctx.session.state`, `ctx.user.state` and `ctx.org.state` now hold the default of every defaulted field of the flow's scope `stateSchema` that the stored record lacks, as their `z.infer` type already promised: on a fresh user or session, on a record stored before the field existed, and after a concurrent write. Only missing values are filled in; a stored value is read as stored, and keys the schema doesn't declare are kept, so another flow's fields on a shared user or org record survive. The `/state` projection's `clientData` and the session listing read the same way. A `?? default` fallback on a field the flow's schema defaults can go. A block's or capability's own `sessionStateSchema` still only types `ctx.session.state`.

  An `incState` or `pushState` on a field the stored record lacks builds on the field's default (`count.default(10)` plus 1 is 11), not on the store's empty start.

  `hireWorkforce` refuses a worker flow registered as a manager or coordinator whose session `stateSchema` doesn't default the fields its board and delegates read (`delegates`, `fallback`, `taskNotices`, and a coordinator's rounds). Declare `session: installation.session(board.sessionStateShape)`.

- Updated dependencies [531bf32]
- Updated dependencies [05a7022]
- Updated dependencies [c67aa49]
- Updated dependencies [f1e6315]
- Updated dependencies [da4a4bb]
- Updated dependencies [5f569fd]
- Updated dependencies [844a4f9]
  - @flow-state-dev/core@0.5.0

## 0.4.0

### Minor Changes

- e0daf6e: Stores profiles take a `bus` slot: a change bus that carries notices that something under a session, user or org changed (`ChangeBus`, `ChangeNotice`, `BusTopic`, `createInMemoryBus`). Every request and session write publishes on its session's topic, through `withChangeBus`, which `resolveStores`, `createFlowState`, `runAction`, BullMQ's job processor and `fsdev run` / `chat` apply. The session stream (`GET /sessions/:id/stream`) now reads when a notice wakes it, at most once a second; on a bus that crosses processes it reads nothing while the session is idle. The in-memory bus, the default and the only one that ships today, keeps the once-a-second read as well, so nothing changes for a deployment that sets no `bus`. A `bus` adapter declares `"bus"` in its capabilities and resolves `{ bus }`. `@flow-state-dev/contracts` (re-exported by core) adds `ChangeKind` and the wire topic constructors `topic.session(id)`, `topic.user()` and `topic.org()` (FIX-2426).
- 7d92efe: A harness run reported without a `runId` gets a `settled_…` id when the request counts it. Request-end hooks, `readRequestSpend`, and a continuation that recovers the run from the log all see that same id. A request's record now carries its harness runs across a suspension or an interruption (`spentHarnessRuns`), as it already carried model calls. The new `readRequestTotalSpend(ctx)` reads everything the request has spent across all its runs, so a record of the whole request, such as a harness turn, reads the same after a resume (FIX-2398).

### Patch Changes

- b9e6dd0: Stopping an `interrupted` request that no gate holds now ends it `aborted`: `POST …/abort` answers 204 instead of 409, and the request leaves `requests.interrupted()`. `@flow-state-dev/client` exports `interruptedBySession(requests, { actions })`, which groups what `requests.interrupted()` returned by session, oldest first, keeping only the named actions (FIX-2377).
- 9a355b2: `@flow-state-dev/react` exports `useInterruptKeys`, `createInterruptKeys` and `interruptChordLabel`, a keyboard stop for long-running work. One Esc never stops anything. A second Esc within 1.5 s does, and so does Cmd/Ctrl+. at once. An Esc typed in a text field, or one already used to close a dialog, never counts (FIX-2413).

  `@flow-state-dev/engine`: the request status route's `completedAtMs` is now set for aborted and failed requests, from the time they stopped. It was set only for requests that completed. A replayed or resumed stream's terminal event for an aborted request is now dated when the request was aborted, not when its record was last written.

  `@flow-state-dev/shift-manager`: one Esc on a task no longer interrupts its run. Press Esc twice or Cmd/Ctrl+. instead. Esc in the composer is the composer's. An interrupted run now says when it stopped.

- 387bee2: A durable sequencer saves its state at a suspension, and restores it before the resumed step runs. A `patchState` a step makes before `ctx.suspend()` or `ctx.suspendForUser()` is now kept across a restart, and the re-run of that step reads it. Sequencer-state writes the step made before the pause (including `incState` and `pushState`) apply once: when the re-run reaches the pause, the sequencer's state is set back to what was saved there, and writes after it apply as usual. A request that was already parked before this change resumes as it did before (FIX-2444).
- 6c4a3b3: A conversation's line about a task now says which task it is, as data, so an app reads it without parsing the words (FIX-2378).

  - `ctx.emit.message(text, { metadata })` attaches `metadata` to the message item. Clients read it; the model never sees it. `EmitMessageOptions` is exported from core.
  - Orchestration adds `noticeMetadata(notice, task)` and `parseNotice(item)` beside `noticeText`. `parseNotice` returns the task, its ending, title and what came back, and still reads lines stored before this from their words.
  - Workforce marks every task line it emits, and a delegate's answer carries the worker and the task it answered. Read it with `delegateAnswerOf(item)`, from the root or `./browser`.

- Updated dependencies [e0daf6e]
- Updated dependencies [151309c]
- Updated dependencies [824ce87]
- Updated dependencies [7d92efe]
- Updated dependencies [387bee2]
- Updated dependencies [6c4a3b3]
  - @flow-state-dev/core@0.4.0

## 0.3.0

### Minor Changes

- 92b2b70: A conversation longer than its history window can keep what it said before the window (FIX-1613). `utility.historySummary({ summarize })` returns a `capability` for the generator that answers and a `fold` step to run before it: the fold writes the turns about to leave the window into a running summary, the capability hands that summary to the model and starts the generator's history after it. A capability preset may now declare `history` (a query added to that generator's history reads; generators only). The engine records `historyStart` on a request when earlier turns are out of view, exposes `ctx.session.window`, `ctx.session.items.turns()` and `history({ afterRequestId })`, and the client's request summary carries `historyStart`. Workforce's `defineAgentWorkerFlow` takes `beforeAnswer`, a block run before the worker answers.
- 5d31955: A flow can declare `reads`: blocks an app runs on a session to look at something the flow computes, stored nowhere. The engine serves them at `POST /:flowKind/:sessionId/reads/:readName`, answering `200 { output }` with no request record and no concurrency slot; any write a read's block tries is refused with `read_only`, and another user's session answers 404 as the action route does. The client calls one with `flow(kind).read(name, input, { sessionId })`. Orchestration adds `taskToolReads(collectionId, resolve)`, the `listTasks_<suffix>` listing as a read, and Workforce's coordinator and agent-worker flows now serve `listTasks_tasks` as a read, so an app polling a conversation's task board no longer stores a request per poll. The action of the same name is unchanged (FIX-2286).
- e2c190e: A running coding turn can take a message mid-turn (FIX-2254). Core declares the optional harness hook `onSteerable(steer | null, ctx)` (`HarnessSteer`, `HarnessSteerHook`): a harness whose run can take a line calls it with a `steer` that answers `"delivered"` or `"refused"`, and with `null` when the turn is over. `cursorAgent({ onSteerable })` offers Cursor's own run steering on local runs, through the `env` process too. The harness manager hands down `onSteerable` as an optional fifth feed; passed through, a message sent to the task while a step runs goes straight into that step, with no stop, extra step or new attempt. A line the run refuses is taken by the next step, as before.

  `autoResume: false` on an action (core's `ActionCore`, honoured by the engine) keeps a request on it from becoming its session's auto-resume target (`latestRequestId`), so a control sent beside a running request, such as that line, doesn't stop a reloading client from reattaching to the running one.

  Any app can steer a harness turn run in a session: `harnessSteering()` in core keeps each session's offer and builds the `steer` action (`{ taken, live }`), and the client's `sendHarnessLine` and `steerRunningTurn` send a typed line into the running turn, falling back to the next turn when it isn't taken.

- 283fb2a: Cancelling a request now only ever cancels the request whose owner was checked, and `RequestStore.setFieldsIfStatus`'s fifth argument is now that request's expected incarnation, which custom stores must honor (FIX-1654).
- 9f06d39: On a `bullmqWorker` deployment, a declared `queue` or `reject` concurrency policy is now enforced across every web and worker process, for every run: two `queue` runs into one session run one after the other in the order they were accepted, and a `reject` duplicate is refused. If you declared `queue` or `reject` on a BullMQ app and relied on it being ignored there, declare `concurrency: "allow"` on those entries to keep running in parallel. Upgrade workers before the processes that enqueue: a new job taken by an old worker runs once without the policy, and its session can wait up to `leaseMs` (10 seconds by default) before the next run starts.

  A `dispatcher()` delivery into an existing session (`session: { id }`) is accepted on BullMQ and runs under the recipient's policy, where it was refused `external-dispatcher`. A waiting job gives its worker slot back and requeues itself without using an attempt. The lease backend lives on the same Redis (`createRedisLeaseBackend`, new option `leaseMs`). A worker that can't renew the place its running job holds aborts the run's signal at half the lease, and the request ends `interrupted`; a run that honours the signal has ended before another can take the session.

  For custom lease backends, `isMyTurn` may answer `"missing"` (the waiter is re-admitted at the back of the line), `renew` may answer `false` (a running holder is stopped), and a backend may declare `leaseMs`. The engine exports `holdLeasePlace`, `settleUnstartedRequest` and `ConcurrencyLeaseLostError` for adapter workers (FIX-1634).

- 2ffc03c: "Dispatcher" now names only the `dispatcher()` block (FIX-2245). Two other things that shared the word are renamed, with no alias.

  - A task board's rule for which ready task it claims next is a claim order. `TaskDispatcher` is `ClaimOrder`; `fifoDispatcher`, `topologicalDispatcher` and `priorityDispatcher` are `fifoClaimOrder`, `topologicalClaimOrder` and `priorityClaimOrder`; harness-manager's `runOwnerDispatcher()` is `runOwnerClaimOrder()`. The task board's option is `claimOrder` (it was `dispatcher`, which it now refuses by name), and takes the same `"fifo"`, `"topological"` and `"priority"` names.
  - What decides where a flow action runs is a runner. `FlowDispatcher` is `FlowRunner`, `InProcessDispatcher` and `InProcessDispatcherDeps` are `InProcessRunner` and `InProcessRunnerDeps`, `createInProcessDispatcher` and `isInProcessDispatcher` are `createInProcessRunner` and `isInProcessRunner`, and BullMQ's `createWorkerDispatcher` and `CreateWorkerDispatcherOptions` are `createWorkerRunner` and `CreateWorkerRunnerOptions`. The option on `createFlowState`, `createFlowApiRouter` and `createInboundTransportHost` is `runner` (it was `dispatcher`, which they now refuse by name), `WorkerAdapter.createDispatcher` is `createRunner`, and `InboundTransportHost.usesExternalDispatcher` is `usesExternalRunner`.

  The `external-dispatcher` refusal keeps its value.

- b75c1ed: `fsdev run` and `fsdev chat` now run as whoever the app's resolver names (new `FlowState.resolveInProcessPrincipal`, with `source: "cli"` reserved for it), stop with exit 2 before writing anything when that resolver or a seat's pin refuses the terminal (a `--session` owned by another user or organization now also exits 2 instead of 1), and take `--org`/`--user` to name the identity locally (FIX-1551).
- 62133c4: Add the `hold` and `defer` concurrency policies. A `hold` request runs at once and marks its key busy while it runs; it never waits and is never refused. A `defer` request waits until nothing on its key is running or waiting, then runs, so follow-up work for a conversation lands after the current reply instead of beside it. Deferred requests run one at a time, and the wait ends when the request ahead settles, or when a crashed process's place on a shared lease backend expires. At most 32 deferred requests wait on a key per process; the next is refused with the new `ConcurrencyDeferLimitError` (a `ConcurrencyRejectedError`). A deferred request yields to newer `hold` requests for 30 seconds, then waits only for the ones it found. Both policies apply to in-process runs; a run handed to an external dispatcher under either runs as `allow` (FIX-1834).
- 651c87e: On the in-memory backend a `reject` refusal from `host.dispatch` now arrives as `ConcurrencyRejectedError` through the returned handle's `accepted` and `finished` instead of a synchronous throw, so await `accepted` (or `finished`) rather than wrapping `dispatch` in try/catch to observe it, and a caller who does not own the session no longer briefly holds its concurrency key (FIX-1837).
- d5ce1e0: A worker can answer a question from another of the user's conversations without waking it (FIX-2173).

  - `requestHost.sessions.history(sessionId, { limit })` reads a session's finished turns, oldest first, with `asOf` and `running`. Like `sessions.read`, it answers only for the caller's own sessions; anything else reads as `undefined`.
  - `utility.consultSessionHistoryTool()` (core) reads that history under a hard token budget (default 24,000) and answers on one tool-less generator, `intent/utility` by default. It returns a reading as of a time, and writes nothing to the other session.
  - `consultSessionsCapability(installation)` (workforce) puts it on a worker's turns as `consultSessionHistory`, with `of` naming a worker, `{ task }` or `{ session }`. Its `consult` preset is off until a worker's `WORKER.md` names `consultSessions: [consult]`. Set `models: { default, intents: { utility: [...] } }` in `createFlowState` to pick the cheaper model.

- 85b2965: The debug endpoints no longer admit requests without an `Origin` header by default (FIX-1710). `debugAllowAnonymousLocal` now defaults to `false`; opt in with `debugAllowAnonymousLocal: true` on `createFlowApiRouter` or `createFlowState`, or set `FSDEV_DEBUG_ALLOW_ANONYMOUS_LOCAL=1`, and only on a server bound to loopback. `fsdev dev` opts in for you, so the DevTool keeps working there. A self-hosted DevTool page that reads the debug endpoints from the same origin sends no `Origin` header, so it needs the opt-in.
- 6819520: A task board that starts a row on another worker now **dispatches** it; **hand-off** means only passing work that is already under way (FIX-1876).

  - The board's ending for "every remaining row is running in a dispatch run" is now `terminationReason: "dispatched"` (was `"handed-off"`).
  - The row-dispatch block's output is now `{ dispatched: true, taskId, sessionId, requestId, adopted }` (was `handedOff: true`).

  The old exports are gone, with no alias, so an import of one fails to compile and names it:

  - `@flow-state-dev/orchestration`: `createHandOff` → `createRowDispatch`, `HandOffOptions` → `RowDispatchOptions`, `HandOffAssignee` → `DispatchingAssignee`, `handedOffTaskPredicate` → `dispatchedTaskPredicate`, `assertHandOffBoardSupported` → `assertDispatchBoardSupported`, `assertHandOffBlockSupported` → `assertDispatchEntrySupported`, and the board handle's `handedOff` → `dispatchers`.
  - `@flow-state-dev/core` and `@flow-state-dev/engine`: no export changes. Definition-time and run-time refusals say a block "dispatches to task:…" where they said it "hands off to task:…".

  The task-board page's "Assignees that hand off" section is now "Assignees that dispatch"; the old anchor still lands on it.

- 099906a: Shutting a `FlowState` down against a real store no longer logs a spurious stale-request sweeper failure, and `StaleRequestSweeper.dispose()` now returns a promise that settles once any running sweep finishes (FIX-1516).
- ad5df6f: Durable execution is on by default wherever stores persist (FIX-2063). `createFlowState` over filesystem, SQLite or Postgres stores now installs the checkpoint durability provider without `durable: true`; over in-memory stores it still installs none unless `durable: true` is set. `resolveDurabilityProvider({ stores, durable })` exports the rule for hosts that build `createFlowApiRouter` or call `runAction` themselves, and the in-memory checkpoint and suspension stores declare `persists: false`.

  `ctx.suspend()` on a host without durable execution now throws an error that names the rule and the setting to change, instead of "requires a DurabilityProvider". The durability sweeper arms for a pending stop's deadline as it does for a wait's, and reads the store's deadlines once at start.

  A no-config `fsdev run` now writes to `.fsdev/data/fsdev.db` (the SQLite file `fsdev dev` reads) instead of JSON files under `.fsdev/data`, and runs as `devuser`, the DevTool's default user (exported as `DEFAULT_LOCAL_USER_ID` from `@flow-state-dev/core`), instead of `cli-user`. `fsdev run` and `fsdev chat` use `devuser` as the default user with a config too. A run that stops for a person exits 0 with a `suspended` NDJSON event, `result.suspended` in `--capture`, and a waiting report on stderr. The no-config `fsdev dev` router is durable and sweeps. `--store filesystem` on `fsdev run` and `fsdev dev` keeps the JSON-file store, single-process.

  **Migration.** An app on persisting stores that never set `durable` now:

  - writes a checkpoint at every step of every sequencer (sequencers already default to `durable: true`),
  - resumes a request that crashed instead of rerunning it,
  - holds a raw `ctx.suspend()` until it is answered, where it used to fail the request,
  - runs the durability sweeper wherever it serves a router: a lease and a scan of pending stops on each tick, even when nothing waits.

  Set `durable: false` on `createFlowState` to keep the old behavior. Sessions a no-config `fsdev run` wrote as JSON files are not read by the SQLite default; pass `--store filesystem` to read them. Scripts that look up CLI sessions by `cli-user` should use `devuser`, or pass `--user cli-user`.

- 5902deb: A dispatch that reaches a key-derived child session which already exists, asking for another value of one of its readonly session-state fields, is refused with `key-occupied`, naming the field, instead of adopting the session. Nothing is written and nothing runs there (FIX-1788).
- 2ce15c7: Wakes: a debt's due time the engine keeps, one per session and internal entry (FIX-2078). The durability sweeper fires each due wake's entry in its session, as the session's owner, and re-arms on the earliest one; a pass in that session moves or clears it. `StoreRegistry.wakes` (`WakeStore`) is optional: the in-memory, filesystem, SQLite and Postgres stores keep wakes, and a custom store without them still loads, with debts paid on their fast paths only (the host says so once at start). `createFlowState({ maxDebtAgeMs })` sets how long a debt may stay outstanding past its due time, 24 hours by default. A host's shutdown waits for the requests its wakes started, up to `createFlowApiRouter({ shutdownDrainMs })` (10 s by default; `disposeFlowApiRouter(router, { drainMs })` per call), then aborts the rest and logs how many: each wake stays, and the next host fires it again. `@flow-state-dev/node`'s `serve()` passes what is left of its shutdown grace, through the server app's `dispose({ drainMs })`. At start the host reads its wake store once: one it can't read (a database upgraded without the migration that adds the wakes table) is treated as keeping none, with a one-time warning. **A Postgres or SQLite host that runs its migrations itself (`skipSchemaInit`) reruns them after upgrading**, or its wakes stay off. Custom store adapters can check theirs with `createWakeStoreConformanceTests` from `@flow-state-dev/engine/testing`.
- 4f2e13e: `errorCapture` now also receives one `final: true` event, at `scope: "request"`, when a request settles failed: after rescues and retries, and only when its failed status was written. The per-block events are unchanged (FIX-1983).
- 211679a: New core block kind: `evaluator` (FIX-1554). It asks an evaluation model typed questions (`choice`, `score`, `boolean`) and returns typed answers, with the model's confidence when it reports one. Model strings resolve through your existing providers and gateways; models that can only generate are refused before any call. `BlockKind` and the trace's `blockKind` gain `"evaluator"`: code that switches on block kind should handle it. `ai` minimum raised to the first release with evaluation. `@ai-sdk/typesafe-ai` is an optional peer. `ModelResolver` gains an optional `resolveEvaluationModel`; a custom resolver without it runs generators as before and refuses evaluator model strings. Evaluation through Vercel's AI Gateway needs `@ai-sdk/gateway` 4.0.85 or later. `@flow-state-dev/testing` adds `mockEvaluationModel`.
- fe5df7d: A request waits on a task it filed with `getTask({ id, wait: true, deadline? })`, now or in a later request, and gets the task back once it ends or as it stands at the deadline (FIX-2082). The deadline cancels nothing: the task runs on, and an ending that lands while the request still runs reaches it on its next `getTask`; one it never reads goes to `onTaskSettled`, once. A task's own request may wait too, and waits nest up to five deep, counted live. A wait's deadline is a wake on the waiting session, so a restart keeps it. Use `waitOnTask(ctx, board, id, { key })` from `@flow-state-dev/orchestration/task-board` when the wait is in application code rather than a tool.

  - `dispatcher({ wait: true })` waits for the request it starts and outputs `{ status: "completed" | "failed" | "running", output?, error?, requestId }`.
  - On a plan board a row filed `session: "new"` runs in a session of its own through `taskBoard({ newSession })`, and the drain waits on it. A plan board may hold dispatchers, whose rows it waits on; a plan board's dispatcher with `wait: false`, and a delegation board's with `wait: true`, are refused. In Workforce, a worker's step filed `session: "new"` runs in a new session of the same worker.
  - `canHoldWait(ctx)`, `dispatchWaitResultSchema` and `DispatchWaitResult` are exported from `@flow-state-dev/core`; `RequestHost.waits.ended(requestIds)` says whether a request has stopped running its work, and `checkWait` (orchestration) runs a wait's checks alone.
  - Hosts set a wait's deadline bounds with `waitDeadlines: { defaultMs, minMs, maxMs }` (5 minutes, 1 s, 24 h by default). A wait needs a store that keeps wakes. `parkOnWait` takes a `deadline` (epoch ms) and returns the `WaitOutcome`.

- 7da156e: Organization ids are now validated as well-formed, non-blank Unicode everywhere (resolver, `runAction`, dispatch, BullMQ jobs, schedules, `fsdev run --org`) and seat addresses escape any such id, while route segments are decoded exactly once on every host (`parseFlowRoute` now takes decoded segments, built from a raw URL by the new `decodePathSegments`), so escaped seat ids resolve on Next and Vercel and stored rows or queued jobs with a lone-surrogate org id are now refused (FIX-1757).
- 712dc22: A hired seat now keeps what it saves for a person (shared user-scoped resources and user state) under one user-scope key per organization and person, `<userId>:~org:<orgId>`, so the same person's seat in another organization starts empty and no seat reads the person's app-wide data; data seats saved before upgrading is not read for them until you run the optional offline copy in the persistence docs under "Upgrading: moving hired seats' stored data" (FIX-1538).
- 3a6c910: New `GET /api/flows/users/:userId/interrupted-requests` lists a user's interrupted requests every time it is called, including ones a sweep marked before the call; `check-interrupted` still sweeps and answers only what that call marked. Both lists now name each request's `flowId` (falling back to `flowKind` for older records). `RequestStatusSnapshot` gains `sessionId`, and the status route now answers 404 for a request in another tenant or of another principal. New `createInProcessFetch(app, { basePath? })` returns a fetch-shaped function that dispatches to the engine in this process, for a client's `fetcher`; `@flow-state-dev/node`'s `createServerApp` dispatches through it (FIX-2162).
- 028af6f: **Breaking:** model strings now name a route with a colon, as in the AI SDK (`vercel:anthropic/claude-sonnet-5`, `openai:gpt-5.4`, or a `providers` key such as `triage:native`), multi-hop `gateway/provider/model` slash strings are rejected with an error naming their colon spelling, and `ParsedModelString` is now a discriminated union with no `"gateway"` kind (FIX-1495).
- 7d4c413: Resource collections can be declared owner-private with `ownerPrivate: { param }`, and `ownerSegment(userId)` builds the owner key segment. Key segments beginning `~` are reserved for owner-private collections in every app, and flow registration refuses a single resource whose key has one. `defineResourceCollection` and flow registration no longer refuse collection patterns on Workforce's account, and `@flow-state-dev/core` no longer exports `assertRosterCollectionIsNotDeep`. Workforce's private roster collection is now owner-private; its refusal messages name the owner-private collection instead of the roster (FIX-1549).
- a64132b: `InstancePinMismatchError.reason` is `"owning-user"` where it was `"roster-owner"` (FIX-1549).
- c6b2db9: `pushState` on sequencer and block state now throws, leaving the value intact, when the field holds something other than an array (`null` included), matching the existing refusal on store-backed scopes instead of replacing the value (FIX-1704).
- 839e915: A block output or tool result over the new `maxRecordedValueBytes` router option (default 256 KiB) is now recorded as an `omitted` placeholder with its size and a preview while the run keeps the full value, and a resumed request that would need it fails with `RECORDED_VALUE_OMITTED` (FIX-1772).
- 02ee032: Remove backward-compatibility paths (FIX-1804, FIX-850): stores read only the current on-disk and table layouts with no migration of older data, `@flow-state-dev/claude-code` drops its package-root entry and deprecated handle aliases, `@flow-state-dev/patterns` drops `legacyWorkerAdapter` and `executableTaskSchema`, and removed options such as `clientData`, `requireOrg`, `presets`, `preset/*` model strings, `prefer` and `fileFilter`/`syncMode` are no longer refused by name.
- e0f10e2: Deleting a request (including through session retention) now also removes its events and runOnce results once its run has finished, and custom `RequestStore`s must persist `finalizedAtMs`/`heartbeatsUntilFinalized`, honor `setFieldsIfStatus`'s new `expectedIncarnation` argument, and call `isStillAuthorized` in live tails (FIX-1647).
- 9510a03: Requests now carry `ctx.request.incarnation`, a token that stays the same across a request's retries and resumes and that request-scoped workspace keys and local `scope: "run"` bash directories now include, so a request reusing a deleted request's id starts empty; existing run workspaces move once on upgrade, and a run in flight at deploy continues in an empty directory (FIX-1286).
- a4e626b: Session retention no longer deletes a request that started running again after retention judged it evictable. An `interrupted` turn the durability sweep re-drives between retention's read and its delete now keeps its record, items, events and runOnce results. `RequestStore` gains `deleteIfStatus(id, allowedStatuses)`, which deletes a request only while its status is one of `allowedStatuses`, checked in the same atomic step; the memory, filesystem, SQLite and Postgres stores implement it. A custom `RequestStore` must add it (FIX-2109).
- 60c8192: `getItems()`, `RequestRecord.items` and item subscriptions return `RuntimeItem`, which is `OutputItem` plus trace rows: `block_trace`, `router_decision`, `state_snapshot` and `generator_step` (FIX-2054). Only types change. Runtime behaviour is the same.

  These signatures return or pass `RuntimeItem`, which can break code that expects `OutputItem`:

  - `ResponseEmitterHandle.getItems()` and the `subscribeToItems` listener and filter (core).
  - `ResponseEmitter.getItems()`, `RequestRecord.items` and `RequestStore.persistItems` (engine).
  - The `testItems` selectors that don't filter by type: `all()`, `sideChain()`, `main()`, `byAgent()` and `byVisibility()` (testing). They return trace rows when given them.

  To upgrade, type arrays and callbacks that receive these values as `RuntimeItem`, imported from `@flow-state-dev/core`. Where code needs an `OutputItem`, filter out the trace rows with a type guard:

  ```ts
  import type { RuntimeItem } from "@flow-state-dev/core";
  import type { OutputItem } from "@flow-state-dev/core/items";

  const TRACE = new Set([
    "block_trace",
    "router_decision",
    "state_snapshot",
    "generator_step",
  ]);
  const isOutputItem = (item: RuntimeItem): item is OutputItem =>
    !TRACE.has(item.type);

  const visible = emitter.getItems().filter(isOutputItem);
  ```

  `.waitForCondition` predicates and `wakeOn` filters keep their `OutputItem` types. These signatures accept `RuntimeItem` as well as `OutputItem`: `resolveItemVisibility` and `collapseToCanonicalLog` (contracts, re-exported by core), `testItems` (testing), and the filter that `onTaskChangeFor` returns (orchestration). Existing callers need no change.

  `RequestStreamStore` and `createRequestStreamStore` (client) take the row type as a parameter, defaulting to `OutputItem`, so existing stores are unchanged. A store seeded with trace rows is created as `createRequestStreamStore<RuntimeItem>()`, and its `getSorted()`, `getRaw()`, `getById()` and `getOwnedBy()` return `RuntimeItem`.

- 8195995: Schedule index rows are now identified by the storage cell the schedule lives in plus its key, so a person's same-named schedules in two hired seats (or a seat and their app-wide flow) are two rows and turning one off no longer stops the other (FIX-1546). `ScheduleIndexRow` gains a required `cell`, `ScheduleIndex.remove` takes `{ cell, key }` instead of `(userId, key)`, and `CollectionHookContext` gains `cell`, the storage key the instance is persisted under. A custom `ScheduleIndex` must key its storage on `(cell, key)` and store `cell`; the conformance suite covers it. The SQLite and Postgres `schedule_index` tables are re-keyed on `(cell, key)` automatically at schema init, adopting every existing row as its person's own cell; with `skipSchemaInit: true`, apply the upgrade SQL in the schedule index reference. BullMQ scheduler ids are built from the cell and key; an app-wide schedule for an ordinary user id keeps its existing scheduler id.
- 71b0174: Version-checked scope-state writes such as `atomicState` and `setState` skip a no-op only after the store confirms it, so restoring a value another writer replaced in the meantime is stored, and direct `runWithCAS` callers, or `createScopeStateOps` callers that pass `persist`, must also pass the new `reread` option to keep skipping writes that equal the cached state (FIX-1275).
- 97894aa: A flow can check every new session's initial state with `session.createCheck`, refuse caller-seeded fields with `session.serverOwned`, and fix a field for a session's life by declaring it `.readonly()` in its session `stateSchema`; `listSessions({ state })` and the list route's `state.<field>` filter select sessions by a readonly field. On a flow that binds its sessions this way (a readonly field or a create check), an initial state that fails the `stateSchema` is refused on every path that creates a session; other flows keep it as sent. A dispatcher's `session: { key, state }` and a task dispatcher's `state` create the child session with that state. `ensureSessionRecord` now takes the create request beside the record it builds (FIX-1788).
- 92a8b49: The session routes now send a session as a client may see it (FIX-1588). `GET /sessions/:id`, the session listing, and the create and metadata-edit responses carry only the `state` fields the flow names in `session.client.expose` or declares readonly (empty when there are none), and no longer include the record's `journal` or stored `resources`. Server-side code that needs the whole record reads the session store.
- 9ed6b29: A block can stop another request running in its own session with `ctx.session.stopRequest(requestId)`. It records the same stop as the abort route, reaches a request in another process on its next heartbeat, and answers `"stopped"`, `"already-finished"` or `"not-in-this-session"` (FIX-1690). Anything that implements `SessionScopeHandle` itself must add the method.
- 9f32967: A session stream now opens on a session with many child runs in a fixed number of request reads instead of two per run, so on the filesystem store a hundred runs open in well under a second rather than several. `RequestListOptions.sessionId` now also accepts an array, matched by set membership (an empty array matches nothing), which custom request stores must honor (FIX-1702).
- b552b50: A dispatched task now settles once, when its work is over (FIX-2077): after its request, the background work that request started and the background work the flow's `onFinished` started have ended, with no task it filed still open or still owing its ending. Until then the row stays `in_progress`, and `Task.keptOpenBy` says what holds it (`"filed"`, `"suspended"` or `"steer"`). A row that waits has no lease, so a task that stops to ask a person or to wait on an event is no longer reclaimed and run again when its lease runs out. The output is the latest `reportProgress` checkpoint, else the last answer that counts; a message's answer never is.

  Orchestration adds `taskRequestAdmission`, `noteTaskAnswer` and `afterTaskCheck` for a request that works on a waiting task, and `endRules` on `createTaskGate` and `taskLedgers`. Core adds `onRequestEnded` (`@flow-state-dev/core/types`), a framework-facing hook the engine runs after a request's last drain, on every way it ends.

  In Workforce a split task stays running while its pieces are open, and its output is its worker's answer like any task's. Read a piece's result from its own row (`listTasks({ filedByTask })`, `getTask`). A failed piece no longer fails its task by itself: the turn its ending wakes decides, and only a turn that throws fails the attempt. A worker that ignores a failed piece completes its task anyway.

- 1f2dadd: `RequestStore.set` must now keep the stored items when a record leaves `items` off, which the request-state write now does so a mid-run state change no longer drops the items persisted since the run started, and a custom store that keeps items on the record and replaces it whole has to add this (FIX-1735).
- cd180d7: Stopping a paused request now ends it `aborted` and records its gate with the new `stopped` suspension status, a turn paused on an ask cancels the asked task instead of waiting for it, and a durable host now runs the durability sweeper even without `durabilityRetention`, so a paused request past its `expiresAt` expires and an ask past its deadline times out, while pruning still waits for a retention policy (FIX-1816).
- 0d6278e: `ctx.request.tokenUsage` now counts every model call in production too, so an action's `tokenBudget` warns, marks the request incomplete, or fails it there as it does in development (FIX-2145). A request that suspends and resumes keeps one count across both runs.
- 69ba29c: Every flow now keeps a user's data per organization, so `resolveUserStorageKey(userId, orgId, flow)` takes the organization and throws without one, a dynamic schedule's dispatch id is `<orgId>/<userId>/<key>` (built by the new `formatScheduleId`), and the test harness seeds user data in the run's organization (FIX-1790).
- d97031f: The suspension reasons that wait for a user are now `"user_approval"` and `"user_input"`, renamed from `"human_approval"` and `"human_input"`. Nothing reads the old values: `SuspensionReason` still accepts any string, so a `ctx.suspend` or a `useSuspensions({ reasons })` filter that still passes an old value compiles but is treated as a custom reason: it is not a user's stop, gets no Inbox item, and an old `"human_input"` stop defaults to approve/reject instead of submit. Search your code for both old strings and replace them. Stored suspensions with the old reasons are not migrated (FIX-2151).
- 49d2aca: A stop that waits for a user holds its task and ends exactly once (FIX-2129).

  - **`ctx.suspendForUser({ kind, prompt, deadline? })`** (`core`): stop the request for an `approval`, a `review` or an `input`. It returns the answer, or `{ cancelled: true }` when the task was cancelled while it waited. At its deadline an approval reads as a no (`deadline: true`) and a review or an input throws `SuspensionTimeoutError`, which the block may catch. With no `deadline`, the host's `userDeadlineMs` applies, else none: the stop waits until it is answered, stopped or cancelled. The model's tool is `suspendForUser`; the task's open stop is listed on `Task.holds`.
  - **The answer route** (`engine`): `POST /api/flows/:flowKind/requests/:requestId/answer` answers a user's stop in any run, a task board's included, after the resume path's ownership checks; a request handle's `answer` (`client`) calls it. Who answered is the signed-in caller.
  - **`userDeadlineMs`** (`createFlowState`, `engine`): the host's deadline for a user's stop, unset by default.
  - **Cancel one stop:** `RequestHost.resumeWait({ suspension: { requestId, suspensionId }, outcome: { cancelled: true } })`.
  - `contracts` exports `isUserSuspension` and `suspendForUserKindOf`, and `SuspensionStatus` gains `"cancelled"`.

  A raw `ctx.suspend` with `user_approval` or `user_input` now gets the same mark, cancel and stop as `suspendForUser`. A raw `user_input` stop past its `timeoutMs` now resumes its block with `SuspensionTimeoutError` instead of staying parked, and a cancelled one throws `SuspensionRejectedError` with `cancelled: true`. A filing by a cancelled task is refused (`TaskFilingRefusedError`, rule `parent_cancelled`). Shift Manager answers every ask through the answer route.

- 3c10d9d: `waitOnRequest(ctx, { requestId, gateId, planKey, deadlineMs?, deadlineAt?, message? })` is exported from core: it parks the running request on the wait gate until another request ends or the deadline passes, the half of `dispatcher({ wait: true })` that waits (FIX-2239). `RequestHost.waits.userStop()` returns the request of the running session parked for a person, if any; the engine implements it. A request's end now also resumes waits in its own session that are bound to it, when the run that ended it had resumed it.
- 96ff077: A turn waiting on another worker's task says **wait** (FIX-1876). `@flow-state-dev/core` exports `WAIT_GATE_REASON`, `isWaitGate`, `WaitGateBinding`, `WaitOutcome`, `WaitEndingErrorCode`, `parkOnWait`, `ParkOnWaitInput`, `parseWaitOutcome`, `recordedWaitOutcome`, `RequestHost.resumeWait`, `RequestHost.hasWaitSweeper`, `ResumeWaitInput` and `ResumeWaitResult`. `@flow-state-dev/orchestration` exports `waitGateId`; a row's wait slot is `Task.wait`, and `listTasks` marks a waited-on row `waitedOn: true`. `@flow-state-dev/engine`: the request host's `waitResume` and `waitSweeper` (`RuntimeConfig.requestHost`).

### Patch Changes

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

- f8df86f: A flow's request and action observers (`request.onStarted`, `request.onFinished`, `onCompleted`, `onErrored`) now run on their own block path, `observer[<owner>.<hook>]`, instead of the action block's `root`. Before, an observer's trace on the root's id read as the action block running twice, and a session read (or a reload) dropped the messages the action block emitted: with `request.onStarted` under lean traces (production's default), and with `request.onFinished` in both trace modes (FIX-2299). `blockPathObserver(hook)` is exported beside the other block path helpers.
- 8e67ce5: A worker's call that dies after sending its message and before it parks is continued (FIX-2269). A call (`sendMessage({ wait: true })`) now owes its park through the new optional `RequestWaits.owingPark(work)` before it sends. If the request is then marked `interrupted` while it still owes one, the durability sweeper continues it, and the replay waits on the message it already sent, so the call is answered instead of left waiting forever. A request still owing its park 10 minutes after the first owe is left `interrupted`. History and retention read an interrupted request that owes a park as one that will run again, and stopping it lets the owe go. A repeated call's send now dispatches itself, so the continued call has a request to wait on.
- 920adc3: Aborting a request now stops every run of it still live in the process, and `deregisterAbortController` takes an optional controller so one run ending no longer drops another run's (FIX-1665).
- 3221d05: A dispatched task's background work that errors now fails its attempt (FIX-2088), as if its request had thrown: the task runs again while it has attempts left, otherwise it fails with an error naming the step (`Background work "<step>" failed: ...`). It counts in every request working the task, including steps `onCompleted` and `onFinished` start and a step a default `.waitForSideChain()` already drained. The request itself still reports `completed`. A cancel never fails the task this way, and a step that failed before a suspension counts only if its rerun on the resume fails too. Make a step best-effort by catching inside it.

  Core adds `RequestEnding.backgroundFailures` and the `BackgroundFailure` type (`@flow-state-dev/core/types`), and `RequestSideChainPool.failures()`; the engine hands a request's background failures to its request-end hooks. In Workforce, a failed `afterAnswer` step (such as a memory capture) fails a task's attempt too, except in a task filed `resultTo: "conversation"`, where it is logged and the task keeps its answer. Conversation turns are unchanged. A step a timed-out `.waitForSideChain({ timeoutMs })` stopped waiting on is still waited for before the request ends, and its failure counts and is logged, with `failOnError` too; `drainScope` takes an `abandoned` signal for this. The MOAT bash provider's purge of stale containers now logs a failure instead of throwing it.

- f97b0ed: The task board's last old words are gone (FIX-2246), with no alias and no old spelling read. Stores written by an earlier version are not upgraded: a request left in flight across the upgrade may not resume.

  - `@flow-state-dev/workforce`: a coordinator's routing record and a routed task's brief name the message by `messageRequestId`.
  - `@flow-state-dev/orchestration`: a task notice's waited-on flag is `waitedOn`, the word `listTasks` uses. A wait gate's id starts `wait:`. The board's dispatch blocks are named `<board>-dispatch-<assignee>` and `<board>-dispatch-fallback`.
  - `@flow-state-dev/core`: `isWaitGate` is true only for a gate with the reason `"wait"`.
  - `@flow-state-dev/engine`: a wait gate the waiting turn's own conversation resolves records `wait:<session>` as its resolver.

- 397cfa7: Boot warnings and the active-profile line now print once per server process, not on every dev hot reload (FIX-1632).
- 452b702: BullMQ workers now honour the `hold` and `defer` concurrency policies, which used to run as `allow` once handed to a queue. A `hold` job runs at once and keeps its conversation busy until it ends. A `defer` job waits, by requeueing rather than holding a worker slot, until nothing on its key is running or waiting, then runs; a crashed worker's place frees once its lease runs out. The dispatching process counts a queued `defer` against the 32-per-key cap until its job ends, and checks ownership before either policy takes anything on the key (FIX-1836).

  For adapter authors, the engine adds `DispatchEnvelope.leaseTurn` (how a queued job reaches its turn), `planDeferWait` and `DEFER_PATIENCE_MS` (the `defer` wait, shared with the in-process arbiter), and a `budgetMs` option on `planQueueWait`. Roll out workers before the processes that enqueue: an older worker treats a `hold` job as `queue` and runs a `defer` job at once.

- e4fb1f1: `GET /api/flows` now lists a pinned flow instance that has its own `authentication.resolvePrincipal` to the callers that resolver accepts and the pin matches, the same callers who can already open and run it (FIX-1552).
- 538cd1a: `POST /api/flows/users/:userId/check-interrupted` now only reports and sweeps in-flight requests in the caller's own tenant (the tenant header, `x-tenant-id` by default), so a caller on one tenant can no longer see another tenant's request ids or mark its live requests `interrupted` (FIX-1569).
- 585b75b: `POST /api/flows/users/:userId/check-interrupted` and `createRecoveryClient().checkInterrupted({ staleThresholdMs })` now use the larger of the caller's `staleThresholdMs` and the server's `staleSweepThresholdMs`, so a smaller, zero, or negative value sweeps as if it were left out and a request that is still heartbeating is never marked `interrupted` (to sweep sooner, lower `staleSweepThresholdMs` on the server) (FIX-1571).
- 3b5266a: With route-level authentication on, session delete, child and request listings, and resource-content routes now return 404 when the session behind the id has changed hands since access was checked (FIX-1616).
- 25ac53a: Client streams no longer carry `item.updated` patches for items a client can't see, so a hidden item's data, such as a `block_trace`'s block output, stays off the end-user stream. A patch now passes only for an item the stream has already sent as client-visible, whether the update names it by `itemId` or by the legacy `id`. A patch for an item the stream never sent is dropped, for example on a stream resumed after that item's `item.added`. The item's `item.done` still delivers its final state. `?include=trace` streams are unchanged (FIX-1565).
- 6453d2c: A resource collection declared `writable: false` now refuses writes with the same non-retryable `FlowError` (`code: "resource_read_only"`) as a single resource, so a retry-configured block no longer re-runs on a collection refusal. The error messages are unchanged (FIX-1519).
- f282bcb: A queue adapter can supply a shared lease backend (`WorkerAdapter.leaseBackend`) so a session's `queue` / `reject` concurrency policy holds across every process of a deployment, and every transport answers a refusal that arrives after dispatch the same way it answers one thrown from it (FIX-1634).
- 55c62a6: `writeContent` now always writes to the content store. Previously a write whose body matched what the request had last read or written was skipped, so if another writer had changed the content in between, the later write was silently dropped while still resolving successfully (FIX-1274).
- 1355483: The debug resource endpoints no longer list, count, or return another user's user-owned hired seats, and fetching content for a collection topic that doesn't match the collection's pattern now returns 404 (FIX-1535).
- 5181ddb: An approval that passes its `expiresAt` no longer leaves its request suspended: the durability sweeper carries the turn on as if the approval were rejected, so the gated tool does not run, the model gets a result saying the approval expired and is no longer valid, and `SuspensionRejectedError` carries `expired: true` (FIX-1846).
- 60d1bf4: Request routes answer a caller from another organization with the same 404 an unused request id gets, so a request's existence no longer shows across organizations (FIX-2194). The resume route records the signed-in caller as who resumed a suspension (the request's owner when the app doesn't authenticate) and ignores a `resumedBy` in the body; `ResumeSuspensionBody.resumedBy` is deprecated (FIX-2195).
- 42bfbe6: `GET /sessions/:id` now answers 404 instead of another owner's session when the session id changed hands after the route's owner check, matching the other session-addressed routes (FIX-1852).
- 57323b9: A task's notice held for the request that filed it no longer waits out its resend backoff when that request's server died mid-run. `requestHost.waits.running` now answers `false` for a request still recorded `in_progress` whose registry heartbeat has been silent past the host's stale-request threshold (where the flow's heartbeat is on and beats at least twice per threshold), and the stale-request and startup sweeps bring the wakes kept for the session of each request they mark interrupted forward to now, so the filer's pass sends the notice at once. With the defaults, the notice is heard within about 90 seconds of the request's last heartbeat. `detectInterruptedRequests` and `createStaleRequestSweeper` take an optional `wakeEntriesOf` for this (FIX-2166).
- 8a55e23: A dispatch into a hired seat whose pin the sending session is outside now refuses at the seam as `flow-not-found`, the same answer an unregistered address gets, before any child session is written. A task board handing a row to such a seat now fails that row with the refusal instead of leaving it claimed until its lease lapses (FIX-1534).
- 01b29f0: A hired seat stays with the organization and user that hired it, so another organization or roster peer cannot list, open, or run that seat (FIX-1529).
- afb512f: `ItemQuery` gains `includeInFlight`: pass `false` to `ctx.session.items.history()` (or `all()`, `client()`, `selectForContext()`) to get earlier items only, without the items the current request has produced so far (FIX-1595).
- 430db1b: A session's history now includes a request its host died in (`interrupted`), with only its settled items, so the next turn sees the message that started that turn and the tool calls that already ran instead of starting without them. An interrupted request still parked on a gate that drives it again (pending, or resolved and owed a re-drive), or one a `/retry` re-ran, is left out. Session retention now bounds interrupted requests too (`maxAge`, `maxItems`), and never deletes a parked one. `applyRetentionPolicy` takes an optional durability provider as its last argument to read those gates (FIX-2101).
- 21ffcbb: A session's request listing and the conversation history a run in it gives its model now show only that session's own flow, owner and organization, so a session stored before runs were bound to it no longer serves another flow's or another user's turns (FIX-1648).
- f9995b1: An `{ id }` dispatch target may carry `state`, which creates the session at that id when none exists, through the target flow's create check (FIX-1989).
- 5a55080: `incState` now refuses a field that holds something other than a number (a string, boolean, object or array): the call throws and the stored value is left as it was, instead of being silently replaced by the delta. An absent or `null` field still starts from `0`. Custom stores implementing `incField` should throw the same way (FIX-1273).
- 2d2518b: Postgres lease acquire is now exclusive on every executor, so two instances can no longer both take the lease for the same request; lease ids are now UUIDs on every store, and custom `LeaseStore`s can run the shared `createLeaseStoreConformanceTests` from `@flow-state-dev/engine/testing` (FIX-1712).
- c57890d: `GET /api/flows/sessions` and `GET /api/flows/active-requests` now list the rows of a flow instance that has its own `authentication.resolvePrincipal` to the callers that resolver accepts as their owner (and the instance's pin admits), the same callers who can already open those sessions (FIX-1566).
- 3cbab3a: The request host implements `sessions.read(id)`: a block can read another session of its own principal, cut to that session's flow's read-only state fields (FIX-2160).
- a965a50: A request that resumes after `suspendForUser` restores the state of every sequencer it was inside, nested ones included, so a step after the resume sees what the steps before it wrote (FIX-2163). Two `loopBack`s that target the same step give each pass its own child paths, so a resumed request no longer reuses an earlier pass's step outputs for a later pass.
- 41638f3: A flow that sets no `tokenCounter` now counts with core's `estimateTokenCounter`, which reads each model's characters-per-token from the model lookup, instead of a flat four characters a token. `{ tokens: N }` history windows on a GPT, Gemini or Llama model count a little higher than before, so they hold slightly fewer turns. Blocks read the flow's counter as `ctx.tokenCounter` (absent on a mock context), and `utility.consultSessionHistoryTool` cuts its `budgetTokens` with it, for the answering model (FIX-2319).
- 27b198a: `defineResourceCollection` accepts `ownerWrites: { param }`: every reader the collection's scope serves reads each row, and only the user the row's owner segment names writes it. Key rows with `ownerSegment(userId)` at that parameter, as for `ownerPrivate`, and the same pattern rules apply (the parameter appears once, no `**`); a browser read is allowed. A create, update or delete by anyone else, through the collection handle, a ref obtained by reading, or the browser update and delete routes, throws `A row of an owner-writes collection is written only by the user it belongs to.` and changes nothing. The startup fence covers these collections too: a wider collection in the same scope that can reach their keys, or the same pattern declared `ownerPrivate`, stops the app from starting. A collection can't declare both modes, and an owner-writes collection can't declare an `eviction` policy other than `"none"` (FIX-1793).
- 0abbcd9: A resource whose name or `ref` matches a built-in object member (`__proto__`, `toString`, `constructor`, …) now seeds its default state and content, reads back what was stored, and writes without failing on its version. Previously its default was skipped and `patchState` threw `expectedVersion ... received NaN` (FIX-1254).
- d9d00a4: `PUBLIC_REENTRY_SOURCES` is now exported: the built-in request sources (`http`, `mcp`, `scheduled`) the public retry, continue and resume routes re-enter. A client that decides whether to offer an answer can pin its own copy to it in a test. A host's `publicReentrySources` option still extends it at runtime (FIX-1662).
- 711ed0e: A turn whose approval (or rejection, form submission or skip) was recorded but whose process died before the turn continued is now carried on by the durability sweep with that recorded answer, instead of staying paused forever (FIX-1850).
- 72c5b17: A resource write whose `stateSchema` parses a non-null value to `null` is now refused with a `ValidationError` instead of being stored as the cleared `{}` and reported as a success. This covers `setState`, `patchState` and `updateState`, `collection.create`, and the client create route, which now answers `400` rather than creating a row from a seed the schema parses to `null`. An explicit `setState(null)` on a `.nullable()` resource still clears it (FIX-1281).
- 65ddb90: Each request's record now stores its action result (`output` as JSON, and/or `error`) with its final status, `listSessionRequests` returns it (the output with `includeResultOutput`), the DevTool task row reads it instead of reconstructing it from traces, and a run a completion hook failed after the action answered now reports that answer as `output` (including `fsdev run`'s result, where it was `null`) (FIX-1661).
- 47a02d0: Retry, continue, resume and abort now answer a request that belongs to another user or tenant with the same `404 Request "<id>" not found` as an id nobody has used, and abort only stops the request it checked (FIX-1021).
- 9083569: A caller-supplied `requestId` is now bound to the principal that owns it (FIX-1018). An action call that sends a request id another user, tenant or organization already holds runs as the caller's own request, under an id returned in `x-request-id` and the 202 body, and never writes, adopts or re-parents the other principal's record. Every point that writes or adopts a request record refuses a foreign-principal record with the new exported `RequestOwnerMismatchError`; the HTTP action route answers that race with `409 request-id-in-use`. A caller reusing its own id is unaffected.
- 0935a47: The SQLite and Postgres request stores now write a settling record's `items` in the same transaction as its status, and read a record's row and items in one snapshot, so a reader never sees a final status without its items or one request's row paired with another's items after a request id is reused (FIX-1750, FIX-1619). A custom `RequestStore` must land the `items` a terminal `set` carries in that same write; the runtime no longer persists them separately before settling.
- d2f77fc: With a principal resolver configured, a request's status and stream now answer another user's request, or an event log whose record is gone, exactly as an unused id, and a session's state and stream show only its own flow's requests (FIX-1046).
- 0995afe: A live request stream (`GET …/requests/:id/stream`) now ends as soon as its caller disconnects on Node hosts that report a disconnect only through the request's signal. Before, it could keep its store subscription open until the live-tail liveness timeout (FIX-1617).
- adbcf0b: `RequestWaits` gains an optional `running(requestIds)`: whether each request of the running session is running its own work now (`in_progress`), as opposed to parked (`suspended`) or ended. The engine's request host implements it. A host that supplies its own `RequestWaits` should add `running` too: without it, a task board doesn't hold a task's notice while the request that filed the task runs (FIX-2123).
- d9d00a4: `GET /sessions/:id/resources/:ref/content` now returns a single resource's declared content (`content` or `contentFile`) when nothing has written it yet, instead of `null`. A block reading the same resource already saw that body. A document loaded with `resourcesFromDocs` and marked `client: { content: { read: true } }` is now readable from a browser before any run writes it (FIX-1662).
- 1cfd80c: `defineResource` and `defineResourceCollection` take a `secret` list of state fields the engine never sends to a client or returns from the debug routes, and Workforce marks a stored MCP key's `value` secret so the debug routes no longer show it (FIX-1955).
- 229de7a: The in-memory and filesystem resource state stores now commit the JSON form of a write, matching SQLite and Postgres (FIX-1266). A `Date` reads back as its ISO string, a `Map` or `Set` as `{}`, `Infinity`/`NaN` as `null`, and `undefined` or function fields are dropped on every store; a `bigint` or a cyclic state is refused with a `TypeError` on every store. Previously the in-memory store kept these values as written, so tests on memory could pass while the same write stored different data on a durable store.
- 4ca0e99: Request metadata can no longer resolve a suspension. `runAction` now drops `metadata.resumeContext` and `metadata.resumeOf` (logging a warning) instead of reading them, so an action request can't pre-approve a human-approval gate or release another request's resume lease. To continue a suspended request, use `continueRequest` (or the resume endpoint), which passes the resolution as the new typed `RunActionOptions.resumeContext`. Code that resumed by calling `runAction` with those metadata keys under a new request id must switch to `continueRequest` (FIX-1707).
- 3b0161c: With a durability provider configured, a request resumed after a stop, or continued through `/continue`, no longer runs its completed steps again when trace observability is off, as it is by default in production. Without a durability provider, `/continue` behaves as it did before: it skips a completed step only from a full trace, so a request recorded with observability off runs again from the top. The lean record is marked `lean: true`. Each completed block now records a lean `block_trace` (its identity and output) whatever the observability setting, and resume replay reads that record to skip the block. Full capture (inputs, generator prompts, resource loads, failed traces) is still gated by `FSDEV_TRACE_OBSERVABILITY`. With observability off, a request's item log now holds one `block_trace` per completed, non-transient block. An output larger than the recorded-value limit is stored as an omitted placeholder, so a resume that reaches that step fails with `RECORDED_VALUE_OMITTED`, naming the block, rather than skipping it or running it again. With a durability provider, crash recovery (`/continue`) is at-least-once for a block whose completion had not been persisted when the process died: that block runs again. A completed `block_trace` now carries `rescued: true` when a `.rescue()` handler produced the block's output, so `ctx.wasRescued()` returns the same answer after a resume (FIX-2137).
- d86c7db: A suspended request that resumes (a person's answer, a stop, or the durability sweep's re-drive) now takes its turn on its session's concurrency key instead of running beside whatever the session is running. Under `queue`, `reject` and `defer` it waits its turn under the `queue` budget; under `hold` it runs at once; under `allow` nothing changes. A resume that cannot get its turn in time stays suspended with its answer recorded and is re-driven by the durability sweep (FIX-2062).
- fa7b22e: A tool call that waited on an approval no longer reads as failed. A later turn's history replays it once, with its result; before, it also replayed the wait as a failed call carrying the approval's question, so the model read it as a failure it had retried. `isSuspensionWait(item)` (from `@flow-state-dev/contracts/items`, re-exported by `@flow-state-dev/core/items`) tells such a wait from a real failure, and the registry's tool card draws it as awaiting approval. Shift Manager draws a waiting call as waiting, and a conversation redraws once its ask is answered on the page, again when the run it resumed stops (FIX-1901).
- 83cd9c2: The children of a run's outermost block now read the run's input through `ctx.parent.input`, the same as children anywhere else in the tree. Before, it was `undefined` there (FIX-1570).
- 7c9e932: A running request's items are now readable while it runs on the in-memory stores too, and a message sent to a coding run whose harness hasn't named its session yet is held until it does instead of being refused as a run that can't continue (FIX-1735). `readCommitted` (in `@flow-state-dev/core/helpers`) reads a resource's state as committed now rather than as the request first read it.
- 637b6d5: `ctx.runOnce(key, fn)` no longer raises an unhandled promise rejection when `fn` rejects. The error still reaches the caller unchanged; nothing else is left unhandled, so a Node host running with the default `--unhandled-rejections=throw` no longer crashes when the caller catches it (FIX-1738).
- 0503c38: A schedule created with `schedules.create(key, { cron, kind, enabled })` on a `defineScheduleCollection` collection now fires and keeps firing after a reschedule: the resolver reads the row from resource state (`ScheduleResolutionStores` now requires `resourceState`), and a new `stampOrgId` collection option records the creating run's organization on the row, keeps it across updates, and refuses any write that names another organization (FIX-1545).
- 8b8ba8d: Served requests that die during setup now settle as `failed` instead of hanging at `in_progress` (FIX-1511).
- 3c2ab06: Another user's session id is now answered as not found (FIX-1022). With a principal resolver configured, every session-addressed route (`/sessions/:id`, its state, stream, requests, children, manifest, resources, metadata, delete and debug routes) answers another user's session with the same `404` an unused id gets, instead of `403 Caller is not the owner`. An action posted into another user's session is refused before it is acknowledged, with `404 Unknown session` and nothing written, instead of `202` followed by a failed run; `runAction` and the transport host throw `UserBindingMismatchError` at admission, ahead of the flow-instance check. The error's message no longer names the session's owner (`sessionUserId` still carries it). An organization mismatch for the session's own user still answers `403`, and another user's request is unchanged. The session debug suspensions route now answers `404 session_not_found` for a session that does not exist, as the other session debug routes do, instead of an empty list. Session keys are unchanged, so stored sessions need no migration.
- 334c1e3: A message item read through `ctx.session.items.all()`, `client()` or `selectForContext()` carries its `role`, so a block building its own prompt context can tell the caller's messages from the flow's (FIX-1828).
- 64b3ed7: `ctx.session.appendJournal` and `ctx.session.setMetadata` no longer overwrite session state or journal entries another request committed meanwhile: they now write at the version they read, retry on conflict, and throw `ConcurrentModificationError` once retries run out (FIX-1376).
- b7c523b: Add `GET /api/flows/sessions/:sessionId/stream`, which follows a whole session: each finished item any request in it keeps (filtered as the session snapshot filters), with its request id, and a notice naming the session's unfinished runs whenever that set changes. It is authorized as the snapshot is, reads the store about once a second (only what is unfinished or recently updated), and closes after at most 15 minutes. `@flow-state-dev/engine/testing` exports `createSessionStreamConformanceTests` for store adapters, and `sessionStreamReads`, the list options the stream's two repeated reads send, for an adapter's index tests (FIX-1609). Each copy of an item is sent once per connection, so a keyed item emitted again is sent again.

  The stream follows only the session its caller was checked against when it opened. If that session is deleted, or its id is used again for another session, the connection ends before anything more is sent, and the reconnect is answered as a fresh open: 404 or 403 when there is no session there the caller may read. The stream stops reading the store once its connection ends, even midway through a read. The snapshot and the stream show only requests made in the session under its owner and organization, and each answers 404 when the session under the id is not the one the caller's access was checked against (it was deleted and created again in between, by anyone and under any flow instance, or created after the check found none). A request's items read by its id after the stream's list found it are sent only while the id still holds that request, and a run the stream named is dropped once its child is deleted or its id holds another session.

  A request for a child session now moves that child's `updatedAt` when it is accepted, before it waits behind a concurrency key or in an external queue, so a live view of the parent names the run while it waits. That includes a run delivered into an existing child by its id, which before moved nothing. A request its session will refuse (another tenant, owner, or organization) moves nothing, nor does one whose child was deleted and created again (by anyone, under any flow instance), or created, after the request was admitted. A request from a session's owner acting for another organization, which the session refuses, no longer becomes its latest request, nor does a request become the latest of a session that took the id after its admission, or of another flow instance's session.

  `PATCH /api/flows/sessions/:sessionId/metadata` now writes at the version it read and advances it, as `ctx.session.setMetadata` does. An edit no longer puts back fields another write changed meanwhile; it reads the session again and retries. A session that keeps changing through every retry answers 409. An edit answers 404 when the session was deleted and created again under its id (by anyone) after the edit was authorized.

  `GET /api/flows/sessions/:sessionId/state` returns `at`, the server time its read began. Hand it to the session stream as `since` to start where the snapshot's read did. It also returns `sessionCreatedAt`, when the session it read was created. Hand that to the stream as `session_created_at`, and every connection, reconnects included, answers 404 once the id holds another session. The snapshot's items are sorted with `compareItemOrder`, so two requests' items that share a time and an index are ordered by request id, not by which request was updated last.

- 6bf61dc: On the SQLite and Postgres stores, the durable items a request holds when it settles, including the action's output, are now stored before its final status is written. A client that reads the status and then the items no longer misses them. Items emitted after the final status (by `onFinished` hooks, for example) are not covered (FIX-1749).
- c8c8b38: The collection-state reads, the resource manifest and the session debug routes now answer 404 when a session id changes hands between the route's owner check and its own read, as the other session routes already do, so they never serve another user's session. Session routes that read user- or org-scoped resources (the state snapshot, resource content and state, and the debug routes) now read them under the session they checked, not a second read of the id (FIX-2048, FIX-1854).
- 6306a75: Stopping a request whose approval was already granted, but which has not run again yet (its process died before it continued, so it waits on the durability sweep's re-drive), now stops it: the abort route answers `204` and `ctx.session.stopRequest` answers `"stopped"`, the request ends `aborted`, and the approved step never runs. Before, the stop answered `409` ("stop it again") every time until the sweep re-drove the request, which then ran the approved step and finished `completed`. The gate then records only the stop: the person's answer, and any form data they sent, is not kept. The same holds for a stop recorded on such a request before the sweep reaches it (FIX-2108).
- e11764a: `ctx.suspend()` takes an optional `title`, a short heading for the ask, carried onto the suspension record and the `suspension` item; `message` is then the body under it. The Error Reporter's preview now sends a short title with its count and questions as a markdown body (FIX-2030).
- 2c43888: The stale-request sweep no longer marks a request `interrupted` when it finished while the sweep was running, and `RequestStore.setFieldsIfStatus` can now move a record's status together with its result, which custom request stores must support (FIX-1128).
- 9af8ce5: A dispatched task records what its runs spent on its row (`spend`), every attempt counted, rising while a run works: the board writes it every 2 s and as the request ends, through the new `recordSpend` verb on `TaskCollectionRef`. `listTasks` from `taskToolActions` returns it folded (`taskSpendView`: harness, model, input and output tokens, `null` until reported). Harness runs report spend as they go, keyed by a `runId` with the model the run named, each report replacing the run's last; `readRequestSpend(ctx)` reads a running request's spend so far, and `requestSpendSources` moves from Workforce into core (FIX-2288).
- 6e1a819: The resource content routes no longer render another user's owner-private row as a `contentTemplateRef` template (FIX-1853).
- a26e426: A `response` that exposes only `emit()` now receives `item.updated` events keyed by `itemId`, like every other stream, instead of `id` (FIX-871).
- f741004: A wait whose deadline passes while its request is still parking now resumes at the sweeper's next tick once the park is recorded, rather than about five seconds later. Before, the sweep found the request not yet parked and put the deadline off for its overdue-wait retry, so a `getTask` wait with a short deadline could miss it by seconds when the park's request-end hooks took a while (FIX-2150).
- ce8f765: `RequestHost.resumeWait` now refuses a resume that lands while its turn is still parking as `busy` (retryable) rather than `already-resolved`, so a waited-on task that ends during the park still resumes the waiting turn promptly instead of at the wait's deadline (FIX-2135).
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

## 0.2.0

### Minor Changes

- 6b8bfe4: Sessions a dispatcher ran work in are listable on their flow: `GET /sessions` takes `include=dispatch-runs` (off by default), `listSessions` takes `include`, `FlowNavigator` takes `includeDispatchRuns` and draws a run one level under the session that started it, the DevTool shows runs in the rail and inside a session's block tree on demand in place of its Children tab, and `requestHost.livenessOf` now also answers for a dispatch run under the caller's own principal, tenant, organization and flow instance rather than only for one beneath the asking session (FIX-1440).

  The dispatch-run liveness arm compares the caller's organization against the active-request entry as well as the session record. Both comparisons are required: they read separately stamped rows, and a caller whose organization was not forwarded to the read matched only entries carrying no organization at all.

- 3e43c96: A flow can now be registered and unregistered after the runtime is built — `FlowState.register(flow)` admits one instance and `FlowState.unregister(id)` releases one address, both running exactly the checks construction runs, and a flow registered this way is served from the next request onward without cancelling one already running (FIX-1475).

  A workforce hired at runtime now survives a restart: `defineHiredRosterCollection()` declares the org-scoped roster at `workforce/roster/*`, `reloadHiredSeats({ stores, orgIds, kinds })` reads a whole one back at boot as `{ seats, problems }` for the caller to register a seat at a time, and `seatAddress(orgId, seatId)` is the address a hired seat answers on (FIX-1475).

  Migration: `meta.flowKeys` now reads the registry rather than the construction options, so it lists the instance ids actually being served. An app whose `flows` record keys differ from its instance ids will read different values there than before.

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

- e4b6576: `writable: false` on a resource collection now refuses `create(..., { replace: true })` on an existing instance and `delete`, the same way instance `setState` already does. `create` and `getOrCreate` of a new key stay open (FIX-1510).

### Patch Changes

- 795b550: The debug resource snapshot now reports each resource's `writable` and `llmWritable` settings where they are declared, and the DevTool marks a resource read-only when `writable` is `false` (FIX-1481).
- e4c443e: A task board now reports when it saves a task's result and then cannot announce
  it, instead of finishing the run as though nothing went wrong. The failure lands
  on a persisted `task-board-recorder-failure` item and fails the run once every
  other task has drained; on a handed-off task it fails that child run. `onError`
  does not suppress it. Where the board cannot tell whether the write landed —
  permanently so on a task store you supplied, and on rows that predate write
  provenance — it says `undetermined` rather than assuming the write was lost, and
  hands the row back rather than leaving it claimed. `createRecordSuccess` and
  `createRecordError` composed outside a board raise the failure where it happens,
  since nothing downstream would read the report (FIX-963).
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

- 4e562d0: The chat transport is removed (FIX-1330): `@flow-state-dev/chat-sdk` no longer exists, `chat` is no longer an option on `defineFlow`, `ChatConfig` / `ChatEventBinding` / `validateChatConfig` are gone from core, `"chat"` is no longer a `DispatchType` or a public re-entry source in the engine, and the DevTool no longer renders a Chat provenance badge. Conversational bots are driven through a caller-addressed action in `actions`; platform events ride the webhook transport.
- afcac3d: A flow declares its `cardinality` — `"singleton"` (the default: `myFlow()` is the one instance, addressed by its kind, and `myFlow({ id: "default" })` now throws) or `"collection"` (several configured copies, each registered under its own required `id`) — every address (the action, stream, resume, retry and continue routes, `fsdev run`, dispatchers, BullMQ jobs, MCP, webhook and schedule dispatch) is the exact instance id with no first-registered fallback, every session and request records its owning `flowId` and is refused when reached through another instance (`FlowInstanceBindingMismatchError`; `409 wrong-instance-session` / `wrong-instance-request` / `migration-required` on the routes), and SQLite and Postgres add a nullable indexed `flow_id` column with no backfill (FIX-1321, FIX-1322).
- b3e6e22: Initial release (FIX-1187).
- af40427: Isolated user and org state now belongs to the flow instance that wrote it, not to its kind (FIX-1323). Two registered copies of one `collection` definition keep separate private scope state and separate `flowIsolation: true` resources; a singleton's keys are unchanged, because its instance id is its kind. The exported scope-key helpers (`resolveUserStorageKey`, `resolveOrgStorageKey`, `resolveResourceScopeId`, `resourceScopeIds`) take the instance-bearing shape `{ id, ... }` in place of `{ kind, ... }`. Isolation keys now encode the `(identity, instance)` pair rather than concatenating it, so two different pairs can no longer name one storage cell; an identity or instance id made of ordinary characters keys byte-identically to before, while one containing `:` or `\` is escaped and re-keys. An existing collection deployment with isolated data, or one whose identity ids carry those characters, moves it through the offline cutover documented in Persistence → Who owns a record.
- 5fa52aa: One dispatch protocol: every arrival at a flow — a caller's action, a webhook, a schedule, a task hand-off, an internal dispatch — is a dispatch of one type delivered to one entry addressed by `(type, name)`, with no fallback between types (FIX-1302).

  - **`defineFlow` gains `internal` and `task` entries, nested under their type.** `internal: { actions: { wake: { block } } }` and `task: { actions: { implement: { block } } }` are declared like actions and are definition-only, like the transport maps; the flat `internal: { wake }` / `tasks: { implement }` spelling is refused by name. An `internal` entry is reachable only from a `dispatcher()` inside the flow; a `task` entry is reachable only from a `dispatcher({ type: "task" })` seat on a task board the flow reaches, and `defineFlow` puts each one behind that board's claim gate (the row re-read, the claim verified, the task scope marked, the ticket re-minted) before the block runs. A task entry no board addresses, a task dispatcher no board holds, and two boards addressing one entry are refused at definition. Every entry, of every type, accepts its own `concurrency` (`ActionCore.concurrency`).
  - **`dispatcher()` is the block that sends.** `dispatcher({ name, type: "internal", target, session: { key } | { id }, payload? })` (`InternalDispatcherConfig`) returns a handler carrying its static address, and `defineFlow` refuses an address the flow does not declare — through composition, rescue handlers, and a generator's static `tools`. `{ key }` derives a child session of the running one (minted, then adopted on the same key); `{ id }` delivers into an existing session of the same flow and principal, refuses an unknown id rather than creating one, and is dropped if that session was deleted and recreated between acceptance and the run. A refusal throws `DispatchRefusedError` naming the refusal (`no-entry`, `session-not-found`, `session-not-addressable`, `key-occupied`, `no-dispatch-operation`, `dispatch-rejected`, `external-dispatcher`).
  - **`.forEach()` and `.forEachSideChain()` accept `blocks`.** A per-item factory declares the blocks it can produce, so they are walked for dispatch addresses and merged for resources like a block-shaped call's element. A task board's drain uses it, which is what lets `defineFlow` refuse a flow that reaches a board with a hand-off seat but never declares the entry it addresses.
  - **A task board hands off through a dispatcher seat.** A seat under `workers` is a block; a `dispatcher({ name, type: "task", target, session: "per-task" | "per-worker" | { key: (task) => string } })` (`TaskDispatcherConfig`) in that position hands the seat's rows off to `flow.task.actions[target]` in the child session the policy names. A `task` dispatch carries `{ boardId, seat, taskId, attempt, createdAt, incarnationId?, payload }` (`taskDispatchInputSchema`, `TaskDispatchInput` from core), and the entry's gate re-reads the row and verifies the claim before the block runs. A refused hand-off throws the same `DispatchRefusedError` a `dispatcher()` block throws. An entry a `per-worker` or `key` seat hands off to defaults to `concurrency: "queue"` (an explicit policy wins); a `per-task` seat keeps the flow default. `board.handedOff` lists the seats that hand off; `createTaskGate`, `createHandOff`, `StaleTaskClaimError` and the `TaskSeatRegistry` type are exported from `@flow-state-dev/orchestration/task-board`. `TaskSessionPolicy`, `taskSessionKeyFor`, `bindTaskDispatcher` and `taskBindingOf` are exported from core for substrate code.
  - **A dispatched request is stamped.** It records `metadata.dispatch = { type, target, from, key?, ... }` under `source: "internal"` or `"task"`; the child session it runs in carries `topic` (the key) and `coordinate` (`"<type>:<target>"`) and is listed by `GET /sessions/:sessionId/children` like any other child of its parent.
  - **`task` and `internal` dispatches can never be re-entered** from a public route: retry, continue and resume refuse them, and `publicReentrySources` cannot re-open them.
  - **`createMockTransportHost` publishes `usesExternalDispatcher: false`**, matching the widened `InboundTransportHost` contract.
  - **The dispatch seam is not a named member of the block context** — reach it with `dispatcher()`, or in substrate code with `dispatchThroughSeam` and `markDispatcher`. The Workstream surface this protocol replaces is removed in the same release; see the Workstream-removal note for the renames.

- 4054c64: `dispatcher()` can reply to who dispatched it: `session: { from: true }` delivers into the seam-stamped sender, and a request with no trusted stamp refuses `no-sender` (FIX-1312, FIX-1171).
- fda9b15: Background work is declared with a task-board dispatcher seat and read back as child sessions: a session's children are listed at `GET /sessions/:sessionId/children` through `listChildSessions()` and `useSession`'s `childSessions` / `childSessionsStale`, session-scoped resources shared with them use `sharedToLineage`, and the two `createFlowState` options are `dispatchDrainTimeoutMs` and `maxChildSessionListLimit`; the Workstream surface they replace is removed, `ctx.requestHost.startDetached` and `dispatch: { mode: "detached" }` with it (FIX-1308). From `@flow-state-dev/orchestration/task-board` that removes the detached-mode helpers (`assertDetachedBoardSupported`, `detachedTaskPredicate`, `coordinateKey`, `coordinateLabel`, `workstreamRoutingSeed`, `WorkerCoordinate`, `TaskWorkerDispatch`, `TaskWorkerSlot`, `TaskWorkerSlotRegistry`, `TaskWorkerEntry`, `isTaskWorkerEntry`) and `board.detachedWorkers`; a seat is a block or a `dispatcher({ type: "task" })`, and `resolveWorkerSlots` now returns the bare blocks plus the `HandOffSeat`s (`name`, `label`, `dispatch`) in one walk from the hand-off module. A `{ worker, dispatch }` or `{ block, session }` seat is refused by name at construction. The DevTool's Children panel pairs a child with its task from the dispatch key a `per-task` or `per-worker` seat derives (a `{ key }` policy pairs nothing) and shows the entry it was dispatched for.

### Patch Changes

- 67b4157: `dispatcher()` can address another flow: `flowKind` on an `internal` or `task` dispatcher resolves `action` on that flow's matching entry map and starts the work there, fire-and-forget. `defineFlow` holds one flow's entry maps and skips the check, so the miss is a named runtime refusal — `flow-not-found` for an unregistered flow, `no-entry` for a registered one that declares no such entry — never a retry, a queue, or a fall-through to the sender's own map. A cross-flow `{ key }` child belongs to the addressed flow (its `flowKind`, its state defaults) and roots its own lineage; a reply is the same `{ from: true }` dispatcher pointed back at the sender's `flowKind`. Omit `type` — ordinary dispatchers send `internal`, and a task-board seat is a dispatcher whose `session` is `"per-task"`, `"per-worker"`, or `{ key }` (FIX-1297, FIX-1171 family). The entry-name field is `action`.
- 527c5ca: The DevTool now identifies flows by instance rather than by kind, so two registered copies of one flow each show their own sessions, requests and controls instead of one copy's work appearing under the other (FIX-1324).
- e2fda9d: Resource state writes now reject whole-row Zod `.catch()` fallbacks on the write path (FIX-1264), including when the catch sits under `.nullable()` / `.default()` / `.readonly()`, leaving the stored row untouched instead of persisting the schema fallback.
- ce85e80: Two registered copies of one flow definition can be set up differently: `defineFlow({ configSchema })` declares what a copy may carry, the factory call takes `config`, and blocks read it as `ctx.flow.config` (FIX-1331).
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

## Pre-1.0 history

Captured from the project's pre-Changesets development log (root `changelog.md`,
deleted on FIX-653). Entries are listed newest-first.

### 2026-05-17 — Turn-aware history windowing (FIX-608)

Conversation history packing for generators now operates on turn boundaries — the server-side message-window helper packs whole turns from the end and never splits across token budgets.

### 2026-05-16 — Idempotency primitives on handler context (FIX-402)

`RequestStore` gains `getRunOnceResult` / `setRunOnceResult` to back the new `ctx.runOnce(key, fn)` primitive. Memory and filesystem adapters carry the table. Scope is request-local on purpose; crash-recovery dispatches that mint a new `requestId` start with an empty namespace.

### 2026-05-14 — Delta store verbs (FIX-405)

The in-memory adapter ships the optional `patchField` / `incField` / `pushToArray` verbs. `createScopePersist` feature-detects per call and falls back to `set` when an adapter doesn't advertise the verb. State-and-scopes architecture doc documents the routing decision tree.

### 2026-05-12 — Bash tool: MOAT sandbox adapter (FIX-584)

`createBashCapability` now returns a `cleanupBlock` alongside the capability — wire it into `defineFlow({ request: { onFinished: bashCap.cleanupBlock } })` to release sandboxes at request end. Required for MOAT to avoid orphaning containers; effectively a no-op for the other providers.

### 2026-05-12 — Block trace honors `transient` (FIX-586)

The auto-emit path now reads the originating block's `transient` flag and stamps it on the emitted `block_trace` item. Transient blocks stream their trace lifecycle live to active SSE consumers but rows no longer enter the persisted items log or replay on history reload.

### 2026-05-12 — DevTool: surface context on block failures (FIX-582)

Generator output-validation failures now throw `OutputValidationError` carrying `{ rawOutput, issues, phase }` so the raw model text and Zod issues survive to the trace instead of collapsing to a single message string. Author-thrown `FlowError.details` flows through to `block_trace.error.details` verbatim.

### 2026-05-11 — DevTool full resource visibility (FIX-579)

New privileged debug read surface under `/api/flows/sessions/:id/debug/resources*`. Returns the full server-side resource layer with per-entry `clientView`. Fail-closed — off by default, opt in via `debugEndpointsEnabled: true` on `createFlowApiRouter` or `FSDEV_DEBUG_ENDPOINTS=1`. Loopback-origin gate by default. **Breaking (internal):** the undocumented `include_internal_resources` / `include=internal_state` params on `/state` are removed.

### 2026-05-11 — Session-state schema defaults pre-applied (FIX-561)

`handleCreateSession` now parses an empty `body.state` (or any caller override) through `flow.session.stateSchema` before persisting, so a brand-new session's `state` already contains every declared key with its initial value. Caller-supplied `body.state` still wins; on schema-parse failure the handler falls back to the raw caller state.

### 2026-05-11 — Resource API: multi-segment topics (FIX-561)

`GET /sessions/:id/resources/:ref/:topic` (and `:topic/content`, `PATCH`, `DELETE`) now match topics that contain `/`. The route table uses `*topic` (path-to-regexp v8 wildcard); `stringifyParams` joins the captured array on `/` before the route builder runs. A topic literally named `"content"` remains shadowed by the resource-content route.

### 2026-05-10 — Scheduled actions: declarative cron (FIX-440)

New `schedules?` config block on `defineFlow` accepting a typed `static` map and a dynamic `resolve(scheduleId, ctx)` hook. Cron strings validated at registration for static entries and at dispatch for dynamic ones. New `createBearerSecretPrincipalResolver` exported for the canonical shared-scheduler-secret pattern, with constant-time `timingSafeEqual`. `RequestRecord.source = "scheduled"` plus structured `metadata` (`scheduleId`, `origin`, `cron`, `nominalFireTime`, `dispatchedAt`, `timezone`).

### 2026-05-07 — `useClientData` mid-stream state changes (FIX-576)

Scope-level `patchState` / `setState` / `incState` / `pushState` / `setStateRecord` / `deleteStateRecord` / `atomicState` now emit `state_change` SSE items with the matching `scope` value, where previously only sequencer / target-state writes emitted on the wire.

### 2026-05-07 — Container lifecycle: in-flight signal (FIX-574)

Server now emits `container` items with `status: "in_progress"` when a sequencer or router scope opens, then patches via `item.updated` when it closes. First public-channel item type to use the `item.updated` primitive.

### 2026-05-07 — Block trace unification (FIX-573) [BREAKING]

Server emits a single `block_trace` item per block run, replacing the old `block_output` / `block_debug` split. Block traces stream live: an in-progress trace appears when the block starts, with input, prompt, and output filled in via `item.updated` events. `block_tool_output` renamed to `tool_output`.

### 2026-05-07 — Action POST disconnect no longer kills runAction

The HTTP request signal is no longer propagated into `runAction` via `actionInput.signal`. A tab refresh or browser-side cancel of the originating POST no longer aborts the in-flight execution. Refresh midstream now resumes against the still-running request.

### 2026-05-07 — Store-driven live tail (FIX-569)

The in-process active-streams registry is replaced by `RequestStore.subscribeToEvents`. SSE clients can now tail an in-flight request from any instance. `getEvents` widens with optional `fromSequence` for cursor reads. Conformance harness `createRequestStoreConformanceTests` shipped via `@flow-state-dev/engine/testing`. Long-running flows are no longer at risk of registry eviction; the legacy 5-minute TTL is gone.

### 2026-05-07 — Lazy collection state, query interface, resource manifest (FIX-427) [BREAKING]

New paginated list endpoint (`GET /sessions/:id/resources/:ref?limit=&offset=&topicPrefix=`) and single-item state endpoint. Pagination returns `{ offset, limit, total, hasMore, nextOffset }`. New manifest endpoint (`GET /sessions/:id/manifest`) describes every public resource on a flow.

### 2026-05-07 — `item.updated` SSE event (FIX-572)

New `item.updated` event with `{ itemId, patch }` shallow-merge semantics. New `emitItemUpdated(itemId, patch)` on `ResponseEmitter`. Updates for an unknown `itemId` are dropped with a debug event; updates after `item.done` apply normally.

### 2026-05-07 — Filesystem trace store + dev defaults (FIX-558)

New `FilesystemTraceStore` and `createFilesystemTraceStore`. Registry factories now pick `traceStore.maxRequests` from environment — 1000 when `NODE_ENV=development`, 50 otherwise; explicit config wins. New `createTraceStoreConformanceTests` helper exposed at `@flow-state-dev/engine/testing`. Trace events now survive `fsdev dev` and kitchen-sink `STORE_TYPE=filesystem` restarts.

### 2026-05-07 — Lift `.sideChain()` background tasks (FIX-554) [BREAKING]

The request executor now drains a single per-request background-task pool exactly once before terminal status. Inner sequencers no longer auto-await their own list. The SSE stream stays open until the drain completes; `sideChainTasks: N` status emissions reflect the request-level pool count.

### 2026-05-06 — `clientData` privacy fix + rename (FIX-505) [BREAKING]

The default session snapshot route no longer ships `response.state`. DevTool escape hatch: `?include=internal_state` re-attaches raw state under `internalState`. `FlowClient.state.getSessionState/getUserState/getOrgState` removed.

### 2026-05-06 — Trace channel separation, `step_error` removed (FIX-506) [BREAKING]

New `traces: TraceStore` on `StoreRegistry` with in-memory (default 50 requests, 5 MB/request) and SQLite implementations. Trace items ride the same SSE wire but are server-filtered by default; subscribe with `?include=trace`. The `?unfiltered=true` query param is renamed and gone. `emitWorkStepError` removed.

### 2026-05-06 — `mapModelOutput`

The AI SDK v6 bridge now passes `toModelOutput` from a tool block's `mapModelOutput` so providers materialise next-turn tool-result content from the mapper's string. Devtool inspection emits a transient `block_debug` carrying the mapper output, gated by `FSDEV_TRACE_OBSERVABILITY`.

### 2026-05-02 — MCP server adapter (FIX-22)

`createFlowApiRouter` now accepts `adapters: [createMcpTransportAdapter()]`. Every flow with `mcp.enabled: true` becomes its own MCP server at `POST /api/flows/:kind/mcp`. Authentication runs through the existing `host.resolvePrincipal` hook; `PrincipalResolutionError` maps to HTTP 401 + JSON-RPC `-32001` with `WWW-Authenticate: Bearer realm="MCP"`.

### 2026-05-02 — Memory pipeline + naming reliability fixes

Server-side `itemToLLMMessages` now reads `bto.toolCall.alias ?? sanitizeToolName(bto.toolCall.name)` so historical tool-call/tool-result replay carries the same model-facing name the model produced on the original turn.

### 2026-05-02 — Resource content moved out of scope records (FIX-347)

Execution context, state routes, and resource routes read and write content through `stores.content` directly. The legacy on-record content path and its merge logic are gone. Filesystem adapter writes each resource as a real file under `data/content/<scope>/<id>/<key>`. Operators upgrading from a build that persisted inline content must copy each record's old `resourceContent` map into `ContentStore` before deploying.

### 2026-05-01 — Per-scope FIFO mutation queue (FIX-492)

Server-side in-memory state container now serializes mutations through a per-`StateContainer` FIFO queue. External-store scopes (filesystem, sqlite, postgres) keep optimistic CAS. New `flow.request.mutationTimeoutMs` (default 30s) bounds worst-case waits.

### 2026-04-30 — `emit*` default-transient decouple (FIX-478)

`ctx.emitMessage()` / `emitComponent()` defaults changed at the emitter layer — neither now inherits the producing block's `transient` flag. Documents the **keyed snapshot** pattern (component item with stable `key`, latest-wins per `${requestId}:${key}`).

### 2026-04-30 — SSE noise reduction (FIX-477)

`applyMutation` now no-ops when the proposed next state deep-equals current — no persist, no `state_change` SSE emission, helper returns `false`. New `transientSlot()` helper for sequencer state fields that should never appear on the wire or in checkpoints.

### 2026-04-30 — `content.delta` non-replayable (FIX-479)

`content.delta` events no longer persist to the events log and no longer await the `flushEvents` durability barrier. Per-token disk round-trips no longer serialize concurrent worker streams. Live SSE consumers, devtool observers, and the in-memory event buffer continue to receive every delta.

### 2026-04-30 — Connection resilience (FIX-476)

Server emits `: ping\n\n` SSE comment frames on every live and GET-attach response (default 15s). Heartbeat injection moved out of `@flow-state-dev/vercel` so every deployment gets it. New server-internal sweeper marks `in_progress` requests whose executor heartbeat stopped as `interrupted`. New read-only `GET /api/flows/:flowKind/requests/:requestId/status` endpoint.

### 2026-04-29 — Per-flow authentication (FIX-23)

`createFlowApiRouter({ resolvePrincipal })` adds the host-level fallback. New helpers: `createHmacVerifier` (webhook signatures with timestamp tolerance and constant-time comparison), `createHs256JwtVerifier`, `extractBearerToken`. `requireUser: false` and `requireOrg: true` are enforced at the action route.

### 2026-04-29 — Inbound transport adapter contract (FIX-438)

New `InboundTransportAdapter` contract. Every entry point — HTTP, MCP, webhooks, scheduled actions, custom transports — implements the same factory shape. `createFlowApiRouter` ships with a built-in `HttpTransportAdapter`; new `adapters?: InboundTransportAdapter[]` option mounts additional transports with path-collision detection. `source` is a first-class field on `RequestRecord`.

### 2026-04-28 — Interrupted-request recovery

New `POST /api/flows/users/:userId/check-interrupted` endpoint sweeps stale `active_requests` and transitions matching `in_progress` records to `interrupted`. Long-running dev servers and serverless deployments now have an on-demand reconciliation path.

### 2026-04-28 — Generator debug capture: user messages

`BlockDebugPayload` adds optional `user` and `history` fields capturing the user-slot messages and resolved conversation history sent to the model. Gated by `FSDEV_TRACE_OBSERVABILITY=true`.

### 2026-04-28 — Durable sequencer checkpoint schema (FIX-401)

`CheckpointStore` implementations for memory, filesystem, SQLite, and Postgres. Resume-from-checkpoint runtime is a follow-on.

### 2026-04-26 — Org scope rename (FIX-428) [BREAKING]

Server-side rename of `project` → `org` in stores, routes, and request handling. Action route rejects requests against unbound sessions with `400 OrgRequired` when a downstream block declares `requireOrg: true`.

### 2026-04-24 — Cross-flow schema registry + per-flow isolation (FIX-431)

`FlowRegistry.register` collects every non-isolated flow's user/project schemas and throws `CrossFlowSchemaConflictError` at registration time on incompatible declarations. New `FlowRegistry.describeSharedSchemas()` for diagnostics.

### 2026-04-11 — DevTool: View Sequencer State (FIX-348)

Sequencer state-snapshot trace items emitted at each step boundary on the server side, captured into the trace store for both live and replay.

### 2026-04-11 — `defineCapability()` (FIX-351)

Server-side runtime wiring for capability installation, transitive composition, and `ctx.cap.{name}.{fn}` memoized helper resolution.

### 2026-03-20 — Resource Namespaces (FIX-98)

Full server runtime for namespaces in `createExecutionContext`: flat storage model (instances coexist with static resources), schema validation on create, eviction persistence, and hook context wiring.

### 2026-03-01 — Sequencer container item emission (FIX-8)

Server execution/context wiring emits `container` stream items whenever a scoped sequencer/router frame with container config is entered.

### 2026-03-01 — Block resource declarations (FIX-92)

Server wiring for the declared-resources pipeline: flow scope configs honor block-collected `sessionResources` / `userResources` / `projectResources`.

### 2026-02-27 — Server runtime logging improvements

Added structured action/block execution logging with default console output, bounded payload summaries, retry visibility, and terminal error logs. New `RuntimeLogger` hooks (`logger` option on `runAction` / `executeBlock`) plus reusable helpers (`DEFAULT_RUNTIME_LOGGER`, `summarizeForLog`, `createExecutionLogContext`).
