# workstation-lab › the super app opens it on a folder

**Issue:** FIX-3199 (epic FIX-3151)

**Outcome:** The super app starts Workstation the way every other route does: the `workstation`
command, on one folder the super app names, which holds `.flow-state/settings.json`. On a fresh
volume it clones this repository into that folder first, and Workstation keeps its data there.

**Input:** this checkout's branch, shallow-cloned by the super app itself
(`SUPER_APP_WORKSTATION_REPO` and `_BRANCH` set to it) into a missing folder on a temp path, so the
`.flow-state/` that opens is the one the branch commits, untrusted. Nothing is fixed in a fixture:
a branch whose committed folder doesn't open fails.

**Signal:** the real `apps/super-app/run.mjs serve`, Workstation alone, behind its sign-in.

- **page**: signed in, `GET /workstation/` answers 200 with Workstation's page.
- **signed-out**: with no cookie it answers the sign-in redirect.
- **banner**: Workstation's own start banner reads `Folder: <the folder>  (named)`.
- **store**: Workstation's store exists under `<folder>/.flow-state/data/workstation/`.

**Anti-game:** the banner is Workstation's line on its own output and the store is read on disk;
neither reads `apps.mjs`' arguments. The folder is a fresh temp path per run.

**Controls:** `--list` prints them.

| Control | Perturbs | Goes red on |
|---|---|---|
| `no-folder-arg` | `apps.mjs` runs `flow-state start` with no folder (a load-time patch; the checkout is not written) | `banner`: the folder is chosen by "this folder", not named; `store`: nothing under the named folder |

**Model:** none. The check reads the start, not a conversation.

**Run:** `pnpm tsx goals/workstation-lab/the-super-app-opens-it-on-a-folder/run.mts`. Needs `git`,
Workstation's pages built (`pnpm --filter @flow-state-dev/workstation build`), port 3130 free, and the
branch committed: the clone reads the branch, not the working tree.

## What this establishes, and what it does not

It establishes that the super app names Workstation's folder, clones it when missing, and opens it
through `flow-state start`, behind its sign-in. It does not check `pnpm dev`'s restart detection
(`record-server-inputs.test.mjs` covers the restart parent; the PR shows it in `pnpm dev`), nor
the refusal of the retired variables, which is shown once by hand.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-12 | `270f2d35` (FIX-3170 branch, before the change) | none | FAIL (red, as expected) | page and signed-out held; banner read nothing (the super app ran `fsdev dev --app` on `packages/teammates`, which prints no folder banner); store: nothing under the named folder |
| 2026-12-12 | `8e790785` | none | PASS; `no-folder-arg` FAIL (expected) | The super app cloned the branch into the missing folder; banner `Folder: <folder>  (named)`; store holds `teammates.sqlite` and 11 more. Control: banner read `<checkout> (this folder has .flow-state/settings.json)`, store empty |
