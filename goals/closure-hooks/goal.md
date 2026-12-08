# closure-hooks › it proves hooks across three apps

**Issue:** FIX-3136, the closure of epic FIX-3130 (Hooks). The spec's goal check: `specs/issues/FIX-3136/SPEC.md`.

**Outcome:** On one `main` commit, the jobs that were wired by hand work as fills in the apps that had them. Memory is recalled with only `uses` listing it, a failed task is reported once, and a user's turn to the devteam EM is marked. Each stops when its fill is removed, and the attach mechanisms counted from the code are 8, not 14.

**Input:** held out, drawn per run. Leg a uses FIX-3134's word. Leg b uses two markers, each in a task whose scripted coder throws an error naming it. Leg c uses a pull-request link with a random number.

**Signal:**
- **count** (`count.mts`, one indexed pass over the source tree or a commit's objects). **count:after-pattern**: rows 1-7 absent, rows 8-14 present, `defineHook` exported from core, count 8. **count:before-14**: the base `9745fb55fb` counts 14, with every row present and hooks absent. Row 10 is present only when `PresetDef` declares both `context` (typed `PresetContextEntry`) and `tools` (typed `GeneratorTool`).
- **a**: FIX-3134's goal, re-run as a child, with its tags mapped. **a:recalled**: in Kitchen Sink, Teammates and the devteam, a second session recalls the word. **a:once**: memory's observer runs once per answer. **a:listed-once**: no app names `captureFromItems`, `afterAnswer` or `beforeAnswer`, and memory is listed on one line. **a:titled**: the lab's sessions are titled. On the base, only *listed-once* is graded, through FIX-3134's `main` control pointed at the commit.
- **b**: the devteam, served by `fsdev serve` over `lab/fsdev.config.mts`, with the EM on its real model. **b:no-board-import** runs FIX-3135's test body ("the conversation board's imports", read from `workforce-hook-fills.test.ts` and run against the tree's `src`): under `conversation-board/`, only `delivery.ts` imports `../error-reporter/report-owed`, and nothing imports `subscriptions/`. **b:take-reached** and **b:entry-reached**: one task's ending lands while the user's own request runs and is taken by that request. Another, slower task's ending lands after the turn and is taken by a later request, the notice entry's. **b:one-report**: for each, the Error Reporter's store holds exactly one occurrence of that task's failure.
- **c**: the same devteam. **c:links-stamped**: the row the EM files from a user's line carries that line's link in `operatorLinks`. **c:ending-taken**: the task ends while that line's request runs, and that request takes the notice (`noticeTaken.by` is its id). Its stored items hold the ending's line, and its stored request state holds the `getTask` read the answer again hands the model (`taskEndingReads`). That read is never stored as an item, by design (`task-ending-read.ts`).
- **rerun**: FIX-3133's goal passes, and its `first-fill-only` and `report-rethrows` controls hold. FIX-3134's goal passes, and its `main` control goes red. FIX-3135's goal is legs b and c.
- **sweep**: the probes (`probes.mts`, run in the tree under test) cover 13 deleted options refused by name, and a second `defineHook` of one name, an undeclared fill and a capability fill on a non-declaring block, each refused naming it. One point filled from block config, two capabilities, a kit and the app runs `own, cap-1, cap-2, kit, app`. The children's seam tests pass (core, engine, workforce). The docs: `hooks.md` exists and `capabilities.md` and `kits.md` link it, `internal-execution-seams.md` is gone, and each child's changeset carries its docs line.

**Anti-game:** Never a fill's own output or a child's return value. Leg a's recall is a second session, so history can't carry the fact. Leg b counts the reporter's occurrences of the task's id in the store, and reads imports from the tree. Leg c reads the stored row and the request's stored items, and checks that the ending landed while the line's request ran; one that landed after it is CAN'T TELL, not PASS. The count reads declarations, never a spec. Every graded list is floored with `tell.over`.

**Model:** real. The EM answers on its `WORKER.md` model (`openai/gpt-6-luna`). Leg a's apps use their own models (FIX-3134's goal). The count, the probes and the re-run of FIX-3133's goal are model-free.

**Run:** `pnpm tsx goals/closure-hooks/run.mts` (needs `AI_GATEWAY_API_KEY`). One leg: `GOAL_LEG=count|a|b|c|rerun|sweep`.

