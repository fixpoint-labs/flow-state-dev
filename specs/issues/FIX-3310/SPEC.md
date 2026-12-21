# FIX-3310 · Remove today's workstreams from Workforce

**Spec** · [Decisions](DECISIONS.md)

## Four people, before and after

| Someone who… | Today | After |
|---|---|---|
| **maintains Workforce** | Carries about 1,900 lines of workstreams in `src/projects/`, and the workstream id through 33 more files: workers, the conversation board, the coordinator, delegates | None of it. Filing and delivery have one path, not one plus a workstream branch |
| **runs Shift Manager's devteam host** | Opens workstreams under projects; the project coordinator lists their leads as delegates | Talks to the same project coordinator, which has no workstream delegates; no workstream opens ([D1](DECISIONS.md#d1), [D2](DECISIONS.md#d2)) |
| **has a stored workstream entry or a lead session** | Reads it in Shift Manager's Project surface | It is abandoned, never read or moved (ER-8) |
| **builds the new kit** (FIX-3308, FIX-3309) | Would share `Workstream` with Workforce's exports and glossary entry | Coins the names with nothing beside them |

## The goal, and how we'll know it's met

**Workforce has none of today's workstream code and no workstream id, and everything that ran
without them runs as before.**

| Is it the right goal? | |
|---|---|
| **The real need** | One meaning for *workstream* before the kit coins it (epic D1, ER-8), and Goal 4 |
| **Smaller, and rejected** | "Delete `workstream-*.ts`." The id threaded through filing and delivery would stay, a branch nothing can reach |
| **Bigger, and not this issue's** | Projects themselves (FIX-3312). A new meaning for task `target`: FIX-3311's workgroups |
| **Not done if** | A name of today's workstreams is left in Workforce's exports, or the id in its sources · Shift Manager's devteam host or the Claude Code style lab fails to boot · a test that ran without workstreams changes its assertion · a filing with no `target` changes · a filing with one is accepted with nothing to resolve it |

**No new goal check fits:** this is a removal. What proves it, on the implementation PR:

| How we verify | |
|---|---|
| **Signal** | A scan of `packages/workforce/src` for today's workstream surface prints nothing: the `projects/workstream-*` files, `lead-fit.ts`, `WORKSTREAM_STATE_KEY`, `WORKSTREAM_DELEGATE_ACTION`, `workstreamId`, `workstreamOpenedEntry`, `resolveWorkstreamTarget`; Workforce's public exports contain none of today's workstream names. The scan names that surface, not the word, so FIX-3315's `pullRequestWorkstream` never trips it. The existing suites for filing, delivery and projects pass with their assertions unchanged, workstream tests deleted; a filing with `target` is refused by name; Shift Manager and the Claude Code style lab boot (`fsdev dev`) |
| **Control that must fail** | The same scans on today's `main`, which print the 1,900 lines and 33 files |
| **Anti-game** | Don't count a test that was edited to stop asserting. A deleted test must be a workstream test |

## What changes

```mermaid
flowchart LR
  subgraph Today["today"]
    O["openWorkstream"] --> L["a lead session with workstreamId"]
    O --> C["project coordinator · a delegate per workstream"]
    C --> F["filing and delivery · a workstream branch"]
  end
  subgraph After["after"]
    C2["project coordinator · no workstream delegates"] --> F2["filing and delivery · one path"]
    F2 --> T["task target · the field kept · refused in Workforce until FIX-3311"]
  end
```

The workstream half goes; the coordinator and orchestration's `target` field stay.

In order, from the teardown plan: the callers (Shift Manager's devteam host and Project surface, and
the workstream goals); `workstream-*.ts`, `lead-fit.ts`, the workstream half of
`project-coordinator.ts`, `project-progress.ts` and `readProject`; the id in `workers/`,
`conversation-board/`, `coordinator/` and `delegates/`; orchestration's tool text
that says *workstream* about `target`.

**Docs:** remove the workstream sections from the Workforce and Projects pages, at release. The
glossary's `Project coordinator` entry loses its workstream sentence; `Workstream` is FIX-3309's to rewrite.

## What stays as it is

- **Task `target` and `targetSessionId`** in orchestration, the follow-up rule, and delivery of a
  row to its `targetSessionId`. Workforce resolves `target` only through a workstream's delegate
  record (`resolveWorkstreamTarget`), so that resolver goes with the workstreams, and a filing that
  names a `target` is refused by name until FIX-3311 gives it a workgroup meaning.
- **Projects**: membership, files, MCP servers and credentials, repositories, the workspace, which
  project a session works in, and the project coordinator as a project's conversation. FIX-3312
  decides them.
- **The engine's owner-writes rule**, which more than workstreams use.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| FIX-1793's workstreams (`packages/workforce/src/projects/workstream-*.ts`) | **Removes**, superseded by the epic. Its entries are abandoned (BP-034) |
| The project coordinator's workstream delegates, `WORKSTREAM_DELEGATE_ACTION`, `lead-fit.ts` | **Removes** ([D2](DECISIONS.md#d2)). The coordinator session, its linked project and the setup view stay with Projects |
| `WORKSTREAM_STATE_KEY`, `workstreamId` lookups, `workstreamOpenedEntry` | **Removes** |
| Shift Manager's devteam workstream use, and goals under `goals/shift-manager`, `goals/devforce-lab`, `goals/projects` that open one | **Removes** the workstream parts ([D1](DECISIONS.md#d1)); goals that only exercise workstreams go |
| Task `target` and `targetSessionId` (orchestration) | **Leaves alone**; comments reworded |
| Workforce's `target` resolver, a workstream's delegate record (`conversation-board/board.ts`, `resolveWorkstreamTarget`) | **Removes**; a `target` is refused by name until FIX-3311 |
| The teardown and salvage plan (Linear, 2026-12-16), steps 1 to 4 | **Carries out**; step 4 keeps `target` |

| Adds | Existing piece considered | Verdict |
|---|---|---|
| Nothing | — | A removal |

| The debt | |
|---|---|
| **Removes** | About 1,900 lines of workstreams, the id through 33 files, workstream delegates, lead-fit and the `target` resolver, their tests and goals |
| **Adds** | Nothing |
| **Leaves** | Projects and the project coordinator (FIX-3312) |

**Net: down.**

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** no workstream in Workforce,
nothing else changed. If wrong: a dead branch through filing and delivery.

**[The debt](#whats-already-here-and-the-debt), net down.** If wrong: something that leaned on a
workstream delegate breaks quietly.

1. **[D1](DECISIONS.md#d1) · Shift Manager keeps running and loses its workstream surfaces now.**
   If wrong: Shift Manager loses screens before its own removal. The one to weigh.
2. **[D2](DECISIONS.md#d2) · Only the coordinator's workstream half goes; the coordinator stays
   for FIX-3312.** If wrong: a coordinator left with little to do, decided one issue later.

**Open: none.**

Improvement · `workforce` + `orchestration` (text) + `shift-manager` · large · epic [FIX-3307](../../epics/FIX-3307/SPEC.md) · blocks FIX-3308, FIX-3309, FIX-3312
