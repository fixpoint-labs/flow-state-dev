# Weekly review · 9–16 Dec 2026

## Verdict

The week added net weight, and most of it is one shape: the app kit, plugins, and Teammates on that host. The thing to act on is three sentences that still teach a shape the same week removed. A reader who follows them puts `.hook(`, a kit folder, or `readWorkforce` back.

## The week in numbers

Window: pull requests created on or after 2026-12-09, through the run on 2026-12-16. The search returned 148.

| | |
|---|---|
| PRs opened | 148 |
| Merged | 118 |
| Closed without merging | 9. Counted, not reviewed |
| Still open | 21, of which 8 are drafts |
| Issue ids in titles | 64, plus 23 PRs with no issue id |
| Lines, summed per merged PR | +88,928 / −29,403 (a stack's later PR is counted again). Net +59,525 |
| Lines on `main` since `66c7701a06` (the commit before 9 Dec) | +83,874 / −25,785 across 2,561 files. Net **+58,089** |
| `packages/*/src/index.ts` export lines | +54 / −55, almost all the mixin rename |
| `mechanisms.yaml` | 10 ids added (`app-folder-scopes`, `app-kit-settings`, `app-keys`, `app-folder-trust`, `app-ui-slots`, `app-host`, `app-cli`, `app-admin`, `plugins`, `sign-in`). `capability` renamed to `mixin`. No merged export still missing a row that the area reviews found |
| Classifier labels | 18 PRs `new-mechanism`, 27 `mechanism-overlap`. Treated as leads. The ones checked extend the new app-kit rows, `hook`, `mixin`, or `worker-loader` |

The largest thread is the app kit and plugins (FIX-3165, FIX-3166, FIX-3151 and their children). FIX-3256 renamed capabilities to mixins in one PR (+9,092 / −8,886) and left no `defineCapability` alias.

## In-flight map

Live Linear status was not available. "Incoming" means an open PR, or a merged spec whose implementation PR has not merged.

| Id | What it will change | State | Signal |
|---|---|---|---|
| [WEEKLY-2026-12-02](../../WEEKLY-2026-12-02/SPEC.md) | One retry loop. A plain `TypeError` fails once on a tool and on a block | Spec PR #6286 open. Code unbuilt | Not re-filed |
| [WEEKLY-2026-11-25](../../WEEKLY-2026-11-25/SPEC.md) | A finished task shows its report once | Spec merged. Code unbuilt | `echoes` still at `packages/teammates/src/lib/task-rounds.ts:34` (moved from `labs/teammates` with Teammates) |
| FIX-3161 | Plugin Builder, a teammate that writes plugins | Spec merged #6516. Slices open #6543, #6570, #6572 | Nothing on `main` builds it |
| FIX-3272 | Sidebars a plugin can add, a rail, a right panel | Spec #6548 and draft impl #6567, both open | Extends FIX-3179's slots. The merged tabs are the thing it renames |
| FIX-3258 | A conversation starts without a Git checkout; one place decides the coding default | Spec merged #6551. Amend #6565 open. No implementation PR merged | `?? "cursor"` at `packages/teammates/server/kit.ts` and `host.mts` is the spec's "Replaces" table |
| FIX-3257, #6555 | One start command, `flow-state` and root `pnpm dev` | Open | Edits `apps/super-app/README.md` |
| FIX-3259, #6556 | A credential-free demo of one delegated task | Spec open | Not built |
| FIX-3174, #6521 | `agents-skills` and `claude-skills` as plugins | Open | FIX-3166's 15 Dec amendment chose plugins over kits. The PR matches it |
| FIX-3260 #6554, FIX-3269 #6533, #6566, #6568, #6569, #6571, #6563 | Phone drawer, quit log, copy button, first asks, hire blank, catch-me-up, Dock badge | Open, several drafts | Not reviewed as shipped |
| #6318 | Project spec: Teammates and plugins | Open, never merged | Not a finding |
| #6524 | Reserve top-level `plugins/` in the repo layout | Open | Not reviewed as shipped |
| Older, still open | FIX-917 #866, FIX-2615 #5010, kit drafts #5434–#5436, realtime project spec #5508, #5688, #6132, #6258, #6266, #6267, #6272 | Open, created before this window | Not this week's net |

## Findings

| # | Kind | Severity | PRs | Where (`file:line`) | What happened | In-flight status | Smallest fix |
|---|---|---|---|---|---|---|---|
| 1 | Incoherence | Medium | #6372 (FIX-3196), #6520 (FIX-3256) | `.changeset/a-capability-preset-fills-a-hook.md:9`, `.changeset/memory-records-through-its-capability.md:8`, beside `.changeset/a-hook-is-placed-as-a-block.md:12`. Sweep: `docs/contributing/glossary.mjs:848` (`files: CODE`) | FIX-3196 refuses `.hook()`. Two pending notes, both touched by the mixin rename on 15 Dec, still teach `.hook(answerCompleted, { alongside: true })`. The memory note says to write it *where* `.sideChain` was. The sweep does not read changesets, and its pattern does not match a backticked `` `.hook( `` | unowned | Rewrite both notes to `.sideChain(answerCompleted.block)`. Point `hook-declarations` at `.changeset/*.md` and at that backtick form. Exempt the removal note by file |
| 2 | Incoherence | Medium | #6411 (FIX-3172) | `docs/architecture/overview.md:77`, `packages/workforce/src/loader/structural-directory.ts:11`. The rule that won: `docs/architecture/kits.md:52` | The overview's locked boundary still says the engine reads a kit's folder through a reader only the kit's server entry imports. The codegen comment still says those primitives are shared by every kit's folder reader. `kits.md` says no kit owns a folder | unowned | Rewrite both sentences to `kits.md`: the app names `folders.scopes`, slots read them, one shared walk |
| 3 | Leftovers | Medium | #6411 (FIX-3172) | `packages/workforce/src/worker-packages.ts:99`, `:167`. Comments: `manifest.ts:43`, `:57`, `:83`, `hire.ts:983`, `installation.ts:109`. The pin: `packages/workforce/test/worker-packages.test.ts:303`. The export: `loader/index.ts:18` | `readWorkforce` is gone. Two hire errors still tell the reader to call it, and one tells them to see `packageErrors`, which is not a field (the only other hit is the test). The public `WorkerManifest` comments name the same removed function | unowned | Name `readWorkforceRoster`. Drop `packageErrors` from the error and from the assertion. The test already checks the worker id and the path |
| 4 | Inconsistency | Low | #6520 | `docs/architecture/overview.md:150`, `docs/architecture/dispatched-work.md:373` | The rename turned the English word "capabilities" into "mixins". Utility blocks are not `defineMixin`. `AbortSignal` and `ResponseEmitter` are not mixins. The glossary exempts the English word. `check-retired-terms` passes | unowned | Restore "capabilities" (or "features") in those two sentences |
| 5 | Inconsistency | Low | #6345, #6378, #6486, #6518 | `CLAUDE.md:118-157` | The package map has no `@flow-state-dev/app`, no `@flow-state-dev/teammates`, and no `apps/teammates-desktop`. The shift-manager row still says the lab runs over `fsdev dev --app`. `packages/shift-manager/cli/bin.ts:8` serves it with `runAppHost` | unowned | Add the three rows. Say shift-manager is served by the app host |
| 6 | Leftovers | Low | #6411 | `packages/workforce/src/loader/resource-walk.ts:1-29`, `structural-directory.ts:1-14`. Spec: `specs/issues/FIX-3172/SPEC.md:104` says those files are **Removed**; `:122` **Leaves** `fsdev gen`'s walk | The files stayed, and the header says a new place is a visit on the walk and an entry on the list. The Leaves row allows `fsdev gen`'s walk. The Removed row names these files. Not a second loader: the kit reads through `workforceFileSlots` | unowned | Move the two files under `codegen/`, where their caller is, or amend the Removed row. Not in the spec |

### 1. Two pending notes teach a call the week refused

`isRetryable` is not this item. This one is the placement.

FIX-3196's note, line 12: move `.hook(h, { alongside: true })` to `.sideChain(h.block)`. The preset note, line 9, still says the block "declares them, with `.hook(answerCompleted, { alongside: true })` or the like." The memory note, line 8, says to write that call where `.sideChain(mem.captureFromItems)` was. `git log` shows both files changed on 15 Dec by FIX-3256 (`bf9e441fdf`, `822a0c6dd2`). The sweep's `files` is `CODE`, which is `packages|apps|labs|examples` source, not `.changeset`. The pattern's call form is `).hook(` or a line that starts with `.hook(`. A backtick in the middle matches neither.

`node specs/issues/WEEKLY-2026-12-09/poc/stale-names/check.mjs` on this tree prints `FAIL · 10` and exits 1. Two of the ten hits are these notes. The other eight are the folder sentences and the `readWorkforce` / `packageErrors` names.

### 2. The overview still describes a kit folder

`overview.md:77` is in the locked boundary list. `kits.md:52` is the paragraph under the kit example. `structural-directory.ts:4-11` says the kit reads through `./slots` and then says the primitives are "shared by every kit's folder reader." The second clause is the old shape. The first clause is the one that matches the code (`workforceFileSlots`, `fillSlotsFromFiles`).

### 3. The hire error names a removed export

`rg readWorkforce packages/workforce/src` hits the two error strings, five comments, and the real names `readWorkforceFills` / `readWorkforceRoster` in the loader. `rg packageErrors packages/workforce` hits `worker-packages.ts:167` and `worker-packages.test.ts:303` only. `loader/index.ts:18` exports `readWorkforceFills` and `readWorkforceRoster`.

## Already handled by incoming work

| Candidate | Owner | Why it is not a finding |
|---|---|---|
| Two retry loops, plain `TypeError` | [WEEKLY-2026-12-02](../../WEEKLY-2026-12-02/SPEC.md) | Open spec. Not re-filed |
| A finished task's report hidden by an 80-character match | [WEEKLY-2026-11-25](../../WEEKLY-2026-11-25/SPEC.md) | Still unbuilt, now at `packages/teammates/src/lib/task-rounds.ts:34` |
| A second key loader, a second restart parent, a second settings loader, a live `.fsdev` data root, a second sign-in gate, Teammates' own init/doctor/supervise | FIX-3165, FIX-3176, FIX-3177, FIX-3181, FIX-3188, FIX-3212, FIX-3230, all merged | `readKeys` is the only key loader. `runAppHost` / `restart-parent.ts` is the only supervisor (`exit(75)` once, in `requestRestart`). `kitSettings` is the only settings reader. `.fsdev` in package source is the refusal in `OLD_LAYOUT` (`packages/core/src/flow-state-dir.ts:49`) plus `*.fsdev.config.mts` names. Teammates' `server/` no longer has `gateway.ts` or `sign-in.ts` |
| `defineCapability` / `ctx.cap` after the rename | FIX-3256, #6520 | Zero hits in `packages/*/src`. No `./capability` export. `check-retired-terms` passes. Store-adapter slots, `GET /capabilities`, and protocol fields stay, and the glossary exempts them |
| A second hook placement | FIX-3196 | `.hook()` remains only as a refusal. The two internal raises (`raiseBlockPoint`, `raiseCarriedHook`) are different jobs |
| Workforce `directory` and `readWorkforceFolder` | FIX-3172 | Both gone. `workforceFileSlots` is the fill. The leftover names are finding 3, not a second loader |
| A second loop cap beside FIX-3159 | FIX-3159 | The stop-at-6 is gone. `messages.budget` stays on purpose as the backstop |
| A second coder flow | FIX-2883 | One `CODER_FLOW` in harness-manager. Teammates and Shift Manager do not own one |
| Sidebar rails beside FIX-3179 | FIX-3272, #6548 #6567 | The spec extends the merged slots and says so. `PANEL_TABS` is the right panel, named as FIX-3278's |
| Several start commands | FIX-3257, #6555 | The open PR adds `flow-state` and root `pnpm dev` |
| Coding default copied in three places | FIX-3258 | No implementation PR has merged. The literals are in the spec's Replaces table |
| `agents-skills` as a second kit | FIX-3166 amendment, 15 Dec, and #6521 | The owner chose plugins. The open PR is that choice |
| Plugin Builder as a second way to change Teammates | FIX-3161 | Slices are open. Kit Builder (#6297) closed unmerged |
| `onUndeliverable` beside `orchestration.taskUndeliverable` | FIX-3143's spec, Leaves row, names FIX-3118 | The callback is the board's own line to the conversation. FIX-3118's spec PR #6197 closed unmerged on 6 Dec. See Raise |
| Super-app README still says `~/.flow-state/` holds keys and other apps' data lives under `.fsdev/` | FIX-3257, #6555 | That PR already edits `apps/super-app/README.md`. The two bullets are `README.md:57-58` and `:64`. `writeKeys` refuses the user scope (`packages/app/src/keys.ts`). Raise, below |
| Two copies of applying `readKeys` to `process.env` | FIX-3176 | `load-keys.ts` and `openAppFolder` each apply once, for a different host. `keys.ts` says the host applies the result itself. Not a second loader |
| Admin-action call spelled in the page, in Teammates, and in the desktop menu | FIX-3227, FIX-3156 | `useGuarded` and `useAdminAction` are about ten lines each. The desktop menu builds the request because it is not in the page. Below the line for a finding |

## Raise on incoming work

Do not build these here.

- **FIX-3257, #6555.** While that PR edits `apps/super-app/README.md`, the keys bullet and the `.fsdev` bullet should match `readKeys` and `.flow-state/data/<app>/`. A separate edit will conflict with the same file.
- **FIX-3118.** FIX-3143 left `onUndeliverable` (`packages/workforce/src/conversation-board/delivery.ts:59` and the orchestration delivery beside it) until FIX-3118 moves the report into its kit. #6197 closed without merging. Reopen or file the removal. Do not add a third path in this spec.
- **FIX-3272.** `packages/teammates` still says "tab" and passes `collapsed`. The open spec removes both. Align when #6567 lands.

## Patterns to encode

One class, two threads. A mechanical rename (FIX-3256, #6520) rewrote the files it touched and did not re-check a retirement that had landed the same week (FIX-3196, #6372). The hook sweep does not read `.changeset`, so the rewrite stayed green. The same pass also turned the English word "capabilities" into "mixins" in two architecture sentences (finding 4). Input for `distill-lessons`: a rename that edits a pending note should be read by the retirement that note can violate.

Not yet a class: FIX-3172's debt table says `resource-walk.ts` is removed, and its Leaves row keeps `fsdev gen`'s walk. One spec, one disagreement with itself. Finding 6.

## What you didn't cover

- **Closed without merging (9):** #6484 (FIX-3143 draft, the spec names it as not approved), #6480 (`spec(FIX-3147)`, a `when` on a hook fill), #6399 (FIX-3204 draft), #6299 (concept doc, draft), #6297, #6288, #6287, #6285, #6284 (superseded drafts of kit builder, the DMG, the server install, settings, and kits). Counted. Not reviewed.
- **Linear.** `LINEAR_API_KEY` is unset and no Linear MCP tools are connected. Incoming work was judged from retained specs, open PRs, and whether a merged non-spec PR names the id. This review's issue was not filed. The directory id is `WEEKLY-2026-12-09`.
- **No Cursor automation PR** for this id. None was expected: no Linear issue was created.
- **`graft` is not installed** on this machine. Counts are from `rg` and from `git diff 66c7701a06 origin/main`.
- **Large diffs read at the entry points, not line by line:** the app-kit stack (FIX-3176 through FIX-3230), the desktop packaging (#6486, #6518, #6522), and FIX-3256's rename. Area reviews checked the anchors in `mechanisms.yaml` against the code: one key loader, one restart parent, one settings reader, one sign-in, one UI fill build, one workforce file fill.
- **`docs/contributing/docs-revamp/**` and `apps/docs`.** User pages still say `.fsdev/` and `directory`. They are written at release. Fact sheets under docs-revamp are working notes, not the architecture contract. `docs/architecture` has no `.fsdev` path except where a page is quoting a refusal. The overview sentence in finding 2 is the architecture miss.
- **Correctness, noticed and not filed.** The desktop pack reader (`packages/teammates/src/lib/desktop-packs.ts:40`) reads `body.message` only. The page's `refusal` (`packages/app/src/react/plugin-manager.ts:181-184`) also reads `body.error.message`.
