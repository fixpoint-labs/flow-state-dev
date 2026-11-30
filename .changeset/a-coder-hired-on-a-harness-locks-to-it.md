---
"@flow-state-dev/workforce": minor
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/shift-manager": patch
---

A coder hired on a harness is locked to it (FIX-2878).

- **Hiring a coder on a harness also locks it there.** A hire on the harness kit's coding flow with `settings: { harness: "cursor" }` writes `lock: { harness: "cursor" }` too. A task's harness is the server's to fill, so a task for that worker carries the default harness, and the lock refuses it at filing, naming both harnesses (`harness_locked: worker "<id>" always runs with harness cursor; this task asked for <default>.`). A task filled with the hired harness runs on it. In Shift Manager, asking the Shift Coordinator to "hire Cursor, a new engineer that runs on the Cursor harness" gives that refusal, by name, for a task that would run on the Lab's default coder, rather than running it there.
- **`settingsOnHire` on a worker flow** (`workerFlow(build, { settingsOnHire })`, and the object form of a `workerFlows` entry): what a hire on the flow writes for the settings it was given. What it returns is checked against the flow's schema like any other settings.

Docs: packages/workforce/README.md (the `settingsOnHire` option), packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (a coder hired on a harness is locked to it)
