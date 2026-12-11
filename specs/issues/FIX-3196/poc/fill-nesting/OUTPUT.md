# fill-nesting · run output

Recorded 2026-12-11 on `spec/FIX-3196`, a real `createFlowState` host on SQLite. Only the summary lines are kept; the runtime's own log lines are dropped. Request ids differ per run. A node's status is read as the DevTool reads it: `failed` when its `block_trace` item's `status` is `"failed"`, or when an `error` item carries its provenance. `runtime` is the request's own failure node.

Run: `pnpm tsx --tsconfig tsconfig.base.json specs/issues/FIX-3196/poc/fill-nesting/check.mts`

## Red runs, before each fix

**One fill called twice, with a hard-coded `[0]`.** The two calls fell onto one trace node, and `same-fill-twice` failed. This is why the count per name is new code that `hook()` must own.

```
  seq-hook           path root                                         parent (top level)
  raiser             path root/step[0]                                 parent seq-hook
  fill-of-raiser     path root/step[0]/hook[midway][0]/fill[0]         parent raiser
  fill-of-seq-hook   path root/hook[1]/fill[0]                         parent seq-hook
  as-block           path root/tap[2]                                  parent seq-hook
  fill-of-as-block   path root/tap[2]/fill[fill-of-as-block][0]        parent as-block
PASS seq-hook-fill-under-sequencer · seq-hook
PASS no-node-for-the-point · a hook step has no trace node of its own
PASS raiser-fill-under-handler · raiser
PASS as-block-nests · as-block
FAIL same-fill-twice · 1 node(s) at ["root/tap[2]/fill[fill-of-as-block][0]"]; want ["root/tap[2]/fill[fill-of-as-block][0]","root/tap[2]/fill[fill-of-as-block][1]"], both under as-block
exit 1
```

**A single-fill stand-in that swallows its failed fill.** The fill node is failed, but the hook block reads completed, the request completes, and `.rescue()` never runs. So `failure-fails-the-block` and `step-recovered` failed.

```
go: request ended completed
  seq-hook           completed path root                                         parent (top level)
  raiser             completed path root/step[0]                                 parent seq-hook
  fill-of-raiser     completed path root/step[0]/hook[midway][0]/fill[0]         parent raiser
  fill-of-seq-hook   completed path root/hook[1]/fill[0]                         parent seq-hook
  as-block           completed path root/tap[2]                                  parent seq-hook
  fill-of-as-block   completed path root/tap[2]/fill[fill-of-as-block][0]        parent as-block
  fill-of-as-block   completed path root/tap[2]/fill[fill-of-as-block][1]        parent as-block
fails: request ended completed
  seq-fails          completed path root                                         parent (top level)
  as-failing         completed path root/tap[0]                                  parent seq-fails
  fill-that-throws   failed    path root/tap[0]/fill[fill-that-throws][0]        parent as-failing
recovers: request ended completed
  seq-recovers       completed path root                                         parent (top level)
  as-failing         completed path root/tap[0]                                  parent seq-recovers
  fill-that-throws   failed    path root/tap[0]/fill[fill-that-throws][0]        parent as-failing
  after-recovery     completed path root/tap[1]                                  parent seq-recovers
PASS seq-hook-fill-under-sequencer · seq-hook
PASS no-node-for-the-point · a hook step has no trace node of its own
PASS raiser-fill-under-handler · raiser
PASS as-block-nests · as-block
PASS same-fill-twice · 2 node(s) at ["root/tap[2]/fill[fill-of-as-block][0]","root/tap[2]/fill[fill-of-as-block][1]"]; want ["root/tap[2]/fill[fill-of-as-block][0]","root/tap[2]/fill[fill-of-as-block][1]"], both under as-block
PASS failed-fill-shows · fill failed at root/tap[0]/fill[fill-that-throws][0] under as-failing; hook block completed
FAIL failure-fails-the-block · hook block completed, request completed
PASS recovered-fill-shows · fill failed at root/tap[0]/fill[fill-that-throws][0] under as-failing; hook block completed
FAIL step-recovered · request completed; rescue handler did not run; after-recovery completed
exit 1
```

