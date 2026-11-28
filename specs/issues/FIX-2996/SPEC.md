# FIX-2996 · Closure: one access setting on the place, and nothing a run leaves behind, proved on main

**Spec** · [Decisions](DECISIONS.md)

| Someone who… | Today | After |
|---|---|---|
| **signs off epic FIX-2440 at wrap** | Would read each child's goal verdict, each on its own commit | Reads one verdict per leg on one `main` commit, each control seen failing first, every child's goal re-run beside it |
| **runs coding agents on their own machine** | Is leg b's user | Gets proof, on real Claude Code, Codex and Cursor, that one place's level holds or there is no run, and that unset changes nothing |
| **gives an agent bash over a scope** | Is leg b's and leg c's user | Gets proof that the same level caps bash, and that a finished `run` request leaves no folder while a suspended one keeps its own |
| **has a disk full of worktrees** | Is leg c's user | Gets proof that removal stops the worktree's processes and takes its agent state |
| **owns a child issue** | Finds a gap between children after the wrap, if anyone does | Gets a bug under the epic, naming the leg, the control and the commit; the epic doesn't wrap until it is fixed |

The closure builds no feature. It is the epic's goal check, written while the children build and
run once they have all merged.

## The goal, and how we'll know it's met

**On one `main` commit after every child merges, no app, lab or harness value sets a vendor
sandbox option outside its mapping, one place's level holds on every harness and bash provider or
there is no run, and nothing a run or a removal should take is left behind.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's goal and its three legs ([FIX-2440](../../epics/FIX-2440/SPEC.md#the-goal-and-how-well-know-its-met)), plus a journey per team the legs don't walk, every child's goal re-run, and a sweep of the seams |
| **Smaller, and rejected** | "Every child's goal passes." FIX-2997's level and FIX-2251's processes only meet on one commit, through the host's commit and the removal order |
| **Bigger, and not this issue's** | Fixing what it finds: each finding is a bug under the epic ([decided](DECISIONS.md#decided-not-asked)) |
| **Not done if** | A leg ran on another commit · a control was never seen to FAIL · a leg passed on today's `main` · leg b read a run's report instead of the disk · a real harness leg was skipped for a missing sign-in and counted as a pass · a child's goal was not re-run · a finding is open |

```mermaid
flowchart LR
  M["one main commit · every child merged"] --> A["leg a · no vendor knob outside its mapping"]
  M --> B["leg b · four consumers, one place, every level"]
  M --> L["leg c · nothing left behind"]
  A -->|"rg finds only the mappings"| P["PASS · children re-run · seams swept"]
  B -->|"inside lands, outside refused, or no run"| P
  L -->|"no finished run folder, no process, no store"| P
  K["controls · today's main · place ignored · no stop"] -.->|"each must FAIL its leg first"| M
```

Every leg asserts on the disk, a port, a listener or the source tree. Each control must fail
before a PASS counts.

| How we verify | |
|---|---|
| **Goal check** | `goals/closure-one-access-setting/` · `GOAL_LEG=a\|b\|c`, all by default · leg b on real Claude Code, Codex and Cursor signed in on one host, plus just-bash and local bash · run by the closure worker on the commit after the last child merges · verdict in the closure PR |
| **Signal** | **a:** `rg 'sandboxMode\|sandboxOptions\|ContainmentSandbox'` over `apps`, `labs`, `packages/shift-manager` and the three vendor packages' `src` finds only each vendor's mapping from `access`. **b:** one place at `contained`, `read-only`, `full`, then unset; each consumer writes one file inside and one outside, through its file tool and its shell. `contained`: inside lands, outside refused, and a harness-manager task's branch gains the host's commit; a planted clean filter or a rewritten `.git` file runs no program at that commit. `read-only`: nothing changes. `full`: both land. Unset: each SDK receives today's options, and Codex refuses an outside write and an HTTPS request counted at a listener the check runs. Local bash under `contained`, and the stub without the level: no run. **c:** a `run` bash request that **finished** leaves no folder; a **suspended** request's folder survives until it resumes and then until it ends, and goes when it ends; a second tenant's live `run` folder survives a restart's sweep; removing a worktree that runs a host-owned server stops it first and leaves no Cursor or Claude Code state for its path |
| **Input** | A scratch repository with a shared clone, so the git dir is outside the place. A second file name, a deep path and a symlinked `/tmp` must pass too |
| **Anti-game** | Never a child's return value or the host's listing. Writes on disk, requests at the listener, processes by port and group, folders by path |
| **Control that must fail** | `GOAL_COMMIT` at today's `main` must FAIL leg a's *knob-outside-mapping*, leg b's *outside-refused* (Claude Code writes outside) and leg c's *finished-run-folder-gone*. `GOAL_CONTROL=place-ignored` must FAIL leg b's *outside-refused*. `GOAL_CONTROL=no-stop` must FAIL leg c's *stopped-before-removal* |

## What else runs on the same commit

1. **Every child's goal check**, re-run: `goals/workspace/one-access-setting/`,
   `host-owned-process/`, `removal-takes-agent-state/`, `prune-merged/`, `preview-in-flight/`,
   and FIX-1287's regression test. Each with its own control.
2. **One journey per team** the legs don't walk: Shift Manager's Codex coder takes a task to a
   settled pull request under `contained` (FIX-2504's failure, gone); Kitchen Sink's Codex mode
   still commits under `full`; FIX-2905's preview built while a host-owned server runs in another
   worktree.
3. **A gap sweep**: each coordination seam in the [epic's decisions](../../epics/FIX-2440/DECISIONS.md#coordination-seams)
   exercised from both sides; the harness runs reference followed as written; no doc says
   `contained` keeps secrets from a run (ER-8); every *not done if* state checked absent.

## What changes

```mermaid
flowchart LR
  G["goals/closure-one-access-setting/"] --> R["run.mts · GOAL_LEG · GOAL_CONTROL · GOAL_COMMIT"]
  R --> L["legs a, b, c"]
  R --> C["rerun.mts · the children's goals"]
  R --> W["sweep.mts · seams, docs, not-done-if"]
```

All under `goals/`. No package, app or lab file changes.

**Docs:** no documentation impact; the closure is a goal check. The sweep checks each child's
changeset carries its part of the epic's docs line.

## What stays as it is

- Every child's own goal check, which the closure re-runs and doesn't replace.
- The apps and labs, which the closure drives and doesn't change.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The epic's goal check and its legs | **Builds on.** Each leg is written down here; leg c gains the suspended-request check FIX-1287's build settled (#5901) |
| `goals/lib/` (drivers, controls, fixtures) | **Builds on.** Controls are load-time patches, never written to the checkout |
| The closure shape of [FIX-2949](../FIX-2949/SPEC.md) | **Builds on**: legs, re-runs, sweep, findings as bugs |

| Adds | Existing piece considered | How composed |
|---|---|---|
| The closure goal | The children's goals | Re-runs them; adds only what crosses children |

| The debt | |
|---|---|
| **Removes** | Nothing |
| **Adds** | One goal check, kept so it runs after the wrap |
| **Leaves** | Real-harness legs need signed-in harnesses, so CI runs leg a and leg c only |

**Net: flat.**

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the epic's three legs on one
commit, every child re-run, the seams swept. If wrong: the epic wraps with a gap between two children.

**[The debt](#whats-already-here-and-the-debt), flat.** If wrong: a goal nobody runs again.

No decisions to sign: the calls are engineering ones, in [DECISIONS.md](DECISIONS.md).

**Open: none.**

Improvement · `goals/` · medium · epic FIX-2440 · closure
