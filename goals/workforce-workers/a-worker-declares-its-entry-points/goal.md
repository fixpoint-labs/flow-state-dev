# workforce-workers › a worker declares its entry points

**Issue:** FIX-3303 (epic FIX-3298). Its spec's goal: `specs/issues/FIX-3303/SPEC.md` → "The goal, and how we'll know it's met".

**Outcome:** an app author writes a worker flow that files, takes and hears tasks by declaring three entry points, `onMessageReceived`, `onTaskReceived` and `onTaskSettled`, with no board to build, resolve or spread: `workerFlow` installs the task board. A worker on such a flow whose `delegates:` names no worker that takes tasks is refused at registration, by name, rather than failing a filing at run time.

**Input:** `flows.mts`, three worker flows written against the packages' public exports only (`@flow-state-dev/core`, `@flow-state-dev/workforce`): `crew` declares all three entry points, and its message turn files a task through `taskBoard.tasks(ctx)`; `hand` declares only `onTaskReceived` (and hears messages); `quiet` takes no task. `fixtures/input.json` holds the team shapes and the no-taker roster. Held out: the worker ids, flows, delegates and goals are read from the fixture, so another team shape must pass the same way.

- **leg a**, `flows.mts` compiled with the repo's `tsc` against the packages' public entry points (`tsconfig.compile.json`, over `tsconfig.base.json`).
- **leg b**, for each team in the fixture: two workers on one flow (`crew.lead` delegating to `crew.mate`), and a lead on `crew` with two delegates on `hand`. On a real engine (the workforce kit over the fixture's folder, in-memory stores), the lead's conversation is sent `[file:<worker>] <goal>` once per filing.
- **leg c**, the fixture's no-taker roster: `desk.lead` on `crew`, whose `delegates:` names only `desk.ear` on `quiet`, hired through the workforce kit.

**Signal:** each failure is tagged `<leg>:<assertion>`.

- `a:compiles` · `tsc` reports no error in `flows.mts`, and exits 0.
- `b:files` · the lead's `onMessageReceived` turn ran on the message and filed a task.
- `b:takes` · the delegate the filing named, and only it, took the task on its `onTaskReceived` turn, once; the engine's request store holds one completed `onTaskReceived` per filing, in task sessions, not the conversation.
- `b:hears` · the lead's `onTaskSettled` turn heard that task's ending once, and the conversation's request store holds a completed `onTaskSettled` per filing.
- `c:refused` · the hire throws.
- `c:names` · the refusal names the worker, each delegate it lists, and `onTaskReceived` (what makes a delegate take tasks).

**Anti-game:** the flows import only public package entry points, never a relative path into a package's source, so leg a compiles what an app compiles. Leg b grades what each turn recorded running, matched to the task its message filed, and the engine's request store, never the board's own report. Every list the legs grade is floored with `tell.over`.

**Model:** n/a (handlers; no model call)

**Run:** `pnpm tsx goals/workforce-workers/a-worker-declares-its-entry-points/run.mts`

**Controls:** `GOAL_COMMIT=origin/main` (before this change) runs leg a in that commit's own tree and install: the declaration doesn't compile there, so it must FAIL **`a:compiles`**. Legs b and c run on this checkout only, since a tree the flows don't compile in has nothing to run. Leg c's refusal is also held by `packages/workforce/test/worker-flow-entry-points.test.ts`, which fails with the registration check removed.

## Verdict log

| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-18 | fix-3303-taskboard-names on `33b3568c9`, uncommitted | n/a | PASS | a: `flows.mts` compiles against the public exports; b: two workers on one flow, 1 filed, taken on `onTaskReceived` by `crew.mate`, heard on `onTaskSettled`; a lead and two hands, 2 filed, each taken by its own hand, both heard; c: `desk.lead` refused at registration, naming `desk.ear` and `onTaskReceived` |
| 2026-12-18 | fix-3303-taskboard-names at `9357909a2` (merged with `fix-3302-parent` at `548fef1a6`) | n/a | PASS | a: compiles; b: two team shapes, 1 and 2 filed, taken on `onTaskReceived`, heard on `onTaskSettled`; c: `desk.lead` refused at registration |
| 2026-12-18 | `b28460e0f` (`GOAL_COMMIT=origin/main`) | n/a | FAIL (control, expected) | `a:compiles`: `Module '"@flow-state-dev/workforce"' has no exported member 'WorkerTaskBoard'`, and `workerFlow`'s build takes `(installation) => unknown`, so the builder that declares its entry points is refused by the compiler |