**A two-fill stand-in that stops at the first failure.** The hook block and the request fail, the second fill never runs, and nothing is logged. So `two-fills-next-runs-block-succeeds` and `two-fills-one-warn` failed.

```
go: request ended completed
  seq-hook           completed path root                                         parent (top level)
  raiser             completed path root/step[0]                                 parent seq-hook
  fill-of-raiser     completed path root/step[0]/hook[midway][0]/fill[0]         parent raiser
  fill-of-seq-hook   completed path root/hook[1]/fill[0]                         parent seq-hook
  as-block           completed path root/tap[2]                                  parent seq-hook
  fill-of-as-block   completed path root/tap[2]/fill[fill-of-as-block][0]        parent as-block
  fill-of-as-block   completed path root/tap[2]/fill[fill-of-as-block][1]        parent as-block
fails: request ended failed
  seq-fails          failed    path root                                         parent (top level)
  as-failing         failed    path root/tap[0]                                  parent seq-fails
  fill-that-throws   failed    path root/tap[0]/fill[fill-that-throws][0]        parent as-failing
  runtime            failed    path                                              parent (top level)
recovers: request ended completed
  seq-recovers       completed path root                                         parent (top level)
  as-failing         completed path root/tap[0]                                  parent seq-recovers
  fill-that-throws   failed    path root/tap[0]/fill[fill-that-throws][0]        parent as-failing
  recovered          completed path root/tap[0]/rescue[0]                        parent as-failing
  after-recovery     completed path root/tap[1]                                  parent seq-recovers
two-fills: request ended failed
  seq-two-fills      failed    path root                                         parent (top level)
  as-two-fills       failed    path root/tap[0]                                  parent seq-two-fills
  fill-that-throws   failed    path root/tap[0]/fill[fill-that-throws][0]        parent as-two-fills
  runtime            failed    path                                              parent (top level)
two-fills: warns []
PASS seq-hook-fill-under-sequencer · seq-hook
PASS no-node-for-the-point · a hook step has no trace node of its own
PASS raiser-fill-under-handler · raiser
PASS as-block-nests · as-block
PASS same-fill-twice · 2 node(s) at ["root/tap[2]/fill[fill-of-as-block][0]","root/tap[2]/fill[fill-of-as-block][1]"]; want ["root/tap[2]/fill[fill-of-as-block][0]","root/tap[2]/fill[fill-of-as-block][1]"], both under as-block
PASS failed-fill-shows · fill failed at root/tap[0]/fill[fill-that-throws][0] under as-failing; hook block failed
PASS failure-fails-the-block · hook block failed, request failed
PASS recovered-fill-shows · fill failed at root/tap[0]/fill[fill-that-throws][0] under as-failing; hook block completed
PASS step-recovered · request completed; rescue handler ran; after-recovery completed
PASS two-fills-failed-node-shows · failing fill failed under as-two-fills
FAIL two-fills-next-runs-block-succeeds · next fill (no node); hook block failed; request failed
FAIL two-fills-one-warn · 0 warn(s): []
exit 1
```

**A zero-fill stand-in that passes its input on.** The next step got `{}`, not the schema's defaults, so `zero-fills-returns-defaults` failed.

```
zero-fills: request ended completed
zero-fills: the next step got {}
FAIL zero-fills-returns-defaults · request completed; the next step got {}; want {"allow":true,"notes":[]}
PASS strict-schema-cannot-default · strict parses {}: false; defaulted parses {}: true
exit 1
```

## Default mode

All fourteen checks pass.

