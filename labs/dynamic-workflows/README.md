# Dynamic workflows (lab, not for merge)

A workflow written as JSON config instead of code. The same config can be used three ways:

| Mode | Call | When |
| --- | --- | --- |
| Compile at build time | `compileWorkflow(config, catalog)` → a sequencer | The workflow ships with the app |
| Emit source | `emitWorkflowSource(config, catalog, …)` → a `.ts` file | You want the code in the repo, or to take it over by hand |
| Run from a resource | `workflowRunnerFlow({ catalog })`: `save` a config, `run` it by name | The workflow changes without a deploy (a person or a model edits it) |

All three build the same sequencer with the ordinary DSL (`.step`, `.branch`, `.parallel`,
`.forEach`, `.doUntil`), so they can't drift. Tests run the compiled and emitted forms side by side
and compare the output.

## The config

```json
{
  "name": "triage",
  "steps": [
    { "block": "classify", "input": { "text": "$input.text" }, "as": "kind" },
    { "if": { "ref": "$.label", "eq": "bug" },
      "then": [{ "block": "reproduce", "input": { "text": "$input.text" } }],
      "else": [{ "block": "searchDocs", "input": { "text": "$input.text" } }], "as": "found" },
    { "parallel": { "tags": [{ "block": "tag", "input": { "text": "$input.text" } }],
                    "owner": [{ "block": "route", "input": "$steps.kind" }] }, "as": "meta" },
    { "forEach": "$input.files", "do": [{ "block": "scan", "input": { "file": "$" } }], "as": "scans" },
    { "loop": { "until": { "ref": "$.score", "gt": 2 }, "max": 5 },
      "do": [{ "block": "draftReply", "input": { "text": "$input.text", "previous": "$" } }] }
  ],
  "output": { "label": "$steps.kind.label", "owner": "$steps.meta.owner", "reply": "$.reply" }
}
```

- **Steps**: `block`, `if`/`then`/`else`, `parallel`, `forEach`/`do`, `loop`/`do`. Each can save its
  output with `as`.
- **Refs**: `$` is the previous step's output, `$input` the workflow's input, `$steps.<name>` a
  saved output. Anything else is a literal.
- **Conditions**: `{ ref, eq | ne | in | exists | gt | lt }`, combined with `all`, `any`, `not`.
- **Blocks are named, never inlined.** A config names keys of a catalog the host builds. It can't
  run anything outside it.

`checkWorkflow` refuses a config before it runs: an unknown block, a `$steps` read before the step
that saves it, a name saved twice, or `as` inside a `forEach`/`loop` body.

## How request-time mode works

`run` is a router. Its `execute` reads the config from the `workflows/[name]` resource collection
and compiles it (cached per config version). Two things make that work:

- The catalog is the router's `routes`, so its blocks' resources install with the flow, as with any
  composed block.
- A router refuses a pick outside its routes. `validateRoute` widens that to "a sequencer this router
  compiled from the catalog".

A stored workflow suspends and resumes like any other: a test waits on a person mid-workflow and
answers.

## Findings

1. **Nothing in core had to change.** Config compiles to the existing sequencer DSL, and the router's
   existing `validateRoute` admits a runtime-built pick. About 430 lines of source in all.
2. **The DevTool and traces see the real structure.** Each step, branch and loop body is a named
   block (`triage/1-else`, `triage/4-loop`) in the trace, because it is one.
3. **Editing a config while a run waits is the sharp edge.** A router re-decides on resume. The pick is
   named `<name>@v<version>`, so a run that suspended on v1 and resumes after v2 is saved fails
   closed (tested) instead of finishing on a different workflow. The real fix is to pin a run to the
   version it started on.
4. **Types stop at the config boundary.** A config has no types, so values between steps are checked
   by each block's input schema at run time, not by `tsc`. Emitted source is where you would add
   types back by hand.
5. **No refs into a loop or `forEach` body by name.** Each pass would overwrite the saved value, so
   `checkWorkflow` refuses it.

## Not built

- Letting a model write the config. The schema is recursive, which OpenAI strict mode doesn't accept
  as is; a flattened schema or a tool that adds one step at a time would.
- Pinning a waiting run to its config version.
- The workstream config on draft PR #6589 (phases with `act` / `judge` blocks and verdicts) as a
  config this compiler takes. That shape is a state machine over turns; this is one request's
  pipeline. A phase's `act` could be a compiled workflow.

## Run it

```bash
pnpm --filter @flow-state-dev/dynamic-workflows-lab test
pnpm --filter @flow-state-dev/dynamic-workflows-lab typecheck
pnpm --filter @flow-state-dev/dynamic-workflows-lab generate   # rewrite src/generated/triage.ts
cd labs/dynamic-workflows && pnpm fsdev run compiled-workflows compiled -i '{"text":"App crash","files":["a.txt"]}'
```
