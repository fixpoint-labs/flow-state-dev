# model-providers › it gives each key one job

**Issue:** FIX-3430, part 2 (separate harness keys and direct keys)
**Outcome:** A coding run is paid for by the coding agent's own key or sign-in, never by a key the app keeps for direct model calls. Settings shows the two kinds in their own sections, and the order of accounts there decides who gets the next model call.
**Input:** Workstation as it is started (`flow-state start`, without `NODE_PATH`) over a scratch git repository, with five direct keys and Claude Code's own key, each holding a nonce new each run. The provider stand-ins (`../providers.mts`) answer over HTTP and log the key of every call. `in-server.mjs` loads ahead of the server: it points provider calls at the stand-ins, and writes down the environment of each `claude` start. The `claude` program is the real one the Agent SDK ships, told where the stand-in is by `ANTHROPIC_BASE_URL`.

**Signal:**
- **harness**: a task on the Claude Code coder ends with the stand-in's nonce in its session. Anthropic got calls with Claude Code's own key. No start of `claude` had a variable that holds a direct key, and each had its own key. When `WORKSTATION_PASS` names `ANTHROPIC_API_KEY` or `OPENROUTER_API_KEY`, the server exits and names it.
- **settings**: in a browser, *Direct API* lists the five direct keys and *Harnesses* the three agents' own. A message is answered by a direct key. OpenRouter is moved up and saved on the screen; after a restart the next message is answered by OpenRouter, and nobody else is asked.

**Anti-game:** the environment is read from the start of the process, by value: a direct key under any name fails. Who answered is read from the stand-ins' log and the stored reply. No start of `claude` recorded is a failure, not a pass.
**Model:** stand-ins, no key needed
**Run:** from the repository root, after `pnpm --filter @flow-state-dev/workstation exec vite build`: `node --import tsx goals/model-providers/each-key-does-one-job/run.mts` (about a minute; `GOAL_LEGS=harness` or `settings` for one)
**Control:** `GOAL_CONTROL=leak-direct-key` hands `claude` the OpenRouter key and must fail `harness:no-direct-key`.

Codex and Cursor are held to the same rule by their packages' own tests (`installed-sdk.spec.ts`, `env-fence.spec.ts`).

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-28 | cbef7f0bc4 + this change | stand-ins | PASS | both legs, each run on its own; 3 starts of `claude`, no direct key in any |
| 2026-12-28 | same | stand-ins | FAIL (expected), CONTROL HELD | `leak-direct-key`: `harness:no-direct-key` red |
