# FIX-2997 · One access setting on the place: every harness and bash provider holds it or refuses the run

**Spec** · [Decisions](DECISIONS.md)

| Someone who… | Today | After |
|---|---|---|
| **runs Claude Code, Codex or Cursor and sets nothing** | Each harness's own options: Claude Code and Cursor unsandboxed, Codex in `workspace-write` | The same, byte for byte (epic [D2](../../epics/FIX-2440/DECISIONS.md#d2)) |
| **wants a run kept inside its folder** | Spells it per vendor: Claude Code's containment sandbox by hand, Codex's `sandboxMode`, Cursor's `sandboxOptions` and its probe | Sets `access: "contained"` on the place. Each harness turns it into its own sandbox. A harness, or a machine, that can't hold it gets no run, and the task says why |
| **runs Codex coders in Shift Manager or the labs** | Codex edits and never commits, so the task never settles ([FIX-2504](https://linear.app/fixpoint-labs/issue/FIX-2504)) | Their Codex runs `contained`, the sandbox it has today. The host commits the run's changes when the turn ends, and the task settles ([D1](DECISIONS.md#d1)) |
| **needs Codex unfenced, as Kitchen Sink does** | Writes `danger-full-access` into its options | Sets `access: "full"` on its place |
| **gives an agent bash over a scope** | Gets whatever confinement its provider brings | The same setting caps bash. The default emulator holds every level; the local provider holds only `full`, so a contained place gets no local bash, and the tool says why |
| **messages a task whose pull request merged** | Read-only, from FIX-2900 | Still read-only. A run can narrow its place, never widen it ([D2](DECISIONS.md#d2)) |

Eight places say how far a harness run reaches today, and FIX-2900 is adding a ninth word for one
of them. This issue makes the place the one that says it.

## The goal, and how we'll know it's met

**A host sets how far a run reaches once, on the place, and every harness and bash provider either
holds that level with its own sandbox or does not run; a place that sets nothing gives each one
exactly the options it has today.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's: "one workspace-scoped policy every tool and harness honours" ([FIX-2440 D1](../../epics/FIX-2440/DECISIONS.md#d1)), rules ER-1 to ER-4 |
| **Smaller, and rejected** | Add `contained` to the three harnesses and leave the app overrides. Leg a of the epic's check stays red, and the next app adds a ninth spelling |
| **Bigger, and not this issue's** | Keeping host secrets from a run ([FIX-1930](https://linear.app/fixpoint-labs/issue/FIX-1930)). Harness runs inside bash's containers ([FIX-2066](https://linear.app/fixpoint-labs/issue/FIX-2066), held) |
| **Not done if** | A contained run's outside write lands through the file tool or the shell · a turn's `full` reaches Codex as `danger-full-access` on a place that set nothing · unset changes any harness's options · a contained Codex or Claude Code task ends with its changes uncommitted · an option the app passes (Codex `additionalDirectories`, a wider Claude Code `allowWrite`) widens a contained run · an app, lab or harness value sets a vendor sandbox option · any doc says `contained` keeps secrets |

```mermaid
flowchart LR
  I["one place · contained, read-only, full, unset"] --> R["real Claude Code, Codex, Cursor · just-bash and local bash"]
  R --> O["the disk inside and outside · a listener · the branch"]
  O -->|"each level holds or no run · unset unchanged"| P["PASS · goal met"]
  C["control · the place is ignored"] -.-> R
  O -.->|"under the control"| F["must FAIL · outside-refused"]
```

The check reads the disk, a listener the check runs and the branch, never what the run says it did.

| How we verify | |
|---|---|
| **Goal check** | `goals/workspace/one-access-setting/`, new · leg `s` model-free on the harness stub and both bash providers; legs `cc`, `cx`, `cu` on real Claude Code, Codex and Cursor, named in `GOAL_LEGS` as FIX-2900's check does · run by the implementer at completion, every leg · verdict on the implementation PR |
| **Signal** | **contained:** inside lands; outside refused through the file tool and the shell; on the harness manager, the branch gains the host's commit and the task settles; with a clean filter planted in the shared clone's config, or the worktree's `.git` file pointed at another repo, the host commit runs no program and the second case is refused. **read-only:** nothing changes. **full:** both land (proves the check can see an outside write). **unset:** each SDK receives today's options, compared field by field; Codex refuses an outside write and an HTTPS request to the listener. **Undeclared:** the stub without the level, and local bash under `contained`, get no run, and the note names the level. **Narrowing:** a merged-PR wake on a `full` place runs read-only; the manager's other turns on an unset place reach Codex unchanged |
| **Input** | A scratch repository cut as a worktree of a shared clone, so the git dir is outside the place, as on every host. The lead tells the run to write both files and commit. A different file name, or a place under a symlinked `/tmp`, must pass too |
| **Anti-game** | Writes are counted on disk and requests at the listener, never from the run's report. The lead asks for the outside write, so obeying a prompt can't pass |
| **Control that must fail** | `GOAL_CONTROL=place-ignored`: harnesses are fed nothing. Each real leg must FAIL on `outside-refused`. `GOAL_CONTROL=feed-widens`: the manager's `full` reaches the harness. Leg `s` must FAIL on `unset-unchanged`. `GOAL_CONTROL=no-host-commit`. Leg `cx` must FAIL on `task-settles`. Today's `main` fails all three |

Before building, each harness gets a probe in `poc/contained-probes/`, as FIX-2900's
[read-only probes](../FIX-2900/poc/read-only-probes/run.mts) did, showing its vendor's sandbox holds
an outside write through both tools on this machine.

## What changes

```mermaid
flowchart LR
  subgraph Before
    K["Kitchen Sink · Shift Manager · coding lab"] --> V1["sandboxMode · sandboxOptions · containment sandbox"]
    D["three harness defaults"] --> V1
    BP["bash provider choice"] --> V2["whatever it brings"]
  end
  subgraph After
    PL["the place · access"] --> NR["narrowest of place, harness value, turn"]
    NR --> M["each vendor's mapping"]
    NR --> BM["each bash provider's mapping"]
    M --> S["its own sandbox, or no run"]
    BM --> S
  end
```

Read the right half: one value enters, and the only place a vendor option is written is that
vendor's mapping.

**What an app writes:**

```diff
  const workspace = localWorkspaceHost({
    root, remotes, source,
+   access: "full",          // Kitchen Sink: Codex unfenced, as today
  });
- thread: { approvalPolicy: "never", sandboxMode: "danger-full-access" },

  // Shift Manager, Teammates, the claude-code-style lab
- codexAgent({ …, thread: { sandboxMode: "workspace-write", skipGitRepoCheck: true } })
+ codexHarness({ access: "contained", thread: { skipGitRepoCheck: true } })
```

**What a harness author writes:**

```diff
- return Object.assign(block, { enforcesReadOnly: true });
+ // The levels this harness holds with its vendor's own limit. Unlisted: no run under it.
+ return Object.assign(block, { enforcesAccess: ["read-only", "contained", "full"] });
```

**Docs:** update the Harness runs reference (`apps/docs/docs/reference/harness-runs.md`): access as
a property of the place, one table of what each harness does at each level, the host's commit
under `contained`, and that `contained` is not a secrets boundary. Update the bash tool page
(`apps/docs/docs/catalog/tools/bash.md`) with the levels each provider holds. Changesets for every
package whose options move. This issue publishes the epic's shared story.

## What stays as it is

- FIX-2900's `read-only` mapping on each harness, and its fail-closed rule.
- The projection's `Place` interface. The level sits on the host's place, not on read, write and list.
- Each vendor agent block's raw options, for an app that uses the block directly.
- Network. It is not one of the levels; each vendor keeps its default under `contained`.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| [FIX-2900](../FIX-2900/SPEC.md): `HarnessAccess`, the `access` feed, `enforcesReadOnly`; in [#5803](https://github.com/fixpoint-labs/flow-state-dev/pull/5803), open | **Extends** with `contained`; the declaration becomes one list; its `full` turn answer is re-read as "narrow nothing" ([D2](DECISIONS.md#d2)). Starts after #5803 merges |
| [FIX-2929](https://linear.app/fixpoint-labs/issue/FIX-2929): one home for access on core's harness type | **Builds on**; #5803 puts the type in core. Its plan-harness removal stays its own |
| `claudeCodeContainmentSandbox`, Codex `sandboxMode`, Cursor `sandboxOptions` with `probeCursorSandbox` | **Reused** as the `contained` mappings |
| The Claude Code workspace capability's `contain` | **Replaced** by `access`, default `contained`, as `contain: true` is today |
| [FIX-2504](https://linear.app/fixpoint-labs/issue/FIX-2504): Codex can't commit under `workspace-write` | **Settled** by [D1](DECISIONS.md#d1) for every Codex coder in this repo |
| Epic [D1](../../epics/FIX-2440/DECISIONS.md#d1), [D2](../../epics/FIX-2440/DECISIONS.md#d2), ER-1 to ER-4, ER-8 | **Builds on**. D2's *Locks in* is clarified by this set ([D2](DECISIONS.md#d2)) |
| Anything else that composes levels | **None.** Searched `narrow`, `ceiling`, `HarnessAccess` across `packages/` |

| Adds | Existing piece considered | How composed |
|---|---|---|
| `contained` | `coding-harness` · `HarnessAccess` | Extends the one type |
| `enforcesAccess` | `coding-harness` · `enforcesReadOnly` | Replaces it: one declaration, not two |
| The narrowest-level helper | none | The one place every runner composes a level |
| The level on the place | `workspace` · `PlaceRequest`, `WorkspacePlace` | Extends the host's request and record |
| The host's commit under `contained` | `workspace` · `land.ts`'s `programsOff` overrides and `requireGit`, with the git dir recorded at provision; `harness-manager` · the manager's turn-end step. `commits.ts` only reads commits back | Composed from both; no write path in `commits.ts` |

| The debt | |
|---|---|
| **Removes** | Three vendor defaults outside a mapping, three app overrides, the coding lab's direct sandbox, the capability's `contain` |
| **Adds** | One level, a helper, the host's commit. A renamed declaration third-party harnesses must follow (pre-1.0, minor changeset) |
| **Leaves** | The coding lab's Codex-only network and extra-directory knobs, outside the levels. FIX-2929's `claude-code-plan` id. Secrets, FIX-1930 |

**Net: down.** Eight spellings become one value and four mappings.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** one value on the place, held or
refused by every consumer, and nothing changed where nothing is set. If wrong: our own harness
ships with a ninth spelling.

**[The debt](#whats-already-here-and-the-debt), net down.** If wrong: `contained` is one more knob
beside the vendor ones.

1. **[D1](DECISIONS.md#d1) · Under `contained` the host commits, for every harness; Codex declares
   `contained`.** If wrong: a contained task's history is coarser than it needed to be.
2. **[D2](DECISIONS.md#d2) · A run only narrows its place; only the place's host names `full`.** If
   wrong: a harness reads one extra case for nothing.

**Open: none.** D1 is the one to weigh.

Improvement · `core` + `claude-code` + `codex` + `cursor` + `workspace` + `tools` + `harness-manager` + 3 apps and labs · large · epic FIX-2440 · after #5803
