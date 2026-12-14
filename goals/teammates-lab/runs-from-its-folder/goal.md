# teammates-lab › Teammates runs from the folder it works in

**Issue:** FIX-3169 (epic FIX-3151). Spec: `specs/issues/FIX-3169/`, *How we verify*.

**Outcome:** Teammates runs from the folder it works in through the app kit alone: its settings, keys and data where the kit puts them, no command from a folder nobody trusted, and a pre-1.0 folder refused by name.

**Input:** a temp home (the person's settings and trust record) whose `settings.json` → `teammates` names the user, and per leg a temp repository with one commit whose folder `.flow-state/settings.json` → `teammates` sets `checks` to `node mark.mjs`, a script that writes a marker outside the repository. **Held out:** `GOAL_INPUT=setup` puts the same command in `setup` instead, and must pass too.

**Signal:** the real `teammates` command (`packages/teammates/bin/teammates.mjs`), with every coding worker on the scripted harness (`GOAL_HARNESS=stub`, which commits), so a run reaches harness-manager's checks step.

- *a* (trusted): `init <repo> --trust`, then `start`; a coding task filed on the coder settles (done, or held for its review), the marker exists, and the store is at `<repo>/.flow-state/data/teammates/teammates.sqlite`.
- *b* (untrusted): the same repository, `init` with no `--trust`; the task settles, no marker, and `doctor` prints *not trusted*.
- *c* (plain folder): after `init <folder> --trust`, the folder holds `.git`, and a coding task settles in it.
- *d* (old layout): for each of `teammates.json`, `.teammates/` and `kits/<name>/kit.json`, `init`, `start` and `doctor` exit non-zero naming the path, and no `.flow-state/` appears.
- *e* (keys, per install since FIX-3230): a key posted to the app kit's keys route (what Settings sends) is in the trusted folder's `.flow-state/.env`, not `~/.flow-state/.env` (the personal layer, never keys), and the keys view says it is set from `folder`, never its value.
- *f*: `TEAMMATES_ALLOW_HTTP=1` in the trusted folder's key file: `serve --host 0.0.0.0` exits 2.

**Anti-game:** reads the marker, the store, `.git`, `.flow-state/` and the key file on disk, and the task row through the public client; never `kitSettings`' return or a helper's result. The processes get the goal's own home, so the machine's trust record and keys can't pass a leg.

**Model:** n/a: no model is called (the task is filed through the board's `createTask`; the harness is scripted).

**Run:** `pnpm tsx goals/teammates-lab/runs-from-its-folder/run.mts`. Needs the pages built (`pnpm --filter @flow-state-dev/teammates build`, or `vite build` in the package).

**Controls:** patches the module as the code loads (`goals/lib/module-patch`), nothing written to the checkout.

- `GOAL_CONTROL=checks-from-raw-file`: `server/app.ts` reads `checks` from the folder's raw `settings.json`, past trust. Must FAIL on *b* (marker written untrusted).

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-11 | feat/FIX-3169-flow-state-layout (pre-push) | n/a | FAIL (expected until #6359) | a, b, d, e, f pass; *c*: `init --trust` leaves the plain folder without `.git`. `createAppCli({ gitRepository: true })` is #6359's, not merged; the follow-up commit on this PR passes it |
| 2026-12-11 | same | n/a | FAIL (expected) | `checks-from-raw-file`: *b:no-marker* (the untrusted folder's checks ran), and *c* as above |
| 2026-12-11 | same | n/a | FAIL (expected until #6359) | `GOAL_INPUT=setup`: a, b, d, e, f pass; *c* as above |
| 2026-12-13 | fix/FIX-3230-keys-per-install (pre-push) | n/a | PASS | keys per install: e: the key posted to the keys route is in the trusted folder's `.flow-state/.env`, not `~/.flow-state/.env`, view from=folder; f: serve exited 2 with `TEAMMATES_ALLOW_HTTP=1` in the folder's key file; a–d as before |
| 2026-12-13 | fix/FIX-3230-keys-per-install (pre-push) | n/a | FAIL (expected) | `checks-from-raw-file`: b:no-marker |
| 2026-12-13 | fix/FIX-3230-keys-per-install @ d97a943 (main merged in) | n/a | PASS | e: key in the trusted folder's `.flow-state/.env`, view from=folder; f: serve exited 2; a–d as before |
