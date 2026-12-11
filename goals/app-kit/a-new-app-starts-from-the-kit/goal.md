# app-kit › it starts a new app from the kit

**Issue:** FIX-3181
**Outcome:** A new app gets `init`, `start` and `doctor` from the app kit alone: `init` makes its folder and trusts it only on confirmation, `start` serves it with its own settings and data folder and restarts it when it exits 75, and `fsdev dev --app` serves the same app through the same host.
**Input:** A new app in its own package (`fixture/note-app`): one kit whose `config` is its settings, one flow, built pages, and a `bin.mts` that is only `createAppCli`. A temp home and a temp working root. Held-out: another kit, settings value or page must pass too; nothing in the check names the fixture's values except to compare what the server answered against what was planted.
**Signal:**
- `a:untrusted`: `init <root>` with no terminal and no `--trust` writes `.flow-state/settings.json`, and `~/.flow-state/trust.json` holds no trust for it. `a:says-how`: it prints the `init --trust` that trusts it.
- `b:trusted`: `init <root> --trust` records trust.
- `c:pages`, `c:folder`: `start` with no folder, run inside the root, answers on its port with the app's own pages, and its banner names the root as opened because it holds `.flow-state/settings.json` (D1). `c:settings`, `c:data`: the flow answers the title from `settings.json` and a data root of `.flow-state/data/note-app/`, where its store file is. `c:restart`: after the app exits 75, a new process (another pid) answers on the same address.
- `d:readiness`, `d:trust`, `d:exit`: `doctor` lists the harness readiness the app hands it and the folder's trust, and exits 0 on the healthy folder.
- `e:fsdev-pages`, `e:fsdev-api`: `fsdev dev --app <the package>` serves the same pages and the API. `e:one-host`: fsdev's `dev` and Shift Manager's command both serve through `runAppHost`, neither imports `serve()` itself, and Shift Manager no longer calls `executeDevCommand`.
**Anti-game:** Reads the running servers over HTTP, `trust.json` and the disk, never `run()`'s return or a helper's result. The fixture's sources must import nothing from `@flow-state-dev/teammates` or `@flow-state-dev/fsdev` (checked). The processes get the goal's temp home, so the machine's own trust record and keys can't pass a leg.
**Model:** n/a (no model is called)
**Run:** `pnpm tsx goals/app-kit/a-new-app-starts-from-the-kit/run.mts`
**Controls:** patches the module as the code loads (`goals/lib/module-patch`), nothing written to the checkout.
- `GOAL_CONTROL=init-trusts-unasked`: `confirmTrust` (`packages/app/src/host/cli/confirm-trust.ts`) grants as if confirmed. Must fail `a:untrusted`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-10 | feat/FIX-3181-app-host-cli (pre-push) | n/a | PASS | a: no trust after a bare init; c: answered `{"title":"Goal notes","dataRoot":"…/.flow-state/data/note-app"}`, after exit 75 a new pid on the same port; e: fsdev dev --app answered `{"title":"from fsdev"}` |
| 2026-12-10 | feat/FIX-3181-app-host-cli (pre-push) | n/a | FAIL (expected) | `init-trusts-unasked`: a:untrusted (init recorded trust), a:says-how |
