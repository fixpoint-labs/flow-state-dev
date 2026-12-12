# plugins › a folder extends an app

**Issue:** FIX-3175 (the closure of FIX-3166)
**Outcome:** A folder extends an app with no code in the app. The app lists what the folder filled and what it skipped. The foundation reads files with fewer lines than it did.
**Input:** A fixture host (`fixture/`): the workforce kit and `relay` (a settings kit with a `trustedOnly` field and a hooks slot filled from `hooks/*.json`, whose flow declares `noted` only), and no UI slot. Its own worker is in its own `workforce/`, read where it is. Its folders are `resolveScopes`' for the working root, answered from the trust record, the enables `add` wrote and `checkPlugin`. Its command, `closure` (`fixture/app.mts`), is `createAppCli` with nothing of its own. The fixture plugins: `helper` (a worker, and a `ui/panel.tsx` no slot reads), `needs-ui` (requires that panel), `hooker` (a hook file for a point the slot doesn't take, one for a point no flow declares) and `stamper` (a hook fill the flow runs). Every working root and repository sits beside the run's own `$HOME`. Held out: the *Shares* journey adds `helper` from an archive file as leg a adds it from git; another plugin with a worker must pass too.
**Signal:** Each plugin is added by typing `closure add` with a yes on a terminal (`script`); each assertion reads `fsdev run` against the host, stdin and stdout not a terminal.
- `a:answers`: after `add <https git URL>`, the plugin's worker answers a task, beside the app's own.
- `a:report`: stderr lists the plugin's `ui/panel.tsx` as no slot's, under its folder.
- `b:required`: after adding `needs-ui`, the app does not start, naming the required file and that no slot reads it.
- `c:principal`: on a host declared multi-principal, a task run as alice is answered by the worker in alice's own user folder; bob's worker is in none of alice's fills; `resolveScopes` with no principal throws. The principal is the run's (`fsdev run --user`), and each folder is what the real `resolveScopes` gives it.
- `d:hooks`: `hooker`'s two dead hook files are each a line in stderr and the app starts; the app's own code fill for `quiet` stops startup, naming the point.
- `d:required`: in a run of its own, `hooker` with `required: ["hooks/undeclared.json"]` stops startup, naming the file, the point and the slot.
- Journeys: `j:kit` (relay's slot filled from the user scope and a plugin added with `--scope user`), `j:clone` (an untrusted cloned repo: only `settings.json` reads, its `trustedOnly` field ignored, the folder listed; `init`'s confirmation trusts it and the next run loads it; with `gitRepository`, `init`'s first commit holds only `.flow-state/settings.json` and `.gitignore`), `j:shares` (`pack`, then `add` the archive file; an archive URL is refused; one byte changed is "not enabled").
- Sweeps: `sweep:security` (each hostile `add` string, after `--`, refused with no git process started; an archive holding a link or a `..` entry refused), `sweep:walk` (nothing of the app's own folder but `workforce/` is walked), `sweep:measure` (the lead measure, below the 4,032 baseline).
**Anti-game:** Assert on the task's answer and stderr, never on `add`'s or the walk's return. Nothing in `add` is patched: the git leg fetches from a local https git server through its certificate. A process start is read from a shim `git`, not inferred from the error. Every graded list is floored with `tell.over`.
**Model:** n/a (no model is called; "answers" is the hired worker the probe flow names, read off the running installation)
**Run:** `pnpm tsx goals/plugins/a-folder-extends-an-app/run.mts`
**Controls:**
- `GOAL_CONTROL=before-3171`: leg a on `662fb3f7b4^`, the `main` commit before FIX-3171 first merged (a fresh worktree with its own install and builds). Must fail `a:answers`.
- `GOAL_CONTROL=no-required`: `needs-ui` and `hooker` packed with `required` removed. Must fail `b:required` and `d:required` (both install and start).
- `GOAL_CONTROL=shared-user-scope`: leg c's scopes resolved as a single-user host's. Must fail `c:principal`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-12 | fix/fix-3175 @ de6982e (FIX-3172 at b06201c, spec amendment) | n/a | FAIL | Every leg but one holds. a:answers: `helper` answers beside `front-desk`, added from an https git URL. a:report: `ui/panel.tsx` listed under its folder. b:required: refused, naming `ui/panel.tsx` and no slot. d:hooks: two "never runs" lines, the app starts; the code fill refused naming `quiet`. d:required: refused naming file, point and slot. Journeys and sweeps hold; measure 2,937 frozen, 3,216 with the set's additions, against 4,032. **c:principal fails**: alice's worker is never loaded (a multi-principal host reads no person's folder, FIX-3215); bob's is in none of her fills and the unnamed resolve throws |
| 2026-12-12 | fix/fix-3175 @ de6982e | n/a | FAIL (expected) | `no-required`: b:required and d:required both start. `shared-user-scope`: c:principal (on the same clause as the real run while FIX-3215 is open, so not yet distinguishing). `before-3171`: a:answers, the fixture can't load there (`@flow-state-dev/app/host` has no `checkPlugin`), so no plugin is read |
| 2026-12-12 | fix/fix-3175 @ 692c92d (FIX-3172 at b5fd874 merged) | n/a | FAIL | Every leg: start refuses "two folder scopes", the app's own source folder and its working root's `.flow-state/` (FIX-3172 amendment 2; FIX-3219). A diagnostic run with the app's own folder dropped (not committed) holds every leg but a:answers' own-worker clause and c:principal |
