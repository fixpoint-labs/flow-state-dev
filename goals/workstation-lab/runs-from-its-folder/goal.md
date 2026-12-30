# workstation-lab › Workstation runs from the folder it works in

**Issue:** FIX-3169 (epic FIX-3151); legs g–k FIX-3258. Specs: `specs/issues/FIX-3169/` and `specs/issues/FIX-3258/`, *How we verify*.

**Outcome:** Workstation runs from the folder it works in through the app kit alone: its settings, keys and data where the kit puts them, no command from a folder nobody trusted, and a pre-1.0 folder refused by name. With no git, or with coding set off, the team still starts and talks, with coding off and saying why.

**Input:** a temp home (the person's settings and trust record) whose `settings.json` → `workstation` names the user, and per leg a temp repository with one commit whose folder `.flow-state/settings.json` → `workstation` sets `checks` to `node mark.mjs`, a script that writes a marker outside the repository. **Held out:** `GOAL_INPUT=setup` puts the same command in `setup` instead, and must pass too. Leg g runs twice in every run: with a `PATH` that holds `node` and no `git`, and (held out) with a `git` that exits 1 as macOS's installer stub does. The processes get no provider key or base URL of the runner's; legs g and i get the scripted model's endpoint as `OPENAI_BASE_URL` with the goal's own key.

**Signal:** the real `flow-state` command (`packages/workstation/bin/flow-state.mjs`), with every coding worker on the scripted harness (`GOAL_HARNESS=stub`, which commits), so a run reaches harness-manager's checks step.

- *a* (trusted): `init <repo> --trust`, then `start`; a coding task filed for the Cursor coder settles (done, or held for its review), the marker exists, and the store is at `<repo>/.flow-state/data/workstation/workstation.sqlite`.
- *b* (untrusted): the same repository, `init` with no `--trust`; the task settles, no marker, and `doctor` prints *not trusted*.
- *c* (plain folder): after `init <folder> --trust`, the folder holds `.git`, and a coding task settles in it.
- *d* (old layout): for each of `teammates.json`, `.teammates/` and `kits/<name>/kit.json`, `init`, `start` and `doctor` exit non-zero naming the path, and no `.flow-state/` appears.
- *e* (keys, per install since FIX-3230): a key posted to the app kit's keys route (what Settings sends) is in the trusted folder's `.flow-state/.env`, not `~/.flow-state/.env` (the personal layer, never keys), and the keys view says it is set from `folder`, never its value.
- *f*: `WORKSTATION_ALLOW_HTTP=1` in the trusted folder's key file: `serve --host 0.0.0.0` exits 2.
- *g* (no git, FIX-3258): in a fresh folder, `init --trust` exits 0 (`g:init`) and writes no `.git` (`g:no-repository`); `start` answers (`g:start`); a message to Chief of Staff gets the scripted model's answer, and the scripted model recorded the turn's calls with the goal's key (`g:answers`); the roster has Chief of Staff and none of the three coders (`g:no-coder`); the app context says coding is off because git isn't installed (`g:reason`).
- *h* (refusal without git): with the stub `git` and a `.git` in the folder's parent, `init` and `start` exit non-zero naming git and that `.git` (`h:init`, `h:start`), and no `.flow-state/` appears (`h:nothing-written`).
- *i* (coding off): a trusted repository whose folder settings set `coding: false`: Chief of Staff gets the scripted answer (`i:answers`); a message to the researcher has the scripted model call `readProjectSource` on a committed file, and the tool's own output item holds that file's committed words (`i:reads-file`); no agent's readiness check ran (`i:no-checks`, each scripted agent counts its checks: 0). Leg a proves the counter counts: coding on, it reads 3 (`a:checks-counted`).

**Anti-game:** reads the marker, the store, `.git`, `.flow-state/` and the key file on disk, and the task row through the public client; never `kitSettings`' return or a helper's result. The processes get the goal's own home, so the machine's trust record and keys can't pass a leg.

**Anti-game (g–i):** the answer is read from the conversation through the client and the model calls from the scripted model's own record (the goal's key on each), never the coding-state resolver's return; `.git` and `.flow-state/` on disk; the read is graded on the `readProjectSource` tool output item, not the researcher's retelling. Readiness checks are counted where they run: a goal-only module patch (`COUNT_CHECKS`, applied in every run) makes each scripted agent append its id to `GOAL_READINESS_LOG`, per server. `tell.over` floors the model calls, the roster and the tool outputs.

