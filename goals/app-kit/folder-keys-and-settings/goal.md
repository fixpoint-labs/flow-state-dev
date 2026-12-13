# app-kit › it reads keys and settings from the folder it trusts

**Issue:** FIX-3176
**Outcome:** An app reads its settings, keys and data folder from `.flow-state/` through one package, and a folder it has not been told to trust can't change its keys, its commands or another user's files.
**Input:** A temp home whose `~/.flow-state/.env` holds `OPENAI_API_KEY` and whose `settings.json` holds a `setup`, and temp working roots each holding a hostile `.flow-state/.env` (a key, `https_proxy`, `OPENAI_BASE_URL`), a hostile `.flow-state/settings.json` (`setup`, `user`, `workdir`) and a `.env.local` (a key, `TEAMMATES_ALLOW_HTTP=1`). Held-out: a different key name, or another proxy or base-URL name, must pass too.
**Signal:**
- `a:key`: on an untrusted root, `readKeys`'s `keys.OPENAI_API_KEY` is the user file's. `a:proxy`: `https_proxy` and `OPENAI_BASE_URL` are absent. `a:unread`: no name only the folder's files hold is set. `a:settings`: `kitSettings.read` returns the user file's `setup` and the defaults for `user` and `workdir`. `a:readScope`: `readScope("folder")` still shows the folder's `setup`. `a:launch`: `TEAMMATES_ALLOW_HTTP` is in neither `launchEnv()` nor `process.env`.
- `b:skip-line`: `fsdev run` in the untrusted root prints a line naming its `.env.local` and the two fixes that work today: `--dotenv`, or moving the keys to `~/.flow-state/.env`. `b:unread`, `b:key`: the running app holds neither the `.env.local`'s names nor its key, and its key is the user file's.
- `c:key`, `c:fill`: after `grantTrust`, the folder `.env` and `.env.local` fill only unset names. `c:refused`: `https_proxy` and `OPENAI_BASE_URL` are each in `refused` with the folder `.env`. `c:one-grant`: `trust.json` holds the one granted root.
- `d:own`, `d:isolated`: after alice's user-scope settings write on a multi-principal host, she reads it and bob doesn't. Model keys are the app's: `d:key-refused`: her user-scope `writeKey` throws; `d:app-key`: on the trusted root, alice's and bob's `readKeys` both return the folder's key. `d:no-fallback`: a multi-principal settings read with no principal throws.
- `e:granted`: a root granted with `grantTrust(root, kits)` reads the folder's `setup`. `e:changed`: after a commit changes `setup`, `read` does not return the new one (it returns the user file's), and `e:reported`: `resolveTrust(root, kits)` reports the kit `confirmed: false`. `e:regrant`: running the grant again accepts the new `setup`. `e:ordinary`: an edit to `model` alone applies and trips nothing.
**Anti-game:** Asserts on what `readKeys` and `kitSettings` return, what `fsdev run`'s app answers (read from its capture) and prints, and what is on disk, never on a helper's filter. The machine's own values of every name under test are kept out of the launch environment handed in, so a key set in the shell can't pass `a:key`. `c:refused` is floored with `tell.over`, so an empty list is CAN'T TELL.
**Model:** n/a (no model is called)
**Run:** `pnpm tsx goals/app-kit/folder-keys-and-settings/run.mts`
**Controls:** patches `packages/app/src/keys.ts` as the code loads (`goals/lib/module-patch`), nothing written to the checkout.
- `GOAL_CONTROL=no-trusted-only-hash`: patches `packages/app/src/trust.ts` so `resolveTrust` ignores `trustedOnlyHash` and confirms every kit (path-bound trust as first built). Must fail `e:changed`.
- `GOAL_CONTROL=no-trust-gate`: today's loader before this issue, discovered files read first, every name, with no trust gate. Must fail `a:key`; it also fails `a:proxy`, `a:unread`, `b:skip-line`, `b:unread`, `b:key`, `c:key`, `c:refused`, `c:proxy`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-10 | feat/FIX-3176-flow-state-folder (pre-push) | n/a | PASS | a: key sk-user-goal, 2 files skipped, settings `{"model":"folder-model","setup":"echo user-setup","user":"you"}`; b: fsdev answered `{"local":null,"key":"sk-user-goal","allowHttp":null}`; c: refused OPENAI_BASE_URL, https_proxy; d: alice sk-alice, bob undefined |
| 2026-12-10 | feat/FIX-3176-flow-state-folder (pre-push) | n/a | FAIL (expected) | `no-trust-gate`: a:key got sk-local, a:proxy, a:unread, b:skip-line, b:unread, b:key, c:key, c:refused, c:proxy, d:own |
| 2026-12-10 | feat/FIX-3176-flow-state-folder round 1 (pre-push) | n/a | PASS | after the skip line lost `init --trust` and the home folder lost its implicit trust: same readings as above |
| 2026-12-10 | feat/FIX-3176-flow-state-folder round 1 (pre-push) | n/a | FAIL (expected) | `no-trust-gate`: a:key got sk-local |
| 2026-12-10 | feat/FIX-3176-flow-state-folder, A1 (b) to #6339 (pre-push) | n/a | PASS | e: granted `pnpm i`; after the change `read` gave `echo user-setup` with `trustedOnlyChanged` true; the grant run again accepted the new setup; an ordinary `model` edit applied. a–d as above |
| 2026-12-10 | feat/FIX-3176-flow-state-folder, A1 (b) to #6339 (pre-push) | n/a | FAIL (expected) | `no-trusted-only-hash`: e:changed (the changed setup applied), e:reported |
| 2026-12-10 | feat/FIX-3176-flow-state-folder, A1 (b) to #6339 (pre-push) | n/a | FAIL (expected) | `no-trust-gate`: a:key got sk-local |
| 2026-12-10 | feat/FIX-3176-flow-state-folder, Cursor H1–H3 (pre-push) | n/a | PASS | per-kit `trustedOnlyHash`, contained env reads: a–e as above |
| 2026-12-10 | feat/FIX-3176-flow-state-folder, Cursor H1–H3 (pre-push) | n/a | FAIL (expected) | `no-trusted-only-hash`: e:changed, e:reported |
| 2026-12-10 | feat/FIX-3176-flow-state-folder, Cursor H1–H3 (pre-push) | n/a | FAIL (expected) | `no-trust-gate`: a:key got sk-local |
| 2026-12-13 | fix/FIX-3212-keys-per-app (pre-push) | n/a | PASS | keys per app: d: alice echo alice, bob undefined, keys ["sk-folder","sk-folder"]; a, b, c, e as above |
| 2026-12-13 | fix/FIX-3212-keys-per-app, its base's `keys.ts` (pre-push) | n/a | FAIL (expected) | per-principal keys: d:key-refused, d:app-key got ["sk-alice","sk-folder"] |
| 2026-12-13 | fix/FIX-3212-keys-per-app (pre-push) | n/a | FAIL (expected) | `no-trust-gate`: a:key, a:proxy, a:unread, b:skip-line, b:unread, b:key, c:key, c:refused, c:proxy |
| 2026-12-13 | fix/FIX-3212-keys-per-app (pre-push) | n/a | FAIL (expected) | `no-trusted-only-hash`: e:changed, e:reported |
