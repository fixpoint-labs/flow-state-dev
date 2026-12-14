---
"@flow-state-dev/core": patch
"@flow-state-dev/engine": patch
"@flow-state-dev/harness-manager": patch
---

Stopping an app ends the coding-harness readiness checks it started (FIX-3236).

- **`KitStartedHost.signal`.** A kit's `onStarted` gets an `AbortSignal` that aborts as `dispose()` begins. Start-up work that starts a process, or waits on one, ends it then, so it never outlives the app. `dispose()` still gives start-up work up to five seconds before the stores close. Code that builds a `KitStartedHost` itself, a test double for instance, now passes a `signal`.
- **`harnesses({ logReadiness: true })` checks once the app serves**, as the kit's start-up work, not while the kit installs. Stopping the app aborts the checks and `dispose()` waits for them, so Claude Code's check no longer keeps running, and writing under `$HOME`, after the host stops. A process that only resolves the runtime (`fsdev run`, chat) no longer prints the table. A stopped app prints no table.
- **`read({ signal })`** on a harness readiness read aborts the checks that read starts. A check another read already started is waited for, not aborted.

Docs: the harness kit's `logReadiness` option says the checks run once the app serves and end when it stops. The kit reference's `onStarted` host gains `signal`.
