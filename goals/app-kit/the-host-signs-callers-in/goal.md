# app-kit › the host signs callers in

**Issue:** FIX-3198
**Outcome:** Every app on the kit gets one sign-in, from the app host. Off loopback a kit app needs its `<APP>_PASSWORD_HASH`, and no resolver of its own gets it around that; behind the sign-in the network guard still refuses the default resolver. `fsdev serve` is the same host, with no sign-in of its own and its rule kept.
**Input:** Two apps in one fixture package (`fixture/sign-in-app`) built only on `createAppCli`: `fixed-app`, whose resolver answers one user (`operator`) whatever the request says, and `open-app`, left on the default resolver. Each serves a `notes` flow whose `whoami` answers the principal it ran as and its pid, and the kit's admin flow, whose `restart` exits 75. Two `fsdev serve` configs: `fixture/fsdev-open` (default resolver) and `fixture/fsdev-bearer` (`createBearerSecretPrincipalResolver`). A temp home and two temp, trusted working roots.
**Signal:**
- `a:closed`, `a:exit`, `a:named`: with no hash, `fixed-app start --host 0.0.0.0` exits 2, the port never takes a connection, and the refusal names `FIXED_APP_PASSWORD_HASH` and `fixed-app hash-password`.
- `b:page`, `b:api`, `b:socket`, `b:wrong`: with the hash (and `FIXED_APP_ALLOW_HTTP=1`), a page load is redirected to `/sign-in`, a flow call and a WebSocket upgrade get 401, and a wrong password sets no cookie.
- `b:signed-in`, `b:operator`, `b:socket-in`: the right password sets `fixed-app_session_…`; with it, a flow call whose body names `mallory` runs as `operator`, and a WebSocket upgrade gets 101.
- `b:restarted`, `b:kept`, `b:still-gated`: after the admin flow's restart (exit 75) a new pid answers on the same port to the same cookie, as `operator`, and a call with no cookie still gets 401.
- `c:closed`, `c:exit`, `c:named`: `open-app`, hash set, `start --host 0.0.0.0` exits 2 naming `"notes"` as having no authentication configured, and the port never takes a connection. (A constant resolver binds behind the hash: leg b.)
- `c:fsdev-exit`, `c:fsdev-named`: `fsdev serve --host 0.0.0.0` on the default resolver exits 3 naming `"open"`, and binds nothing.
- `c:bearer-401`, `c:bearer-200`: `fsdev serve --host 0.0.0.0` with a bearer-secret resolver binds; a flow call gets 401 without the token and 2xx, with its output, with it.
- `d:no-option`, `d:refused`, `d:thin`: no source under `packages/` declares or passes `loopbackOnly`; `createAppCli({ loopbackOnly })` throws naming it and `<APP>_PASSWORD_HASH`; `packages/fsdev/src/commands/serve.ts` calls `runAppHost(` and imports nothing from `@flow-state-dev/node`.
**Anti-game:** Reads exit codes, whether the port takes a TCP connection, and HTTP and WebSocket answers from outside the process, never the command's message alone for legs a and c. The fixture's sources import nothing from `@flow-state-dev/workstation` or `@flow-state-dev/fsdev` (checked).
**Model:** n/a (no model is called)
**Run:** `pnpm tsx goals/app-kit/the-host-signs-callers-in/run.mts`
**Controls:** patches the module as the code loads (`goals/lib/module-patch`), nothing written to the checkout.
- `GOAL_CONTROL=resolver-rule-only`: a kit app's `start` takes `serve()`'s rule (`packages/app/src/host/cli/sign-in.ts` returns no sign-in off loopback instead of refusing), so `fixed-app`'s resolver lets it out. Must fail `a:closed`. Runs leg a only.
- `GOAL_CONTROL=gate-skips-guard`: the host skips `serve()`'s guard while its sign-in is on (`packages/app/src/host/server/serve-host.ts`). Must fail `c:closed`. Runs leg c only.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-13 | fix/FIX-3198-host-sign-in (pre-push) | n/a | PASS | a: exit 2, port closed; b: page → `/sign-in?next=%2F`, API 401, socket 401; signed in as `operator`; after exit 75 a new pid, cookie kept; c: open-app exit 2, port closed; fsdev serve (default resolver) exit 3; fsdev serve (bearer) 401 without the token, 202 with it; d: as above |
| 2026-12-13 | fix/FIX-3198-host-sign-in (pre-push) | n/a | FAIL (expected) | `resolver-rule-only`: a:closed (fixed-app bound 0.0.0.0 with no hash), also a:exit, a:named |
| 2026-12-13 | fix/FIX-3198-host-sign-in (pre-push) | n/a | FAIL (expected) | `gate-skips-guard`: c:closed (open-app bound 0.0.0.0 on the default resolver), also c:exit, c:named |
| 2026-12-13 | fix/FIX-3198-host-sign-in (pre-push, mutation) | n/a | FAIL (expected) | each child made its own cookie key instead of the parent's: only b:restarted and b:kept went red |
