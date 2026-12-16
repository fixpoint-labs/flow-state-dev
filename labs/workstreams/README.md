# Workstreams lab (option B with declared types)

A working build of option B-declared from the Workstreams spec, on the real engine. Throwaway: it backs a design decision and is not meant to merge.

- `src/define-type.ts`: `defineWorkstreamType`, a type as data (phases, each with a gate and optional todo list; done gates; back-moves).
- `src/workstream-flow.ts`: one flow runs any declared type. Each session is one workstream. Actions `open`, `event`, `answer`, `runBoard`, `linkChild`, `step`, `finish` all end in the same turn: back-moves, gates until one holds, the done check, then publish the entry.
- `src/entries.ts`: the entry collection, org-scoped and owner-writes (core `defineResourceCollection`). Anyone in the project reads progress; only the owner writes.
- `src/types/`: Pull request, Issue and Project types. An Issue files a PR child; a Project files Issue children.
- `test/workstreams.test.ts`: boots the engine in-process, runs Project → Issue → PR to a checked done with two back-moves, refuses an early finish, and has Alice read progress mid-run and fail to forge Jake's entry.

## The lifecycle version (`src/lifecycle/`)

The same three kinds of work, written at the workflow level instead of the board level. A lifecycle is a list of phases. Each phase can act (do its work), open children, and has a judge that returns a verdict. A verdict map turns each verdict into a step: `next()`, `done()`, `back(phase, { maxRounds })` or `toPerson(question)`. Two verdicts are built in: `wait` ends the turn, and `ask` puts a question to the person, whose `answer({ verdict })` becomes that phase's verdict.

- `define.ts`: `lifecycle`, `phase` and the steps. Declaring checks that every back target exists.
- `flow.ts`: one flow runs any lifecycle, one session per run, and publishes the same entry the B-declared flow does.
- `lifecycles.ts`: `feature` (implement, review, ci, merged), `issue` (triage, fix, verify) and `project` (objective, run, objective-met).
- `test/lifecycle.test.ts`: Project → Issue → feature to done through review and CI loops, an event that sends the feature back to review, and a CI loop that hits its cap and hands the call to the person.

Run: `pnpm --filter @flow-state-dev/workstreams-lab test`.
