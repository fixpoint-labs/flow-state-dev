# FIX-2440 · Decisions

[Spec](SPEC.md) · **Decisions**

The calls that sit above any single issue. D1 and D2 are Jake's; D3 to D5 are engineering calls,
made and recorded so no child reopens them.

## The tree

```mermaid
flowchart TD
  E["FIX-2440"] --> D1["D1 · the place carries the setting · option b"]
  D1 -.->|"rejected"| X1["a · two mechanisms, shared sweeper only"]
  D1 -.->|"rejected"| X2["c · Place and Sandbox merge"]
  E --> D2["D2 · unset keeps each harness's options · full only from the place"]
  D2 -.->|"rejected"| X3["contained by default"]
  D2 -.->|"rejected"| X4["full everywhere"]
  E --> D3["D3 · each folder kind removed by its own lifecycle"]
  E --> D4["D4 · container runs and per-worker providers held"]
  E --> D5["D5 · FIX-2252 narrowed to vendor state"]
```

<a name="d1"></a>
## D1 · How far a run reaches: one setting on the place each consumer enforces (b), or keep two mechanisms (a), or merge place and sandbox (c)?

**Plain terms.** Today eight places decide how far a coding agent may reach: three vendor
defaults that disagree, three app overrides, a lab and a Claude Code option. The bash tools
decide it a fourth way, by which provider an app picks. Read-only, from FIX-2900, is about to
arrive as one setting every harness honours. The question is whether "write only inside your
folder" joins that same setting.

| | |
|---|---|
| **Instead of** | **(a)** Two mechanisms, sharing only the worktrees record and the sweeper. **(c)** One type that is both where files live and where commands run |
| **Because** | (b) is one value with three levels (`read-only`, `contained`, `full`), set on the place, that each harness and bash provider turns into a setting it already has. Every mapping exists today: Claude Code's `claudeCodeContainmentSandbox`, Codex's `sandboxMode`, Cursor's `sandboxOptions` with `probeCursorSandbox`, and the bash providers. The bash tools are already the place's execution side: `createSandboxPlace` wraps a `Sandbox` as a `Place`, and FIX-2935 moved their folders onto the workspace. (a) leaves the eight places and lets our own harness pick a ninth. (c) breaks a deliberate line: `Place` is "deliberately not a `Sandbox`" (`workspace/src/types.ts`), so a memory place and the projection never run a command |
| **Locks in** | FIX-2900's `access` gains `contained`, and its fail-closed rule covers it. Apps set `access`, not vendor options. Running a harness inside a bash container stays a later question (D4) |

**Jake chose (b) on 2026-11-28, and merged it with #5893; [FIX-2997](https://linear.app/fixpoint-labs/issue/FIX-2997) builds it.** My recommendation was (b). It is your framing on this issue, built from pieces we already ship.
It adds one value and one table of mappings, and it stops the next harness from inventing its own.

**What would change my mind:** if FIX-1930 picks a container per run as the secrets boundary.
Then the container is where commands run, and (c) is worth pricing again at that point.

**What being wrong costs: moderate, and reversible.** If (a) was right, we carried one extra
level nobody sets. If (c) was right, (b) does not block it: the container becomes one more
execution side of a place.

![D1: one setting on the place (b), chosen, beside two mechanisms (a) and a place-and-sandbox merge (c). Decides it: how many places say how far a run reaches. Price: one level and a mapping per consumer. Flips if FIX-1930 picks a container per run](figures/d1-one-setting.svg)

It comes down to how many places say how far a run reaches. Only (b) and (c) get to one, and
(c) pays for it by making every place run commands.

<a name="d2"></a>
## D2 · The default: what a run gets when nobody sets `access`

**Plain terms.** One setting needs a default for when nobody sets it. Today Claude Code and
Cursor run with no sandbox, and Codex runs in `workspace-write`: it can edit its folder, can't
write outside it, has no network, and can't commit (FIX-2504). Kitchen Sink opts Codex into
`danger-full-access` on purpose to get commits working.

| | |
|---|---|
| **Instead of** | `full` everywhere · `contained` everywhere |
| **Because** | You decided on FIX-2808 that there is no sandbox-by-default work and FIX-1930 is the real boundary. That rules out adding a sandbox by default. It does not mean removing the one Codex already has. `full` everywhere would turn Codex into `danger-full-access` on every host that never asked for it (the package default, the Teammates and Claude Code-style labs), so text a run reads could make it write outside its folder and send a host file over HTTPS. The security review on this PR found that, and it holds on `main` |
| **Locks in** | Unset `access` keeps each harness's options byte for byte. Widening is a host's explicit choice on the place: `full` gives Codex `danger-full-access`, the opt-in Kitchen Sink already makes. A harness value or a turn can only narrow the place, so FIX-2900's per-turn `full` answer means "narrow nothing" and never widens ([FIX-2997 D2](../../issues/FIX-2997/DECISIONS.md#d2), amended by the spec set). `contained` gives every harness a sandbox or no run |

