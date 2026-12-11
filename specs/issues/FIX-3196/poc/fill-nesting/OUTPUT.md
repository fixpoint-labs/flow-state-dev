# fill-nesting · run output

Recorded 2026-12-11 on `spec/FIX-3196`, a real `createFlowState` host on SQLite. Only the summary lines are kept; the runtime's own log lines are dropped. Request ids differ per run.

Run: `pnpm tsx --tsconfig tsconfig.base.json specs/issues/FIX-3196/poc/fill-nesting/check.mts`

## Red first: the stand-in with a hard-coded `[0]`

Before the per-name count, the stand-in built `fill[<name>][0]` for both calls. The two calls fell onto one trace node, and `same-fill-twice` failed. This is why the count is new code that `hook()` must own.

```
request req_1797001731635_146fdda1b42ed ended completed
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

## Default mode

```
request req_1797001767149_afc76007d2c9c ended completed
  seq-hook           path root                                         parent (top level)
  raiser             path root/step[0]                                 parent seq-hook
  fill-of-raiser     path root/step[0]/hook[midway][0]/fill[0]         parent raiser
  fill-of-seq-hook   path root/hook[1]/fill[0]                         parent seq-hook
  as-block           path root/tap[2]                                  parent seq-hook
  fill-of-as-block   path root/tap[2]/fill[fill-of-as-block][0]        parent as-block
  fill-of-as-block   path root/tap[2]/fill[fill-of-as-block][1]        parent as-block
PASS seq-hook-fill-under-sequencer · seq-hook
PASS no-node-for-the-point · a hook step has no trace node of its own
PASS raiser-fill-under-handler · raiser
PASS as-block-nests · as-block
PASS same-fill-twice · 2 node(s) at ["root/tap[2]/fill[fill-of-as-block][0]","root/tap[2]/fill[fill-of-as-block][1]"]; want ["root/tap[2]/fill[fill-of-as-block][0]","root/tap[2]/fill[fill-of-as-block][1]"], both under as-block
exit 0
```

## Control: `POC_CONTROL=raw`

The stand-in calls the fill's body directly, around the child runner. The fill runs, but it has no trace node. `as-block-nests` and `same-fill-twice` fail, and nothing else does.

```
request req_1797001768830_2dabace53c4ff ended completed
  seq-hook           path root                                         parent (top level)
  raiser             path root/step[0]                                 parent seq-hook
  fill-of-raiser     path root/step[0]/hook[midway][0]/fill[0]         parent raiser
  fill-of-seq-hook   path root/hook[1]/fill[0]                         parent seq-hook
  as-block           path root/tap[2]                                  parent seq-hook
PASS seq-hook-fill-under-sequencer · seq-hook
PASS no-node-for-the-point · a hook step has no trace node of its own
PASS raiser-fill-under-handler · raiser
FAIL as-block-nests · (no trace node)
FAIL same-fill-twice · 0 node(s) at []; want ["root/tap[2]/fill[fill-of-as-block][0]","root/tap[2]/fill[fill-of-as-block][1]"], both under as-block
exit 1
```
