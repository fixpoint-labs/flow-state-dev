# FIX-2252 · Removing a worktree takes the agent state its harnesses kept for its path

**Spec** · [Decisions](DECISIONS.md)

| Someone who… | Today | After |
|---|---|---|
| **removes a worktree a Cursor run worked in** (by hand, by FIX-2904's sweep, or from a session) | Cursor's agent store for that path stays under the run's home, and nothing reads it again | The removal takes it, and the short link a deep path reached Cursor through |
| **removes a worktree a Claude Code run worked in** | Claude Code's project folder for that path (`~/.claude/projects/<path>`) stays | The removal takes it, when its transcripts name that path |
| **removes a worktree no harness touched, or one Codex ran in** | Nothing | Nothing. Codex keeps its sessions by date, not by path |
| **removes a worktree whose store can't be deleted** | — | The worktree is still removed. The store is named as left behind, with its path |
| **waits for idle-time or disk-cap removal** | The question this issue was filed with | Not here: FIX-2904 D2 deferred it with its trigger, and epic D5 narrowed this issue |

## The goal, and how we'll know it's met

**Removing a worktree through the host leaves no agent state its harnesses kept for that path,
and the workspace package still imports no vendor.**

| Is it the right goal? | |
|---|---|
| **The real need** | The issue: "remove the agent store for the worktree it removes, or at least list it as left behind", and the epic's team row "removing a worktree … takes what was kept for it" |
| **Smaller, and rejected** | List the store as left behind. The disk still fills, one conversation per worktree |
| **Bigger, and not this issue's** | Idle or disk-cap removal ([FIX-2904 D2](../FIX-2904/DECISIONS.md#d2)). Replacing Cursor's store with our own (deferred in the issue) |
| **Not done if** | A store for a removed path is left and not named · a store for another path is deleted · `workspace` imports a vendor package · a hook's failure fails a removal that already happened |

```mermaid
flowchart LR
  I["a worktree · a real Cursor run · a real Claude Code run"] --> R["host.remove · and FIX-2904's sweep"]
  R --> O["each vendor's state folder · a neighbour's folder"]
  O -->|"this path's gone · neighbour's kept"| P["PASS · goal met"]
  C["control · no hooks registered"] -.-> R
  O -.->|"under the control"| F["must FAIL · store-removed"]
```

The check reads the vendors' folders on disk, beside a second worktree whose state must survive.

| How we verify | |
|---|---|
| **Goal check** | `goals/workspace/removal-takes-agent-state/`, new · leg `s` model-free with seeded store folders; legs `cu` and `cc` after a real one-turn Cursor and Claude Code run · run by the implementer at completion · verdict on the implementation PR |
| **Signal** | After removal, the removed path's Cursor store, its short link, and its Claude Code project folder are gone; the neighbour worktree's are intact; an unremovable store is named in the removal's result |
| **Input** | Two worktrees, one under a deep path that needs Cursor's short link. A path that differs only by `/` against `-` must not lose its folder |
| **Anti-game** | Read the folders, not the hook's report |
| **Control that must fail** | `GOAL_CONTROL=no-hooks`. Must FAIL on `store-removed`. Today's `main` fails the same |

Before building, the implementer reads Cursor's store root from the installed `@cursor/sdk`
(1.0.40, `getDefaultSdkStateRoot` per the issue). This spec could not open it: the container had
no `node_modules`.

## What changes

```mermaid
flowchart LR
  RM["host.remove"] --> S["stop processes · FIX-2251"]
  S --> G["git removes the worktree"]
  G --> H["each registered hook · path"]
  H --> CU["Cursor's remover · from @flow-state-dev/cursor"]
  H --> CC["Claude Code's remover · from @flow-state-dev/claude-code"]
```

Each vendor package ships its own remover; the host only calls what the app registered.

```diff
  localWorkspaceHost({
    root, remotes, source,
+   onRemoved: [cursorStateRemover({ env }), claudeCodeStateRemover({ env })],
  });
```

**Docs:** the Harness runs reference (`apps/docs/docs/reference/harness-runs.md`) says what removal
takes for each harness and how a host registers it. The CLI reference notes that `fsdev
worktrees --remove` reports anything left behind.

## What stays as it is

- `host.remove`'s refusals, and FIX-2904's sweep, which calls the same remover.
- Cursor's short-link scheme (`cursorWorkingDirectory`).
- Codex's session store, which is not kept per path.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `host.remove` and its result (FIX-2904) | **Extended** with one hook list (ER-5) |
| Cursor's short link for deep paths (`workspace-alias.ts`) | **Reused**: the remover derives the same link |
| Epic [D5](../../epics/FIX-2440/DECISIONS.md#d5): Cursor's store | **Amended** by this set to Claude Code's project folder too |
| Anything else that removes vendor state | **None.** Searched `sdk-agent-store`, `.claude/projects`, `onRemoved` across `packages/` |

| Adds | Existing piece considered | How composed |
|---|---|---|
| A removal hook on the host | `workspace` · `host.remove` | Extends the one remover |
| Cursor's and Claude Code's removers | `coding-harness` · `cursorWorkingDirectory` | Small, one per vendor package |

| The debt | |
|---|---|
| **Removes** | Orphaned agent state, one folder per worktree per harness |
| **Adds** | One hook list on the host; a remover per vendor; each app that offers those harnesses registers them |
| **Leaves** | A worktree removed with plain `git worktree remove` keeps its state. Idle and disk-cap removal (FIX-2904 D2) |

**Net: down.** Disk comes back; the cost is one hook list.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** nothing a harness kept for a
removed path stays behind. If wrong: the disk still fills slowly.

**[The debt](#whats-already-here-and-the-debt), net down.** If wrong: an app that forgets to
register a remover leaks quietly.

No decisions to sign: the calls are engineering ones, in [DECISIONS.md](DECISIONS.md).

**Open: none.**

Improvement · `workspace` + `cursor` + `claude-code` + apps · small · epic FIX-2440 · after FIX-2904, FIX-2251
