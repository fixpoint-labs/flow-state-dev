---
"@flow-state-dev/core": patch
"@flow-state-dev/engine": patch
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/claude-code": patch
---

Stopping an app ends the coding-harness readiness checks it started (FIX-3236).

- **`KitStartedHost.signal`** (optional). A kit's `onStarted` gets an `AbortSignal` that aborts as `dispose()` begins; the engine always passes it. A kit whose work starts a process, or waits on one, ends it then, so it never outlives the app. `dispose()` still gives start-up work up to five seconds before the stores close. Code that builds a `KitStartedHost` itself, a test double for instance, can pass a `signal`; without one, its kits get no stop notice.
- **The harness kit ends every readiness check when the app stops**, whichever read started it: the start log, the readiness view, or a task's check. Claude Code's check no longer keeps running, and writing under `$HOME`, after the host stops.
- **`harnesses({ logReadiness: true })` checks once the app serves**, as the kit's start-up work, not while the kit installs, so `dispose()` waits for it. A process that only resolves the runtime (`fsdev run`, chat) no longer prints the table. A stopped app prints no table.
- **Claude Code's check closes its login probe when stopped.** Under `prefer-login` with `ANTHROPIC_API_KEY` set, the check first asks Claude Code whether a login works without the key. That probe now hears the check's `signal` too (`applyClaudeCodeAuthPreference(env, { signal })`), so a stop closes it instead of leaving it running for up to ten seconds. A stopped probe answers unknown: the key is kept and nothing is remembered.
- **`harnessReadiness(slots, { signal })`**: the host's stop. Once it aborts, every running check is aborted and reads as unanswered; a check started after it reads that way at once.

Docs: the harness kit's `logReadiness` option says the checks run once the app serves and end when it stops. The kit reference's `onStarted` host gains `signal`.
