# kits › one kit reads many folders

**Issue:** FIX-3172 (epic FIX-3166)
**Outcome:** Workforce reads its workers, teams, skills, packages, documents and references from every folder in scope, and a stray file is a line in the install report, with less folder code than before.
**Input:** A user scope (`home/.flow-state/workforce/`) with one worker (`scout`) and its own skill, and a worker of a name the app also has (`eng.lead`). An app folder (`app/workforce/`) with a team (`TEAM.md`, `eng.lead`, a team skill), an org package, a document and a reference, beside app files outside `workforce/` (`src/server.ts`, `README.md`). The fixture app (`fixture/fsdev.config.mts`) lists `workforce()` alone and names both scopes in `folders`; its probe flow reads the roster off the installation the kit hired.
**Signal:** Read through `fsdev run probe roster` with no terminal.
- `a:roster`: the roster lists the user's `scout` and the app's `eng.lead`, and on the shared name `eng.lead` is the app's.
- `a:skills`: `scout` holds `[map]` from its own scope, and `eng.lead` holds `[review]` from the app's.
- `a:folder`: `eng.lead` carries its team's instructions and the org package, and the document and reference are installed.
- `a:moved`: `scout`, moved with its skill from the user's folder to the app's, is served with `[map]`.
- `b:stray`: a `notes.txt` in `teams/eng/` leaves the app starting, and stderr lists it under that folder. Nothing outside `workforce/` is listed.
- `c:published`: `packages/workforce/test/published-tree-surface.test.ts` passes on the kit's real read: every published shape loads or is named.
- The lead measure (FIX-3166 ER-4) is printed.
**Anti-game:** The roster is read from the running app, not from a reader. The measure runs on the epic's frozen list, plus `engine/src/flowstate/kits.ts`.
**Model:** n/a (no model is called)
**Run:** `pnpm tsx goals/kits/one-kit-reads-many-folders/run.mts`
**Control:** `GOAL_CONTROL=main` runs legs a and b in a fresh checkout of `GOAL_MAIN_REF` (default `origin/main`), with its own install. It must fail `a:roster` (one scope read) and `b:stray` (a refused start); `a:skills` may go red with them (the user's scout is never read).

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-12 | fix/fix-3172 (pre-push, on `b06201c6b`) | n/a | PASS | a:roster `["eng.lead","scout"]`, eng.lead "the repo's lead"; a:skills scout `["map"]`, eng.lead `["review"]`; a:folder team, `["org/packages/house"]`, documents `["handbook","style"]`; a:moved scout `["map"]`; b:stray "no slot reads 1 file in …/b/app/workforce/teams/eng: notes.txt"; c:published 5 passed |
| 2026-12-12 | control `main` at `32093a4816` | n/a | FAIL (expected) | a:roster `["eng.lead"]` (the user's scope never read); a:skills scout undefined; b:stray exit 3, `"teams/eng/notes.txt" is not used by anything that reads the folder of kit "workforce"` |
