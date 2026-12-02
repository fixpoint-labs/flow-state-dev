---
"@flow-state-dev/core": patch
"@flow-state-dev/engine": patch
"@flow-state-dev/harness-manager": minor
"@flow-state-dev/workforce": minor
---

A coding run's review shows the screens it changed, before and after (FIX-3045).

- **`commandCheck(mode, { screenshots })`** runs the project's screenshot command once the checks pass, at the run's head in its checkout and at its base in a copy, and keeps the PNGs it wrote in the user's files. Each command names `{ command, paths }`, and runs only when a file the run changed matches one of its `paths` globs. The command is told where to write in `FSD_SCREENSHOTS_DIR`, and screens are matched by file name. A screen is `changed`, `unchanged`, `added` or `removed`, with changed screens first and at most 12 kept; the rest are counted. A command that fails, times out or writes nothing gives the reason as `problem`, and never changes the verdict. `screenshots.timeoutMs` is added to the check's time.
- **The review carries them.** `ModeDoneVerdict.screenshots` is kept on the run's decision and put on the review as references, and `reviewDetail(...)` reads them as `screenshots: { screens, leftOut, problem } | null`. A review kept before this release reads as `null`.
- **The coder kit's `screenshots` option** (`{ commands?, timeoutMs?, env? }`, default time 10 minutes): the commands to run, or, on a project host, the project's own (`projectScreenshots()`). The time is reserved in the drain budget only on a host that names it.
- **A project names its screenshot commands.** A project gets `screenshots: [{ command, paths }]` (default none), set when it is created or with the new `setScreenshots` action, refused `invalid-screenshot` when a command is empty or one a shell would read as more than one program, or names no paths.
- **`keepBytesForUser(ctx, files)`** (core, `@flow-state-dev/core/internal`) keeps bytes a block made in the user's files, all or nothing, and returns their references. The engine refuses a file over the attachment size limit before it keeps any.

Only the user who started the run can load its images. On an organization board, everyone else sees "Couldn't load".

Docs: packages/harness-manager/README.md (the `screenshots` option on `commandCheck`), packages/workforce/README.md (`projectScreenshots()`, a project's screenshot commands for `commandCheck`), apps/docs/docs/reference/kits.md (the coder kit's `screenshots` option), apps/docs/docs/reference/workforce.md (a project's `screenshots` setting)