**Approved by Jake by merging #5893 (2026-11-28): unchanged per harness.** No host loses a sandbox it has today, and none
gains one. A contained Codex that has to commit uses the host-commit seam below, not a wider
default.

**What would change my mind:** a hosted deployment running harness mode before FIX-1930 lands.
Then `contained` becomes the safer default, and Codex's commit problem has to be solved first.

**What being wrong costs: low.** It's a default an app overrides in one line. The cost is that
unset means a different thing per harness until an app names a level, which is the price of not
widening anyone.

**An open PR goes the other way.** [#5796](https://github.com/fixpoint-labs/flow-state-dev/pull/5796)
turns Cursor's sandbox on by default. That is adding a sandbox by default, against FIX-2808. My
recommendation is to close it unmerged and let Cursor get its sandbox at `contained` through the
mapping (ER-4). If you want Cursor sandboxed by default now, D2 names Cursor as the exception.

![D2: unchanged per harness, chosen, beside contained everywhere and full everywhere. Decides it: whether a default widens anyone. Price: nothing changes, and Codex commits through the host. Flips if hosted harness mode ships before FIX-1930](figures/d2-default.svg)

It comes down to not widening anyone: `full` by default would take away the one sandbox we have.

## Decided, not asked

<a name="d3"></a>
### D3 · Each folder kind is removed by its own lifecycle; bash folders are not worktree rows

The issue asked whether bash folders should become rows in the worktrees record, so that one
sweeper removes everything. No: a bash folder has no branch, no pull request and no merge to
prove, and `session`, `user` and `org` folders are kept on purpose. A `run` folder goes when its
request ends, plus a sweep at start of `run` folders whose full scope key (tenant, request id,
incarnation, built as `scopeFolder` builds it) belongs to a dead request (FIX-1287). The sweep
never lists `.fsdev/workspaces/run/` and deletes what this process doesn't know: every tenant
shares that parent. A worktree goes through
`host.remove` (FIX-2904). What they share is where the folder lives (`scopeFolder`, FIX-2935).

<a name="d4"></a>
### D4 · Harness runs inside bash's containers, and a provider per worker, are held

FIX-2066 (a coding run inside an existing container adapter) needs the harness runtime inside
the container, which is the same move FIX-1930 makes for secrets. FIX-1382 (a provider per
worker, mounts read-only or writable) is a workforce feature that consumes this set's vocabulary.
Both are **held**: a deferral, not a dependency, so neither is drawn on the graph or wired to the
closure. Recommended Linear moves, for Jake: FIX-2066 under FIX-2689 beside FIX-1930; FIX-1382
back to the workforce access work it came from. Either rejoins this set only by amendment.

<a name="d5"></a>
### D5 · FIX-2252 is narrowed to the vendor state a removed worktree leaves

FIX-2904 took the merged case and deferred idle time and disk caps with a named trigger
([FIX-2904 D2](../../issues/FIX-2904/DECISIONS.md#d2)). What is left in FIX-2252 that nobody
owns is the agent state a harness keeps per worktree path and never reads again: Cursor's agent
store, and Claude Code's project folder (added by the spec set, found by FIX-2252; Codex keeps none
per path). FIX-2252 removes each through a hook its vendor package gives `host.remove`, so the
workspace never imports a vendor.

### Process notes

- **Spec-set mode.** FIX-2904 and FIX-2905 are approved (their specs merged) and building, outside the spec set. The containment issue, FIX-2251,
  FIX-2252 and the closure plan go up as one spec-set PR after this merges. FIX-1287 is a bug and
  goes direct.
- **Naming.** The level is `contained`, beside FIX-2900's `full` and `read-only`. The declaration
  of what a consumer holds stays one value; whether `enforcesReadOnly` becomes a list is the
  containment issue's call, and it never becomes two booleans.

## Who owns what

![Who owns what: eight rules by seven issues and every child, each rule with exactly one owner, and the closure checking five of them](figures/ownership.svg)

Each rule has one owner. A *uses* cell is a place a child must not decide again.

| # | Rule every child obeys | Owner | Checked at |
|---|---|---|---|
| ER-1 | One access vocabulary: FIX-2900's `access` with `read-only`, `contained` and `full`. No second policy, mark or option | FIX-2997 · FIX-2900 defined the base | Every spec review |
| ER-2 | The place sets the ceiling. A run's feed may narrow it, never widen it | FIX-2997 | Containment spec review |
| ER-3 | A consumer that does not declare a level gets no run under it | FIX-2997 (extends FIX-2900 D1) | The closure, leg b |
| ER-4 | Vendor sandbox options are set only in each vendor's mapping from `access`. Apps, labs and harness values set `access` | FIX-2997 | The closure, leg a |
| ER-5 | A worktree is removed only through `host.remove` and the worktrees record. The workspace imports no vendor package | FIX-2904 | FIX-2251's and FIX-2252's specs |
| ER-6 | Removing a worktree stops the host-owned processes in it first | FIX-2251 | The closure, leg c |
| ER-7 | A `run` folder goes when its request ends; a request never removes a reused scope's folder, and the start-up sweep removes only a dead request's own scope key, never another tenant's folder | FIX-1287 | The closure, leg c |
| ER-8 | No default widens a harness: unset `access` keeps today's options, and `full` is named by the host. `contained` confines writes and commands. No doc or option says it keeps host secrets from the run; that is FIX-1930 | Every child | The closure and docs review |

## Coordination seams

| Seam | Between | Rule |
|---|---|---|
| The access type and the declaration | FIX-2900 (#5803) and FIX-2997 | FIX-2997 starts after #5803 merges and extends it. It does not reshape it while it is open |
| Commits under `contained` | FIX-2997 and [FIX-2504](https://linear.app/fixpoint-labs/issue/FIX-2504) (FIX-2369) | No contained run can commit: the git dir is outside the place on every host, for Claude Code as for Codex. Settled by [FIX-2997 D1](../../issues/FIX-2997/DECISIONS.md#d1): the host commits, and Codex declares `contained` |
| The core harness type | FIX-2997 and [FIX-2929](https://linear.app/fixpoint-labs/issue/FIX-2929) (FIX-2927) | FIX-2929 puts FIX-2900's vocabulary on the core type; FIX-2997 extends that type, never a copy |
| `host.remove` | FIX-2904, FIX-2251, FIX-2252 | FIX-2904 lands the remover. Order: FIX-2251's stop of the worktree's processes, git's removal, then FIX-2252's vendor hooks |
| The preview and host processes | FIX-2905 and FIX-2251 | FIX-2905's preview lives in the primary checkout, served by the app already running ([FIX-2905 D1, D3](../../issues/FIX-2905/DECISIONS.md)); FIX-2251 serves no preview. A live-checkout session and the preview never hold the primary at once |
| Where a worktree branches from | FIX-2905 and every child that cuts a worktree | Every worktree branches from `main`, never from the preview branch; FIX-2905's build leaves out and names a branch holding preview-only commits. The access setting does not touch this |

## What the end-state POC showed

Skipped. Each piece already exists; the closure's leg b is the end state, run on real harnesses.

## Analysis

**2026-11-28 · run inline, not by a separate analyst** (this session had no sub-agent tool).
Reuse: every Adds row names its existing piece; one genuinely new item, host-owned processes,
which local-fs `stop()` already does per sandbox. Other division: the worktree half as its own
epic, rejected because it leaves the goal's substance unowned. Major concern: Codex under
`contained` may not be holdable at all (FIX-2504); recorded as a seam, not hidden.

**Facts checked on `main` c731d70e**, against the Architect's comment of 2026-11-25:
Claude Code's kit is now the harness value, `claude-code/src/sdk/harness.ts`, still with no
sandbox; Codex's default is `codex/src/harness.ts:36`; Cursor's is `cursor/src/harness.ts:34`;
the worktree feed is `HarnessFeeds.worktree` in core; local-fs `stop()` now ends every process
group it started, not only on timeout. FIX-1287 is still open: `releaseEntry` stops the sandbox
and removes nothing.

## Amended by the spec set (Nov 28)

Each edit is listed at the top of the spec-set PR.

- D2 *Locks in*: `full` comes only from the place; a turn only narrows. Found by FIX-2997.
- Coordination seams: commits under `contained` settled by FIX-2997 D1; the preview's server row
  corrected to FIX-2905 D1 and D3, found by FIX-2251; the removal order written down.
- D5: Claude Code's per-path folder joins Cursor's store. Found by FIX-2252.
- Stale surfaces: the tree's D2 node, the open-decision lines, and the two figures.

## How it got here

- **Filed (Nov 1)** with options a, b and c and no pick.
- **Moved under FIX-2927 (Nov 24)**: containment attaches to the workspace.
- **Drafted (Nov 28)**: option b recommended; FIX-2252 narrowed; FIX-2066 and FIX-1382 held.

- **Approved (Nov 28)**: Jake merged #5893, signing D1 and D2.
- **Spec set (Nov 28)**: the amendments above.

**Open: none.**
