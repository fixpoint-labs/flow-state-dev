# teammates-lab › serves through the host sign-in

**Issue:** FIX-3188
**Outcome:** `teammates serve` is the app kit's `start` with its sign-in required, and nothing else: one port, the host's sign-in (FIX-3198), no gateway, and the files `install.sh` and the Docker image write keep working unchanged.
**Input:** A temp repository `teammates init --trust` made, in the goal's own home; the hash of a fixed password. Every leg runs the real `teammates` command (`packages/teammates/bin/teammates.mjs`) on `--host 127.0.0.1`.
**Signal:**
- `a:closed`, `a:exit`, `a:named`: with no hash, `serve --host 127.0.0.1` exits 2 naming `TEAMMATES_PASSWORD_HASH` and `teammates hash-password`, and the port never takes a connection.
- `b:page`, `b:api`, `b:socket`, `b:signed-in`, `b:meta`, `b:api-in`: hash set, a page load is redirected to `/sign-in`, `api/flows` and a WebSocket upgrade get 401; the password sets `teammates_session_…`, and with it the page answers 200 carrying `<meta name="teammates-sign-in">` and `api/flows` answers 200.
- `c:asked`, `c:restarted`, `c:kept`, `c:still-gated`: the admin flow's `restart` (a Settings save's exit 75) replaces `serve`'s server process, the same cookie answers 200 on the new one, and no cookie still gets 401.
- `d:one-port`, `d:cookie`: the serving process tree listens on one TCP port, the one asked for; the cookie is `teammates_session_<sha256(folder)[0..12]>`.
- `e:serve-tests`, `e:folder-goal`: every case in `packages/teammates/test/app-folder/serve-command.test.ts` passes, and `goals/teammates-lab/runs-from-its-folder` passes with its leg f (`serve exited 2`).
**Anti-game:** Exit codes, whether the port takes a TCP connection, and HTTP and WebSocket answers, from another process, never a module's return. The listening ports are read from `/proc/net/tcp{,6}` for the process tree's socket inodes, not from the log; leg d fails (`d:proc`) where `/proc` isn't there rather than pass.
**Model:** n/a (no model is called)
**Run:** `pnpm tsx goals/teammates-lab/serves-through-the-host-sign-in/run.mts` (Linux; leg e runs the vitest file and the FIX-3169 goal, a few minutes)
**Controls:** patches the module as the code loads (`goals/lib/module-patch`), nothing written to the checkout.
- `GOAL_CONTROL=serve-skips-hash-check`: `serve` hands the folder to `start` without its own hash check (`packages/teammates/cli/bin.ts`), so on loopback the host starts with no sign-in. Must fail `a:closed`. Runs leg a only.
- `GOAL_CONTROL=gateway-kept`: a loopback proxy left in front of the server, as the gateway was (`packages/teammates/cli/bin.ts`). Must fail `d:one-port`. Runs leg d only.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-13 | fix/FIX-3188 (pre-push) | n/a | PASS | a: exit 2, port closed; b: page → `/sign-in?next=%2F`, API 401, socket 401; signed in: page 200 with the meta, API 200; c: restart 202, server pid replaced, same cookie 200, none 401; d: one listening port, cookie `teammates_session_<sha12>`; e: serve-command.test.ts 14/14, runs-from-its-folder PASS with `f: serve exited 2` |
| 2026-12-13 | fix/FIX-3188 (pre-push) | n/a | FAIL (expected) | `serve-skips-hash-check`: a:closed (serve bound 127.0.0.1 with no hash and no sign-in), also a:exit, a:named |
| 2026-12-13 | fix/FIX-3188 (pre-push) | n/a | FAIL (expected) | `gateway-kept`: d:one-port (the tree listened on two ports) |
| 2026-12-13 | fix/FIX-3188 after #6442's proxy fix (114d35844e), pre-push | n/a | PASS | as above; e: serve-command.test.ts 15/15 (with the same-machine proxy case), runs-from-its-folder `f: serve exited 2` |
| 2026-12-13 | same | n/a | FAIL (expected) | `serve-skips-hash-check`: a:closed, also a:exit, a:named |
| 2026-12-13 | same | n/a | FAIL (expected) | `gateway-kept`: d:one-port |
| 2026-12-13 | fix/FIX-3188 after #6442 d99f15fd, the architect cuts, pre-push | n/a | PASS | a–d as above; e: serve-command.test.ts 15/15, runs-from-its-folder `f: serve exited 2` |
| 2026-12-13 | same | n/a | FAIL (expected) | `serve-skips-hash-check`: a:closed, also a:exit, a:named |
| 2026-12-13 | same | n/a | FAIL (expected) | `gateway-kept`: d:one-port |
