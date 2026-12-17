# Workstreams lab (option B with declared types)

A working build of option B-declared from the Workstreams spec, on the real engine. Throwaway: it backs a design decision and is not meant to merge.

- `src/define-type.ts`: `defineWorkstreamType`, a type as data (phases, each with a gate and optional todo list; done gates; back-moves).
- `src/workstream-flow.ts`: one flow runs any declared type. Each session is one workstream. Actions `open`, `event`, `answer`, `runBoard`, `linkChild`, `step`, `finish` all end in the same turn: back-moves, gates until one holds, the done check, then publish the entry.
- `src/entries.ts`: the entry collection, org-scoped and owner-writes (core `defineResourceCollection`). Anyone in the project reads progress; only the owner writes.
- `src/types/`: Pull request, Issue and Project types. An Issue files a PR child; a Project files Issue children.
- `test/workstreams.test.ts`: boots the engine in-process, runs Project → Issue → PR to a checked done with two back-moves, refuses an early finish, and has Alice read progress mid-run and fail to forge Jake's entry.

## Config with blocks, and the reactive Pull Request workstream (`src/workstream/`)

A workstream is plain config. `phases` is an object whose key order is the phase order (integer-like keys are refused, since they don't keep insertion order). Each phase names an `act` block and a `judge` block, and `verdicts` maps the judge's verdict to `"next"`, `"done"` or `{ to: phase, maxRounds }`. A loop past its cap asks the person; the person's answer can go past it.

- `define.ts`: `defineWorkstream` and the block contracts (`phaseInputSchema` in; a string or `{ verdict, reason }` out).
- `flow.ts`: one flow runs any workstream. A turn is a sequencer: begin, then rounds (act router once per round, judge router, follow the verdict) until it waits, asks or is done, then publish the entry.
- `pull-request.ts`: reactive. Opened by `pull-request-opened` (ours or the harness's), one per PR, linked to the coding task that owns the branch. Runs reviewers, sends threads or a red CI to the coding task, re-reviews, done at merge.
- `host.ts`: routes an event to the workstream open for its key, or opens one.
- `test/pull-request.test.ts`: the full PR cycle, a second PR from the same task, a duplicate event, and a cap the person overrides.

Run: `pnpm --filter @flow-state-dev/workstreams-lab test`.
