# Workstreams lab (option B with declared types)

A working build of option B-declared from the Workstreams spec, on the real engine. Throwaway: it backs a design decision and is not meant to merge.

- `src/define-type.ts`: `defineWorkstreamType`, a type as data (phases, each with a gate and optional todo list; done gates; back-moves).
- `src/workstream-flow.ts`: one flow runs any declared type. Each session is one workstream. Actions `open`, `event`, `answer`, `runBoard`, `linkChild`, `step`, `finish` all end in the same turn: back-moves, gates until one holds, the done check, then publish the entry.
- `src/entries.ts`: the entry collection, org-scoped and owner-writes (core `defineResourceCollection`). Anyone in the project reads progress; only the owner writes.
- `src/types/`: Pull request, Issue and Project types. An Issue files a PR child; a Project files Issue children.
- `test/workstreams.test.ts`: boots the engine in-process, runs Project → Issue → PR to a checked done with two back-moves, refuses an early finish, and has Alice read progress mid-run and fail to forge Jake's entry.

Run: `pnpm --filter @flow-state-dev/workstreams-lab test`.
