---
"@flow-state-dev/workforce": minor
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/shift-manager": patch
---

A coder hired on a harness is locked to it (FIX-2878).

- **Hiring a coder on a harness also locks it there.** A hire on the harness kit's coding flow with `settings: { harness: "cursor" }` writes `lock: { harness: "cursor" }` too, and an edit that changes its harness moves the lock with it. A task's harness is the server's to fill, so a task for that worker carries the default harness, and the lock refuses it at filing, naming both harnesses (`harness_locked: worker "<id>" always runs with harness cursor; this task asked for <default>.`). A task filled with the hired harness runs on it. A coder hired before this release, stored with a `harness` and no lock, is held as locked to that harness when a task is checked, with nothing rewritten; a standard worker's copy is not. In Shift Manager, asking the Shift Coordinator to "hire Cursor, a new engineer that runs on the Cursor harness" gives that refusal, by name, for a task that would run on the Lab's default coder, rather than running it there.
- **`settingsOnSave` on a worker flow** (`workerFlow(build, { settingsOnSave })`, and the object form of a `workerFlows` entry): what a save of a user's own worker on the flow, its hire and each edit, writes for its settings. What it adds or changes is checked as the save's own: against the flow's schema, for anything shaped like a credential, and for a model the app doesn't run workers on. A standard worker's copy is never rewritten.

Docs: packages/workforce/README.md (the `settingsOnSave` option), packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (a coder hired on a harness is locked to it)
