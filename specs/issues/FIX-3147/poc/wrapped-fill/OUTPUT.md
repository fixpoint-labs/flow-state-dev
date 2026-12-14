# wrapped-fill · run output

Recorded 2026-12-14 on `spec/FIX-3147` (base `1325ffa0ba`), a real `createFlowState` host on SQLite, today's `h.block`. Only the summary lines are kept; the runtime's own log lines are dropped. A node's status is read as the DevTool reads it, from its `block_trace` item.

Run: `pnpm tsx --tsconfig tsconfig.base.json specs/issues/FIX-3147/poc/wrapped-fill/check.mts`

## Green: the filler wraps its own fill

```
ask: request ended completed
  turn               completed path root                                                 parent (top level)
  answer             completed path root/step[0]                                         parent turn
  answered           completed path root/tap[1]                                          parent turn
  always             completed path root/tap[1]/fill[always][0]                          parent answered
  capture-when-ask   completed path root/tap[1]/fill[capture-when-ask][0]                parent answered
  capture            completed path root/tap[1]/fill[capture-when-ask][0]/tapIf[0]       parent capture-when-ask
tell: request ended completed
  turn               completed path root                                                 parent (top level)
  answer             completed path root/step[0]                                         parent turn
  answered           completed path root/tap[1]                                          parent turn
  always             completed path root/tap[1]/fill[always][0]                          parent answered
  capture-when-ask   completed path root/tap[1]/fill[capture-when-ask][0]                parent answered
PASS ask-capture-runs · capture: completed under capture-when-ask
PASS ask-other-fill-runs · always: completed under answered
PASS tell-capture-skipped · capture: no node
PASS tell-other-fill-runs · always: completed under answered
PASS tell-skip-visible-as-empty-wrapper · capture-when-ask: completed under answered
```

## Control: `POC_CONTROL=placer` (must fail `tell-other-fill-runs`, and only that)

The placer gates the placement with `.tapIf(cond, answered.block)`. On `tell` the other fill stops too: a placer's condition covers every fill of the placement.

```
tell: request ended completed
  turn               completed path root                                                 parent (top level)
  answer             completed path root/step[0]                                         parent turn
PASS ask-capture-runs · capture: completed under answered
PASS ask-other-fill-runs · always: completed under answered
PASS tell-capture-skipped · capture: no node
FAIL tell-other-fill-runs · always: no node
PASS tell-skip-visible-as-empty-wrapper · n/a under the control
```

## What it shows, and what it does not

- **Shows:** a filler that is not the placer (here a capability preset) makes its own fill conditional today, with one `sequencer().tapIf()`, and the other fills of the placement still run. The skip is visible: the wrapper's node completes with no child.
- **Does not show:** a skip *record* by name. Today a `.tapIf` skip writes nothing, so the DevTool shows an empty wrapper, not "skipped". That is the one thing `when` adds that the wrapper can't.
- **Does not show:** a fill on a hook with an `outputSchema`. No such hook exists in the repo; the wrapper there would have to answer when it skips.
