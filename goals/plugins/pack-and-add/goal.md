# plugins › packed or pushed, then added

**Issue:** FIX-3173
**Outcome:** A plugin packed or pushed by one person is added by another from an archive or a git URL, and what it fills appears in their app, with only the tree they allowed running.
**Input:** The fixture plugin (`fixture/plugin/`): a `package.json` whose `flowState` requires `notes/release.md`, that note, and a `kit/` whose flow answers and imports React and zod. App A (a temp folder) packs it, and pushes it to a bare repository a local git server serves over https (`git http-backend` behind a self-signed certificate, which git trusts through `GIT_SSL_CAINFO`). App B (`fixture/fsdev.config.mts`) is a host on `@flow-state-dev/app/host`'s readers: the real `resolveScopes`, the trust record, the enables `add` wrote, `checkPlugin`, and `pluginKits` for the bundled kit; its own `notes` kit has a keyed slot filled from `notes/*.md`. `add` and `pack` run through their exported functions in a process of their own (`fixture/driver.mts`); `HOME` is the goal's, so the trust record is too. It needs no Workforce slot, so it does not wait on FIX-3172. Held out: any plugin with a fill and a kit must pass too.
**Signal:** Read through `fsdev run`, stdout and stdin not a terminal, against app B after each add.
- `a:archive`, `b:git`: app B's `notes` slot holds `release` from the plugin, and the bundled kit's `release-notes` flow answers.
- `c:hostile`: each of `-oProxyCommand=…`, `file://…`, `ext::…`, `http://…` is refused, no git process starts (a shim first on `PATH` records every start), and the marker file the string would write is absent.
- `d:tamper`: after one byte of the added tree changes, the plugin fills nothing and stderr lists it "not enabled".
- `e:range`: a plugin for `flow-state-dev >=9.0.0` is refused, naming the range and this version.
- `f:bundle`: the packed `kit/bundle.mjs` imports `react` and `zod` (the host's) and carries the kit's own file.
- `g:untrusted`: `add` into an untrusted `.flow-state/` fails naming the folder and `init`; nothing lands in `plugins/`, and `trust.json` is unchanged.
- `h:host-config`: with a smudge filter and an `http.extraHeader` in the host user's config, delivered two ways (a global `~/.gitconfig`, and `GIT_CONFIG_COUNT`/`KEY`/`VALUE` pairs; `GIT_CONFIG_PARAMETERS` is never forwarded to a child), adding from a repository whose `.gitattributes` names that filter runs no smudge (its marker file is absent), and the git server sees no `X-Operator-Token` header.
**Anti-game:** What app B serves is read from its run, never from `add`'s return. The git leg fetches from a real git server over https; nothing in `add` is patched to reach it. A process start is read from a shim, not inferred from the error text.
**Model:** n/a (no model is called)
**Run:** `pnpm tsx goals/plugins/pack-and-add/run.mts`
**Controls:** each patches the code as the driver or the app loads it (`goals/lib/module-patch`), so nothing is written to the checkout.
- `GOAL_CONTROL=ignore-enable`: the walk ignores the enable's hash. Must fail `d:tamper`.
- `GOAL_CONTROL=no-remote-shape`: `add` hands any source to git unjudged. Must fail `c:hostile`.
- `GOAL_CONTROL=no-trust-check`: `add` never asks whether the folder is trusted. Must fail `g:untrusted`.
- `GOAL_CONTROL=host-config`: `add`'s clone reads the host user's global git config. Must fail `h:host-config`.
- Today's `main` fails `a:archive`: `@flow-state-dev/app/host` exports no `packPlugin` or `addPlugin`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-11 | fix/fix-3173 @ df1004b | n/a | PASS | a:archive and b:git (git http-backend over https) serve `release` and the bundled kit answers; c:hostile four strings refused, no git start, no marker; d:tamper not enabled; e:range names `>=9.0.0` and `0.7.0`; f:bundle imports react and zod; g:untrusted names the folder and `init` |
| 2026-12-11 | fix/fix-3173 @ df1004b | n/a | FAIL (expected) | `ignore-enable`: d:tamper, the changed tree filled |
| 2026-12-11 | fix/fix-3173 @ df1004b | n/a | FAIL (expected) | `no-remote-shape`: c:hostile, git started with `-oProxyCommand=…` |
| 2026-12-11 | fix/fix-3173 @ df1004b | n/a | FAIL (expected) | `no-trust-check`: g:untrusted, added, landed in `plugins/`, `trust.json` changed |
| 2026-12-11 | fix/fix-3173 (round 1, pre-push) | n/a | PASS | as above, on tar 8.0.2, with `enablePlugin`'s trust backstop and no node sourcemap; f:bundle 1009 bytes |
| 2026-12-11 | fix/fix-3173 (round 1, pre-push) | n/a | FAIL (expected) | `ignore-enable`: d:tamper filled. `no-remote-shape`: c:hostile, git started. `no-trust-check` (retargeted at the moved line): g:untrusted, the tree landed in `plugins/` before `enablePlugin`'s backstop refused the enable; `trust.json` unchanged |
| 2026-12-11 | fix/fix-3173 (round 2, pre-push) | n/a | PASS | as round 1; `listFiles` refuses an ignored name that is a folder, and `add` copies exactly the listed files |
| 2026-12-11 | fix/fix-3173 (round 2, pre-push) | n/a | FAIL (expected) | `ignore-enable`: d:tamper filled. `no-remote-shape`: c:hostile, git started. `no-trust-check`: g:untrusted, the tree landed in `plugins/` |
| 2026-12-11 | fix/fix-3173 (round 3, pre-push) | n/a | PASS | as round 2; `treeHash` reads OS-dropping files too, and `add` shows and installs exactly that set |
| 2026-12-11 | fix/fix-3173 (round 3, pre-push) | n/a | FAIL (expected) | `ignore-enable`: d:tamper. `no-remote-shape`: c:hostile. `no-trust-check`: g:untrusted |
| 2026-12-11 | fix/fix-3173 @ 0a13735 | n/a | FAIL | new leg `h:host-config` (pre-fix): the operator's global smudge filter ran on the plugin's checkout, and its `http.extraHeader` reached the plugin's host |
| 2026-12-11 | fix/fix-3173 (round 5, pre-push) | n/a | PASS | every leg; h:host-config: no smudge ran, no operator header among 20 seen |
| 2026-12-11 | fix/fix-3173 (round 5, pre-push) | n/a | FAIL (expected) | `host-config`: h:host-config, both. `ignore-enable`: d:tamper. `no-remote-shape`: c:hostile. `no-trust-check`: g:untrusted |
| 2026-12-11 | fix/fix-3173 @ d89abb9 | n/a | FAIL | `h:host-config` extended to runtime env config (pre-fix): the smudge filter delivered as a `GIT_CONFIG_COUNT` pair ran. Its `http.extraHeader` pair was already dropped by `childEnv`'s credential filter; `GIT_CONFIG_PARAMETERS` was not forwarded at all |
| 2026-12-11 | fix/fix-3173 (round 6, pre-push) | n/a | PASS | every leg; h:host-config, all three ways: no smudge ran, no operator header |
| 2026-12-11 | fix/fix-3173 (round 6, pre-push) | n/a | FAIL (expected) | `host-config`: h (global file, both; `GIT_CONFIG_COUNT`, smudge). `ignore-enable`: d:tamper. `no-remote-shape`: c:hostile. `no-trust-check`: g:untrusted |
| 2026-12-11 | fix/fix-3173 (main merged, pre-push) | n/a | PASS | every leg; h:host-config two ways (global file, `GIT_CONFIG_COUNT`), no smudge ran, no operator header |
| 2026-12-11 | fix/fix-3173 (main merged, pre-push) | n/a | FAIL (expected) | `host-config`: h:host-config. `ignore-enable`: d:tamper. `no-remote-shape`: c:hostile. `no-trust-check`: g:untrusted |
| 2026-12-11 | fix/fix-3173-plugin-commands (pre-push) | n/a | PASS | regression run with `add`, `pack` and `share` mounted on `createAppCli`: every leg as before, through the exported functions |
| 2026-12-11 | fix/fix-3173-plugin-commands (review round 1, pre-push) | n/a | PASS | every leg, with plugin paths holding a terminal control character refused in `pluginFiles` and `share` quoting the remote it prints |
| 2026-12-12 | main @ c0aa26a (assembled: #6353, #6359, #6377, #6379) | n/a | PASS | every leg, a through h |
| 2026-12-12 | main @ c0aa26a | n/a | FAIL (expected) | `ignore-enable`: d:tamper. `no-trust-check`: g:untrusted. `host-config`: h:host-config. `no-remote-shape` (retargeted at `admittedRemote`, which #6377 made the one rule for a git source): c:hostile, a git process started |
| 2026-12-12 | fix/fix-3190 (pre-push) | n/a | PASS | every leg, a through h, with the gate run once per start (`passedPlugins`' verdict taken by the walk), `add` listing once and hashing from that listing, and `pack` listing once |
| 2026-12-12 | fix/fix-3190 (pre-push) | n/a | FAIL (expected) | `ignore-enable`: d:tamper. `no-remote-shape`: c:hostile, a git process started. `no-trust-check`: g:untrusted. `host-config`: h:host-config |
| 2026-12-12 | fix/fix-3190 (review round 1, pre-push) | n/a | PASS | every leg, a through h, with the gate keeping each plugin's hashed bytes and the walk filling from them, and `add`'s size cap checked per file before it is read |
| 2026-12-12 | fix/fix-3190 (review round 1, pre-push) | n/a | FAIL (expected) | `ignore-enable`: d:tamper. `no-remote-shape`: c:hostile, a git process started. `no-trust-check`: g:untrusted. `host-config`: h:host-config |
