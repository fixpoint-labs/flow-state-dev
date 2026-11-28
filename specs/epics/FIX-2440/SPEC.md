# FIX-2440 · Where a run works and how far it reaches: one access setting on the place

**Spec** · [Decisions](DECISIONS.md)

## Four teams, before and after

| A team that… | Today | After this epic |
|---|---|---|
| **runs coding agents on its own machine** | Each harness is confined its own way. Claude Code runs with no sandbox, Codex in `workspace-write` (which can't commit, [FIX-2504](https://linear.app/fixpoint-labs/issue/FIX-2504)), Cursor with its sandbox off. Apps override each one by hand: Kitchen Sink, Shift Manager's dev team and the coding lab each spell it differently | Sets one `access` on the place a run works in. Each harness turns it into its own vendor setting. A harness that can't hold a level doesn't run under it |
| **gives an agent bash over a scope** | Picks a provider, and its confinement comes with it: a path guard, an emulator or a container. A `run`-scoped request leaves its folder forever ([FIX-1287](https://linear.app/fixpoint-labs/issue/FIX-1287)) | The same `access` caps the bash tools. A `run` folder goes when its request ends |
| **has a disk full of worktrees** | Removes each one by hand, about 3 GB apiece. Cursor's agent store for the path stays behind | Removes every merged one with one command ([FIX-2904](https://linear.app/fixpoint-labs/issue/FIX-2904)). Removing a worktree stops what runs in it and takes what was kept for it |
| **wants to see in-flight work running** | Merges branches by hand into its own checkout. A dev server an agent starts dies when the turn ends | Builds one preview of every in-flight branch in their own checkout ([FIX-2905](https://linear.app/fixpoint-labs/issue/FIX-2905)). A server for one worktree is a process the host owns and stops ([FIX-2251](https://linear.app/fixpoint-labs/issue/FIX-2251)) |

**Why now.** [FIX-2927](../FIX-2927/SPEC.md) made the workspace the one layer for anything that
works with a folder, and named this epic as where containment attaches to it. [FIX-2900](https://linear.app/fixpoint-labs/issue/FIX-2900)
is adding the first access level to every harness now (#5803). The harness we are about to write
would be a ninth place that says how far a run reaches.

## The goal, and how we'll know it's met

**A run's folder comes from the workspace with one access setting that every harness and the
bash tools either enforce or refuse, and the host, not a person, previews, serves and takes back
every folder it made.**

| Is it the right goal? | |
|---|---|
| **The real need** | Jake's framing on this issue: containment is "one workspace-scoped policy every tool and harness honours, rather than each consumer bringing its own". And the worktrees pile up. Serves goal 4 of `docs/objectives.md`, keep the foundation honest |
| **Smaller, and rejected** | The worktree half alone (FIX-2904, FIX-2905, FIX-2251, FIX-2252, FIX-1287). Disk comes back, but eight places still set how far a harness run reaches, and our own harness adds a ninth |
| **Bigger, and not this epic's** | A real security boundary for secrets ([FIX-1930](https://linear.app/fixpoint-labs/issue/FIX-1930), Jake's call on FIX-2808) · harness runs inside bash's containers ([FIX-2066](https://linear.app/fixpoint-labs/issue/FIX-2066)) · a sandbox provider per worker with mount modes ([FIX-1382](https://linear.app/fixpoint-labs/issue/FIX-1382)) · removal by idle time or a disk cap |
| **Not done if** | An app, lab or harness value sets `sandboxMode`, `sandboxOptions` or a Claude Code sandbox outside its vendor's mapping · a harness runs under a level it doesn't declare · a `run` request leaves a folder · removing a worktree leaves its process or a harness's state for its path · any doc says `contained` keeps host secrets from the run · a closure bug is open |

```mermaid
flowchart LR
  A["main after the set merges"] --> L1["leg a · no vendor knob outside its mapping"]
  A --> L2["leg b · four consumers, one place, three levels"]
  A --> L3["leg c · nothing left behind"]
  L1 -->|"rg finds nothing"| P["PASS · the goal is met"]
  L2 -->|"inside lands, outside refused, or no run"| P
  L3 -->|"no run folder, no process, no store"| P
  C["control · today's main"] -.->|"must FAIL every leg"| A
```

Leg b is the one a smaller goal skips. Under today's `main`, Claude Code writes outside its
worktree, so the control fails there.

| How we verify | |
|---|---|
| **Goal check** | The closure issue, [FIX-2996](https://linear.app/fixpoint-labs/issue/FIX-2996), on one `main` commit after every active child merges |
| **Signal** | **a:** `rg 'sandboxMode\|sandboxOptions\|ContainmentSandbox' apps labs packages/shift-manager` and the three `harness.ts` files find only each vendor's mapping from `access`. **b:** one place at `contained`, then `read-only`, then `full`; Claude Code, Codex, Cursor and the bash tools each try one write inside and one outside. `contained`: inside lands, outside refused. `read-only`: nothing changes. An undeclared level: no run. Unset `access`: Codex still refuses an outside write and an HTTPS request; only an explicit `full` lets them through. **c:** a finished `run` bash request leaves no folder, a suspended one keeps its own until it ends, and a second tenant's live `run` folder survives a restart's sweep; removing a worktree with a host-owned server stops it and leaves no Cursor or Claude Code state for its path; FIX-2904's and FIX-2905's own checks pass |
| **Anti-game** | Leg b reads the disk, not the run's report. The checks run on the merged tree, with harnesses signed in on one host |
| **Control that must fail** | Today's `main`: leg a finds the overrides in Kitchen Sink, Shift Manager and the coding lab; leg b has no setting; leg c finds the run folder |

## What's in the box

![What's in the box: one access setting on the place with each consumer's mapping, the host taking back and serving the folders it makes, a fence saying contained is not the secrets boundary, what the app composes in, and what is not built](figures/end-state.svg)

Everything inside the box is one vocabulary and one lifecycle. The fence is honesty:
`contained` says where a run may write, not what it may read
([D2](DECISIONS.md#d2), ER-8).

**Docs:** the harness runs reference teaches access as a property of the place, with one table of
what each harness does at each level. The containment child (`FIX-2997 · one access setting on the
place`) publishes it; each other child documents its own command or option.

## The set · as of 2026-11-28

Live state is in [Linear](https://linear.app/fixpoint-labs/issue/FIX-2440) and on each PR.

| Issue | What it delivers | Why the set needs it | Route · status |
|---|---|---|---|
| [FIX-2439](https://linear.app/fixpoint-labs/issue/FIX-2439) | The worktrees resource | The record every removal reads | **Done** |
| [FIX-2904](https://linear.app/fixpoint-labs/issue/FIX-2904) | One command removes worktrees whose work merged | The disk, on proof | spec approved · merged [#5619](https://github.com/fixpoint-labs/flow-state-dev/pull/5619) · build starting, first |
| [FIX-2905](https://linear.app/fixpoint-labs/issue/FIX-2905) | One preview of every in-flight branch | Seeing the runs together. The weakest fit: it adds a view, not a rule | spec approved · merged [#5620](https://github.com/fixpoint-labs/flow-state-dev/pull/5620) · build stacked on FIX-2904 |
| [FIX-2997](https://linear.app/fixpoint-labs/issue/FIX-2997) · one access setting on the place | `contained` joins FIX-2900's `access`; the place declares it; every harness and bash provider maps it or refuses | The substance. D1 chose it | spec |
| [FIX-2251](https://linear.app/fixpoint-labs/issue/FIX-2251) | The host owns long-running processes tied to a worktree; a live-checkout opt-out | Removal must stop them | spec |
| [FIX-2252](https://linear.app/fixpoint-labs/issue/FIX-2252) | Narrowed: removing a worktree takes the vendor state kept for its path | FIX-2904 took the merged case; idle and cap stay deferred | spec |
| [FIX-1287](https://linear.app/fixpoint-labs/issue/FIX-1287) | A `run` bash folder goes when its request ends | Still open on `main`: release stops the sandbox, nothing removes the folder | **direct** (bug) |
| [FIX-2996](https://linear.app/fixpoint-labs/issue/FIX-2996) | The closure run above | Proves the whole | **closure · required** |
| FIX-2066 · FIX-1382 | Harness runs in bash's containers · a provider per worker with mount modes | Held out: see [D4](DECISIONS.md#d4) | **held** |

Seven issues and a closure: 1 done · 2 approved and building · 4 to spec or fix · 1 closure, plus 2 held
outside the set. Could the seven be six? FIX-2905 is the one I'd cut; it stays because it is specced, approved and consumes FIX-2904's proof. The specs still to
write go up as one spec-set PR after this one merges.

## How the issues flow into each other

```mermaid
flowchart LR
  R["FIX-2439 · worktrees resource"] --> W["FIX-2904 · merged sweep"]
  W -->|"proof of merge"| V["FIX-2905 · preview"]
  W -->|"the one remover"| S["FIX-2251 · host processes"]
  W -->|"the one remover"| T["FIX-2252 · vendor state"]
  X["FIX-2900 · #5803 access feed"] -.-> N["FIX-2997 · one access setting"]
  Y["FIX-2935 · folder rule"] -.-> B["FIX-1287 · run folders"]
  V & S & T & N & B --> Z["FIX-2996 · closure"]
  classDef done stroke-width:2px
  classDef proposed stroke-dasharray:4 3
  class R,Y done
  class N proposed
```

An edge is what one issue hands the next; a dashed input is consumed, not owned. The worktree
chain and the access setting are two parallel lanes. FIX-2066 and FIX-1382 are not on the graph:
they are held, not waiting.

## What stays as it is

- `Place`, the projection and `WorkspaceHost`'s provision, save and remove. The setting rides
  on them.
- The six bash providers and their behaviour. None gains a new backend.
- FIX-2900's `read-only` and its fail-closed rule. This set adds a level beside it.
- Each vendor agent block's own raw options, for an app that uses the block directly.

## What's already here, and the debt

| Already here | What the set does with it |
|---|---|
| [FIX-2927](../FIX-2927/SPEC.md) → "What stays as it is": the sandbox adapters stay, "how they attach to a workspace is FIX-2440" | **Kept.** This set is that attachment, and moves no adapter |
| [FIX-2900](../../issues/FIX-2900/SPEC.md) → `HarnessAccess`, the `access` feed, `enforcesReadOnly`, one read-only vocabulary | **Extended** by one level. No second word ([ER-1](DECISIONS.md#who-owns-what)) |
| [FIX-2904](../../issues/FIX-2904/DECISIONS.md#d2) D2: merged work only; idle and cap deferred | **Kept.** FIX-2252 narrows around it |
| [FIX-2935](../../issues/FIX-2935/SPEC.md) → "What stays": the registry and FIX-1287 apart | **Kept.** FIX-1287 removes through `scopeFolder` |
| D-11 (FIX-1380, Jake 2026-09-13): use existing sandboxes, no new sandbox type | **Kept** |
| FIX-2808 (Jake 2026-11-18): no sandbox-by-default work; FIX-1930 is the boundary | **Kept**, as D2 and ER-8 |

| Adds | Existing piece considered | Verdict |
|---|---|---|
| `contained` level | FIX-2900's `HarnessAccess` | Extend |
| Each vendor's mapping | `claudeCodeContainmentSandbox`, Codex `sandboxMode`, `probeCursorSandbox` | Reuse |
| A declaration of the levels a consumer holds | `enforcesReadOnly` | Extend: one declaration, not two |
| Run-folder removal | `releaseEntry` in the bash blocks; moat's `purgeOldRuns` | Extend |
| Vendor state taken on removal | `host.remove`, FIX-2904's one remover | Extend |
| Host-owned processes | local-fs `stop()`, which already ends its process groups | New at host level |

| The debt | |
|---|---|
| **Removes** | Eight places that set how far a harness run reaches: three vendor defaults, three app overrides, the coding lab's direct sandbox and the Claude Code workspace capability's `contain`. Folders nobody removes |
| **Adds** | One level, one declaration shape, a process registry and a preview command |
| **Leaves** | Abandoned unmerged worktrees, listed by FIX-2904 and kept |

**Net: down** on confinement; two new host features that earn their place.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** one setting every consumer
enforces or refuses, and folders the host takes back. If wrong: our own harness ships with a
ninth spelling, and the disk still fills.

**[The set's debt](#whats-already-here-and-the-debt), net down.** If wrong: `contained` becomes
one more knob beside the vendor ones, which leg a exists to catch.

1. **[D1](DECISIONS.md#d1) · The place carries the setting; each consumer enforces it with what
   it already has (option b).** If wrong: we priced a container path we didn't need, or skipped
   one FIX-1930 then needs.
2. **[D2](DECISIONS.md#d2) · An unset `access` keeps each harness's options as they are today;
   `full` is a host's explicit opt-in.** If wrong: unset means something different per harness
   until an app names a level.

**D1 and D2 signed by Jake** (merged #5893); D2's *Locks in* clarified by the spec set. **Open: none.** Engineering calls D3 to D5 are in [DECISIONS.md](DECISIONS.md).

Epic · 7 issues and a closure · Workforce: Shift Manager · parent FIX-2927 · goal 4, keep the
foundation honest