**Model:** n/a: a–f call no model (the task is filed through the board's `createTask`; the harness is scripted). g and i run on the install goal's scripted model (`goals/workstation-install/…/stub-model.mts`), which for a step whose conversation asks to read `NOTES.md` calls the read tool instead of answering.

**Run:** `pnpm tsx goals/workstation-lab/runs-from-its-folder/run.mts`. Needs the pages built (`pnpm --filter @flow-state-dev/workstation build`, or `vite build` in the package).

**Controls:** patches the module as the code loads (`goals/lib/module-patch`), nothing written to the checkout.

- `GOAL_CONTROL=checks-from-raw-file`: `server/app.ts` reads `checks` from the folder's raw `settings.json`, past trust. Must FAIL on `b:no-marker` (marker written untrusted).
- `GOAL_CONTROL=start-requires-git`: `server/app.ts` throws "not in a git repository" when no repository holds the folder (`start` only). Must FAIL on *g:answers*; *g:start* goes red with it (no server, no answer), for both g inputs.
- `GOAL_CONTROL=checks-when-off`: `host.mts` loads the agents and hands the harness kit its workspace with coding off. Must FAIL on *i:no-checks*.
- `GOAL_CONTROL=init-requires-git`: today's `main`: `init` and `start` ask git for the repository top first (`workingRepositoryTop`), refusing with no git. Must FAIL on *g:init*; *g:start*, *g:answers* go red with it, and *h:init*, *h:start* too (with the stub git, main refused without naming git or the `.git`).

Legs j and k graded the *Code with* question until FIX-3351, and went with it: which coder an ask goes to is `coding-goes-to-the-coder-you-asked-for`'s. Verdicts below that name them are from before it.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-11 | feat/FIX-3169-flow-state-layout (pre-push) | n/a | FAIL (expected until #6359) | a, b, d, e, f pass; *c*: `init --trust` leaves the plain folder without `.git`. `createAppCli({ gitRepository: true })` is #6359's, not merged; the follow-up commit on this PR passes it |
| 2026-12-11 | same | n/a | FAIL (expected) | `checks-from-raw-file`: *b:no-marker* (the untrusted folder's checks ran), and *c* as above |
| 2026-12-11 | same | n/a | FAIL (expected until #6359) | `GOAL_INPUT=setup`: a, b, d, e, f pass; *c* as above |
| 2026-12-13 | fix/FIX-3230-keys-per-install (pre-push) | n/a | PASS | keys per install: e: the key posted to the keys route is in the trusted folder's `.flow-state/.env`, not `~/.flow-state/.env`, view from=folder; f: serve exited 2 with `TEAMMATES_ALLOW_HTTP=1` in the folder's key file; a–d as before |
| 2026-12-13 | fix/FIX-3230-keys-per-install (pre-push) | n/a | FAIL (expected) | `checks-from-raw-file`: b:no-marker |
| 2026-12-13 | fix/FIX-3230-keys-per-install @ d97a943 (main merged in) | n/a | PASS | e: key in the trusted folder's `.flow-state/.env`, view from=folder; f: serve exited 2; a–d as before |
| 2026-12-16 | claude/project-thread-av4de0 (FIX-3258 slices 1–2, pre-push) | scripted | PASS | g (no git, and a git that exits 1): init exit 0, no .git; Chief of Staff answered "Stub answer from gpt-6-luna." (2 scripted calls each); roster 3, no coder; context: git isn't installed. h: init and start refused naming the .git. i: answered, readProjectSource returned NOTES.md's committed words, 0 readiness checks (a counted 3). a–f as before |
| 2026-12-16 | same | scripted | FAIL (expected) | `start-requires-git`: g:start and g:answers, for both inputs (start exited 1 "…is not in a git repository…"); nothing else |
| 2026-12-16 | same | scripted | FAIL (expected) | `checks-when-off`: i:no-checks only (3: claude-code, codex, cursor) |
| 2026-12-16 | same | scripted | FAIL (expected) | `init-requires-git` (main's refusal): g:init ("git is not installed…"; stub: "git can't tell…"), g:start, g:answers for both inputs; h:init and h:start (refused without naming git's .git) |
| 2026-12-16 | same | n/a | FAIL (expected) | `checks-from-raw-file`: b:no-marker only |
| 2026-12-16 | same | scripted | PASS | `GOAL_INPUT=setup`: every leg |
| 2026-12-17 | claude/project-thread-av4de0-ask-once (FIX-3258 D3, pre-push) | scripted | PASS | j: before the pick 1 createTask refused `harness_unchosen` naming Claude Code (claude-code), board 0, context "No coding agent is chosen…", no mark; after the pick filed on claude-code (coding board), context and mark claude-code; next ask filed on claude-code with no question. k: only codex ready asks naming Codex (codex); none ready names `Run \`<id> login\`` for each; 0 filed. a–i as before (a–c pick Cursor first) |
| 2026-12-17 | same | scripted | FAIL (expected) | `implicit-default`: j:files-nothing (filed on Cursor), j:asks, j:context-unchosen, j:mark-none (cursor), j:frozen (already_open), k:files-nothing and k:asks for both inputs; nothing else |
| 2026-12-17 | same | n/a | FAIL (expected) | `checks-from-raw-file`: b:no-marker only |
| 2026-12-17 | same | scripted | FAIL (expected) | `start-requires-git`: g:start and g:answers for both inputs; nothing else |
| 2026-12-17 | same | scripted | FAIL (expected) | `checks-when-off`: i:no-checks only (3) |
| 2026-12-17 | same | scripted | FAIL (expected) | `init-requires-git`: g:init, g:start, g:answers for both inputs; h:init, h:start; nothing else |
| 2026-12-23 | FIX-3351, before its PR | scripted | PASS | Legs j and k went with the `harness` setting and `TEAMMATES_HARNESS` |
