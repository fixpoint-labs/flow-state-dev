# FIX-3177 · App kit: `.fsdev/` is replaced by `.flow-state/`, harness-manager's run files included

**Spec** · [Decisions](DECISIONS.md)

## Four people, before and after

| Someone who… | Today | After |
|---|---|---|
| **lets a coding run work in their repository** | Must add `**/.fsdev/` to its `.gitignore`, or the run is refused | Adds nothing: the host writes one line into the repository's `info/exclude` before the first run |
| **runs `fsdev dev` or an app in a repository** | Finds its store, blobs and bash workspaces under `.fsdev/` | Finds them under `.flow-state/data/<app>/`, one folder per app |
| **has a `.fsdev/` folder left from before** | n/a | Is refused at start, by name, with the folder to delete. Nothing is migrated (BP-034) |
| **runs a coding run that deletes `data/.gitignore`, or rewrites `info/exclude`, and commits everything** | n/a | The branch is refused at settlement: no coding run's branch may change `.flow-state/`, whatever the ignore state (epic D6, amended) |

## The goal, and how we'll know it's met

**Nothing writes `.fsdev/` any more, and a coding run in a repository that ignores nothing still
keeps its question and reply files out of every commit.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic brief: "`.fsdev/` is replaced, not kept beside `.flow-state/`", and the team that "adds nothing" to its `.gitignore` ([epic people table](../../epics/FIX-3165/SPEC.md#five-teams-before-and-after)) |
| **Smaller, and rejected** | "Rename the folder constant." Leaves the run files guarded by a `.gitignore` the run can delete, which round 2's security review found |
| **Bigger, and not this issue's** | Moving the goals into `goals/` layouts and this repository's own `.flow-state/` (FIX-3170); Teammates' `.teammates/` (FIX-3169) |
| **Not done if** | A grep for `.fsdev` is empty while a writer builds the name from parts · the run files pass only because the test repository already ignores `.flow-state/` · a `.fsdev/` folder is read once "for compatibility" |

```mermaid
flowchart LR
  R["a bare repository · no .gitignore"] --> H["a real harness-manager run · asks a question"]
  H --> Q["the host reads the question"]
  H --> D["the run deletes data/.gitignore · git add -A"]
  D -->|"git status --porcelain empty"| P["PASS"]
  Q --> P
  G["repository check · no writer of .fsdev"] --> P
  X["the run rewrites info/exclude with a negation · commits an ask file"] -->|"settlement refuses the branch"| P
  C["control · rule written to data/.gitignore only"] -.->|"must FAIL · files staged"| D
```

The check reads git and the disk after the run, not the provisioner's return.

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/run-files-stay-out-of-git/` · scripted harness · run by the implementer at completion · verdict in the implementation PR. It is the closure's leg c in small |
| **Signal** | The question is read; after the run deletes `data/.gitignore` and runs `git add -A`, `git status --porcelain` is empty. `git grep -nE '\.fsdev'` over `packages/` non-test source finds only the refusal's own name. A root holding `.fsdev/` fails to start, naming it. A run that rewrites `info/exclude` with a negation (`!/.flow-state/data/harness-manager/`) and commits an ask file is refused at settlement, on a worktree checkout and on a clone |
| **Input** | A fresh repository with no ignore file. A clone checkout (not a worktree) must pass too, with the rule in its own `.git/info/exclude` |
| **Anti-game** | Don't assert on `ignoredProblem`'s return; assert on `git status` |
| **Control that must fail** | `GOAL_CONTROL=gitignore-guard` (the rule only in `data/.gitignore`) must FAIL on "`git status --porcelain` is empty" |

## What changes

```mermaid
flowchart LR
  subgraph today["Today"]
    A["root/.fsdev/data · blobs · workspaces · skills"]
    B["checkout/.fsdev/ask · replies"]
    G["target repo .gitignore · **/.fsdev/"]
  end
  subgraph after["After"]
    A2["root/.flow-state/data/APP/ · store, blobs, workspaces, skills"]
    B2["checkout/.flow-state/data/harness-manager/ · ask, replies"]
    G2["common git dir info/exclude · written by the host"]
  end
  A --> A2
  B --> B2
  G --> G2
```

Every path moves under `data/`, and the ignore rule moves from the operator's file to one the host writes.

**Where an app's data lands, as a host writes it:**

```diff
- createFlowState({ ... })                                  // root/.fsdev/blobs, cwd-relative
+ createFlowState({ ..., dataRoot: dataDir(workingRoot, "teammates") })
+ // root/.flow-state/data/teammates/{blobs,workspaces,skills,data.db}
```

**Docs:** no page of its own. The epic's story (FIX-3176) names `data/<app>/`; this issue's
changeset says `.fsdev/` is gone and is refused by name, and that no `.gitignore` line is needed.

## What stays as it is

- Every per-principal segment: `scopeFolder` and `checkoutPathFor` build the same paths under the new root (epic ER-9).
- `ignoredProblem`'s two halves, unchanged, on `ask/` and on `replies/` (epic D6).
- The goals' layout and this repository's own folder (FIX-3170); this issue changes only their `.fsdev` spellings.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| 25 non-test files under `packages/` that spell `.fsdev` (`git grep` on `main` at 3f16e9d; the epic counted 22 at d3c23f73) | **Replaced**, each through `dataDir` or the names module |
| `workspacesRoot`/`scopeFolder` (`workspace/src/segments.ts`), `checkoutPathFor` (`harness-manager/src/workspace.ts`) | **Kept**, rooted at the data root (ER-9) |
| `ASK_MARKER_DIR`, `ASK_MARKER_IGNORE_RULE`, `ASK_MARKER_IGNORED`, `isAskMarkerPath` (`harness-manager/src/ask.ts`), `REPLY_DIR` (`replies.ts`) | **Moved** to `data/harness-manager/`; the rule becomes the `info/exclude` line; `isAskMarkerPath` keeps its shape, and replies get the same tracked-file refusal |
| `IgnoredDirectory`, `ignoredProblem` (`workspace/src/worktree.ts`), `checkRepository` (`local-host.ts`) | **Reused** unchanged; `checkRepository` counts the rule the host will write |
| `checkoutGitDirs` (`workspace/src/checkout-git-dirs.ts`) | **Builds on**: it already keeps the common dir out of a run's reach |
| Epic [D3](../../epics/FIX-3165/DECISIONS.md#d3), [D6](../../epics/FIX-3165/DECISIONS.md#d6), ER-4, ER-9 | **Kept**; this builds them. The Linear issue's "extend `IgnoredDirectory`" is round 1's, superseded by D6 |
| Whatever else writes app data under a working root | **None besides these.** Searched `\.fsdev`, `"fsdev"` joins, `process.cwd()` with `data`/`blobs` across `packages/` |

| Adds | Existing piece considered | Why it doesn't fit, or how composed |
|---|---|---|
| One data root, handed to each writer through its own channel | Each writer's own `process.cwd()` join; `RuntimeConfig` (pass-through on `runAction` only, so it reaches none of the writers built before a request runs) | Composed: the root `dataDir` returns, per writer as [D1](DECISIONS.md#d1) lists; the bash tools, which run inside a request, read it from an optional `ctx.dataRoot` ([amendment](DECISIONS.md#amendment-bash-root)) |
| The host's `info/exclude` writer, and the settlement refusal | `.gitignore` refusal; settlement's existing checks | Epic D6 as amended: the line rewritten before each host git command; a branch whose diff against its base touches `.flow-state/` is refused |
| The `.fsdev/` refusal | none | ER-4: refused by name, no dual-read |

| The debt | |
|---|---|
| **Removes** | `.fsdev/` and every spelling of it; the `.gitignore` line target repositories need; `ASK_MARKER_IGNORE_RULE` as a refusal remedy; the tools package's `KEEP_MARKER` name `.fsdev-keep`, renamed `.flow-state-keep` |
| **Adds** | A line in each operator repository's `info/exclude`, written by the host and never removed: permanent by design (D6) |
| **Leaves** | The goals' own layout (FIX-3170) |

**Net: down.** One folder name and one guard where there were two of each.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** no writer of `.fsdev/`, and
run files out of git without any line in the target repository. If wrong: a coding run in a
fresh repository is refused, or commits its own question.

**[The debt](#whats-already-here-and-the-debt), net down:** one name and one guard. If wrong: a
writer still builds `.fsdev` and leaves data beside `.flow-state/`.

1. **[D1](DECISIONS.md#d1) · The host names an app's data root; no package computes it.**
   If wrong: one app's data spread over several folders, or a package that can't find its own.

2. **[Amendment](DECISIONS.md#amendment-bash-root) · The bash tools read the root from an optional `ctx.dataRoot`.**
   If wrong: one public context field a later spec may want back out.

**Open: none.** D1 is the one to weigh; the amendment is what this follow-up PR asks.

Improvement · `core` + `engine` + `fsdev` + `tools` + `workspace` + `harness-manager` + `orchestration` + `shift-manager` · large · epic FIX-3165
