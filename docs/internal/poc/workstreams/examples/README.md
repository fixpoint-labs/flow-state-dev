# What an app author writes, per option

One file per option, each defining the same **Pull request** workstream as an app would on FSD.
These are sketches against APIs that do not exist yet. Names marked `// proposed` are what the
option adds; everything else is FSD as it is today (`defineFlow`, `handler`, `taskBoard`,
`defineResource`, `ctx.fns`, workforce's `workstreamOpenedEntry`, FIX-1793's entry).
They are not compiled. The runnable POCs are one directory up (`option-*.ts`).

Read them side by side for where each design puts its weight:

| File | What the author writes for one more type |
| --- | --- |
| `a-resource-driver.ts` | A resource schema, a driver flow with a hand-written phase machine, and a worker for it |
| `b-worker-per-type.ts` | A worker flow with a hand-written phase machine in session state |
| `b-declared.ts` | One `defineWorkstreamType({...})` data declaration |
| `c-typed-tasks.ts` | The same declaration, attached to a task when it is filed |
| `d-phased-boards.ts` | The same declaration as a board's phase set; tasks name their phase |

`gates.ts` holds the gate checks every option shares: they are code in all five.