- **One fill that throws** (`fails`): the fill's node is `failed` under the hook block, and the hook block, sequencer and request are `failed`.
- **Recovered with `.rescue()`** (`recovers`): the fill's node stays `failed`. The hook block reads `completed`, its rescue handler sits under it at `rescue[0]`, and the next step runs.
- **Two fills, the first throws** (`two-fills`): the failed fill's node is `failed`, the second fill runs and completes, the hook block and the request complete, and there is exactly one warn, naming the point, the fill and the placing block.
- **No fills on a hook with an `outputSchema`** (`zero-fills`): the next step gets `{"allow":true,"notes":[]}`, the schema's defaults. A schema with a required field and no default fails to parse `{}`: the case the flow refuses at build.

```
go: request ended completed
  seq-hook           completed path root                                         parent (top level)
  raiser             completed path root/step[0]                                 parent seq-hook
  fill-of-raiser     completed path root/step[0]/hook[midway][0]/fill[0]         parent raiser
  fill-of-seq-hook   completed path root/hook[1]/fill[0]                         parent seq-hook
  as-block           completed path root/tap[2]                                  parent seq-hook
  fill-of-as-block   completed path root/tap[2]/fill[fill-of-as-block][0]        parent as-block
  fill-of-as-block   completed path root/tap[2]/fill[fill-of-as-block][1]        parent as-block
fails: request ended failed
  seq-fails          failed    path root                                         parent (top level)
  as-failing         failed    path root/tap[0]                                  parent seq-fails
  fill-that-throws   failed    path root/tap[0]/fill[fill-that-throws][0]        parent as-failing
  runtime            failed    path                                              parent (top level)
recovers: request ended completed
  seq-recovers       completed path root                                         parent (top level)
  as-failing         completed path root/tap[0]                                  parent seq-recovers
  fill-that-throws   failed    path root/tap[0]/fill[fill-that-throws][0]        parent as-failing
  recovered          completed path root/tap[0]/rescue[0]                        parent as-failing
  after-recovery     completed path root/tap[1]                                  parent seq-recovers
two-fills: request ended completed
  seq-two-fills      completed path root                                         parent (top level)
  as-two-fills       completed path root/tap[0]                                  parent seq-two-fills
  fill-that-throws   failed    path root/tap[0]/fill[fill-that-throws][0]        parent as-two-fills
  fill-after-the-throw completed path root/tap[0]/fill[fill-after-the-throw][0]    parent as-two-fills
zero-fills: request ended completed
  seq-zero-fills     completed path root                                         parent (top level)
  as-zero-fills      completed path root/step[0]                                 parent seq-zero-fills
  reads-the-answer   completed path root/step[1]                                 parent seq-zero-fills
zero-fills: the next step got {"allow":true,"notes":[]}
two-fills: warns [{"requestId":"req_1797007741164_94baf90927b75","point":"midway","fill":"fill-that-throws","raisedBy":"seq-two-fills","error":"Error: fill-that-throws threw"}]
PASS seq-hook-fill-under-sequencer · seq-hook
PASS no-node-for-the-point · a hook step has no trace node of its own
PASS raiser-fill-under-handler · raiser
PASS as-block-nests · as-block
PASS same-fill-twice · 2 node(s) at ["root/tap[2]/fill[fill-of-as-block][0]","root/tap[2]/fill[fill-of-as-block][1]"]; want ["root/tap[2]/fill[fill-of-as-block][0]","root/tap[2]/fill[fill-of-as-block][1]"], both under as-block
PASS failed-fill-shows · fill failed at root/tap[0]/fill[fill-that-throws][0] under as-failing; hook block failed
PASS failure-fails-the-block · hook block failed, request failed
PASS recovered-fill-shows · fill failed at root/tap[0]/fill[fill-that-throws][0] under as-failing; hook block completed
PASS step-recovered · request completed; rescue handler ran; after-recovery completed
PASS zero-fills-returns-defaults · request completed; the next step got {"allow":true,"notes":[]}; want {"allow":true,"notes":[]}
PASS strict-schema-cannot-default · strict parses {}: false; defaulted parses {}: true
PASS two-fills-failed-node-shows · failing fill failed under as-two-fills
PASS two-fills-next-runs-block-succeeds · next fill completed; hook block completed; request completed
PASS two-fills-one-warn · 1 warn(s): [{"requestId":"req_1797007741164_94baf90927b75","point":"midway","fill":"fill-that-throws","raisedBy":"seq-two-fills","error":"Error: fill-that-throws threw"}]
exit 0
```

