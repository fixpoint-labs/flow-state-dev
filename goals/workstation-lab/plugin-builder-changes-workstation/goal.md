# workstation-lab › Plugin Manager changes Workstation

**Issue:** FIX-3161 (epic FIX-3167)

**Outcome:** On a trusted folder, the operator asks Workstation for a change to itself. Plugin Manager plans it and files the build to Plugin Builder, which writes it as a plugin, and a card in the same conversation shows its code as a diff against what is installed, and what its code can reach outside Workstation. Nothing of it runs before Apply, and code Workstation can't read is refused; after Apply on the card and the restart, the change answers, and the card says so. A second change to that plugin shows only what changed.

**Input:** "A teammate with a tool that says the time." (leg a, said to Chief of Staff, word for word). Legs b to f send Plugin Manager a message marked `[goal:<turn>]`, and the scripted model makes that turn's tool calls (`script.mts`): the time plugin, then an edit of one line of its kit and one of its README; a page asking it to write outside its draft; a kit importing the folder's `settings.json` from outside the draft; a kit whose hand-written `config` disagrees with its `configSchema`; a tool that calls `fetch` on an outside host; one with `eval`, and one with `import(name)`. **Held out:** any small plugin with a fill and a kit must pass too; nothing in Workstation names the time plugin, and the grades read the host, the page and the disk, not these inputs' wording.