**Controls:** each on the same command. The run grades itself: CONTROL HELD or CONTROL BROKEN.
- `GOAL_COMMIT=9745fb55fb` (or `GOAL_CONTROL=base`): every leg reads that commit's tree, from its own install. Must FAIL **count:after-pattern**, **a:listed-once**, **b:no-board-import** and **c:links-stamped**. Only those halves are graded: on the base the hand wiring does the jobs, so the behavioural halves would pass there.
- `GOAL_CONTROL=no-capture`: FIX-3134's control, `capture: false` on each app's listing. Must FAIL **a:recalled**.
- `GOAL_CONTROL=no-report-fill`: a load-time patch removes Workforce's report fill (`workers/own-fills.ts`). Must FAIL **b:one-report**.
- `GOAL_CONTROL=no-mark`: a load-time patch removes Workforce's `requestStarted` mark fill. Must FAIL **c:links-stamped** and **c:ending-taken**.
- `GOAL_CONTROL=keep-row-7`: the count with an overlay file that exports `setRoutineSeed` again. Must FAIL **count:after-pattern** (count 9).

**What the lab changes, and why.** `lab/fsdev.config.mts` opens the devteam's own tree with `openLab`, with three differences. `reviewChanges` is off, so a committed run ends its task. The scripted coder throws when its brief says `[throws:<marker>]` and waits on `[slow:<seconds>]`. The reporter drafts with a stub, since leg b counts rows. Each EM line names the coder's input shape and is retried in a fresh session, up to five, when the EM files nothing. That works around the `listDelegates` finding below, and the try count is in the evidence.

**Not covered end to end.** Leg b settles a failure at two of the five sites the spec names: the take in a user's turn, and the queued notice at the entry. The other three are covered only by FIX-3135's deterministic tests, which the sweep runs: a refused session, the pass's age-out, and the write whose filer is gone. Deleting the filer's conversation doesn't reach the filer-gone site, because it removes the board and the row with it.

## Verdict log

| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-08 | `0fc28da4d5` (product = `main` at `9b188193e5`) | openai/gpt-6-luna | **PASS** | count: 8 here, 14 on `9745fb55fb`. a: "zanveklo75" recalled in all three apps, observer 1× each, lab sessions titled. b: board imports only `delivery.ts → report-owed`; take and entry each one report occurrence (filed in 1 and 3 tries). c: the row carries the drawn link; the line's request took the ending, its line in its items and its `getTask` read in its state. rerun: lifecycle goal PASS and both controls held; memory goal PASS, its `main` red. sweep: 17/17 probes, 47 + 59 + 33 tests, docs present. |
| 2026-12-08 | `0fc28da4d5`, `GOAL_COMMIT=9745fb55fb` | openai/gpt-6-luna | CONTROL HELD | count:after-pattern (count 14), a:listed-once (four files), b:no-board-import (`take-finished.ts`/`task-settled.ts → subscriptions/`, `report-owed.ts → error-reporter/keys`), c:links-stamped (stamp `[]`). Run separately: `probes.mts` in that tree, every one of the 17 red (13 options built without an error, no `defineHook`). |
| 2026-12-08 | `0fc28da4d5` | openai/gpt-6-luna | CONTROL HELD | `no-capture`: a:recalled red in all three apps. |
| 2026-12-08 | `0fc28da4d5` | openai/gpt-6-luna | CONTROL HELD | `no-report-fill`: b:one-report, 0 occurrences at the take and at the entry. |
| 2026-12-08 | `0fc28da4d5` | openai/gpt-6-luna | CONTROL HELD | `no-mark`: c:links-stamped (stamp `[]`) and c:ending-taken (taken by a later request; neither the line nor the read in the line's request). |
| 2026-12-08 | `0fc28da4d5` | n/a | CONTROL HELD | `keep-row-7`: count 9, row 7 present at the overlay file. |
| 2026-12-08 | `7dbe280a58` | openai/gpt-6-luna | FAIL, then fixed in the goal | c:ending-taken graded a stored `getTask` tool item, which only the model's own call writes; the answer again's read lives in request state (`task-ending-read.ts`). Graded there since `e006431e1b`. |
| 2026-12-08 | `e006431e1b` | openai/gpt-6-luna | FAIL, then fixed in the goal | a:recalled, Kitchen Sink only: session 2 named the previous run's word. Its store is shared across runs and memory is per user; the memory goal draws a user per run since `0fc28da4d5`. |