## Control: `POC_CONTROL=raw`

Each stand-in calls its fills' bodies directly, around the child runner. The fills run and still throw, but they have no trace node. Exactly the six trace checks fail: `as-block-nests`, `same-fill-twice`, `failed-fill-shows`, `recovered-fill-shows`, `two-fills-failed-node-shows` and `two-fills-next-runs-block-succeeds`. `two-fills-one-warn` and the two zero-fill checks still pass: they check the stand-in's own rules, not the trace.

```
go: request ended completed
  seq-hook           completed path root                                         parent (top level)
  raiser             completed path root/step[0]                                 parent seq-hook
  fill-of-raiser     completed path root/step[0]/hook[midway][0]/fill[0]         parent raiser
  fill-of-seq-hook   completed path root/hook[1]/fill[0]                         parent seq-hook
  as-block           completed path root/tap[2]                                  parent seq-hook
fails: request ended failed
  seq-fails          failed    path root                                         parent (top level)
  as-failing         failed    path root/tap[0]                                  parent seq-fails
  runtime            failed    path                                              parent (top level)
recovers: request ended completed
  seq-recovers       completed path root                                         parent (top level)
  as-failing         completed path root/tap[0]                                  parent seq-recovers
  recovered          completed path root/tap[0]/rescue[0]                        parent as-failing
  after-recovery     completed path root/tap[1]                                  parent seq-recovers
two-fills: request ended completed
  seq-two-fills      completed path root                                         parent (top level)
  as-two-fills       completed path root/tap[0]                                  parent seq-two-fills
zero-fills: request ended completed
  seq-zero-fills     completed path root                                         parent (top level)
  as-zero-fills      completed path root/step[0]                                 parent seq-zero-fills
  reads-the-answer   completed path root/step[1]                                 parent seq-zero-fills
zero-fills: the next step got {"allow":true,"notes":[]}
two-fills: warns [{"requestId":"req_1797007742937_08ba7b3670e1e","point":"midway","fill":"fill-that-throws","raisedBy":"seq-two-fills","error":"Error: fill-that-throws threw"}]
PASS seq-hook-fill-under-sequencer · seq-hook
PASS no-node-for-the-point · a hook step has no trace node of its own
PASS raiser-fill-under-handler · raiser
FAIL as-block-nests · (no trace node)
FAIL same-fill-twice · 0 node(s) at []; want ["root/tap[2]/fill[fill-of-as-block][0]","root/tap[2]/fill[fill-of-as-block][1]"], both under as-block
FAIL failed-fill-shows · fill (no trace node); hook block failed
PASS failure-fails-the-block · hook block failed, request failed
FAIL recovered-fill-shows · fill (no trace node); hook block completed
PASS step-recovered · request completed; rescue handler ran; after-recovery completed
PASS zero-fills-returns-defaults · request completed; the next step got {"allow":true,"notes":[]}; want {"allow":true,"notes":[]}
PASS strict-schema-cannot-default · strict parses {}: false; defaulted parses {}: true
FAIL two-fills-failed-node-shows · failing fill (no trace node)
FAIL two-fills-next-runs-block-succeeds · next fill (no node); hook block completed; request completed
PASS two-fills-one-warn · 1 warn(s): [{"requestId":"req_1797007742937_08ba7b3670e1e","point":"midway","fill":"fill-that-throws","raisedBy":"seq-two-fills","error":"Error: fill-that-throws threw"}]
exit 1
```
