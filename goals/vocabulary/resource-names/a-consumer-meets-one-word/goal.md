# vocabulary › resource names › a consumer meets one word

**Issue:** FIX-2479 (epic FIX-2600, ER-6). Its spec's goal: `specs/issues/FIX-2479/SPEC.md` → "The goal, and how we'll know it's met".

**Outcome:** someone building on the packages meets one word for a stored thing, *resource*, and *Status* for a lifecycle, and no name outside the store adapters and UI lists says otherwise. The glossary's resource entry holds that over the whole tree, so a new `FooRow` for a resource is refused wherever it is. A task an earlier version stored with a `"row"` hold is not read: FIX-2833 dropped that read, and before 1.0 an old record is abandoned, never read (BP-034), so no leg checks it.

**Input:** the repository's tracked tree at one commit; three names generated at run time (a `…Row` type in `harness-manager`, a `use…CollectionItem` export in `react`, a multi-line lifecycle `…State` in `workspace`), so no list can already know them.

**Signal:** each failure is tagged `<leg>:`.

- `open`: the guard (`scripts/check-retired-terms.mjs --list collection-row`), run in a fresh copy of the commit as CI runs it, reports OPEN 0 under the resource entry, over every tracked file.
- `reaches`: with the generated names committed to the copy's `main` (no diff holds them), the same run reports each one and fails.
- `control`: the guard's `--control` plants a `FooRow` type in more than one package and a `useFooCollectionItem` export, and refuses each.
- `exemptions`: the resource entry's exemptions are only the store-adapter and UI-list path rules, D2's stored field names and D4's released quotes, each in its own shape. Each path rule keeps only store-adapter or `components/`/`surfaces/` files of the tree; the quote rule reads only published pages (`apps/docs/{docs,guides}`, `packages/*/README.md`) and names exactly the three released messages; the matcher carries no narrowing context.

**Anti-game:** the rule legs assert on what the rule finds in the tree, never on a rename list. The copy has no diff against its own `main`, so a rule still reading added lines reports nothing in `reaches` and fails there. `open` floors on the tracked-file count, so a guard that read nothing is CAN'T TELL. The exemption leg checks the kept paths against what a store adapter and a UI list module are, from the spec, not from the glossary, so OPEN 0 can't be reached by widening one.

**Model:** n/a (model-free).

**Run:** `pnpm tsx goals/vocabulary/resource-names/a-consumer-meets-one-word/run.mts` (reads `HEAD`; `--at <ref>` reads another commit's tree with this checkout's rule laid over it: the glossary, the guard and the modules the guard imports). Takes about a minute and a half, so it is run by hand, not in CI.

**Control:** `GOAL_CONTROL=before-renames`, the same as `--at e4c37df54` (origin/main before FIX-2479), on the open leg alone: the tree before the renames. Must FAIL on `open`, listing the open names.

## Verdict log

| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-11-08 | f9fb7f254 | n/a (model-free) | PASS | open: OPEN 0 over 8586 tracked files. reaches: the three generated names, committed to the copy's main, each reported. control: FooRow refused in orchestration and workforce, useFooCollectionItem in client, every plant refused. exemptions: store-adapter-rows, ui-list-rows, released-quotes. hold: question and confirm stored `"row"`, listed `["task"]`, answered through updateTask, 0 open after. |
| 2026-11-08 | e4c37df54 (origin/main, control) | n/a (model-free) | FAIL (expected) | open: OPEN 475, the open names listed (`readCollectionItem`, the `…Row` types, the lifecycle `…State`s, the published pages' "row of a collection"). hold skipped at a ref other than HEAD. |
| 2026-11-08 | f9fb7f254 + `GOAL_CONTROL=no-row-read` | n/a (model-free) | FAIL (expected) | hold:threw: with the dual read off, the board's `listTasks` refuses the stored `"row"` hold. |
| 2026-11-08 | 900ddebe7 (before the turn, red) | n/a (model-free) | FAIL (expected) | open read OPEN 0 only because the rule read added lines; reaches failed for all three committed names, control found no FooRow or useFooCollectionItem plant, exemptions found no whole-tree rule. |
| 2026-12-20 | 39453ae1be (red) | n/a (model-free) | FAIL | hold:threw: `listTasks_tasks` output validation failed (Invalid input). FIX-2833 dropped the `"row"` hold read; the refusal is the schema's, not one that names the marker, so FIX-3139 drops the leg rather than restating it. |
| 2026-12-20 | 39453ae1be | n/a (model-free) | PASS | FIX-3139, hold leg dropped. open: OPEN 0 over 11443 tracked files. reaches: three committed names reported. control: FooRow refused in orchestration and workforce, useFooCollectionItem in client. exemptions: store-adapter-rows, ui-list-rows. |
| 2026-12-20 | e4c37df54 (control) | n/a (model-free) | FAIL (expected) | open: OPEN 740. Needed the guard's own imports (`mechanism-exports.mjs`, `pending-changesets.mjs`) in the overlay; without them the control threw on a missing module and read 0 files. |