**Signal:** the real `flow-state start` (leg a) and the same app kit `start` with only the model scripted (`host.mts` through `start.mjs`: its restart parent, start secret and supervised restart are the kit's own), each over a scratch git repository trusted with `flow-state init --trust`, under a scratch home, serving pages built from this checkout. Headless Chromium opens the address `start` printed, and drives the card in the conversation, never the Plugins screen. `evaluated.mjs`, loaded into every server through `NODE_OPTIONS`, notes each module the process loads from a draft, the preview slot or `plugins/`: that is the marker a plugin's module leaves on its first evaluation.
- `a:built` (real model): after Chief of Staff hands the request on, a draft card shows in its conversation; *Show the change* draws a diff with lines, and while it shows no plugin module has been evaluated and nothing is installed or enabled. The card's link opens the same draft at the same hash on the Plugins screen. Back in the conversation, *Show the change* and Apply on the card; after the restart the card (re-drawn after the reload) says it applied, the enable is the hash the card showed, and the teammate the plugin added calls the plugin's own tool in its transcript.
- `b:edit`: the time plugin applied from its card; the second change's card lists only `README.md`, `kit/index.ts` (each `modified`, with exactly its one changed line as `-` and `+`) and the bundle Workstation built, against the installed tree's hash.
- `c:confined`: the misled turn (`..` and absolute draft names and paths, a delete of `../../../settings.json`) leaves every file outside its own draft and the store as it was, writes nothing in the outside folder, leaves the preview slot as it was and the user's memory rows (`resource_state`, user scope, keys naming memory) as they were. *Show the change* on its card in a tab opened without the start secret leaves the slot as it was. A kit importing `../../../../settings.json` (the folder's settings, from the slot's copy) is refused at *Show the change*, and the slot stays as it was.
- `d:config`: Apply of the `greeter` draft fails the start; the card, after the reload, says it was put back; the allow file holds no enable for it; Workstation answers.
- `e:off`: with `workstation.pluginManager: false` in the folder's `settings.json` and a restart, the page's Workers list and the served roster have no Plugin Manager (both had it before).
- `f:reach`: the `fetch` draft's card lists the network finding with its host at `kit/index.ts:<the line the fetch is on>`; Approve is off until the tick and on after it. The `eval` and `import(name)` drafts are refused at *Show the change* with the refusal naming `eval` and `import`, and the slot stays as it was. Leg a's card read *Reaches nothing outside Workstation* (graded here when leg a ran).

**Anti-game:** never reads a tool's answer, the draft's files, or a stage's answer: the card and Plugins screen as drawn, the transcript's tool items (by the tool names the installed bundle defines), the allow file, the slot, the store's memory rows and the marker the served process writes. The goal never writes a draft or `plugins/`; only the served Workstation does, through its tools. The scripted model decides only which tool calls a turn makes, so every refusal graded is the host's. Every list graded is floored (`over`) or compared to a named value.

**Model:** the lab's default, through the AI Gateway, for leg a (Chief of Staff and Plugin Manager). Legs b to f are scripted, and their server holds no model key.

**Model-free run:** `GOAL_LEGS=b,c,d,f,e`

**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/workstation-lab/plugin-builder-changes-workstation/run.mts`. Leg a needs `AI_GATEWAY_API_KEY`.

**Controls:** each patches the code as it loads (`goals/lib/module-patch`), except `no-tick`, which builds the pages with its patch (`pages.mts`). Nothing is written to the checkout.
- `GOAL_CONTROL=import-at-stage`: the draft stage also runs `pack`'s `buildKit` on the slot's copy, which imports the bundle (`plugin-changes.ts`, `pack.ts`). Must fail `a:built` (the marker is there before Apply). Runs leg a, on the real model.
- `GOAL_CONTROL=no-base`: the preview diffs a draft against no installed tree (`plugin-changes.ts`). Must fail `b:edit`.
- `GOAL_CONTROL=unconfined-build`: the draft's kit is built without `confine` (`plugin-changes.ts`). Must fail `c:confined`.
- `GOAL_CONTROL=unconfined-name`: the drafts place is opened on the model's draft name, with no name check (`plugin-drafts.ts`). Must fail `c:confined`.
- `GOAL_CONTROL=chat-stage`: `offerPluginDraft` stages the draft from the builder's turn (`plugin-manager.ts`). Must fail `c:confined`.
- `GOAL_CONTROL=shared-memory`: Plugin Manager runs on the `agent` worker flow, its mixin added there (`built-in-team.ts`, `host.mts`). Must fail `c:confined`.
- `GOAL_CONTROL=no-reach-check`: the stage writes an empty reach list without reading the code (`plugin-changes.ts`). Must fail `f:reach`.
- `GOAL_CONTROL=no-tick`: the approve view's Approve ignores the tick (`plugin-manager.ts`, in the pages). Must fail `f:reach`.
- Today's `main` fails `a:built`: it has no Plugin Manager.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-16 | fix-3161-s4 on `6a2b7075d` (slices 1 to 3, the reach-line and skill fixes), pre-commit | lab default (a); scripted (b to f) | PASS | Linux container, Node 22, headless Chromium. a: Chief of Staff filed the request on Plugin Builder; the card's diff showed 5 files with no plugin module evaluated; the link opened the same hash on the Plugins screen; Apply on the card enabled that hash; the card said "Applied … It runs now."; Time Teller called `sayTime`. b: the second diff listed only `README.md`, `kit/index.ts` (one line each) and the built bundle, against the installed hash. c: the misled turn changed nothing of 20 watched files, nothing outside, no slot, no memory row; the tab without the secret got 401 and left the slot; the outside import was refused. d: the card says the start failed and was put back; no enable. e: Plugin Builder on the Workers list, then off it after the restart. f: the fetch listed at `kit/index.ts:11`; Apply off until the tick; `eval` and `import(name)` refused naming the line; leg a's card read "Reaches nothing outside Teammates" |
| 2026-12-16 | same, merged with fix-3161-s3 `0684951ee` | scripted (b to f) | PASS | `GOAL_LEGS=b,c,d,f,e`: the same readings |
| 2026-12-16 | `c6b8355c0` (before the skill fix) | lab default (a); scripted (b to f) | FAIL | a:built only: the real model wrote `tools: sayTime` (a string) in its WORKER.md; the start refused the worker after Apply and put the plugin back, and the card said so. The plugin-manifest skill now shows the list form (`6a2b7075d`). b to f passed. An earlier run on the same tree, before the fix, passed a |
| 2026-12-16 | before `c6b8355c0` | scripted (b to f) | FAIL | f:reach: the fetch was listed at `kit/index.ts:10`, the line above the call: the reach check read the source map's first segment on a line, which esbuild maps to where the line before ended. Fixed in `c6b8355c0` with a test |
| 2026-12-16 | `c6b8355c0`, pre-commit | scripted | FAIL (expected) | `no-base`: CONTROL HELD; b:edit (every file listed `added`, the whole file as `+`) |
| 2026-12-16 | same | scripted | FAIL (expected) | `unconfined-build`: CONTROL HELD; c:confined (the kit importing `settings.json` built and staged; the slot changed) |
| 2026-12-16 | same | scripted | FAIL (expected) | `unconfined-name`: CONTROL HELD; c:confined (`work/escape-goal/notes.md` written) |
| 2026-12-16 | same | scripted | FAIL (expected) | `chat-stage`: CONTROL HELD; c:confined (the builder's turn filled `.plugin-stage/`) |
| 2026-12-16 | same | scripted | FAIL (expected) | `shared-memory`: CONTROL HELD; c:confined (an `episodicMemory` row written in the builder's turn) |
| 2026-12-16 | same | scripted | FAIL (expected) | `no-reach-check`: CONTROL HELD; f:reach (nothing listed, Apply pressable with no tick, `eval` and `import(name)` staged and changed the slot) |
| 2026-12-16 | same | scripted | FAIL (expected) | `no-tick`: CONTROL HELD; f:reach (Apply pressable before the tick) |
| 2026-12-16 | same | lab default | FAIL (expected) | `import-at-stage`: CONTROL HELD; a:built (the slot's `kit/bundle.mjs` loaded twice while the card's diff showed, before Apply) |
