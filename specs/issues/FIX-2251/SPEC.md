# FIX-2251 · A worktree's long-running process belongs to the host, and a session can work in the live checkout

**Spec** · [Decisions](DECISIONS.md)

| Someone who… | Today | After |
|---|---|---|
| **wants a dev server in a worktree to test against** | A server a harness run starts dies when its turn ends. The workaround is `setsid nohup …`, which nothing tracks | Starts it from the app, or with `fsdev worktrees <root> --serve <dir> --name dev`. The host runs it there with a free port and its logs, and it outlives every turn. The run's brief names what runs and where |
| **removes a worktree while its server runs** | The server keeps running in a deleted directory | The removal stops it first, then removes (ER-6) |
| **wants to see what runs, or stop it** | `ps` and `kill` by hand | The worktree listing shows each process, its port and its log; `--stop` or the app's action ends it |
| **restarts the host** | Nothing was tracked | A recorded process still alive is listed again; a dead one is dropped |
| **dogfoods Kitchen Sink on its own code** | Every session gets a fresh worktree, so its edits never show in the app being used | Opts the project into its live checkout. The session works in the checkout itself and `next dev` reloads its edits. One session at a time |
| **wants one preview of everything in flight** | FIX-2905's preview | Unchanged. The preview lives in the primary checkout, served by the app already running; this issue adds no preview server |

Kitchen Sink and Shift Manager both need this, so it goes in the shared host, not in an app.

## The goal, and how we'll know it's met

**A process started for a worktree runs until someone stops it or the worktree is removed, the
host can always say what runs where, and a project can opt one session into its live checkout.**

| Is it the right goal? | |
|---|---|
| **The real need** | The issue: "the host owns long-running processes tied to a worktree … stops it when the user stops it or the session/worktree closes", and the epic's ER-6 |
| **Smaller, and rejected** | Only stop processes on removal. Servers still die at turn end, and the workaround stays untracked |
| **Bigger, and not this issue's** | A server per worktree as the preview: [FIX-2905 D1](../FIX-2905/DECISIONS.md) chose one preview instead. A run starting its own host process ([D1](DECISIONS.md#d1)) |
| **Not done if** | A removed worktree's server still answers on its port · a server dies when the turn that asked for it ends · a host restart loses track of a live process · a live-checkout session and the preview share the primary at once |

```mermaid
flowchart LR
  I["a worktree · a declared dev server"] --> S["serve · end a harness turn · restart the host"]
  S --> R["remove the worktree"]
  R -->|"port answered until remove · then closed, no pid"| P["PASS · goal met"]
  C["control · remove skips the stop"] -.-> R
  R -.->|"under the control"| F["must FAIL · stopped-before-removal"]
```

The check reads the port and the process table, not the host's own listing.

| How we verify | |
|---|---|
| **Goal check** | `goals/workspace/host-owned-process/`, new · model-free, a tiny HTTP server as the declared command · run by the implementer at completion · verdict on the implementation PR |
| **Signal** | The port answers after the turn that asked ends, and after a host restart; `--stop` closes it; removal closes it and no process of its group is left; a live-checkout session refuses while the primary is on the preview branch; a second user's session in the same org gets a worktree and leaves the primary tree unchanged; and the preview build refuses while that session holds the checkout |
| **Input** | A scratch repository with a worktree. A server that ignores SIGTERM must still be gone after removal |
| **Anti-game** | Never the registry's answer: probe the port and the process group |
| **Control that must fail** | `GOAL_CONTROL=no-stop`: removal skips the stop. Must FAIL on `stopped-before-removal`. Today's `main` fails on `outlives-turn` |

## What changes

```mermaid
flowchart LR
  subgraph Before
    T["a turn"] --> B["background job"]
    B -->|"dies at turn end, or orphaned on removal"| X["untracked"]
  end
  subgraph After
    A["app action · fsdev --serve"] --> H["host · start in the worktree"]
    H --> G["process group · port · log · record"]
    RM["host.remove"] -->|"stop first"| G
  end
```

The host, which outlives turns, owns the process; removal reaches it through the same record.

```diff
  localWorkspaceHost({
    root, remotes, source,
+   processes: { dev: { command: ["pnpm", "dev"], port: true } },  // declared by the app
  });
```

**Docs:** update the CLI reference (`apps/docs/docs/reference/cli.md`) for `fsdev worktrees
--serve` and `--stop`, and the Harness runs reference (`apps/docs/docs/reference/harness-runs.md`)
for host-owned processes and the live-checkout opt-out.

## What stays as it is

- FIX-2905's preview: the primary checkout, the app already running, no second server.
- `host.remove`'s refusals: a run working in the worktree, unsaved work, a lone commit.
- The bash local provider's own process handling, beyond sharing the stop helper.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Local bash's `stop()` ends every process group its commands started | **Extended**: the stop helper moves into `workspace`, which `tools` already depends on, and both use it |
| `host.remove` and the worktrees record ([FIX-2904](../FIX-2904/SPEC.md)) | **Extended**: removal stops the worktree's processes first (ER-5, ER-6) |
| The in-use lock beside each worktree (`occupancy.ts`) | **Reused** for "one live-checkout session at a time" |
| FIX-1906's project-to-checkout mapping (`projectWorkspace`) | **Extended** with the live opt-out |
| [FIX-2905 D1, D3](../FIX-2905/DECISIONS.md) | **Kept**: no preview server here. The epic's seam saying FIX-2251 serves the preview is amended by this set |
| Anything else that runs a host process for a worktree | **None.** Searched `spawn`, `detached`, `setsid` in `workspace`, `harness-manager`, `fsdev`; only `setup`'s bounded command |

| Adds | Existing piece considered | How composed |
|---|---|---|
| Host processes: start, stop, list | `workspace` · local bash's group stop | New at the host; the stop is shared |
| `--serve`, `--stop` on `fsdev worktrees` | `fsdev worktrees --remove` | Extends the one command |
| The live-checkout opt-out | `workspace` · in-use lock; FIX-1906's mapping | Composed |

| The debt | |
|---|---|
| **Removes** | The untracked `setsid` workaround |
| **Adds** | A process registry on disk, and an opt-out that lets a session edit the server it runs on |
| **Leaves** | A run starting its own process ([D1](DECISIONS.md#d1)) |

**Net: up, small.** One host feature that earns its place.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** processes the host owns for a
worktree, and one live-checkout session. If wrong: servers still die at turn end.

**[The debt](#whats-already-here-and-the-debt), up, small.** If wrong: a registry beside local
bash's own.

1. **[D1](DECISIONS.md#d1) · The app or `fsdev` starts a worktree's process by a declared name;
   a run doesn't.** If wrong: a run waits for a server it could have started.

**Open: none.**

Feature · `workspace` + `fsdev` + `workforce` + Kitchen Sink · medium · epic FIX-2440 · after FIX-2904
